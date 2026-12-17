// ============================================================
// LOADOUTS — the player's chosen kit, shared by lobby, engine and API
// ============================================================
//
// A loadout is small, purely declarative data: a primary and a secondary
// weapon, the mods mounted on each, and a cosmetic finish. It is stored as
// `jsonb` on the profile, cached in `localStorage`, and handed to
// `Player.reset()` when a match starts.
//
// Three entry points, mirroring `settings.ts` on purpose:
//   `sanitizeLoadouts`  lenient — cache/DB rows; unknown ids are replaced with
//                       defaults so the game always boots with a usable kit.
//   `parseLoadouts`     strict  — the API; anything unknown or incompatible is
//                       reported as a field issue and rejected with a 400.
//   `weaponStats`       the single stat model used by the armory, the delta
//                       read-outs and the engine's expectations.
//
// Attachment effects are applied in exactly one place (here). The engine reads
// `magSizeWith` / `opticZoom` / recoil multipliers from the same tables, so a
// stat shown in the armory is the stat the simulation uses.

import type {
  AttachSlot,
  Attachments,
  Caliber,
  CamoId,
  Rarity,
  WeaponClass,
  WeaponDef,
  WeaponInstance,
} from "../game/types";
import {
  ATTACHMENTS,
  ATTACH_SLOTS,
  CAMOS,
  CAMO_IDS,
  WEAPONS,
  WEAPON_IDS,
  attachmentFits,
  camoDef,
  magSizeWith,
  opticZoom,
  rarityDmgMult,
} from "../game/weaponsData";
import { PayloadReader, ID_PATTERN, type FieldIssue } from "./validation";

/** Number of customisable slots (the brief asks for 3–5). */
export const LOADOUT_SLOT_COUNT = 4;

export const LOADOUT_NAME_MAX = 14;
export const LOADOUT_ID_MAX = 24;
export const MAX_ATTACHMENTS_PER_WEAPON = ATTACH_SLOTS.length;

/** Loadout weapons always spawn at common rarity: loot stays worth chasing. */
export const LOADOUT_RARITY: Rarity = "common";

/** Magazine count granted on deploy, per weapon role, for reserve ammo. */
const RESERVE_MAGS = { primary: 3, secondary: 2, sidearm: 1 } as const;

/* ------------------------------- model -------------------------------- */

export interface LoadoutWeapon {
  defId: string;
  attachments: Attachments;
  camo: CamoId;
}

export interface Loadout {
  id: string;
  name: string;
  primary: LoadoutWeapon;
  secondary: LoadoutWeapon;
}

export interface Loadouts {
  loadouts: Loadout[];
  /** Index of the loadout the player deploys with. */
  activeIndex: number;
}

/** A weapon definition plus its slot, for pickers. */
export interface WeaponChoice {
  def: WeaponDef;
  cls: WeaponClass;
}

/* ------------------------------ defaults ------------------------------- */

function weapon(defId: string, attachments: Attachments, camo: CamoId): LoadoutWeapon {
  return { defId, attachments, camo };
}

/** The four kits a fresh profile starts with. */
export const DEFAULT_LOADOUTS: Loadouts = {
  activeIndex: 0,
  loadouts: [
    {
      id: "lo-overwatch",
      name: "OVERWATCH",
      primary: weapon("m4", { optic: "reflex", muzzle: "compensator", under: "grip", mag: "extmag" }, "carbon"),
      secondary: weapon("vector", { optic: "reflex", under: "laser" }, "carbon"),
    },
    {
      id: "lo-breacher",
      name: "BREACHER",
      primary: weapon("m870", {}, "desert"),
      secondary: weapon("ak", { optic: "holo2x", muzzle: "compensator" }, "desert"),
    },
    {
      id: "lo-longshot",
      name: "LONGSHOT",
      primary: weapon("svd", { optic: "scope4x", muzzle: "suppressor" }, "woodland"),
      secondary: weapon("p9", { under: "laser" }, "woodland"),
    },
    {
      id: "lo-juggernaut",
      name: "JUGGERNAUT",
      primary: weapon("m249", { optic: "holo2x", under: "grip" }, "carbon"),
      secondary: weapon("m4", { muzzle: "suppressor", mag: "extmag" }, "woodland"),
    },
  ],
};

export function cloneLoadouts(state: Loadouts): Loadouts {
  return {
    activeIndex: state.activeIndex,
    loadouts: state.loadouts.map((l) => ({
      ...l,
      primary: { ...l.primary, attachments: { ...l.primary.attachments } },
      secondary: { ...l.secondary, attachments: { ...l.secondary.attachments } },
    })),
  };
}

/** Structural equality, used to avoid pointless POSTs. */
export function loadoutsEqual(a: Loadouts, b: Loadouts): boolean {
  if (a.activeIndex !== b.activeIndex) return false;
  if (a.loadouts.length !== b.loadouts.length) return false;
  for (let i = 0; i < a.loadouts.length; i++) {
    if (!loadoutEqual(a.loadouts[i], b.loadouts[i])) return false;
  }
  return true;
}

function loadoutEqual(a: Loadout, b: Loadout): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    weaponEqual(a.primary, b.primary) &&
    weaponEqual(a.secondary, b.secondary)
  );
}

function weaponEqual(a: LoadoutWeapon, b: LoadoutWeapon): boolean {
  if (a.defId !== b.defId || a.camo !== b.camo) return false;
  return ATTACH_SLOTS.every(({ slot }) => a.attachments[slot] === b.attachments[slot]);
}

/* ------------------------------- helpers ------------------------------- */

export function isWeaponId(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(WEAPONS, id);
}

export function isCamoId(id: string): id is CamoId {
  return (CAMO_IDS as string[]).includes(id);
}

export function weaponDef(defId: string): WeaponDef | null {
  return isWeaponId(defId) ? WEAPONS[defId] : null;
}

export function weaponClassOf(defId: string): WeaponClass | null {
  return weaponDef(defId)?.cls ?? null;
}

/** Attachments currently mounted, in slot order. */
export function mountedAttachments(w: LoadoutWeapon): { slot: AttachSlot; id: string }[] {
  return ATTACH_SLOTS.flatMap(({ slot }) => {
    const id = w.attachments[slot];
    return id ? [{ slot, id }] : [];
  });
}

/**
 * Drops attachments that the weapon cannot mount (e.g. a 4x optic left behind
 * after switching a loadout from a DMR to a pistol).
 */
export function pruneAttachments(defId: string, attachments: Attachments): Attachments {
  const cls = weaponClassOf(defId);
  const out: Attachments = {};
  for (const { slot } of ATTACH_SLOTS) {
    const id = attachments[slot];
    if (!id) continue;
    const known = ATTACHMENTS[id];
    if (!known || known.slot !== slot) continue;
    if (cls && !attachmentFits(cls, id)) continue;
    out[slot] = id;
  }
  return out;
}

/* --------------------------- stat computation -------------------------- */

export interface WeaponStats {
  damage: number;
  rpm: number;
  magSize: number;
  reloadTime: number;
  recoilV: number;
  recoilH: number;
  spreadHip: number;
  spreadAds: number;
  adsZoom: number;
  rangeStart: number;
  rangeEnd: number;
  moveMult: number;
  suppressed: boolean;
}

/** The labels behind the armory's stat rows, in display order. */
export type StatKey =
  | "damage"
  | "rpm"
  | "magSize"
  | "adsZoom"
  | "recoilV"
  | "recoilH"
  | "spreadHip"
  | "spreadAds"
  | "reloadTime"
  | "rangeEnd";

export const STAT_ROWS: readonly {
  key: StatKey;
  label: string;
  unit: string;
  digits: number;
  /** `true` when a larger number is better (drives the delta colour). */
  higherIsBetter: boolean;
}[] = [
  { key: "damage", label: "DAMAGE", unit: "", digits: 0, higherIsBetter: true },
  { key: "rpm", label: "RPM", unit: "", digits: 0, higherIsBetter: true },
  { key: "magSize", label: "MAG", unit: "", digits: 0, higherIsBetter: true },
  { key: "adsZoom", label: "ADS ZOOM", unit: "x", digits: 2, higherIsBetter: true },
  { key: "recoilV", label: "VERT RECOIL", unit: "", digits: 2, higherIsBetter: false },
  { key: "recoilH", label: "HORZ RECOIL", unit: "", digits: 2, higherIsBetter: false },
  { key: "spreadHip", label: "HIP SPREAD", unit: "°", digits: 2, higherIsBetter: false },
  { key: "spreadAds", label: "ADS SPREAD", unit: "°", digits: 2, higherIsBetter: false },
  { key: "reloadTime", label: "RELOAD", unit: "s", digits: 2, higherIsBetter: false },
  { key: "rangeEnd", label: "RANGE", unit: "m", digits: 0, higherIsBetter: true },
];

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Weapon stats after attachments and rarity.
 *
 * Mirrors the engine exactly: `magSizeWith` for magazines, `opticZoom` for
 * optics, ×0.7 vertical recoil for a compensator, ×0.65 horizontal for a grip,
 * ×0.6 hip spread for a laser.
 */
export function weaponStats(
  defId: string,
  attachments: Attachments = {},
  rarity: Rarity = LOADOUT_RARITY,
): WeaponStats {
  const def = WEAPONS[defId] ?? WEAPONS[WEAPON_IDS[0]];
  const damage = def.damage * rarityDmgMult(rarity, def);
  const muzzle = attachments.muzzle;
  const under = attachments.under;
  const optic = attachments.optic;

  return {
    damage: round2(damage),
    rpm: def.rpm,
    magSize: magSizeWith(def, attachments.mag),
    reloadTime: def.reloadTime,
    recoilV: round2(def.recoilV * (muzzle === "compensator" ? 0.7 : 1)),
    recoilH: round2(def.recoilH * (under === "grip" ? 0.65 : 1)),
    spreadHip: round2(def.spreadHip * (under === "laser" ? 0.6 : 1)),
    spreadAds: round2(def.spreadAds * (optic ? 0.9 : 1)),
    // The weakest optic does not degrade a strong scope.
    adsZoom: round2(Math.max(def.zoom, opticZoom(optic))),
    rangeStart: def.range[0],
    rangeEnd: def.range[1],
    moveMult: round2(def.moveMult * (optic === "scope4x" ? 0.97 : 1)),
    suppressed: muzzle === "suppressor",
  };
}

/** Normalised 0–100 bars for the armory's comparable read-out. */
export interface WeaponBars {
  damage: number;
  fireRate: number;
  range: number;
  accuracy: number;
  control: number;
  mobility: number;
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

export function weaponBars(defId: string, stats: WeaponStats): WeaponBars {
  const def = WEAPONS[defId] ?? WEAPONS[WEAPON_IDS[0]];
  const shot = stats.damage * def.pellets;
  return {
    damage: Math.round(clamp01(shot / 135) * 100),
    fireRate: Math.round(clamp01(stats.rpm / 1000) * 100),
    range: Math.round(clamp01(stats.rangeEnd / 420) * 100),
    accuracy: Math.round(clamp01(1 - (stats.spreadAds * 1.1 + stats.spreadHip * 0.08) / 1.4) * 100),
    control: Math.round(clamp01(1 - (stats.recoilV * 0.7 + stats.recoilH * 0.8) / 3.8) * 100),
    mobility: Math.round(clamp01((stats.moveMult - 0.78) / 0.36) * 100),
  };
}

/* ---------------------------- camo unlocking --------------------------- */

export function camoUnlocked(camo: CamoId, level: number): boolean {
  return camoDef(camo).unlockLevel <= Math.max(1, level);
}

/** Camos that became available strictly after `fromLevel` (level-up rewards). */
export function camosUnlockedBetween(fromLevel: number, toLevel: number) {
  return CAMOS.filter((c) => c.unlockLevel > fromLevel && c.unlockLevel <= toLevel);
}

/* --------------------------- engine bridging --------------------------- */

export interface LoadoutInstances {
  /** Slot 0 and slot 1 of the player's weapon array. */
  primary: WeaponInstance;
  secondary: WeaponInstance;
  /** Always-carried sidearm in slot 2, so the player is never unarmed. */
  sidearm: WeaponInstance;
}

/**
 * Turns a loadout into the weapon instances the engine deploys with.
 *
 * The camo is only applied when the player's level has unlocked it: a loadout
 * cached from a higher-level save (or hand-edited) degrades to the default
 * finish instead of leaking a locked cosmetic.
 */
export function toWeaponInstances(loadout: Loadout, level: number): LoadoutInstances {
  const build = (w: LoadoutWeapon): WeaponInstance => {
    const def = WEAPONS[w.defId] ?? WEAPONS[WEAPON_IDS[0]];
    const attachments = pruneAttachments(def.id, w.attachments);
    return {
      defId: def.id,
      rarity: LOADOUT_RARITY,
      attachments,
      magAmmo: magSizeWith(def, attachments.mag),
      camo: camoUnlocked(w.camo, level) ? w.camo : "carbon",
    };
  };
  const sidearmDef = WEAPONS.p9;
  return {
    primary: build(loadout.primary),
    secondary: build(loadout.secondary),
    sidearm: {
      defId: sidearmDef.id,
      rarity: LOADOUT_RARITY,
      attachments: {},
      magAmmo: sidearmDef.magSize,
      camo: "carbon",
    },
  };
}

/**
 * Reserve rounds granted on deploy.
 *
 * Deliberately modest (2–3 spare magazines for the primary, fewer for the rest)
 * so looting ammo still matters: a loadout is a starting point, not a supply
 * depot. The sidearm's own ammunition is included because it shares no caliber
 * with the primaries in most kits.
 */
export function startingReserve(instances: LoadoutInstances): Record<Caliber, number> {
  const reserve: Record<Caliber, number> = { "9mm": 0, "556": 0, "762": 0, "12g": 0, "338": 0 };
  const grant = (w: WeaponInstance, mags: number) => {
    const def = WEAPONS[w.defId];
    if (!def) return;
    const mag = magSizeWith(def, w.attachments.mag);
    reserve[def.caliber] = Math.min(reserve[def.caliber] + mag * mags, 600);
  };
  grant(instances.primary, RESERVE_MAGS.primary);
  grant(instances.secondary, RESERVE_MAGS.secondary);
  grant(instances.sidearm, RESERVE_MAGS.sidearm);
  return reserve;
}

/* ------------------------------ sanitising ----------------------------- */

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function sanitizeCamo(value: unknown, fallback: CamoId): CamoId {
  return typeof value === "string" && isCamoId(value) ? value : fallback;
}

function sanitizeWeapon(
  value: unknown,
  fallback: LoadoutWeapon,
): LoadoutWeapon {
  const rec = asRecord(value);
  if (!rec) return { ...fallback, attachments: { ...fallback.attachments } };
  const defId = typeof rec.defId === "string" && isWeaponId(rec.defId) ? rec.defId : fallback.defId;
  const rawAttachments = asRecord(rec.attachments);
  const attachments: Attachments = {};
  if (rawAttachments) {
    for (const { slot } of ATTACH_SLOTS) {
      const id = rawAttachments[slot];
      if (typeof id !== "string") continue;
      const known = ATTACHMENTS[id];
      if (!known || known.slot !== slot) continue;
      const cls = weaponClassOf(defId);
      if (cls && !attachmentFits(cls, id)) continue;
      attachments[slot] = id;
    }
  }
  return { defId, attachments, camo: sanitizeCamo(rec.camo, fallback.camo) };
}

function sanitizeOne(value: unknown, fallback: Loadout, index: number): Loadout {
  const rec = asRecord(value);
  if (!rec) {
    return {
      id: fallback.id,
      name: fallback.name,
      primary: { ...fallback.primary, attachments: { ...fallback.primary.attachments } },
      secondary: { ...fallback.secondary, attachments: { ...fallback.secondary.attachments } },
    };
  }
  const rawId = typeof rec.id === "string" ? rec.id.trim() : "";
  const id = rawId.length > 0 && rawId.length <= LOADOUT_ID_MAX && ID_PATTERN.test(rawId)
    ? rawId
    : fallback.id || `lo-${index + 1}`;
  const rawName = typeof rec.name === "string" ? rec.name.trim().toUpperCase() : "";
  const name = rawName.length > 0 ? rawName.slice(0, LOADOUT_NAME_MAX) : fallback.name;
  return {
    id,
    name,
    primary: sanitizeWeapon(rec.primary, fallback.primary),
    secondary: sanitizeWeapon(rec.secondary, fallback.secondary),
  };
}

/**
 * Lenient: always returns a complete, playable `Loadouts`.
 *
 * Accepts either the `{ loadouts, activeIndex }` envelope or a bare array (the
 * shape an older client may have cached). Missing slots are filled from the
 * defaults, so the armory always has `LOADOUT_SLOT_COUNT` cards.
 */
export function sanitizeLoadouts(input: unknown): Loadouts {
  const rec = asRecord(input);
  const rawList = Array.isArray(input)
    ? input
    : rec && Array.isArray(rec.loadouts)
      ? rec.loadouts
      : null;

  const loadouts: Loadout[] = [];
  for (let i = 0; i < LOADOUT_SLOT_COUNT; i++) {
    const fallback = DEFAULT_LOADOUTS.loadouts[i] ?? DEFAULT_LOADOUTS.loadouts[0];
    loadouts.push(sanitizeOne(rawList?.[i], fallback, i));
  }

  // Duplicate ids would collide as React keys and as persistence targets.
  const seen = new Set<string>();
  for (const lo of loadouts) {
    let id = lo.id;
    let n = 2;
    while (seen.has(id)) id = `${lo.id}-${n++}`.slice(0, LOADOUT_ID_MAX);
    lo.id = id;
    seen.add(id);
  }

  const rawIndex = rec?.activeIndex;
  const activeIndex = typeof rawIndex === "number" && Number.isInteger(rawIndex)
    ? Math.min(Math.max(rawIndex, 0), loadouts.length - 1)
    : 0;

  return { loadouts, activeIndex };
}

export function activeLoadout(state: Loadouts): Loadout {
  return state.loadouts[state.activeIndex] ?? state.loadouts[0] ?? DEFAULT_LOADOUTS.loadouts[0];
}

/* ------------------------------- strict API ---------------------------- */

export type LoadoutParseResult =
  | { ok: true; value: Loadouts }
  | { ok: false; fields: FieldIssue[] };

function readWeaponStrict(
  input: unknown,
  path: string,
  issues: FieldIssue[],
): LoadoutWeapon | null {
  const rec = asRecord(input);
  if (!rec) {
    issues.push({ field: path, message: "must be an object" });
    return null;
  }
  const reader = new PayloadReader(rec);
  const defId = reader.str("defId", { maxLength: 24 });
  const camo = reader.str("camo", { maxLength: 16 });
  const rawAttachments = reader.object("attachments");

  let ok = true;
  if (defId !== null && !isWeaponId(defId)) {
    issues.push({ field: `${path}.defId`, message: "is not a known weapon" });
    ok = false;
  }
  if (camo !== null && !isCamoId(camo)) {
    issues.push({ field: `${path}.camo`, message: "is not a known finish" });
    ok = false;
  }

  const attachments: Attachments = {};
  if (rawAttachments !== null) {
    const cls = defId !== null ? weaponClassOf(defId) : null;
    for (const [slot, rawId] of Object.entries(rawAttachments)) {
      const knownSlot = ATTACH_SLOTS.find((s) => s.slot === slot);
      if (!knownSlot) {
        issues.push({ field: `${path}.attachments.${slot}`, message: "is not an attachment slot" });
        ok = false;
        continue;
      }
      if (typeof rawId !== "string" || rawId.trim().length === 0) {
        issues.push({ field: `${path}.attachments.${slot}`, message: "must be an attachment id" });
        ok = false;
        continue;
      }
      const def = ATTACHMENTS[rawId];
      if (!def) {
        issues.push({ field: `${path}.attachments.${slot}`, message: "is not a known attachment" });
        ok = false;
        continue;
      }
      if (def.slot !== knownSlot.slot) {
        issues.push({
          field: `${path}.attachments.${slot}`,
          message: `mounts in the ${def.slot} slot, not ${knownSlot.slot}`,
        });
        ok = false;
        continue;
      }
      if (cls && !attachmentFits(cls, rawId)) {
        issues.push({
          field: `${path}.attachments.${slot}`,
          message: `${def.name} cannot be mounted on this weapon`,
        });
        ok = false;
        continue;
      }
      attachments[knownSlot.slot] = rawId;
    }
  }

  // Reader issues (missing defId, bad types) are namespaced with the path.
  for (const issue of reader.issues) {
    issues.push({ field: `${path}.${issue.field}`, message: issue.message });
    ok = false;
  }

  if (!ok || defId === null) return null;
  return {
    defId,
    attachments,
    camo: camo !== null && isCamoId(camo) ? camo : "carbon",
  };
}

/**
 * Strict: validates a loadout envelope sent to `POST /api/profile`.
 *
 * Rejects unknown weapons, unknown or wrongly-slotted attachments, mounts that
 * do not fit the weapon class, unknown finishes, duplicate ids, a wrong slot
 * count and an out-of-range `activeIndex`. Every problem is reported, so a
 * client can show all of them at once.
 */
export function parseLoadouts(input: unknown): LoadoutParseResult {
  const fields: FieldIssue[] = [];
  const rec = asRecord(input);
  if (!rec) return { ok: false, fields: [{ field: "loadouts", message: "must be an object" }] };

  const rawList = rec.loadouts;
  if (!Array.isArray(rawList)) {
    return { ok: false, fields: [{ field: "loadouts.loadouts", message: "must be an array" }] };
  }
  if (rawList.length !== LOADOUT_SLOT_COUNT) {
    fields.push({
      field: "loadouts.loadouts",
      message: `must contain exactly ${LOADOUT_SLOT_COUNT} loadouts`,
    });
  }

  const loadouts: Loadout[] = [];
  const seenIds = new Set<string>();
  rawList.slice(0, LOADOUT_SLOT_COUNT).forEach((raw, index) => {
    const path = `loadouts.loadouts[${index}]`;
    const entry = asRecord(raw);
    if (!entry) {
      fields.push({ field: path, message: "must be an object" });
      return;
    }
    const reader = new PayloadReader(entry);
    const id = reader.str("id", { maxLength: LOADOUT_ID_MAX, pattern: ID_PATTERN, patternMessage: "may only contain letters, digits, _ and -" });
    const name = reader.str("name", { maxLength: LOADOUT_NAME_MAX });
    const primary = readWeaponStrict(entry.primary, `${path}.primary`, fields);
    const secondary = readWeaponStrict(entry.secondary, `${path}.secondary`, fields);
    for (const issue of reader.issues) fields.push({ field: `${path}.${issue.field}`, message: issue.message });

    if (id !== null) {
      if (seenIds.has(id)) fields.push({ field: `${path}.id`, message: "must be unique" });
      seenIds.add(id);
    }
    if (id !== null && name !== null && primary !== null && secondary !== null) {
      loadouts.push({ id, name: name.toUpperCase(), primary, secondary });
    }
  });

  const activeIndex = rec.activeIndex;
  if (typeof activeIndex !== "number" || !Number.isInteger(activeIndex)) {
    fields.push({ field: "loadouts.activeIndex", message: "must be an integer" });
  } else if (activeIndex < 0 || activeIndex >= LOADOUT_SLOT_COUNT) {
    fields.push({
      field: "loadouts.activeIndex",
      message: `must be between 0 and ${LOADOUT_SLOT_COUNT - 1}`,
    });
  }

  if (fields.length > 0 || loadouts.length !== LOADOUT_SLOT_COUNT || typeof activeIndex !== "number") {
    // De-duplicate identical messages so a client can render them verbatim.
    const unique = fields.filter(
      (issue, i) => fields.findIndex((o) => o.field === issue.field && o.message === issue.message) === i,
    );
    return { ok: false, fields: unique };
  }

  return { ok: true, value: { loadouts, activeIndex } };
}

/* --------------------------- picker helpers ---------------------------- */

/** Weapons grouped by class for the armory's weapon picker. */
export function weaponsByClass(): { cls: WeaponClass; defs: WeaponDef[] }[] {
  const order: WeaponClass[] = ["ar", "smg", "shotgun", "dmr", "sniper", "lmg", "pistol"];
  return order.map((cls) => ({
    cls,
    defs: Object.values(WEAPONS).filter((d) => d.cls === cls),
  }));
}

/** Sets an attachment, or clears it when the same id is chosen again. */
export function toggleAttachment(
  weapon: LoadoutWeapon,
  slot: AttachSlot,
  id: string,
): LoadoutWeapon {
  const attachments: Attachments = { ...weapon.attachments };
  if (!ATTACHMENTS[id] || !attachmentFits(weaponClassOf(weapon.defId) ?? "ar", id)) return weapon;
  if (attachments[slot] === id) delete attachments[slot];
  else attachments[slot] = id;
  return { ...weapon, attachments };
}

/** Replaces the weapon of a loadout, pruning mods that no longer fit. */
export function withWeapon(
  weapon: LoadoutWeapon,
  defId: string,
): LoadoutWeapon {
  if (!isWeaponId(defId)) return weapon;
  return { ...weapon, defId, attachments: pruneAttachments(defId, weapon.attachments) };
}

/** Read-only view of the slot table, for UI iteration. */
export const ATTACHMENT_SLOTS = ATTACH_SLOTS;

/** Attachment definition lookup that never returns undefined. */
export function attachmentInfo(id: string | undefined) {
  return id ? ATTACHMENTS[id] ?? null : null;
}
