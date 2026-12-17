// ============================================================
// INVENTORY — mount/detach/move invariants (task 2.1)
// ============================================================
//
// Ported from the Phase 1/2 `verify-logic.ts` monolith; only the file
// boundary changed, so every assertion below is the one that already
// guarded this module. 8 checks.

import assert from "node:assert/strict";
import { type WeaponInstance } from "../../../src/game/types";
import { weaponStats } from "../../../src/lib/loadouts";
import { CARRY_LIMITS, attachToWeapon, canMount, clearWeaponSlot, detachFromWeapon, moveAttachment, snapshotInventory, stowAttachment, swapWeaponSlots, takeLoose, type InventoryHolder } from "../../../src/game/inventory";
import { suite, section, test } from "../harness";

suite("inventory");

/* ---------------------------------------------------------------- task 2.1 */

function holderWith(weapons: (WeaponInstance | null)[]): InventoryHolder {
  return {
    weapons,
    slot: 0,
    reserve: { "9mm": 60, "556": 90, "762": 0, "12g": 0, "338": 0 },
    plates: 2,
    bandages: 1,
    medkits: 0,
    grenades: 1,
    looseAttachments: [],
  };
}

test("attaching and detaching a magazine keeps ammo legal", () => {
  const w: WeaponInstance = { defId: "m4", rarity: "common", attachments: {}, magAmmo: 30 };
  const attach = attachToWeapon(w, "extmag");
  assert.equal(attach.ok, true);
  assert.equal(weaponStats(w.defId, {}).magSize, 30);
  assert.equal(weaponStats(w.defId, w.attachments).magSize, 45);
  assert.ok(w.magAmmo <= 45);

  w.magAmmo = 45;
  const removed = detachFromWeapon(w, "mag");
  assert.equal(removed, "extmag");
  assert.equal(w.attachments.mag, undefined);
  assert.ok(w.magAmmo <= 30, "ammo clamped to the smaller magazine");
  assert.equal(detachFromWeapon(w, "mag"), null, "detaching an empty slot is a no-op");
});

test("an incompatible mod is refused without mutating the weapon", () => {
  const w: WeaponInstance = { defId: "m870", rarity: "common", attachments: {}, magAmmo: 6 };
  const out = attachToWeapon(w, "scope4x");
  assert.equal(out.ok, false);
  assert.deepEqual(w.attachments, {});
  assert.equal(canMount("m870", "scope4x"), false);
  assert.equal(canMount("svd", "scope4x"), true);
});

test("moving a mod between weapons is atomic", () => {
  const svd: WeaponInstance = { defId: "svd", rarity: "rare", attachments: { optic: "scope4x" }, magAmmo: 10 };
  const p9: WeaponInstance = { defId: "p9", rarity: "common", attachments: {}, magAmmo: 15 };
  const refused = moveAttachment(svd, "optic", p9);
  assert.equal(refused.ok, false);
  assert.equal(svd.attachments.optic, "scope4x", "source untouched after a refusal");

  const m4: WeaponInstance = { defId: "m4", rarity: "common", attachments: { under: "grip" }, magAmmo: 30 };
  const moved = moveAttachment(svd, "optic", m4);
  assert.equal(moved.ok, true);
  assert.equal(svd.attachments.optic, undefined);
  assert.equal(m4.attachments.optic, "scope4x");
  // A move never duplicates: the mod exists exactly once.
  const mounted = [svd, m4].flatMap((w) => Object.values(w.attachments));
  assert.equal(mounted.filter((id) => id === "scope4x").length, 1);
});

test("clearing a slot drops the weapon and falls back to a carried one", () => {
  const holder = holderWith([
    { defId: "m4", rarity: "common", attachments: {}, magAmmo: 30 },
    { defId: "vector", rarity: "rare", attachments: {}, magAmmo: 32 },
    { defId: "p9", rarity: "common", attachments: {}, magAmmo: 15 },
  ]);
  const dropped = clearWeaponSlot(holder, 0);
  assert.ok(dropped);
  assert.equal(dropped?.defId, "m4");
  assert.equal(holder.weapons[0], null);
  assert.equal(holder.slot, 1, "active slot follows the next carried weapon");
  assert.equal(clearWeaponSlot(holder, 0), null, "an empty slot yields nothing");
  assert.equal(clearWeaponSlot(holder, 9), null, "out-of-range is a no-op");
});

test("swapping slots keeps the active weapon under the cursor", () => {
  const a: WeaponInstance = { defId: "m4", rarity: "common", attachments: {}, magAmmo: 30 };
  const b: WeaponInstance = { defId: "awm", rarity: "epic", attachments: {}, magAmmo: 5 };
  const holder = holderWith([a, b, null]);
  holder.slot = 0;
  assert.equal(swapWeaponSlots(holder, 0, 1), true);
  assert.equal(holder.weapons[0], b);
  assert.equal(holder.weapons[1], a);
  assert.equal(holder.slot, 1, "still holding the same weapon");
  assert.equal(swapWeaponSlots(holder, 0, 2), false, "cannot swap with an empty slot");
});

test("stowing a mod fills a free slot, then the backpack, then refuses", () => {
  const holder = holderWith([{ defId: "m4", rarity: "common", attachments: {}, magAmmo: 30 }]);
  assert.equal(stowAttachment(holder, "reflex"), "+REFLEX SIGHT");
  assert.equal(holder.weapons[0]?.attachments.optic, "reflex");

  // The optic slot is taken, so the next optic goes to the backpack.
  stowAttachment(holder, "holo2x");
  assert.deepEqual(holder.looseAttachments, ["holo2x"]);

  for (let i = 0; i < CARRY_LIMITS.loose; i++) stowAttachment(holder, "grip");
  assert.equal(holder.looseAttachments.length, CARRY_LIMITS.loose);
  assert.equal(stowAttachment(holder, "laser"), null, "full backpack reports failure");
  assert.equal(stowAttachment(holder, "not-a-mod"), null);
});

test("taking a loose mod removes exactly one entry", () => {
  const holder = holderWith([{ defId: "m4", rarity: "common", attachments: {}, magAmmo: 30 }]);
  holder.looseAttachments = ["reflex", "grip", "laser"];
  assert.equal(takeLoose(holder, 1), "grip");
  assert.deepEqual(holder.looseAttachments, ["reflex", "laser"]);
  assert.equal(takeLoose(holder, 5), null);
});

test("the backpack snapshot reports only what is carried", () => {
  const holder = holderWith([
    { defId: "m4", rarity: "rare", attachments: { optic: "reflex" }, magAmmo: 30, camo: "desert" },
    null,
    { defId: "p9", rarity: "common", attachments: {}, magAmmo: 15 },
  ]);
  holder.looseAttachments = ["grip"];
  const snap = snapshotInventory(holder, { canHeal: true, canPlate: false });
  assert.equal(snap.weapons.length, 2, "empty slots are not listed");
  assert.equal(snap.weapons[0].attachments.length, 1);
  assert.equal(snap.weapons[0].camo, "desert");
  assert.equal(snap.weapons[0].reserve, 90);
  assert.equal(snap.loose.length, 1);
  assert.equal(snap.loose[0].slot, "under");
  assert.equal(snap.ammo.some((a) => a.caliber === "556" && a.count === 90), true);
  assert.equal(snap.ammo.some((a) => a.caliber === "762"), false, "empty calibres hidden");
  assert.equal(snap.limits.loose, CARRY_LIMITS.loose);
  assert.equal(snap.canPlate, false);
});
