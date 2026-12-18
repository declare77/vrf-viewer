// Turns the WASM parser's raw extraction (wasm/src/lib.rs) into replay schema v1.
// Pure functions only, so it runs in the worker and in Node tests alike.

const HIDDEN = -40000;

// "/Game/Characters/Wushu/Wushu_PC.Wushu_PC_C" -> "Wushu" (valorant-api developerName).
export function codenameFromClass(cp) {
  if (!cp) return null;
  const leaf = cp.split(/[/.]/).filter(Boolean).pop() || "";
  const m = leaf.match(/^(.+?)_PC(_C)?$/) || cp.match(/\/Characters\/([^/]+)\//);
  return m ? m[1] : null;
}

function lowerBound(arr, t) { // first index with arr[i] >= t
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < t) lo = m + 1; else hi = m; }
  return lo;
}

// Split players into two groups by where they stand early in a round (spawn rooms).
function twoMeans(points) {
  if (points.length < 2) return null;
  let a = points[0], b = points[0], far = -1;
  for (const p of points) { const d = (p.x - a.x) ** 2 + (p.y - a.y) ** 2; if (d > far) { far = d; b = p; } }
  let ca = { x: a.x, y: a.y }, cb = { x: b.x, y: b.y }, side = new Map();
  for (let it = 0; it < 8; it++) {
    const sa = [], sb = [];
    for (const p of points) {
      const da = (p.x - ca.x) ** 2 + (p.y - ca.y) ** 2, db = (p.x - cb.x) ** 2 + (p.y - cb.y) ** 2;
      (da <= db ? sa : sb).push(p); side.set(p.id, da <= db ? 0 : 1);
    }
    const mean = s => s.length ? { x: s.reduce((q, p) => q + p.x, 0) / s.length, y: s.reduce((q, p) => q + p.y, 0) / s.length } : null;
    ca = mean(sa) || ca; cb = mean(sb) || cb;
  }
  // Spawns are thousands of units apart; a weak split means players had already moved.
  if (Math.hypot(ca.x - cb.x, ca.y - cb.y) < 1500) return null;
  return side;
}

export function buildReplay(raw, opts = {}) {
  const meta = raw.meta || {};
  const classes = raw.classes || {};

  // --- Players: one per PlayerState, with every pawn it spawned.
  const pawnOwner = new Map(); // pawn -> player state (last non-zero declaration wins)
  for (const [, ps, pawn] of raw.spawned || []) if (pawn) pawnOwner.set(pawn, ps);

  // --- Tracks by pawn, then merged per player.
  const mv = raw.mv || [];
  const byPawn = new Map();
  for (let i = 0; i + 4 < mv.length; i += 5) {
    const pawn = mv[i];
    if (!pawnOwner.has(pawn)) continue;
    if (mv[i + 2] < HIDDEN || mv[i + 3] < HIDDEN) continue;
    let tr = byPawn.get(pawn); if (!tr) byPawn.set(pawn, tr = []);
    tr.push([mv[i + 1] / 1000, mv[i + 2], mv[i + 3], mv[i + 4]]);
  }
  const playerIds = [...new Set(pawnOwner.values())].filter(ps => [...pawnOwner].some(([pw, o]) => o === ps && byPawn.has(pw)));
  const pid = ps => `p${ps}`;
  const rows = new Map(playerIds.map(ps => [ps, []]));
  for (const [pawn, tr] of byPawn) rows.get(pawnOwner.get(pawn))?.push(...tr);
  const tracks = {};
  for (const [ps, r] of rows) {
    r.sort((a, b) => a[0] - b[0]);
    tracks[pid(ps)] = { t: r.map(x => x[0]), x: r.map(x => x[1]), y: r.map(x => x[2]), yaw: r.map(x => x[3]), hp: [] };
  }

  const agentOf = new Map();
  for (const [pawn, ps] of pawnOwner) {
    const code = codenameFromClass(classes[pawn]);
    if (code && !agentOf.has(ps)) agentOf.set(ps, code);
  }

  // Position of a player at time t (seconds), nearest sample.
  const posAt = (ps, t) => {
    const tr = tracks[pid(ps)]; if (!tr || !tr.t.length) return null;
    let i = lowerBound(tr.t, t); if (i >= tr.t.length) i = tr.t.length - 1;
    if (i > 0 && Math.abs(tr.t[i - 1] - t) < Math.abs(tr.t[i] - t)) i--;
    return Math.abs(tr.t[i] - t) < 3 ? { x: tr.x[i], y: tr.y[i] } : null;
  };

  // --- Rounds from native roundStarted events (deduplicated by number).
  const evs = (raw.events || []).slice().sort((a, b) => a[0] - b[0]);
  const starts = [];
  for (const e of evs) if (e[1] === "round" && !starts.some(s => s.n === e[2])) starts.push({ n: e[2], t: e[0] / 1000 });
  starts.sort((a, b) => a.t - b.t);
  const endT = Math.max(
    (meta.length_ms || 0) / 1000,
    ...Object.values(tracks).map(tr => tr.t.length ? tr.t[tr.t.length - 1] : 0),
    ...evs.map(e => e[0] / 1000));
  if (!starts.length) starts.push({ n: 0, t: Math.min(...Object.values(tracks).map(tr => tr.t[0] ?? Infinity), endT) });
  const rounds = starts.map((s, i) => ({ index: i, start: s.t, end: i + 1 < starts.length ? starts[i + 1].t : endT }));
  // Round phases (wire values): 3 buy, 4 combat, 5 round over. Used for the round timer.
  const phases = (raw.phases || []).map(([t, v]) => [t / 1000, v]).sort((a, b) => a[0] - b[0]);
  for (const r of rounds) {
    const inR = v => phases.find(([t, pv]) => pv === v && t >= r.start && t < r.end)?.[0];
    const c = inR(4), o = inR(5);
    if (c != null) r.combat = c;
    if (o != null) r.over = o;
  }

  // --- Teams: co-membership of spawn-room groups across rounds.
  const same = new Map(); const key = (a, b) => a < b ? `${a}|${b}` : `${b}|${a}`;
  for (const r of rounds) {
    const pts = playerIds.map(ps => { const p = posAt(ps, r.start + 2); return p && { id: ps, ...p }; }).filter(Boolean);
    const side = twoMeans(pts); if (!side) continue;
    for (const a of pts) for (const b of pts) if (a.id < b.id) {
      const k = key(a.id, b.id); same.set(k, (same.get(k) || 0) + (side.get(a.id) === side.get(b.id) ? 1 : -1));
    }
  }
  // Kills are (almost always) between teams.
  const kills = evs.filter(e => e[1] === "kill");
  for (const [, , k, v] of kills) {
    const a = pawnOwner.get(k), b = pawnOwner.get(v);
    if (a != null && b != null && a !== b) same.set(key(a, b), (same.get(key(a, b)) || 0) - 0.5);
  }
  const team = new Map();
  const order = playerIds.slice().sort((a, b) => a - b);
  if (order.length) team.set(order[0], "A");
  // Greedy: place the player with the strongest link to someone placed, repeat.
  while (team.size < order.length) {
    let best = null, bestScore = -Infinity;
    for (const p of order) if (!team.has(p)) {
      let sA = 0, sB = 0;
      for (const [q, tq] of team) { const s = same.get(key(p, q)) || 0; if (tq === "A") sA += s; else sB += s; }
      const pick = sA - sB >= 0 ? "A" : "B", strength = Math.abs(sA - sB);
      if (strength > bestScore) { bestScore = strength; best = [p, pick]; }
    }
    team.set(best[0], best[1]);
  }

  // --- Spike custody: the pawn holding the spike in a round is an attacker.
  const carriers = (raw.owners || []).filter(o => pawnOwner.has(o[2])).map(o => ({ t: o[0] / 1000, ps: pawnOwner.get(o[2]) }));
  const switches = evs.filter(e => e[1] === "switch").map(e => e[0] / 1000);
  for (const r of rounds) {
    const votes = { A: 0, B: 0 };
    for (const c of carriers) if (c.t >= r.start && c.t < r.end) votes[team.get(c.ps)]++;
    r.attackers = votes.A === votes.B ? null : votes.A > votes.B ? "A" : "B";
  }
  // Rounds without a carrier: same side as the nearest known round, flipped once per side switch between them.
  const swapsBetween = (t0, t1) => switches.filter(s => s > Math.min(t0, t1) && s <= Math.max(t0, t1)).length;
  for (const r of rounds) if (!r.attackers) {
    let ref = null, d = Infinity;
    for (const q of rounds) if (q.attackers && Math.abs(q.index - r.index) < d) { d = Math.abs(q.index - r.index); ref = q; }
    r.attackers = ref ? (swapsBetween(ref.start, r.start) % 2 ? (ref.attackers === "A" ? "B" : "A") : ref.attackers) : "A";
  }

  // --- Events in schema v1.
  const events = [];
  let lastCarrier = null; let ci = 0;
  for (const e of evs) {
    const t = e[0] / 1000;
    while (ci < carriers.length && carriers[ci].t <= t) lastCarrier = carriers[ci++].ps;
    if (e[1] === "kill") {
      const k = pawnOwner.get(e[2]), v = pawnOwner.get(e[3]);
      if (v == null) continue;
      const p = posAt(v, t);
      events.push({ t, type: "kill", killer: k != null ? pid(k) : null, victim: pid(v), x: p?.x, y: p?.y });
    } else if (e[1] === "plant") {
      const p = lastCarrier != null ? posAt(lastCarrier, t) : null;
      events.push({ t, type: "plant", player: lastCarrier != null ? pid(lastCarrier) : null, x: p?.x, y: p?.y });
    } else if (e[1] === "defuse" || e[1] === "detonate") {
      events.push({ t, type: e[1] });
    }
  }

  // --- Winners.
  for (const r of rounds) {
    const inR = events.filter(e => e.t >= r.start && e.t < r.end);
    const def = r.attackers === "A" ? "B" : "A";
    const dead = side => new Set(inR.filter(e => e.type === "kill" && team.get(+e.victim.slice(1)) === side).map(e => e.victim)).size;
    const size = side => playerIds.filter(ps => team.get(ps) === side && posAt(ps, r.start + 2)).length || 5;
    const planted = inR.some(e => e.type === "plant");
    if (inR.some(e => e.type === "detonate")) r.winner = r.attackers;
    else if (inR.some(e => e.type === "defuse")) r.winner = def;
    else if (dead(def) >= size(def)) r.winner = r.attackers;
    else if (planted) r.winner = r.attackers; // spike went off, or defenders ran out of time to defuse
    else if (dead(r.attackers) >= size(r.attackers)) r.winner = def;
    else r.winner = def; // time ran out before a plant
  }

  const names = opts.names || {};
  const players = playerIds.map(ps => {
    const agent = agentOf.get(ps) || "Unknown";
    return { id: pid(ps), agent, name: names[agent] || agent, team: team.get(ps) || "A" };
  });
  // Two players on one agent in the same team (custom games): number them.
  const seen = {};
  for (const p of players) { const k = p.team + p.name; seen[k] = (seen[k] || 0) + 1; if (seen[k] > 1) p.name += ` ${seen[k]}`; }

  // --- Health: each body's health section is the one that resets to 100 each round.
  const lifeBy = new Map(); // pawn -> Map(section -> rows)
  for (const [t, pawn, sec, v10] of raw.life || []) {
    if (!pawnOwner.has(pawn)) continue;
    let m = lifeBy.get(pawn); if (!m) lifeBy.set(pawn, m = new Map());
    let rows = m.get(sec); if (!rows) m.set(sec, rows = []);
    rows.push([t / 1000, v10 / 10]);
  }
  const vitals = {};
  for (const [pawn, m] of lifeBy) {
    let best = null, n100 = 0;
    for (const [sec, rows] of m) { const n = rows.filter(r => r[1] === 100).length; if (n > n100) { n100 = n; best = sec; } }
    if (best == null) continue;
    const id = pid(pawnOwner.get(pawn));
    const v = vitals[id] ??= [];
    v.push(...m.get(best));
  }
  for (const id in vitals) {
    const rows = vitals[id].sort((a, b) => a[0] - b[0]);
    vitals[id] = { t: rows.map(r => r[0]), hp: rows.map(r => Math.max(0, Math.round(r[1]))) };
  }

  // --- Ultimate points, on the player state.
  const ult = {};
  for (const [t, ps, n] of raw.ult || []) {
    if (!playerIds.includes(ps)) continue;
    const u = ult[pid(ps)] ??= { t: [], n: [] };
    u.t.push(t / 1000); u.n.push(n);
  }

  // --- Guns each body switched to, as the gun's folder (e.g. "Rifles/AK").
  const gunKey = cp => (String(cp).match(/\/Equippables\/Guns\/(.+)\/[^/]+$/) || [])[1] || null;
  const loadout = {};
  for (const [t, pawn, g] of raw.equips || []) {
    const key = gunKey((raw.guns || {})[g]);
    if (!key || !pawnOwner.has(pawn)) continue;
    (loadout[pid(pawnOwner.get(pawn))] ??= []).push([t / 1000, key]);
  }
  for (const id in loadout) loadout[id].sort((a, b) => a[0] - b[0]);

  const mapName = String(meta.map || "").split("/").pop() || "Unknown map";
  return {
    version: 1, source: "vrf",
    build: meta.branch,
    map: { name: mapName, coord: "game", mapUrl: meta.map },
    teams: { A: { name: "Left team" }, B: { name: "Right team" } },
    players, rounds, tracks, events, utility: [],
    vitals, ult, loadout,
  };
}
