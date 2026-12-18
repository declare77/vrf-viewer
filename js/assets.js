// Map images, coordinate transforms and agent icons from valorant-api.com (fetched in the browser).
const API = "https://valorant-api.com/v1";
let mapsP = null, agentsP = null;

function getJSON(url) {
  return fetch(url).then(r => (r.ok ? r.json() : Promise.reject(r.status))).then(j => j.data);
}

export function loadImage(src) {
  return new Promise(res => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
  });
}

// Find a map by its internal path (e.g. /Game/Maps/Ascent/Ascent) or display name.
export async function findMap(key) {
  if (!key) return null;
  mapsP ??= getJSON(`${API}/maps`).catch(() => []);
  const maps = await mapsP;
  const k = String(key).toLowerCase();
  const m = maps.find(m => (m.mapUrl || "").toLowerCase() === k)
    || maps.find(m => (m.displayName || "").toLowerCase() === k)
    || maps.find(m => k.includes((m.displayName || "@@").toLowerCase()));
  if (!m || !m.displayIcon) return null;
  return {
    name: m.displayName,
    image: await loadImage(m.displayIcon),
    // Community formula: minimap u/v from game X/Y (note the swap).
    toUV: (x, y) => [y * m.xMultiplier + m.xScalarToAdd, x * m.yMultiplier + m.yScalarToAdd],
  };
}

export const squash = x => String(x || "").toLowerCase().replace(/[^a-z]/g, "");

export async function agentIcons(names) {
  agentsP ??= getJSON(`${API}/agents?isPlayableCharacter=true`).catch(() => []);
  const agents = await agentsP;
  const out = {};
  await Promise.all(names.map(async n => {
    const a = agents.find(a => a.displayName.toLowerCase() === String(n).toLowerCase());
    if (a?.displayIconSmall) {
      const img = await loadImage(a.displayIconSmall);
      const ultIcon = (a.abilities || []).find(x => x.slot === "Ultimate")?.displayIcon || null;
      // Basic and signature abilities by name, with their key (Grenade = C, Ability1 = Q, Ability2 = E).
      const KEY = { Grenade: "C", Ability1: "Q", Ability2: "E" }, abil = {};
      for (const x of a.abilities || []) if (KEY[x.slot]) abil[squash(x.displayName)] = { src: x.displayIcon, key: KEY[x.slot], name: x.displayName };
      if (img) out[n] = { img, src: a.displayIconSmall, ult: ultIcon, abil };
    }
  }));
  return out;
}

// Internal agent codenames (e.g. "Wushu") to display names (e.g. "Jett"), keyed in lower case:
// replays spell some differently from valorant-api (Gekko is "AggroBot" in one, "Aggrobot" in the other).
export async function agentDisplayNames() {
  agentsP ??= getJSON(`${API}/agents?isPlayableCharacter=true`).catch(() => []);
  const out = {};
  for (const a of await agentsP) if (a.developerName) out[a.developerName.toLowerCase()] = a.displayName;
  return out;
}

// Gun folder (e.g. "Rifles/AK") -> { name, src } from valorant-api, matched on the asset folder.
let weaponsP = null;
export async function weaponInfo() {
  weaponsP ??= getJSON(`${API}/weapons`).catch(() => []);
  const out = {};
  for (const w of await weaponsP) {
    const m = String(w.assetPath || "").match(/Equippables\/Guns\/(.+)\/[^/]+$/);
    if (m) out[m[1]] = { name: w.displayName, src: w.killStreamIcon || w.displayIcon };
  }
  return out;
}

// The spike's own icon: the game shows it as the Standard game mode's icon.
let spikeP = null;
export function spikeIcon() {
  spikeP ??= getJSON(`${API}/gamemodes`).catch(() => []).then(list => {
    const e = (list || []).find(x => x.uuid === "96bd3920-4f36-d026-2b28-c683eb0bcac5" || x.displayName === "Standard");
    return e?.displayIcon ? loadImage(e.displayIcon) : null;
  });
  return spikeP;
}
