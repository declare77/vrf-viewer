import { stateAt, trail, isDead, eventsIn, roleColor, placedAt, placedStyle, placedHealth, placedAbility, placedArt, placedPos, wallGroup, wallRuns, WALL_GAP } from "./replay.js?v=20261218o";
import { ARENA } from "./sample.js?v=20261218o";

export function makeRenderer(canvas) {
  const ctx = canvas.getContext("2d");
  let S = 800;
  // Ability icons drawn on the map, loaded once each.
  const imgs = new Map();
  const icon = src => {
    if (!src) return null;
    let im = imgs.get(src);
    if (!im) {
      im = new Image(); im.crossOrigin = "anonymous";
      // The cards show the same pictures as plain <img>s; if the browser hands this CORS request
      // that copy and refuses it (seen with Chamber's icons), ask again under a fresh address.
      im.onerror = () => { if (!im.retried) { im.retried = true; im.src = src + (src.includes("?") ? "&" : "?") + "map=1"; } };
      im.src = src; imgs.set(src, im);
    }
    return im.complete && im.naturalWidth ? im : null;
  };
  const sq = x => String(x || "").toLowerCase().replace(/[^a-z]/g, "");

  function resize() {
    const box = canvas.parentElement.getBoundingClientRect();
    const css = Math.max(200, Math.floor(Math.min(box.width, box.height) - 8));
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = canvas.style.height = css + "px";
    canvas.width = canvas.height = Math.floor(css * dpr);
    S = canvas.width;
  }

  // A copy of an image filled with one colour, kept per colour.
  const tints = new Map();
  function tinted(img, color) {
    const key = img.src + color;
    if (!tints.has(key)) {
      const c = document.createElement("canvas"); c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
      const g = c.getContext("2d"); g.drawImage(img, 0, 0); g.globalCompositeOperation = "source-in";
      g.fillStyle = color; g.fillRect(0, 0, c.width, c.height); tints.set(key, c);
    }
    return tints.get(key);
  }
  function drawGrid() {
    ctx.fillStyle = "#151c23"; ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = "#1f2831"; ctx.lineWidth = 1;
    for (let i = 1; i < 20; i++) { const p = i / 20 * S;
      ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, S); ctx.moveTo(0, p); ctx.lineTo(S, p); ctx.stroke(); }
  }
  function drawArena() {
    drawGrid();
    ctx.fillStyle = "#2b3640";
    for (const [x, y, w, h] of ARENA.walls) ctx.fillRect(x * S, y * S, w * S, h * S);
    for (const k of ["A", "B"]) { const [x, y] = ARENA.sites[k];
      ctx.fillStyle = "#ffd23f14"; ctx.beginPath(); ctx.arc(x * S, y * S, 0.09 * S, 0, 7); ctx.fill(); }
    ctx.fillStyle = "#56616c"; ctx.font = `700 ${0.022 * S}px system-ui`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const [t, x, y] of ARENA.labels) ctx.fillText(t, x * S, y * S);
  }

  function draw(replay, view, time, opts) {
    const P = view.toUV || ((x, y) => [x, y]);
    const px = (x, y) => { const [u, v] = P(x, y); return [u * S, v * S]; };
    const round = view.round;
    const COL = { A: roleColor(round, "A"), B: roleColor(round, "B") }; // attack red, defense blue this round

    if (view.image) { ctx.fillStyle = "#0f1419"; ctx.fillRect(0, 0, S, S); ctx.drawImage(view.image, 0, 0, S, S); }
    else if (replay.source === "sample") drawArena();
    else drawGrid(); // real map whose minimap image didn't load

    // Utility
    for (const u of replay.utility) {
      if (time < u.t0 || time > u.t1) continue;
      const [x, y] = px(u.x, u.y), r = (u.r || 0.03) * S;
      if (u.kind === "smoke") {
        ctx.fillStyle = "#c9d2dccc"; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
        ctx.strokeStyle = COL[u.team]; ctx.lineWidth = 0.004 * S; ctx.stroke();
      } else if (u.kind === "molly") {
        ctx.fillStyle = "#ff8a3d88"; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
      } else if (u.kind === "wall" && u.x2 != null) {
        const [x2, y2] = px(u.x2, u.y2);
        ctx.strokeStyle = COL[u.team] + "cc"; ctx.lineWidth = 0.008 * S; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2, y2); ctx.stroke();
      } else {
        ctx.strokeStyle = "#fff8"; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
      }
    }

    // Placed abilities: smokes, fire, traps, darts and the rest, with their icon, their
    // area and their real lifetime; a health bar when the replay reports damage to them.
    // The sample arena is in map fractions; game sizes are scaled to it (about 80 m across).
    const G = replay.source === "sample" ? 1 / 8000 : 1;
    const unit = (x, y, r) => { const [a, b] = px(x, y), [c, d] = px(x + r * G, y); return Math.hypot(c - a, d - b); };
    const onMap = placedAt(replay, round, time);
    for (const pass of [0, 1]) for (const p of onMap) {
      const st = placedStyle(p), ab = placedAbility(replay, p), art = placedArt(replay, p), pos = placedPos(p, time);
      const [x, y] = px(pos.x, pos.y), col = ab.team ? COL[ab.team] : "#ffffff", age = time - p.t0;
      if (pass === 0 && pos.moving) {
        // Moving pawns (drones, Wingman, Prowler): the last 3 s of their path as a faint trail.
        ctx.strokeStyle = col + "66"; ctx.lineWidth = 0.003 * S; ctx.setLineDash([0.004 * S, 0.004 * S]); ctx.beginPath();
        let first = true;
        for (const q of p.path) {
          if (q[0] < time - 3) continue; if (q[0] > time) break;
          const [a, b] = px(q[1], q[2]); first ? ctx.moveTo(a, b) : ctx.lineTo(a, b); first = false;
        }
        if (!first) { ctx.lineTo(x, y); ctx.stroke(); }
        ctx.setLineDash([]);
        continue;
      }
      const artImg = art && icon(art.src);
      if (pass === 0 && st.kind === "viperwall") {
        // Viper's Toxic Screen: a straight green line. Drawn through the points the replay
        // records it was laid along; without them, 60 m from where it was cast, the way she faced.
        // Where it went through a teleporter it is cut there and picks up again at the exit.
        let lines = wallRuns(p.pts, time, WALL_GAP * G).map(r => r.map(q => px(q[1], q[2])));
        if (!lines.length && p.yaw != null) {
          const a = p.yaw * Math.PI / 180, L = Math.min(1, age / 1.2) * st.r * G;
          lines = [[[x, y], px(p.x + Math.cos(a) * L, p.y + Math.sin(a) * L)]];
        }
        ctx.lineCap = "round"; ctx.lineJoin = "round";
        for (const [w, c] of [[Math.max(unit(p.x, p.y, 120), 0.009 * S), "#36d16a55"], [Math.max(unit(p.x, p.y, 45), 0.0045 * S), "#4fe885ee"]]) {
          ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath();
          for (const line of lines) {
            ctx.moveTo(...line[0]);
            if (line.length === 1) ctx.lineTo(line[0][0] + 0.01, line[0][1]); // a single point still shows as a dot
            for (const q of line.slice(1)) ctx.lineTo(...q);
          }
          ctx.stroke();
        }
        continue;
      }
      if (pass === 0 && art) { // the ability's own picture, at its real size
        if (art.wall) {
          const grp = wallGroup(replay, p);
          const dir = grp.n > 1 ? grp.dir : p.yaw != null ? (p.yaw + 90) * Math.PI / 180 : 0;
          const L = (grp.n > 1 ? art.len / 4 : art.len) * G, ex = Math.cos(dir) * L / 2, ey = Math.sin(dir) * L / 2;
          const [x1, y1] = px(p.x - ex, p.y - ey), [x2, y2] = px(p.x + ex, p.y + ey);
          const len = Math.hypot(x2 - x1, y2 - y1), ang = Math.atan2(y2 - y1, x2 - x1);
          if (artImg) {
            const th = Math.max(len * artImg.naturalHeight / artImg.naturalWidth * (grp.n > 1 ? 4 : 1), 0.006 * S);
            ctx.save(); ctx.translate((x1 + x2) / 2, (y1 + y2) / 2); ctx.rotate(ang);
            ctx.drawImage(artImg, grp.n > 1 ? (grp.i ?? 0) * artImg.naturalWidth / 4 : 0, 0, grp.n > 1 ? artImg.naturalWidth / 4 : artImg.naturalWidth, artImg.naturalHeight, -len / 2, -th / 2, len, th);
            ctx.restore();
          } else {
            ctx.strokeStyle = "#7fe0d0dd"; ctx.lineWidth = 0.008 * S; ctx.lineCap = "round";
            ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
          }
          continue;
        }
        if (art.reveal) {
          ctx.strokeStyle = col + "99"; ctx.lineWidth = 0.0025 * S; ctx.setLineDash([0.008 * S, 0.006 * S]);
          ctx.beginPath(); ctx.arc(x, y, unit(p.x, p.y, art.reveal), 0, 7); ctx.stroke(); ctx.setLineDash([]);
        }
        const r = Math.max(unit(p.x, p.y, art.r), art.eye ? 0.013 * S : 0.006 * S);
        if (artImg) {
          ctx.globalAlpha = art.eye ? 1 : 0.88; ctx.drawImage(artImg, x - r, y - r, r * 2, r * 2); ctx.globalAlpha = 1;
          if (!art.eye) { ctx.strokeStyle = col; ctx.lineWidth = 0.0025 * S; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke(); }
        } else {
          ctx.fillStyle = "#c9d2dcb8"; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
        }
        continue;
      }
      if (st.kind === "recon") {
        // Sova's Recon Bolt, drawn like Haunt: its 30 m reveal range as a dashed ring while the
        // bolt is out, and a plain blue dot where it landed.
        if (pass === 0) {
          ctx.strokeStyle = col + "99"; ctx.lineWidth = 0.0025 * S; ctx.setLineDash([0.008 * S, 0.006 * S]);
          ctx.beginPath(); ctx.arc(x, y, unit(p.x, p.y, st.r), 0, 7); ctx.stroke(); ctx.setLineDash([]);
        } else {
          const d = 0.006 * S; ctx.fillStyle = "#3da5ff"; ctx.strokeStyle = "#0b1a2a"; ctx.lineWidth = 0.0015 * S;
          ctx.beginPath(); ctx.arc(x, y, d, 0, 7); ctx.fill(); ctx.stroke();
        }
        continue;
      }
      if (pass === 1 && art && !art.wall && !(placedHealth(p, time)?.max > 0)) continue; // the picture is the marker
      if (pass === 1 && st.kind === "viperwall") {
        // A small marker where she cast it, in the team colour.
        const d = 0.006 * S; ctx.fillStyle = "#4fe885"; ctx.strokeStyle = col; ctx.lineWidth = 0.0025 * S;
        ctx.beginPath(); ctx.arc(x, y, d, 0, 7); ctx.fill(); ctx.stroke(); continue;
      }
      if (pass === 1 && art?.wall) { // health bar only, under the wall's middle
        const hl = placedHealth(p, time);
        if (hl && hl.max > 0) {
          const d = 0.013 * S, w = d * 2.2, f = Math.max(0, Math.min(1, hl.hp / hl.max));
          ctx.fillStyle = "#000a"; ctx.fillRect(x - w / 2, y + d * 0.8, w, d * 0.35);
          ctx.fillStyle = f > 0.5 ? "#7ee081" : f > 0.25 ? "#ffd23f" : "#ff5a5f"; ctx.fillRect(x - w / 2, y + d * 0.8, w * f, d * 0.35);
        }
        continue;
      }
      if (pass === 0) { // areas first, so every icon sits on top
        const r = unit(p.x, p.y, st.r);
        if (st.kind === "smoke") {
          ctx.fillStyle = "#c9d2dcb8"; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
          ctx.strokeStyle = col; ctx.lineWidth = 0.003 * S; ctx.stroke();
        } else if (st.kind === "area") {
          ctx.fillStyle = /Slow/.test(p.cls) ? "#7fd3ff55" : /Decay/.test(p.cls) ? "#d38bff55" : "#ff8a3d66";
          ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
        } else if (st.kind === "scan") {
          ctx.fillStyle = col + "14"; ctx.strokeStyle = col + "aa"; ctx.lineWidth = 0.0025 * S; ctx.setLineDash([0.008 * S, 0.006 * S]);
          ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
        } else if (st.kind === "pulse") {
          const life = Math.max(0.5, (p.t1 ?? p.t0 + 2) - p.t0), k = Math.min(1, age / life);
          ctx.strokeStyle = `rgba(255,255,255,${0.7 * (1 - k)})`; ctx.lineWidth = 0.004 * S;
          ctx.beginPath(); ctx.arc(x, y, r * k, 0, 7); ctx.stroke();
        } else if (st.kind === "burst") {
          const k = Math.min(1, age / 1.5);
          ctx.fillStyle = `rgba(255,220,120,${0.45 * (1 - k)})`; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
        } else if (st.kind === "wall" && p.yaw != null) {
          // Facing is recorded at spawn; the wall runs across it.
          const a = (p.yaw + 90) * Math.PI / 180, h = st.r * G;
          const [x1, y1] = px(p.x + Math.cos(a) * h, p.y + Math.sin(a) * h), [x2, y2] = px(p.x - Math.cos(a) * h, p.y - Math.sin(a) * h);
          ctx.strokeStyle = col + "dd"; ctx.lineWidth = 0.008 * S; ctx.lineCap = "round";
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        }
        continue;
      }
      if (st.kind === "pulse" || st.kind === "burst") continue;
      // Icon in a small team-coloured disc.
      const ic = view.icons?.[ab.agent], src = ab.ult ? ic?.ult : ab.name && ic?.abil?.[sq(ab.name)]?.src;
      const im = icon(src), d = (pos.moving ? 0.015 : 0.013) * S;
      if (pos.moving && pos.yaw != null) { // which way a drone faces: a small pointer on its disc
        const P2 = (x2, y2) => px(pos.x + x2, pos.y + y2), a = pos.yaw * Math.PI / 180, L = 1;
        const [fx, fy] = P2(Math.cos(a) * L, Math.sin(a) * L), ang = Math.atan2(fy - y, fx - x);
        ctx.fillStyle = col; ctx.beginPath();
        ctx.moveTo(x + Math.cos(ang) * d * 1.65, y + Math.sin(ang) * d * 1.65);
        ctx.lineTo(x + Math.cos(ang + 0.55) * d, y + Math.sin(ang + 0.55) * d);
        ctx.lineTo(x + Math.cos(ang - 0.55) * d, y + Math.sin(ang - 0.55) * d); ctx.fill();
      }
      ctx.fillStyle = "#0f1419d9"; ctx.strokeStyle = col; ctx.lineWidth = (pos.moving ? 0.0035 : 0.0025) * S;
      ctx.beginPath(); ctx.arc(x, y, d, 0, 7); ctx.fill(); ctx.stroke();
      if (im) ctx.drawImage(im, x - d * 0.72, y - d * 0.72, d * 1.44, d * 1.44);
      else { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, d * 0.35, 0, 7); ctx.fill(); }
      const hl = placedHealth(p, time);
      if (hl && hl.max > 0) {
        const w = d * 2.2, f = Math.max(0, Math.min(1, hl.hp / hl.max));
        ctx.fillStyle = "#000a"; ctx.fillRect(x - w / 2, y + d * 1.25, w, d * 0.35);
        ctx.fillStyle = f > 0.5 ? "#7ee081" : f > 0.25 ? "#ffd23f" : "#ff5a5f"; ctx.fillRect(x - w / 2, y + d * 1.25, w * f, d * 0.35);
      }
    }

    const rEv = eventsIn(replay, round.start, time);
    const plant = rEv.find(e => e.type === "plant");
    const over = rEv.find(e => e.type === "defuse" || e.type === "detonate");
    // Death markers
    for (const e of rEv) {
      if (e.type !== "kill" || e.x == null) continue;
      const v = replay.byId[e.victim]; const [x, y] = px(e.x, e.y), s = 0.011 * S;
      ctx.strokeStyle = COL[v.team] + "aa"; ctx.lineWidth = 0.005 * S;
      ctx.beginPath(); ctx.moveTo(x - s, y - s); ctx.lineTo(x + s, y + s); ctx.moveTo(x + s, y - s); ctx.lineTo(x - s, y + s); ctx.stroke();
      const age = time - e.t;
      if (age < 1.2) { ctx.strokeStyle = `rgba(255,255,255,${1 - age / 1.2})`; ctx.lineWidth = 0.003 * S;
        ctx.beginPath(); ctx.arc(x, y, (0.015 + age * 0.04) * S, 0, 7); ctx.stroke(); }
    }

    // Players
    for (const p of replay.players) {
      if (isDead(replay, p.id, round, time)) continue;
      const st = stateAt(replay, p.id, time);
      if (!st) continue;
      const [x, y] = px(st.x, st.y), c = COL[p.team], R = 0.012 * S;

      if (opts.trails) {
        const tr = trail(replay, p.id, time, 4);
        ctx.strokeStyle = c + "55"; ctx.lineWidth = 0.004 * S; ctx.beginPath();
        tr.forEach((s, i) => { const [a, b] = px(s.x, s.y); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }); ctx.stroke();
      }
      // yaw is in the same space as x/y; for game coords convert by projecting a step.
      let ang = st.yaw * Math.PI / 180;
      if (view.toUV) { const [a, b] = px(st.x + Math.cos(ang) * 100, st.y + Math.sin(ang) * 100); ang = Math.atan2(b - y, a - x); }
      if (opts.cones) {
        const g = ctx.createRadialGradient(x, y, R, x, y, 0.11 * S);
        g.addColorStop(0, c + "55"); g.addColorStop(1, c + "00");
        ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, 0.11 * S, ang - 0.5, ang + 0.5); ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = "#0f1419"; ctx.beginPath(); ctx.arc(x, y, R, 0, 7); ctx.fill();
      const icon = view.icons?.[p.agent];
      if (icon) { ctx.save(); ctx.beginPath(); ctx.arc(x, y, R * 0.9, 0, 7); ctx.clip();
        ctx.drawImage(icon.img, x - R, y - R, R * 2, R * 2); ctx.restore(); }
      else { ctx.fillStyle = "#fff"; ctx.font = `700 ${R * 0.9}px system-ui`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(p.agent.slice(0, 2), x, y + 1); }
      ctx.strokeStyle = c; ctx.lineWidth = 0.004 * S; ctx.beginPath(); ctx.arc(x, y, R, 0, 7); ctx.stroke();
      // facing tick
      ctx.beginPath(); ctx.moveTo(x + Math.cos(ang) * R, y + Math.sin(ang) * R);
      ctx.lineTo(x + Math.cos(ang) * R * 1.6, y + Math.sin(ang) * R * 1.6); ctx.stroke();
      if (opts.names) { ctx.fillStyle = "#fff"; ctx.font = `600 ${0.016 * S}px system-ui`; ctx.textAlign = "center";
        ctx.textBaseline = "top"; ctx.fillText(p.name, x, y + R * 1.3); }
    }

    // Spike, on top of the players so it's never hidden by the planter
    if (plant && plant.x != null && !(over?.type === "detonate")) {
      // Planted spike: a pulsing diamond while it ticks, a steady grey one once defused.
      const [x, y] = px(plant.x, plant.y), live = !over, s = (live ? 0.016 + 0.004 * Math.sin(time * 8) : 0.014) * S;
      if (live) { const k = (time * 0.8) % 1; ctx.strokeStyle = `rgba(255,216,74,${0.7 * (1 - k)})`; ctx.lineWidth = 0.004 * S;
        ctx.beginPath(); ctx.arc(x, y, s * (1 + 2.5 * k), 0, 7); ctx.stroke(); }
      if (view.spike) { // the game's own spike icon, tinted yellow (grey once defused), no disc or border
        const w = 0.02 * S, h = w * view.spike.height / view.spike.width;
        ctx.drawImage(tinted(view.spike, live ? "#ffd84a" : "#8a939c"), x - w / 2, y - h / 2, w, h);
      } else {
        ctx.fillStyle = live ? "#ff4655" : "#8a939c"; ctx.strokeStyle = "#fff"; ctx.lineWidth = 0.003 * S; ctx.beginPath();
        ctx.moveTo(x, y - s); ctx.lineTo(x + s, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s, y); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    }
  }

  window.addEventListener("resize", resize);
  resize();
  return { draw, resize };
}
