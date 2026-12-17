# VRF Viewer

Plays Valorant replays on the minimap, in the browser. Static site: no server, no install.

## Run locally
Any static server, e.g. `npx serve .` then open the printed address.

## What works now
- Minimap player: rounds bar, play/pause, scrubber with kill/plant marks, 0.5–8× speed,
  trails, vision cones, names, roster with HP, kill feed, spike, smokes/walls/mollies.
- Sample match (4 rounds on a made-up arena) so the player can be tried without a replay.
- Opening a .vrf reads its header in the browser and reports the game build, map and
  whether the parsers support that patch.
- Opening a replay JSON (schema in js/replay.js) plays it. Real maps load their minimap
  image and coordinate transform from valorant-api.com.

## Next
Compile the vrfkit core reader (Rust, Apache-2.0) to WebAssembly, run it in a Web Worker,
and convert its output to the schema in js/replay.js. See docs/FORMAT-NOTES.md.

Not affiliated with or endorsed by Riot Games.
