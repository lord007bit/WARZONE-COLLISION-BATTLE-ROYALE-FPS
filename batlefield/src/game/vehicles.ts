// ============================================================
// VEHICLES — drivable tactical truck & light assault buggy
// ============================================================
//
// Physics and the arcade handling model are unchanged from Phase 2; what changed
// in 4B.3 is what you see. The old models were axis-aligned boxes (a cab cube, a
// hood cube, a bed cube, four cylinders). These are contoured vehicles:
//
//   • truck — sloped hood, chamfered cab with a raked windscreen, side steps,
//     grille guard and bull bar, cargo bed with ribbed walls, tailgate, spare
//     wheel, two jerry cans, a roof marker bar, seats/dash/wheel behind tinted
//     glass, and four independently spinning treaded wheels with rims;
//   • buggy — extruded tub with a cut-down cockpit, sloped nose, tube bumper,
//     full roll cage with cross bracing, harness seats, quick-release wheel,
//     rear-mounted spare and an antenna.
//
// Both use PBR paint (metalness/roughness from the world's `MaterialLibrary` when
// one exists, so the paint picks up the same maps as the scenery) plus matte
// rubber tyres, tinted glass and emissive head/tail lights.
//
// Ownership: every geometry and material a vehicle creates is private to it and
// is released in `dispose()`, which `VehicleManager.clear()` calls — the old
// implementation leaked nine geometries and four materials per respawn.

import * as THREE from "three";
import { terrainHeight, type VehicleSpawn } from "./world";
import { InputState } from "./player";
import { clamp, damp, type AABB } from "./utils";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { MaterialLibrary, SurfaceName } from "./materials";
import { DEFAULT_KEYBINDS, held, type Keybinds } from "@/lib/keybinds";

export type VehicleKind = "truck" | "buggy";

/** Shared up axis (avoids allocating one per physics step). */
const UP = new THREE.Vector3(0, 1, 0);

/**
 * The slice of the world the vehicles need (structural, so the head-less soak
 * test can drive them without building the island).
 */
export interface VehicleWorld {
  colliders: AABB[];
  collidersNear(x: number, z: number, r: number, out: number[]): number[];
  vehicleSpawns: VehicleSpawn[];
}

type Slot = "paint" | "dark" | "glass" | "rubber" | "light" | "liner" | "rim";

/** Accumulates part geometry per material, then merges into one mesh per slot. */
class VehicleKit {
  private readonly buckets = new Map<Slot, THREE.BufferGeometry[]>();

  private bucket(slot: Slot): THREE.BufferGeometry[] {
    const found = this.buckets.get(slot);
    if (found !== undefined) return found;
    const created: THREE.BufferGeometry[] = [];
    this.buckets.set(slot, created);
    return created;
  }

  /** Flattens indexed primitives so a mixed merge always succeeds. */
  private push(slot: Slot, geo: THREE.BufferGeometry): void {
    if (geo.index === null) {
      this.bucket(slot).push(geo);
      return;
    }
    const flat = geo.toNonIndexed();
    geo.dispose();
    this.bucket(slot).push(flat);
  }

  box(slot: Slot, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (rx !== 0) geo.rotateX(rx);
    if (ry !== 0) geo.rotateY(ry);
    if (rz !== 0) geo.rotateZ(rz);
    geo.translate(x, y, z);
    this.push(slot, geo);
  }

  cylinder(slot: Slot, rTop: number, rBottom: number, len: number, x: number, y: number, z: number, axis: "x" | "y" | "z" = "y", segments = 12): void {
    const geo = new THREE.CylinderGeometry(rTop, rBottom, len, segments, 1, false);
    if (axis === "x") geo.rotateZ(Math.PI / 2);
    else if (axis === "z") geo.rotateX(Math.PI / 2);
    geo.translate(x, y, z);
    this.push(slot, geo);
  }

  /** Tube between two points — roll cage, bull bar, exhaust. */
  strut(slot: Slot, radius: number, from: THREE.Vector3, to: THREE.Vector3, segments = 8): void {
    const length = from.distanceTo(to);
    if (length < 1e-4) return;
    const geo = new THREE.CylinderGeometry(radius, radius, length, segments, 1, false);
    const mid = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);
    const dir = new THREE.Vector3().subVectors(to, from).normalize();
    geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir));
    geo.translate(mid.x, mid.y, mid.z);
    this.push(slot, geo);
  }

  /**
   * Extruded side profile.
   *
   * `profile` is a list of (z, y) points; the result is extruded along X by
   * `width` and centred on `x`. This is what gives the truck a raked windscreen
   * and a sloped hood instead of three stacked cubes.
   */
  profile(slot: Slot, points: [number, number][], width: number, x = 0, bevel = 0.03): void {
    if (points.length < 3) return;
    const shape = new THREE.Shape();
    shape.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i += 1) shape.lineTo(points[i][0], points[i][1]);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: width,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 1,
      steps: 1,
    });
    // The profile is drawn in (z, y); rotate so it lies in the Z-Y plane.
    geo.rotateY(-Math.PI / 2);
    geo.translate(x + width / 2, 0, 0);
    geo.computeVertexNormals();
    this.push(slot, geo);
  }

  torus(slot: Slot, radius: number, tube: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): void {
    const geo = new THREE.TorusGeometry(radius, tube, 8, 18);
    if (rx !== 0) geo.rotateX(rx);
    if (ry !== 0) geo.rotateY(ry);
    if (rz !== 0) geo.rotateZ(rz);
    geo.translate(x, y, z);
    this.push(slot, geo);
  }

  finish(parent: THREE.Object3D, materials: Record<Slot, THREE.Material>, name: string): THREE.BufferGeometry[] {
    const geometries: THREE.BufferGeometry[] = [];
    for (const [slot, list] of this.buckets) {
      if (list.length === 0) continue;
      const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
      if (merged === null) {
        for (const part of list) part.dispose();
        continue;
      }
      // A multi-part slot is copied by the merge, so the inputs can go.
      if (list.length > 1) for (const part of list) part.dispose();
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, materials[slot]);
      mesh.name = `${name}:${slot}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      geometries.push(merged);
    }
    this.buckets.clear();
    return geometries;
  }
}

/** One drivable vehicle: physics state plus a merged, multi-material hull. */
export class Vehicle {
  kind: VehicleKind;
  pos = new THREE.Vector3();
  heading = 0;
  speed = 0;
  steer = 0;
  hp: number;
  maxHp: number;
  dead = false;
  occupied = false;
  mesh = new THREE.Group();
  wheels: THREE.Group[] = [];
  frontWheels: THREE.Group[] = [];
  smokeAcc = 0;
  seatOffset = new THREE.Vector3();
  /** Radius used to convert road speed into wheel spin. */
  readonly wheelRadius: number;
  private bodyMats: THREE.MeshStandardMaterial[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly headlightMats: THREE.MeshStandardMaterial[] = [];
  /** Reused collider list (this runs for every vehicle, every frame). */
  private readonly nearColliders: number[] = [];
  /** Reused lateral axis for the slope tilt. */
  private readonly sideScratch = new THREE.Vector3();

  constructor(kind: VehicleKind, x: number, z: number, rot: number, library?: MaterialLibrary) {
    this.kind = kind;
    this.pos.set(x, terrainHeight(x, z), z);
    this.heading = rot;
    this.hp = this.maxHp = kind === "truck" ? 260 : 150;
    this.wheelRadius = kind === "truck" ? 0.48 : 0.5;
    this.build(library);
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.y = rot;
  }

  private surface(
    library: MaterialLibrary | undefined,
    name: SurfaceName,
    color: number,
    roughness: number,
    metalness: number,
  ): THREE.MeshStandardMaterial {
    if (library === undefined) return new THREE.MeshStandardMaterial({ color, roughness, metalness });
    const material = library.get(name).clone();
    material.color.setHex(color);
    material.roughness = roughness;
    material.metalness = metalness;
    return material;
  }

  /** Builds the hull, then the four wheels (each its own group so it can spin). */
  private build(library?: MaterialLibrary): void {
    const isTruck = this.kind === "truck";
    const paint = this.surface(library, "metalPainted", isTruck ? 0x4a5340 : 0x8a7a52, 0.62, 0.22);
    const dark = this.surface(library, "metalDark", 0x1e2124, 0.68, 0.45);
    const glass = this.surface(library, "glass", 0x1b2a33, 0.14, 0.5);
    glass.transparent = true;
    glass.opacity = 0.62;
    const rubber = this.surface(library, "metalPainted", 0x141516, 0.96, 0.02);
    const liner = this.surface(library, "metalPainted", 0x25282a, 0.92, 0.08);
    const rim = this.surface(library, "steel", 0x6d7378, 0.42, 0.7);
    const light = new THREE.MeshStandardMaterial({
      color: 0xfff3cf,
      emissive: 0xffe9a8,
      emissiveIntensity: 2.4,
      roughness: 0.3,
      metalness: 0.1,
    });
    this.bodyMats = [paint, dark, glass, rubber, liner];
    this.materials.push(paint, dark, glass, rubber, liner, rim, light);
    this.headlightMats.push(light);

    const kit = new VehicleKit();
    if (isTruck) this.buildTruck(kit);
    else this.buildBuggy(kit);
    this.geometries.push(
      ...kit.finish(this.mesh, { paint, dark, glass, rubber, liner, light, rim }, this.kind),
    );

    this.buildWheels(isTruck ? [[-0.98, 1.32], [0.98, 1.32], [-0.98, -1.5], [0.98, -1.5]] : [[-0.82, 1.02], [0.82, 1.02], [-0.82, -1.06], [0.82, -1.06]], rubber, rim);
  }

  /** Tactical 4×4: crew cab, cargo bed, bull bar, spare, jerry cans. */
  private buildTruck(kit: VehicleKit): void {
    // Chassis rail.
    kit.profile("dark", [[-2.75, 0.42], [2.55, 0.42], [2.55, 0.66], [-2.75, 0.66]], 1.7, 0, 0.02);
    // Hood, raked from the windscreen down to the grille.
    kit.profile("paint", [[0.55, 0.7], [2.45, 0.7], [2.45, 1.02], [0.55, 1.18]], 1.92, 0, 0.04);
    // Cab with raked windscreen and chamfered roof.
    kit.profile(
      "paint",
      [[-1.35, 0.7], [0.6, 0.7], [0.6, 1.2], [0.32, 1.72], [-1.2, 1.74], [-1.35, 1.62]],
      1.9,
      0,
      0.04,
    );
    // Windscreen, side windows, rear window (tinted).
    kit.box("glass", 1.72, 0.62, 0.06, 0, 1.44, 0.42, -0.42);
    kit.box("glass", 0.05, 0.44, 0.9, -0.94, 1.44, -0.4);
    kit.box("glass", 0.05, 0.44, 0.9, 0.94, 1.44, -0.4);
    kit.box("glass", 1.7, 0.42, 0.05, 0, 1.42, -1.22);
    // Grille, bull bar, skid plate.
    kit.box("dark", 1.8, 0.3, 0.08, 0, 0.86, 2.46);
    kit.strut("dark", 0.055, new THREE.Vector3(-0.9, 0.62, 2.5), new THREE.Vector3(-0.9, 1.3, 2.62));
    kit.strut("dark", 0.055, new THREE.Vector3(0.9, 0.62, 2.5), new THREE.Vector3(0.9, 1.3, 2.62));
    kit.strut("dark", 0.055, new THREE.Vector3(-0.9, 1.3, 2.62), new THREE.Vector3(0.9, 1.3, 2.62));
    kit.strut("dark", 0.05, new THREE.Vector3(-0.62, 0.92, 2.6), new THREE.Vector3(0.62, 0.92, 2.6));
    kit.box("dark", 1.6, 0.12, 0.5, 0, 0.5, 2.4);
    // Cargo bed: ribbed walls, floor, tailgate.
    kit.profile("paint", [[-2.7, 0.66], [-1.3, 0.66], [-1.3, 1.44], [-2.7, 1.44]], 1.94, 0, 0.03);
    kit.box("liner", 1.7, 0.06, 1.32, 0, 0.74, -2.0);
    kit.box("paint", 1.62, 0.66, 0.07, 0, 1.06, -2.72);
    for (let i = 0; i < 4; i += 1) kit.box("liner", 0.04, 0.6, 1.3, -0.86 + i * 0.57, 1.06, -2.0);
    // Side steps.
    kit.box("dark", 0.16, 0.08, 1.5, -1.02, 0.5, -0.35);
    kit.box("dark", 0.16, 0.08, 1.5, 1.02, 0.5, -0.35);
    // Spare wheel on the tailgate + two jerry cans in the bed.
    kit.cylinder("rubber", 0.5, 0.5, 0.26, 0, 1.2, -2.86, "z", 16);
    kit.cylinder("rim", 0.24, 0.24, 0.28, 0, 1.2, -2.88, "z", 12);
    for (const jx of [-0.5, 0.5]) {
      kit.box("dark", 0.32, 0.44, 0.2, jx, 1.0, -2.42);
      kit.box("dark", 0.08, 0.1, 0.21, jx, 1.24, -2.42);
    }
    // Marker bar on the roof.
    kit.box("dark", 0.9, 0.06, 0.12, 0, 1.8, -0.3);
    for (let i = -2; i <= 2; i += 1) kit.box("light", 0.1, 0.05, 0.06, i * 0.18, 1.84, -0.3);
    // Interior: two seats, dash, steering wheel (visible through the glass).
    for (const sx of [-0.44, 0.44]) {
      kit.box("liner", 0.46, 0.14, 0.46, sx, 0.86, -0.3);
      kit.box("liner", 0.46, 0.5, 0.12, sx, 1.12, -0.56, 0.12);
      kit.box("liner", 0.2, 0.26, 0.1, sx, 1.32, -0.58);
    }
    kit.box("dark", 1.7, 0.18, 0.3, 0, 1.08, 0.32);
    kit.torus("dark", 0.16, 0.022, 0.44, 1.16, 0.16, -0.85, -0.1);
    // Headlights, indicators, brake lights.
    kit.box("light", 0.34, 0.2, 0.06, -0.68, 0.96, 2.5);
    kit.box("light", 0.34, 0.2, 0.06, 0.68, 0.96, 2.5);
    for (const sx of [-0.78, 0.78]) kit.box("light", 0.14, 0.1, 0.05, sx, 0.76, 2.49);
    for (const sx of [-0.66, 0.66]) kit.box("dark", 0.3, 0.22, 0.06, sx, 0.9, -2.76);
    // Exhaust + antenna.
    kit.strut("dark", 0.05, new THREE.Vector3(0.7, 0.45, -2.6), new THREE.Vector3(0.7, 0.5, -2.95));
    kit.strut("dark", 0.012, new THREE.Vector3(-0.8, 1.62, -1.2), new THREE.Vector3(-0.95, 2.3, -1.3));
    this.seatOffset.set(-0.44, 1.02, -0.32);
  }

  /** Light assault buggy: cut-down tub, tube bumper, full roll cage. */
  private buildBuggy(kit: VehicleKit): void {
    // Tub with a cut-down cockpit.
    kit.profile(
      "paint",
      [[-1.5, 0.42], [1.75, 0.42], [1.85, 0.86], [0.75, 0.98], [0.6, 0.72], [-0.9, 0.72], [-1.5, 0.9]],
      1.55,
      0,
      0.03,
    );
    // Sloped nose and front skid.
    kit.profile("paint", [[1.4, 0.86], [2.0, 0.8], [2.05, 0.62], [1.4, 0.56]], 1.4, 0, 0.02);
    kit.box("dark", 1.3, 0.1, 0.6, 0, 0.44, 1.7);
    // Tube bumper and light bar.
    kit.strut("dark", 0.05, new THREE.Vector3(-0.8, 0.62, 2.05), new THREE.Vector3(0.8, 0.62, 2.05));
    kit.strut("dark", 0.045, new THREE.Vector3(-0.8, 0.62, 2.05), new THREE.Vector3(-0.72, 1.0, 1.9));
    kit.strut("dark", 0.045, new THREE.Vector3(0.8, 0.62, 2.05), new THREE.Vector3(0.72, 1.0, 1.9));
    kit.box("dark", 1.0, 0.06, 0.1, 0, 1.06, 1.86);
    for (let i = -1; i <= 1; i += 1) kit.box("light", 0.16, 0.08, 0.05, i * 0.34, 1.06, 1.82);
    // Roll cage: four uprights, roof hoop, rear brace, side intrusion bars.
    const uprights: [THREE.Vector3, THREE.Vector3][] = [
      [new THREE.Vector3(-0.72, 0.86, 0.72), new THREE.Vector3(-0.66, 1.86, 0.5)],
      [new THREE.Vector3(0.72, 0.86, 0.72), new THREE.Vector3(0.66, 1.86, 0.5)],
      [new THREE.Vector3(-0.72, 0.86, -0.9), new THREE.Vector3(-0.68, 1.86, -0.7)],
      [new THREE.Vector3(0.72, 0.86, -0.9), new THREE.Vector3(0.68, 1.86, -0.7)],
    ];
    for (const [from, to] of uprights) kit.strut("dark", 0.045, from, to);
    kit.strut("dark", 0.045, new THREE.Vector3(-0.66, 1.86, 0.5), new THREE.Vector3(0.66, 1.86, 0.5));
    kit.strut("dark", 0.045, new THREE.Vector3(-0.68, 1.86, -0.7), new THREE.Vector3(0.68, 1.86, -0.7));
    kit.strut("dark", 0.04, new THREE.Vector3(-0.66, 1.86, 0.5), new THREE.Vector3(-0.68, 1.86, -0.7));
    kit.strut("dark", 0.04, new THREE.Vector3(0.66, 1.86, 0.5), new THREE.Vector3(0.68, 1.86, -0.7));
    kit.strut("dark", 0.038, new THREE.Vector3(-0.72, 1.0, 0.2), new THREE.Vector3(-0.72, 1.0, -0.75));
    kit.strut("dark", 0.038, new THREE.Vector3(0.72, 1.0, 0.2), new THREE.Vector3(0.72, 1.0, -0.75));
    // X-brace behind the seats.
    kit.strut("dark", 0.035, new THREE.Vector3(-0.68, 1.86, -0.7), new THREE.Vector3(0.6, 0.9, -0.86));
    kit.strut("dark", 0.035, new THREE.Vector3(0.68, 1.86, -0.7), new THREE.Vector3(-0.6, 0.9, -0.86));
    // Windscreen above the scuttle.
    kit.box("glass", 1.3, 0.44, 0.05, 0, 1.3, 0.66, -0.36);
    // Harness seats with bolsters, dash and quick-release wheel.
    for (const sx of [-0.36, 0.36]) {
      kit.box("liner", 0.42, 0.14, 0.44, sx, 0.82, 0.06);
      kit.box("liner", 0.42, 0.56, 0.12, sx, 1.12, -0.18, 0.16);
      kit.box("liner", 0.1, 0.16, 0.4, sx - 0.18, 0.92, 0.06);
      kit.box("liner", 0.1, 0.16, 0.4, sx + 0.18, 0.92, 0.06);
    }
    kit.box("dark", 1.2, 0.16, 0.26, 0, 1.02, 0.6);
    kit.torus("dark", 0.14, 0.02, -0.36, 1.1, 0.4, -0.9);
    // Rear deck: spare wheel, jerry can, antenna.
    kit.box("liner", 1.3, 0.06, 0.6, 0, 0.9, -1.2);
    kit.cylinder("rubber", 0.46, 0.46, 0.24, 0, 1.1, -1.35, "z", 16);
    kit.cylinder("rim", 0.22, 0.22, 0.26, 0, 1.1, -1.37, "z", 12);
    kit.box("dark", 0.3, 0.4, 0.18, 0.5, 1.06, -1.2);
    kit.strut("dark", 0.012, new THREE.Vector3(-0.55, 1.0, -1.35), new THREE.Vector3(-0.62, 2.1, -1.45));
    // Head + brake lights.
    kit.box("light", 0.28, 0.16, 0.05, -0.5, 0.86, 2.02);
    kit.box("light", 0.28, 0.16, 0.05, 0.5, 0.86, 2.02);
    kit.box("dark", 0.26, 0.18, 0.05, -0.52, 0.86, -1.52);
    kit.box("dark", 0.26, 0.18, 0.05, 0.52, 0.86, -1.52);
    this.seatOffset.set(-0.36, 1.0, 0.06);
  }

  /**
   * Four independent wheels.
   *
   * Each wheel is a `Group` holding a tyre (with tread blocks merged in) and a
   * rim, so spinning is one rotation on the group and steering is one rotation
   * on the group's Y axis — the two never fight.
   */
  private buildWheels(
    positions: [number, number][],
    rubber: THREE.Material,
    rimMaterial: THREE.Material,
  ): void {
    const radius = this.wheelRadius;
    for (const [wx, wz] of positions) {
      const wheel = new THREE.Group();
      wheel.position.set(wx, radius, wz);
      const tyre = new VehicleKit();
      tyre.cylinder("rubber", radius, radius, 0.34, 0, 0, 0, "x", 18);
      // Tread blocks around the circumference.
      const blocks = 12;
      for (let i = 0; i < blocks; i += 1) {
        const a = (i / blocks) * Math.PI * 2;
        // Set into the carcass, not proud of it: a tread block should read as a
        // tread block, not as a spike.
        tyre.box("rubber", 0.34, 0.07, 0.2, 0, Math.cos(a) * (radius - 0.03), Math.sin(a) * (radius - 0.03), a, 0, 0);
      }
      // Rim: hub, spokes, bead ring.
      tyre.cylinder("rim", radius * 0.52, radius * 0.52, 0.3, 0, 0, 0, "x", 14);
      tyre.cylinder("rim", 0.09, 0.09, 0.36, 0, 0, 0, "x", 10);
      for (let i = 0; i < 5; i += 1) {
        const a = (i / 5) * Math.PI * 2;
        tyre.box("rim", 0.1, radius * 0.78, 0.07, 0, Math.cos(a) * radius * 0.3, Math.sin(a) * radius * 0.3, a, 0, 0);
      }
      tyre.torus("rim", radius * 0.56, 0.03, 0, 0, 0, 0, 0, Math.PI / 2);
      this.geometries.push(
        ...tyre.finish(wheel, { rubber, rim: rimMaterial, paint: rimMaterial, dark: rimMaterial, glass: rimMaterial, light: rimMaterial, liner: rimMaterial }, "wheel"),
      );
      this.mesh.add(wheel);
      this.wheels.push(wheel);
      if (wz > 0) this.frontWheels.push(wheel);
    }
  }

  aabb(out: { min: THREE.Vector3; max: THREE.Vector3 }) {
    const ext = this.kind === "truck" ? { w: 1.2, l: 2.4, h: 2.0 } : { w: 0.9, l: 1.6, h: 1.5 };
    const c = Math.abs(Math.cos(this.heading));
    const s = Math.abs(Math.sin(this.heading));
    const ew = ext.w * c + ext.l * s;
    const el = ext.w * s + ext.l * c;
    out.min.set(this.pos.x - ew, this.pos.y, this.pos.z - el);
    out.max.set(this.pos.x + ew, this.pos.y + ext.h, this.pos.z + el);
  }

  forwardDir(): THREE.Vector3 {
    return new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
  }

  /**
   * World position of the driver's seat.
   *
   * Writes into `out` when one is supplied: the camera asks for this every
   * frame while driving, and it used to allocate two vectors per call.
   */
  seatWorld(out: THREE.Vector3 = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.seatOffset).applyAxisAngle(UP, this.heading).add(this.pos);
  }

  update(dt: number, input: InputState | null, world: VehicleWorld, binds: Keybinds = DEFAULT_KEYBINDS) {
    if (this.dead) return;
    const maxSpd = this.kind === "truck" ? 17 : 24;
    const accel = this.kind === "truck" ? 7 : 11;
    if (input) {
      const fwd = (held(input.keys, binds, "forward") ? 1 : 0) - (held(input.keys, binds, "back") ? 1 : 0);
      const steerIn = (held(input.keys, binds, "left") ? 1 : 0) - (held(input.keys, binds, "right") ? 1 : 0);
      if (fwd > 0) this.speed = Math.min(this.speed + accel * dt, maxSpd);
      else if (fwd < 0) this.speed = Math.max(this.speed - accel * 1.2 * dt, -maxSpd * 0.35);
      else this.speed = damp(this.speed, 0, 0.6, dt);
      if (held(input.keys, binds, "jump")) this.speed = damp(this.speed, 0, 6, dt);
      this.steer = damp(this.steer, steerIn, 8, dt);
      const steerAuthority = clamp(Math.abs(this.speed) / 6, 0, 1) * 1.5;
      this.heading += this.steer * steerAuthority * dt * Math.sign(this.speed);
    } else {
      this.speed = damp(this.speed, 0, 0.8, dt);
      this.steer = damp(this.steer, 0, 6, dt);
    }

    // integrate
    const dir = this.forwardDir();
    const nx = this.pos.x + dir.x * this.speed * dt;
    const nz = this.pos.z + dir.z * this.speed * dt;
    // collide with world AABBs
    let blocked = false;
    if (Math.abs(this.speed) > 0.1) {
      const idxs = world.collidersNear(nx, nz, 3, this.nearColliders);
      for (const i of idxs) {
        const c = world.colliders[i];
        if (c.max.y < this.pos.y + 0.4) continue;
        if (
          nx + 1.1 > c.min.x && nx - 1.1 < c.max.x &&
          nz + 1.1 > c.min.z && nz - 1.1 < c.max.z
        ) { blocked = true; break; }
      }
    }
    if (blocked) {
      if (Math.abs(this.speed) > 10) this.hp -= Math.abs(this.speed) * 1.2;
      this.speed *= -0.25;
    } else {
      this.pos.x = clamp(nx, -600, 600);
      this.pos.z = clamp(nz, -600, 600);
    }
    // terrain follow + slope tilt
    const h = terrainHeight(this.pos.x, this.pos.z);
    const aheadH = terrainHeight(this.pos.x + dir.x * 2, this.pos.z + dir.z * 2);
    const side = this.sideScratch.set(-dir.z, 0, dir.x);
    const sideH = terrainHeight(this.pos.x + side.x, this.pos.z + side.z);
    const sideH2 = terrainHeight(this.pos.x - side.x, this.pos.z - side.z);
    this.pos.y = damp(this.pos.y, h, 12, dt);
    this.mesh.position.copy(this.pos);
    // Pitch/roll here is the suspension response to the slope it is sitting on.
    this.mesh.rotation.set(
      clamp((h - aheadH) / 2.4, -0.4, 0.4),
      this.heading,
      clamp((sideH2 - sideH) / 2.2, -0.35, 0.35)
    );
    // wheels: spin ∝ speed, front pair steers
    const spin = (this.speed / this.wheelRadius) * dt;
    for (const w of this.wheels) w.rotation.x += spin;
    for (const w of this.frontWheels) w.rotation.y = this.steer * 0.45;
    // Brake lights flare when the driver is on the brakes: the tail-light quads
    // share the `light` material, so this is one write, not a per-mesh pass.
    const braking = input !== null && this.speed > 0.5 && held(input.keys, binds, "back");
    for (const material of this.headlightMats) material.emissiveIntensity = braking ? 3.4 : 1.8;
    // water stall
    if (h < -0.4) {
      this.speed = damp(this.speed, 0, 2, dt);
      this.hp -= dt * 8;
    }
    if (this.hp <= 0) this.kill();
  }

  kill() {
    if (this.dead) return;
    this.dead = true;
    this.speed = 0;
    for (const m of this.bodyMats) {
      m.color.set(0x1a1a1a);
      m.emissive.set(0x000000);
      m.roughness = 1;
    }
    for (const material of this.headlightMats) material.emissiveIntensity = 0;
    this.mesh.rotation.z += 0.12;
  }

  /** Releases every geometry and material this vehicle created. */
  dispose(): void {
    this.mesh.removeFromParent();
    for (const geo of this.geometries) geo.dispose();
    this.geometries.length = 0;
    for (const material of this.materials) material.dispose();
    this.materials.length = 0;
    this.mesh.clear();
    this.wheels.length = 0;
    this.frontWheels.length = 0;
  }
}

export class VehicleManager {
  vehicles: Vehicle[] = [];
  scene: THREE.Scene;
  private readonly library: MaterialLibrary | undefined;

  constructor(scene: THREE.Scene, library?: MaterialLibrary) {
    this.scene = scene;
    this.library = library;
  }

  clear() {
    for (const v of this.vehicles) v.dispose();
    this.vehicles = [];
  }

  spawnAll(world: VehicleWorld) {
    this.clear();
    for (const s of world.vehicleSpawns) {
      const v = new Vehicle(s.kind, s.x, s.z, s.rot, this.library);
      this.vehicles.push(v);
      this.scene.add(v.mesh);
    }
  }

  nearest(pos: THREE.Vector3, range: number): Vehicle | null {
    let best: Vehicle | null = null;
    let bd = range;
    for (const v of this.vehicles) {
      if (v.dead) continue;
      const d = v.pos.distanceTo(pos);
      if (d < bd) { bd = d; best = v; }
    }
    return best;
  }

  update(
    dt: number,
    input: InputState | null,
    driven: Vehicle | null,
    world: VehicleWorld,
    binds: Keybinds = DEFAULT_KEYBINDS,
  ) {
    for (const v of this.vehicles) {
      v.update(dt, v === driven ? input : null, world, binds);
    }
  }
}
