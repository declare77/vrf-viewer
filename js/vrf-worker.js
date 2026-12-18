// Parses a .vrf off the main thread: vrfkit (compiled to WebAssembly) reads the file,
// vrf-model.js turns what it found into the player's replay format.
import init, { inspect, parse } from "../pkg/vrf_wasm.js?v=20261218g";
import { buildReplay } from "./vrf-model.js?v=20261218g";

const ready = init({ module_or_path: new URL("../pkg/vrf_wasm_bg.wasm?v=20261218g", import.meta.url) });

self.onmessage = async ({ data }) => {
  try {
    await ready;
    const bytes = new Uint8Array(data.buffer);
    let meta = null;
    try { meta = JSON.parse(inspect(bytes)); } catch { /* the full read reports the error */ }
    self.postMessage({ stage: "meta", meta });
    const t0 = performance.now();
    const raw = JSON.parse(parse(bytes));
    self.postMessage({ stage: "parsed", ms: Math.round(performance.now() - t0) });
    self.postMessage({ stage: "done", replay: buildReplay(raw), meta: raw.meta });
  } catch (err) {
    self.postMessage({ stage: "error", message: String(err && err.message || err) });
  }
};
