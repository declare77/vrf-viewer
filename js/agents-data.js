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

// Competitive buy phase length by round number (1-based), used when a replay doesn't
// record when the buy phase ended: pistol rounds and every overtime round get 45 s.
export const buySeconds = n => (n === 1 || n === 13 || n >= 25 ? 45 : 30);

// Overtime: from 12-12, sides swap every round and a team needs two rounds in a row.
// After each tied pair of overtime rounds the players may vote for a draw; the votes
// needed drop from 6 (at 13-13) to 3 (14-14) and then 1 (15-15 on).
export const OT_START = 25;
export const drawVotesNeeded = tied => (tied <= 13 ? 6 : tied === 14 ? 3 : 1);
export const OT_CREDITS = 5000;

// Basic and signature abilities per agent, in key order C, Q, E as far as known.
//   max: charges a player can hold; type: how spent charges come back
//     none              stays spent for the round
//     timer             comes back cd seconds after it's used
//     conditional_timer comes back sooner when picked up or recalled (cdShort) than destroyed (cd)
//     kill_reset        comes back after `kills` kills (or a Soul Orb, for Reyna)
//     always_on         always ready
//   cls: part of the replay's class name for that ability. Only set for agents seen in a
//     real replay; the charges and cooldowns shown always come from the replay itself.
//   pool: uses another ability's charges (Reyna's Dismiss shares Devour's).
// Among initiators only Breach's Fault Line, Fade's Haunt, Gekko's Wingman and Dizzy (from
// when he picks them back up), KAY/O's ZERO/POINT, Skye's Guiding Light and Sova's Recon Bolt
// come back on a timer; Tejo has none. Sage's timer is on Healing Orb, not Barrier Orb.
// Cooldowns are patch 13.11. Checked against the 13.00 notes (initiator signatures 60 s to
// 50 s, Deadlock GravNet 60 s to 50 s, Gekko reclaim 20 s to 15 s, Veto Interceptor reclaim
// 30 s to 20 s), 10.04 (Clove Ruse 30 s to 40 s), and timings measured in a 13.11 replay
// (Recon Bolt 50 s, Dark Cover 40 s, Ruse 40 s, Rendezvous 30 s).
const A = (name, max = 1, type = "none", more = {}) => ({ name, max, type, ...more });
export const ABILITIES = {
  // Duelists
  Jett: [A("Cloudburst", 2, "none", { cls: "Wushu_4_Smoke" }), A("Updraft", 1, "none", { cls: "Wushu_Q_CycloneBoost" }),
    A("Tailwind", 1, "kill_reset", { kills: 2, cls: "Wushu_E_Dash" })],
  // The replay shows Curveball carrying the 2-kill recharge, not Hot Hands.
  Phoenix: [A("Blaze", 1, "none", { cls: "Phoenix_Q_FireballWall" }), A("Curveball", 2, "kill_reset", { kills: 2, cls: "Phoenix_E_FlareCurve" }),
    A("Hot Hands", 1, "none", { cls: "Phoenix_4_Molotov" })],
  Raze: [A("Boom Bot", 1, "none", { cls: "Clay_E_Boomba" }), A("Blast Pack", 2, "none", { cls: "Clay_Q_Satchel" }),
    A("Paint Shells", 1, "kill_reset", { kills: 2, cls: "Clay_4_ClusterGrenade" })],
  Reyna: [A("Leer", 2, "none", { cls: "Vampire_4_NearsightAoE" }), A("Devour", 2, "kill_reset", { orb: true, cls: "Vampire_Q_Heal" }),
    A("Dismiss", 2, "kill_reset", { orb: true, pool: "Devour", cls: "Vampire_E_Escape" })],
  Yoru: [A("Fakeout"), A("Blindside"), A("Gatecrash", 1, "timer", { cd: 40, kills: 2 })],
  Neon: [A("Fast Lane"), A("Relay Bolt"), A("High Gear", 1, "always_on")],
  Iso: [A("Contingency"), A("Undercut"), A("Double Tap", 1, "kill_reset", { kills: 1, orb: true })],
  Waylay: [A("Saturate"), A("Lightspeed"), A("Refract", 1, "kill_reset", { kills: 2 })],
  Hush: [A("Flow"), A("Flashbulb"), A("Displacement", 1, "kill_reset", { kills: 2 })],
  // Initiators
  Sova: [A("Owl Drone", 1, "none", { cls: "Hunter_E_DeployDrone" }), A("Shock Bolt", 2, "none", { cls: "Hunter_4_BoltExplosive" }),
    A("Recon Bolt", 1, "timer", { cd: 50, cls: "Hunter_Q_RevealBolt" })],
  Breach: [A("Aftershock"), A("Flashpoint", 2), A("Fault Line", 1, "timer", { cd: 50 })],
  Skye: [A("Regrowth"), A("Trailblazer"), A("Guiding Light", 2, "timer", { cd: 50 })],
  "KAY/O": [A("FRAG/ment"), A("FLASH/drive", 2), A("ZERO/POINT", 1, "timer", { cd: 50 })],
  Fade: [A("Prowler", 2), A("Seize"), A("Haunt", 1, "timer", { cd: 50 })],
  Gekko: [A("Mosh Pit", 1, "none", { cls: "Aggrobot_C_ExplodeyPatch" }), A("Wingman", 1, "conditional_timer", { cd: 15, cdShort: 15, cls: "Aggrobot_SeekerNade", note: "the cooldown starts once Gekko picks the globule back up" }),
    A("Dizzy", 1, "conditional_timer", { cd: 15, cdShort: 15, cls: "Aggrobot_DiscTurret", note: "the cooldown starts once Gekko picks the globule back up" })],
  Tejo: [A("Stealth Drone"), A("Special Delivery"), A("Guided Salvo", 2)],
  // Controllers
  Brimstone: [A("Stim Beacon"), A("Incendiary"), A("Sky Smoke", 3)],
  Omen: [A("Shrouded Step", 2, "none", { cls: "Wraith_E_ShortTeleport" }), A("Paranoia", 1, "none", { cls: "Wraith_Q_NearsightMissile" }),
    A("Dark Cover", 2, "timer", { cd: 40, cls: "Wraith_4_Smoke" })],
  Viper: [A("Snake Bite"), A("Poison Cloud"), A("Toxic Screen")],
  Astra: [A("Gravity Well"), A("Nova Pulse"), A("Nebula", 2, "conditional_timer", { cd: 25, cdShort: 15, note: "15 s after Dissipate" })],
  Harbor: [A("Storm Surge"), A("High Tide"), A("Cove", 1, "timer", { cd: 40 })],
  Clove: [A("Pick-me-up", 1, "none", { cls: "Smonk_BFArmor" }), A("Meddle", 1, "none", { cls: "Smonk_DebuffKnife" }),
    A("Ruse", 2, "timer", { cd: 40, cls: "Smonk_E_MapTargetSmoke" })],
  // Miks (codename Iris). Waveform's 40 s comes from three 13.11 replays.
  Miks: [A("M-pulse", 2, "none", { cls: "Iris_Thumper" }), A("Harmonize", 1, "none", { cls: "Iris_Harmonize" }),
    A("Waveform", 2, "timer", { cd: 40, cls: "Iris_E_MT_Smoke" })],
  // Sentinels
  Sage: [A("Barrier Orb"), A("Slow Orb", 2), A("Healing Orb", 1, "timer", { cd: 45 })],
  Cypher: [A("Trapwire", 2), A("Cyber Cage", 2), A("Spycam", 1, "conditional_timer", { cd: 45, cdShort: 15 })],
  Killjoy: [A("Nanoswarm", 2), A("Alarmbot"), A("Turret", 1, "conditional_timer", { cd: 45, cdShort: 20 })],
  Chamber: [A("Trademark", 1, "none", { cls: "Deadeye_4_Trap" }), A("Headhunter", 8, "none", { cls: "Deadeye_Q_Pistol" }),
    A("Rendezvous", 1, "timer", { cd: 30, cls: "Deadeye_E_Teleporter" })],
  Deadlock: [A("Barrier Mesh"), A("Sonic Sensor", 2), A("GravNet", 1, "timer", { cd: 50 })],
  Vyse: [A("Razorvine", 2), A("Shear"), A("Arc Rose", 1, "conditional_timer", { cd: 45, cdShort: 20 })],
  Veto: [A("Crosscut", 2), A("Chokehold"), A("Interceptor", 1, "conditional_timer", { cd: 45, cdShort: 20 })],
};
