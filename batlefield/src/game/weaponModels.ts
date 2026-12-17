// ============================================================
// WEAPON MODELS — the hero first-person firearm kit (Phase 4B.1)
// ============================================================
//
// Every gun in the game used to be six or seven axis-aligned boxes: a receiver,
// a handguard, a barrel and a magazine. This module replaces that with a small
// parametric kit that builds real firearm *shapes* — chamfered receivers cut from
// extruded side profiles, ventilated and railed handguards, contoured grips with
// finger grooves, lathed muzzle devices, suppressors and flash hiders, curved
// pistol/AK magazines, buffer-tube and thumbhole stocks, and optic bodies with
// tinted lenses.
//
// Parts are grouped by material and merged, so a fully detailed rifle is still
// ~6 draw calls, and every geometry it owns is returned in `geometries` so the
// caller can dispose it — weapon switching and the Armory preview build and
// destroy these constantly.
//
// Coordinate system (unchanged from the old view model so the animation rig, the
// ADS pose and `ViewModel.getMuzzleWorld` keep working):
//
//   +X right, +Y up, −Z down the barrel, origin at the chamber.
//
// The same builder feeds `viewmodel.ts` (first person) and, through it,
// `weaponPreview.ts` (the Armory turntable), so a weapon cannot look like two
// different guns in the two places a player sees it.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Material slots a hero weapon is assembled from. */
export type WeaponSlot = "metal" | "polymer" | "wood" | "accent" | "rubber" | "glass";

export interface WeaponMaterials {
  metal: THREE.Material;
  polymer: THREE.Material;
  wood: THREE.Material;
  accent: THREE.Material;
  /** Near-black matte: vent strips, gaskets, cheek pads, rubber pads. */
  rubber: THREE.Material;
  /** Optic lens; kept opaque-safe so it also builds head-less. */
  glass: THREE.Material;
}

/** Everything one assembled weapon owns. */
export interface HeroWeapon {
  group: THREE.Group;
  /** Barrel tip, in weapon space. */
  muzzle: THREE.Object3D;
  /** Magazine group (animated by the reload), `null` for tube-fed weapons. */
  mag: THREE.Object3D | null;
  /** Charging handle / bolt assembly (animated by the reload). */
  bolt: THREE.Object3D | null;
  /** Optic assembly, when an optic is fitted. */
  optic: THREE.Object3D | null;
  /** Every geometry this weapon allocated; the caller must dispose them. */
  geometries: THREE.BufferGeometry[];
  /** Overall length in metres, for framing the Armory preview. */
  length: number;
}

export type OpticId = "reflex" | "holo2x" | "scope4x";
export type UnderId = "grip" | "laser";

export interface HeroWeaponOptions {
  optic?: OpticId;
  suppressor?: boolean;
  under?: UnderId;
}

type XY = readonly [number, number];

const HALF_PI = Math.PI / 2;

/** Where a weapon's magazine sits, so the reload can animate it. */
interface MagSpec {
  z: number;
  y: number;
  /** Length of the body below the magwell. */
  length: number;
  /** Forward offset at the bottom (curved magazines). */
  curve: number;
  width: number;
}

interface WeaponShape {
  muzzleZ: number;
  /** Height of the barrel axis. */
  y: number;
  mag: MagSpec | null;
}

/**
 * Geometry accumulator: parts go into per-slot lists and are merged by
 * `finish()`, which is what keeps a 60-part rifle at six meshes.
 */
class GunKit {
  private readonly buckets = new Map<WeaponSlot, THREE.BufferGeometry[]>();

  constructor(readonly materials: WeaponMaterials) {}

  /**
   * Stores one part.
   *
   * Everything is flattened to non-indexed geometry first: `ExtrudeGeometry` is
   * non-indexed while `BoxGeometry` and `LatheGeometry` are indexed, and
   * `mergeGeometries` refuses to mix the two. Flattening at the leaf keeps the
   * merge (and therefore the draw-call count) exact.
   */
  private push(slot: WeaponSlot, geo: THREE.BufferGeometry): void {
    if (geo.index === null) {
      this.bucket(slot).push(geo);
      return;
    }
    const flat = geo.toNonIndexed();
    geo.dispose();
    this.bucket(slot).push(flat);
  }

  private bucket(slot: WeaponSlot): THREE.BufferGeometry[] {
    const found = this.buckets.get(slot);
    if (found !== undefined) return found;
    const created: THREE.BufferGeometry[] = [];
    this.buckets.set(slot, created);
    return created;
  }

  /** Axis-aligned box, optionally rotated about its own centre. */
  box(
    slot: WeaponSlot,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ): void {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (rx !== 0) geo.rotateX(rx);
    if (ry !== 0) geo.rotateY(ry);
    if (rz !== 0) geo.rotateZ(rz);
    geo.translate(x, y, z);
    this.push(slot, geo);
  }

  /**
   * Chamfered slab from a side profile.
   *
   * `points` are (z, y) pairs in weapon space, extruded across the weapon's
   * width. The bevel is what makes a receiver read as machined metal rather
   * than as a box with sharp, fake edges.
   */
  slab(slot: WeaponSlot, points: readonly XY[], width: number, x = 0, bevel = 0.004): void {
    if (points.length < 3) return;
    const shape = new THREE.Shape();
    points.forEach(([pz, py], index) => {
      // Shape space is (u, y) with u = −z; the rotate below maps it back.
      if (index === 0) shape.moveTo(-pz, py);
      else shape.lineTo(-pz, py);
    });
    shape.closePath();
    const depth = Math.max(0.004, width - bevel * 2);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2,
      curveSegments: 6,
      steps: 1,
    });
    // Shape-x (u) maps onto weapon z, and the extrusion depth onto weapon x.
    geo.rotateY(HALF_PI);
    geo.translate(x - depth / 2, 0, 0);
    geo.computeVertexNormals();
    this.push(slot, geo);
  }

  /** Revolved profile, axis along Z (muzzle devices, scopes, lens housings). */
  lathe(slot: WeaponSlot, profile: readonly XY[], segments: number, x: number, y: number, z: number): void {
    const pts = profile.map(([r, pz]) => new THREE.Vector2(Math.max(0.0004, r), pz));
    const geo = new THREE.LatheGeometry(pts, segments);
    geo.rotateX(HALF_PI);
    geo.translate(x, y, z);
    this.push(slot, geo);
  }

  /** Cylinder along Z (barrels, tubes). */
  tube(slot: WeaponSlot, radius: number, length: number, x: number, y: number, z: number, segments = 12): void {
    const geo = new THREE.CylinderGeometry(radius, radius, length, segments, 1, false);
    geo.rotateX(HALF_PI);
    geo.translate(x, y, z);
    this.push(slot, geo);
  }

  /** Cylinder along Y (pins, turrets, knobs). */
  post(slot: WeaponSlot, radius: number, height: number, x: number, y: number, z: number, segments = 10): void {
    const geo = new THREE.CylinderGeometry(radius, radius, height, segments, 1, false);
    geo.translate(x, y, z);
    this.push(slot, geo);
  }

  /** Cylinder along X (hinge pins, bolt handles, charging handles). */
  pin(slot: WeaponSlot, radius: number, length: number, x: number, y: number, z: number, segments = 8): void {
    const geo = new THREE.CylinderGeometry(radius, radius, length, segments, 1, false);
    geo.rotateZ(HALF_PI);
    geo.translate(x, y, z);
    this.push(slot, geo);
  }

  /** A tapered tube between two points — cage tubes, bipod legs, slings. */
  strut(slot: WeaponSlot, radius: number, from: THREE.Vector3, to: THREE.Vector3, segments = 8): void {
    const length = from.distanceTo(to);
    if (length < 1e-4) return;
    const geo = new THREE.CylinderGeometry(radius, radius, length, segments, 1, false);
    const mid = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);
    const dir = new THREE.Vector3().subVectors(to, from).normalize();
    geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
    geo.translate(mid.x, mid.y, mid.z);
    this.push(slot, geo);
  }

  /**
   * Picatinny rail: a slotted base plus raised cross-lugs.
   *
   * A rail reads at arm's length because of the shadow line between its lugs, so
   * the lugs are separate boxes on a recessed base instead of a single ridge.
   */
  rail(slot: WeaponSlot, length: number, x: number, y: number, z: number): void {
    const base = new THREE.BoxGeometry(0.022, 0.008, length);
    base.translate(x, y, z);
    this.push(slot, base);
    const lugs = Math.max(2, Math.round(length / 0.022));
    const step = length / lugs;
    for (let i = 0; i < lugs; i += 1) {
      const lug = new THREE.BoxGeometry(0.027, 0.006, step * 0.58);
      lug.translate(x, y + 0.007, z + (i + 0.5) * step - length / 2);
      this.push(slot, lug);
    }
  }

  /** Recessed vent strips; they poke 1 mm out of both sides of a handguard. */
  vents(slot: WeaponSlot, count: number, spacing: number, x: number, y: number, z: number, along = 0.012): void {
    for (let i = 0; i < count; i += 1) {
      this.box(slot, 0.052, along, 0.012, x, y, z + (i - (count - 1) / 2) * spacing);
    }
  }

  /** Merges the buckets into one mesh per used slot. Owned geometries die here. */
  finish(name: string): SubAssembly {
    const group = new THREE.Group();
    group.name = name;
    const geometries: THREE.BufferGeometry[] = [];
    for (const [slot, list] of this.buckets) {
      if (list.length === 0) continue;
      const geometry = mergeGeometries(list, false);
      for (const part of list) part.dispose();
      if (geometry === null) continue;
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, this.materials[slot]);
      mesh.castShadow = true;
      mesh.name = `${name}:${slot}`;
      group.add(mesh);
      geometries.push(geometry);
    }
    this.buckets.clear();
    return { group, geometries };
  }
}

interface SubAssembly {
  group: THREE.Group;
  geometries: THREE.BufferGeometry[];
}

/* ------------------------------------------------------------------ parts */

/** Adjustable buffer-tube stock with a rubber butt pad. */
function bufferStock(k: GunKit, z: number, y: number): void {
  k.tube("metal", 0.018, 0.2, 0, y + 0.006, z + 0.1, 10);
  k.slab("polymer", [
    [z + 0.04, y - 0.055],
    [z + 0.15, y - 0.062],
    [z + 0.16, y + 0.05],
    [z + 0.04, y + 0.056],
  ], 0.05, 0, 0.005);
  k.box("rubber", 0.052, 0.11, 0.014, 0, y - 0.004, z + 0.163);
  k.box("metal", 0.02, 0.02, 0.03, 0, y - 0.062, z + 0.13);
}

/** Skeleton / folding stock used by the prototype rifle and the SMG. */
function skeletonStock(k: GunKit, z: number, y: number): void {
  k.strut("metal", 0.011, new THREE.Vector3(0, y + 0.03, z), new THREE.Vector3(0, y + 0.02, z + 0.2));
  k.strut("metal", 0.009, new THREE.Vector3(0, y - 0.03, z), new THREE.Vector3(0, y - 0.03, z + 0.19));
  k.strut("metal", 0.007, new THREE.Vector3(0, y + 0.025, z + 0.09), new THREE.Vector3(0, y - 0.03, z + 0.19));
  k.box("polymer", 0.046, 0.12, 0.03, 0, y - 0.005, z + 0.21);
  k.box("rubber", 0.05, 0.125, 0.012, 0, y - 0.005, z + 0.228);
}

/** Pistol grip with a palm swell and three finger grooves. */
function pistolGrip(k: GunKit, z: number, y: number, wood = false): void {
  const slot: WeaponSlot = wood ? "wood" : "polymer";
  k.slab(slot, [
    [z + 0.005, y - 0.135],
    [z + 0.042, y - 0.13],
    [z + 0.062, y + 0.012],
    [z + 0.014, y + 0.012],
  ], 0.042, 0, 0.006);
  for (let i = 0; i < 3; i += 1) {
    k.box("rubber", 0.038, 0.007, 0.016, 0, y - 0.05 - i * 0.033, z + 0.012 + i * 0.004);
  }
  k.box("rubber", 0.03, 0.1, 0.016, 0, y - 0.055, z + 0.05);
}

/** Trigger guard loop + trigger blade. */
function triggerGroup(k: GunKit, z: number, y: number): void {
  k.slab("metal", [
    [z - 0.004, y - 0.058],
    [z - 0.058, y - 0.055],
    [z - 0.066, y - 0.018],
    [z - 0.032, y - 0.01],
    [z - 0.004, y - 0.016],
  ], 0.016, 0, 0.002);
  k.box("metal", 0.008, 0.03, 0.009, 0, y - 0.032, z - 0.028, 0.22, 0, 0);
}

/** A pair of optic mount rings around a tube of `radius` at height `y`. */
function opticRings(k: GunKit, z: number, y: number, radius: number): void {
  for (const offset of [-0.055, 0.055]) {
    k.post("metal", radius + 0.007, 0.014, 0, y - radius - 0.006, z + offset, 12);
    k.lathe("metal", [
      [radius + 0.002, -0.008],
      [radius + 0.009, -0.008],
      [radius + 0.009, 0.008],
      [radius + 0.002, 0.008],
    ], 14, 0, y, z + offset);
  }
}

/** Red dot sight: mount, hood, tinted window and rear aperture. */
function redDot(k: GunKit, z: number, y: number): void {
  k.box("metal", 0.034, 0.014, 0.05, 0, y + 0.007, z);
  k.lathe("metal", [
    [0.019, -0.014],
    [0.019, 0.014],
    [0, 0.014],
  ], 16, 0, y + 0.028, z);
  k.box("rubber", 0.03, 0.03, 0.006, 0, y + 0.028, z - 0.02);
  k.box("glass", 0.028, 0.028, 0.002, 0, y + 0.028, z + 0.015);
  k.box("accent", 0.008, 0.008, 0.002, 0, y + 0.028, z + 0.017);
}

/** Magnified optic: body, objective bell, tinted lens, turrets, magnification ring. */
function scope(k: GunKit, z: number, y: number, length: number, radius: number, sunshade = true): void {
  k.lathe("metal", [
    [radius * 0.72, -length / 2],
    [radius, -length / 2 + 0.03],
    [radius, length / 2 - 0.03],
    [radius * 0.78, length / 2],
  ], 18, 0, y, z);
  k.lathe("metal", [
    [0, -0.014],
    [radius * 1.14, -0.014],
    [radius * 1.14, 0.012],
    [radius * 0.94, 0.012],
  ], 18, 0, y, z - length / 2 - 0.004);
  k.box("glass", radius * 1.45, radius * 1.45, 0.002, 0, y, z - length / 2 - 0.002);
  if (sunshade) {
    k.lathe("metal", [
      [radius * 1.08, -0.05],
      [radius * 1.14, -0.05],
      [radius * 1.14, 0],
      [radius * 1.08, 0],
    ], 18, 0, y, z - length / 2 - 0.028);
  }
  k.post("metal", 0.011, 0.016, 0, y + radius + 0.006, z, 10);
  k.pin("metal", 0.011, 0.016, radius + 0.006, y, z, 10);
  k.lathe("metal", [
    [radius * 0.88, 0],
    [radius * 1.05, 0],
    [radius * 1.05, 0.012],
    [radius * 0.88, 0.012],
  ], 16, 0, y, z + length / 2 - 0.05);
  opticRings(k, z, y, radius);
}

/* ------------------------------------------------------------- weapons */

function buildPistol(k: GunKit): WeaponShape {
  const y = 0.032;
  k.slab("metal", [
    [-0.2, y + 0.029],
    [0.072, y + 0.029],
    [0.078, y + 0.012],
    [0.07, y - 0.011],
    [-0.19, y - 0.011],
  ], 0.044, 0, 0.003);
  // Rear cocking serrations.
  for (let i = 0; i < 5; i += 1) {
    k.box("rubber", 0.046, 0.02, 0.004, 0, y + 0.011, 0.048 + i * 0.008);
  }
  k.slab("polymer", [
    [-0.16, y - 0.028],
    [0.068, y - 0.026],
    [0.068, y - 0.052],
    [-0.05, y - 0.056],
    [-0.12, y - 0.048],
  ], 0.04, 0);
  k.rail("metal", 0.07, 0, y - 0.031, -0.1);
  triggerGroup(k, -0.05, y - 0.018);
  pistolGrip(k, -0.055, y - 0.018);
  k.tube("metal", 0.0085, 0.05, 0, y + 0.006, -0.208, 10);
  k.lathe("metal", [
    [0.0085, 0],
    [0.0115, 0],
    [0.0115, 0.006],
    [0.0085, 0.006],
  ], 12, 0, y + 0.006, -0.232);
  k.box("metal", 0.006, 0.009, 0.006, 0, y + 0.034, -0.186);
  k.box("rubber", 0.026, 0.007, 0.009, 0, y + 0.033, 0.06);
  k.box("metal", 0.04, 0.013, 0.052, 0, y - 0.152, -0.042);
  return {
    muzzleZ: -0.245,
    y: y + 0.006,
    mag: { z: -0.045, y: y - 0.02, length: 0.11, curve: 0, width: 0.036 },
  };
}

function buildSmg(k: GunKit): WeaponShape {
  const y = 0.02;
  k.slab("polymer", [
    [-0.2, y + 0.046],
    [0.155, y + 0.046],
    [0.155, y - 0.05],
    [-0.2, y - 0.05],
  ], 0.052, 0, 0.005);
  k.slab("metal", [
    [-0.205, y + 0.062],
    [0.145, y + 0.062],
    [0.145, y + 0.046],
    [-0.205, y + 0.046],
  ], 0.048, 0, 0.003);
  k.rail("metal", 0.2, 0, y + 0.068, -0.03);
  k.slab("polymer", [
    [-0.2, y + 0.042],
    [-0.42, y + 0.036],
    [-0.42, y - 0.022],
    [-0.2, y - 0.022],
  ], 0.05, 0, 0.004);
  k.vents("rubber", 4, 0.045, 0, y + 0.018, -0.33);
  k.rail("metal", 0.16, 0, y - 0.028, -0.31);
  k.tube("metal", 0.011, 0.13, 0, y + 0.008, -0.47, 12);
  k.lathe("metal", [
    [0.011, 0],
    [0.018, 0],
    [0.018, 0.03],
    [0.011, 0.032],
  ], 12, 0, y + 0.008, -0.55);
  k.vents("rubber", 3, 0.007, 0, y + 0.008, -0.55, 0.019);
  pistolGrip(k, 0.055, y);
  triggerGroup(k, -0.005, y);
  skeletonStock(k, 0.155, y + 0.02);
  k.box("metal", 0.03, 0.014, 0.03, 0, y + 0.078, 0.05);
  // Folding-stock hinge.
  k.pin("metal", 0.008, 0.05, 0.028, y + 0.03, 0.15);
  return {
    muzzleZ: -0.58,
    y: y + 0.008,
    mag: { z: -0.05, y: y - 0.045, length: 0.2, curve: 0.012, width: 0.034 },
  };
}

function buildAr(k: GunKit, variant: "m4" | "ak" | "acrx"): WeaponShape {
  const y = 0.015;
  const wood = variant === "ak";
  const furn: WeaponSlot = wood ? "wood" : "polymer";
  // Lower receiver + upper receiver, split at the magwell so the seam reads.
  k.slab("metal", [
    [-0.16, y + 0.01],
    [0.15, y + 0.01],
    [0.15, y - 0.045],
    [-0.02, y - 0.052],
    [-0.16, y - 0.032],
  ], 0.05, 0, 0.004);
  k.slab(furn, [
    [-0.17, y + 0.056],
    [0.14, y + 0.046],
    [0.14, y + 0.01],
    [-0.17, y + 0.01],
  ], 0.048, 0, 0.004);
  k.rail("metal", 0.26, 0, y + 0.061, -0.02);
  // Ejection port, brass deflector and forward assist.
  k.box("rubber", 0.052, 0.02, 0.055, 0, y + 0.028, -0.05);
  if (!wood) {
    k.box("metal", 0.014, 0.018, 0.03, 0.028, y + 0.034, -0.09, 0, 0, 0.3);
    k.post("metal", 0.008, 0.024, 0.028, y + 0.036, 0.06, 8);
  }
  // Railed, vented handguard with a heat-shield lip.
  const guard = variant === "acrx" ? 0.3 : 0.26;
  const guardZ = -0.17 - guard;
  k.slab(furn, [
    [-0.17, y + 0.046],
    [guardZ, y + 0.04],
    [guardZ, y - 0.014],
    [-0.17, y - 0.014],
  ], 0.05, 0, 0.004);
  k.rail("metal", guard * 0.9, 0, y + 0.051, -0.17 - guard / 2);
  k.vents("rubber", 6, 0.032, 0, y + 0.016, -0.17 - guard / 2);
  k.rail("metal", guard * 0.7, 0, y - 0.026, -0.17 - guard / 2);
  // Barrel, gas block, muzzle device.
  const barrelTip = guardZ - 0.2;
  k.tube("metal", 0.0095, 0.26, 0, y + 0.012, guardZ - 0.1, 12);
  k.box("metal", 0.024, 0.03, 0.035, 0, y + 0.032, guardZ - 0.03);
  k.lathe("metal", [
    [0.0095, 0],
    [0.016, 0],
    [0.016, 0.05],
    [0.013, 0.056],
    [0.0095, 0.056],
  ], 14, 0, y + 0.012, barrelTip + 0.03);
  if (variant === "acrx") {
    k.lathe("accent", [
      [0.017, 0],
      [0.021, 0.008],
      [0.021, 0.03],
      [0.017, 0.038],
    ], 14, 0, y + 0.012, barrelTip + 0.062);
  }
  pistolGrip(k, 0.075, y - 0.01, wood);
  triggerGroup(k, 0.02, y);
  if (variant === "acrx") skeletonStock(k, 0.155, y + 0.01);
  else if (wood) {
    k.slab("wood", [
      [0.15, y + 0.05],
      [0.33, y + 0.022],
      [0.345, y - 0.042],
      [0.15, y - 0.05],
    ], 0.045, 0, 0.005);
    k.box("rubber", 0.048, 0.1, 0.014, 0, y - 0.008, 0.35);
  } else bufferStock(k, 0.15, y + 0.012);
  return {
    muzzleZ: barrelTip,
    y: y + 0.012,
    mag: {
      z: wood ? -0.035 : -0.03,
      y: y - 0.048,
      length: wood ? 0.2 : 0.16,
      curve: wood ? 0.05 : 0.026,
      width: 0.036,
    },
  };
}

function buildShotgun(k: GunKit): WeaponShape {
  const y = 0.012;
  k.slab("metal", [
    [-0.14, y + 0.046],
    [0.14, y + 0.04],
    [0.14, y - 0.05],
    [-0.14, y - 0.046],
  ], 0.05, 0, 0.004);
  k.tube("metal", 0.017, 0.62, 0, y + 0.032, -0.46, 14);
  k.tube("metal", 0.013, 0.5, 0, y - 0.014, -0.4, 12);
  k.box("metal", 0.036, 0.062, 0.03, 0, y + 0.008, -0.62);
  k.lathe("metal", [
    [0.017, 0],
    [0.02, 0],
    [0.02, 0.012],
    [0.017, 0.012],
  ], 14, 0, y + 0.032, -0.775);
  // Ribbed wooden pump.
  k.slab("wood", [
    [-0.28, y + 0.008],
    [-0.52, y + 0.004],
    [-0.52, y - 0.046],
    [-0.28, y - 0.046],
  ], 0.052, 0, 0.005);
  for (let i = 0; i < 5; i += 1) k.box("rubber", 0.054, 0.006, 0.012, 0, y - 0.022, -0.31 - i * 0.045);
  // Wood stock, recoil pad, trigger group, bead sight.
  k.slab("wood", [
    [0.13, y + 0.03],
    [0.34, y - 0.018],
    [0.35, y - 0.076],
    [0.13, y - 0.056],
  ], 0.048, 0, 0.006);
  k.box("rubber", 0.05, 0.095, 0.016, 0, y - 0.046, 0.358);
  pistolGrip(k, 0.09, y - 0.014, true);
  triggerGroup(k, 0.02, y);
  k.box("metal", 0.008, 0.012, 0.008, 0, y + 0.05, -0.72);
  // Brass bead on the rib.
  k.lathe("accent", [
    [0.003, 0],
    [0.003, 0.006],
  ], 8, 0, y + 0.036, -0.76);
  return { muzzleZ: -0.79, y: y + 0.032, mag: null };
}

function buildDmr(k: GunKit): WeaponShape {
  const y = 0.014;
  k.slab("metal", [
    [-0.2, y + 0.022],
    [0.18, y + 0.016],
    [0.18, y - 0.056],
    [-0.16, y - 0.06],
  ], 0.05, 0, 0.004);
  k.slab("wood", [
    [-0.2, y + 0.056],
    [0.16, y + 0.042],
    [0.16, y + 0.022],
    [-0.2, y + 0.022],
  ], 0.046, 0, 0.004);
  k.tube("metal", 0.011, 0.56, 0, y + 0.012, -0.48, 14);
  k.lathe("metal", [
    [0.011, 0],
    [0.019, 0],
    [0.019, 0.045],
    [0.011, 0.05],
  ], 14, 0, y + 0.012, -0.75);
  k.slab("wood", [
    [-0.2, y + 0.046],
    [-0.5, y + 0.036],
    [-0.5, y - 0.016],
    [-0.2, y - 0.016],
  ], 0.052, 0, 0.005);
  k.vents("rubber", 5, 0.04, 0, y + 0.014, -0.35);
  k.box("metal", 0.022, 0.032, 0.14, 0.028, y + 0.03, 0);
  // Thumbhole stock + cheek rest.
  k.slab("wood", [
    [0.18, y + 0.052],
    [0.42, y + 0.02],
    [0.44, y - 0.062],
    [0.18, y - 0.06],
  ], 0.05, 0, 0.006);
  k.box("rubber", 0.03, 0.05, 0.2, 0, y + 0.056, 0.3);
  pistolGrip(k, 0.1, y - 0.018, true);
  triggerGroup(k, 0.03, y);
  return {
    muzzleZ: -0.8,
    y: y + 0.012,
    mag: { z: -0.04, y: y - 0.056, length: 0.12, curve: 0.012, width: 0.034 },
  };
}

function buildSniper(k: GunKit): WeaponShape {
  const y = 0.016;
  k.slab("metal", [
    [-0.26, y + 0.032],
    [0.16, y + 0.026],
    [0.16, y - 0.052],
    [-0.22, y - 0.058],
  ], 0.048, 0, 0.004);
  k.tube("metal", 0.013, 0.72, 0, y + 0.014, -0.6, 14);
  // Fluting: thin rings along the barrel.
  for (let i = 0; i < 4; i += 1) {
    k.lathe("rubber", [
      [0.0132, 0],
      [0.0152, 0.002],
      [0.0152, 0.012],
      [0.0132, 0.014],
    ], 12, 0, y + 0.014, -0.42 - i * 0.11);
  }
  k.lathe("metal", [
    [0.013, 0],
    [0.022, 0],
    [0.022, 0.06],
    [0.017, 0.07],
    [0.013, 0.07],
  ], 14, 0, y + 0.014, -0.95);
  k.vents("rubber", 3, 0.016, 0, y + 0.014, -0.915, 0.007);
  // Chassis stock, cheek piece, folding hinge.
  k.slab("polymer", [
    [0.16, y + 0.032],
    [0.46, y + 0.012],
    [0.47, y - 0.062],
    [0.16, y - 0.06],
  ], 0.05, 0, 0.007);
  k.box("rubber", 0.052, 0.05, 0.2, 0, y + 0.046, 0.32);
  k.box("rubber", 0.05, 0.11, 0.016, 0, y - 0.022, 0.478);
  k.pin("metal", 0.008, 0.055, 0, y - 0.02, 0.2);
  pistolGrip(k, 0.09, y - 0.014);
  triggerGroup(k, 0.03, y);
  return {
    muzzleZ: -1.02,
    y: y + 0.014,
    mag: { z: -0.035, y: y - 0.05, length: 0.085, curve: 0.006, width: 0.032 },
  };
}

function buildLmg(k: GunKit): WeaponShape {
  const y = 0.016;
  k.slab("metal", [
    [-0.24, y + 0.062],
    [0.2, y + 0.05],
    [0.2, y - 0.062],
    [-0.24, y - 0.062],
  ], 0.06, 0, 0.005);
  k.slab("metal", [
    [-0.24, y + 0.086],
    [0.06, y + 0.076],
    [0.06, y + 0.062],
    [-0.24, y + 0.062],
  ], 0.056, 0, 0.004);
  k.box("metal", 0.03, 0.018, 0.12, 0, y + 0.098, -0.08);
  // Perforated barrel shroud.
  k.tube("metal", 0.026, 0.34, 0, y + 0.025, -0.44, 16);
  for (let i = 0; i < 7; i += 1) {
    k.lathe("rubber", [
      [0.0262, 0],
      [0.0286, 0.002],
      [0.0286, 0.014],
      [0.0262, 0.016],
    ], 14, 0, y + 0.025, -0.3 - i * 0.045);
  }
  k.tube("metal", 0.012, 0.3, 0, y + 0.025, -0.62, 12);
  k.lathe("metal", [
    [0.012, 0],
    [0.018, 0],
    [0.018, 0.05],
    [0.012, 0.056],
  ], 14, 0, y + 0.025, -0.75);
  // Bipod.
  for (const sx of [-1, 1]) {
    k.strut("metal", 0.006, new THREE.Vector3(0, y + 0.008, -0.55), new THREE.Vector3(sx * 0.09, y - 0.16, -0.62));
    k.box("rubber", 0.02, 0.014, 0.03, sx * 0.09, y - 0.17, -0.63);
  }
  // Belt box + visible belt link.
  k.box("metal", 0.07, 0.11, 0.13, -0.07, y - 0.078, -0.03);
  k.box("accent", 0.012, 0.02, 0.1, -0.035, y - 0.022, -0.03);
  pistolGrip(k, 0.11, y - 0.01);
  triggerGroup(k, 0.05, y);
  k.slab("polymer", [
    [0.2, y + 0.046],
    [0.36, y + 0.022],
    [0.37, y - 0.052],
    [0.2, y - 0.062],
  ], 0.05, 0, 0.006);
  k.box("rubber", 0.052, 0.105, 0.014, 0, y - 0.018, 0.375);
  return {
    muzzleZ: -0.79,
    y: y + 0.025,
    mag: { z: -0.03, y: y - 0.078, length: 0.11, curve: 0, width: 0.07 },
  };
}

/** Fits an optic to the top rail. */
function attachOptic(k: GunKit, optic: OpticId, y: number, z: number): void {
  const railY = y + 0.062;
  if (optic === "reflex") redDot(k, z, railY + 0.003);
  else if (optic === "holo2x") {
    k.box("metal", 0.034, 0.02, 0.09, 0, railY + 0.01, z);
    k.lathe("metal", [
      [0.021, 0],
      [0.021, 0.07],
      [0, 0.07],
    ], 14, 0, railY + 0.038, z);
    k.box("glass", 0.03, 0.03, 0.002, 0, railY + 0.038, z - 0.03);
    k.box("accent", 0.01, 0.01, 0.002, 0, railY + 0.038, z - 0.032);
  } else {
    scope(k, z, railY + 0.038, 0.24, 0.026);
  }
}

/** Fits a suppressor, returning the new muzzle position. */
function attachSuppressor(k: GunKit, muzzleZ: number, y: number): number {
  k.tube("metal", 0.024, 0.19, 0, y, muzzleZ - 0.085, 16);
  k.lathe("metal", [
    [0.024, 0],
    [0.026, 0.004],
    [0.026, 0.034],
    [0.024, 0.04],
  ], 16, 0, y, muzzleZ + 0.01);
  k.lathe("rubber", [
    [0.0245, 0],
    [0.0245, 0.01],
    [0, 0.01],
  ], 16, 0, y, muzzleZ - 0.185);
  return muzzleZ - 0.19;
}

/** Fits an under-barrel grip or laser. */
function attachUnder(k: GunKit, under: UnderId, y: number, z: number): void {
  if (under === "grip") {
    k.slab("polymer", [
      [z + 0.02, y - 0.02],
      [z + 0.058, y - 0.026],
      [z + 0.042, y - 0.115],
      [z + 0.004, y - 0.11],
    ], 0.034, 0, 0.004);
    k.box("rubber", 0.036, 0.03, 0.014, 0, y - 0.09, z + 0.024);
  } else {
    k.box("metal", 0.028, 0.026, 0.05, 0, y - 0.026, z);
    k.lathe("accent", [
      [0.008, 0],
      [0.008, 0.006],
      [0, 0.006],
    ], 10, 0, y - 0.026, z - 0.026);
  }
}

/** Builds a standalone magazine (animated by the reload). */
function buildMagazine(materials: WeaponMaterials, spec: MagSpec): SubAssembly {
  const kit = new GunKit(materials);
  const z = spec.z;
  const top = 0;
  const bottom = -spec.length;
  kit.slab("metal", [
    [z - spec.width / 2, top],
    [z + spec.width / 2, top],
    [z + spec.width / 2 + spec.curve, bottom],
    [z - spec.width / 2 + spec.curve, bottom],
  ], spec.width * 0.92, 0, 0.003);
  // Witness ribs + floor plate.
  const ribs = 3;
  for (let i = 0; i < ribs; i += 1) {
    const t = (i + 1) / (ribs + 1);
    kit.box("rubber", spec.width * 0.98, 0.006, spec.width,
      0, top + (bottom - top) * t, z + spec.curve * t);
  }
  kit.box("metal", spec.width * 1.05, 0.012, spec.width * 1.15, 0, bottom - 0.004, z + spec.curve);
  const assembly = kit.finish("magazine");
  assembly.group.position.set(0, spec.y, 0);
  return assembly;
}

export const HERO_WEAPON_IDS: readonly string[] = [
  "p9", "vector", "m4", "ak", "m870", "svd", "m249", "awm", "acrx",
];

/**
 * Builds the hero model for a weapon definition id.
 *
 * Unknown ids fall back to the AR silhouette rather than throwing: the Armory
 * and the view model both call this with whatever the profile happens to hold.
 */
export function buildHeroWeapon(
  defId: string,
  cls: string,
  materials: WeaponMaterials,
  options: HeroWeaponOptions = {},
): HeroWeapon {
  const kit = new GunKit(materials);
  let shape: WeaponShape;
  switch (defId) {
    case "p9":
      shape = buildPistol(kit);
      break;
    case "vector":
      shape = buildSmg(kit);
      break;
    case "m870":
      shape = buildShotgun(kit);
      break;
    case "svd":
      shape = buildDmr(kit);
      break;
    case "awm":
      shape = buildSniper(kit);
      break;
    case "m249":
      shape = buildLmg(kit);
      break;
    case "ak":
      shape = buildAr(kit, "ak");
      break;
    case "acrx":
      shape = buildAr(kit, "acrx");
      break;
    default:
      shape = buildAr(kit, "m4");
      break;
  }

  let muzzleZ = shape.muzzleZ;
  if (options.suppressor === true) muzzleZ = attachSuppressor(kit, muzzleZ, shape.y);
  if (options.under !== undefined && cls !== "sniper" && cls !== "dmr" && cls !== "shotgun") {
    attachUnder(kit, options.under, shape.y, -0.3);
  }
  // Optic in its own assembly so a caller can hide or animate it independently.
  let optic: SubAssembly | null = null;
  if (options.optic !== undefined) {
    const opticKit = new GunKit(materials);
    attachOptic(opticKit, options.optic, shape.y, -0.02);
    optic = opticKit.finish("optic");
  }

  // Charging handle / bolt, on the platform-correct side.
  const leftSide = defId === "ak" || defId === "acrx";
  const boltKit = new GunKit(materials);
  boltKit.box("metal", 0.03, 0.014, 0.05, leftSide ? -0.028 : 0.028, shape.y + 0.04, 0.0);
  boltKit.box("rubber", 0.014, 0.014, 0.02, leftSide ? -0.044 : 0.044, shape.y + 0.04, 0.0);
  const bolt = boltKit.finish("bolt");

  const body = kit.finish(`hero:${defId}`);
  const magazine = shape.mag === null ? null : buildMagazine(materials, shape.mag);

  const group = new THREE.Group();
  group.name = `hero:${defId}`;
  group.add(body.group, bolt.group);
  if (magazine !== null) group.add(magazine.group);
  if (optic !== null) group.add(optic.group);

  const anchor = new THREE.Object3D();
  anchor.name = "muzzle";
  anchor.position.set(0, shape.y, muzzleZ);
  group.add(anchor);

  const geometries: THREE.BufferGeometry[] = [...body.geometries, ...bolt.geometries];
  if (magazine !== null) geometries.push(...magazine.geometries);
  if (optic !== null) geometries.push(...optic.geometries);

  return {
    group,
    muzzle: anchor,
    mag: magazine === null ? null : magazine.group,
    bolt: bolt.group,
    optic: optic === null ? null : optic.group,
    geometries,
    length: Math.abs(muzzleZ) + 0.2,
  };
}
