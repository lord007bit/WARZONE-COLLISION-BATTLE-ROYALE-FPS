// ============================================================
// Weapon arsenal, attachments, rarity scaling
// ============================================================
import {
  WeaponDef, AttachmentDef, Rarity, RARITY_ORDER, CamoDef, CamoId, AttachSlot, WeaponClass,
} from "./types";

export const WEAPONS: Record<string, WeaponDef> = {
  p9: {
    id: "p9",
    name: "P9 SIDEARM",
    cls: "pistol",
    caliber: "9mm",
    damage: 26,
    headMult: 1.8,
    rpm: 380,
    magSize: 15,
    reloadTime: 1.35,
    auto: false,
    pellets: 1,
    spreadHip: 1.6,
    spreadAds: 0.35,
    recoilV: 1.5,
    recoilH: 0.6,
    range: [18, 55],
    minDmgMult: 0.45,
    zoom: 1.15,
    moveMult: 1.0,
    bulletSpeed: 340,
    rarityDmgBonus: [1, 1.05, 1.1, 1.16, 1.24],
  },
  vector: {
    id: "vector",
    name: "VK-9 VECTOR",
    cls: "smg",
    caliber: "9mm",
    damage: 21,
    headMult: 1.6,
    rpm: 950,
    magSize: 32,
    reloadTime: 2.0,
    auto: true,
    pellets: 1,
    spreadHip: 2.4,
    spreadAds: 0.8,
    recoilV: 0.9,
    recoilH: 0.9,
    range: [22, 70],
    minDmgMult: 0.4,
    zoom: 1.2,
    moveMult: 1.04,
    bulletSpeed: 380,
    rarityDmgBonus: [1, 1.06, 1.12, 1.2, 1.3],
  },
  m4: {
    id: "m4",
    name: "M4A1 RANGER",
    cls: "ar",
    caliber: "556",
    damage: 27,
    headMult: 1.7,
    rpm: 720,
    magSize: 30,
    reloadTime: 2.3,
    auto: true,
    pellets: 1,
    spreadHip: 2.2,
    spreadAds: 0.5,
    recoilV: 1.15,
    recoilH: 0.55,
    range: [45, 140],
    minDmgMult: 0.55,
    zoom: 1.35,
    moveMult: 0.96,
    bulletSpeed: 640,
    rarityDmgBonus: [1, 1.06, 1.12, 1.2, 1.3],
  },
  ak: {
    id: "ak",
    name: "AK-74M JACKAL",
    cls: "ar",
    caliber: "762",
    damage: 33,
    headMult: 1.7,
    rpm: 610,
    magSize: 30,
    reloadTime: 2.45,
    auto: true,
    pellets: 1,
    spreadHip: 2.5,
    spreadAds: 0.55,
    recoilV: 1.7,
    recoilH: 0.85,
    range: [42, 130],
    minDmgMult: 0.5,
    zoom: 1.35,
    moveMult: 0.95,
    bulletSpeed: 590,
    rarityDmgBonus: [1, 1.06, 1.12, 1.2, 1.3],
  },
  m870: {
    id: "m870",
    name: "M870 BREACHER",
    cls: "shotgun",
    caliber: "12g",
    damage: 11,
    headMult: 1.4,
    rpm: 75,
    magSize: 6,
    reloadTime: 3.1,
    auto: false,
    pellets: 9,
    spreadHip: 5.5,
    spreadAds: 3.4,
    recoilV: 4.2,
    recoilH: 1.2,
    range: [12, 34],
    minDmgMult: 0.15,
    zoom: 1.1,
    moveMult: 0.97,
    bulletSpeed: 330,
    rarityDmgBonus: [1, 1.07, 1.14, 1.22, 1.32],
  },
  svd: {
    id: "svd",
    name: "SVD LONGSHOT",
    cls: "dmr",
    caliber: "762",
    damage: 62,
    headMult: 2.0,
    rpm: 175,
    magSize: 10,
    reloadTime: 2.6,
    auto: false,
    pellets: 1,
    spreadHip: 3.2,
    spreadAds: 0.12,
    recoilV: 3.0,
    recoilH: 0.9,
    range: [90, 260],
    minDmgMult: 0.65,
    zoom: 2.6,
    moveMult: 0.92,
    bulletSpeed: 780,
    rarityDmgBonus: [1, 1.06, 1.12, 1.2, 1.3],
  },
  m249: {
    id: "m249",
    name: "M249 SAW",
    cls: "lmg",
    caliber: "556",
    damage: 26,
    headMult: 1.6,
    rpm: 800,
    magSize: 75,
    reloadTime: 4.6,
    auto: true,
    pellets: 1,
    spreadHip: 3.2,
    spreadAds: 0.9,
    recoilV: 1.25,
    recoilH: 1.0,
    range: [50, 160],
    minDmgMult: 0.5,
    zoom: 1.25,
    moveMult: 0.86,
    bulletSpeed: 620,
    rarityDmgBonus: [1, 1.06, 1.12, 1.2, 1.3],
  },
  awm: {
    id: "awm",
    name: "AWM GHOST",
    cls: "sniper",
    caliber: "338",
    damage: 112,
    headMult: 2.4,
    rpm: 42,
    magSize: 5,
    reloadTime: 3.6,
    auto: false,
    pellets: 1,
    spreadHip: 6.0,
    spreadAds: 0.03,
    recoilV: 6.0,
    recoilH: 1.4,
    range: [150, 500],
    minDmgMult: 0.8,
    zoom: 4.2,
    moveMult: 0.88,
    bulletSpeed: 900,
    rarityDmgBonus: [1, 1.05, 1.1, 1.18, 1.28],
  },
  acrx: {
    id: "acrx",
    name: "ACR-X PROTOTYPE",
    cls: "ar",
    caliber: "556",
    damage: 30,
    headMult: 1.8,
    rpm: 780,
    magSize: 40,
    reloadTime: 2.1,
    auto: true,
    pellets: 1,
    spreadHip: 1.9,
    spreadAds: 0.35,
    recoilV: 0.95,
    recoilH: 0.4,
    range: [60, 180],
    minDmgMult: 0.6,
    zoom: 1.5,
    moveMult: 0.97,
    bulletSpeed: 700,
    rarityDmgBonus: [1, 1.05, 1.1, 1.16, 1.26],
  },
};

export const LOOT_WEAPON_POOL: { id: string; w: number }[] = [
  { id: "vector", w: 16 },
  { id: "m4", w: 16 },
  { id: "ak", w: 15 },
  { id: "m870", w: 13 },
  { id: "m249", w: 9 },
  { id: "svd", w: 10 },
  { id: "awm", w: 6 },
  { id: "p9", w: 9 },
];

export const ATTACHMENTS: Record<string, AttachmentDef> = {
  reflex: { id: "reflex", name: "REFLEX SIGHT", slot: "optic", desc: "+Clear sight picture, slight zoom" },
  holo2x: { id: "holo2x", name: "2X HOLO", slot: "optic", desc: "2x magnification optic" },
  scope4x: { id: "scope4x", name: "4X ACOG", slot: "optic", desc: "4x magnified scope" },
  suppressor: { id: "suppressor", name: "SUPPRESSOR", slot: "muzzle", desc: "Silent shots, hidden from compass" },
  compensator: { id: "compensator", name: "COMPENSATOR", slot: "muzzle", desc: "-30% vertical recoil" },
  extmag: { id: "extmag", name: "EXTENDED MAG", slot: "mag", desc: "+50% magazine capacity" },
  grip: { id: "grip", name: "TAC FOREGRIP", slot: "under", desc: "-35% horizontal recoil" },
  laser: { id: "laser", name: "HIP LASER", slot: "under", desc: "-40% hip-fire spread" },
};

export const ATTACH_POOL = Object.keys(ATTACHMENTS);

export function rarityDmgMult(rarity: Rarity, def: WeaponDef): number {
  return def.rarityDmgBonus[RARITY_ORDER.indexOf(rarity)];
}

export function magSizeWith(def: WeaponDef, mag?: string): number {
  return mag === "extmag" ? Math.round(def.magSize * 1.5) : def.magSize;
}

export function opticZoom(optic?: string): number {
  if (optic === "holo2x") return 2;
  if (optic === "scope4x") return 4;
  if (optic === "reflex") return 1.25;
  return 1;
}

export const CALIBER_NAMES: Record<string, string> = {
  "9mm": "9MM",
  "556": "5.56",
  "762": "7.62",
  "12g": "12G",
  "338": ".338",
};

export const AMMO_STACK: Record<string, number> = {
  "9mm": 60,
  "556": 60,
  "762": 40,
  "12g": 16,
  "338": 10,
};

/* ============================================================
   CLASSES, ATTACHMENT COMPATIBILITY, CAMOS
   ============================================================ */

export const CLASS_ORDER: WeaponClass[] = ["ar", "smg", "shotgun", "dmr", "sniper", "lmg", "pistol"];

export const CLASS_LABELS: Record<WeaponClass, string> = {
  ar: "ASSAULT RIFLE",
  smg: "SUBMACHINE GUN",
  shotgun: "SHOTGUN",
  dmr: "MARKSMAN RIFLE",
  sniper: "SNIPER RIFLE",
  lmg: "LIGHT MACHINE GUN",
  pistol: "SIDEARM",
};

/** Every weapon id, in arsenal order. Used by the loadout validator. */
export const WEAPON_IDS: string[] = Object.keys(WEAPONS);

/**
 * Which weapon classes an attachment can actually be mounted on.
 *
 * The rules are explicit rather than derived from arithmetic so the armory, the
 * API validator and the engine share one table and can never disagree: a 4x
 * optic on a sidearm or a compensator on a muzzle-braked sniper is not a
 * "balance" question, it is a mounting question.
 */
export const ATTACHMENT_CLASSES: Record<string, WeaponClass[]> = {
  reflex: ["pistol", "smg", "ar", "dmr", "sniper", "shotgun", "lmg"],
  holo2x: ["smg", "ar", "dmr", "sniper", "lmg"],
  scope4x: ["ar", "dmr", "sniper", "lmg"],
  suppressor: ["pistol", "smg", "ar", "dmr", "sniper", "lmg"],
  compensator: ["pistol", "smg", "ar", "lmg"],
  extmag: ["pistol", "smg", "ar", "dmr", "lmg"],
  grip: ["smg", "ar", "dmr", "sniper", "lmg"],
  laser: ["pistol", "smg", "ar", "dmr", "sniper", "shotgun", "lmg"],
};

export const ATTACH_SLOTS: { slot: AttachSlot; label: string }[] = [
  { slot: "optic", label: "OPTIC" },
  { slot: "muzzle", label: "MUZZLE" },
  { slot: "mag", label: "MAGAZINE" },
  { slot: "under", label: "UNDERBARREL" },
];

/** Attachment id → its mounting slot, or `null` if the id is unknown. */
export function attachmentSlot(id: string): AttachSlot | null {
  return ATTACHMENTS[id]?.slot ?? null;
}

/** True when `attachmentId` can be mounted on a weapon of class `cls`. */
export function attachmentFits(cls: WeaponClass, attachmentId: string): boolean {
  return ATTACHMENT_CLASSES[attachmentId]?.includes(cls) ?? false;
}

/** Attachments that fit a given weapon class, in slot order. */
export function compatibleAttachments(cls: WeaponClass): AttachmentDef[] {
  return ATTACH_SLOTS.flatMap(({ slot }) =>
    Object.values(ATTACHMENTS).filter((a) => a.slot === slot && attachmentFits(cls, a.id)),
  );
}

/* ------------------------------- camos -------------------------------- */

/**
 * Weapon finishes. The colours feed both the first-person view model and the
 * armory preview, so a camo looks identical wherever it is seen.
 * `unlockLevel` ties progression to cosmetics without gating gameplay.
 */
export const CAMOS: CamoDef[] = [
  { id: "carbon", name: "GUNMETAL", primary: "#2c3138", secondary: "#1a1d22", accent: "#4b5563", metallic: 0.72, roughness: 0.36, unlockLevel: 1 },
  { id: "desert", name: "FDE COYOTE", primary: "#9c8259", secondary: "#5e4e36", accent: "#c7ab7c", metallic: 0.28, roughness: 0.62, unlockLevel: 1 },
  { id: "woodland", name: "BLACKPINE", primary: "#3f5238", secondary: "#263022", accent: "#6d654a", metallic: 0.24, roughness: 0.68, unlockLevel: 1 },
  { id: "arctic", name: "ALPINE DIGI", primary: "#b7c2cc", secondary: "#596775", accent: "#2d3742", metallic: 0.38, roughness: 0.5, unlockLevel: 2 },
  { id: "crimson", name: "REDLINE", primary: "#5c1f24", secondary: "#1c1e24", accent: "#dc2626", metallic: 0.55, roughness: 0.4, unlockLevel: 4 },
  { id: "gold", name: "OBSIDIAN GOLD", primary: "#1b1d22", secondary: "#c9972c", accent: "#f5c84c", metallic: 0.88, roughness: 0.22, unlockLevel: 6 },
];

export const CAMO_IDS: CamoId[] = CAMOS.map((c) => c.id);

export const DEFAULT_CAMO: CamoId = "carbon";

export function camoDef(id: CamoId | string | undefined): CamoDef {
  return CAMOS.find((c) => c.id === id) ?? CAMOS[0];
}

/** Camos unlocked at (or before) a level. */
export function camosUnlockedAt(level: number): CamoDef[] {
  return CAMOS.filter((c) => c.unlockLevel <= level);
}
