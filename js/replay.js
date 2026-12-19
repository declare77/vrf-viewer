// Replay data model + time queries.
// Schema (v1), produced by the sample generator now and by the WASM parser later:
// {
//   version: 1, source: "sample" | "vrf",
//   map: { name, coord: "uv" | "game", mapUrl? },   // uv = 0..1 minimap space
//   teams: { A: { name }, B: { name } },
//   players: [{ id, name, agent, team: "A"|"B" }],
//   rounds: [{ index, start, end, combat?, over?, attackers: "A"|"B", winner: "A"|"B"|null, site? }],  // combat = buy phase ends
//   tracks: { [playerId]: { t: [...], x: [...], y: [...], yaw: [...], hp: [...] } },  // t in s
//   events: [{ t, type: "kill"|"plant"|"defuse"|"detonate", killer?, victim?, player?, weapon?, x?, y? }],
//   utility: [{ t0, t1, kind: "smoke"|"molly"|"wall"|"flash", team, x, y, r?, x2?, y2? }],
//   vitals?: { [playerId]: { t: [...], hp: [...] } },      // health whenever it changed
//   ult?: { [playerId]: { t: [...], n: [...] } },          // ultimate points
//   loadout?: { [playerId]: [[t, gunKey]] }                // guns switched to, e.g. "Rifles/AK"
//   inv?: { [playerId]: [[t, primaryKey|null, sidearmKey|null]] }  // guns carried, when that changes
//   armor?: { [playerId]: [[t, "light"|"heavy"|"regen"|null, value]] }
//   credits?: { [playerId]: { t: [...], n: [...] } }
//   assists?: { [playerId]: { t: [...], n: [...] } }       // running total
//   abilities?: { [playerId]: { [abilityClass]: { res: { t, n }, cd: [[start, end|null]] } } }
// }
import { isSidearm, ULT_COST, ABILITIES, buySeconds, OT_START, drawVotesNeeded } from "./agents-data.js?v=20261219m";

export function normalize(raw) {
  if (!raw || raw.version !== 1) throw new Error("Unsupported replay data (expected version 1).");
  const r = structuredClone(raw);
  r.byId = Object.fromEntries(r.players.map(p => [p.id, p]));
  for (const id in r.tracks) {
    const tr = r.tracks[id];
    for (const k of ["t", "x", "y", "yaw", "hp"]) tr[k] = Float32Array.from(tr[k] || []);
  }
  r.events.sort((a, b) => a.t - b.t);
  r.rounds.sort((a, b) => a.index - b.index);
  r.duration = Math.max(...r.rounds.map(x => x.end));
  r.vitals ||= {}; r.ult ||= {}; r.loadout ||= {}; r.inv ||= {}; r.armor ||= {}; r.credits ||= {}; r.assists ||= {}; r.abilities ||= {};
  r.hasHp = Object.keys(r.vitals).length > 0 || Object.values(r.tracks).some(tr => tr.hp.length > 0);
  return r;
}

// Index of last sample with t <= time (binary search).
function idx(t, time) {
  let lo = 0, hi = t.length - 1;
  if (hi < 0 || time < t[0]) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (t[mid] <= time) lo = mid; else hi = mid - 1;
  }
  return lo;
}

function lerpAngle(a, b, f) {
  let d = ((b - a + 540) % 360) - 180;
  return a + d * f;
}

// Interpolated state of one player at `time`, or null if no data.
export function stateAt(replay, id, time) {
  const tr = replay.tracks[id];
  if (!tr) return null;
  const i = idx(tr.t, time);
  if (i < 0) return null;
  const j = Math.min(i + 1, tr.t.length - 1);
  const span = tr.t[j] - tr.t[i];
  // Don't interpolate across gaps (respawn / round change).
  const f = span > 0 && span < 1 ? (time - tr.t[i]) / span : 0;
  return {
    x: tr.x[i] + (tr.x[j] - tr.x[i]) * f,
    y: tr.y[i] + (tr.y[j] - tr.y[i]) * f,
    yaw: lerpAngle(tr.yaw[i], tr.yaw[j], f),
    hp: hpAt(replay, id, time),
  };
}

// Recent positions for trails.
export function trail(replay, id, time, seconds, step = 0.25) {
  const out = [];
  for (let s = time - seconds; s <= time; s += step) {
    const st = stateAt(replay, id, s);
    if (st) out.push(st);
  }
  return out;
}

export function roundAt(replay, time) {
  let r = replay.rounds[0];
  for (const x of replay.rounds) if (x.start <= time) r = x;
  return r;
}

// Times each player used their ultimate. Points fall from full to 0 when it's used.
// At half time everyone's points are zeroed in the same moment, so a drop that several
// players share is a reset, not a use; so is a drop from short of the full cost.
export function ultUses(replay) {
  if (replay._ultUses) return replay._ultUses;
  const drops = [], out = {}, ids = Object.keys(replay.ult);
  for (const id of ids) {
    out[id] = [];
    const u = replay.ult[id];
    for (let i = 1; i < u.n.length; i++) if (u.n[i] === 0 && u.n[i - 1] > 0) drops.push([u.t[i], id, u.n[i - 1]]);
  }
  const crowd = Math.max(3, Math.ceil(ids.length * 0.3));
  for (const [t, id, prev] of drops) {
    if (drops.filter(d => Math.abs(d[0] - t) < 0.5).length >= crowd) continue;
    if (prev < (ULT_COST[replay.byId[id]?.agent] || 6)) continue;
    out[id].push(t);
  }
  return (replay._ultUses = out);
}

// Round starts where the teams switch sides (half time and each overtime swap).
export function sideSwaps(replay) {
  return replay.rounds.filter((r, i) => i > 0 && r.attackers !== replay.rounds[i - 1].attackers);
}

// What the timeline marks for one player: kills, deaths and ultimates.
export function playerMarks(replay, id) {
  const p = replay.byId[id], kills = [], deaths = [];
  if (!p) return { kills, deaths, ults: [] };
  for (const e of replay.events) {
    if (e.type !== "kill") continue;
    if (e.victim === id) deaths.push(e);
    else if (e.killer === id && replay.byId[e.victim]?.team !== p.team) kills.push(e);
  }
  return { kills, deaths, ults: ultUses(replay)[id] || [] };
}

export function eventsIn(replay, t0, t1) {
  return replay.events.filter(e => e.t >= t0 && e.t <= t1);
}

export function isDead(replay, id, round, time) {
  return replay.events.some(e => e.type === "kill" && e.victim === id && e.t >= round.start && e.t <= time);
}

export function score(replay, upToIndex) {
  const s = { A: 0, B: 0 };
  for (const r of replay.rounds) if (r.index < upToIndex && r.winner) s[r.winner]++;
  return s;
}

// Role colours: attack red, defense blue, following each round's sides.
export const ROLE = { atk: "#ff4655", def: "#3d9bff" };
export const roleOf = (round, team) => (round && team === round.attackers ? "atk" : "def");
export const roleColor = (round, team) => ROLE[roleOf(round, team)];

// Kills and deaths per player up to `time`.
export function kdAt(replay, time) {
  const out = {};
  for (const p of replay.players) out[p.id] = { k: 0, d: 0 };
  for (const e of replay.events) {
    if (e.t > time) break;
    if (e.type !== "kill") continue;
    if (out[e.victim]) out[e.victim].d++;
    const k = replay.byId[e.killer], v = replay.byId[e.victim];
    if (k && v && k.team !== v.team) out[e.killer].k++;
  }
  return out;
}

// When a round's buy phase ends: as recorded, or else the competitive length for that round.
export function buyEnd(round) {
  return round.combat ?? Math.min(round.end, round.start + buySeconds(round.index + 1));
}
export const isOvertime = round => !!round && round.index + 1 >= OT_START;

// Score before a round and what the overtime rules say then: overtime starts at 12-12,
// a team then needs two rounds in a row, and before every second overtime round
// (13-13, 14-14, ...) the players may vote for a draw.
export function matchState(replay, round) {
  const s = score(replay, round.index), n = round.index + 1;
  const ot = n >= OT_START;
  const vote = ot && (n - OT_START) % 2 === 0 && n > OT_START && s.A === s.B ? drawVotesNeeded(s.A) : null;
  return { s, ot, otRound: ot ? n - OT_START + 1 : 0, vote };
}
// Who won the match by the end of `round` (inclusive): first to 13, or two clear in overtime.
export function matchWinner(replay, round) {
  const s = score(replay, round.index + 1);
  const hi = Math.max(s.A, s.B), lead = Math.abs(s.A - s.B);
  if (hi >= 13 && (s.A + s.B <= 24 ? true : lead >= 2) && lead >= 1) return s.A > s.B ? "A" : "B";
  return null;
}

// Valorant round clock: buy phase counts down to combat, then 1:40, or 0:45 once the spike is down.
export function roundClock(replay, round, time) {
  const evs = eventsIn(replay, round.start, Math.min(time, round.end));
  const plant = evs.find(e => e.type === "plant");
  const done = evs.find(e => e.type === "defuse" || e.type === "detonate") || (round.over != null && time >= round.over);
  if (plant && !done) return { phase: "spike", left: Math.max(0, 45 - (time - plant.t)) };
  if (done || (round.over != null && time >= round.over)) return { phase: "over", left: 0 };
  const be = buyEnd(round);
  if (time < be) return { phase: "buy", left: be - time };
  const c = be;
  return { phase: "combat", left: Math.max(0, 100 - (time - c)) };
}

function lastAt(t, vals, time, dflt) { const i = idx(t, time); return i < 0 ? dflt : vals[i]; }

export function hpAt(replay, id, time) {
  const v = replay.vitals[id];
  if (v) {
    // Everyone spawns at full health; a reading from an earlier round doesn't carry over.
    const i = idx(v.t, time);
    return i < 0 || v.t[i] < roundAt(replay, time).start ? 100 : v.hp[i];
  }
  const tr = replay.tracks[id];
  return tr && tr.hp.length ? lastAt(tr.t, tr.hp, time, 100) : 100;
}

export function ultAt(replay, id, time) {
  const u = replay.ult[id];
  return u ? lastAt(u.t, u.n, time, 0) : null;
}

export function creditsAt(replay, id, time) {
  const u = replay.credits[id];
  return u ? lastAt(u.t, u.n, time, null) : null;
}

export function assistsAt(replay, id, time) {
  const u = replay.assists[id];
  return u ? lastAt(u.t, u.n, time, 0) : null;
}

// Armour worn at `time`: { kind, value }, or null when none (never bought, broken, sold).
export function armorAt(replay, id, time) {
  const rows = replay.armor[id];
  if (!rows) return null;
  let cur = null;
  for (const r of rows) { if (r[0] > time) break; cur = r; }
  return cur && cur[1] ? { kind: cur[1], value: cur[2] } : null;
}

// The gun to show for a player: their primary if they carry one, otherwise their sidearm.
// Where the replay lists what each player carries, that follows buys, sells and pickups;
// otherwise fall back to the last primary they switched to since their last death.
export function weaponAt(replay, id, time) {
  const held = replay.inv[id];
  if (held) {
    let cur = null;
    for (const r of held) { if (r[0] > time) break; cur = r; }
    return cur ? cur[1] || cur[2] : null;
  }
  const lo = replay.loadout[id];
  if (!lo) return null;
  let died = -Infinity;
  for (const e of replay.events) { if (e.t > time) break; if (e.type === "kill" && e.victim === id) died = e.t; }
  // Everyone starts over with a Classic at half time (the first side swap).
  const half = replay.rounds.find((r, i) => i > 0 && r.attackers !== replay.rounds[i - 1].attackers);
  if (half && half.start <= time) died = Math.max(died, half.start - 0.001);
  let primary = null, side = null;
  for (const [t, key] of lo) {
    if (t > time) break;
    if (t <= died) continue;
    if (isSidearm(key)) side = key; else primary = key;
  }
  return primary || side;
}

// --- Abilities ---------------------------------------------------------------------
// Each player's three basic and signature abilities, joined to what the replay recorded
// for them. Agents whose replay class names are known match exactly; for the rest a
// recorded ability is paired by name, then by its charge count, and is marked unsure.
const squash = x => String(x).toLowerCase().replace(/[^a-z]/g, "");
const prettyClass = k => String(k).replace(/^Ability_/, "").split("_")
  .filter(w => w.length > 1 && !/^(production|signature|v\d)$/i.test(w)).slice(1).join(" ") || k;
export function abilitySlots(replay, id) {
  const cache = replay._abSlots ??= {};
  if (cache[id]) return cache[id];
  const p = replay.byId[id], ref = ABILITIES[p?.agent] || [], data = replay.abilities[id] || {};
  const keys = Object.keys(data), used = new Set();
  const take = (slot, k, guessed) => { slot.cls = k; slot.data = data[k]; slot.guessed = guessed; used.add(k); };
  const slots = ref.map(r => ({ ...r, hint: r.cls || null, cls: null, data: null, guessed: false }));
  for (const s of slots) {
    const k = keys.find(k => !used.has(k) && (k === s.name || (s.hint && k.includes(s.hint))));
    if (k) take(s, k, false);
  }
  const maxOf = k => Math.max(0, ...data[k].res.n);
  for (const s of slots) { // by name
    if (s.data) continue;
    const k = keys.find(k => !used.has(k) && squash(prettyClass(k)).length > 3 &&
      (squash(prettyClass(k)).includes(squash(s.name)) || squash(s.name).includes(squash(prettyClass(k)))));
    if (k) take(s, k, true);
  }
  for (const s of slots) { // by charge count, when only one recorded ability fits
    if (s.data) continue;
    const fit = keys.filter(k => !used.has(k) && maxOf(k) === s.max);
    if (fit.length === 1 && slots.filter(o => !o.data && o.max === s.max).length === 1) take(s, fit[0], true);
  }
  for (const k of keys) if (!used.has(k)) { // anything left: shown under the class's own name
    const spare = slots.find(s => !s.data && !s.pool);
    if (spare) take(spare, k, true);
    else slots.push({ name: prettyClass(k), max: maxOf(k) || 1, type: data[k].cd.length ? "timer" : "none", cls: k, data: data[k], guessed: true });
  }
  // Only abilities that really come back on a timer show a cooldown. When a guessed match put
  // the class that has recorded cooldowns on an ability without one (Fade's Seize in place of
  // Haunt, say), swap it onto the agent's timed ability.
  const timed = s => s.type === "timer" || s.type === "conditional_timer";
  for (const s of slots) {
    if (!timed(s) || s.data?.cd.length) continue;
    const o = slots.find(o => o !== s && !timed(o) && o.guessed && o.data?.cd.length && ref.includes(ref.find(r => r.name === o.name)));
    if (o && (!s.data || s.guessed)) { const [c, d] = [s.cls, s.data]; s.cls = o.cls; s.data = o.data; s.guessed = true; o.cls = c; o.data = d; }
  }
  for (const s of slots) if (s.pool) s.poolSlot = slots.find(o => o.name === s.pool) || null;
  return (cache[id] = slots);
}

// Every ability's state at `time`, worked out from the recorded data alone so scrubbing
// either way gives the same answer:
//   charges/max, cooling: { start, readyAt, remaining, cut } while a cooldown runs
//   (cut: the round ended before it finished, readyAt then is when it would have been),
//   kills: { have, need } towards a kill recharge once a charge is spent.
export function abilitiesAt(replay, id, time) {
  const round = roundAt(replay, time);
  const ownKills = (t0) => replay.events.filter(e => e.type === "kill" && e.killer === id && e.t > t0 && e.t <= time &&
    replay.byId[e.victim]?.team !== replay.byId[id]?.team).length;
  return abilitySlots(replay, id).map(s => {
    const src = s.poolSlot?.data || s.data;
    const out = { name: s.name, type: s.type, cd: s.cd || 0, note: s.note || "", guessed: s.guessed, recorded: !!src,
      charges: null, max: s.max, cooling: null, kills: null, lastUse: null };
    if (!src) return out;
    const { t, n } = src.res;
    const i = idx(t, time);
    out.charges = i < 0 ? 0 : n[i];
    out.max = Math.max(s.max, out.charges);
    // Last use this round: where the count last went down.
    for (let j = i; j > 0 && t[j] >= round.start; j--) if (n[j] < n[j - 1]) { out.lastUse = t[j]; break; }
    const coolable = s.type === "timer" || s.type === "conditional_timer";
    for (const [a, b] of (s.poolSlot || !coolable ? [] : s.data.cd)) {
      if (a > time || a < round.start - 0.5) continue;
      const end = b ?? round.end, roundOver = Math.abs(end - round.end) < 0.6;
      if (time >= end) continue;
      // With charges queued (two smokes used), each comes back cd seconds after the last.
      let base = a;
      for (let j = idx(t, a) + 1; j < t.length && t[j] <= time; j++) if (n[j] > n[j - 1]) base = t[j];
      let next = s.cd ? base + s.cd : end, cut = false;
      if (next > end + 0.3) { if (roundOver) cut = true; else next = end; }
      if (next < time) next = end;
      out.cooling = { start: base, readyAt: next, remaining: Math.max(0, next - time), cut, until: end };
      break;
    }
    if (s.type === "kill_reset" && s.kills && out.lastUse != null && out.charges < out.max)
      out.kills = { have: Math.min(s.kills, ownKills(out.lastUse)), need: s.kills };
    return out;
  });
}

// ---- Placed abilities on the map -------------------------------------------------------
// Sizes are in game units (1 m = 100). They are typical sizes, not read from the replay.
const PLACED_STYLE = [
  [/SmokeScreen/, { kind: "viperwall", r: 6000 }], // Viper's Toxic Screen: up to 60 m long
  [/SonarPing/, { kind: "pulse", r: 3000 }],
  [/SonarBolt/, { kind: "recon", r: 3000 }], // Sova's Recon Bolt: reveals within 30 m, two scans
  [/RevealDart/, { kind: "scan", r: 600 }],
  [/Explosion|Burst/, { kind: "burst", r: 400 }],
  [/Smoke/, { kind: "smoke", r: 410 }],
  [/^Patch_|Molotov|Fire|Decay|Poison|Acid/, { kind: "area", r: 450 }],
  [/Wall/, { kind: "wall", r: 500 }],
];
const SMOKE_R = { Wushu: 335 };
export function placedStyle(p) {
  if (p._st) return p._st;
  const hit = PLACED_STYLE.find(([re]) => re.test(p.cls));
  const st = { kind: "icon", r: 0, ...(hit ? hit[1] : {}) };
  if (st.kind === "smoke" && SMOKE_R[p.code]) st.r = SMOKE_R[p.code];
  return (p._st = st);
}
// Viper's Toxic Screen as runs of points up to `time`. The wall's emitters sit about 2 m
// apart, so a much bigger step means the wall went through a teleporter (Bind): the line
// stops at the way in and starts again at the way out, with nothing drawn across the map.
export const WALL_GAP = 800; // 8 m in game units
export function wallRuns(pts, time, gap = WALL_GAP) {
  const runs = [];
  let run = [];
  for (const q of pts || []) {
    if (q[0] > time + 0.05) break;
    const last = run[run.length - 1];
    if (last && Math.hypot(q[1] - last[1], q[2] - last[2]) > gap) { runs.push(run); run = []; }
    run.push(q);
  }
  if (run.length) runs.push(run);
  return runs;
}
// Pictures for some abilities, drawn at the ability's real size (radius in game units,
// 1 m = 100). Sizes are from outside sources, not the replay. Matched by agent and ability
// name, or by the agent's codename and the object's class when the name isn't known.
const ART = [
  { agent: "Omen", name: "Dark Cover", code: "Wraith", re: /Smoke/, img: "omen-dark-cover", r: 410 },
  { agent: "Jett", name: "Cloudburst", code: "Wushu", re: /Smoke/, img: "jett-cloudburst", r: 335 },
  { agent: "Clove", name: "Ruse", code: "Smonk", re: /NewSmoke/, img: "clove-ruse", r: 400 },
  { agent: "Brimstone", name: "Sky Smoke", code: "Sarge", re: /Smoke/, img: "brimstone-sky-smoke", r: 415 },
  { agent: "Brimstone", name: "Incendiary", code: "Sarge", re: /Molotov|Fire/, img: "brimstone-incendiary", r: 400 },
  { agent: "Astra", name: "Nebula", code: "Rift", re: /Smoke|Nebula/, img: "astra-nebula", r: 475 },
  { agent: "Harbor", name: "Cove", code: "Mage", re: /Cove|Sphere|Bubble|WorldSmoke/, img: "harbor-cove", r: 460 },
  { agent: "Viper", name: "Poison Cloud", code: "Pandemic", re: /SmokeGrenade|PoisonCloud|GasCloud|_4_Smoke/, img: "viper-poison-cloud", r: 450 },
  { agent: "Phoenix", name: "Hot Hands", code: "Phoenix", re: /Molotov|Fire/, img: "phoenix-hot-hands", r: 400 },
  { agent: "Gekko", name: "Mosh Pit", code: "AggroBot|Aggrobot", re: /ExplodeyPatch|Mosh/, img: "gekko-mosh-pit", r: 620 },
  { agent: "KAY/O", name: "FRAG/ment", code: "Grenadier", re: /Frag|Molly|Pulse/, img: "kayo-frag-ment", r: 400 },
  { agent: "Miks", name: "Waveform", code: "Iris", re: /Iris_E_Smoke|Waveform/, img: "miks-waveform", r: 472 },
  { agent: "Reyna", name: "Leer", code: "Vampire", re: /Nearsight/, img: "reyna-leer", r: 150, eye: true },
  { agent: "Fade", name: "Haunt", code: "BountyHunter", re: /LoSReveal|Haunt/, img: "fade-haunt", r: 150, eye: true, reveal: 3000 },
  { agent: "Sage", name: "Barrier Orb", code: "Thorne", re: /Wall/, img: "sage-barrier-orb", len: 1040, wall: true },
];
const sqz = x => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
export function placedArt(replay, p) {
  if (p._art !== undefined) return p._art;
  if (/Reclaim_Orb/.test(p.cls)) return (p._art = null); // Gekko's globule on the ground: a small icon, not the area
  const ab = placedAbility(replay, p), name = sqz(p.ability || ab.name), agent = sqz(ab.agent);
  let a = name && agent ? ART.find(e => sqz(e.agent) === agent && sqz(e.name) === name) : null;
  a ??= ART.find(e => e.code && new RegExp(`^(${e.code})$`).test(p.code) && e.re.test(p.cls) && (!agent || sqz(e.agent) === agent));
  a ??= ART.find(e => !e.code && e.re.test(p.cls));
  return (p._art = a ? { ...a, src: `img/abil/${a.img}.png?v=20261219m` } : null);
}
// Sage's wall comes as one object per segment: the segments laid together, in order along the wall.
export function wallGroup(replay, p) {
  if (p._grp) return p._grp;
  const g = (replay.placed || []).filter(q => q.code === p.code && q.cls === p.cls && q.by === p.by && Math.abs(q.t0 - p.t0) < 1);
  if (g.length >= 2) {
    const a = g[0], b = g.reduce((m, q) => Math.hypot(q.x - a.x, q.y - a.y) > Math.hypot(m.x - a.x, m.y - a.y) ? q : m, a);
    const dir = Math.atan2(b.y - a.y, b.x - a.x);
    const along = q => (q.x - a.x) * Math.cos(dir) + (q.y - a.y) * Math.sin(dir);
    [...g].sort((u, v) => along(u) - along(v)).forEach((q, i) => (q._grp = { n: g.length, dir, i: Math.min(3, i) }));
  } else p._grp = { n: 1, dir: null };
  return p._grp;
}
// What's on the ground at `time` in this round: started this round, not yet gone.
export function placedAt(replay, round, time) {
  const out = [];
  for (const p of replay.placed || []) {
    if (p.t0 > time) break;
    if (p.t0 < round.start - 0.5 || p.code === "Bomb") continue;
    if (p.x === 0 && p.y === 0) continue; // invisible controllers parked at the origin (Hush's ult)
    // A pawn with no recorded path (an older saved JSON) would sit frozen where it spawned.
    if (/^Pawn_/.test(p.cls) && !p.path) continue;
    const end = p.t1 ?? round.end;
    if (time <= Math.min(end, round.end)) out.push(p);
  }
  return out;
}
// Where a placed object is at `time`: its spawn spot, or for a moving pawn (drone, Wingman,
// Prowler), its recorded path, smoothed between samples.
export function placedPos(p, time) {
  const P = p.path;
  if (!P || !P.length) return { x: p.x, y: p.y, yaw: p.yaw, moving: false };
  if (time <= P[0][0]) return { x: P[0][1], y: P[0][2], yaw: P[0][3], moving: true };
  let lo = 0, hi = P.length - 1;
  if (time >= P[hi][0]) return { x: P[hi][1], y: P[hi][2], yaw: P[hi][3], moving: true };
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m][0] <= time) lo = m; else hi = m; }
  const a = P[lo], b = P[hi], k = b[0] > a[0] ? (time - a[0]) / (b[0] - a[0]) : 0;
  return { x: a[1] + (b[1] - a[1]) * k, y: a[2] + (b[2] - a[2]) * k, yaw: a[3], moving: true };
}
// Health now, and the most it was seen at, when the replay reports damage to it.
export function placedHealth(p, time) {
  if (!p.life) return null;
  let hp = null, max = 0;
  for (const [t, v] of p.life) { max = Math.max(max, v); if (t <= time) hp = v; }
  return hp == null ? null : { hp, max: Math.max(max, /Barrier|Sage|Thorne/.test(p.cls) ? 600 : 0) };
}
// Which of the thrower's abilities made it: the ability whose class sits in the same folder.
export function placedAbility(replay, p) {
  if (p._ab !== undefined) return p._ab;
  // Objects outside an Ability_ folder (Gekko's globules) carry the key in their class instead.
  const letter = (p.folder.match(/^Ability_(\w)/) || [])[1] || (p.cls.match(/_([CQEX4])_/) || [])[1];
  const owner = p.by && replay.byId[p.by];
  let name = null;
  if (owner && letter !== "X") {
    const slots = abilitySlots(replay, p.by).filter(s => s.cls), lc = s => s.toLowerCase(), code = lc(p.code);
    // Same key in the same agent folder; the game writes it both ways round
    // (Ability_Deadeye_4_Trap, Ability_Q_Aggrobot_SeekerNade), and Gekko's code in two casings.
    const keyed = !letter ? [] : slots.filter(s => lc(s.cls).includes(`_${code}_${lc(letter)}_`) || lc(s.cls).includes(`_${lc(letter)}_${code}_`));
    // Where that leaves a choice (or none), the ability whose class shares a word with the object's
    // (SeekerNade, Turret, ExplodeyPatch); C and 4 are the same key in different folders.
    const words = c => lc(c).split("_").filter(w => w.length > 3 && w !== code && !/^(ability|gameobject|pawn|patch|zone|reclaim|production)$/.test(w));
    const own = words(p.cls);
    const shares = s => words(s.cls).some(w => own.some(o => o.includes(w) || w.includes(o)));
    const slot = keyed.length === 1 ? keyed[0] : keyed.find(shares) || slots.find(shares) || keyed[0];
    name = slot?.name || null;
  }
  return (p._ab = { agent: owner?.agent || null, ult: letter === "X", name, team: owner?.team || null });
}
