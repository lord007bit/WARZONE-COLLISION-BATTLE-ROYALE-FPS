// ============================================================
// BOATS — the coastal patrol boat (task 5J)
// ============================================================
//
// A boat is not a car with a different mesh, and this suite pins the four things
// that make the difference:
//
//   • **water only** — a dock that is not deep enough is refused, and a hull
//     driven at the beach stops in the water instead of parking on the sand;
//   • **never still** — buoyancy moves the hull even at rest, and every number
//     stays finite;
//   • **a wake** — the ribbon samples the stern, fades on a timer and is one draw;
//   • **a gun** — 420 rpm from the pintle seat only, refused when wrecked.

import assert from "node:assert/strict";
import * as THREE from "three";
import { BOAT, Boat, BoatManager, type VehicleLikeWorld } from "../../../src/game/boats";
import { WakeTrail } from "../../../src/game/water";
import { WATER_Y, terrainHeight } from "../../../src/game/world";
import { DEFAULT_KEYBINDS } from "../../../src/lib/keybinds";
import { mulberry32 } from "../../../src/game/utils";
import { suite, section, test } from "../harness";

suite("boats");

const openWater: VehicleLikeWorld = {
  colliders: [],
  collidersNear: () => [],
};

/** The four docks the world ships, kept in step with `world.ts`. */
const DOCKS = [
  { x: -520, z: 120, rot: 1.2 },
  { x: -120, z: 520, rot: 3.4 },
  { x: 100, z: -540, rot: 0.4 },
  { x: 540, z: -120, rot: 2.3 },
];

function input(keys: string[]) {
  return {
    keys: new Set(keys),
    lmb: false,
    rmb: false,
    lookDX: 0,
    lookDY: 0,
    wheel: 0,
    justPressed: new Set<string>(),
  };
}

section("the class");

test("the patrol boat carries the brief's numbers", () => {
  assert.equal(BOAT.maxSpeed, 19);
  assert.equal(BOAT.seats, 3);
  assert.equal(BOAT.gun.rpm, 420);
  assert.equal(BOAT.hp, 320);
  assert.ok(BOAT.draft > 0 && BOAT.draft < 1, "the draft must be a wading depth, not a keel");
});

test("every shipped dock is in water deep enough to float", () => {
  for (const dock of DOCKS) {
    const depth = WATER_Y - terrainHeight(dock.x, dock.z);
    assert.ok(depth > BOAT.draft, `dock ${dock.x},${dock.z} is only ${depth.toFixed(2)} m deep`);
  }
});

section("spawning");

test("the manager refuses a beach and spawns the four docks", () => {
  const scene = new THREE.Scene();
  const manager = new BoatManager(scene);
  const refused = manager.spawnAll([...DOCKS, { x: 0, z: 0, rot: 0 }]);
  assert.equal(refused, 1, "the inland spawn was accepted");
  assert.equal(manager.boats.length, DOCKS.length);
  assert.equal(scene.children.length, DOCKS.length * 2, "each hull should add a hull and a wake");
  for (const boat of manager.boats) {
    assert.ok(terrainHeight(boat.pos.x, boat.pos.z) < WATER_Y, "a boat spawned on land");
    assert.ok(Math.abs(boat.pos.y - WATER_Y) < 0.2);
  }
  manager.clear();
  assert.equal(manager.boats.length, 0);
  assert.equal(scene.children.length, 0, "clear() left geometry in the scene");
});

section("handling");

test("the hull drives, and every frame time stays finite", () => {
  // Heading -π/2 points out of the bay, so this is pure open-water handling.
  const boat = new Boat(-520, 120, -Math.PI / 2);
  boat.enter(0);
  for (const dt of [0.016, 0.02, 0.033, 0.05]) {
    for (let i = 0; i < 90; i += 1) boat.update(dt, input(["KeyW"]), openWater, DEFAULT_KEYBINDS);
    assert.ok(Number.isFinite(boat.pos.x) && Number.isFinite(boat.pos.y) && Number.isFinite(boat.pos.z), `pos @${dt}`);
    assert.ok(Number.isFinite(boat.speed) && Number.isFinite(boat.heading), `state @${dt}`);
    assert.ok(Number.isFinite(boat.velocity.x) && Number.isFinite(boat.velocity.y), `velocity @${dt}`);
  }
  assert.ok(boat.speed > 5, `the boat only reached ${boat.speed.toFixed(1)} m/s`);
  boat.update(0, input(["KeyW"]), openWater);
  boat.update(-1, input(["KeyW"]), openWater);
  assert.ok(Number.isFinite(boat.pos.x));
  boat.dispose();
});

test("buoyancy keeps the hull on the waterline and never still", () => {
  const boat = new Boat(-520, 120, 0);
  const heights: number[] = [];
  for (let i = 0; i < 240; i += 1) {
    boat.update(1 / 60, null, openWater);
    heights.push(boat.pos.y);
    assert.ok(Number.isFinite(boat.pos.y));
  }
  const min = Math.min(...heights);
  const max = Math.max(...heights);
  assert.ok(max - min > 0.02, `the hull never moved (${(max - min).toFixed(3)} m)`);
  assert.ok(min > WATER_Y - 0.3 && max < WATER_Y + 0.3, `bob left the waterline: ${min.toFixed(2)}..${max.toFixed(2)}`);
  boat.dispose();
});

test("the beach is a wall: driving at the shore never puts the hull on land", () => {
  // Start in the bay west of the island and drive east, straight at the coast.
  const boat = new Boat(-520, 120, Math.PI / 2);
  boat.enter(0);
  let sawAground = false;
  for (let i = 0; i < 60 * 40; i += 1) {
    boat.update(1 / 60, input(["KeyW"]), openWater);
    const depth = WATER_Y - terrainHeight(boat.pos.x, boat.pos.z);
    assert.ok(depth > BOAT.draft - 0.05, `the hull beached at ${boat.pos.x.toFixed(1)},${boat.pos.z.toFixed(1)} (depth ${depth.toFixed(2)})`);
    if (boat.aground) sawAground = true;
  }
  assert.ok(sawAground, "the hull never noticed the shore");
  boat.dispose();
});

section("wake");

test("the ribbon lays samples, fades them and leaves one draw call", () => {
  const wake = new WakeTrail(24, 3);
  for (let i = 0; i < 40; i += 1) {
    wake.push(i * 1.5, 0, Math.PI / 2, 12);
    wake.update(1 / 30);
  }
  assert.ok(wake.size > 0 && wake.size <= 24, `ribbon holds ${wake.size} samples`);
  assert.ok(wake.laidTotal >= wake.size);
  const draw = wake.mesh.geometry.drawRange.count;
  assert.ok(draw > 0, "the ribbon is not drawn");
  assert.ok(draw <= (24 - 1) * 6, "the ribbon draws past its buffer");
  // Two seconds of nothing: the older half should have faded away.
  for (let i = 0; i < 150; i += 1) wake.update(1 / 30);
  assert.equal(wake.size, 0, "samples never expired");
  assert.equal(wake.mesh.geometry.drawRange.count, 0);
  wake.dispose();
  assert.equal(wake.mesh.parent, null);
});

test("a moving boat leaves a wake and a moored one does not", () => {
  const scene = new THREE.Scene();
  const boat = new Boat(-520, 120, 0);
  scene.add(boat.mesh);
  scene.add(boat.wake.mesh);
  boat.enter(0);
  for (let i = 0; i < 120; i += 1) boat.update(1 / 60, null, openWater);
  assert.equal(boat.wake.laidTotal, 0, "a moored boat laid a wake");
  for (let i = 0; i < 240; i += 1) boat.update(1 / 60, input(["KeyW"]), openWater);
  assert.ok(boat.wake.laidTotal > 5, `a moving boat laid ${boat.wake.laidTotal} samples`);
  assert.ok(boat.wake.size > 0);
  boat.dispose();
  assert.equal(scene.children.length, 0, "dispose left the hull or its wake in the scene");
});

section("seats and the pintle gun");

test("three seats, gunner only, 420 rpm and nothing from a wreck", () => {
  const boat = new Boat(-520, 120, 0);
  assert.equal(boat.enter(0), true);
  assert.equal(boat.driven, true);
  assert.equal(boat.onGun, false);
  assert.equal(boat.stepGun(1 / 60, true), 0, "the helm fired the gun");
  assert.equal(boat.cycleSeat(), 1);
  assert.equal(boat.onGun, false);
  assert.equal(boat.cycleSeat(), 2);
  assert.equal(boat.onGun, true);
  let shots = 0;
  for (let i = 0; i < 60; i += 1) shots += boat.stepGun(1 / 60, true);
  assert.ok(shots >= 6 && shots <= 8, `420 rpm gave ${shots} rounds in a second`);
  const seat = boat.seatWorld(new THREE.Vector3());
  assert.ok(Number.isFinite(seat.x) && Number.isFinite(seat.y) && Number.isFinite(seat.z));
  boat.damage(1e6);
  assert.equal(boat.dead, true);
  assert.ok(boat.fuse > 0 && boat.fuse <= 0.9);
  assert.equal(boat.enter(0), false, "a wreck accepted a helm");
  assert.equal(boat.onGun, false);
  assert.equal(boat.stepGun(1 / 60, true), 0);
  let detonated = 0;
  for (let i = 0; i < 70; i += 1) {
    boat.update(1 / 60, null, openWater);
    if (boat.events.detonated) detonated += 1;
  }
  assert.equal(detonated, 1, `the wreck detonated ${detonated} times`);
  boat.dispose();
});

test("cycling seats wraps, and leaving clears the seat", () => {
  const boat = new Boat(-520, 120, 0);
  boat.enter(2);
  assert.equal(boat.cycleSeat(), 0);
  assert.equal(boat.cycleSeat(), 1);
  boat.leave();
  assert.equal(boat.occupied, false);
  assert.equal(boat.seat, -1);
  assert.equal(boat.cycleSeat(), -1);
  boat.dispose();
});

section("determinism");

test("the same helm inputs sail the same line", () => {
  const sail = (seed: number): number[] => {
    const rng = mulberry32(seed);
    const boat = new Boat(-520, 120, 0);
    boat.enter(0);
    const out: number[] = [];
    for (let i = 0; i < 600; i += 1) {
      const keys = ["KeyW"];
      if (rng() < 0.4) keys.push("KeyA");
      boat.update(1 / 60, input(keys), openWater);
      out.push(boat.pos.x, boat.pos.z, boat.speed, boat.heading);
    }
    boat.dispose();
    return out;
  };
  assert.deepEqual(sail(3), sail(3));
  assert.notDeepEqual(sail(3), sail(4));
});
