// Replay data model + time queries.
// Schema (v1), produced by the sample generator now and by the WASM parser later:
// {
//   version: 1, source: "sample" | "vrf",
//   map: { name, coord: "uv" | "game", mapUrl? },   // uv = 0..1 minimap space
//   teams: { A: { name }, B: { name } },
//   players: [{ id, name, agent, team: "A"|"B" }],
//   rounds: [{ index, start, end, attackers: "A"|"B", winner: "A"|"B"|null, site? }],
//   tracks: { [playerId]: { t: [...], x: [...], y: [...], yaw: [...], hp: [...] } },  // t in s
//   events: [{ t, type: "kill"|"plant"|"defuse"|"detonate", killer?, victim?, player?, weapon?, x?, y? }],
//   utility: [{ t0, t1, kind: "smoke"|"molly"|"wall"|"flash", team, x, y, r?, x2?, y2? }]
// }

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
    hp: tr.hp.length ? tr.hp[i] : 100,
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
