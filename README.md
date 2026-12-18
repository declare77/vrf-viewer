# VRF Viewer

Plays Valorant replays on the minimap, in the browser. Static site: no server, no install.

## Run locally
Any static server, e.g. `npx serve .` then open the printed address.

## What works now
- Open a `.vrf` (Documents\VALORANT\Saved\Demos on your PC) or drop it on the map. It is read
  entirely in your browser by [vrfkit](https://github.com/yakisoba0728/vrfkit) compiled to
  WebAssembly (patches up to 13.11). Nothing is uploaded.
- Broadcast-style layout: the map in the center with one team's player cards on each side.
  The top bar shows each side's score, round and round timer (buy phase, 1:40, then the 0:45
  spike timer), with a sword for the attacking side and a shield for the defending side.
  Attack is red and defense is blue, and the colours follow the side swap at half time.
- Player cards: agent, kills and deaths so far, alive or dead and who got the kill.
- Minimap player: rounds bar (coloured by which side won, with a gap at the side swap),
  play/pause, scrubber with kill/plant marks, 0.5–8× speed, trails, vision cones, kill feed
  over the map, spike.
- Save JSON: keeps the minimap data of a parsed replay as a small file you can reopen or share.
- Sample match (4 rounds on a made-up arena) so the player can be tried without a replay.

## Limits
- Replays carry no player names, so players show as their agents.
- Teams are worked out from spawn sides and kills, attackers from who carries the spike.
  Round winners are inferred from spike events and eliminations (checked on a 13.11 Haven
  match: 24 rounds, final score 13-11).
- Not read from real replays yet: health and armour, credits, weapons, ability charges,
  ultimate points and utility on the map. Cards show alive or dead instead of a health number.
  vrfkit documents where each of these lives in the replay, so they can be added.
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
