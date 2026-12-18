import { stateAt, trail, isDead, eventsIn, roleColor } from "./replay.js?v=20261218b";
import { ARENA } from "./sample.js?v=20261218b";

export function makeRenderer(canvas) {
  const ctx = canvas.getContext("2d");
  let S = 800;

  function resize() {
    const box = canvas.parentElement.getBoundingClientRect();
    const css = Math.max(200, Math.floor(Math.min(box.width, box.height) - 8));
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = canvas.style.height = css + "px";
    canvas.width = canvas.height = Math.floor(css * dpr);
    S = canvas.width;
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

    // Spike
    const rEv = eventsIn(replay, round.start, time);
    const plant = rEv.find(e => e.type === "plant");
    const over = rEv.find(e => e.type === "defuse" || e.type === "detonate");
    if (plant && !over && plant.x != null) {
      const [x, y] = px(plant.x, plant.y), s = (0.016 + 0.004 * Math.sin(time * 8)) * S;
      ctx.fillStyle = "#ffd23f"; ctx.beginPath();
      ctx.moveTo(x, y - s); ctx.lineTo(x + s, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s, y); ctx.closePath(); ctx.fill();
    }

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
      const [x, y] = px(st.x, st.y), c = COL[p.team], R = 0.015 * S;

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
  }

  window.addEventListener("resize", resize);
  resize();
  return { draw, resize };
}
