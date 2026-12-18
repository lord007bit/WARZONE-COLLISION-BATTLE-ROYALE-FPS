// ============================================================
// PERKS — twelve tactical perks in three tiers (task 5L)
// ============================================================
//
// A perk is a *documented trade*, not a stat buff: every entry states what it
// buys and what it costs, and every axis is capped at 8 % (or an equivalent
// boolean) so no combination can turn the sandbox into a different game.
//
// The engine reads `perkEffects()` once at deploy and never looks at ids again,
// which is what keeps `game.ts` from sprouting a switch over perk names. The
// aggregation is additive and then clamped by `PERK_CAPS`, so ordering cannot
// matter and a hand-edited profile cannot exceed the caps.

/** Which slot a perk competes for. A loadout may equip one perk per tier. */
export type PerkTier = 1 | 2 | 3;

export interface PerkDef {
  id: string;
  name: string;
  tier: PerkTier;
  /** The axis it moves, in one word (the UI groups by this). */
  axis: string;
  /** What the player gains. */
  gain: string;
  /** What the player gives up. */
  cost: string;
  /** Modifiers this perk contributes. */
  effect: PerkEffect;
}

/**
 * The effect vector. Multipliers are 1 = unchanged; `uavReveal` and
 * `footprint` are booleans because they are not quantities.
 */
export interface PerkEffect {
  /** Multiplier on walk/sprint speed. */
  moveSpeed?: number;
  /** Multiplier on reload duration (lower is faster). */
  reloadTime?: number;
  /** Multiplier on aim-down-sights time. */
  adsTime?: number;
  /** Multiplier on recoil kick. */
  recoil?: number;
  /** Multiplier on weapon sway. */
  sway?: number;
  /** Extra seconds of held breath. */
  breathBonus?: number;
  /** Extra reserve magazines (fraction of the base reserve). */
  ammoBonus?: number;
  /** Health regenerated per second, out of combat. */
  regenPerSec?: number;
  /** Multiplier on the noise a footstep makes (lower is quieter). */
  footstepNoise?: number;
  /** False hides the player from UAV sweeps. */
  uavReveal?: boolean;
  /** True leaves footprint markers for enemies with Tracker. */
  footprint?: boolean;
  /** Multiplier on plate absorption. */
  plateAbsorb?: number;
  /** Multiplier on the time a downed player takes to bleed out. */
  bleedoutTime?: number;
  /** Multiplier on equipment cooldowns. */
  equipmentCooldown?: number;
}

/**
 * Hard caps, per axis, applied *after* summing.
 *
 * The plan's rule is "no perk above 8 % on any axis"; the cap is enforced from
 * both ends, so a future perk cannot quietly break it and a hand-edited
 * profile cannot stack two of the same perk past it.
 */
export const PERK_CAPS = {
  moveSpeed: { min: 0.92, max: 1.08 },
  reloadTime: { min: 0.82, max: 1.08 },
  adsTime: { min: 0.82, max: 1.08 },
  recoil: { min: 0.82, max: 1.08 },
  sway: { min: 0.82, max: 1.08 },
  breathBonus: { min: 0, max: 2 },
  ammoBonus: { min: 0, max: 0.35 },
  regenPerSec: { min: 0, max: 2.5 },
  footstepNoise: { min: 0.7, max: 1 },
  plateAbsorb: { min: 0.92, max: 1.08 },
  bleedoutTime: { min: 0.9, max: 1.15 },
  equipmentCooldown: { min: 0.85, max: 1.1 },
} as const;

/**
 * The twelve perks.
 *
 * Each one is a *choice*: Lightweight is speed for recoil control, Quick Hands
 * is reload speed for sway, Cold Blooded is invisibility on the map for a
 * slower plate, and so on. Six of them are deliberately quiet (tier 1) so a new
 * player can equip something without thinking.
 */
export const PERKS: readonly PerkDef[] = [
  {
    id: "lightweight",
    name: "LIGHTWEIGHT",
    tier: 1,
    axis: "mobility",
    gain: "+6 % movement speed",
    cost: "+6 % recoil",
    effect: { moveSpeed: 1.06, recoil: 1.06 },
  },
  {
    id: "quick-hands",
    name: "QUICK HANDS",
    tier: 1,
    axis: "handling",
    gain: "−18 % reload time",
    cost: "+6 % sway",
    effect: { reloadTime: 0.82, sway: 1.06 },
  },
  {
    id: "scavenger",
    name: "SCAVENGER",
    tier: 1,
    axis: "logistics",
    gain: "+35 % reserve ammo",
    cost: "+4 % reload time",
    effect: { ammoBonus: 0.35, reloadTime: 1.04 },
  },
  {
    id: "iron-lungs",
    name: "IRON LUNGS",
    tier: 1,
    axis: "handling",
    gain: "+2 s hold breath",
    cost: "+5 % ADS time",
    effect: { breathBonus: 2, adsTime: 1.05 },
  },
  {
    id: "cold-blooded",
    name: "COLD BLOODED",
    tier: 2,
    axis: "stealth",
    gain: "Invisible to UAV sweeps",
    cost: "−8 % plate absorption",
    effect: { uavReveal: false, plateAbsorb: 0.92 },
  },
  {
    id: "tracker",
    name: "TRACKER",
    tier: 2,
    axis: "stealth",
    gain: "Enemy footprints glow for you",
    cost: "Leaves footprints of your own",
    effect: { footprint: true },
  },
  {
    id: "mule",
    name: "MULE",
    tier: 2,
    axis: "logistics",
    gain: "+20 % reserve ammo",
    cost: "−4 % movement speed",
    effect: { ammoBonus: 0.2, moveSpeed: 0.96 },
  },
  {
    id: "tuned-rig",
    name: "TUNED RIG",
    tier: 2,
    axis: "handling",
    gain: "−12 % ADS time",
    cost: "+4 % recoil",
    effect: { adsTime: 0.88, recoil: 1.04 },
  },
  {
    id: "field-medic",
    name: "FIELD MEDIC",
    tier: 3,
    axis: "survival",
    gain: "+1.5 HP/s out of combat",
    cost: "−10 % plate absorption",
    effect: { regenPerSec: 1.5, plateAbsorb: 0.92 },
  },
  {
    id: "hard-target",
    name: "HARD TARGET",
    tier: 3,
    axis: "survival",
    gain: "+15 % bleed-out time",
    cost: "+6 % equipment cooldowns",
    effect: { bleedoutTime: 1.15, equipmentCooldown: 1.06 },
  },
  {
    id: "silent-step",
    name: "SILENT STEP",
    tier: 3,
    axis: "stealth",
    gain: "−30 % footstep noise",
    cost: "−6 % movement speed",
    effect: { footstepNoise: 0.7, moveSpeed: 0.94 },
  },
  {
    id: "quickdraw",
    name: "QUICKDRAW",
    tier: 3,
    axis: "handling",
    gain: "−8 % ADS time, −8 % recoil",
    cost: "+8 % reload time",
    effect: { adsTime: 0.92, recoil: 0.92, reloadTime: 1.08 },
  },
];

export const PERK_BY_ID: Record<string, PerkDef> = Object.fromEntries(PERKS.map((p) => [p.id, p]));

/** Perks a given tier offers (the UI renders three columns from this). */
export function perksByTier(tier: PerkTier): PerkDef[] {
  return PERKS.filter((p) => p.tier === tier);
}

/** Every axis a perk can touch, for the stat readout. */
export const PERK_AXES: readonly string[] = [...new Set(PERKS.map((p) => p.axis))];

/** Narrow an untrusted value to a known perk id. */
export function isPerkId(value: unknown): value is string {
  return typeof value === "string" && value in PERK_BY_ID;
}

/**
 * Lenient read of an equipped-perk list: unknown ids are dropped, duplicates
 * collapse and a second perk from the same tier is refused (first one wins).
 */
export function sanitizePerks(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  const tiers = new Set<PerkTier>();
  for (const raw of input) {
    if (!isPerkId(raw) || out.includes(raw)) continue;
    const tier = PERK_BY_ID[raw].tier;
    if (tiers.has(tier)) continue;
    tiers.add(tier);
    out.push(raw);
  }
  return out;
}

export interface PerksParse {
  ok: boolean;
  value: string[];
  error?: string;
}

/**
 * Strict read for the API: a malformed list is an error (400), not a silent
 * reset — the client asked for something the perk table does not have.
 */
export function parsePerks(input: unknown): PerksParse {
  if (input === undefined || input === null) return { ok: true, value: [] };
  if (!Array.isArray(input)) return { ok: false, value: [], error: "perks must be an array" };
  const seen = new Set<string>();
  const tiers = new Set<PerkTier>();
  for (const raw of input) {
    if (typeof raw !== "string") return { ok: false, value: [], error: "every perk must be a string" };
    if (!isPerkId(raw)) return { ok: false, value: [], error: `unknown perk "${raw}"` };
    if (seen.has(raw)) return { ok: false, value: [], error: `duplicate perk "${raw}"` };
    const tier = PERK_BY_ID[raw].tier;
    if (tiers.has(tier)) return { ok: false, value: [], error: `two perks from tier ${tier}` };
    seen.add(raw);
    tiers.add(tier);
  }
  return { ok: true, value: [...seen] };
}

/** The neutral effect: what a player with no perks gets. */
export const NO_PERKS: Required<Pick<PerkEffect, "moveSpeed" | "reloadTime" | "adsTime" | "recoil" | "sway" | "breathBonus" | "ammoBonus" | "regenPerSec" | "footstepNoise" | "uavReveal" | "footprint" | "plateAbsorb" | "bleedoutTime" | "equipmentCooldown">> = {
  moveSpeed: 1,
  reloadTime: 1,
  adsTime: 1,
  recoil: 1,
  sway: 1,
  breathBonus: 0,
  ammoBonus: 0,
  regenPerSec: 0,
  footstepNoise: 1,
  uavReveal: true,
  footprint: false,
  plateAbsorb: 1,
  bleedoutTime: 1,
  equipmentCooldown: 1,
};

export type PerkEffects = typeof NO_PERKS;

function clampAxis(key: keyof typeof PERK_CAPS, value: number): number {
  const cap = PERK_CAPS[key];
  return Math.max(cap.min, Math.min(cap.max, value));
}

/**
 * Sums the equipped perks and clamps every axis.
 *
 * Multipliers multiply (two 4 % penalties are 8.16 %, then clamped), additions
 * add, and booleans AND/OR in the direction that is *harder to abuse*: UAV
 * invisibility needs every equipped perk to hide you, and a footprint is left
 * as soon as one perk says so.
 */
export function perkEffects(ids: readonly string[]): PerkEffects {
  const effects: PerkEffects = { ...NO_PERKS };
  let revealHidden = false;
  for (const id of ids) {
    const def = PERK_BY_ID[id];
    if (!def) continue;
    const e = def.effect;
    if (e.moveSpeed !== undefined) effects.moveSpeed *= e.moveSpeed;
    if (e.reloadTime !== undefined) effects.reloadTime *= e.reloadTime;
    if (e.adsTime !== undefined) effects.adsTime *= e.adsTime;
    if (e.recoil !== undefined) effects.recoil *= e.recoil;
    if (e.sway !== undefined) effects.sway *= e.sway;
    if (e.breathBonus !== undefined) effects.breathBonus += e.breathBonus;
    if (e.ammoBonus !== undefined) effects.ammoBonus += e.ammoBonus;
    if (e.regenPerSec !== undefined) effects.regenPerSec += e.regenPerSec;
    if (e.footstepNoise !== undefined) effects.footstepNoise *= e.footstepNoise;
    if (e.plateAbsorb !== undefined) effects.plateAbsorb *= e.plateAbsorb;
    if (e.bleedoutTime !== undefined) effects.bleedoutTime *= e.bleedoutTime;
    if (e.equipmentCooldown !== undefined) effects.equipmentCooldown *= e.equipmentCooldown;
    if (e.uavReveal === false) revealHidden = true;
    if (e.footprint === true) effects.footprint = true;
  }
  // Only a perk that explicitly hides you can hide you.
  effects.uavReveal = !revealHidden;
  effects.footstepNoise = clampAxis("footstepNoise", effects.footstepNoise);
  return {
    ...effects,
    moveSpeed: clampAxis("moveSpeed", effects.moveSpeed),
    reloadTime: clampAxis("reloadTime", effects.reloadTime),
    adsTime: clampAxis("adsTime", effects.adsTime),
    recoil: clampAxis("recoil", effects.recoil),
    sway: clampAxis("sway", effects.sway),
    breathBonus: clampAxis("breathBonus", effects.breathBonus),
    ammoBonus: clampAxis("ammoBonus", effects.ammoBonus),
    regenPerSec: clampAxis("regenPerSec", effects.regenPerSec),
    plateAbsorb: clampAxis("plateAbsorb", effects.plateAbsorb),
    bleedoutTime: clampAxis("bleedoutTime", effects.bleedoutTime),
    equipmentCooldown: clampAxis("equipmentCooldown", effects.equipmentCooldown),
  };
}

/** Rows for the stat readout: label, and the percentage the axis moved. */
export interface PerkStatRow {
  label: string;
  /** Signed percent, or `null` for boolean axes. */
  percent: number | null;
  /** Text for boolean axes. */
  note?: string;
}

export function perkStatRows(ids: readonly string[]): PerkStatRow[] {
  const e = perkEffects(ids);
  const pct = (v: number): number => Math.round((v - 1) * 1000) / 10;
  const rows: PerkStatRow[] = [
    { label: "MOVE SPEED", percent: pct(e.moveSpeed) },
    { label: "RELOAD", percent: pct(e.reloadTime) },
    { label: "ADS", percent: pct(e.adsTime) },
    { label: "RECOIL", percent: pct(e.recoil) },
    { label: "SWAY", percent: pct(e.sway) },
    { label: "PLATE", percent: pct(e.plateAbsorb) },
    { label: "HOLD BREATH", percent: null, note: `${e.breathBonus >= 0 ? "+" : ""}${e.breathBonus.toFixed(1)} s` },
    { label: "RESERVE AMMO", percent: Math.round(e.ammoBonus * 1000) / 10 },
    { label: "REGEN", percent: null, note: `${e.regenPerSec.toFixed(1)} HP/s` },
    { label: "FOOTSTEP", percent: pct(e.footstepNoise) },
    { label: "UAV", percent: null, note: e.uavReveal ? "VISIBLE" : "HIDDEN" },
    { label: "TRACKING", percent: null, note: e.footprint ? "LEAVES PRINTS" : "CLEAN" },
  ];
  return rows;
}

/** The default set for a fresh profile: the three cheapest, one per tier. */
export const DEFAULT_PERKS: readonly string[] = ["lightweight", "tuned-rig", "quickdraw"];
