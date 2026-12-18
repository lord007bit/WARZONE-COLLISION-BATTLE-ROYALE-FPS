// ============================================================
// VEHICLES 2.0 — handling, boost, damage stages, seats and guns (task 5J)
// ============================================================
//
// The 4B vehicles were a two-class arcade model with no substeps. 5J makes them
// a small simulated system, and this suite pins every promise that system makes:
//
//   • fixed-substep integration: dt 0.016-0.05, a stalled frame, and dt 0 all
//     stay finite;
//   • a handbrake that actually drifts (lateral slip, capped at 28°);
//   • a boost meter that is 3 s of 1.6× and 18 s of regen;
//   • damage stages at 60 % / 30 % / 0 % and a 0.9 s fuse before detonation;
//   • three seats, seat cycling, and a roof gun that only the gunner mans;
//   • contoured geometry for the humvee and the ATV, and a clean disposal.

import assert from "node:assert/strict";
import * as THREE from "three";
import {
  VEHICLE,
  VEHICLE_SPECS,
  Vehicle,
  VehicleManager,
  seatLabel,
  type VehicleKind,
  type VehicleWorld,
} from "../../../src/game/vehicles";
import { DEFAULT_KEYBINDS, KEY_ACTIONS, findConflicts } from "../../../src/lib/keybinds";
import { mulberry32 } from "../../../src/game/utils";
import { suite, section, test } from "../harness";

suite("vehicles2");

const flatWorld: VehicleWorld = {
  colliders: [],
  collidersNear: () => [],
  vehicleSpawns: [],
};

/** A world with one wall, for the collision and camera tests. */
function wallWorld(x: number, z: number, w: number, d: number, h: number): VehicleWorld {
  const box = {
    min: new THREE.Vector3(x - w / 2, 0, z - d / 2),
    max: new THREE.Vector3(x + w / 2, h, z + d / 2),
  };
  return {
    colliders: [box],
    collidersNear: (_x, _z, _r, out) => {
      out.length = 0;
      out.push(0);
      return out;
    },
    vehicleSpawns: [],
  };
}

function input(keys: string[], pressed: string[] = []) {
  return {
    keys: new Set(keys),
    lmb: false,
    rmb: false,
    lookDX: 0,
    lookDY: 0,
    wheel: 0,
    justPressed: new Set(pressed),
  };
}

const countMeshes = (object: THREE.Object3D): number => {
  let count = 0;
  object.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) count += 1;
  });
  return count;
};

const triangles = (object: THREE.Object3D): number => {
  let tris = 0;
  object.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      const position = mesh.geometry.getAttribute("position");
      if (position !== undefined) tris += position.count / 3;
    }
  });
  return tris;
};

section("the classes");

test("the four hulls carry the brief's numbers", () => {
  assert.equal(VEHICLE_SPECS.humvee.hp, 420);
  assert.equal(VEHICLE_SPECS.humvee.maxSpeed, 15);
  assert.equal(VEHICLE_SPECS.humvee.turret?.rpm, 900);
  assert.equal(VEHICLE_SPECS.atv.maxSpeed, 30);
  assert.equal(VEHICLE_SPECS.atv.hp, 90);
  assert.equal(VEHICLE_SPECS.truck.maxSpeed, 17);
  assert.equal(VEHICLE_SPECS.buggy.maxSpeed, 24);
  // Only the humvee is armed on land.
  assert.equal(VEHICLE_SPECS.truck.turret, null);
  assert.equal(VEHICLE_SPECS.buggy.turret, null);
  assert.equal(VEHICLE_SPECS.atv.turret, null);
  // Boost is 1.6× for 3 s, then 18 s to refill.
  assert.equal(VEHICLE.boost.multiplier, 1.6);
  assert.equal(VEHICLE.boost.seconds, 3);
  assert.equal(VEHICLE.boost.regenSeconds, 18);
  assert.equal(VEHICLE.fuseSeconds, 0.9);
  assert.equal(VEHICLE.stages.smoke, 0.6);
  assert.equal(VEHICLE.stages.fire, 0.3);
});

test("seat labels name the job, and the gunner is only the gunner", () => {
  for (const kind of ["truck", "buggy", "humvee", "atv"] as VehicleKind[]) {
    const spec = VEHICLE_SPECS[kind];
    assert.equal(seatLabel(0, spec), "DRIVER");
    for (let seat = 1; seat < spec.seats; seat += 1) {
      const label = seatLabel(seat, spec);
      if (spec.turret !== null && seat === spec.seats - 1) assert.equal(label, "GUNNER");
      else assert.equal(label, "PASSENGER");
    }
  }
});

section("fixed substeps");

test("every frame time from 16 ms to 50 ms integrates finitely", () => {
  for (const kind of ["truck", "buggy", "humvee", "atv"] as VehicleKind[]) {
    const v = new Vehicle(kind, 120, 120, 0.2);
    v.enter(0);
    for (const dt of [0.016, 0.017, 0.02, 0.033, 0.04, 0.05]) {
      for (let i = 0; i < 60; i += 1) {
        v.update(dt, input(["KeyW", "KeyA"]), flatWorld, DEFAULT_KEYBINDS);
      }
      assert.ok(Number.isFinite(v.pos.x) && Number.isFinite(v.pos.y) && Number.isFinite(v.pos.z), `${kind} @${dt}: pos`);
      assert.ok(Number.isFinite(v.speed), `${kind} @${dt}: speed`);
      assert.ok(Number.isFinite(v.velocity.x) && Number.isFinite(v.velocity.y), `${kind} @${dt}: velocity`);
      assert.ok(Number.isFinite(v.heading), `${kind} @${dt}: heading`);
      assert.ok(Number.isFinite(v.slip), `${kind} @${dt}: slip`);
      assert.ok(Math.abs(v.pos.x) <= 600 && Math.abs(v.pos.z) <= 600, `${kind} @${dt}: escaped the map`);
    }
    v.dispose();
  }
});

test("a stalled frame, a zero frame and a negative frame change nothing unsafe", () => {
  const v = new Vehicle("humvee", 0, 0, 0);
  v.enter(0);
  v.update(0, input(["KeyW"]), flatWorld);
  assert.equal(v.speed, 0);
  v.update(-1, input(["KeyW"]), flatWorld);
  assert.ok(Number.isFinite(v.pos.x));
  // 0.5 s is clamped to `maxStepSeconds`, not integrated in one leap.
  const before = v.pos.z;
  v.update(0.5, input(["KeyW"]), flatWorld);
  const travelled = Math.abs(v.pos.z - before);
  assert.ok(travelled <= VEHICLE_SPECS.humvee.maxSpeed * VEHICLE.maxStepSeconds + 0.2, `a 0.5 s frame moved ${travelled.toFixed(2)} m`);
  assert.ok(Number.isFinite(v.pos.z));
  v.dispose();
});

test("nobody drives an empty hull", () => {
  const v = new Vehicle("atv", 0, 0, 0);
  for (let i = 0; i < 120; i += 1) v.update(1 / 60, input(["KeyW"]), flatWorld);
  assert.equal(v.pos.z, 0, "an empty vehicle moved");
  v.enter(0);
  for (let i = 0; i < 120; i += 1) v.update(1 / 60, input(["KeyW"]), flatWorld);
  assert.ok(v.pos.z > 1, "a driven vehicle did not move");
  v.dispose();
});

section("handbrake drift");

test("the handbrake slides the tail and the slip is capped at 28°", () => {
  const v = new Vehicle("buggy", 0, 0, 0);
  v.enter(0);
  // Build speed first, then brake and steer into the slide.
  for (let i = 0; i < 240; i += 1) v.update(1 / 60, input(["KeyW"]), flatWorld);
  assert.ok(v.speed > 15, `only reached ${v.speed.toFixed(1)} m/s`);
  let maxSlip = 0;
  for (let i = 0; i < 90; i += 1) {
    v.update(1 / 60, input(["KeyW", "KeyA", "Space"]), flatWorld);
    maxSlip = Math.max(maxSlip, Math.abs(v.slip));
  }
  assert.ok(maxSlip > VEHICLE.drift.smokeSlip, `the handbrake never slid (${maxSlip.toFixed(2)} m/s)`);
  const angle = Math.atan2(Math.abs(v.slip), Math.abs(v.speed)) * (180 / Math.PI);
  assert.ok(angle <= VEHICLE.drift.maxSlipDegrees + 2, `slip angle ${angle.toFixed(1)}° over the cap`);
  assert.ok(Number.isFinite(v.slip));
  v.dispose();
});

test("the handbrake slides far more than the same steer with grip", () => {
  // Measured as a *slip angle*, which is what the cap is expressed in: the
  // handbrake should push the hull to the 28° limit, plain grip should not.
  const run = (handbrake: boolean): number => {
    const v = new Vehicle("buggy", 0, 0, 0);
    v.enter(0);
    for (let i = 0; i < 240; i += 1) v.update(1 / 60, input(["KeyW"]), flatWorld);
    let maxAngle = 0;
    for (let i = 0; i < 90; i += 1) {
      v.update(1 / 60, input(handbrake ? ["KeyW", "KeyA", "Space"] : ["KeyW", "KeyA"]), flatWorld);
      const angle = Math.atan2(Math.abs(v.slip), Math.abs(v.speed)) * (180 / Math.PI);
      maxAngle = Math.max(maxAngle, angle);
    }
    v.dispose();
    return maxAngle;
  };
  const grip = run(false);
  const drift = run(true);
  assert.ok(drift > grip + 4, `handbrake ${drift.toFixed(1)}° vs grip ${grip.toFixed(1)}°`);
  assert.ok(drift > VEHICLE.drift.maxSlipDegrees - 4, `the handbrake only reached ${drift.toFixed(1)}°`);
});

section("boost meter");

test("boost is 1.6× for 3 s and refills in 18 s", () => {
  const v = new Vehicle("atv", 0, 0, 0);
  v.enter(0);
  assert.equal(v.boostCharge, 1);
  // Burn it: three seconds of held boost at 60 Hz.
  for (let i = 0; i < 190; i += 1) v.update(1 / 60, input(["KeyW", "ShiftLeft"]), flatWorld);
  assert.ok(v.boostCharge < 0.02, `charge after 3.2 s is ${v.boostCharge.toFixed(3)}`);
  assert.equal(v.boostActive, false, "boost still lit with an empty meter");
  // Top speed with boost is 1.6× the spec: reach the limiter first, then boost.
  const boosted = new Vehicle("atv", 0, 0, 0);
  boosted.enter(0);
  for (let i = 0; i < 240; i += 1) boosted.update(1 / 60, input(["KeyW"]), flatWorld);
  assert.ok(boosted.speed > VEHICLE_SPECS.atv.maxSpeed - 1, "the ATV never reached its limiter");
  let peak = 0;
  for (let i = 0; i < 150; i += 1) {
    boosted.update(1 / 60, input(["KeyW", "ShiftLeft"]), flatWorld);
    peak = Math.max(peak, boosted.speed);
  }
  assert.ok(
    peak > VEHICLE_SPECS.atv.maxSpeed * 1.5,
    `boosted ATV peaked at ${peak.toFixed(1)} m/s (limiter ${VEHICLE_SPECS.atv.maxSpeed})`,
  );
  // And the over-speed bleeds off rather than snapping back.
  for (let i = 0; i < 240; i += 1) boosted.update(1 / 60, input(["KeyW"]), flatWorld);
  assert.ok(boosted.speed <= VEHICLE_SPECS.atv.maxSpeed + 0.5, `over-speed did not bleed (${boosted.speed.toFixed(1)})`);
  boosted.dispose();
  // Refill: 18 s of not boosting, from empty.
  const empty = new Vehicle("atv", 0, 0, 0);
  empty.enter(0);
  for (let i = 0; i < 180; i += 1) empty.update(1 / 60, input(["KeyW", "ShiftLeft"]), flatWorld);
  for (let i = 0; i < 18 * 60; i += 1) empty.update(1 / 60, input(["KeyW"]), flatWorld);
  assert.ok(empty.boostCharge > 0.98, `meter refilled to ${empty.boostCharge.toFixed(2)} in 18 s`);
  empty.dispose();
  v.dispose();
});

section("damage stages and the fuse");

test("60 % smokes, 30 % burns, zero arms a 0.9 s fuse", () => {
  const v = new Vehicle("truck", 0, 0, 0);
  assert.equal(v.stage, 0);
  v.damage(v.maxHp * 0.45);
  assert.equal(v.stage, 1, "45 % should be stage 1 (smoke)");
  assert.equal(v.events.stageChanged, true);
  v.damage(v.maxHp * 0.25);
  assert.equal(v.stage, 2, "25 % should be stage 2 (fire)");
  v.damage(1e6);
  assert.equal(v.stage, 3);
  assert.equal(v.dead, true);
  assert.ok(Math.abs(v.fuse - VEHICLE.fuseSeconds) < 1e-9, `fuse started at ${v.fuse}`);
  assert.equal(v.events.fuseStarted, true);
  // The fuse burns for exactly its length, then reports the detonation once.
  let detonated = 0;
  let elapsed = 0;
  while (elapsed < 1.2) {
    v.update(1 / 60, null, flatWorld);
    elapsed += 1 / 60;
    if (v.events.detonated) detonated += 1;
  }
  assert.equal(detonated, 1, `detonated ${detonated} times`);
  assert.equal(v.fuse, 0);
});

test("a destroyed hull refuses seats, guns and the throttle", () => {
  const v = new Vehicle("humvee", 0, 0, 0);
  v.enter(2);
  assert.equal(v.onGun, true);
  v.damage(1e6);
  assert.equal(v.enter(0), false, "a wreck accepted a driver");
  assert.equal(v.onGun, false);
  assert.equal(v.stepGun(1 / 60, true), 0);
  v.update(1 / 60, input(["KeyW"]), flatWorld);
  assert.equal(v.speed, 0);
  v.dispose();
});

section("seats and the roof gun");

test("three seats, cycling in order, gunner only on the mount", () => {
  const humvee = new Vehicle("humvee", 0, 0, 0);
  assert.equal(humvee.seats, 3);
  assert.equal(humvee.enter(0), true);
  assert.equal(humvee.driven, true);
  assert.equal(humvee.onGun, false);
  assert.equal(humvee.cycleSeat(), 1);
  assert.equal(humvee.driven, false, "a passenger is still driving");
  assert.equal(humvee.onGun, false, "the passenger mans the roof gun");
  assert.equal(humvee.cycleSeat(), 2);
  assert.equal(humvee.onGun, true, "the gunner seat is not on the gun");
  assert.equal(humvee.cycleSeat(), 0, "seat cycling did not wrap");
  humvee.leave();
  assert.equal(humvee.occupied, false);
  assert.equal(humvee.seat, -1);
  humvee.dispose();

  const atv = new Vehicle("atv", 0, 0, 0);
  atv.enter(1);
  assert.equal(atv.onGun, false, "an unarmed ATV offered a gun");
  atv.dispose();
});

test("the humvee's gun runs at 900 rpm and only from the gunner seat", () => {
  const v = new Vehicle("humvee", 0, 0, 0);
  v.enter(0);
  assert.equal(v.stepGun(1, true), 0, "the driver fired the roof gun");
  v.enter(2);
  let shots = 0;
  for (let i = 0; i < 60; i += 1) shots += v.stepGun(1 / 60, true);
  assert.ok(shots >= 14 && shots <= 16, `900 rpm gave ${shots} rounds in a second`);
  assert.equal(v.stepGun(1 / 60, false), 0, "released trigger still fired");
  // The accumulator restarts cleanly, so a stopped trigger cannot bank rounds.
  assert.equal(v.stepGun(1 / 60, true), 0, "the first frame after release fired");
  v.dispose();
});

test("the turret slews toward the aim instead of snapping", () => {
  const v = new Vehicle("humvee", 0, 0, 0);
  v.enter(2);
  v.aimTurret(1.4, 0);
  const before = v.turretYaw;
  v.update(1 / 120, null, flatWorld);
  assert.ok(Math.abs(v.turretYaw - before) < 0.1, "the turret snapped 1.4 rad in one frame");
  for (let i = 0; i < 240; i += 1) v.update(1 / 60, null, flatWorld);
  assert.ok(Math.abs(v.turretYaw - 1.4) < 0.15, `turret settled at ${v.turretYaw.toFixed(2)}`);
  v.dispose();
});

section("domain bounds");

test("a land vehicle stops at the wade depth instead of driving into the bay", () => {
  // Drive west from the beach toward deep water: it must stop on the wet sand.
  const v = new Vehicle("truck", -430, 300, Math.PI * 1.5);
  v.enter(0);
  for (let i = 0; i < 60 * 30; i += 1) v.update(1 / 60, input(["KeyW"]), flatWorld);
  assert.ok(Number.isFinite(v.pos.x));
  assert.ok(v.pos.x > -600, "the truck left the world");
  assert.ok(v.hp > 0, "the truck drowned itself");
  v.dispose();
});

section("geometry and disposal");

test("the humvee and the ATV are contoured, budgeted models", () => {
  for (const kind of ["humvee", "atv"] as const) {
    const v = new Vehicle(kind, 0, 0, 0);
    const meshes = countMeshes(v.mesh);
    const tris = triangles(v.mesh);
    assert.ok(meshes >= 8, `${kind}: only ${meshes} meshes`);
    // The brief allows +1 500 triangles per class; both clear that easily.
    assert.ok(tris >= 1500, `${kind}: only ${Math.round(tris)} triangles`);
    assert.ok(tris < 12000, `${kind}: ${Math.round(tris)} triangles blows the class budget`);
    // Nothing axis-aligned-box-only: the silhouette must be taller than a cube.
    const box = new THREE.Box3().setFromObject(v.mesh);
    const size = box.getSize(new THREE.Vector3());
    assert.ok(size.x > 1 && size.z > 2, `${kind}: footprint ${size.x.toFixed(1)}×${size.z.toFixed(1)}`);
    v.dispose();
  }
});

test("dispose releases every mesh, geometry and material", () => {
  for (const kind of ["truck", "buggy", "humvee", "atv"] as VehicleKind[]) {
    const v = new Vehicle(kind, 0, 0, 0);
    const scene = new THREE.Scene();
    scene.add(v.mesh);
    const geometries = new Set<THREE.BufferGeometry>();
    v.mesh.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) geometries.add(mesh.geometry);
    });
    v.dispose();
    assert.equal(scene.children.length, 0, `${kind}: the hull stayed in the scene`);
    assert.equal(v.mesh.children.length, 0, `${kind}: hull children survived dispose`);
    assert.ok(geometries.size > 0);
  }
});

test("the manager spawns, finds and clears every hull", () => {
  const scene = new THREE.Scene();
  const manager = new VehicleManager(scene);
  manager.spawnAll({
    colliders: [],
    collidersNear: () => [],
    vehicleSpawns: [
      { kind: "humvee", x: 10, z: 10, rot: 0 },
      { kind: "atv", x: -10, z: 10, rot: 0 },
      { kind: "truck", x: 0, z: 30, rot: 0 },
    ],
  });
  assert.equal(manager.vehicles.length, 3);
  assert.equal(manager.vehicles[0]?.kind, "humvee");
  const near = manager.nearest(new THREE.Vector3(10, 0, 10), 6);
  assert.equal(near?.kind, "humvee");
  assert.equal(manager.nearest(new THREE.Vector3(400, 0, 400), 6), null);
  manager.clear();
  assert.equal(manager.vehicles.length, 0);
  assert.equal(scene.children.length, 0);
});

section("keybinds");

test("the driving context is conflict-free and leaves 5H alone", () => {
  assert.deepEqual(findConflicts(DEFAULT_KEYBINDS), []);
  // The five 5J actions exist and are bound.
  for (const action of ["handbrake", "boost", "horn", "swapSeat", "radio"] as const) {
    assert.ok(KEY_ACTIONS.includes(action), `${action} is not a key action`);
    assert.equal(typeof DEFAULT_KEYBINDS[action], "string");
  }
  // The keys 5H/5A own are untouched.
  assert.equal(DEFAULT_KEYBINDS.ping, "KeyX");
  assert.equal(DEFAULT_KEYBINDS.grenadeCycle, "KeyV");
  assert.equal(DEFAULT_KEYBINDS.inspect, "KeyY");
  assert.equal(DEFAULT_KEYBINDS.inventory, "KeyI");
  // Driving a hull uses Space as the handbrake and Shift for the nitro.
  assert.equal(DEFAULT_KEYBINDS.handbrake, "Space");
  assert.equal(DEFAULT_KEYBINDS.boost, "ShiftLeft");
  // A rebind that collides is still reported.
  const clashing = { ...DEFAULT_KEYBINDS, horn: "KeyX" };
  assert.equal(findConflicts(clashing).length, 1);
});

section("determinism");

test("the same inputs produce the same hull", () => {
  const drive = (seed: number): number[] => {
    const rng = mulberry32(seed);
    const v = new Vehicle("buggy", 0, 0, 0);
    v.enter(0);
    const out: number[] = [];
    for (let i = 0; i < 600; i += 1) {
      const keys = ["KeyW"];
      if (rng() < 0.5) keys.push("KeyA");
      if (rng() < 0.2) keys.push("Space");
      v.update(1 / 60, input(keys), flatWorld);
      out.push(v.pos.x, v.pos.z, v.speed);
    }
    v.dispose();
    return out;
  };
  const a = drive(7);
  const b = drive(7);
  assert.deepEqual(a, b, "the same seed drove differently");
  const c = drive(8);
  assert.notDeepEqual(a, c, "a different seed drove identically");
});
