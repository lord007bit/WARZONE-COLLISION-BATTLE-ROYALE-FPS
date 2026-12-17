// ============================================================
// INTERIORS — doors, glass, ladders, chests and the barrel chain (task 5H)
// ============================================================
//
// The whole point of these rules is that they are *safe*: a door that cannot
// pin a player, a window that takes three stages to break, a ladder that hands
// the player back to 5B's movement, a chest that stops humming once it is
// looted, and a barrel chain that can never run away with a district.

import assert from "node:assert/strict";
import * as THREE from "three";
import {
  BARREL,
  CHEST,
  DOOR,
  GLASS,
  LADDER,
  InteriorSet,
  chainDamage,
  chainRadius,
  chestHumAt,
  createChest,
  createDoor,
  createGlass,
  createLadder,
  damageGlass,
  doorBlocks,
  doorGap,
  doorPassable,
  glassBlocks,
  glassStageFor,
  ladderReach,
  openChest,
  planChain,
  requestDoor,
  stepChest,
  stepDoor,
  stepLadder,
  stepShards,
  type BarrelNode,
} from "../../../src/game/interiors";
import type { SurfaceName } from "../../../src/game/materials";
import type { SceneBuilder } from "../../../src/game/props";
import { suite, section, test } from "../harness";

suite("interiors");

function fakeBuilder(): SceneBuilder {
  const cache = new Map<string, THREE.Material>();
  return {
    box() {},
    add() {},
    collider() {},
    material(name: SurfaceName, scale = 1, tint?: number) {
      const key = `${name}|${scale}|${tint ?? 0}`;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const made = new THREE.MeshStandardMaterial();
      cache.set(key, made);
      return made;
    },
  };
}

section("doors");

test("a door swings between closed and open and never overshoots", () => {
  let door = createDoor();
  assert.equal(doorBlocks(door), true, "a closed door blocks");
  door = requestDoor(door, "open");
  assert.equal(door.target, DOOR.openAngle);
  let opened = false;
  for (let i = 0; i < 120; i += 1) {
    const step = stepDoor(door, 1 / 60);
    door = step.state;
    assert.ok(door.angle >= 0 && door.angle <= DOOR.openAngle, `angle ${door.angle}`);
    if (step.event === "opened") opened = true;
  }
  assert.equal(opened, true, "the door never reported opening");
  assert.equal(doorBlocks(door), false);
  assert.equal(doorPassable(door), true);

  // Closing again restores the block.
  door = requestDoor(door, "toggle");
  for (let i = 0; i < 120; i += 1) door = stepDoor(door, 1 / 60).state;
  assert.equal(door.angle, 0);
  assert.equal(doorBlocks(door), true);
});

test("an open door always leaves a player-sized gap (non-trapping)", () => {
  for (let i = 0; i <= 20; i += 1) {
    const angle = (i / 20) * DOOR.openAngle;
    const door = { ...createDoor(), angle, target: angle };
    const gap = doorGap(door);
    assert.ok(gap >= 0 && gap <= DOOR.width + 1e-9, `gap ${gap}`);
    if (!doorBlocks(door)) {
      // Past the block angle the gap is a walkway, not a slot.
      assert.ok(gap >= DOOR.clearance, `angle ${angle.toFixed(2)} gives only ${gap.toFixed(2)} m`);
      assert.equal(doorPassable(door), true);
    }
  }
  // A kicked door opens at least as far as a normal one and reports the slam.
  let kicked = requestDoor(createDoor(), "kick");
  assert.equal(kicked.open, true);
  assert.ok(kicked.slam > 0);
  let slam = false;
  for (let i = 0; i < 30; i += 1) {
    const step = stepDoor(kicked, 1 / 60);
    kicked = step.state;
    if (step.event === "slammed") slam = true;
  }
  assert.equal(slam, true, "the kick never settled");
});

section("glass");

test("glass takes three stages and only then spawns shards", () => {
  let pane = createGlass();
  assert.equal(glassBlocks(pane), true);
  const stages: number[] = [];
  // 45 damage leaves 55 hp: still up, but cracked.
  pane = damageGlass(pane, 45).state;
  stages.push(pane.stage);
  assert.equal(pane.stage, glassStageFor(pane.hp));
  assert.equal(pane.shards, 0, "a cracked pane must not shatter");
  pane = damageGlass(pane, 35).state;
  stages.push(pane.stage);
  const hit = damageGlass(pane, 30);
  pane = hit.state;
  stages.push(pane.stage);
  assert.deepEqual(stages, [1, 2, 3], `stages ${stages.join(",")}`);
  assert.equal(hit.broke, true);
  assert.equal(hit.shards, GLASS.shards);
  assert.equal(glassBlocks(pane), false, "a broken pane must not block bullets");
  // Shards are pooled: they live, then they vanish.
  pane = stepShards(pane, 0.5);
  assert.ok(pane.shards > 0);
  // `stepShards` clamps a single step to 0.1 s, so ageing out takes a loop.
  for (let i = 0; i < Math.ceil(GLASS.shardLife / 0.1) + 1; i += 1) pane = stepShards(pane, 0.1);
  assert.equal(pane.shards, 0);
  // Overkill is fine; the stage floor is 3.
  const over = damageGlass(createGlass(), 10_000);
  assert.equal(over.stage, 3);
  assert.equal(over.broke, true);
});

section("ladders");

test("a ladder climbs to the top, hands control back and releases", () => {
  let ladder = createLadder(5, 9);
  assert.equal(ladder.y, 5);
  let done = false;
  for (let i = 0; i < 200; i += 1) {
    const step = stepLadder(ladder, 1 / 60, true, false);
    ladder = step.state;
    assert.ok(ladder.y >= 5 && ladder.y <= 9 + LADDER.topExit + 1e-9, `y ${ladder.y}`);
    if (step.finished) {
      done = true;
      break;
    }
  }
  assert.equal(done, true, "the ladder never reached the top");
  assert.ok(ladder.y >= 9 + LADDER.topExit - 1e-6);
  // Letting go leaves the state where it is.
  const idle = stepLadder(ladder, 1 / 60, false, false);
  assert.equal(idle.state.climbing, false);
  assert.equal(idle.y, ladder.y);
  // Reach: within 1.45 m of the rails, not from across the yard.
  assert.equal(ladderReach(ladder, 0, 0, 1, 0), true);
  assert.equal(ladderReach(ladder, 0, 0, 4, 0), false);
  // Climbing down returns to the base.
  let down = ladder;
  for (let i = 0; i < 400; i += 1) down = stepLadder(down, 1 / 60, false, true).state;
  assert.equal(down.y, 5);
});

section("chests");

test("a chest hums, opens its lid and goes quiet", () => {
  let chest = createChest();
  assert.ok(chestHumAt(chest, 1) > 0, "a closed chest must hum when you are near it");
  assert.ok(chestHumAt(chest, 0.5) > chestHumAt(chest, 4), "the hum must fall off with distance");
  assert.equal(chestHumAt(chest, CHEST.humRange + 1), 0);
  const first = openChest(chest);
  assert.equal(first.alreadyOpen, false);
  chest = first.state;
  for (let i = 0; i < 60; i += 1) chest = stepChest(chest, 1 / 60);
  assert.equal(chest.lid, 1, "the lid never finished opening");
  assert.ok(chest.hum < 0.05, `an open chest still hums (${chest.hum})`);
  assert.equal(openChest(chest).alreadyOpen, true);
  assert.equal(chestHumAt(chest, 0.1), 0);
});

section("barrel chain reaction");

test("a chain is nearest-first and capped at three hops", () => {
  const nodes: BarrelNode[] = [
    { id: "a", x: 3, z: 0, alive: true },
    { id: "b", x: 6, z: 0, alive: true },
    { id: "c", x: 9, z: 0, alive: true },
    { id: "d", x: 12, z: 0, alive: true },
    { id: "e", x: 40, z: 0, alive: true },
    { id: "dead", x: 1, z: 0, alive: false },
  ];
  const plan = planChain({ x: 0, z: 0 }, nodes);
  assert.equal(plan.hops, BARREL.maxHops, `planned ${plan.hops} hops`);
  assert.deepEqual(plan.order.map((n) => n.id), ["a", "b", "c"]);
  // Out of range barrels never join, and a custom cap is honoured.
  assert.equal(plan.order.some((n) => n.id === "e"), false);
  assert.equal(planChain({ x: 0, z: 0 }, nodes, 1).hops, 1);
  assert.equal(planChain({ x: 0, z: 0 }, nodes, 9).hops, BARREL.maxHops, "the cap is hard");
  // Damage and radius fall off monotonically, never below zero.
  for (let hop = 0; hop < 5; hop += 1) {
    assert.ok(chainDamage(hop) > 0 && chainDamage(hop) <= BARREL.damage);
    assert.ok(chainRadius(hop) > 0 && chainRadius(hop) <= BARREL.radius);
    if (hop > 0) {
      assert.ok(chainDamage(hop) < chainDamage(hop - 1));
      assert.ok(chainRadius(hop) < chainRadius(hop - 1));
    }
  }
});

section("the scene kit");

test("the kit builds at every site and its pieces are wired", () => {
  const kit = new InteriorSet(fakeBuilder(), () => 0);
  assert.equal(kit.doors.length, 6, "one working door per site");
  assert.equal(kit.chests.length, 6);
  assert.equal(kit.ladders.length, 6);
  assert.equal(kit.glass.length, 6);
  assert.equal(kit.group.children.length, kit.doors.length + kit.chests.length + kit.glass.length * 3);

  // The interact prompt finds the door, opens it, and reports the new state.
  const door = kit.doors[0];
  const near = kit.nearest(door.x, door.y + 1, door.z, 2.6);
  assert.ok(near !== null && near.kind === "door");
  assert.match(near.prompt, /OPEN DOOR/);
  kit.actDoor(0, "toggle");
  for (let i = 0; i < 90; i += 1) kit.update(1 / 60);
  assert.equal(door.state.open, true);
  assert.ok(door.state.angle > DOOR.blockAngle);
  assert.equal(doorPassable(door.state), true);
  // The leaf mesh follows the hinge angle.
  assert.ok(Math.abs(door.mesh.rotation.y - (door.ry + door.state.angle * door.state.hinge)) < 1e-6);

  // A chest can be searched once.
  const searched = kit.searchChest(0);
  assert.equal(searched.opened, true);
  for (let i = 0; i < 40; i += 1) kit.update(1 / 60);
  assert.ok(kit.chests[0].lid.rotation.x <= 0);
  assert.equal(kit.searchChest(0).opened, false);

  // Glass breaks in three hits and hides its panes.
  const pane = kit.glass[0];
  assert.equal(kit.breakGlass(0, 45).stage, 1);
  assert.equal(pane.frames[0].visible, true);
  assert.equal(kit.breakGlass(0, 40).stage, 2);
  const final = kit.breakGlass(0, 60);
  assert.equal(final.stage, 3);
  assert.equal(final.shards, GLASS.shards);
  assert.equal(pane.frames[0].visible, false);
  assert.equal(pane.shards.count, GLASS.shards);
  kit.update(1 / 60, new THREE.Vector3(pane.x, 2, pane.z));

  // Out-of-range indices are a no-op, not a crash.
  assert.equal(kit.actDoor(99, "open"), null);
  assert.deepEqual(kit.searchChest(99), { opened: false, hum: 0 });

  kit.dispose();
  assert.equal(kit.group.children.length, 0);
});
