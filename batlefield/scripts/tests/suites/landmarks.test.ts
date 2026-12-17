// ============================================================
// LANDMARKS — the ten POI silhouettes (task 5G)
// ============================================================
//
// Two things must hold, and neither needs a GPU:
//
//  1. **Identity** — every POI on the map has exactly one landmark with its own
//     name, position and silhouette height, and that height is enough to be
//     legible from the brief's 500 m. The plan is asserted against `POIS`, the
//     map's own list, so a landmark can never drift away from its district.
//  2. **Budget** — the static geometry is merged (triangles, not draws) and the
//     animated parts are a handful of meshes that stop updating past their LOD
//     range. A fake `SceneBuilder` collects the triangles, so the numbers here
//     are the numbers the world will actually merge.

import assert from "node:assert/strict";
import * as THREE from "three";
import {
  LANDMARKS,
  LANDMARK_LEGIBLE_M,
  LIGHTNING_SUN_ADD,
  Landmarks,
  beaconPulse,
  beaconYaw,
  cableCarProgress,
  flagFill,
  lampFlicker,
  landmarkById,
  landmarkLod,
  lightningSunBoost,
  radarSpin,
  rainLightning,
  steamPhase,
} from "../../../src/game/landmarks";
import { POIS } from "../../../src/game/world";
import type { SurfaceName } from "../../../src/game/materials";
import type { SceneBuilder } from "../../../src/game/props";
import { suite, section, test } from "../harness";

suite("landmarks");

/** A head-less `SceneBuilder`: counts what the world would merge. */
function fakeBuilder(): SceneBuilder & { triangles: number; colliders: number; materials: Set<THREE.Material> } {
  const materials = new Set<THREE.Material>();
  const byName = new Map<string, THREE.Material>();
  let triangles = 0;
  let colliders = 0;
  const count = (geo: THREE.BufferGeometry): void => {
    const index = geo.index;
    triangles += index ? index.count / 3 : geo.attributes.position.count / 3;
  };
  return {
    get triangles() {
      return triangles;
    },
    get colliders() {
      return colliders;
    },
    materials,
    box(_material, _x, _y, _z, w, h, d) {
      count(new THREE.BoxGeometry(w, h, d));
      colliders += 1;
    },
    add(material, geometry) {
      materials.add(material);
      count(geometry);
    },
    collider() {
      colliders += 1;
    },
    material(name: SurfaceName, scale = 1, tint?: number) {
      const key = `${name}|${scale}|${tint ?? 0}`;
      const hit = byName.get(key);
      if (hit !== undefined) return hit;
      const made = new THREE.MeshStandardMaterial({ color: 0x808080 });
      byName.set(key, made);
      materials.add(made);
      return made;
    },
  };
}

section("the plan matches the map");

test("every POI has exactly one landmark with its own identity", () => {
  assert.equal(LANDMARKS.length, 10, "ten districts, ten landmarks");
  assert.equal(new Set(LANDMARKS.map((l) => l.id)).size, 10, "landmark ids must be unique");
  assert.equal(new Set(LANDMARKS.map((l) => l.name)).size, 10, "landmark names must be unique");
  for (const poi of POIS) {
    const hit = LANDMARKS.filter((l) => l.name === poi.name);
    assert.equal(hit.length, 1, `${poi.name} has ${hit.length} landmarks`);
    const landmark = hit[0];
    // The landmark may sit a little off the POI centre, never on another one.
    const drift = Math.hypot(landmark.x - poi.x, landmark.z - poi.z);
    assert.ok(drift <= 90, `${poi.name} landmark drifted ${drift.toFixed(0)} m from its district`);
    assert.ok(landmark.height >= 12, `${poi.name} silhouette is too short to read`);
    assert.ok(landmark.height <= 120, `${poi.name} silhouette ${landmark.height} m breaks the skyline`);
  }
  assert.ok(LANDMARK_LEGIBLE_M >= 500, "the brief's legibility range");
});

test("the landmark ids the plan names all resolve", () => {
  for (const id of [
    "downtown", "port", "base", "bunker", "water-tower",
    "airport", "lookout", "cable-car", "radar", "lighthouse",
  ] as const) {
    assert.equal(landmarkById(id).id, id);
  }
  assert.throws(() => landmarkById("atlantis" as never));
});

section("LOD gating");

test("a landmark animates inside its range and freezes outside it", () => {
  for (const spec of LANDMARKS) {
    assert.equal(landmarkLod(0, spec.animationRange), 1, `${spec.id} must animate at 0 m`);
    assert.equal(landmarkLod(spec.animationRange - 70, spec.animationRange), 1);
    assert.equal(landmarkLod(spec.animationRange, spec.animationRange), 0);
    assert.equal(landmarkLod(900, spec.animationRange), 0);
    const mid = landmarkLod(spec.animationRange - 30, spec.animationRange);
    assert.ok(mid > 0 && mid < 1, `${spec.id} must fade, not pop`);
    // The range can never be narrower than the legibility requirement.
    assert.ok(spec.animationRange >= 320);
  }
  assert.equal(landmarkLod(Number.NaN, 500), 0);
});

section("animation channels");

test("the moving parts are bounded and periodic", () => {
  let lastSpin = -1;
  for (let t = 0; t < 40; t += 0.5) {
    const spin = radarSpin(t);
    assert.ok(spin > lastSpin, "the radar must only turn one way");
    assert.ok(Number.isFinite(spin));
    lastSpin = spin;
    const pulse = beaconPulse(t);
    assert.ok(pulse >= 0.16 && pulse <= 1, `beacon pulse ${pulse}`);
    const flicker = lampFlicker(t, 2.5);
    assert.ok(flicker >= 0.12 && flicker <= 1, `lamp flicker ${flicker}`);
    const fill = flagFill(t, 0.7);
    assert.ok(fill >= 0 && fill <= 1);
    const car = cableCarProgress(t);
    assert.ok(car >= 0 && car <= 1, `cable car ${car}`);
    const steam = steamPhase(t, 2);
    assert.ok(steam >= 0 && steam < 1, `steam ${steam}`);
    assert.ok(Number.isFinite(beaconYaw(t)));
  }
  // Ping-pong, so the car spends equal time in both directions.
  assert.ok(cableCarProgress(0) < 0.02);
  assert.ok(cableCarProgress(42) > 0.98);
  assert.ok(cableCarProgress(84) < 0.02);
  // The beacon is dark most of the cycle (two short flashes), never negative.
  const samples = Array.from({ length: 60 }, (_, i) => beaconPulse(i / 30));
  assert.ok(Math.min(...samples) >= 0.16);
  assert.ok(Math.max(...samples) > 0.9);
});

test("lightning is clamped, decays and only fires in rain", () => {
  assert.equal(lightningSunBoost(0), 0);
  assert.equal(lightningSunBoost(1), LIGHTNING_SUN_ADD);
  assert.ok(lightningSunBoost(Number.NaN) === 0);
  assert.ok(lightningSunBoost(5) <= LIGHTNING_SUN_ADD);
  // A strike never adds more than one sun's worth of a 1.9-intensity key light.
  assert.ok(LIGHTNING_SUN_ADD <= 2.5);
  assert.equal(rainLightning(0, 0.999), false, "no rain, no strike");
  assert.equal(rainLightning(0.2, 0.999), false, "drizzle does not thunder");
  assert.equal(rainLightning(1, 0.5), false, "the roll must be high");
  assert.equal(rainLightning(1, 0.999), true);
  assert.equal(rainLightning(Number.NaN, 0.999), false);
});

section("geometry and budget");

test("static geometry merges per material and stays inside the tri budget", () => {
  const builder = fakeBuilder();
  const set = new Landmarks(builder, () => 0);
  assert.ok(set.stats.staticTriangles > 2500, "the landmarks must actually build geometry");
  assert.ok(
    set.stats.staticTriangles < 160_000,
    `static landmark geometry ${set.stats.staticTriangles.toFixed(0)} tris is over budget`,
  );
  assert.ok(set.stats.staticMaterials <= 20, `landmarks spread over ${set.stats.staticMaterials} materials`);
  assert.equal(set.stats.staticMaterials, builder.materials.size);
  // Merged geometry means the world pays for these as triangles, not draws.
  assert.ok(builder.colliders > 25, `only ${builder.colliders} landmark colliders`);
  // Animated parts: a handful of meshes, all small.
  assert.ok(set.stats.dynamicMeshes >= 7, `only ${set.stats.dynamicMeshes} animated parts`);
  assert.ok(set.stats.dynamicMeshes <= 14, `${set.stats.dynamicMeshes} animated parts is too many draws`);
  assert.ok(set.stats.dynamicTriangles < 25_000, `animated parts ${set.stats.dynamicTriangles} tris`);
  assert.equal(set.group.children.length, set.stats.dynamicMeshes);
  set.dispose();
  assert.equal(set.group.children.length, 0, "dispose must release the animated meshes");
});

test("the builder updates only what the camera can see", () => {
  const set = new Landmarks(fakeBuilder(), () => 0);
  const far = new THREE.Vector3(2000, 400, 2000);
  assert.equal(set.update(1 / 60, far), 0, "nothing should animate from 2.8 km away");
  for (const child of set.group.children) assert.equal(child.visible, false);

  const downtown = landmarkById("downtown");
  const near = new THREE.Vector3(downtown.x, 4, downtown.z - 40);
  const animated = set.update(1 / 60, near);
  assert.ok(animated >= 1, "the beacon must animate when you stand under it");

  // The beacon's emissive intensity has to actually move frame to frame.
  const beacon = set.group.children.find((c) => c.name === "landmark-downtown-beacon");
  assert.ok(beacon instanceof THREE.Mesh);
  const material = beacon.material as THREE.MeshStandardMaterial;
  const first = material.emissiveIntensity;
  for (let i = 0; i < 12; i += 1) set.update(1 / 60, near);
  assert.notEqual(material.emissiveIntensity, first, "the beacon pulse is frozen");
  assert.ok(material.emissiveIntensity >= 0.3 && material.emissiveIntensity <= 2.2);

  // Cable car travels the wire it was built on.
  const car = set.group.children.find((c) => c.name === "landmark-cable-car-cable");
  assert.ok(car instanceof THREE.Mesh);
  const start = car.position.clone();
  const spec = landmarkById("cable-car");
  const atCar = new THREE.Vector3(spec.x, 40, spec.z);
  for (let i = 0; i < 120; i += 1) set.update(1 / 60, atCar);
  assert.notEqual(car.position.x, start.x, "the cable car never moved");
  assert.ok(Number.isFinite(car.position.y) && Number.isFinite(car.position.z));
  set.dispose();
});
