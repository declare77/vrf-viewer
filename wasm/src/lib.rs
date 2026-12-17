//! Browser bridge for the VRF replay viewer.
//!
//! Reads a whole VALORANT `.vrf` with vrfkit and returns only what the minimap
//! needs, as one JSON string. Player, team and round assembly happens in
//! `js/vrf-model.js`, so this side stays a thin, faithful extraction.

use std::collections::BTreeMap;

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

    let summary = ReplayReader::new().read(bytes, |event| -> Result<(), String> {
        match event {
            ReplayEvent::Metadata(m) => meta = meta_json(m),
            ReplayEvent::Records(rec) => {
                for a in rec.actors {
                    if let Some(cp) = &a.class_path {
                        if cp.contains("_PC_C") || cp.contains("BombEquippable") {
                            classes.insert(a.actor_net_guid, cp.clone());
                        }
                    }
                }
                for f in rec.fields {
                    match f.field_name.as_deref() {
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
                                if classes.get(&f.actor_net_guid).is_some_and(|c| c.contains("BombEquippable")) {
                                    owners.push([i64::from(f.time_ms), i64::from(f.actor_net_guid), v]);
                                }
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

    Ok(json!({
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
