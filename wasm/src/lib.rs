//! Browser bridge for the VRF replay viewer.
//!
//! Reads a whole VALORANT `.vrf` with vrfkit and returns only what the minimap
//! needs, as one JSON string. Player, team and round assembly happens in
//! `js/vrf-model.js`, so this side stays a thin, faithful extraction.

use std::collections::{BTreeMap, HashMap};

use serde_json::{Value, json};
use vrfkit::gameplay::{GameplayKind, native_event, round_phase_event, spawned_character_observation};
use vrfkit::{ReplayEvent, ReplayReader};
use wasm_bindgen::prelude::*;

/// Keep at most one movement row per body every this many replay ms.
const STEP_MS: u32 = 100;
/// Bodies parked out of the world (hidden or between lives) sit near -50000.
const HIDDEN: f32 = -40000.0;

/// Branch, map and header strings without decoding packets. Cheap, so the page
/// can name an unsupported patch before the full read.
#[wasm_bindgen]
pub fn inspect(bytes: &[u8]) -> Result<String, JsValue> {
    let meta = ReplayReader::new()
        .read_metadata(bytes)
        .map_err(|e| JsValue::from_str(&e.to_string()))?;
    Ok(meta_json(&meta).to_string())
}

/// Short class name for an agent's basic or signature ability, e.g.
/// "Ability_Wraith_4_Smoke"; None for ults, passives and anything else.
fn ability_name(cp: &str) -> Option<String> {
    if !cp.contains("/Characters/") {
        return None;
    }
    let last = cp.rsplit('/').next()?;
    let name = last.split('.').next()?;
    if !name.starts_with("Ability_") {
        return None;
    }
    let skip = ["_X_", "Passive", "PostDeath", "Drone_Abilities"];
    if skip.iter().any(|s| name.contains(s)) {
        return None;
    }
    Some(name.to_string())
}

/// Placed ability objects (smokes, traps, darts, fire patches, walls) and the planted
/// spike, as "Codename|AbilityFolder|ShortClass", e.g. "Wraith|Ability_4|Zone_Wraith_4_Smoke".
// "{"x":1,"y":2,"z":3}" or "X=1 Y=2 Z=3" (or bare numbers): the first two numbers.
fn vec_xy(s: &str) -> Option<(f64, f64)> {
    let mut nums = s
        .split(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-' || c == 'e' || c == 'E' || c == '+'))
        .filter(|t| !t.is_empty() && t.chars().any(|c| c.is_ascii_digit()))
        .filter_map(|t| t.parse::<f64>().ok());
    Some((nums.next()?, nums.next()?))
}

fn placed_kind(cp: &str) -> Option<String> {
    let short = cp.rsplit('/').next()?.rsplit('.').next()?.trim_end_matches("_C");
    if cp.contains("TimedBomb") {
        return Some(format!("Bomb||{short}"));
    }
    let rest = cp.split("/Characters/").nth(1)?;
    let wanted = ["GameObject_", "Zone_", "Patch_", "Pawn_"];
    // Gekko's Dizzy flies as a projectile; keep her so the map can show her travelling.
    let projectile = short == "Projectile_E_Aggrobot_OrbSpawner";
    if (!projectile && !wanted.iter().any(|w| short.starts_with(w))) || short.contains("TrajectoryWarning") {
        return None;
    }
    let mut parts = rest.split('/');
    let code = parts.next()?;
    let folder = rest
        .split('/')
        .find(|s| s.starts_with("Ability_") || s.starts_with("Passive"))
        .unwrap_or("");
    let _ = parts;
    Some(format!("{code}|{folder}|{short}"))
}

fn meta_json(meta: &vrfkit::Preamble) -> Value {
    let h = &meta.header;
    json!({
        "branch": h.replay_version.branch,
        "version": [h.replay_version.major, h.replay_version.minor, h.replay_version.patch],
        "map": h.level_names_and_times.first().map(|(n, _)| n.clone()),
        "gsd": h.game_specific_data,
        "length_ms": meta.info.length_in_ms,
    })
}

/// Full read. Returns the extraction as JSON, or the reader's error text.
#[wasm_bindgen]
pub fn parse(bytes: &[u8]) -> Result<String, JsValue> {
    extract(bytes).map_err(|e| JsValue::from_str(&e))
}

/// The extraction behind [`parse`], usable natively for tests.
pub fn extract(bytes: &[u8]) -> Result<String, String> {
    let mut meta = Value::Null;
    // Pawn and spike actors: guid -> class path (last open wins).
    let mut classes: BTreeMap<u32, String> = BTreeMap::new();
    let mut spawned: Vec<[u32; 3]> = Vec::new(); // [t, player_state, pawn]
    let mut subjects: BTreeMap<u32, String> = BTreeMap::new();
    let mut owners: Vec<[i64; 3]> = Vec::new(); // [t, actor, owner]
    let mut phases: Vec<[u32; 2]> = Vec::new();
    let mut events: Vec<Value> = Vec::new();
    let mut last_kept: BTreeMap<u32, u32> = BTreeMap::new();
    let mut mv: Vec<f32> = Vec::new(); // pawn, t, x, y, yaw
    // Equippable actors (guns): guid -> class path.
    let mut gun_classes: BTreeMap<u32, String> = BTreeMap::new();
    let mut equips: Vec<[u32; 3]> = Vec::new(); // [t, pawn, equippable]
    let mut last_equip: HashMap<u32, u32> = HashMap::new();
    let mut ult: Vec<[u32; 3]> = Vec::new(); // [t, player_state, points]
    // Damage-section results on player bodies: [t, pawn, section, value * 10].
    let mut life: Vec<[i64; 4]> = Vec::new();
    // One LifeChangeEvents element arrives as separate member rows; pair them.
    let mut pending: HashMap<(u32, String), (Option<u32>, Option<f64>)> = HashMap::new();
    // Economy and inventory: credits and assists per player state, who holds each
    // gun and armour actor, and when those actors go away (sold, used up, round over).
    let mut money: Vec<[u32; 3]> = Vec::new(); // [t, player_state, credits]
    let mut assists: Vec<[u32; 3]> = Vec::new(); // [t, player_state, assists]
    let mut armor_kinds: BTreeMap<u32, &'static str> = BTreeMap::new();
    let mut gun_own: Vec<[u32; 3]> = Vec::new(); // [t, gun, owner actor]
    let mut armor_own: Vec<[u32; 3]> = Vec::new(); // [t, armour, owner actor]
    let mut armor_break: Vec<[u32; 2]> = Vec::new(); // [t, armour]
    let mut armor_life: Vec<[i64; 3]> = Vec::new(); // [t, armour, value * 10] (regen shield)
    let mut closed: Vec<[u32; 2]> = Vec::new(); // [t, gun or armour actor]
    // Agent abilities (not ults): class per actor, who holds it, charges left,
    // and when its cooldown runs.
    let mut ab_classes: BTreeMap<u32, String> = BTreeMap::new();
    let mut ab_own: Vec<[u32; 3]> = Vec::new(); // [t, ability, owner pawn]
    let mut ab_res: Vec<[u32; 3]> = Vec::new(); // [t, ability, charges]
    let mut ab_cd: Vec<[u32; 3]> = Vec::new(); // [t, ability, 1 on / 0 off]
    // Placed objects: kind, where and when each appeared and went, who threw it, its health.
    let mut pl_kind: BTreeMap<u32, String> = BTreeMap::new();
    let mut pl_live: std::collections::BTreeSet<u32> = std::collections::BTreeSet::new();
    let mut pl_open: Vec<[i64; 5]> = Vec::new(); // [t, object, x, y, yaw or -999]
    let mut pl_close: Vec<[u32; 2]> = Vec::new(); // [t, object]
    let mut pl_inst: Vec<[u32; 2]> = Vec::new(); // [object, thrower pawn]
    let mut pl_life: Vec<[i64; 3]> = Vec::new(); // [t, object, health x10]
    let mut pl_pts: Vec<[i64; 4]> = Vec::new(); // [t, object, x, y]: points along Viper's wall

    let summary = ReplayReader::new().read(bytes, |event| -> Result<(), String> {
        match event {
            ReplayEvent::Metadata(m) => meta = meta_json(m),
            ReplayEvent::Records(rec) => {
                for a in rec.actors {
                    if let Some(cp) = &a.class_path {
                        if cp.contains("_PC_C") || cp.contains("BombEquippable") {
                            classes.insert(a.actor_net_guid, cp.clone());
                        }
                        if cp.contains("/Equippables/Guns/") {
                            gun_classes.insert(a.actor_net_guid, cp.clone());
                        }
                        let kind = if cp.contains("HeavyArmorItem") {
                            Some("heavy")
                        } else if cp.contains("LightArmorItem") {
                            Some("light")
                        } else if cp.contains("PlasmaArmorItem") {
                            Some("regen")
                        } else {
                            None
                        };
                        if let Some(k) = kind {
                            armor_kinds.insert(a.actor_net_guid, k);
                        }
                        if let Some(name) = ability_name(cp) {
                            ab_classes.insert(a.actor_net_guid, name);
                        }
                        if let Some(k) = placed_kind(cp) {
                            pl_kind.insert(a.actor_net_guid, k);
                        }
                    }
                    if pl_kind.contains_key(&a.actor_net_guid) {
                        let g = a.actor_net_guid;
                        // Only "close" is a despawn; a re-open after dormancy is the same object.
                        if a.event == "open" && !pl_live.contains(&g) {
                            if let (Some(x), Some(y)) = (a.spawn_x, a.spawn_y) {
                                pl_live.insert(g);
                                pl_open.push([i64::from(a.time_ms), i64::from(g), x.round() as i64, y.round() as i64, a.spawn_yaw.map_or(-999, |v| v.round() as i64)]);
                            }
                        } else if a.event == "close" && pl_live.remove(&g) {
                            pl_close.push([a.time_ms, g]);
                        }
                    }
                    if a.event == "close"
                        && (gun_classes.contains_key(&a.actor_net_guid) || armor_kinds.contains_key(&a.actor_net_guid))
                    {
                        closed.push([a.time_ms, a.actor_net_guid]);
                    }
                }
                for f in rec.fields {
                    match f.field_name.as_deref() {
                        Some(n)
                            if pl_kind.contains_key(&f.actor_net_guid)
                                && (n == "Instigator" || n.ends_with(".LifeResult") || n.ends_with(".NewLife")
                                    || (n.contains("AddSmokeScreenPoint") && n.ends_with("Translation"))) =>
                        {
                            if n.ends_with("Translation") {
                                if let Some((x, y)) = f.value_str.as_deref().and_then(vec_xy) {
                                    pl_pts.push([i64::from(f.time_ms), i64::from(f.actor_net_guid), x.round() as i64, y.round() as i64]);
                                }
                            } else if n == "Instigator" {
                                if let Some(v) = f.value_i64.filter(|v| *v > 0) {
                                    pl_inst.push([f.actor_net_guid, v as u32]);
                                }
                            } else if let Some(v) = f.value_f64 {
                                pl_life.push([i64::from(f.time_ms), i64::from(f.actor_net_guid), (v * 10.0).round() as i64]);
                            }
                        }
                        Some("SpawnedCharacter") => {
                            if let Ok(Some(o)) = spawned_character_observation(f) {
                                spawned.push([f.time_ms, o.player_state_net_guid, o.character.net_guid]);
                            }
                        }
                        Some("Subject") => {
                            if let Some(s) = &f.value_str {
                                if s.len() >= 32 {
                                    subjects.insert(f.actor_net_guid, s.to_string());
                                }
                            }
                        }
                        Some("Owner") => {
                            if let Some(v) = f.value_i64 {
                                let g = f.actor_net_guid;
                                if classes.get(&g).is_some_and(|c| c.contains("BombEquippable")) {
                                    owners.push([i64::from(f.time_ms), i64::from(g), v]);
                                } else if gun_classes.contains_key(&g) {
                                    gun_own.push([f.time_ms, g, v.max(0) as u32]);
                                } else if armor_kinds.contains_key(&g) {
                                    armor_own.push([f.time_ms, g, v.max(0) as u32]);
                                } else if ab_classes.contains_key(&g) {
                                    ab_own.push([f.time_ms, g, v.max(0) as u32]);
                                }
                            }
                        }
                        Some("AuthResourceAmount") if ab_classes.contains_key(&f.actor_net_guid) => {
                            if let Some(v) = f.value_i64 {
                                ab_res.push([f.time_ms, f.actor_net_guid, v.max(0) as u32]);
                            }
                        }
                        Some("CooldownActive") if ab_classes.contains_key(&f.actor_net_guid) => {
                            if let Some(b) = f.value_bool {
                                ab_cd.push([f.time_ms, f.actor_net_guid, u32::from(b)]);
                            }
                        }
                        Some("Money") => {
                            if let Some(v) = f.value_i64 {
                                money.push([f.time_ms, f.actor_net_guid, v.max(0) as u32]);
                            }
                        }
                        Some("AggregateAssists") => {
                            if let Some(v) = f.value_i64 {
                                assists.push([f.time_ms, f.actor_net_guid, v.max(0) as u32]);
                            }
                        }
                        Some("OnArmorBreak") => {
                            if armor_kinds.contains_key(&f.actor_net_guid) {
                                armor_break.push([f.time_ms, f.actor_net_guid]);
                            }
                        }
                        Some("MulticastNotifySetLife.NewLife") => {
                            if let (Some(v), true) = (f.value_f64, armor_kinds.contains_key(&f.actor_net_guid)) {
                                armor_life.push([
                                    i64::from(f.time_ms),
                                    i64::from(f.actor_net_guid),
                                    (v * 10.0).round() as i64,
                                ]);
                            }
                        }
                        Some("NumUltimatePoints") => {
                            if let Some(v) = f.value_i64 {
                                ult.push([f.time_ms, f.actor_net_guid, v.max(0) as u32]);
                            }
                        }
                        Some("CurrentEquippable") | Some("NewCurrentEquippable") => {
                            if let Some(v) = f.value_i64 {
                                let v = v as u32;
                                if v != 0
                                    && classes.get(&f.actor_net_guid).is_some_and(|c| c.contains("_PC_C"))
                                    && last_equip.get(&f.actor_net_guid) != Some(&v)
                                {
                                    last_equip.insert(f.actor_net_guid, v);
                                    equips.push([f.time_ms, f.actor_net_guid, v]);
                                }
                            }
                        }
                        Some(n) if n.ends_with(".ChangedComponent") || n.ends_with(".LifeResult") => {
                            if !classes.get(&f.actor_net_guid).is_some_and(|c| c.contains("_PC_C")) {
                                continue;
                            }
                            let (prefix, member) = n.rsplit_once('.').unwrap_or((n, ""));
                            let key = (f.actor_net_guid, format!("{}#{}", f.time_ms, prefix));
                            let e = pending.entry(key.clone()).or_insert((None, None));
                            if member == "ChangedComponent" {
                                e.0 = f.value_i64.map(|v| v as u32);
                            } else {
                                e.1 = f.value_f64;
                            }
                            if let (Some(sec), Some(val)) = *e {
                                life.push([
                                    i64::from(f.time_ms),
                                    i64::from(f.actor_net_guid),
                                    i64::from(sec),
                                    (val * 10.0).round() as i64,
                                ]);
                                pending.remove(&key);
                            }
                        }
                        _ => {
                            if let Ok(Some(ev)) = round_phase_event(f) {
                                if let GameplayKind::RoundPhaseObserved(p) = ev.kind {
                                    phases.push([f.time_ms, u32::from(p.wire_value())]);
                                }
                            }
                        }
                    }
                }
                for m in rec.movement {
                    if m.pos_x < HIDDEN || m.pos_y < HIDDEN || m.pos_z < HIDDEN {
                        continue;
                    }
                    let keep = match last_kept.get(&m.character_net_guid) {
                        Some(&t) => m.time_ms >= t + STEP_MS || m.time_ms < t,
                        None => true,
                    };
                    if keep {
                        last_kept.insert(m.character_net_guid, m.time_ms);
                        mv.extend_from_slice(&[
                            m.character_net_guid as f32,
                            m.time_ms as f32,
                            m.pos_x,
                            m.pos_y,
                            m.yaw,
                        ]);
                    }
                }
            }
            ReplayEvent::ContainerEvent(chunk) => {
                if chunk.group == "switchTeams" {
                    events.push(json!([chunk.time1, "switch"]));
                }
                if let Ok(Some(ev)) = native_event(&chunk) {
                    let t = ev.time_ms();
                    events.push(match ev.kind {
                        GameplayKind::RoundStarted { round_number } => json!([t, "round", round_number]),
                        GameplayKind::CharacterDeath { killer, victim } => {
                            json!([t, "kill", killer.net_guid, victim.net_guid])
                        }
                        GameplayKind::SpikePlanted => json!([t, "plant"]),
                        GameplayKind::SpikeDefused => json!([t, "defuse"]),
                        GameplayKind::SpikeExploded => json!([t, "detonate"]),
                        _ => Value::Null,
                    });
                }
            }
            _ => {}
        }
        Ok(())
    });

    if let Err(e) = summary {
        return Err(e.to_string());
    }
    events.retain(|e| !e.is_null());

    let classes: BTreeMap<String, String> =
        classes.into_iter().map(|(k, v)| (k.to_string(), v)).collect();
    let subjects: BTreeMap<String, String> =
        subjects.into_iter().map(|(k, v)| (k.to_string(), v)).collect();
    // Movement is the bulk: round to 1 cm / 0.1 degree and pass it as a flat list.
    let mv: Vec<Value> = mv
        .chunks_exact(5)
        .flat_map(|r| {
            [
                json!(r[0] as u32),
                json!(r[1] as u32),
                json!(r[2].round() as i32),
                json!(r[3].round() as i32),
                json!((r[4] * 10.0).round() / 10.0),
            ]
        })
        .collect();

    // Only the guns someone actually held.
    let mut held: std::collections::BTreeSet<u32> = equips.iter().map(|e| e[2]).collect();
    held.extend(gun_own.iter().map(|e| e[1]));
    let guns: BTreeMap<String, String> = gun_classes
        .into_iter()
        .filter(|(k, _)| held.contains(k))
        .map(|(k, v)| (k.to_string(), v))
        .collect();
    equips.retain(|e| guns.contains_key(&e[2].to_string()));
    let armor: BTreeMap<String, &str> = armor_kinds.into_iter().map(|(k, v)| (k.to_string(), v)).collect();

    let held_ab: std::collections::BTreeSet<u32> = ab_own.iter().map(|e| e[1]).collect();
    let abilities: BTreeMap<String, String> = ab_classes
        .into_iter()
        .filter(|(k, _)| held_ab.contains(k))
        .map(|(k, v)| (k.to_string(), v))
        .collect();

    let used: std::collections::BTreeSet<i64> = pl_open.iter().map(|e| e[1]).collect();
    let placed: BTreeMap<String, String> = pl_kind
        .into_iter()
        .filter(|(k, _)| used.contains(&i64::from(*k)))
        .map(|(k, v)| (k.to_string(), v))
        .collect();

    Ok(json!({
        "placed": placed,
        "plOpen": pl_open,
        "plClose": pl_close,
        "plInst": pl_inst,
        "plLife": pl_life,
        "plPts": pl_pts,
        "abilities": abilities,
        "abOwn": ab_own,
        "abRes": ab_res,
        "abCd": ab_cd,
        "guns": guns,
        "equips": equips,
        "ult": ult,
        "life": life,
        "money": money,
        "assists": assists,
        "gunOwn": gun_own,
        "armor": armor,
        "armorOwn": armor_own,
        "armorBreak": armor_break,
        "armorLife": armor_life,
        "closed": closed,
        "meta": meta,
        "classes": classes,
        "spawned": spawned,
        "subjects": subjects,
        "owners": owners,
        "phases": phases,
        "events": events,
        "mv": mv,
    })
    .to_string())
}
