import { normalize, eventsIn, isDead, stateAt, score, roleOf, kdAt, roundClock, ultAt, weaponAt, creditsAt, assistsAt, armorAt, roundAt, playerMarks, sideSwaps, buyEnd, isOvertime, matchState, matchWinner, abilitySlots, abilitiesAt } from "./replay.js?v=20261219m";
import { ULT_COST, GUNS, OT_CREDITS } from "./agents-data.js?v=20261219m";
import { sampleMatch } from "./sample.js?v=20261219m";
import { makeRenderer } from "./render.js?v=20261219m";
import { findMap, agentIcons, agentDisplayNames, weaponInfo, squash, spikeIcon } from "./assets.js?v=20261219m";
import { sniffVrf, parseVrf } from "./vrf.js?v=20261219m";

const $ = id => document.getElementById(id);
const canvas = $("map"), renderer = makeRenderer(canvas);
const S = { replay: null, view: {}, time: 0, playing: false, speed: 1, round: null, last: 0, feedKey: "", sel: "" };
const opts = { trails: true, names: false, cones: true };
// Sword for attack, shield for defense, in place of team logos.
const ICON = {
  atk: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M21.5 2.5 14 3.6 5.9 11.7l6.4 6.4L20.4 10z"/><path d="M3.4 13.1l1.4-1.4 7.5 7.5-1.4 1.4z"/><path d="M6.3 16.4l1.4 1.4-3.6 3.6a1 1 0 0 1-1.4-1.4z"/></svg>`,
  def: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2 20 5v6.2c0 5-3.4 9.4-8 10.8-4.6-1.4-8-5.8-8-10.8V5z"/><path d="M12 4.2v15.6c3.4-1.3 6-4.8 6-8.6V6.4z" fill="#0008"/></svg>`,
};
const ROLE_NAME = { atk: "Attack", def: "Defense" };
// Small card icons: armour (shield) and credits.
const ARMOR_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 20 5v6.2c0 5-3.4 9.4-8 10.8-4.6-1.4-8-5.8-8-10.8V5z"/></svg>`;
const CREDIT_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M12 7.5v9" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>`;
const ARMOR_NAME = { light: "Light armor", heavy: "Heavy armor", regen: "Regen shield" };
// Timeline icons: a four-point sparkle for an ultimate, two arrows for a side swap.
const STAR = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1.5c.7 5.6 4.9 9.8 10.5 10.5-5.6.7-9.8 4.9-10.5 10.5C11.3 16.9 7.1 12.7 1.5 12 7.1 11.3 11.3 7.1 12 1.5z"/></svg>`;
const SWAP = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h14M14 4l4 4-4 4"/><path d="M20 16H6M10 12l-4 4 4 4"/></svg>`;
const hms = s => { s = Math.max(0, Math.floor(s)); return [s / 3600, s % 3600 / 60, s % 60].map(v => String(Math.floor(v)).padStart(2, "0")).join(":"); };
const fmt = s => { s = Math.max(0, s); return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`; };

function toast(msg, ms = 6000) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); if (ms) toast.h = setTimeout(() => (t.hidden = true), ms);
}

// Without the map's own transform, fit every position into the square (same axis swap).
function fitToBox(r) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const id in r.tracks) for (let i = 0; i < r.tracks[id].x.length; i++) {
    const x = r.tracks[id].x[i], y = r.tracks[id].y[i];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const span = Math.max(x1 - x0, y1 - y0, 1) * 1.08, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return (x, y) => [0.5 + (y - cy) / span, 0.5 - (x - cx) / span];
}

async function load(raw) {
  const r = normalize(raw);
  // Work out the map first, and only then swap the new match in, so the screen never draws
  // the new match with the old match's cards and round while the minimap picture loads.
  S.playing = false;
  let view = {};
  if (r.map.coord === "game") {
    const m = await findMap(r.map.mapUrl || r.map.name);
    if (m) { view = { image: m.image, toUV: m.toUV }; if (m.name) r.map.name = m.name; }
    if (!m || !m.image) toast("Couldn't load this map's minimap picture, so players move on a plain grid.");
    if (!m) view.toUV = fitToBox(r);
  } else if (r.map.image) {
    // allow uv data to name a real map for its background
    const m = await findMap(r.map.image); if (m) view.image = m.image;
  }
  S.raw = raw; $("saveBtn").hidden = raw.source !== "vrf";
  S.replay = r; S.view = view; S.playing = false;
  // First replay: swap the landing page for the viewer, then size the map to its new box.
  document.body.classList.remove("empty");
  renderer.resize();
  agentIcons([...new Set(r.players.map(p => p.agent))]).then(icons => { S.view.icons = icons; buildRoster(); });
  spikeIcon().then(img => { if (img && S.replay === r) S.view.spike = img; });
  weaponInfo().then(w => { S.guns = w; for (const c of document.querySelectorAll(".card")) c.dataset.key = ""; });
  $("matchInfo").textContent = `${r.map.name} · ${r.rounds.length} rounds · ${r.players.length} players` +
    (r.source === "sample" ? " · sample data" : "");
  S.sel = ""; buildAgentPicker(); buildTimeline(); buildRoster();
  S.round = null; seekTime(r.rounds[0].start);
}

// The whole match on one bar: the bar runs from round 1's start to the last round's end.
const span = () => { const R = S.replay; return [R.rounds[0].start, R.duration]; };
const pct = t => { const [a, b] = span(); return `${((t - a) / (b - a) * 100).toFixed(3)}%`; };
const where = t => { const r = roundAt(S.replay, t); return `Round ${r.index + 1} · ${fmt(t - r.start)}`; };
const PHASE_NAME = { buy: "Buy Phase", combat: "Live Round", spike: "Spike Planted", over: "Round Over" };
const phaseAt = t => { const r = roundAt(S.replay, t); return roundClock(S.replay, r, t).phase; };

// Grey block per round (a thin underline in the winning side's colour), plus side-swap icons.
function buildTimeline() {
  const R = S.replay, el = $("chapters"); el.innerHTML = "";
  for (const r of R.rounds) {
    const b = document.createElement("b"), wr = r.winner ? roleOf(r, r.winner) : "";
    b.style.left = pct(r.start); b.style.width = `calc(${pct(r.end)} - ${pct(r.start)} - 3px)`;
    if (wr) b.style.setProperty("--w", `var(--${wr})`);
    const ot = isOvertime(r), be = buyEnd(r);
    b.dataset.i = r.index; b.classList.toggle("ot", ot);
    b.title = `Round ${r.index + 1}` + (ot ? ` (overtime ${r.index + 2 - 25})` : "") +
      (wr ? ` · ${ROLE_NAME[wr].toLowerCase()} won (${r.winner === "A" ? "left" : "right"} team)` : "") +
      ` · buy phase ${Math.round(be - r.start)} s` + (r.combat == null ? " (standard length)" : "");
    b.appendChild(document.createElement("i"));
    // The buy phase: a tinted strip at the start of the block, ending in a thin tick.
    const buy = document.createElement("s");
    buy.style.width = `${((be - r.start) / (r.end - r.start) * 100).toFixed(2)}%`;
    b.appendChild(buy);
    el.appendChild(b);
  }
  $("timeline").setAttribute("aria-valuemax", Math.round(span()[1] - span()[0]));
  buildMarks();
}

// Markers for the picked player, drawn lowest first: deaths, kills, ultimates, then side swaps.
function buildMarks() {
  const R = S.replay, el = $("tlMarks"); el.innerHTML = "";
  const add = (cls, t, title, html = "") => {
    const m = document.createElement("span"); m.className = cls; m.style.left = pct(t); m.title = title; m.innerHTML = html;
    el.appendChild(m); return m;
  };
  const p = R.byId[S.sel];
  if (p) {
    const { kills, deaths, ults } = playerMarks(R, p.id), name = p.name === p.agent ? p.agent : p.name;
    for (const e of deaths) add("death", e.t, `${where(e.t)}: ${name} killed by ${R.byId[e.killer]?.name || "the world"}`);
    // Kills close together (multi-kills) share one dot with a count, so dots don't pile up.
    const near = (span()[1] - span()[0]) * 0.004;
    for (let i = 0; i < kills.length;) {
      let j = i + 1; while (j < kills.length && kills[j].t - kills[j - 1].t < near) j++;
      const g = kills.slice(i, j), m = add("kill", g[0].t, `${where(g[0].t)}: ${name} killed ` + g.map(e => R.byId[e.victim]?.name || "?").join(", "));
      if (g.length > 1) m.dataset.n = g.length;
      i = j;
    }
    for (const t of ults) add("ult", t, `${where(t)}: ${name} used their ultimate`, STAR);
  }
  for (const r of sideSwaps(R)) add("swap", r.start, `Round ${r.index + 1}: sides swap`, SWAP);
  for (const c of document.querySelectorAll(".card")) c.classList.toggle("sel", c.dataset.id === S.sel);
}

function buildAgentPicker() {
  const R = S.replay, sel = $("agentSel"); sel.innerHTML = `<option value="">No player</option>`;
  for (const team of ["A", "B"]) {
    const g = document.createElement("optgroup"); g.label = team === "A" ? "Left team" : "Right team";
    for (const p of R.players.filter(p => p.team === team)) {
      const o = document.createElement("option"); o.value = p.id;
      o.textContent = p.name === p.agent ? p.agent : `${p.name} · ${p.agent}`; g.appendChild(o);
    }
    sel.appendChild(g);
  }
  sel.value = "";
}

function pickPlayer(id) { S.sel = id || ""; $("agentSel").value = S.sel; buildMarks(); }

// Ult orb: the ultimate's icon inside a ring of one dash per point; filled dashes are points earned.
function ultOrb(cost, icon) {
  const r = 44, C = 2 * Math.PI * r, gap = cost > 1 ? 7 : 0, seg = C / cost - gap;
  const dashes = Array.from({ length: cost }, (_, i) =>
    `<circle class="d" data-i="${i}" r="${r}" cx="50" cy="50" transform="rotate(-90 50 50)" stroke-dasharray="${seg.toFixed(2)} ${(C - seg).toFixed(2)}" stroke-dashoffset="${(-i * C / cost - gap / 2).toFixed(2)}"/>`).join("");
  return `<svg viewBox="0 0 100 100">${dashes}<circle class="core" r="33" cx="50" cy="50"/>` +
    (icon ? `<image crossorigin="anonymous" href="${icon}" x="28" y="28" width="44" height="44"/>` : `<text x="50" y="57" text-anchor="middle">X</text>`) +
    `</svg><span class="un"></span>`;
}

// One card per player, left team on the left of the map, right team on the right.
function buildRoster() {
  if (!S.replay) return;
  for (const team of ["A", "B"]) {
    const el = $(`cards${team}`); el.innerHTML = "";
    for (const p of S.replay.players.filter(p => p.team === team)) {
      const c = document.createElement("div"); c.className = "card"; c.dataset.id = p.id;
      const ic = S.view.icons?.[p.agent];
      c.innerHTML = `<div class="por">${ic ? `<img crossorigin="anonymous" src="${ic.src}" alt="">` : `<span class="ini"></span>`}</div>
        <div class="info"><div class="row1"><span class="nm"></span><span class="kd"></span></div>
        <div class="hpline"><div class="bar"><i></i></div><span class="hp"></span><span class="arm" hidden>${ARMOR_ICON}<b></b></span></div>
        <div class="row3"><span class="gun"><img alt="" hidden><span class="gn"></span><span class="st"></span></span><span class="cr" hidden title="Credits">${CREDIT_ICON}<b></b></span></div>
        <div class="abil"></div></div>
        <div class="ult" title="Ultimate points">${ultOrb(ULT_COST[p.agent] || 8, ic?.ult)}</div>`;
      if (!ic) c.querySelector(".ini").textContent = p.agent.slice(0, 2);
      buildAbilities(c.querySelector(".abil"), p, ic);
      c.querySelector(".nm").textContent = p.name;
      c.title = (p.name === p.agent ? p.agent : `${p.name} · ${p.agent}`) + " (click to mark on the timeline)";
      c.classList.toggle("sel", p.id === S.sel);
      c.onclick = () => pickPlayer(S.sel === p.id ? "" : p.id);
      if (S.round) c.style.setProperty("--c", `var(--${roleOf(S.round, team)})`);
      el.appendChild(c);
    }
  }
  S.feedKey = "";
}

// Basic and signature abilities under each card: icon, a white pip per charge, and a
// cooldown sweep with seconds left. Ordered C, Q, E where the icons say which key is which.
const KEY_ORDER = { C: 0, Q: 1, E: 2 };
function buildAbilities(el, p, ic) {
  const slots = abilitySlots(S.replay, p.id).map((s, i) => ({ s, i, art: ic?.abil?.[squash(s.name)] }));
  slots.sort((a, b) => (KEY_ORDER[a.art?.key] ?? 3 + a.i) - (KEY_ORDER[b.art?.key] ?? 3 + b.i));
  el.innerHTML = "";
  el.hidden = !slots.length;
  for (const { s, i, art } of slots) {
    const ab = document.createElement("span"); ab.className = "ab"; ab.dataset.i = i;
    ab.innerHTML = `<span class="ic">${art ? `<img crossorigin="anonymous" src="${art.src}" alt="">` : `<span class="lt"></span>`}<b class="cdn"></b></span><span class="pips"></span>`;
    if (!art) ab.querySelector(".lt").textContent = s.name.slice(0, 2);
    el.appendChild(ab);
  }
}
const TYPE_NAME = {
  none: "Spent charges stay gone for the round", timer: "Comes back on a timer after use",
  conditional_timer: "Comes back sooner if picked up or recalled than if destroyed",
  kill_reset: "Comes back after kills", always_on: "Always available",
};
function updateAbilities(c, id, dead) {
  const el = c.querySelector(".abil");
  if (!el || el.hidden) return;
  const st = abilitiesAt(S.replay, id, S.time);
  const key = st.map(a => `${a.charges}/${a.max}/${a.cooling ? Math.ceil(a.cooling.remaining) : ""}/${a.kills?.have ?? ""}`).join("|") + dead;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  for (const ab of el.children) {
    const a = st[+ab.dataset.i];
    if (!a) continue;
    const pips = ab.querySelector(".pips"), max = a.type === "always_on" ? 0 : Math.min(a.max, 8);
    if (pips.childElementCount !== max) pips.innerHTML = "<i></i>".repeat(max);
    [...pips.children].forEach((d, j) => d.classList.toggle("on", a.charges != null && j < a.charges));
    const cool = a.cooling, cdn = ab.querySelector(".cdn");
    ab.classList.toggle("cool", !!cool);
    ab.classList.toggle("empty", a.type !== "always_on" && a.charges === 0 && !cool);
    ab.classList.toggle("unknown", !a.recorded && a.type !== "always_on");
    if (cool) {
      const total = Math.max(1, cool.readyAt - cool.start);
      ab.style.setProperty("--p", `${Math.min(100, (S.time - cool.start) / total * 100).toFixed(1)}%`);
      cdn.textContent = Math.ceil(cool.remaining);
    } else cdn.textContent = "";
    const lines = [`${a.name}${a.guessed ? " (name not confirmed)" : ""}`, TYPE_NAME[a.type] + (a.cd ? `, ${a.cd} s` : "") + (a.note ? ` (${a.note})` : "")];
    if (a.type === "always_on") lines.push("Ready");
    else if (!a.recorded) lines.push("Not recorded in this replay");
    else lines.push(`Charges: ${a.charges} of ${a.max}`);
    if (a.lastUse != null) lines.push(`Last used ${where(a.lastUse)}`);
    if (cool) lines.push(cool.cut
      ? `Cooling down since ${where(cool.start)}; the round ends before it's back (it would be at ${where(cool.readyAt)})`
      : `Cooling down since ${where(cool.start)}, back at ${where(cool.readyAt)} (${Math.ceil(cool.remaining)} s left)`);
    if (a.kills) lines.push(`Kills towards a charge: ${a.kills.have} of ${a.kills.need}`);
    ab.title = lines.join("\n");
  }
}

// Move to any moment of the match; the round, its HUD and colours follow.
function seekTime(t) {
  const [a, b] = span();
  S.time = Math.max(a, Math.min(b, t));
  const r = roundAt(S.replay, S.time);
  if (r !== S.round) enterRound(r);
}

function jumpRound(i) {
  const rs = S.replay.rounds; i = Math.max(0, Math.min(rs.length - 1, i));
  seekTime(rs[i].start);
}

function enterRound(r) {
  S.round = r;
  // Rounds already played read a shade lighter, like the in-game scrubber.
  for (const b of $("chapters").children) {
    b.classList.toggle("on", +b.dataset.i === r.index);
    b.firstChild.style.width = +b.dataset.i < r.index ? "100%" : "0%";
  }
  const sc = score(S.replay, r.index);
  for (const team of ["A", "B"]) {
    const role = roleOf(r, team), h = $(`hud${team}`);
    h.style.setProperty("--c", `var(--${role})`);
    h.querySelector(".emblem").innerHTML = ICON[role];
    h.querySelector(".role").textContent = ROLE_NAME[role];
    h.querySelector(".sc").textContent = sc[team];
    for (const c of $(`cards${team}`).children) c.style.setProperty("--c", `var(--${role})`);
  }
  $("hudRound").textContent = isOvertime(r) ? `OVERTIME · ROUND ${r.index + 1}` : `ROUND ${r.index + 1}`;
  $("hudRound").title = isOvertime(r) ? "Overtime: sides swap every round, and a team needs two rounds in a row to win" : "";
  $("rcount").innerHTML = `${r.index + 1} <small>/ ${S.replay.rounds.length}</small>`;
  S.feedKey = "";
}

function updateUI() {
  const r = S.round, R = S.replay, [m0, m1] = span();
  $("playhead").style.left = pct(S.time);
  // Played part of the current round's block.
  const on = $("chapters").children[r.index]?.firstChild;
  if (on) on.style.width = `${Math.min(100, (S.time - r.start) / (r.end - r.start) * 100).toFixed(2)}%`;
  const ck = `<b>${hms(S.time - m0)}</b> / ${hms(m1 - m0)}`;
  if ($("clock").innerHTML !== ck) $("clock").innerHTML = ck;
  const tl = $("timeline");
  tl.setAttribute("aria-valuenow", Math.round(S.time - m0)); tl.setAttribute("aria-valuetext", where(S.time));
  $("play").textContent = S.playing ? "❚❚" : "▶";

  const clk = roundClock(R, r, S.time), tm = $("hudTimer");
  tm.textContent = clk.phase === "over" ? "0:00" : fmt(Math.ceil(clk.left));
  tm.className = `timer ${clk.phase}`;
  tm.title = { buy: "Buy phase", combat: "Round time left", spike: "Spike planted: time until it detonates", over: "Round over" }[clk.phase];
  const ph = $("hudPhase"), phTxt = PHASE_NAME[clk.phase].toUpperCase();
  if (ph.textContent !== phTxt) { ph.textContent = phTxt; ph.className = `phase ${clk.phase}`; }
  // Overtime notes: the draw vote during the buy phase after a tied pair, and the result.
  const ms = matchState(R, r), won = clk.phase === "over" ? matchWinner(R, r) : null;
  let note = "";
  if (ms.vote && clk.phase === "buy") note = `Draw vote at ${ms.s.A}–${ms.s.B}: ${ms.vote} vote${ms.vote > 1 ? "s" : ""} needed`;
  else if (ms.ot && clk.phase === "buy") note = "Overtime: 5,000 credits each, win two in a row";
  if (won && r.index === R.rounds.length - 1) note = `${won === "A" ? "Left" : "Right"} team wins the match`;
  const vEl = $("hudNote");
  if (vEl.textContent !== note) { vEl.textContent = note; vEl.hidden = !note; }

  // Cards: only rebuild text when something visible changed.
  const kd = kdAt(R, S.time), cards = document.querySelectorAll(".card");
  for (const c of cards) {
    const id = c.dataset.id, dead = isDead(R, id, r, S.time);
    // A body reads 0 before its first spawn; alive and 0 means not reported yet.
    const st = stateAt(R, id, S.time), raw = st ? Math.round(st.hp) : 0, hp = dead ? 0 : raw > 0 ? raw : 100;
    const k = kd[id] || { k: 0, d: 0 };
    const pts = ultAt(R, id, S.time), gun = dead ? null : weaponAt(R, id, S.time);
    let cr = creditsAt(R, id, S.time);
    // Overtime rule when the replay has no credits: everyone starts each round on 5,000.
    if (cr == null && isOvertime(r) && clk.phase === "buy") cr = OT_CREDITS;
    const as = assistsAt(R, id, S.time), arm = dead ? null : armorAt(R, id, S.time);
    const key = `${dead}|${hp}|${k.k}|${k.d}|${as}|${pts}|${gun}|${cr}|${arm?.kind}|${arm?.value}`;
    updateAbilities(c, id, dead);
    if (c.dataset.key === key) continue;
    c.dataset.key = key;
    c.classList.toggle("dead", dead);
    c.querySelector(".kd").innerHTML = `${k.k} <small>/</small> ${k.d}` + (as == null ? "" : ` <small>/</small> ${as}`);
    c.querySelector(".kd").title = as == null ? "Kills / deaths" : "Kills / deaths / assists";
    // Armour beside health, and credits on the bottom row.
    const armEl = c.querySelector(".arm");
    armEl.hidden = !arm;
    if (arm) { armEl.className = `arm ${arm.kind}`; armEl.querySelector("b").textContent = arm.value; armEl.title = `${ARMOR_NAME[arm.kind]}: ${arm.value}`; }
    const crEl = c.querySelector(".cr");
    crEl.hidden = cr == null;
    if (cr != null) crEl.querySelector("b").textContent = cr.toLocaleString("en-US");
    c.querySelector(".bar i").style.width = (R.hasHp ? hp : dead ? 0 : 100) + "%";
    c.querySelector(".hp").textContent = dead ? "Dead" : R.hasHp ? hp : "Alive";
    let killer = "";
    if (dead) {
      const e = R.events.find(e => e.type === "kill" && e.victim === id && e.t >= r.start && e.t <= S.time);
      killer = e && R.byId[e.killer] ? `by ${R.byId[e.killer].name}` : "";
    }
    c.querySelector(".st").textContent = killer;
    // Gun: the primary if they have one, else the sidearm.
    const gi = gun && S.guns?.[gun], gimg = c.querySelector(".gun img");
    c.querySelector(".gn").textContent = gun ? (gi?.name || GUNS[gun] || gun.split("/").pop()) : "";
    if (gi?.src) { if (gimg.getAttribute("src") !== gi.src) gimg.src = gi.src; gimg.hidden = false; } else gimg.hidden = true;
    // Ult points.
    const ultEl = c.querySelector(".ult");
    ultEl.hidden = pts == null;
    if (pts != null) {
      const p = R.byId[id], cost = ULT_COST[p.agent] || 8;
      ultEl.querySelectorAll(".d").forEach(d => d.classList.toggle("on", +d.dataset.i < pts));
      ultEl.classList.toggle("ready", pts >= cost);
      ultEl.querySelector(".un").textContent = pts >= cost ? "READY" : `${pts}/${cost}`;
      ultEl.title = `Ultimate: ${pts} of ${cost} points`;
    }
  }

  // Kill feed: newest on top, last 6 of this round.
  const evs = eventsIn(R, r.start, S.time).filter(e => e.type !== "roundStart");
  const key = evs.length + ":" + r.index;
  if (key !== S.feedKey) {
    S.feedKey = key;
    const feed = $("feed"); feed.innerHTML = "";
    for (const e of evs.slice(-6).reverse()) {
      const li = document.createElement("li"), by = R.byId;
      if (S.time - e.t < 3) li.className = "fresh";
      const who = p => {
        const s = document.createElement("b"); s.textContent = p ? p.name : "World";
        if (p) s.style.color = `var(--${roleOf(r, p.team)})`;
        const ic = p && S.view.icons?.[p.agent];
        if (!ic) return [s];
        const im = document.createElement("img"); im.crossOrigin = "anonymous"; im.src = ic.src; im.alt = "";
        return [im, s];
      };
      const t = document.createElement("span"); t.className = "t"; t.textContent = fmt(e.t - r.start);
      if (e.type === "kill") {
        const ar = document.createElement("span"); ar.className = "arrow"; ar.textContent = "➜";
        li.append(t, ...who(by[e.killer]), ar, ...who(by[e.victim]));
        if (e.weapon) { const w = document.createElement("span"); w.className = "t"; w.textContent = e.weapon + (e.headshot ? " · HS" : ""); li.append(w); }
      } else {
        const sp = document.createElement("span"); sp.className = "spike";
        sp.textContent = { plant: "Spike planted", defuse: "Spike defused", detonate: "Spike detonated" }[e.type] || e.type;
        li.append(t, sp);
        if (e.player && by[e.player]) li.append(...who(by[e.player]));
      }
      feed.appendChild(li);
    }
  }
}

function frame(now) {
  const dt = Math.min(0.1, (now - S.last) / 1000); S.last = now;
  if (S.replay) {
    if (S.playing) {
      const t = S.time + dt * S.speed;
      if (t >= S.replay.duration) S.playing = false;
      seekTime(t);
    }
    // One bad frame must never stop playback for good: keep going and say what broke, once.
    try {
      renderer.draw(S.replay, { ...S.view, round: S.round }, S.time, opts);
      updateUI();
    } catch (err) {
      if (!S.drawErr) { S.drawErr = true; console.error(err); toast(`Something went wrong drawing this moment: ${err.message}`, 10000); }
    }
  }
  requestAnimationFrame(frame);
}

// Controls
const step = d => S.replay && seekTime(S.time + d);
// Previous round: back to this round's start, or to the round before if already near it.
const prevRound = () => { const i = S.round.index; jumpRound(S.time - S.round.start > 3 ? i : i - 1); };
$("play").onclick = () => { if (S.time >= S.replay.duration) seekTime(span()[0]); S.playing = !S.playing; };
$("back5").onclick = () => step(-5);
$("fwd5").onclick = () => step(5);
$("prevRound").onclick = prevRound;
$("nextRound").onclick = () => jumpRound(S.round.index + 1);
$("agentSel").onchange = e => pickPlayer(e.target.value);
$("speed").onchange = e => { S.speed = +e.target.value; };
$("optTrails").onchange = e => (opts.trails = e.target.checked);
$("optNames").onchange = e => (opts.names = e.target.checked);
$("optCones").onchange = e => (opts.cones = e.target.checked);
$("sampleBtn").onclick = () => load(sampleMatch());

// Click or drag anywhere on the timeline to seek; hover shows the round and time there.
const tl = $("timeline"), tip = $("tlTip");
const timeAtX = x => { const b = tl.getBoundingClientRect(), [a, z] = span(); return a + Math.max(0, Math.min(1, (x - b.left) / (b.width || 1))) * (z - a); };
tl.addEventListener("pointerdown", e => {
  if (!S.replay || e.button > 0) return;
  tl.setPointerCapture?.(e.pointerId); tl.dataset.drag = "1"; seekTime(timeAtX(e.clientX)); e.preventDefault(); tl.focus();
});
tl.addEventListener("pointermove", e => {
  if (!S.replay) return;
  const t = timeAtX(e.clientX);
  if (tl.dataset.drag) seekTime(t);
  tip.hidden = false; tip.style.left = pct(t); tip.textContent = `${where(t)} · ${PHASE_NAME[phaseAt(t)]}`;
});
const endDrag = e => { delete tl.dataset.drag; tl.releasePointerCapture?.(e.pointerId); };
tl.addEventListener("pointerup", endDrag);
tl.addEventListener("pointercancel", endDrag);
tl.addEventListener("pointerleave", () => { if (!tl.dataset.drag) tip.hidden = true; });

window.addEventListener("keydown", e => {
  if (!S.replay || ["INPUT", "SELECT"].includes(e.target.tagName) && e.target.type !== "range") return;
  if (e.code === "Space") { e.preventDefault(); $("play").click(); }
  else if (e.key === "ArrowRight") { e.preventDefault(); step(5); }
  else if (e.key === "ArrowLeft") { e.preventDefault(); step(-5); }
  else if (e.key === "]") jumpRound(S.round.index + 1);
  else if (e.key === "[") prevRound();
  else if (e.target === tl && e.key === "Home") seekTime(span()[0]);
  else if (e.target === tl && e.key === "End") seekTime(span()[1]);
});

// Files
async function openFile(file) {
  if (!file) return;
  if (file.name.toLowerCase().endsWith(".json")) {
    try { await load(JSON.parse(await file.text())); } catch (err) { toast(`Couldn't open that file: ${err.message}`); }
    return;
  }
  const info = await sniffVrf(file);
  toast(`${info.message} Reading the replay…`, 0);
  busy(`Reading ${file.name}…`);
  try {
    const raw = await parseVrf(file, st => {
      if (st.stage === "parsed") { toast(`Read in ${(st.ms / 1000).toFixed(1)} s. Building the minimap…`, 0); busy("Building the minimap…"); }
    });
    if (!raw.players.length) throw new Error("No player movement was found in this replay.");
    const names = await agentDisplayNames();
    for (const p of raw.players) {
      const d = names[p.agent.toLowerCase()]; if (d) { if (p.name.startsWith(p.agent)) p.name = d + p.name.slice(p.agent.length); p.agent = d; }
    }
    raw.fileName = file.name;
    await load(raw);
    toast(`${file.name}: ${raw.rounds.length} rounds on ${S.replay.map.name}. Teams and sides are worked out from spawns and the spike, so check they look right.`, 8000);
  } catch (err) {
    toast(`Couldn't play ${file.name}: ${err.message}`, 0);
  } finally {
    busy("");
  }
}
// Progress inside the landing page's drop zone while a replay is read.
function busy(msg) {
  document.body.classList.toggle("busy", !!msg);
  if (msg) $("dzStatus").textContent = msg;
}
$("saveBtn").onclick = () => {
  const blob = new Blob([JSON.stringify(S.raw)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = (S.raw.fileName || "replay").replace(/\.vrf$/i, "") + ".json";
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
// Both file pickers (header and landing page); clear them so the same file can be reopened.
for (const id of ["fileInput", "fileInput2"]) $(id).onchange = e => { const f = e.target.files[0]; e.target.value = ""; openFile(f); };
$("landingSample").onclick = () => load(sampleMatch());
// Drop a file anywhere on the page: the landing drop zone, or the map once a replay is open.
let dragDepth = 0;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes("Files");
window.addEventListener("dragenter", e => { if (!hasFiles(e)) return; dragDepth++; document.body.classList.add("dragging"); });
window.addEventListener("dragover", e => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener("dragleave", e => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragging"); } });
window.addEventListener("drop", e => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth = 0; document.body.classList.remove("dragging");
  openFile(e.dataTransfer.files[0]);
});

// Nothing loads until someone opens a replay (or asks for the sample) from the landing page.
requestAnimationFrame(t => { S.last = t; frame(t); });
