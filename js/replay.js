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
// }
import { isSidearm, ULT_COST } from "./agents-data.js?v=20261218b";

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
  r.vitals ||= {}; r.ult ||= {}; r.loadout ||= {}; r.inv ||= {}; r.armor ||= {}; r.credits ||= {}; r.assists ||= {};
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

// Valorant round clock: buy phase counts down to combat, then 1:40, or 0:45 once the spike is down.
export function roundClock(replay, round, time) {
  const evs = eventsIn(replay, round.start, Math.min(time, round.end));
  const plant = evs.find(e => e.type === "plant");
  const done = evs.find(e => e.type === "defuse" || e.type === "detonate") || (round.over != null && time >= round.over);
  if (plant && !done) return { phase: "spike", left: Math.max(0, 45 - (time - plant.t)) };
  if (done || (round.over != null && time >= round.over)) return { phase: "over", left: 0 };
  if (round.combat != null && time < round.combat) return { phase: "buy", left: round.combat - time };
  const c = round.combat ?? round.start;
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
