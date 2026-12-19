import { ABILITIES } from "./agents-data.js?v=20261218p";
// Deterministic sample match on a made-up arena, in minimap (uv) space.
// Lets the player be built and tested before the .vrf parser runs in the browser.

export const ARENA = {
  walls: [
    [0.30, 0.38, 0.13, 0.34], [0.57, 0.38, 0.13, 0.34],   // mid blocks
    [0.05, 0.05, 0.12, 0.12], [0.83, 0.05, 0.12, 0.12],   // corners
    [0.40, 0.18, 0.20, 0.08],                              // heaven
    [0.05, 0.62, 0.10, 0.20], [0.85, 0.62, 0.10, 0.20],
  ],
  sites: { A: [0.20, 0.26], B: [0.80, 0.26] },
  labels: [["A", 0.20, 0.26], ["B", 0.80, 0.26], ["MID", 0.5, 0.55], ["ATK SPAWN", 0.5, 0.93], ["DEF SPAWN", 0.5, 0.06]],
};

function rng(seed) { // mulberry32
  return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const ROUTES = {
  A: [[[0.50, 0.90], [0.24, 0.80], [0.20, 0.55], [0.21, 0.32]],
      [[0.50, 0.90], [0.50, 0.75], [0.48, 0.45], [0.30, 0.30]]],
  B: [[[0.50, 0.90], [0.76, 0.80], [0.80, 0.55], [0.79, 0.32]],
      [[0.50, 0.90], [0.50, 0.75], [0.52, 0.45], [0.70, 0.30]]],
};
const HOLDS = { A: [[0.10, 0.22], [0.26, 0.14], [0.38, 0.30]], B: [[0.90, 0.22], [0.74, 0.14], [0.62, 0.30]], MID: [[0.50, 0.33]] };

const ROSTER = [
  ["p1", "Stephan", "Jett", "A"], ["p2", "Habibi", "Omen", "A"], ["p3", "Rook", "Sova", "A"],
  ["p4", "Tilt", "Killjoy", "A"], ["p5", "Nova", "Breach", "A"],
  ["p6", "Vex", "Reyna", "B"], ["p7", "Mako", "Viper", "B"], ["p8", "Quill", "Cypher", "B"],
  ["p9", "Drift", "Skye", "B"], ["p10", "Echo", "Sage", "B"],
];

// site, attacker team, outcome script: kills [[secondsIntoRound, killerTeam]], defuse?
const SCRIPT = [
  { site: "A", atk: "A", kills: [[22, "A"], [25, "B"], [27, "A"], [34, "A"], [40, "A"]] },
  { site: "B", atk: "A", kills: [[20, "B"], [24, "B"], [31, "A"], [36, "B"], [44, "B"], [47, "B"]] },
  // Sides swap here, as at half time.
  { site: "A", atk: "B", kills: [[19, "B"], [23, "B"], [29, "A"], [38, "B"]], defuse: true },
  { site: "B", atk: "B", kills: [[21, "B"], [26, "B"], [28, "B"], [33, "A"], [41, "B"], [45, "B"]] },
];

export function sampleMatch() {
  const R = rng(1337);
  const HZ = 20, SPEED = 0.065, BUY = 6;
  const players = ROSTER.map(([id, name, agent, team]) => ({ id, name, agent, team }));
  const tracks = Object.fromEntries(players.map(p => [p.id, { t: [], x: [], y: [], yaw: [], hp: [] }]));
  const events = [], utility = [], rounds = [], placed = [];
  let clock = 0;

  SCRIPT.forEach((sc, ri) => {
    const start = clock, atk = sc.atk, def = atk === "A" ? "B" : "A";
    const site = ARENA.sites[sc.site];
    const st = {};
    players.forEach((p, k) => {
      const isAtk = p.team === atk;
      const spawn = isAtk ? [0.44 + (k % 5) * 0.03, 0.90] : [0.44 + (k % 5) * 0.03, 0.08];
      let path;
      if (isAtk) {
        const route = ROUTES[sc.site][k % 5 < 3 ? 0 : 1];
        path = [spawn, ...route.slice(1).map(([x, y], q, arr) => { const j = q === arr.length - 1 ? .12 : .04; return [x + (R() - .5) * j, y + (R() - .5) * j]; })];
      } else {
        const pool = (k % 5) < 2 ? HOLDS.A : (k % 5) < 4 ? HOLDS.B : HOLDS.MID;
        const h = pool[Math.floor(R() * pool.length)];
        path = [spawn, [spawn[0], 0.16], [h[0] + (R() - .5) * .03, h[1] + (R() - .5) * .03]];
      }
      st[p.id] = { p, x: spawn[0], y: spawn[1], yaw: isAtk ? -90 : 90, hp: 100, alive: true,
        path, seg: 1, wait: isAtk ? R() * 3 : 0, isAtk };
    });

    // Utility, placed as the real game places it (sizes come from the game's own, scaled to the arena).
    const pl = (by, code, cls, ability, t0, t1, x, y, extra = {}) =>
      placed.push({ t0: start + t0, t1: start + t1, x, y, yaw: null, code, folder: "", cls, by, life: null, ability, ...extra });
    const side = sc.site === "A" ? -1 : 1;
    if (atk === "A") { // Omen and Jett smoke the site entrances
      pl("p2", "Wraith", "Zone_Wraith_4_Smoke", "Dark Cover", BUY + 12, BUY + 27, site[0] + 0.06, site[1] - 0.04);
      pl("p1", "Wushu", "GameObject_Wushu_4_SmokeZone", "Cloudburst", BUY + 13, BUY + 17.5, sc.site === "A" ? 0.33 : 0.67, 0.36);
      // Viper walls off the site from the defence; Sage blocks the main entrance.
      const wy = site[1] + 0.13, x0 = site[0] - side * 0.02, pts = [];
      for (let i = 0; i <= 30; i++) pts.push([start + BUY + 3 + i * 0.03, x0 - side * i * (200 / 8000), wy - i * 0.0012]);
      pl("p7", "Pandemic", "GameObject_Pandemic_E_SmokeScreenManager", "Toxic Screen", BUY + 3, BUY + 48, x0, wy, { yaw: side > 0 ? 180 : 0, pts });
      for (let i = 0; i < 4; i++) pl("p10", "Thorne", "GameObject_Thorne_E_Wall_Segment_Fortifying", "Barrier Orb", BUY + 5, BUY + 45,
        site[0] + side * 0.11 + (i - 1.5) * (260 / 8000) * 0, site[1] + 0.02 + (i - 1.5) * (260 / 8000));
      pl("p6", "Vampire", "GameObject_Vampire_4_NearsightAOE_Source", "Leer", BUY + 15, BUY + 17, site[0] + 0.02, site[1] + 0.16);
      pl("p3", "Hunter", "GameObject_Hunter_Q_SonarBolt", "Recon Bolt", BUY + 10, BUY + 14.2, site[0] + side * 0.04, site[1] - 0.03);
    } else { // Viper and Reyna attack after the swap
      pl("p7", "Pandemic", "GameObject_Pandemic_4_SmokeGrenade", "Poison Cloud", BUY + 12, BUY + 40, site[0] + 0.06, site[1] - 0.04);
      pl("p2", "Wraith", "Zone_Wraith_4_Smoke", "Dark Cover", BUY + 4, BUY + 19, sc.site === "A" ? 0.33 : 0.67, 0.30);
      pl("p6", "Vampire", "GameObject_Vampire_4_NearsightAOE_Source", "Leer", BUY + 14, BUY + 16, site[0] + 0.03, site[1] + 0.2);
      utility.push({ t0: start + BUY + 3, t1: start + BUY + 50, kind: "wall", team: def, x: site[0] - 0.08, y: site[1] + 0.12, x2: site[0] + 0.08, y2: site[1] + 0.12 });
    }

    let planted = null, end = null, winner = null, killI = 0;
    const alive = t => Object.values(st).filter(s => s.alive && s.p.team === t);
    for (let step = 0; ; step++) {
      const tr = step / HZ, t = start + tr;
      // Movement
      for (const s of Object.values(st)) {
        if (!s.alive) continue;
        const moving = tr > BUY + s.wait && s.seg < s.path.length;
        if (moving) {
          const [tx, ty] = s.path[s.seg];
          const dx = tx - s.x, dy = ty - s.y, d = Math.hypot(dx, dy);
          const v = SPEED / HZ * (s.isAtk ? 0.9 : 1);
          if (d < v) { s.x = tx; s.y = ty; s.seg++; if (s.isAtk) s.wait += 1 + R() * 2; }
          else { s.x += dx / d * v; s.y += dy / d * v; s.yaw = Math.atan2(dy, dx) * 180 / Math.PI; }
        } else if (tr > BUY) {
          // Holding: look toward the nearest live enemy, with a little sway.
          const foes = alive(s.isAtk ? def : atk);
          let best = null, bd = 9;
          for (const f of foes) { const d = Math.hypot(f.x - s.x, f.y - s.y); if (d < bd) { bd = d; best = f; } }
          const target = best ? Math.atan2(best.y - s.y, best.x - s.x) * 180 / Math.PI : s.yaw;
          s.yaw += (((target - s.yaw + 540) % 360) - 180) * 0.05 + Math.sin(t * 2 + s.x * 40) * 0.6;
        }
        const T = tracks[s.p.id];
        T.t.push(+t.toFixed(3)); T.x.push(+s.x.toFixed(4)); T.y.push(+s.y.toFixed(4)); T.yaw.push(+s.yaw.toFixed(1)); T.hp.push(s.hp);
      }
      // Scripted kills: nearest live pair, killer from the scripted team.
      while (killI < sc.kills.length && tr >= BUY + sc.kills[killI][0]) {
        const kt = sc.kills[killI][1], vt = kt === "A" ? "B" : "A";
        let pair = null, bd = 9;
        for (const k of alive(kt)) for (const v of alive(vt)) {
          const d = Math.hypot(k.x - v.x, k.y - v.y); if (d < bd) { bd = d; pair = [k, v]; }
        }
        if (pair) {
          const [k, v] = pair;
          k.hp = Math.max(1, k.hp - Math.floor(R() * 60));
          v.alive = false; v.hp = 0;
          const T = tracks[v.p.id]; T.hp[T.hp.length - 1] = 0;
          events.push({ t: +t.toFixed(2), type: "kill", killer: k.p.id, victim: v.p.id,
            weapon: ["Vandal", "Phantom", "Operator", "Sheriff", "Spectre"][Math.floor(R() * 5)],
            headshot: R() < 0.4, x: +v.x.toFixed(4), y: +v.y.toFixed(4) });
        }
        killI++;
      }
      // Plant when an attacker reaches the site.
      if (!planted) {
        const carrier = alive(atk).find(s => Math.hypot(s.x - site[0], s.y - site[1]) < 0.08);
        if (carrier) {
          planted = t + 4;
          events.push({ t: +planted.toFixed(2), type: "plant", player: carrier.p.id, site: sc.site, x: site[0], y: site[1] });
          utility.push({ t0: planted + 6, t1: planted + 13, kind: "molly", team: def, x: site[0], y: site[1], r: 0.03 });
          // Defenders retake.
          alive(def).forEach(s => { s.path.push([site[0] + (R() - .5) * .03, site[1] + (R() - .5) * .03]); });
        }
      }
      const la = alive(atk).length, ld = alive(def).length;
      if (!end) {
        if (ld === 0) { winner = atk; end = t + 3; }
        else if (la === 0 && !planted) { winner = def; end = t + 3; }
        else if (la === 0 && planted && ld > 0) {
          const dfz = alive(def)[0];
          events.push({ t: +(t + 5).toFixed(2), type: "defuse", player: dfz.p.id, x: site[0], y: site[1] });
          winner = def; end = t + 7;
        } else if (planted && t >= planted + 30) {
          events.push({ t: +t.toFixed(2), type: "detonate", x: site[0], y: site[1] }); winner = atk; end = t + 3;
        }
      }
      if (end && t >= end) break;
      if (tr > 110) { end = t; break; }
    }
    rounds.push({ index: ri, start: +start.toFixed(2), end: +end.toFixed(2), combat: +(start + BUY).toFixed(2), attackers: atk, winner, site: sc.site });
    clock = end + 0.5;
  });

  // Made-up loadouts (pistols in round 1, rifles after) and ult points (one per kill or death).
  const COST = { Jett: 8, Omen: 7, Sova: 8, Killjoy: 9, Breach: 8, Reyna: 7, Viper: 9, Cypher: 7, Skye: 8, Sage: 7 };
  const GUN = ["Rifles/AK", "Rifles/Carbine", "SniperRifles/Boltsniper", "Rifles/AK", "SubMachineGuns/MP5"];
  const loadout = {}, ult = {};
  players.forEach((p, k) => {
    loadout[p.id] = rounds.map(r => [r.start + 1, r.index === 0 ? (k % 3 ? "Sidearms/BasePistol" : "Sidearms/Luger") : GUN[k % 5]]);
    ult[p.id] = { t: [0], n: [0] };
  });
  // A point per kill or death and per orb; a player with a full ult uses it partway through the next round.
  const steps = events.filter(e => e.type === "kill").flatMap(e => [e.killer, e.victim].map(id => ({ t: e.t, id, add: 1 })));
  // Ult orbs picked up early each round.
  for (const r of rounds) players.forEach((p, k) => steps.push({ t: r.combat + 3 + k, id: p.id, add: 1 }, { t: r.combat + 5 + k, id: p.id, add: 1 }));
  for (const r of rounds) players.forEach((p, k) => steps.push({ t: r.combat + 8 + (k * 7) % 30, id: p.id, use: true }));
  steps.sort((a, b) => a.t - b.t);
  for (const s of steps) {
    const u = ult[s.id], cost = COST[players.find(q => q.id === s.id).agent], n = u.n[u.n.length - 1];
    if (s.use ? n < cost : false) continue;
    u.t.push(s.t); u.n.push(s.use ? 0 : Math.min(cost, n + 1));
  }

  // Made-up economy: start the round with credits, spend during the buy phase, armour on.
  const credits = {}, armor = {};
  players.forEach((p, k) => {
    const c = credits[p.id] = { t: [], n: [] }, a = armor[p.id] = [];
    for (const r of rounds) {
      const bank = r.index === 0 ? 800 : 3000 + ((k * 700 + r.index * 450) % 3200);
      const kind = r.index === 0 ? (k % 2 ? "light" : null) : bank > 4000 ? "heavy" : "light";
      const spend = r.index === 0 ? (kind ? 400 : 300) : Math.min(bank - 100, 2900 + (kind === "heavy" ? 1000 : 400));
      c.t.push(r.start, r.start + 4 + k); c.n.push(bank, bank - spend);
      a.push([r.start, null, 0]);
      if (kind) a.push([r.start + 4 + k, kind, kind === "heavy" ? 50 : 25]);
    }
  });
  for (const e of events) if (e.type === "kill" && armor[e.victim]) armor[e.victim].push([e.t, null, 0]);
  for (const id in armor) armor[id].sort((x, y) => x[0] - y[0]);

  // Made-up abilities: full at the start of each round, two used per round, and timed
  // signatures coming back after their cooldown.
  const abilities = {};
  players.forEach((p, k) => {
    const out = abilities[p.id] = {};
    (ABILITIES[p.agent] || []).forEach((a, j) => {
      if (a.type === "always_on" || a.pool) return;
      const res = { t: [], n: [] }, cd = [];
      for (const r of rounds) {
        res.t.push(r.start); res.n.push(a.max);
        const use = r.combat + 4 + ((k * 5 + j * 7 + r.index * 3) % 18);
        if (j === 1 && (k + r.index) % 2) continue;
        if (use >= r.end) continue;
        res.t.push(use); res.n.push(a.max - 1);
        if (a.type === "timer" || a.type === "conditional_timer") {
          const back = use + (a.cd || 30);
          cd.push([use, back < r.end ? back : r.end]);
          if (back < r.end) { res.t.push(back); res.n.push(a.max); }
        }
      }
      out[a.name] = { res, cd };
    });
  });

  return {
    version: 1, source: "sample", loadout, ult, credits, armor, abilities,
    map: { name: "Demo arena", coord: "uv" },
    teams: { A: { name: "Left team" }, B: { name: "Right team" } },
    players, rounds, tracks, events, utility, placed: placed.sort((a, b) => a.t0 - b.t0),
  };
}
