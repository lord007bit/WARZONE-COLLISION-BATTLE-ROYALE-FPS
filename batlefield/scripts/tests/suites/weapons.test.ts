// ============================================================
// WEAPONS — the stat table, attachments, optics and camos
// ============================================================
//
// `weaponsData.ts` is pure data plus a handful of pure helpers, and almost
// every balance bug in the old build was a typo in this table (a 0 rpm, an
// empty magazine, a rarity bonus that went *down*). These checks are cheap and
// catch exactly that class of mistake.

import assert from "node:assert/strict";
import {
  AMMO_STACK,
  ATTACHMENTS,
  ATTACHMENT_CLASSES,
  ATTACH_POOL,
  ATTACH_SLOTS,
  CALIBER_NAMES,
  CAMOS,
  CAMO_IDS,
  CLASS_LABELS,
  CLASS_ORDER,
  DEFAULT_CAMO,
  LOOT_WEAPON_POOL,
  WEAPONS,
  WEAPON_IDS,
  attachmentFits,
  attachmentSlot,
  camoDef,
  camosUnlockedAt,
  compatibleAttachments,
  magSizeWith,
  opticZoom,
  rarityDmgMult,
} from "../../../src/game/weaponsData";
import { RARITY_ORDER } from "../../../src/game/types";
import { suite, section, test } from "../harness";

suite("weapons");

const defs = Object.values(WEAPONS);

section("table integrity");

test("every weapon is internally consistent", () => {
  assert.ok(defs.length >= 9, `only ${defs.length} weapons defined`);
  for (const def of defs) {
    assert.equal(WEAPONS[def.id], def, `${def.id} is keyed by the wrong id`);
    assert.ok(def.name.length > 0, `${def.id} has no name`);
    assert.ok(def.damage > 0, `${def.id} damage ${def.damage}`);
    assert.ok(def.headMult >= 1, `${def.id} headMult ${def.headMult}`);
    assert.ok(def.rpm > 0, `${def.id} rpm ${def.rpm}`);
    assert.ok(def.magSize > 0, `${def.id} magSize ${def.magSize}`);
    assert.ok(def.reloadTime > 0, `${def.id} reloadTime ${def.reloadTime}`);
    assert.ok(def.pellets >= 1, `${def.id} pellets ${def.pellets}`);
    assert.ok(def.spreadHip > 0 && def.spreadAds > 0, `${def.id} spread must be positive`);
    assert.ok(def.spreadAds <= def.spreadHip, `${def.id} ADS must be at least as tight as hip`);
    assert.ok(def.zoom >= 1, `${def.id} zoom ${def.zoom}`);
    assert.ok(def.bulletSpeed > 0, `${def.id} bulletSpeed ${def.bulletSpeed}`);
    assert.ok(def.range[0] < def.range[1], `${def.id} falloff range is inverted`);
    assert.ok(def.minDmgMult > 0 && def.minDmgMult <= 1, `${def.id} minDmgMult ${def.minDmgMult}`);
  }
});

test("shotguns fire pellets, everything else fires one bullet", () => {
  for (const def of defs) {
    if (def.cls === "shotgun") assert.ok(def.pellets > 1, `${def.id} is a shotgun with ${def.pellets} pellet`);
    else assert.equal(def.pellets, 1, `${def.id} (${def.cls}) should fire a single bullet`);
  }
});

test("classes and calibers are complete on both sides", () => {
  assert.deepEqual([...CLASS_ORDER].sort(), ["ar", "dmr", "lmg", "pistol", "shotgun", "smg", "sniper"]);
  for (const cls of CLASS_ORDER) {
    assert.ok(defs.some((d) => d.cls === cls), `no weapon of class ${cls}`);
    assert.ok(CLASS_LABELS[cls].length > 0);
  }
  for (const def of defs) {
    assert.ok(CLASS_ORDER.includes(def.cls), `${def.id} has unknown class ${def.cls}`);
    assert.ok(AMMO_STACK[def.caliber] > 0, `${def.id} caliber ${def.caliber} has no ammo stack`);
    assert.ok(CALIBER_NAMES[def.caliber]?.length > 0, `${def.id} caliber ${def.caliber} has no label`);
  }
  assert.ok(WEAPON_IDS.length === defs.length);
});

section("rarity and magazine helpers");

test("rarity never lowers damage", () => {
  for (const def of defs) {
    assert.equal(def.rarityDmgBonus.length, RARITY_ORDER.length, `${def.id} rarity table has the wrong length`);
    assert.equal(rarityDmgMult("common", def), 1, `${def.id} common must be the baseline`);
    for (let i = 1; i < RARITY_ORDER.length; i++) {
      const previous = rarityDmgMult(RARITY_ORDER[i - 1], def);
      const current = rarityDmgMult(RARITY_ORDER[i], def);
      assert.ok(current >= previous, `${def.id} rarity ${RARITY_ORDER[i]} is weaker than ${RARITY_ORDER[i - 1]}`);
    }
    assert.ok(rarityDmgMult("legendary", def) > 1, `${def.id} legendary must add damage`);
  }
});

test("extended magazines round up to half again", () => {
  for (const def of defs) {
    assert.equal(magSizeWith(def), def.magSize, `${def.id} default magazine changed`);
    assert.equal(magSizeWith(def, "extmag"), Math.round(def.magSize * 1.5), `${def.id} extmag size`);
    assert.equal(magSizeWith(def, "quickdraw"), def.magSize, `${def.id} non-mag attachment changed capacity`);
  }
});

test("optic zoom is a strict ladder and unknown optics are x1", () => {
  assert.equal(opticZoom(), 1);
  assert.equal(opticZoom("reflex"), 1.25);
  assert.equal(opticZoom("holo2x"), 2);
  assert.equal(opticZoom("scope4x"), 4);
  assert.equal(opticZoom("nonsense"), 1);
  assert.ok(opticZoom("reflex") < opticZoom("holo2x"));
  assert.ok(opticZoom("holo2x") < opticZoom("scope4x"));
});

section("attachments");

test("every attachment has a slot and appears in exactly one slot group", () => {
  assert.equal(ATTACH_SLOTS.length, 4);
  for (const [id, def] of Object.entries(ATTACHMENTS)) {
    assert.equal(def.id, id);
    assert.ok(def.name.length > 0, `${id} has no name`);
    assert.equal(attachmentSlot(id), def.slot, `${id} slot mismatch`);
    assert.ok(ATTACH_SLOTS.some((s) => s.slot === def.slot), `${id} slot is not offered`);
  }
  assert.equal(attachmentSlot("not-an-attachment"), null);
  assert.ok(ATTACH_POOL.every((id) => id in ATTACHMENTS));
});

test("attachmentFits follows the class table", () => {
  for (const cls of CLASS_ORDER) {
    for (const id of ATTACH_POOL) {
      assert.equal(
        attachmentFits(cls, id),
        (ATTACHMENT_CLASSES[id] ?? []).includes(cls),
        `${id} on ${cls} disagrees with ATTACHMENT_CLASSES`,
      );
    }
    const compatible = compatibleAttachments(cls);
    assert.ok(compatible.length > 0, `${cls} has no compatible attachments`);
    assert.ok(compatible.every((a) => attachmentFits(cls, a.id)));
  }
  assert.equal(attachmentFits("ar", "not-an-attachment"), false);
});

section("camos");

test("camo ids are unique, defaults resolve and unlocks are ordered", () => {
  assert.equal(new Set(CAMO_IDS).size, CAMO_IDS.length);
  assert.ok(CAMO_IDS.includes(DEFAULT_CAMO));
  assert.equal(camoDef(DEFAULT_CAMO).id, DEFAULT_CAMO);
  assert.equal(camoDef("not-a-camo").id, CAMO_IDS[0], "an unknown camo falls back to the first");
  assert.equal(camoDef(undefined).id, CAMO_IDS[0]);

  for (const camo of CAMOS) {
    assert.ok(camo.unlockLevel >= 1, `${camo.id} unlock level ${camo.unlockLevel}`);
    assert.match(camo.primary, /^#[0-9a-f]{6}$/i, `${camo.id} primary is not a hex colour`);
    assert.match(camo.secondary, /^#[0-9a-f]{6}$/i);
    assert.match(camo.accent, /^#[0-9a-f]{6}$/i);
    assert.ok(camo.metallic >= 0 && camo.metallic <= 1);
    assert.ok(camo.roughness >= 0 && camo.roughness <= 1);
  }

  assert.equal(camosUnlockedAt(0).length, 0, "level 0 unlocks nothing");
  const levelOne = camosUnlockedAt(1).map((c) => c.id);
  assert.ok(levelOne.includes(DEFAULT_CAMO));
  assert.ok(camosUnlockedAt(999).length === CAMOS.length, "a max level unlocks everything");
  for (const level of [1, 2, 4, 6, 7]) {
    const unlocked = camosUnlockedAt(level);
    assert.ok(unlocked.every((c) => c.unlockLevel <= level));
    assert.equal(
      unlocked.length,
      CAMOS.filter((c) => c.unlockLevel <= level).length,
      `unlock list at level ${level} is inconsistent`,
    );
  }
});

section("loot pool");

test("the loot pool only names real weapons and every weight is positive", () => {
  assert.ok(LOOT_WEAPON_POOL.length > 0);
  const seen = new Set<string>();
  for (const entry of LOOT_WEAPON_POOL) {
    assert.ok(entry.id in WEAPONS, `loot pool references unknown weapon ${entry.id}`);
    assert.ok(entry.w > 0, `${entry.id} has weight ${entry.w}`);
    assert.ok(!seen.has(entry.id), `${entry.id} is listed twice`);
    seen.add(entry.id);
  }
});
