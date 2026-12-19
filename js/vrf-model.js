import { isSidearm } from "./agents-data.js?v=20261219m";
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

  // --- What each player carries: every gun and armour item names the body holding it,
  // and the item goes away when it's sold, used up or the round resets. Replaying those
  // changes in order follows buys, sells, rebuys, drops and pickups.
  const ownerPid = o => (pawnOwner.has(o) ? pid(pawnOwner.get(o)) : null);
  const steps = []; // [t, kind, item, owner?]
  for (const [t, g, o] of raw.gunOwn || []) steps.push([t, "gun", g, o]);
  for (const [t, a, o] of raw.armorOwn || []) steps.push([t, "armor", a, o]);
  for (const [t, x] of raw.closed || []) steps.push([t, "close", x]);
  for (const [t, a] of raw.armorBreak || []) steps.push([t, "break", a]);
  steps.sort((x, y) => x[0] - y[0]);
  const armorKind = raw.armor || {}, guns = raw.guns || {};
  const holder = new Map(); // item -> [pid, since]
  const broken = new Set();
  const inv = {}, armorHeld = {};
  const lastInv = {}, lastArm = {};
  const snapshot = (id, t) => {
    let primary = null, side = null, pT = -1, sT = -1, arm = null, aT = -1;
    for (const [item, [who, since]] of holder) {
      if (who !== id) continue;
      if (armorKind[item]) { if (!broken.has(item) && since > aT) { arm = item; aT = since; } continue; }
      const key = gunKey(guns[item]); if (!key) continue;
      if (isSidearm(key)) { if (since > sT) { side = key; sT = since; } }
      else if (since > pT) { primary = key; pT = since; }
    }
    const k1 = `${primary}|${side}`;
    if (lastInv[id] !== k1) { lastInv[id] = k1; (inv[id] ??= []).push([t, primary, side]); }
    if (lastArm[id] !== arm) { lastArm[id] = arm; (armorHeld[id] ??= []).push([t, arm]); }
  };
  for (let i = 0; i < steps.length;) {
    const t = steps[i][0], touched = new Set();
    for (; i < steps.length && steps[i][0] === t; i++) {
      const [, kind, item, o] = steps[i];
      const prev = holder.get(item);
      if (prev) touched.add(prev[0]);
      if (kind === "close") { holder.delete(item); broken.delete(item); continue; }
      if (kind === "break") { broken.add(item); continue; }
      const who = ownerPid(o);
      if (!who) { holder.delete(item); continue; }
      if (!prev || prev[0] !== who) { holder.set(item, [who, t]); broken.delete(item); }
      touched.add(who);
    }
    for (const id of touched) snapshot(id, t / 1000);
  }
  // Round resets drop and re-give items within a fraction of a second; skip those blips.
  const steady = rows => rows.filter((r, j) => !(rows[j + 1] && rows[j + 1][0] - r[0] < 0.3));
  for (const id in inv) inv[id] = steady(inv[id]);
  for (const id in armorHeld) armorHeld[id] = steady(armorHeld[id]);
  // Armour value: full when bought, then whatever its damage section reports.
  const FULL = { light: 25, heavy: 50, regen: 25 };
  const armorVals = new Map(); // armour item -> [[t, value]]
  const addVal = (item, t, v) => { let r = armorVals.get(item); if (!r) armorVals.set(item, r = []); r.push([t, v]); };
  for (const [t, , sec, v10] of raw.life || []) if (armorKind[sec - 2]) addVal(sec - 2, t / 1000, v10 / 10);
  for (const [t, a, v10] of raw.armorLife || []) if (armorKind[a]) addVal(a, t / 1000, v10 / 10);
  for (const r of armorVals.values()) r.sort((x, y) => x[0] - y[0]);
  const armor = {};
  for (const id in armorHeld) {
    const rows = [];
    for (let j = 0; j < armorHeld[id].length; j++) {
      const [t0, item] = armorHeld[id][j], t1 = armorHeld[id][j + 1]?.[0] ?? Infinity;
      if (item == null) { rows.push([t0, null, 0]); continue; }
      const kind = armorKind[item];
      rows.push([t0, kind, FULL[kind]]);
      for (const [t, v] of armorVals.get(item) || []) if (t > t0 && t < t1) rows.push([t, kind, Math.max(0, Math.round(v))]);
    }
    armor[id] = rows;
  }

  // --- Credits and assists, on the player state.
  const series = rows => {
    const out = {};
    for (const [t, ps, n] of rows || []) {
      if (!playerIds.includes(ps)) continue;
      const u = out[pid(ps)] ??= { t: [], n: [] };
      u.t.push(t / 1000); u.n.push(n);
    }
    return out;
  };
  const credits = series(raw.money), assists = series(raw.assists);

  // --- Abilities: each ability actor names the body holding it (briefly 0 at round
  // changes), its charges left, and when its cooldown is running.
  const abClass = raw.abilities || {};
  const abSteps = [];
  for (const [t, a, o] of raw.abOwn || []) abSteps.push([t, 0, a, o]);
  for (const [t, a, n] of raw.abRes || []) abSteps.push([t, 1, a, n]);
  for (const [t, a, on] of raw.abCd || []) abSteps.push([t, 2, a, on]);
  abSteps.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const abOwner = new Map(); // ability actor -> pid
  const abilities = {}; // pid -> class -> { res: {t, n}, cd: [[start, end]] }
  for (const [t, kind, a, v] of abSteps) {
    if (kind === 0) { const who = ownerPid(v); if (who) abOwner.set(a, who); continue; }
    const who = abOwner.get(a), cls = abClass[a];
    if (!who || !cls) continue;
    const slot = (abilities[who] ??= {})[cls] ??= { res: { t: [], n: [] }, cd: [] };
    if (kind === 1) {
      const u = slot.res, last = u.n.length - 1;
      if (last >= 0 && u.t[last] === t / 1000) u.n[last] = v;
      else if (last < 0 || u.n[last] !== v) { u.t.push(t / 1000); u.n.push(v); }
    } else if (v) {
      const open = slot.cd[slot.cd.length - 1];
      if (!open || open[1] != null) slot.cd.push([t / 1000, null]);
    } else {
      const open = slot.cd[slot.cd.length - 1];
      if (open && open[1] == null) open[1] = t / 1000;
    }
  }

  // Placed abilities and the planted spike: where each appeared, until when, who threw it,
  // and its health when the replay reports damage to it.
  const plKind = raw.placed || {}, plThrower = new Map(), plEnd = new Map(), plLife = new Map();
  for (const [o, pawn] of raw.plInst || []) { const who = ownerPid(pawn); if (who) plThrower.set(o, who); }
  for (const [t, o] of raw.plClose || []) if (!plEnd.has(o)) plEnd.set(o, t / 1000);
  for (const [t, o, hp] of raw.plLife || []) { const l = plLife.get(o) || []; l.push([t / 1000, hp / 10]); plLife.set(o, l); }
  const plPts = new Map(); // Viper's wall: the points it was laid along, as the replay records them
  for (const [t, o, x, y] of raw.plPts || []) { const l = plPts.get(o) || []; l.push([t / 1000, x, y]); plPts.set(o, l); }
  // Drones and other pawns (Sova's Owl Drone, Fade's Prowler, Gekko's Wingman, Skye's Trailblazer)
  // move like players do: keep each one's path so the map can show it travelling.
  const pawnPath = new Map();
  for (const [o, k] of Object.entries(plKind)) if (/\|Pawn_/.test(k)) pawnPath.set(+o, []);
  if (pawnPath.size) for (let i = 0; i + 4 < mv.length; i += 5) {
    const l = pawnPath.get(mv[i]);
    if (l && mv[i + 2] >= HIDDEN && mv[i + 3] >= HIDDEN) l.push([mv[i + 1] / 1000, mv[i + 2], mv[i + 3], mv[i + 4]]);
  }
  const placed = [];
  for (const [t, o, x, y, yaw] of raw.plOpen || []) {
    const k = plKind[o]; if (!k) continue;
    const [code, folder, cls] = k.split("|");
    placed.push({ t0: t / 1000, t1: plEnd.get(o) ?? null, x, y, yaw: yaw == null || yaw === -999 ? null : yaw,
      code, folder, cls, by: plThrower.get(o) || null, life: plLife.get(o) || null, pts: plPts.get(o) || null,
      ...(pawnPath.get(o)?.length ? { path: pawnPath.get(o).sort((a, b) => a[0] - b[0]) } : {}) });
  }
  placed.sort((a, b) => a.t0 - b.t0);
  // Gekko's Dizzy: the replay keeps where she was thrown and, as her globule, where she landed
  // (it drops the moment she ends). Fly her in a straight line between the two.
  for (const d of placed) if (/OrbSpawner/.test(d.cls) && d.t1 != null) {
    const o = placed.find(q => /Reclaim_Orb_Turret/.test(q.cls) && q.by === d.by && Math.abs(q.t0 - d.t1) < 0.5);
    if (o) d.path = [[d.t0, d.x, d.y, d.yaw], [d.t1, o.x, o.y, d.yaw]];
  }
  // Sova's drone dart is fired by the drone, not by Sova: credit it to the drone that was out.
  for (const d of placed) if (!d.by && /Drone_RevealDart/.test(d.cls)) {
    const o = placed.find(q => q.by && q.path && q.code === d.code && q.t0 <= d.t0 && (q.t1 ?? Infinity) >= d.t0 - 1);
    if (o) d.by = o.by;
  }
  // A recon dart stays in view through the scans it sends out from the same spot.
  for (const b of placed) if (/SonarBolt/.test(b.cls) && b.t1 != null) for (const q of placed)
    if (/SonarPing/.test(q.cls) && q.t0 >= b.t0 && q.t0 - b.t0 < 6 && Math.hypot(q.x - b.x, q.y - b.y) < 300 && q.t1 > b.t1) b.t1 = q.t1;
  // The spike sits where the planted bomb appeared, not where the planter stood.
  for (const e of events) if (e.type === "plant") {
    const b = placed.find(p => p.code === "Bomb" && Math.abs(p.t0 - e.t) < 3);
    if (b) { e.x = b.x; e.y = b.y; }
  }

  const mapName = String(meta.map || "").split("/").pop() || "Unknown map";
  return {
    version: 1, source: "vrf",
    build: meta.branch,
    map: { name: mapName, coord: "game", mapUrl: meta.map },
    teams: { A: { name: "Left team" }, B: { name: "Right team" } },
    players, rounds, tracks, events, utility: [],
    vitals, ult, loadout, inv, armor, credits, assists, abilities, placed,
  };
}
