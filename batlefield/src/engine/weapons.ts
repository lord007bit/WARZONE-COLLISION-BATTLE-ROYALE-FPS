// ============================================================
// Arsenal, Attachments, Camos, Perks, Operators, Loadouts & Ranks
// ============================================================
import {
  AttachmentDef,
  Attachments,
  AttachSlot,
  BuyStationItem,
  Caliber,
  CamoDef,
  LoadoutConfig,
  OperatorDef,
  PerkDef,
  Rarity,
  RARITY_ORDER,
  WeaponDef,
  WeaponInstance,
} from "./types";
import { clamp, shortUid } from "./math";

export const WEAPONS: Record<string, WeaponDef> = {
  m4a1: {
    id: "m4a1",
    name: "M4A1 STRIKER",
    shortName: "M4A1",
    cls: "ar",
    caliber: "556",
    damage: 28,
    headMult: 1.65,
    limbMult: 0.85,
    rpm: 760,
    magSize: 30,
    reloadTime: 2.05,
    fireModes: ["auto", "semi"],
    pellets: 1,
    spreadHip: 2.3,
    spreadAds: 0.22,
    recoilV: 0.82,
    recoilH: 0.34,
    recoilPattern: [0, 0.1, 0.2, 0.35, 0.2, -0.1, -0.35, -0.4, -0.2, 0.15, 0.3, 0.1],
    range: [48, 165],
    minDmgMult: 0.62,
    adsZoom: 1.32,
    adsTime: 0.22,
    moveMult: 0.97,
    bulletSpeed: 760,
    unlockLevel: 1,
    desc: "Modular 5.56 workhorse with predictable vertical climb and strong mid-range authority.",
    lootWeight: 18,
  },
  ak103: {
    id: "ak103",
    name: "AK-103 KASTOV",
    shortName: "AK-103",
    cls: "ar",
    caliber: "762",
    damage: 36,
    headMult: 1.7,
    limbMult: 0.85,
    rpm: 600,
    magSize: 30,
    reloadTime: 2.3,
    fireModes: ["auto", "semi"],
    pellets: 1,
    spreadHip: 2.7,
    spreadAds: 0.28,
    recoilV: 1.22,
    recoilH: 0.56,
    recoilPattern: [0.2, 0.45, 0.5, 0.15, -0.3, -0.55, -0.3, 0.2, 0.4, -0.2],
    range: [52, 175],
    minDmgMult: 0.64,
    adsZoom: 1.32,
    adsTime: 0.25,
    moveMult: 0.95,
    bulletSpeed: 690,
    unlockLevel: 1,
    desc: "Hard-hitting 7.62 rifle. Punishing stopping power that rewards disciplined burst control.",
    lootWeight: 16,
  },
  acrx: {
    id: "acrx",
    name: "ACR-X PHANTOM",
    shortName: "ACR-X",
    cls: "ar",
    caliber: "556",
    damage: 31,
    headMult: 1.72,
    limbMult: 0.88,
    rpm: 800,
    magSize: 36,
    reloadTime: 1.9,
    fireModes: ["auto", "burst", "semi"],
    pellets: 1,
    spreadHip: 1.95,
    spreadAds: 0.14,
    recoilV: 0.66,
    recoilH: 0.24,
    recoilPattern: [0, 0.05, 0.1, -0.05, -0.1, 0.08, 0.12, -0.08],
    range: [60, 195],
    minDmgMult: 0.68,
    adsZoom: 1.42,
    adsTime: 0.2,
    moveMult: 0.98,
    bulletSpeed: 840,
    unlockLevel: 4,
    desc: "Precision adaptive combat rifle with laser-flat recoil. Prized in high-tier drops.",
    lootWeight: 5,
  },
  mp5k: {
    id: "mp5k",
    name: "MP5K SHROUD",
    shortName: "MP5K",
    cls: "smg",
    caliber: "9mm",
    damage: 24,
    headMult: 1.55,
    limbMult: 0.85,
    rpm: 860,
    magSize: 30,
    reloadTime: 1.75,
    fireModes: ["auto", "burst"],
    pellets: 1,
    spreadHip: 1.65,
    spreadAds: 0.35,
    recoilV: 0.62,
    recoilH: 0.42,
    recoilPattern: [0, -0.15, -0.25, 0.1, 0.3, 0.25, -0.2, -0.3],
    range: [22, 78],
    minDmgMult: 0.48,
    adsZoom: 1.2,
    adsTime: 0.16,
    moveMult: 1.05,
    bulletSpeed: 500,
    unlockLevel: 1,
    desc: "Iconic roller-delayed 9mm SMG. Fast handling and lethal inside buildings and bunkers.",
    lootWeight: 17,
  },
  fennec: {
    id: "fennec",
    name: "FENNEC .45",
    shortName: "FENNEC",
    cls: "smg",
    caliber: "9mm",
    damage: 20,
    headMult: 1.5,
    limbMult: 0.85,
    rpm: 1060,
    magSize: 36,
    reloadTime: 1.85,
    fireModes: ["auto", "burst"],
    pellets: 1,
    spreadHip: 1.8,
    spreadAds: 0.48,
    recoilV: 0.56,
    recoilH: 0.52,
    recoilPattern: [0.1, -0.2, 0.3, -0.35, 0.25, -0.15, 0.4, -0.3],
    range: [18, 62],
    minDmgMult: 0.42,
    adsZoom: 1.18,
    adsTime: 0.15,
    moveMult: 1.07,
    bulletSpeed: 460,
    unlockLevel: 3,
    desc: "Blistering rate-of-fire CQB shredder that melts armor plates at point-blank range.",
    lootWeight: 11,
  },
  m870: {
    id: "m870",
    name: "M870 BREACHER",
    shortName: "M870",
    cls: "shotgun",
    caliber: "12g",
    damage: 19,
    headMult: 1.35,
    limbMult: 0.8,
    rpm: 78,
    magSize: 7,
    reloadTime: 2.55,
    fireModes: ["semi"],
    pellets: 9,
    spreadHip: 4.3,
    spreadAds: 2.55,
    recoilV: 3.1,
    recoilH: 0.9,
    recoilPattern: [0.2, -0.2, 0.3, -0.1],
    range: [9, 32],
    minDmgMult: 0.18,
    adsZoom: 1.15,
    adsTime: 0.2,
    moveMult: 1.0,
    bulletSpeed: 390,
    action: "pump",
    unlockLevel: 1,
    desc: "12-gauge pump-action tactical shotgun. Devastating room-clearer in tight corridors.",
    lootWeight: 13,
  },
  m249: {
    id: "m249",
    name: "M249 BRUEN",
    shortName: "M249",
    cls: "lmg",
    caliber: "556",
    damage: 29,
    headMult: 1.6,
    limbMult: 0.85,
    rpm: 740,
    magSize: 80,
    reloadTime: 3.8,
    fireModes: ["auto"],
    pellets: 1,
    spreadHip: 3.2,
    spreadAds: 0.34,
    recoilV: 0.86,
    recoilH: 0.48,
    recoilPattern: [0.2, 0.3, 0.1, -0.2, -0.35, -0.1, 0.25, 0.35],
    range: [55, 190],
    minDmgMult: 0.58,
    adsZoom: 1.3,
    adsTime: 0.32,
    moveMult: 0.89,
    bulletSpeed: 740,
    unlockLevel: 2,
    desc: "Belt-fed 80-round squad automatic weapon built to suppress squads and shred vehicles.",
    lootWeight: 9,
  },
  mk14: {
    id: "mk14",
    name: "MK14 EBR",
    shortName: "MK14",
    cls: "dmr",
    caliber: "762",
    damage: 60,
    headMult: 1.95,
    limbMult: 0.82,
    rpm: 235,
    magSize: 14,
    reloadTime: 2.35,
    fireModes: ["semi"],
    pellets: 1,
    spreadHip: 3.1,
    spreadAds: 0.08,
    recoilV: 2.05,
    recoilH: 0.42,
    recoilPattern: [0.15, -0.15, 0.2, -0.1],
    range: [95, 290],
    minDmgMult: 0.72,
    adsZoom: 2.2,
    adsTime: 0.26,
    moveMult: 0.94,
    bulletSpeed: 880,
    unlockLevel: 2,
    desc: "Semi-auto 7.62 marksman rifle bridging assault rifle tempo and sniper reach.",
    lootWeight: 10,
  },
  ax50: {
    id: "ax50",
    name: "AX-50 INTERVENTION",
    shortName: "AX-50",
    cls: "sniper",
    caliber: "338",
    damage: 118,
    headMult: 2.3,
    limbMult: 0.8,
    rpm: 46,
    magSize: 5,
    reloadTime: 3.1,
    fireModes: ["semi"],
    pellets: 1,
    spreadHip: 5.8,
    spreadAds: 0.015,
    recoilV: 4.2,
    recoilH: 0.7,
    recoilPattern: [0.1, -0.1],
    range: [180, 560],
    minDmgMult: 0.85,
    adsZoom: 5.2,
    adsTime: 0.34,
    moveMult: 0.9,
    bulletSpeed: 1050,
    action: "bolt",
    unlockLevel: 1,
    desc: "Anti-materiel .338 bolt-action sniper. One-shot headshot down even through full plates.",
    lootWeight: 6,
    defaultOpticReticle: "sniper",
  },
  x16: {
    id: "x16",
    name: "X16 TAC",
    shortName: "X16",
    cls: "pistol",
    caliber: "9mm",
    damage: 29,
    headMult: 1.8,
    limbMult: 0.85,
    rpm: 420,
    magSize: 15,
    reloadTime: 1.25,
    fireModes: ["semi"],
    pellets: 1,
    spreadHip: 1.45,
    spreadAds: 0.25,
    recoilV: 1.1,
    recoilH: 0.3,
    recoilPattern: [0, 0.15, -0.15],
    range: [20, 62],
    minDmgMult: 0.48,
    adsZoom: 1.16,
    adsTime: 0.13,
    moveMult: 1.08,
    bulletSpeed: 440,
    unlockLevel: 1,
    desc: "Reliable polymer-frame tactical sidearm with snappy draw and crisp semi-auto trigger.",
    lootWeight: 7,
  },
};

export const WEAPON_LIST: WeaponDef[] = Object.values(WEAPONS);

export const ATTACHMENTS: Record<string, AttachmentDef> = {
  reflex: {
    id: "reflex",
    name: "G.I. Mini Reflex",
    shortName: "REFLEX",
    slot: "optic",
    desc: "Low-profile illuminated red-dot optic.",
    pros: ["Crisp red dot", "1.35x sight"],
    unlockLevel: 1,
    zoom: 1.35,
    reticle: "dot",
    adsSpreadMult: 0.92,
  },
  holo: {
    id: "holo",
    name: "Corp Combat Holo",
    shortName: "HOLO 1.8x",
    slot: "optic",
    desc: "Holographic ring-dot reticle for rapid target acquisition.",
    pros: ["1.8x magnification", "-10% ADS spread"],
    unlockLevel: 1,
    zoom: 1.8,
    reticle: "holo",
    adsSpreadMult: 0.9,
  },
  acog: {
    id: "acog",
    name: "VLK 3.0x Optic",
    shortName: "VLK 3x",
    slot: "optic",
    desc: "Combat chevron optic tuned for mid-to-long-range engagements.",
    pros: ["3.0x magnification", "-10% vertical recoil"],
    cons: ["-8% ADS speed"],
    unlockLevel: 1,
    zoom: 3.0,
    reticle: "acog",
    recoilVMult: 0.9,
    adsSpreadMult: 0.8,
    adsSpeedMult: 0.92,
  },
  sniper6x: {
    id: "sniper6x",
    name: "Sniper 6.0x Scope",
    shortName: "6x SCOPE",
    slot: "optic",
    desc: "High-power mil-dot telescopic optic. Hold Shift to steady.",
    pros: ["6.0x magnification", "-25% ADS spread"],
    cons: ["-16% ADS speed"],
    unlockLevel: 2,
    zoom: 6.0,
    reticle: "sniper",
    adsSpreadMult: 0.75,
    adsSpeedMult: 0.84,
  },
  suppressor: {
    id: "suppressor",
    name: "Monolithic Suppressor",
    shortName: "SUPPRESSOR",
    slot: "muzzle",
    desc: "Silences muzzle report, hides radar pings, extends effective range.",
    pros: ["Hidden from radar", "+14% range", "Muted flash"],
    cons: ["-6% ADS speed"],
    unlockLevel: 1,
    suppressed: true,
    rangeMult: 1.14,
    adsSpeedMult: 0.94,
  },
  compensator: {
    id: "compensator",
    name: "Ported Compensator",
    shortName: "COMP",
    slot: "muzzle",
    desc: "Vents propellant gases upward to tame muzzle climb.",
    pros: ["-28% vertical recoil"],
    unlockLevel: 1,
    recoilVMult: 0.72,
  },
  brake: {
    id: "brake",
    name: "Tactical Muzzle Brake",
    shortName: "BRAKE",
    slot: "muzzle",
    desc: "Dual-baffle brake stabilizing both vertical and side-to-side kick.",
    pros: ["-16% vert recoil", "-26% horiz recoil"],
    unlockLevel: 2,
    recoilVMult: 0.84,
    recoilHMult: 0.74,
  },
  longbarrel: {
    id: "longbarrel",
    name: "Marksman Heavy Barrel",
    shortName: "LONG BRL",
    slot: "barrel",
    desc: "Extended fluted barrel for superior range and recoil dampening.",
    pros: ["+28% range", "-12% recoil", "-18% ADS spread"],
    cons: ["-4% move speed", "-10% ADS speed"],
    unlockLevel: 1,
    rangeMult: 1.28,
    recoilVMult: 0.88,
    adsSpreadMult: 0.82,
    moveMult: 0.96,
    adsSpeedMult: 0.9,
  },
  shortbarrel: {
    id: "shortbarrel",
    name: "CQB Compact Barrel",
    shortName: "CQB BRL",
    slot: "barrel",
    desc: "Lightweight shortened barrel for aggressive entry and mobility.",
    pros: ["+18% ADS speed", "+5% move speed", "-12% hip spread"],
    cons: ["-10% range"],
    unlockLevel: 1,
    adsSpeedMult: 1.18,
    moveMult: 1.05,
    hipSpreadMult: 0.88,
    rangeMult: 0.9,
  },
  foregrip: {
    id: "foregrip",
    name: "Commando Foregrip",
    shortName: "FOREGRIP",
    slot: "under",
    desc: "Angled tactical grip cutting horizontal bounce significantly.",
    pros: ["-34% horiz recoil", "-10% vert recoil"],
    unlockLevel: 1,
    recoilHMult: 0.66,
    recoilVMult: 0.9,
  },
  laser: {
    id: "laser",
    name: "5mW Tac Laser",
    shortName: "TAC LASER",
    slot: "under",
    desc: "Visible green tactical laser tightening hip-fire and ADS snap.",
    pros: ["-42% hip spread", "+12% ADS speed"],
    unlockLevel: 1,
    hipSpreadMult: 0.58,
    adsSpeedMult: 1.12,
    laser: true,
  },
  bipod: {
    id: "bipod",
    name: "Ranger Bipod",
    shortName: "BIPOD",
    slot: "under",
    desc: "Stabilizing legs dramatically steady fire while crouched.",
    pros: ["-45% crouch recoil", "-15% horiz recoil"],
    unlockLevel: 2,
    crouchRecoilMult: 0.55,
    recoilHMult: 0.85,
  },
  extmag: {
    id: "extmag",
    name: "Extended Mag",
    shortName: "EXT MAG",
    slot: "mag",
    desc: "High-capacity magazine for sustained multi-target fights.",
    pros: ["+50% mag capacity"],
    cons: ["-3% move speed"],
    unlockLevel: 1,
    magMult: 1.5,
    moveMult: 0.97,
  },
  fastmag: {
    id: "fastmag",
    name: "Sleight Fast Mag",
    shortName: "FAST MAG",
    slot: "mag",
    desc: "Coupled polymer mag engineered for lightning-quick reloads.",
    pros: ["-32% reload time", "+15% mag capacity"],
    unlockLevel: 1,
    reloadMult: 0.68,
    magMult: 1.15,
  },
};

export const ATTACH_SLOTS: { slot: AttachSlot; label: string }[] = [
  { slot: "optic", label: "OPTIC" },
  { slot: "muzzle", label: "MUZZLE" },
  { slot: "barrel", label: "BARREL" },
  { slot: "under", label: "UNDERBARREL" },
  { slot: "mag", label: "MAGAZINE" },
];

export const ATTACH_LIST = Object.values(ATTACHMENTS);
export const ATTACH_IDS = Object.keys(ATTACHMENTS);

export const CAMOS: CamoDef[] = [
  { id: "carbon", name: "Gunmetal", primary: "#2c3138", secondary: "#1a1d22", accent: "#4b5563", metallic: 0.68, roughness: 0.38, unlockLevel: 1 },
  { id: "desert", name: "FDE Coyote", primary: "#9c8259", secondary: "#5e4e36", accent: "#c7ab7c", metallic: 0.25, roughness: 0.65, unlockLevel: 1 },
  { id: "woodland", name: "Blackpine", primary: "#3f5238", secondary: "#263022", accent: "#6d654a", metallic: 0.22, roughness: 0.68, unlockLevel: 1 },
  { id: "arctic", name: "Alpine Digi", primary: "#b7c2cc", secondary: "#596775", accent: "#2d3742", metallic: 0.35, roughness: 0.52, unlockLevel: 2 },
  { id: "crimson", name: "Redline", primary: "#5c1f24", secondary: "#1c1e24", accent: "#dc2626", metallic: 0.52, roughness: 0.4, unlockLevel: 3 },
  { id: "gold", name: "Obsidian Gold", primary: "#1b1d22", secondary: "#c9972c", accent: "#f5c84c", metallic: 0.85, roughness: 0.24, unlockLevel: 5 },
];

export const PERKS: PerkDef[] = [
  { id: "doubletime", name: "DOUBLE TIME", desc: "+10% sprint speed & faster tactical slide recovery.", unlockLevel: 1 },
  { id: "tempered", name: "TEMPERED", desc: "Armor plates restore 75 armor (2 plates = full) & +25% faster plating.", unlockLevel: 1 },
  { id: "scavenger", name: "SCAVENGER", desc: "+40% cash & bonus ammo from every elimination and crate.", unlockLevel: 1 },
  { id: "quickfix", name: "QUICK FIX", desc: "Eliminations instantly restore +35 HP; faster medkit & bandage use.", unlockLevel: 2 },
];

export const OPERATORS: OperatorDef[] = [
  { id: "vanguard", name: "KESTREL", role: "Assault Specialist", faction: "TF-141", suitColor: 0x4b5442, vestColor: 0x262a24, accentHex: "#f5b82e", helmetColor: 0x33382e, unlockLevel: 1 },
  { id: "nomad", name: "DUNE", role: "Desert Recon", faction: "TF-141", suitColor: 0x8a7554, vestColor: 0x473c2c, accentHex: "#38bdf8", helmetColor: 0x6b5a40, unlockLevel: 1 },
  { id: "specter", name: "WRAITH", role: "Night Ops", faction: "SHADOW", suitColor: 0x2b313b, vestColor: 0x16191f, accentHex: "#ef4444", helmetColor: 0x1c2028, unlockLevel: 1 },
  { id: "frost", name: "VALKYRIE", role: "Alpine Marksman", faction: "SHADOW", suitColor: 0x76828e, vestColor: 0x2f3740, accentHex: "#22c55e", helmetColor: 0x4a5562, unlockLevel: 3 },
];

export const DEFAULT_LOADOUTS: LoadoutConfig[] = [
  {
    id: "lo_1",
    name: "OVERWATCH",
    primary: {
      defId: "m4a1",
      attachments: { optic: "holo", muzzle: "suppressor", under: "foregrip", mag: "extmag" },
      camo: "desert",
    },
    secondary: {
      defId: "mp5k",
      attachments: { optic: "reflex", barrel: "shortbarrel", under: "laser" },
      camo: "carbon",
    },
    perk: "tempered",
    lethal: "frag",
    tactical: "smoke",
  },
  {
    id: "lo_2",
    name: "GHOST RECON",
    primary: {
      defId: "ax50",
      attachments: { muzzle: "suppressor", barrel: "longbarrel", mag: "fastmag" },
      camo: "woodland",
    },
    secondary: {
      defId: "m4a1",
      attachments: { optic: "reflex", muzzle: "compensator", mag: "fastmag" },
      camo: "carbon",
    },
    perk: "doubletime",
    lethal: "frag",
    tactical: "smoke",
  },
  {
    id: "lo_3",
    name: "BREACHER",
    primary: {
      defId: "ak103",
      attachments: { optic: "acog", muzzle: "compensator", under: "foregrip", mag: "extmag" },
      camo: "carbon",
    },
    secondary: {
      defId: "m870",
      attachments: { under: "laser", barrel: "shortbarrel" },
      camo: "desert",
    },
    perk: "scavenger",
    lethal: "frag",
    tactical: "smoke",
  },
];

export const CALIBER_NAMES: Record<Caliber, string> = {
  "9mm": "9MM LIGHT",
  "556": "5.56 NATO",
  "762": "7.62 HEAVY",
  "12g": "12G SHELL",
  "338": ".338 MAG",
};

export const AMMO_STACK: Record<Caliber, number> = {
  "9mm": 48,
  "556": 45,
  "762": 36,
  "12g": 12,
  "338": 8,
};

export const AMMO_CAP: Record<Caliber, number> = {
  "9mm": 240,
  "556": 240,
  "762": 180,
  "12g": 48,
  "338": 40,
};

export const BUY_CATALOG: BuyStationItem[] = [
  { id: "plates", name: "Armor Plate Bundle", desc: "+3 ceramic armor plates", cost: 600, category: "gear" },
  { id: "ammo", name: "Munitions Box", desc: "Refills all weapon ammo + 1 Frag & 1 Smoke", cost: 900, category: "gear" },
  { id: "gasmask", name: "Gas Mask", desc: "100% filtration protection in toxic gas", cost: 1200, category: "gear" },
  { id: "selfrevive", name: "Self-Revive Kit", desc: "Revive yourself when knocked down", cost: 2000, category: "gear" },
  { id: "uav", name: "UAV Recon Sweep", desc: "Reveals nearby hostiles on map for 20s [7]", cost: 2400, category: "killstreak" },
  { id: "airstrike", name: "Precision Airstrike", desc: "Twin-jet strike on your aimed/pinged target [8]", cost: 3200, category: "killstreak" },
  { id: "loadout", name: "Custom Loadout Drop", desc: "Call in your saved Gunsmith loadout crate", cost: 3800, category: "killstreak" },
  { id: "buyback", name: "Redeploy Squadmate", desc: "Bring back a fallen squadmate via parachute", cost: 2800, category: "squad" },
];

const RARITY_DMG = [1.0, 1.06, 1.12, 1.19, 1.27];

export interface ComputedWeaponStats {
  damage: number;
  headMult: number;
  rpm: number;
  magSize: number;
  reloadTime: number;
  spreadHip: number;
  spreadAds: number;
  recoilV: number;
  recoilH: number;
  crouchRecoilMult: number;
  rangeStart: number;
  rangeEnd: number;
  adsZoom: number;
  adsTime: number;
  moveMult: number;
  suppressed: boolean;
  laser: boolean;
  reticle: "none" | "dot" | "holo" | "acog" | "sniper";
  // Normalized 0..100 UI bars
  bars: {
    damage: number;
    fireRate: number;
    range: number;
    accuracy: number;
    control: number;
    mobility: number;
  };
}

export function computeWeaponStats(
  defId: string,
  attachments: Attachments = {},
  rarity: Rarity = "common"
): ComputedWeaponStats {
  const def = WEAPONS[defId] ?? WEAPONS.m4a1;
  const rIdx = Math.max(0, RARITY_ORDER.indexOf(rarity));
  const dmg = def.damage * RARITY_DMG[rIdx];
  let recoilV = def.recoilV;
  let recoilH = def.recoilH;
  let crouchRecoilMult = 0.82;
  let spreadHip = def.spreadHip;
  let spreadAds = def.spreadAds;
  let rangeMult = 1;
  let adsSpeedMult = 1;
  let moveMult = def.moveMult;
  let magMult = 1;
  let reloadMult = 1;
  let suppressed = false;
  let laser = false;
  let adsZoom = def.adsZoom;
  let reticle: ComputedWeaponStats["reticle"] = def.defaultOpticReticle ?? "none";

  const ids = [attachments.optic, attachments.muzzle, attachments.barrel, attachments.under, attachments.mag];
  for (const id of ids) {
    if (!id) continue;
    const a = ATTACHMENTS[id];
    if (!a) continue;
    if (a.recoilVMult) recoilV *= a.recoilVMult;
    if (a.recoilHMult) recoilH *= a.recoilHMult;
    if (a.crouchRecoilMult) crouchRecoilMult *= a.crouchRecoilMult;
    if (a.hipSpreadMult) spreadHip *= a.hipSpreadMult;
    if (a.adsSpreadMult) spreadAds *= a.adsSpreadMult;
    if (a.rangeMult) rangeMult *= a.rangeMult;
    if (a.adsSpeedMult) adsSpeedMult *= a.adsSpeedMult;
    if (a.moveMult) moveMult *= a.moveMult;
    if (a.magMult) magMult *= a.magMult;
    if (a.reloadMult) reloadMult *= a.reloadMult;
    if (a.suppressed) suppressed = true;
    if (a.laser) laser = true;
    if (a.zoom) adsZoom = a.zoom;
    if (a.reticle) reticle = a.reticle;
  }

  const magSize = Math.max(1, Math.round(def.magSize * magMult));
  const reloadTime = Math.max(0.75, def.reloadTime * reloadMult);
  const rangeStart = def.range[0] * rangeMult;
  const rangeEnd = def.range[1] * rangeMult;
  const adsTime = Math.max(0.1, def.adsTime / adsSpeedMult);
  const shotDmg = dmg * def.pellets;

  return {
    damage: dmg,
    headMult: def.headMult,
    rpm: def.rpm,
    magSize,
    reloadTime,
    spreadHip,
    spreadAds,
    recoilV,
    recoilH,
    crouchRecoilMult,
    rangeStart,
    rangeEnd,
    adsZoom,
    adsTime,
    moveMult,
    suppressed,
    laser,
    reticle,
    bars: {
      damage: clamp(Math.round((shotDmg / 135) * 100), 14, 100),
      fireRate: clamp(Math.round((def.rpm / 1060) * 100), 10, 100),
      range: clamp(Math.round((rangeEnd / 420) * 100), 12, 100),
      accuracy: clamp(Math.round((1 - (spreadAds * 1.1 + spreadHip * 0.08) / 1.4) * 100), 18, 99),
      control: clamp(Math.round((1 - (recoilV * 0.7 + recoilH * 0.8) / 3.8) * 100), 15, 98),
      mobility: clamp(Math.round(((moveMult - 0.78) / 0.36) * 100), 20, 100),
    },
  };
}

export function createWeaponInstance(
  defId: string,
  rarity: Rarity = "common",
  attachments: Attachments = {},
  camo?: string
): WeaponInstance {
  const def = WEAPONS[defId] ?? WEAPONS.m4a1;
  const stats = computeWeaponStats(def.id, attachments, rarity);
  return {
    uid: shortUid("wp"),
    defId: def.id,
    rarity,
    attachments: { ...attachments },
    camo,
    magAmmo: stats.magSize,
    fireMode: def.fireModes[0],
  };
}

export function xpForLevel(level: number): number {
  return 750 + (Math.max(1, level) - 1) * 320;
}

const RANKS = [
  "PRIVATE",
  "CORPORAL",
  "SERGEANT",
  "STAFF SGT",
  "GUNNERY SGT",
  "MASTER SGT",
  "LIEUTENANT",
  "CAPTAIN",
  "MAJOR",
  "COLONEL",
  "BRIGADIER",
  "COMMANDER",
  "GENERAL",
];

export function rankTitle(level: number): string {
  const idx = Math.min(RANKS.length - 1, Math.floor((Math.max(1, level) - 1) / 2));
  const tier = ((Math.max(1, level) - 1) % 2) + 1;
  return idx >= RANKS.length - 1 ? `${RANKS[idx]} ★` : `${RANKS[idx]} ${tier === 1 ? "I" : "II"}`;
}

export function getCamo(id?: string): CamoDef {
  return CAMOS.find((c) => c.id === id) ?? CAMOS[0];
}

export function getOperator(id?: string): OperatorDef {
  return OPERATORS.find((o) => o.id === id) ?? OPERATORS[0];
}
