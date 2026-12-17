import { normalize, roundAt, eventsIn, isDead, stateAt, score } from "./replay.js";
import { sampleMatch } from "./sample.js";
import { makeRenderer } from "./render.js";
import { findMap, agentIcons, agentDisplayNames } from "./assets.js";
import { sniffVrf, parseVrf } from "./vrf.js";

const $ = id => document.getElementById(id);
const canvas = $("map"), renderer = makeRenderer(canvas);
const S = { replay: null, view: {}, time: 0, playing: false, speed: 1, round: null, last: 0, feedKey: "" };
const opts = { trails: true, names: false, cones: true };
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
  S.raw = raw; $("saveBtn").hidden = raw.source !== "vrf";
  S.replay = r; S.view = {}; S.playing = false;
  if (r.map.coord === "game") {
    const m = await findMap(r.map.mapUrl || r.map.name);
    if (m) { S.view = { image: m.image, toUV: m.toUV }; if (m.name) r.map.name = m.name; }
    if (!m || !m.image) toast("Couldn't load this map's minimap picture, so players move on a plain grid.");
    if (!m) S.view.toUV = fitToBox(r);
  } else if (r.map.image) {
    // allow uv data to name a real map for its background
    const m = await findMap(r.map.image); if (m) S.view.image = m.image;
  }
  agentIcons([...new Set(r.players.map(p => p.agent))]).then(icons => { S.view.icons = icons; buildRoster(); });
  $("matchInfo").textContent = `${r.map.name} · ${r.rounds.length} rounds · ${r.players.length} players` +
    (r.source === "sample" ? " · sample data" : "");
  buildRounds(); buildRoster();
  seekRound(0);
}

function buildRounds() {
  const el = $("rounds"); el.innerHTML = "";
  S.replay.rounds.forEach((r, i) => {
    const b = document.createElement("button");
    b.textContent = r.index + 1; b.className = `w-${r.winner || ""}`;
    b.title = `Round ${r.index + 1}` + (r.winner ? ` · won by ${S.replay.teams[r.winner].name}` : "");
    b.onclick = () => seekRound(i);
    el.appendChild(b);
  });
}

function buildRoster() {
  if (!S.replay) return;
  const el = $("roster"); el.innerHTML = "";
  for (const team of ["A", "B"]) {
    const d = document.createElement("div"); d.className = "team";
    for (const p of S.replay.players.filter(p => p.team === team)) {
      const row = document.createElement("div"); row.className = "prow"; row.dataset.id = p.id;
      const ic = S.view.icons?.[p.agent];
      row.innerHTML = (ic ? `<img src="${ic.src}" alt="">` : `<span class="ini">${p.agent.slice(0, 2)}</span>`) +
        `<span class="nm"></span><span class="num"></span><div class="hp"><i style="background:var(--${team === "A" ? "atk" : "def"})"></i></div>`;
      row.querySelector(".nm").textContent = `${p.name} · ${p.agent}`;
      d.appendChild(row);
    }
    el.appendChild(d);
  }
}

function seekRound(i) {
  const rs = S.replay.rounds; i = Math.max(0, Math.min(rs.length - 1, i));
  S.round = rs[i]; S.time = S.round.start;
  [...$("rounds").children].forEach((b, k) => b.classList.toggle("on", k === i));
  const marks = $("marks"); marks.innerHTML = "";
  const len = S.round.end - S.round.start;
  for (const e of eventsIn(S.replay, S.round.start, S.round.end)) {
    if (!["kill", "plant", "defuse", "detonate"].includes(e.type)) continue;
    const m = document.createElement("i"); m.className = e.type === "kill" ? "" : "plant";
    m.style.left = `${(e.t - S.round.start) / len * 100}%`; marks.appendChild(m);
  }
  const sc = score(S.replay, S.round.index);
  $("score").innerHTML = `<span class="a">${sc.A}</span><span style="color:var(--muted);font-size:13px;align-self:center">Round ${S.round.index + 1}</span><span class="b">${sc.B}</span>`;
  S.feedKey = "";
}

function updateUI() {
  const r = S.round, len = r.end - r.start;
  $("scrub").value = Math.round((S.time - r.start) / len * 1000);
  $("clock").textContent = fmt(S.time - r.start);
  $("play").textContent = S.playing ? "❚❚" : "▶";
  for (const row of $("roster").children ? $("roster").querySelectorAll(".prow") : []) {
    const id = row.dataset.id, dead = isDead(S.replay, id, r, S.time);
    const st = stateAt(S.replay, id, S.time), hp = dead ? 0 : st ? st.hp : 0;
    row.classList.toggle("dead", dead);
    row.querySelector(".num").textContent = dead ? "✕" : hp;
    row.querySelector(".hp i").style.width = hp + "%";
  }
  const evs = eventsIn(S.replay, r.start, S.time).filter(e => e.type !== "roundStart");
  const key = evs.length + ":" + r.index;
  if (key !== S.feedKey) {
    S.feedKey = key;
    const feed = $("feed"); feed.innerHTML = "";
    for (const e of evs.slice().reverse()) {
      const li = document.createElement("li"), by = S.replay.byId;
      const t = `<span class="t">${fmt(e.t - r.start)}</span>`;
      if (e.type === "kill") {
        const v = by[e.victim], k = by[e.killer] || { team: "", name: "World" };
        li.innerHTML = `${t}<b class="k-${k.team}"></b> → <b class="k-${v.team}"></b> <span class="t w"></span>`;
        li.querySelectorAll("b")[0].textContent = k.name; li.querySelectorAll("b")[1].textContent = v.name;
        li.querySelector(".w").textContent = (e.weapon || "") + (e.headshot ? " · HS" : "");
      } else {
        const who = e.player ? by[e.player]?.name : "";
        li.innerHTML = `${t}<b>${{ plant: "Spike planted", defuse: "Spike defused", detonate: "Spike detonated" }[e.type] || e.type}</b> `;
        li.append(who ? `by ${who}` : "");
      }
      feed.appendChild(li);
    }
  }
}

function frame(now) {
  const dt = Math.min(0.1, (now - S.last) / 1000); S.last = now;
  if (S.replay) {
    if (S.playing) {
      S.time += dt * S.speed;
      if (S.time >= S.round.end) {
        const i = S.replay.rounds.indexOf(S.round);
        if (i < S.replay.rounds.length - 1) seekRound(i + 1); else { S.time = S.round.end; S.playing = false; }
      }
    }
    renderer.draw(S.replay, { ...S.view, round: S.round }, S.time, opts);
    updateUI();
  }
  requestAnimationFrame(frame);
}

// Controls
$("play").onclick = () => { S.playing = !S.playing; };
$("prevRound").onclick = () => seekRound(S.replay.rounds.indexOf(S.round) - 1);
$("nextRound").onclick = () => seekRound(S.replay.rounds.indexOf(S.round) + 1);
$("scrub").oninput = e => { S.time = S.round.start + e.target.value / 1000 * (S.round.end - S.round.start); };
$("speed").onchange = e => { S.speed = +e.target.value; };
$("optTrails").onchange = e => (opts.trails = e.target.checked);
$("optNames").onchange = e => (opts.names = e.target.checked);
$("optCones").onchange = e => (opts.cones = e.target.checked);
$("sampleBtn").onclick = () => load(sampleMatch());
window.addEventListener("keydown", e => {
  if (!S.replay || e.target.tagName === "INPUT" && e.target.type !== "range") return;
  if (e.code === "Space") { e.preventDefault(); S.playing = !S.playing; }
  else if (e.key === "ArrowRight") S.time = Math.min(S.round.end, S.time + 5);
  else if (e.key === "ArrowLeft") S.time = Math.max(S.round.start, S.time - 5);
  else if (e.key === "]") seekRound(S.replay.rounds.indexOf(S.round) + 1);
  else if (e.key === "[") seekRound(S.replay.rounds.indexOf(S.round) - 1);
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
  try {
    const raw = await parseVrf(file, st => {
      if (st.stage === "parsed") toast(`Read in ${(st.ms / 1000).toFixed(1)} s. Building the minimap…`, 0);
    });
    if (!raw.players.length) throw new Error("No player movement was found in this replay.");
    const names = await agentDisplayNames();
    for (const p of raw.players) {
      const d = names[p.agent]; if (d) { if (p.name === p.agent) p.name = d; p.agent = d; }
    }
    raw.fileName = file.name;
    await load(raw);
    toast(`${file.name}: ${raw.rounds.length} rounds on ${S.replay.map.name}. Team colours come from spawn sides, so check they look right.`, 8000);
  } catch (err) {
    toast(`Couldn't play ${file.name}: ${err.message}`, 0);
  }
}
$("saveBtn").onclick = () => {
  const blob = new Blob([JSON.stringify(S.raw)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = (S.raw.fileName || "replay").replace(/\.vrf$/i, "") + ".json";
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$("fileInput").onchange = e => openFile(e.target.files[0]);
const stage = $("stage");
stage.addEventListener("dragover", e => { e.preventDefault(); stage.classList.add("dragging"); });
stage.addEventListener("dragleave", () => stage.classList.remove("dragging"));
stage.addEventListener("drop", e => { e.preventDefault(); stage.classList.remove("dragging"); openFile(e.dataTransfer.files[0]); });

load(sampleMatch());
requestAnimationFrame(t => { S.last = t; frame(t); });
