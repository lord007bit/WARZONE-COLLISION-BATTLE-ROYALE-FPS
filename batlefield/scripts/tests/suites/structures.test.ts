// ============================================================
// STRUCTURES — every Phase 4A builder actually runs (task 4A.4)
// ============================================================
//
// The point of this suite is coverage of the *code* that makes the map look
// like a place: towers, warehouses, houses, hangars, the radar mast, the
// lighthouse, the window bays and the whole tactical prop set. Those builders
// are pure geometry factories driven through the `SceneBuilder` interface, so
// they can be executed head-less against a recorder that mimics `World`.
//
// What is asserted:
//   * nothing throws and every emitted geometry is finite, non-degenerate and
//     has a sane bounding sphere (a NaN vertex is how a bad radius/cosine slips
//     into the map);
//   * builders register colliders for the things a player can actually bump
//     into, with min < max on every axis;
//   * the same (spec, seed) twice produces the same geometry count, so a POI
//     looks identical across reloads;
//   * `FoliageSystem` instancing survives construction, and `dispose()` empties
//     it — the soak's "2 scene objects after dispose" baseline depends on that.

import assert from "node:assert/strict";
import * as THREE from "three";
import { AssetManager } from "../../../src/game/assets";
import { MaterialLibrary, type SurfaceName } from "../../../src/game/materials";
import type { SceneBuilder } from "../../../src/game/props";
import {
  container,
  crate,
  drum,
  hvacUnit,
  antennaMast,
  jerseyBarrier,
  pallet,
  sandbagWall,
  streetLamp,
} from "../../../src/game/props";
import {
  buildHangar,
  buildHouse,
  buildLighthouse,
  buildRadar,
  buildTower,
  buildWarehouse,
  windowBay,
} from "../../../src/game/structures";
import { FoliageSystem } from "../../../src/game/foliage";
import { mulberry32 } from "../../../src/game/utils";
import { suite, section, test } from "../harness";

suite("structures");

interface BoxCall {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  collide: boolean;
  tag: string | undefined;
}

interface ColliderCall {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  tag: string | undefined;
}

/** A `SceneBuilder` that records instead of merging into the world. */
class Recorder implements SceneBuilder {
  readonly boxes: BoxCall[] = [];
  readonly colliders: ColliderCall[] = [];
  readonly geometries: THREE.BufferGeometry[] = [];
  readonly materials = new Map<string, THREE.Material>();

  constructor(private readonly library: MaterialLibrary) {}

  box(
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    _ry = 0,
    collide = false,
    tag?: string,
  ): void {
    this.materials.set(material.name, material);
    this.boxes.push({ x, y, z, w, h, d, collide, tag });
    if (collide) {
      this.collider(x - w / 2, y, z - d / 2, x + w / 2, y + h, z + d / 2, tag);
    }
  }

  add(material: THREE.Material, geometry: THREE.BufferGeometry): void {
    this.materials.set(material.name, material);
    this.geometries.push(geometry);
  }

  collider(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    tag?: string,
  ): void {
    this.colliders.push({ minX, minY, minZ, maxX, maxY, maxZ, tag });
  }

  material(name: SurfaceName, scale = 1, tint?: number): THREE.Material {
    return this.library.get(name, scale, tint);
  }

  /** Total vertex count across every emitted geometry. */
  vertices(): number {
    return this.geometries.reduce((sum, geo) => {
      const position = geo.getAttribute("position");
      return sum + (position === undefined ? 0 : position.count);
    }, 0);
  }

  /**
   * Releases the GPU-side geometry but keeps the record, so a caller can still
   * assert on what the builder produced after the resources are gone.
   */
  dispose(): void {
    for (const geo of this.geometries) geo.dispose();
    this.disposed = true;
  }

  disposed = false;
}

function recorder(): { rec: Recorder; library: MaterialLibrary; assets: AssetManager } {
  const assets = new AssetManager();
  const library = new MaterialLibrary(assets);
  return { rec: new Recorder(library), library, assets };
}

/** Runs a builder and checks the universal invariants on what it produced. */
function check(label: string, build: (b: SceneBuilder) => void) {
  const { rec, library, assets } = recorder();
  build(rec);
  assert.ok(rec.geometries.length > 0 || rec.boxes.length > 0, `${label} produced nothing`);

  for (const [i, geo] of rec.geometries.entries()) {
    const position = geo.getAttribute("position");
    assert.ok(position !== undefined, `${label} geometry ${i} has no positions`);
    assert.ok(position.count > 0, `${label} geometry ${i} is empty`);
    for (let v = 0; v < position.count; v += 1) {
      assert.ok(
        Number.isFinite(position.getX(v)) &&
          Number.isFinite(position.getY(v)) &&
          Number.isFinite(position.getZ(v)),
        `${label} geometry ${i} has a non-finite vertex`,
      );
    }
    geo.computeBoundingSphere();
    const sphere = geo.boundingSphere;
    assert.ok(sphere !== null, `${label} geometry ${i} has no bounding sphere`);
    assert.ok(Number.isFinite(sphere.radius) && sphere.radius > 0, `${label} geometry ${i} is degenerate`);
    assert.ok(sphere.radius < 500, `${label} geometry ${i} is implausibly large (${sphere.radius})`);
  }

  for (const [i, box] of rec.boxes.entries()) {
    assert.ok(box.w > 0 && box.h > 0 && box.d > 0, `${label} box ${i} has a zero dimension`);
    assert.ok(Number.isFinite(box.x + box.y + box.z), `${label} box ${i} is not finite`);
  }

  for (const [i, c] of rec.colliders.entries()) {
    assert.ok(c.minX < c.maxX && c.minY < c.maxY && c.minZ < c.maxZ, `${label} collider ${i} is inverted`);
    assert.ok(
      Number.isFinite(c.minX + c.minY + c.minZ + c.maxX + c.maxY + c.maxZ),
      `${label} collider ${i} is not finite`,
    );
  }

  rec.dispose();
  library.dispose();
  assets.dispose();
  return rec;
}

const countTag = (rec: Recorder, tag: string): number => rec.colliders.filter((c) => c.tag === tag).length;

section("cover props");

test("container: corner castings, doors and one hull collider", () => {
  const rec = check("container", (b) => container(b, 10, 2, -4, 0, 0x3f6f9e));
  assert.ok(rec.geometries.length >= 5, `a container is more than one box (${rec.geometries.length})`);
  assert.equal(countTag(rec, "container"), 1);
  const hull = rec.colliders.find((c) => c.tag === "container");
  assert.ok(hull !== undefined);
  assert.ok(Math.abs(hull.maxX - hull.minX - 12.2) < 0.4, "the collider matches the 12.2 m hull");
  assert.ok(Math.abs(hull.maxY - hull.minY - 2.6) < 0.1, "the collider matches the 2.6 m height");
});

test("container: a quarter turn swaps the footprint axes", () => {
  const rec = check("container-rotated", (b) => container(b, 0, 0, 0, Math.PI / 2, 0x9c4b3d, 6));
  const hull = rec.colliders[0];
  assert.ok(hull !== undefined);
  assert.ok(Math.abs(hull.maxX - hull.minX - 2.44) < 0.3, "rotated: X is the 2.44 m width");
  assert.ok(Math.abs(hull.maxZ - hull.minZ - 6) < 0.3, "rotated: Z is the length");
});

test("jersey barrier, sandbag wall, drum, crate, pallet, hvac, mast and lamp all build", () => {
  const barrier = check("jersey", (b) => jerseyBarrier(b, 0, 0, 0, 0.4));
  assert.ok(barrier.colliders.length >= 1, "a barrier must stop bullets and feet");
  const wall = check("sandbags", (b) => sandbagWall(b, 0, 0, 0, 0, 6));
  assert.ok(wall.colliders.length >= 1);
  const drumRec = check("drum", (b) => drum(b, 0, 0, 0, 0x7a7f54));
  assert.ok(drumRec.colliders.length >= 1, "a drum is cover");
  const explosive = check("drum-explosive", (b) => drum(b, 0, 0, 0, 0xa33b2c, true));
  assert.ok(explosive.geometries.length >= drumRec.geometries.length, "the hazard variant adds detail");
  const crateRec = check("crate", (b) => crate(b, 0, 0, 0, 0.2, 1.2));
  assert.ok(countTag(crateRec, "crate") >= 1);
  const palletRec = check("pallet", (b) => pallet(b, 0, 0, 0, 0));
  assert.ok(palletRec.geometries.length >= 2, "a pallet is deck boards over bearers");
  check("hvac", (b) => hvacUnit(b, 0, 0, 0, 0));
  const mast = check("mast", (b) => antennaMast(b, 0, 0, 0, 9));
  assert.ok(mast.geometries.length >= 4, "mast + braces");
  check("lamp", (b) => streetLamp(b, 0, 0, 0, 0, 7));
});

test("props are deterministic for the same arguments", () => {
  const a = check("deterministic-a", (b) => {
    sandbagWall(b, 3, 1, 5, 0.7, 7);
    crate(b, 1, 0, 1, 0.3, 1);
  });
  const b = check("deterministic-b", (b) => {
    sandbagWall(b, 3, 1, 5, 0.7, 7);
    crate(b, 1, 0, 1, 0.3, 1);
  });
  assert.equal(a.geometries.length, b.geometries.length);
  assert.equal(a.vertices(), b.vertices());
  assert.deepEqual(a.colliders.length, b.colliders.length);
});

section("point-of-interest architecture");

test("tower: plinth, mass, parapet, windows and a roof plant", () => {
  const roll = mulberry32(99);
  const rec = check("tower", (b) =>
    buildTower(b, { x: 0, z: 0, y: 4, w: 14, d: 11, h: 26, wall: "concrete", seed: 7, roll }),
  );
  assert.ok(rec.boxes.length >= 10, "a tower is many pieces, not a cube");
  assert.ok(countTag(rec, "building") >= 1);
  assert.ok(rec.geometries.length >= 10, `window bays missing (${rec.geometries.length})`);
  assert.ok(rec.materials.has("surface:glass"), "the tower has recessed glass");
  // Nothing may be built below its own foundation.
  for (const box of rec.boxes) assert.ok(box.y + box.h >= 4 - 1.5, `tower box at y=${box.y} sinks`);
});

test("warehouse and hangar both answer to their spec", () => {
  const roll = mulberry32(4242);
  const warehouse = check("warehouse", (b) =>
    buildWarehouse(b, { x: 0, z: 0, y: 2, w: 24, d: 16, h: 9, roll }),
  );
  assert.ok(warehouse.boxes.length >= 12);
  assert.ok(warehouse.geometries.length >= 2, "cladding ribs and doors");

  const hangar = check("hangar", (b) => buildHangar(b, { x: 0, z: 0, y: 1, w: 28, d: 34, h: 12 }));
  // The barrel vault is a ring of chord-aligned panels, not a flat roof.
  assert.ok(hangar.geometries.length >= 16, `vault panels missing (${hangar.geometries.length})`);
  const rotated = check("hangar-rotated", (b) =>
    buildHangar(b, { x: 5, z: -6, y: 1, w: 28, d: 34, h: 12, ry: Math.PI / 2 }),
  );
  assert.ok(rotated.boxes.length >= 2, "the rotated hangar still has walls");
});

test("house: walls, openings and a pitched roof", () => {
  const roll = mulberry32(11);
  const rec = check("house", (b) =>
    buildHouse(b, { x: 2, z: -3, y: 5, w: 9, d: 8, h: 5.5, ry: 0.4, wall: "brick", roll }),
  );
  assert.ok(rec.boxes.length >= 8, `a house is walls, roof and trim (${rec.boxes.length})`);
  assert.ok(rec.geometries.length >= 8, `window bays missing (${rec.geometries.length})`);
  assert.ok(rec.geometries.length >= 2, "roof panels and window glass are merged geometry");
  assert.ok(rec.materials.has("surface:glass"), "the house has real windows");
});

test("radar and lighthouse build without sinking or exploding", () => {
  const radar = check("radar", (b) => buildRadar(b, 12, 6, -8));
  assert.ok(radar.boxes.length >= 6, "bunker + mast + dish");
  assert.ok(countTag(radar, "building") >= 1);

  const lighthouse = check("lighthouse", (b) => buildLighthouse(b, -40, 3, 22));
  assert.ok(lighthouse.geometries.length >= 2, "tapered shell + gallery");
  for (const box of lighthouse.boxes) {
    assert.ok(box.y >= 3 - 2, `lighthouse piece at y=${box.y} is below the cliff top`);
  }
  assert.ok(lighthouse.boxes.some((b) => b.y > 20), "the beacon lantern sits at the top");
});

test("a window bay is a recessed frame with glass, not a decal", () => {
  const rec = check("window", (b) => windowBay(b, 0, 10, 6, 0, 2.4, 1.8));
  assert.equal(rec.geometries.length, 6, "glass, head, sill, two jambs and a mullion");
  assert.ok(rec.materials.has("surface:glass"), "the pane uses the glass surface");
  assert.ok(rec.materials.has("surface:metalDark"), "the frame is metal");
  // The glass must sit behind the wall plane (z = 6) while the frame protrudes
  // past it: that inset is what reads as a recess instead of a sticker.
  const glass = rec.geometries[0];
  const head = rec.geometries[1];
  assert.ok(glass !== undefined && head !== undefined);
  glass.computeBoundingBox();
  head.computeBoundingBox();
  assert.ok(glass.boundingBox !== null && head.boundingBox !== null);
  assert.ok(glass.boundingBox.max.z < 6, "glass is set back into the wall");
  assert.ok(head.boundingBox.max.z > glass.boundingBox.max.z, "the frame stands proud of the glass");
  assert.ok(glass.boundingBox.max.z - glass.boundingBox.min.z < 0.06, "a thin pane, not a slab");
});

section("foliage system");

test("instanced pines, rocks and grass build and dispose cleanly", () => {
  const assets = new AssetManager();
  const library = new MaterialLibrary(assets);
  const foliage = new FoliageSystem({ assets, materials: library });
  const group = new THREE.Group();

  for (let i = 0; i < 12; i += 1) foliage.addPine(i * 7, -i * 3, 6, 9 + (i % 4), 1000 + i);
  for (let i = 0; i < 6; i += 1) foliage.addRock(-i * 5, i * 4, 2, 1.2 + i * 0.1, 200 + i);
  for (let i = 0; i < 25; i += 1) foliage.addGrass(i, i * 2, 3, 0.8, 300 + i);

  assert.deepEqual(foliage.stats(), { pines: 12, rocks: 6, grass: 25 });
  foliage.build(group);
  assert.ok(group.children.length >= 4, "at least trunk, boughs, rocks and grass");
  const instanced = group.children.filter((child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh);
  assert.ok(instanced.length >= 4);
  assert.ok(instanced.every((mesh) => mesh.count > 0));

  foliage.update(0.016);
  foliage.update(0.016);

  foliage.dispose();
  assert.equal(group.children.length, 0, "dispose removes every instanced mesh");
  library.dispose();
  assets.dispose();
});
