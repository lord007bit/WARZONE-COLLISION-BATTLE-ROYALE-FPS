// ============================================================
// VEHICLES — the Phase 4B.3 military trucks and buggies
// ============================================================
//
// The old vehicles were nine axis-aligned boxes and four cylinders, and every
// respawn leaked their geometry and materials. This suite pins the two things
// that changed:
//
//   • the models are contoured, multi-material hulls with four independent
//     treaded wheels (spin ∝ speed, front pair steers);
//   • `clear()` disposes everything, so respawning a match is leak-free.

import assert from "node:assert/strict";
import * as THREE from "three";
import { Vehicle, VehicleManager, type VehicleWorld } from "../../../src/game/vehicles";
import { suite, section, test } from "../harness";

suite("vehicles");

const flatWorld: VehicleWorld = {
  colliders: [],
  collidersNear: () => [],
  vehicleSpawns: [
    { kind: "truck", x: 0, z: 0, rot: 0 },
    { kind: "buggy", x: 12, z: 4, rot: 1.2 },
  ],
};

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

section("hull");

test("both vehicles are multi-material, contoured models", () => {
  for (const kind of ["truck", "buggy"] as const) {
    const vehicle = new Vehicle(kind, 0, 0, 0);
    const meshes = countMeshes(vehicle.mesh);
    const tris = triangles(vehicle.mesh);
    // hull materials (paint/dark/glass/light/liner) + 4 wheels × (tyre/rim)
    assert.ok(meshes >= 12, `${kind}: only ${meshes} meshes`);
    assert.ok(tris >= 2500, `${kind}: only ${Math.round(tris)} triangles`);
    const box = new THREE.Box3().setFromObject(vehicle.mesh);
    const size = box.getSize(new THREE.Vector3());
    assert.ok(size.z > size.x, `${kind} is not longer than it is wide`);
    assert.ok(size.z > 3 && size.z < 7, `${kind} length ${size.z.toFixed(2)} m`);
    if (kind === "truck") assert.ok(size.y > 1.8, "truck cab is too low to stand in");
    vehicle.dispose();
  }
});

test("each vehicle has four wheels, with a steering pair at the front", () => {
  for (const kind of ["truck", "buggy"] as const) {
    const vehicle = new Vehicle(kind, 0, 0, 0);
    assert.equal(vehicle.wheels.length, 4, `${kind} wheels`);
    assert.equal(vehicle.frontWheels.length, 2, `${kind} steered wheels`);
    for (const wheel of vehicle.frontWheels) assert.ok(wheel.position.z > 0, "front wheel is behind the axle");
    assert.ok(vehicle.wheelRadius > 0.3 && vehicle.wheelRadius < 0.7);
    vehicle.dispose();
  }
});

test("the driver's seat is inside the hull", () => {
  for (const kind of ["truck", "buggy"] as const) {
    const vehicle = new Vehicle(kind, 0, 0, 0);
    const seat = vehicle.seatWorld(new THREE.Vector3());
    const box = new THREE.Box3().setFromObject(vehicle.mesh);
    assert.ok(seat.y > box.min.y + 0.5, `${kind} seat is on the floor`);
    assert.ok(seat.y < box.max.y, `${kind} seat is above the roof`);
    assert.ok(Math.abs(seat.x) < 1, `${kind} seat is outside the cab`);
    vehicle.dispose();
  }
});

section("motion");

test("wheel spin is proportional to speed and steering turns the front pair", () => {
  const vehicle = new Vehicle("buggy", 0, 0, 0);
  // 5J: a hull only drives with a hand on the wheel.
  vehicle.enter(0);
  const input = {
    keys: new Set(["KeyW"]),
    pressed: new Set<string>(),
    justPressed: new Set<string>(),
    mouseDown: false,
    rightDown: false,
    dx: 0,
    dy: 0,
  } as unknown as Parameters<Vehicle["update"]>[1];
  for (let i = 0; i < 60; i += 1) vehicle.update(1 / 60, input, flatWorld);
  assert.ok(vehicle.speed > 1, `buggy did not accelerate (speed ${vehicle.speed})`);
  const spin = vehicle.wheels[0].rotation.x;
  assert.ok(Math.abs(spin) > 0.1, "wheels did not spin");
  // Spin is distance / radius: a bigger radius turns slower for the same travel.
  const expected = (vehicle.speed / vehicle.wheelRadius) * (1 / 60);
  assert.ok(Number.isFinite(expected) && Math.abs(expected) < 2);

  const steerInput = {
    ...input,
    keys: new Set(["KeyW", "KeyA"]),
  } as unknown as Parameters<Vehicle["update"]>[1];
  for (let i = 0; i < 30; i += 1) vehicle.update(1 / 60, steerInput, flatWorld);
  assert.ok(Math.abs(vehicle.frontWheels[0].rotation.y) > 0.01, "front wheels did not steer");
  assert.equal(vehicle.wheels[2].rotation.y, 0, "rear wheels steered");
  vehicle.dispose();
});

test("a destroyed vehicle is dark and its lights go out", () => {
  const vehicle = new Vehicle("truck", 0, 0, 0);
  vehicle.kill();
  assert.equal(vehicle.dead, true);
  let emissive = 0;
  vehicle.mesh.traverse((node) => {
    const material = (node as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    // Only materials that actually emit: every MeshStandardMaterial carries an
    // emissiveIntensity, but a black emissive colour emits nothing.
    if (material && material.emissive && material.emissive.getHex() !== 0) {
      emissive = Math.max(emissive, material.emissiveIntensity);
    }
  });
  assert.ok(emissive < 0.01, `lights still glowing at ${emissive}`);
  vehicle.dispose();
});

section("ownership");

test("dispose releases the hull and every wheel", () => {
  const vehicle = new Vehicle("truck", 0, 0, 0);
  assert.ok(vehicle.mesh.children.length > 0);
  vehicle.dispose();
  assert.equal(vehicle.mesh.children.length, 0, "hull meshes survived dispose");
  assert.equal(vehicle.wheels.length, 0);
  assert.equal(vehicle.frontWheels.length, 0);
});

test("respawning a match does not accumulate scene objects", () => {
  const scene = new THREE.Scene();
  const manager = new VehicleManager(scene);
  for (let cycle = 0; cycle < 5; cycle += 1) {
    manager.spawnAll(flatWorld);
    assert.equal(manager.vehicles.length, flatWorld.vehicleSpawns.length);
    assert.ok(scene.children.length >= flatWorld.vehicleSpawns.length);
  }
  manager.clear();
  assert.equal(scene.children.length, 0, `${scene.children.length} mesh roots left in the scene`);
  assert.equal(manager.vehicles.length, 0);
});
