// ============================================================
// LOADOUTS — kits, attachment compatibility, finishes (task 2.2)
// ============================================================
//
// Ported from the Phase 1/2 `verify-logic.ts` monolith; only the file
// boundary changed, so every assertion below is the one that already
// guarded this module. 8 checks.

import assert from "node:assert/strict";
import { ATTACHMENTS, WEAPONS, camosUnlockedAt, attachmentFits } from "../../../src/game/weaponsData";
import { DEFAULT_LOADOUTS, LOADOUT_SLOT_COUNT, camoUnlocked, camosUnlockedBetween, cloneLoadouts, loadoutsEqual, parseLoadouts, sanitizeLoadouts, startingReserve, toWeaponInstances, toggleAttachment, weaponStats, withWeapon } from "../../../src/lib/loadouts";
import { suite, section, test } from "../harness";

suite("loadouts");

/* ---------------------------------------------------------------- task 2.2 */

test("default loadouts are complete, valid and deployable", () => {
  assert.equal(DEFAULT_LOADOUTS.loadouts.length, LOADOUT_SLOT_COUNT);
  const parsed = parseLoadouts(DEFAULT_LOADOUTS);
  assert.equal(parsed.ok, true, parsed.ok ? "" : JSON.stringify(parsed.fields));

  for (const lo of DEFAULT_LOADOUTS.loadouts) {
    for (const slot of ["primary", "secondary"] as const) {
      const w = lo[slot];
      const def = WEAPONS[w.defId];
      assert.ok(def, `unknown weapon ${w.defId}`);
      for (const [mount, id] of Object.entries(w.attachments)) {
        const attachment = ATTACHMENTS[id as string];
        assert.ok(attachment, `unknown attachment ${id}`);
        assert.equal(attachment.slot, mount);
        assert.equal(attachmentFits(def.cls, attachment.id), true, `${id} on ${def.cls}`);
      }
    }
  }
});

test("attachment stat deltas match the effects the engine applies", () => {
  const bare = weaponStats("m4", {});
  const compensated = weaponStats("m4", { muzzle: "compensator" });
  const gripped = weaponStats("m4", { under: "grip" });
  const lasered = weaponStats("m4", { under: "laser" });
  const extended = weaponStats("m4", { mag: "extmag" });
  const scoped = weaponStats("m4", { optic: "scope4x" });

  assert.ok(compensated.recoilV < bare.recoilV, "compensator reduces vertical recoil");
  assert.equal(compensated.recoilH, bare.recoilH, "and leaves horizontal recoil alone");
  assert.ok(gripped.recoilH < bare.recoilH, "grip reduces horizontal recoil");
  assert.ok(lasered.spreadHip < bare.spreadHip, "laser reduces hip spread");
  assert.equal(extended.magSize, Math.round(bare.magSize * 1.5), "extmag is +50% capacity");
  assert.ok(scoped.adsZoom > bare.adsZoom, "scope raises ADS zoom");
  // Damage only comes from rarity, never from a muzzle device.
  assert.equal(weaponStats("m4", { muzzle: "suppressor" }).damage, bare.damage);
  assert.equal(weaponStats("m4", { muzzle: "suppressor" }).suppressed, true);
});

test("the strict parser rejects incompatible and unknown loadout data", () => {
  const bad = cloneLoadouts(DEFAULT_LOADOUTS);
  // A 4x optic cannot be mounted on a shotgun.
  bad.loadouts[0].primary = { defId: "m870", attachments: { optic: "scope4x" }, camo: "carbon" };
  const res = parseLoadouts(bad);
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.ok(res.fields.some((f) => f.field.includes("primary.attachments.optic")));
  }

  const unknownWeapon = cloneLoadouts(DEFAULT_LOADOUTS);
  unknownWeapon.loadouts[1].secondary = { defId: "railgun", attachments: {}, camo: "carbon" };
  assert.equal(parseLoadouts(unknownWeapon).ok, false);

  const unknownCamo = cloneLoadouts(DEFAULT_LOADOUTS) as unknown as {
    loadouts: { primary: { camo: string } }[];
    activeIndex: number;
  };
  unknownCamo.loadouts[0].primary.camo = "neon";
  assert.equal(parseLoadouts(unknownCamo).ok, false);

  const wrongCount = cloneLoadouts(DEFAULT_LOADOUTS);
  wrongCount.loadouts.pop();
  assert.equal(parseLoadouts(wrongCount).ok, false);

  const badIndex = cloneLoadouts(DEFAULT_LOADOUTS);
  badIndex.activeIndex = LOADOUT_SLOT_COUNT;
  assert.equal(parseLoadouts(badIndex).ok, false);

  const wrongSlot = cloneLoadouts(DEFAULT_LOADOUTS);
  // `extmag` in the muzzle slot is a mismatch, not a mount.
  wrongSlot.loadouts[0].primary.attachments = { muzzle: "extmag" };
  assert.equal(parseLoadouts(wrongSlot).ok, false);
});

test("the lenient sanitiser always yields a playable set of kits", () => {
  for (const junk of [null, 42, "nope", [], {}, { loadouts: "no" }]) {
    const clean = sanitizeLoadouts(junk);
    assert.equal(clean.loadouts.length, LOADOUT_SLOT_COUNT);
    assert.ok(clean.activeIndex >= 0 && clean.activeIndex < LOADOUT_SLOT_COUNT);
    for (const lo of clean.loadouts) assert.ok(WEAPONS[lo.primary.defId] && WEAPONS[lo.secondary.defId]);
  }
  // An incompatible mod is dropped instead of bricking the kit.
  const dirty = sanitizeLoadouts({
    activeIndex: 99,
    loadouts: DEFAULT_LOADOUTS.loadouts.map((lo, i) =>
      i === 0
        ? { ...lo, primary: { defId: "p9", attachments: { optic: "scope4x" }, camo: "carbon" } }
        : lo,
    ),
  });
  assert.equal(dirty.loadouts[0].primary.attachments.optic, undefined);
  assert.equal(dirty.activeIndex, LOADOUT_SLOT_COUNT - 1);
});

test("finishes unlock by level and locked finishes never leak into a match", () => {
  assert.equal(camoUnlocked("carbon", 1), true);
  assert.equal(camoUnlocked("gold", 1), false);
  assert.equal(camoUnlocked("gold", 6), true);
  assert.equal(camosUnlockedAt(1).some((c) => c.id === "gold"), false);
  assert.ok(camosUnlockedBetween(1, 6).some((c) => c.id === "gold"));

  const loadout = { ...DEFAULT_LOADOUTS.loadouts[0], primary: { ...DEFAULT_LOADOUTS.loadouts[0].primary, camo: "gold" as const } };
  assert.equal(toWeaponInstances(loadout, 1).primary.camo, "carbon", "locked finish falls back");
  assert.equal(toWeaponInstances(loadout, 6).primary.camo, "gold", "unlocked finish applies");
});

test("deploy kit hands over full mags and a modest reserve", () => {
  const kit = toWeaponInstances(DEFAULT_LOADOUTS.loadouts[0], 5);
  assert.equal(kit.primary.magAmmo, weaponStats(kit.primary.defId, kit.primary.attachments).magSize);
  const reserve = startingReserve(kit);
  assert.ok(reserve[WEAPONS[kit.primary.defId].caliber] > 0, "primary reserve exists");
  assert.ok(reserve["9mm"] > 0, "sidearm reserve exists");
  // Loot must still matter: the reserve is a few magazines, not a stockpile.
  const mag = weaponStats(kit.primary.defId, kit.primary.attachments).magSize;
  assert.ok(reserve[WEAPONS[kit.primary.defId].caliber] <= mag * 3);
});

test("switching a weapon prunes mods that no longer fit", () => {
  const configured = toggleAttachment(
    { defId: "svd", attachments: { optic: "scope4x" }, camo: "woodland" },
    "optic",
    "scope4x",
  );
  const asPistol = withWeapon(configured, "p9");
  assert.equal(asPistol.defId, "p9");
  assert.equal(asPistol.attachments.optic, undefined, "scope dropped on a sidearm");
  // Toggling the same mod twice clears it.
  const on = toggleAttachment({ defId: "m4", attachments: {}, camo: "carbon" }, "muzzle", "suppressor");
  assert.equal(on.attachments.muzzle, "suppressor");
  const off = toggleAttachment(on, "muzzle", "suppressor");
  assert.equal(off.attachments.muzzle, undefined);
});

test("loadout equality ignores key order but catches every real change", () => {
  const a = cloneLoadouts(DEFAULT_LOADOUTS);
  const b = cloneLoadouts(DEFAULT_LOADOUTS);
  assert.equal(loadoutsEqual(a, b), true);
  b.activeIndex = 2;
  assert.equal(loadoutsEqual(a, b), false);
  const c = cloneLoadouts(DEFAULT_LOADOUTS);
  c.loadouts[0].primary.camo = "desert";
  assert.equal(loadoutsEqual(a, c), false);
});
