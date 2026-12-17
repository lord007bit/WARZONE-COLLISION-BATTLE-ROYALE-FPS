// ============================================================
// INVENTORY — pure rules for the backpack, shared by engine and tests
// ============================================================
//
// The backpack is not a second copy of the player's gear: it is a *view* of the
// live `Player` state plus a handful of rules for moving things around. Those
// rules live here, free of three.js and React, so the armory, the engine and
// `scripts/verify-logic.ts` run exactly the same code.
//
// Functions mutate the object they are handed (the engine's `Player` is the
// single owner of this state) and return a typed outcome rather than throwing.
// The one exception is `snapshotInventory`, which never mutates anything.

import type {
  AttachSlot,
  Caliber,
  InventoryAttachmentView,
  InventorySnapshot,
  InventoryWeaponView,
  LooseAttachmentView,
  WeaponInstance,
} from "./types";
import {
  ATTACHMENTS,
  ATTACH_SLOTS,
  CALIBER_NAMES,
  WEAPONS,
  attachmentFits,
  attachmentSlot,
  camoDef,
  magSizeWith,
} from "./weaponsData";

/** Carry limits. The engine and the HUD both read these, never a literal. */
export const CARRY_LIMITS = {
  plates: 5,
  bandages: 8,
  medkits: 3,
  grenades: 4,
  loose: 6,
} as const;

/** The subset of `Player` the backpack rules need. */
export interface InventoryHolder {
  weapons: (WeaponInstance | null)[];
  slot: number;
  reserve: Record<Caliber, number>;
  plates: number;
  bandages: number;
  medkits: number;
  grenades: number;
  looseAttachments: string[];
}

export type AttachOutcome =
  | { ok: true; replaced: string | null }
  | { ok: false; reason: string };

/** True when the weapon can mount the attachment: known id, right slot, fit. */
export function canMount(defId: string, attachmentId: string): boolean {
  const def = WEAPONS[defId];
  const attachment = ATTACHMENTS[attachmentId];
  if (!def || !attachment) return false;
  return attachmentFits(def.cls, attachmentId);
}

/**
 * Mounts `attachmentId` on the weapon, replacing whatever occupied that slot.
 * Returns the id that was displaced (so the caller can drop or store it).
 */
export function attachToWeapon(w: WeaponInstance, attachmentId: string): AttachOutcome {
  const attachment = ATTACHMENTS[attachmentId];
  if (!attachment) return { ok: false, reason: "UNKNOWN ATTACHMENT" };
  if (!canMount(w.defId, attachmentId)) {
    return { ok: false, reason: `${attachment.name} DOES NOT FIT` };
  }
  const slot = attachment.slot;
  const replaced = w.attachments[slot] ?? null;
  w.attachments[slot] = attachmentId;
  if (slot === "mag") {
    // Never keep more rounds than the new magazine can physically hold.
    const cap = magSizeWith(WEAPONS[w.defId], w.attachments.mag);
    w.magAmmo = Math.min(w.magAmmo, cap);
  }
  return { ok: true, replaced };
}

/** Removes an attachment from a weapon and returns its id, or `null`. */
export function detachFromWeapon(w: WeaponInstance, slot: AttachSlot): string | null {
  const id = w.attachments[slot];
  if (!id) return null;
  delete w.attachments[slot];
  if (slot === "mag") {
    const cap = magSizeWith(WEAPONS[w.defId], w.attachments.mag);
    w.magAmmo = Math.min(w.magAmmo, cap);
  }
  return id;
}

/**
 * Moves an attachment from one weapon to another.
 *
 * Both weapons are validated first: a swap that would not fit is rejected
 * without touching either weapon, so a failed move can never lose the mod.
 */
export function moveAttachment(
  from: WeaponInstance,
  slot: AttachSlot,
  to: WeaponInstance,
): { ok: true; displaced: string | null } | { ok: false; reason: string } {
  const id = from.attachments[slot];
  if (!id) return { ok: false, reason: "NOTHING MOUNTED" };
  if (!canMount(to.defId, id)) return { ok: false, reason: `${ATTACHMENTS[id].name} DOES NOT FIT` };
  delete from.attachments[slot];
  const displaced = to.attachments[ATTACHMENTS[id].slot] ?? null;
  to.attachments[ATTACHMENTS[id].slot] = id;
  return { ok: true, displaced };
}

/**
 * Puts a found attachment to work: mounted on the active weapon when the slot
 * is free, otherwise stored loose. Returns a human-readable result, or `null`
 * when the backpack cannot take it at all.
 */
export function stowAttachment(holder: InventoryHolder, attachmentId: string): string | null {
  const attachment = ATTACHMENTS[attachmentId];
  if (!attachment) return null;
  const active = holder.weapons[holder.slot] ?? holder.weapons.find((w) => w !== null) ?? null;
  if (active && canMount(active.defId, attachmentId) && !active.attachments[attachment.slot]) {
    const outcome = attachToWeapon(active, attachmentId);
    if (outcome.ok) return `+${attachment.name}`;
  }
  if (holder.looseAttachments.length >= CARRY_LIMITS.loose) return null;
  holder.looseAttachments.push(attachmentId);
  return `+${attachment.name} (BACKPACK)`;
}

/** Removes and returns a loose attachment by index, or `null`. */
export function takeLoose(holder: InventoryHolder, index: number): string | null {
  if (index < 0 || index >= holder.looseAttachments.length) return null;
  const [id] = holder.looseAttachments.splice(index, 1);
  return id ?? null;
}

/** Empties a weapon slot and returns the weapon that was in it. */
export function clearWeaponSlot(holder: InventoryHolder, index: number): WeaponInstance | null {
  if (index < 0 || index >= holder.weapons.length) return null;
  const weapon = holder.weapons[index];
  if (!weapon) return null;
  holder.weapons[index] = null;
  if (holder.slot === index) {
    // Fall back to whatever is still carried, preferring the primary.
    const next = holder.weapons.findIndex((w) => w !== null);
    holder.slot = next === -1 ? 0 : next;
  }
  return weapon;
}

/** Swaps two occupied weapon slots (no-op when either is empty). */
export function swapWeaponSlots(holder: InventoryHolder, a: number, b: number): boolean {
  if (a === b) return false;
  if (a < 0 || b < 0 || a >= holder.weapons.length || b >= holder.weapons.length) return false;
  const wa = holder.weapons[a];
  const wb = holder.weapons[b];
  if (!wa || !wb) return false;
  holder.weapons[a] = wb;
  holder.weapons[b] = wa;
  if (holder.slot === a) holder.slot = b;
  else if (holder.slot === b) holder.slot = a;
  return true;
}

/** Free attachment slots on a weapon, in canonical order. */
export function freeAttachmentSlots(w: WeaponInstance): AttachSlot[] {
  const def = WEAPONS[w.defId];
  if (!def) return [];
  return ATTACH_SLOTS.filter(({ slot }) => {
    if (w.attachments[slot]) return false;
    // A slot is only "free" if at least one attachment can legally fill it.
    return Object.values(ATTACHMENTS).some((a) => a.slot === slot && attachmentFits(def.cls, a.id));
  }).map(({ slot }) => slot);
}

/* ------------------------------- views -------------------------------- */

function attachmentsOf(w: WeaponInstance): InventoryAttachmentView[] {
  return ATTACH_SLOTS.flatMap(({ slot }) => {
    const id = w.attachments[slot];
    const def = id ? ATTACHMENTS[id] : null;
    return def ? [{ slot, id: def.id, name: def.name }] : [];
  });
}

export function weaponView(
  w: WeaponInstance,
  slotIndex: number,
  active: boolean,
  reserve: number,
): InventoryWeaponView {
  const def = WEAPONS[w.defId];
  return {
    slotIndex,
    defId: w.defId,
    name: def?.name ?? w.defId.toUpperCase(),
    cls: def?.cls ?? "ar",
    rarity: w.rarity,
    camo: w.camo ?? null,
    magAmmo: w.magAmmo,
    magSize: def ? magSizeWith(def, w.attachments.mag) : w.magAmmo,
    reserve,
    caliber: def?.caliber ?? "9mm",
    caliberLabel: def ? CALIBER_NAMES[def.caliber] ?? def.caliber : "—",
    attachments: attachmentsOf(w),
    emptySlots: freeAttachmentSlots(w),
    active,
  };
}

export function looseViews(holder: InventoryHolder): LooseAttachmentView[] {
  return holder.looseAttachments.flatMap((id, index) => {
    const def = ATTACHMENTS[id];
    if (!def) return [];
    return [{ index, id: def.id, name: def.name, slot: def.slot, desc: def.desc }];
  });
}

/**
 * Builds the payload of the `inventory` UI event.
 *
 * `canHeal` / `canPlate` are computed here rather than in React so the buttons
 * are disabled for the same reasons the engine would refuse the action.
 */
export function snapshotInventory(
  holder: InventoryHolder,
  opts: { canHeal: boolean; canPlate: boolean },
): InventorySnapshot {
  const weapons = holder.weapons.flatMap((w, index) => {
    if (!w) return [];
    const def = WEAPONS[w.defId];
    return [weaponView(w, index, index === holder.slot, def ? holder.reserve[def.caliber] : 0)];
  });
  const calibers = Object.keys(holder.reserve) as Caliber[];
  return {
    weapons,
    loose: looseViews(holder),
    carry: {
      plates: holder.plates,
      bandages: holder.bandages,
      medkits: holder.medkits,
      grenades: holder.grenades,
    },
    limits: { ...CARRY_LIMITS },
    ammo: calibers
      .filter((c) => holder.reserve[c] > 0)
      .map((c) => ({ caliber: c, label: CALIBER_NAMES[c] ?? c, count: holder.reserve[c] })),
    canHeal: opts.canHeal,
    canPlate: opts.canPlate,
  };
}

/** Cosmetic lookup used by both the backpack and the armory. */
export function camoName(w: WeaponInstance): string | null {
  return w.camo ? camoDef(w.camo).name : null;
}

/** Slot of an attachment id, exposed so the UI never re-implements the table. */
export function slotOf(attachmentId: string): AttachSlot | null {
  return attachmentSlot(attachmentId);
}
