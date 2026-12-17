# Valorant .vrf replay format — research notes (2026-12-17)

## Verdict
Feasible to parse in the browser. Best route: compile an existing open-source
Rust parser (vrfkit) to WebAssembly and run it in a Web Worker. Nothing is uploaded,
nothing installed.

## What a .vrf is
- Saved by VALORANT's replay system (PC since patch 11.06) in the game's
  `Saved\Demos` folder (per OP.GG's upload page). ~60 MB per match.
- Unreal Engine network replay (demo) container: header + chunks (ReplayData,
  Checkpoint, Event). Unreal values 522/1009, replay version 5.3.2 (per
  michel-giehl/ValorantReplayParser README).
- Payload compression: Oodle (Kraken family). Pure-Rust decoder `oozextract`
  (crates.io 0.5.7) — confirmed here it builds for wasm32-unknown-unknown.
- Not encrypted with a key, but obfuscated with a **per-build payload transform**
  (seed addend, offset, op sequence; shared 768-byte S-box). Each new patch needs
  a new transform entry. This is the main maintenance cost.

## Open-source parsers found
| Project | Lang | License | Builds supported (as last read) | Notes |
|---|---|---|---|---|
| fraxalotl/vrfkit | Rust | Apache-2.0 (≤v0.2.0 MIT) | 11.06–13.10 | Richest: kills, rounds, spike, utility positions, economy, health, movement rows. forbid(unsafe). Core reader excludes Arrow/Parquet. Best WASM candidate. |
| michel-giehl/ValorantReplayParser | C# (.NET 10) | MIT | 11.06–13.08 | Alpha. Movement, agents, gunplay done; abilities in progress. |
| Ka1serM/vrfparse | C++23 | MIT | 11.06–13.10 (gaps) | Has a Timeline API: rounds, kills, plants/defuses, per-character position + HP over time. |
Several vrfkit forks exist (michel-giehl, tsukasakaneko, thomas-quant, yakisoba0728).

## Risk: patch coverage
Current live patch is 13.11 (released 2026-12-01). Parsers listed up to 13.10 at first; vrfkit v0.8.2 (yakisoba0728/vrfkit, Dec 18 2026) added 13.11, and the viewer bundles that version.
A 13.11 replay may fail until its transform is added. Must check the build string
in a real file (header contains `++Ares-Core+release-13.xx`).

## Data we can realistically get (per vrfkit/vrfparse READMEs)
- Player positions over time (movement stream; ~1.8M rows in one match), view
  direction (OP.GG shows it, so it is recoverable), HP/armor
- Roster: player ↔ character ↔ team
- Rounds (start, index), kills (killer/victim), spike plant/defuse/detonate + carrier
- Utility: smokes, walls, mollies, slows, traps with position + lifetime; ability casts
- Economy, weapons, ammo
Unread so far: vrfkit docs/DATA.md and USAGE.md (GitHub fetch limit) — exact
column names and sampling rate still to confirm.

## Minimap mapping
valorant-api.com `/v1/maps` gives per map: displayIcon (minimap image),
xMultiplier, yMultiplier, xScalarToAdd, yScalarToAdd, callouts.
Community formula (to verify against real data):
  u = gameY * xMultiplier + xScalarToAdd ; v = gameX * yMultiplier + yScalarToAdd
  (0..1, multiply by image size). Note the X/Y swap.
valorant-api.com is blocked from this cloud sandbox's network, but a browser page can fetch it.

## Alternatives
- Riot API VAL-MATCH-V1: needs an approved production key + RSO opt-in;
  personal keys not supported. Not practical for a hobby viewer.
- OP.GG already offers a 2D replay viewer (upload .vrf, patch 13.00+, server side,
  ~5 min). Our edge: instant, private, in-browser, no account.

## Terms
- Reading a saved file offline does not touch the running game or Vanguard.
- The transforms come from reverse engineering the game build; Riot's terms
  restrict reverse engineering. Third-party sites (OP.GG) do this openly, but it is
  a grey area, not a blessing. Don't ship anything that runs alongside the client.

## Plan
1. Get a real .vrf (Drive upload) → read header/build string, entropy check.
2. Build minimap player (canvas, timeline, rounds, kill feed) on a JSON event
   schema; run on synthetic sample data first.
3. WASM: build vrfkit core reader → wasm-bindgen → Web Worker → emit the same
   JSON schema. Downsample movement (e.g. 10–20 Hz) for rendering.
4. Repo + GitHub Pages (needs Stephan's GitHub; ask first).
