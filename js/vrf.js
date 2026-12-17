// First look at a .vrf in the browser: read the uncompressed header and pull out the
// game build and map. Full decoding (positions, kills) will come from the parser
// compiled to WebAssembly.
const SUPPORTED_MAX = [13, 10]; // newest build the open-source parsers list (Dec 2026)

function findAscii(bytes, needle, from = 0) {
  const n = new TextEncoder().encode(needle);
  outer: for (let i = from; i <= bytes.length - n.length; i++) {
    for (let j = 0; j < n.length; j++) if (bytes[i + j] !== n[j]) continue outer;
    return i;
  }
  return -1;
}
function readAsciiRun(bytes, at, max = 120) {
  let s = "";
  for (let i = at; i < Math.min(bytes.length, at + max); i++) {
    const c = bytes[i]; if (c < 32 || c > 126) break; s += String.fromCharCode(c);
  }
  return s;
}
// Also try UTF-16LE (Unreal FString can be wide).
function findWide(bytes, needle) {
  const n = []; for (const ch of needle) n.push(ch.charCodeAt(0), 0);
  return findAscii(bytes, String.fromCharCode(...n));
}

export async function sniffVrf(file) {
  const head = new Uint8Array(await file.slice(0, 4 * 1024 * 1024).arrayBuffer());
  const mb = (file.size / 1048576).toFixed(1);
  const magic = [...head.slice(0, 4)].map(b => b.toString(16).padStart(2, "0")).join(" ");
  let build = null, map = null;
  let i = findAscii(head, "++Ares-Core+");
  if (i >= 0) build = readAsciiRun(head, i);
  else if ((i = findWide(head, "++Ares-Core+")) >= 0) {
    let s = ""; for (let k = i; k < i + 160; k += 2) { const c = head[k]; if (c < 32 || c > 126 || head[k + 1]) break; s += String.fromCharCode(c); }
    build = s;
  }
  let m = findAscii(head, "/Game/Maps/");
  if (m >= 0) map = readAsciiRun(head, m);

  const ver = build && build.match(/release-(?:china-)?(\d+)\.(\d+)/);
  let support = "";
  if (ver) {
    const [a, b] = [+ver[1], +ver[2]];
    const ok = a < SUPPORTED_MAX[0] || (a === SUPPORTED_MAX[0] && b <= SUPPORTED_MAX[1]);
    support = ok ? " Parsers already support this patch." : " This patch is newer than the parsers support so far.";
  }
  const parts = [`${file.name}: ${mb} MB.`];
  parts.push(build ? `Game build ${build}.` : `No build string found in the first 4 MB (starts with ${magic}).`);
  if (map) parts.push(`Map ${map.split("/").pop()}.`);
  parts.push(support.trim(), "Playing it on the minimap comes with the next update; the sample match keeps playing for now.");
  return { build, map, size: file.size, magic, message: parts.filter(Boolean).join(" ") };
}
