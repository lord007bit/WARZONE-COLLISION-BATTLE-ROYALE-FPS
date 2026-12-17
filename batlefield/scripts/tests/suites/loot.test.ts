// ============================================================
// LOOT — deterministic rolls, the spatial index, crates (task 3.3 index)
// ============================================================
//
// Two things can silently break here: the roll tables (a tier that can hand out
// a legendary off a common crate) and the spatial index that replaced the old
// full scan. Both are checked against a brute-force reference.

import assert from "node:assert/strict";
import * as THREE from "three";
import { LootManager, lootColor, lootLabel, type LootEntity } from "../../../src/game/loot";
import { AMMO_STACK, ATTACHMENTS, WEAPONS } from "../../../src/game/weaponsData";
import { RARITY_COLORS, type LootSpec, type Rarity } from "../../../src/game/types";
import { mulberry32 } from "../../../src/game/utils";
import { suite, section, test } from "../harness";

suite("loot");

const RARITY_STEP: Record<Rarity, number> = {
  common: 0,
  uncommon: 1,
  rare: 2,
  epic: 3,
  legendary: 4,
};
/** Number of pre-installed attachments per rarity, from `rollWeapon`. */
const ATTACHMENTS_PER_RARITY = [0, 1, 1, 2, 3];

function manager(): { loot: LootManager; scene: THREE.Scene } {
  const scene = new THREE.Scene();
  return { loot: new LootManager(scene), scene };
}

const bandage: LootSpec = { kind: "bandage", amount: 1 };

section("weapon rolls");

test("a rolled weapon is always a coherent instance", () => {
  const { loot } = manager();
  const rng = mulberry32(555);
  for (let i = 0; i < 500; i++) {
    const tier = (i % 3) + 1;
    const instance = loot.rollWeapon(rng, tier);
    const def = WEAPONS[instance.defId];
    assert.ok(def, `unknown weapon id ${instance.defId}`);
    assert.ok(instance.rarity in RARITY_STEP, `unknown rarity ${instance.rarity}`);
    assert.equal(instance.magAmmo, def.magSize, `${instance.defId} magazine mismatch`);

    const slots = Object.keys(instance.attachments);
    const budget = ATTACHMENTS_PER_RARITY[RARITY_STEP[instance.rarity]];
    // The roll budget is an upper bound: two rolled attachments can land in the
    // same slot (two optics), and a weapon never mounts two of a kind.
    assert.ok(slots.length <= budget, `${instance.rarity} rolled more than ${budget} attachments`);
    if (budget === 0) assert.equal(slots.length, 0, "a common weapon is bare");
    else assert.ok(slots.length >= 1, `${instance.rarity} must carry at least one attachment`);
    assert.equal(new Set(slots).size, slots.length, "one attachment per slot");
    for (const [slot, id] of Object.entries(instance.attachments)) {
      assert.ok(id, `${instance.defId} has an empty ${slot}`);
      assert.equal(ATTACHMENTS[id!].slot, slot, `${id} is mounted in the wrong slot`);
    }
  }
});

test("crate tiers respect their rarity table", () => {
  const { loot } = manager();
  const rng = mulberry32(1234);
  for (let i = 0; i < 2000; i++) {
    const tier1 = loot.rollWeapon(rng, 1);
    assert.notEqual(tier1.rarity, "legendary", "a tier-1 crate must never be legendary");
    const tier3 = loot.rollWeapon(rng, 3);
    assert.notEqual(tier3.rarity, "common", "a tier-3 crate must never be common");
  }
});

test("the same seed rolls the same weapon twice", () => {
  const { loot } = manager();
  const first = loot.rollWeapon(mulberry32(77), 2);
  const second = loot.rollWeapon(mulberry32(77), 2);
  assert.deepEqual(second, first, "rolls must be reproducible from the seed");
});

section("item rolls");

test("every rolled item is complete and self-consistent", () => {
  const { loot } = manager();
  const rng = mulberry32(31337);
  const kinds = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    const spec = loot.rollItem(rng, (i % 3) + 1);
    kinds.add(spec.kind);
    switch (spec.kind) {
      case "weapon":
        assert.ok(spec.weapon && spec.weapon.defId in WEAPONS);
        break;
      case "ammo":
        assert.ok(spec.caliber, "ammo without a caliber");
        assert.equal(spec.amount, AMMO_STACK[spec.caliber!], `${spec.caliber} stack size`);
        break;
      case "attachment":
        assert.ok(spec.attachmentId, "attachment without an id");
        assert.ok(spec.attachmentId! in ATTACHMENTS, `unknown attachment ${spec.attachmentId}`);
        break;
      default:
        assert.equal(spec.amount, 1, `${spec.kind} should come in singles`);
        break;
    }
  }
  assert.deepEqual(
    [...kinds].sort(),
    ["ammo", "attachment", "bandage", "grenade", "medkit", "plate", "weapon"],
    "every loot kind must be reachable",
  );
});

section("labels and colours");

test("labels name the payload and colours follow the rarity", () => {
  const weapon: LootSpec = {
    kind: "weapon",
    weapon: { defId: "awm", rarity: "legendary", attachments: {}, magAmmo: 5 },
  };
  assert.equal(lootLabel(weapon), WEAPONS.awm.name);
  assert.equal(lootColor(weapon), RARITY_COLORS.legendary);

  const ammo: LootSpec = { kind: "ammo", caliber: "556", amount: 60 };
  assert.match(lootLabel(ammo), /60/);
  assert.match(lootLabel(ammo), /5\.56/);

  const attachment: LootSpec = { kind: "attachment", attachmentId: "scope4x" };
  assert.equal(lootLabel(attachment), ATTACHMENTS.scope4x.name);
  assert.equal(lootLabel({ kind: "plate", amount: 1 }), "ARMOR PLATE");
  assert.equal(lootLabel({ kind: "medkit", amount: 1 }), "MEDKIT");
  assert.equal(lootLabel({ kind: "grenade", amount: 1 }), "FRAG GRENADE");

  for (const spec of [weapon, ammo, attachment, bandage] as LootSpec[]) {
    assert.match(lootColor(spec), /^#[0-9a-f]{6}$/i, `colour for ${spec.kind} is not hex`);
  }
});

section("the spatial index");

test("findNearest agrees with a brute-force scan over random drops", () => {
  const { loot } = manager();
  const rng = mulberry32(2468);
  const dropped: LootEntity[] = [];
  for (let i = 0; i < 200; i++) {
    dropped.push(loot.drop(bandage, (rng() - 0.5) * 300, 0, (rng() - 0.5) * 300));
  }
  assert.equal(loot.index.size, 200);
  assert.equal(loot.items.length, 200);

  // Take every fifth item out of the world, exactly like a player would.
  for (const [index, item] of dropped.entries()) if (index % 5 === 0) loot.take(item);
  assert.equal(loot.index.size, 160);

  for (let i = 0; i < 150; i++) {
    const probe = new THREE.Vector3((rng() - 0.5) * 300, 0, (rng() - 0.5) * 300);
    const range = rng() * 40 + 1;
    let best: LootEntity | null = null;
    let bestDistance = range;
    for (const item of loot.items) {
      if (item.taken) continue;
      const distance = item.pos.distanceTo(probe);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = item;
      }
    }
    const found = loot.findNearest(probe, range);
    assert.equal(found?.id ?? null, best?.id ?? null, `probe ${i} disagreed with the scan`);
  }
});

test("findNearest is 3-D: an item a floor below is never offered", () => {
  const { loot } = manager();
  loot.drop(bandage, 0, 0, 0);
  assert.equal(loot.findNearest(new THREE.Vector3(0, 5, 0), 4), null, "5 m of height is out of a 4 m reach");
  assert.ok(loot.findNearest(new THREE.Vector3(0, 1, 0), 4));
  assert.equal(loot.findNearest(new THREE.Vector3(0, 0, 0), 0), null, "a zero range finds nothing");
});

test("take() removes the item from the index and the scene, and is repeatable", () => {
  const { loot, scene } = manager();
  const item = loot.drop(bandage, 1, 0, 1);
  assert.ok(scene.getObjectById(item.mesh.id) !== undefined, "the mesh is in the scene");
  loot.take(item);
  assert.equal(item.taken, true);
  assert.equal(loot.index.size, 0);
  assert.equal(loot.findNearest(new THREE.Vector3(1, 0, 1), 5), null);
  loot.take(item); // idempotent: the HUD may fire twice
  assert.equal(loot.index.size, 0);
});

test("clear() empties items, crates and the index", () => {
  const { loot } = manager();
  for (let i = 0; i < 20; i++) loot.drop(bandage, i, 0, 0);
  loot.spawnSupplyCrate(10, 10);
  assert.ok(loot.items.length === 20 && loot.crates.length === 1);
  loot.clear();
  assert.equal(loot.items.length, 0);
  assert.equal(loot.crates.length, 0);
  assert.equal(loot.index.size, 0);
  assert.equal(loot.index.stats().cells, 0);
});

section("visibility pass");

test("only items near the camera are animated and visible", () => {
  const { loot } = manager();
  const near = loot.drop(bandage, 0, 0, 0);
  const far = loot.drop(bandage, 500, 0, 500);
  loot.update(1 / 60, new THREE.Vector3(0, 0, 0));
  assert.equal(near.mesh.visible, true, "a nearby item stays visible");
  assert.equal(far.mesh.visible, false, "a distant item is hidden");
  const bobbed = near.mesh.position.y;
  loot.update(1 / 60, new THREE.Vector3(0, 0, 0));
  assert.notEqual(near.mesh.position.y, bobbed, "visible items bob");

  // Walking back to the far item makes it visible again.
  loot.update(1 / 60, new THREE.Vector3(500, 0, 500));
  assert.equal(far.mesh.visible, true);
});

section("supply crates");

test("a crate falls, lands on the terrain and can be looted", () => {
  const { loot } = manager();
  const crate = loot.spawnSupplyCrate(0, 0, 160);
  assert.equal(crate.state, "falling");
  assert.equal(crate.chute.visible, true);
  assert.equal(loot.findCrate(new THREE.Vector3(0, 0, 0), 10), null, "a falling crate is not lootable");

  for (let i = 0; i < 1200 && crate.state === "falling"; i++) loot.update(0.05);
  assert.equal(crate.state, "landed");
  assert.equal(crate.chute.visible, false, "the chute is dropped on landing");
  assert.ok(crate.pos.y < 160);
  assert.equal(loot.activeCrates().length, 1);
  assert.ok(loot.findCrate(new THREE.Vector3(crate.pos.x, crate.pos.y, crate.pos.z), 3), "now it is lootable");

  const { weapon } = loot.lootCrateContents(crate);
  assert.equal(crate.state, "looted");
  assert.equal(loot.activeCrates().length, 0, "a looted crate leaves the active list");
  assert.equal(weapon.rarity, "legendary");
  assert.ok(weapon.defId in WEAPONS);
  assert.equal(weapon.magAmmo, WEAPONS[weapon.defId].magSize);
});
