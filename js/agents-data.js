// Static game data that the replay doesn't carry.

// Ultimate point cost per agent, patch 13.11 (December 2026).
// Source: the official VALORANT Wiki (wiki.playvalorant.com), "Abilities" page and each
// agent's page, read on Dec 18, 2026. Cross-checked against a 13.11 replay: the highest
// NumUltimatePoints each player reached matches these for Chamber, Clove, Jett, Omen,
// Phoenix, Reyna and Sova.
export const ULT_COST = {
  Astra: 7, Breach: 8, Brimstone: 8, Chamber: 8, Clove: 8, Cypher: 7, Deadlock: 7, Fade: 8,
  Gekko: 8, Harbor: 7, Hush: 8, Iso: 7, Jett: 8, "KAY/O": 8, Killjoy: 9, Miks: 8, Neon: 8,
  Omen: 7, Phoenix: 7, Raze: 8, Reyna: 7, Sage: 7, Skye: 8, Sova: 8, Tejo: 9, Veto: 7,
  Viper: 9, Vyse: 8, Waylay: 8, Yoru: 8,
};

// Gun folders under /Game/Equippables/Guns/ -> display name, used when valorant-api.com
// can't be reached. Sidearms are the fallback when a player has no primary.
export const GUNS = {
  "Sidearms/BasePistol": "Classic", "Sidearms/Slim": "Shorty", "Sidearms/Compact": "Frenzy",
  "Sidearms/Luger": "Ghost", "Sidearms/Revolver": "Sheriff",
  "SubMachineGuns/Vector": "Stinger", "SubMachineGuns/MP5": "Spectre",
  "Shotguns/PumpShotgun": "Bucky", "Shotguns/AutoShotgun": "Judge",
  "Rifles/Burst": "Bulldog", "SniperRifles/DMR": "Guardian", "Rifles/Carbine": "Phantom",
  "Rifles/AK": "Vandal", "SniperRifles/Leversniper": "Marshal", "SniperRifles/Doublesniper": "Outlaw",
  "SniperRifles/Boltsniper": "Operator", "HvyMachineGuns/LMG": "Ares", "HvyMachineGuns/HMG": "Odin",
};
export const isSidearm = key => String(key).startsWith("Sidearms/");
