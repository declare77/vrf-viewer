# VRF Viewer

Plays Valorant replays on the minimap, in the browser. Static site: no server, no install.

## Run locally
Any static server, e.g. `npx serve .` then open the printed address.

## What works now
- Open a `.vrf` (`%LOCALAPPDATA%\VALORANT\Saved\Demos` on your PC) or drop it on the map. It is read
  entirely in your browser by [vrfkit](https://github.com/yakisoba0728/vrfkit) compiled to
  WebAssembly (patches up to 13.11). Nothing is uploaded.
- Broadcast-style layout: the map in the center with one team's player cards on each side.
  The top bar shows each side's score, round and round timer (buy phase, 1:40, then the 0:45
  spike timer), with a sword for the attacking side and a shield for the defending side.
  Attack is red and defense is blue, and the colours follow the side swap at half time.
- Player cards that fill each side: agent, kills, deaths and assists so far, a health bar
  with the number, their armour (light, heavy or regen shield) and what's left of it, their
  credits, the gun they carry (their primary if they have one, otherwise their sidearm), and
  their ultimate points as a ring of dashes around the ult icon, one dash per point.
  Ultimate costs are for patch 13.11, from the official VALORANT Wiki (see `js/agents-data.js`).
- Full-match timeline: one bar from the start of round 1 to the end of the last round,
  split into a block per round (a thin underline shows which side won it). Click or drag
  anywhere to seek; the round, scores, sides and timer follow. A white diamond marks where
  you are, and a two-arrow icon marks each side swap.
- Player markers: pick a player in **Markers** (or click their card) to put their kills
  (green dots, a number when several come close together), deaths (red lines) and
  ultimates (white stars) on the timeline. Hover a marker for who and when. An ultimate
  counts as used when that player's points drop from full to 0; the half-time reset, when
  everyone drops at once, doesn't count.
- Buy phases: the start of each round block is tinted and ends in a thin tick where the buy
  phase ends. Hovering the timeline shows the round, time and phase (Buy Phase, Live Round,
  Spike Planted, Round Over), and the top bar shows the phase under the round clock. The
  replay records when each buy phase ends; when it doesn't, the competitive lengths are
  used (45 s for rounds 1, 13 and every overtime round, 30 s otherwise).
- Overtime (round 25 on, after 12-12): overtime blocks are tinted purple, side swaps are
  marked every round, and the top bar shows the draw vote during the buy phase after each
  tied pair (6 votes at 13-13, 3 at 14-14, 1 from 15-15) and who won once a team is two
  rounds clear. Credits and ultimate points always come from the replay; the 5,000-credit
  overtime rule is shown only when a replay has no credits.
- Abilities: each card shows the agent's basic and signature abilities with a white pip per
  charge (dim once spent). A cooldown shows as a sweep round the icon with the seconds left;
  hover an ability for its recharge rule, when it was last used and the exact round and time
  it comes back (or that the round ends first). Charges and cooldowns are read from the
  replay, so scrubbing either way always gives the same answer. Reference data for every
  agent is in `js/agents-data.js` (patch 13.11); only Chamber, Clove, Jett, Omen, Phoenix,
  Reyna and Sova have been matched against a real replay so far, and other agents' abilities
  are paired by name or charge count (the tooltip says when a name isn't confirmed).
- Utility on the map: every placed ability (smokes, mollies, slows, walls, traps, tethers,
  orbs, recon darts and their pulses) is drawn with its ability icon at the spot the replay
  gives, from the moment it lands until the replay removes it or the round ends. Areas use
  typical sizes for each kind (the replay gives a position, not a radius); the recon scan
  ring is about 30 m. When the replay reports damage to an object (walls, Reyna's Leer) a
  health bar shows it going down.
- Spike: drawn with the game's own icon where it was planted, pulsing until it's defused.
- Minimap player: play/pause, ±5 s, previous/next round, 0.5–8× speed, trails, vision
  cones, kill feed over the map. Keys: space, ← →, [ ].
- Save JSON: keeps the minimap data of a parsed replay as a small file you can reopen or share.
- Landing page: nothing is drawn until you open a replay. Drop a `.vrf` (or a saved `.json`)
  anywhere on the page or browse for one; progress shows in the drop zone while it's read.
- Sample match (4 rounds on a made-up arena), opt-in from the landing page or the header, so
  the player can be tried without a replay.

## Limits
- Replays carry no player names, so players show as their agents.
- Teams are worked out from spawn sides and kills, attackers from who carries the spike.
  Round winners are inferred from spike events and eliminations (checked on a 13.11 Haven
  match: 24 rounds, final score 13-11).
- Health comes from the replay's damage and heal updates.
- Credits, guns and armour follow every buy, sell, rebuy, drop and pickup, because the replay
  names who holds each gun and armour item and records when it's sold or gone.
- Placed utility has been checked on a Haven match with Chamber, Clove, Jett, Omen, Phoenix,
  Reyna and Sova. Viper's wall and orb and Sage's wall haven't been seen in a replay yet, and a
  wall's direction is taken from how it faced when it spawned.
- Drones and other pawns (Sova's Owl Drone, Fade's Prowler, Gekko's Wingman and Thrash, Skye's
  Trailblazer, Raze's Boom Bot, Killjoy's Alarmbot and Turret, Cypher's Spycam) follow the path the
  replay records for them, with a short trail and a pointer for which way they face. JSON files
  saved before this change have no paths, so pawns stay hidden in them.
- Not read from real replays yet: the draw vote itself (the votes
  needed come from the rules; no overtime replay has been checked yet).
- Each new Valorant patch needs a vrfkit update before its replays open.

## How it fits together
- `wasm/`: Rust bridge crate that runs vrfkit and returns the minimap data as JSON. It builds
  from the `wasm-single-thread` branch of declare77/vrfkit (v0.8.2 plus a fix so it runs
  without threads in the browser).
  Build: `cd wasm && cargo build --release --target wasm32-unknown-unknown && wasm-bindgen --target web --no-typescript --out-dir ../pkg target/wasm32-unknown-unknown/release/vrf_wasm.wasm`
- `pkg/`: the built WebAssembly and its JS glue, committed because Pages has no build step.
- `js/vrf-worker.js` runs it off the main thread; `js/vrf-model.js` builds players, teams,
  rounds and events; `js/replay.js` documents the replay format the player draws.

vrfkit is Apache-2.0; its licence and notice are in `third_party/vrfkit/`.

Not affiliated with or endorsed by Riot Games.

## Updating the site
Every script, the stylesheet and the WebAssembly file are loaded with a `?v=` tag
(for example `js/main.js?v=20261218e`). Change that tag everywhere in `index.html` and
`js/*.js` whenever files change, so browsers never mix a cached old file with new ones.

- **Ability pictures**: smokes, fire areas, Leer, Haunt and Sage's wall are drawn with their own pictures, at their real in-game size (sizes come from wikis and community measurements, not the replay).
- **Sova's Recon Bolt**: a dashed ring for its 30 m reveal range (from the game wiki) while the bolt is out, with a blue dot where it landed, the way Fade's Haunt shows.
- **Viper's wall**: drawn as a straight green line through the points the replay records along it, or 60 m from where she cast it if a replay has no points.
