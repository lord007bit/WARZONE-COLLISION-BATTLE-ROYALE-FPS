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
import { terrainHeight, WATER_Y, type VehicleSpawn } from "./world";
import { InputState } from "./player";
import { angleDamp, clamp, damp, type AABB } from "./utils";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { MaterialLibrary, SurfaceName } from "./materials";
import { DEFAULT_KEYBINDS, held, type Keybinds } from "@/lib/keybinds";

export type VehicleKind = "truck" | "buggy" | "humvee" | "atv";

/** One vehicle class. Everything that differs between the four lives here. */
export interface VehicleSpec {
  /** Shown on the HUD strip. */
  readonly label: string;
  /** Top speed on flat ground (m/s), before boost. */
  readonly maxSpeed: number;
  /** Acceleration towards `maxSpeed` (m/s²). */
  readonly accel: number;
  readonly hp: number;
  readonly wheelRadius: number;
  /** Driver + passengers. Seat 0 is the driver. */
  readonly seats: number;
  /** Roof / pintle gun. `null` on the unarmed classes. */
  readonly turret: { readonly rpm: number; readonly damage: number; readonly range: number; readonly spread: number } | null;
  /** Lateral grip (1/s). Lower slides more. */
  readonly grip: number;
  /** Half-extents used for the collision box. */
  readonly size: { readonly w: number; readonly l: number; readonly h: number };
  /** Mass scaler: the heavier hull shrugs off a ram it would otherwise take. */
  readonly mass: number;
}

export const VEHICLE_SPECS: Record<VehicleKind, VehicleSpec> = {
  truck: {
    label: "TACTICAL TRUCK",
    maxSpeed: 17,
    accel: 7,
    hp: 260,
    wheelRadius: 0.48,
    seats: 3,
    turret: null,
    grip: 5.2,
    size: { w: 1.2, l: 2.4, h: 2.0 },
    mass: 1.15,
  },
  buggy: {
    label: "ASSAULT BUGGY",
    maxSpeed: 24,
    accel: 11,
    hp: 150,
    wheelRadius: 0.5,
    seats: 2,
    turret: null,
    grip: 4.2,
    size: { w: 0.9, l: 1.6, h: 1.5 },
    mass: 0.72,
  },
  humvee: {
    label: "HUMVEE",
    maxSpeed: 15,
    accel: 6.2,
    hp: 420,
    wheelRadius: 0.52,
    seats: 3,
    turret: { rpm: 900, damage: 16, range: 140, spread: 0.012 },
    grip: 5.8,
    size: { w: 1.28, l: 2.6, h: 2.15 },
    mass: 1.6,
  },
  atv: {
    label: "ATV",
    maxSpeed: 30,
    accel: 13,
    hp: 90,
    wheelRadius: 0.34,
    seats: 2,
    turret: null,
    grip: 3.4,
    size: { w: 0.62, l: 1.15, h: 1.15 },
    mass: 0.5,
  },
};

/** Handling envelope, in one place so the suite and the soak read the same numbers. */
export const VEHICLE = {
  /** Fixed physics substep: dt 0.016-0.05 is split into slices this long. */
  substep: 1 / 120,
  /** Nothing longer than this is integrated in one call (a stalled tab). */
  maxStepSeconds: 0.05,
  /** Boost: 1.6× for 3 s, then 18 s to refill from empty. */
  boost: { multiplier: 1.6, seconds: 3, regenSeconds: 18 },
  /** Handbrake drift: grip drops, steering authority rises, slip is capped. */
  drift: { gripScale: 0.22, steerScale: 1.5, maxSlipDegrees: 28, smokeSlip: 4.5 },
  /** Damage stages, as fractions of max HP. */
  stages: { smoke: 0.6, fire: 0.3 },
  /** Imminent-detonation warning, seconds of tone before the blast. */
  fuseSeconds: 0.9,
  /** Land vehicles stop rather than wade past this depth (m). */
  wadeDepth: 0.55,
  /** Turret aim slews at this rate (rad/s). */
  turretSlew: 2.6,
} as const;

/**
 * What the vehicle did this frame, for the game to turn into sound and FX.
 *
 * One reused object per vehicle, reset every `update`: the engine reads it and
 * never allocates, and the tests can drive a vehicle with no renderer at all.
 */
export interface VehicleEvents {
  /** Rising edge of the horn key. */
  horn: boolean;
  /** The 0.9 s fuse expired: the caller should explode it now. */
  detonated: boolean;
  /** The fuse started this frame (play the warning tone). */
  fuseStarted: boolean;
  /** Turret rounds fired this frame. */
  shots: number;
  /** 0..1 lateral slip, for tyre smoke. */
  slip: number;
  /** Damage stage this frame: 0 intact, 1 smoke, 2 fire, 3 critical. */
  stage: number;
  /** The stage changed this frame (the HUD flashes it). */
  stageChanged: boolean;
  /** Boost is being spent this frame. */
  boosting: boolean;
  /** Seconds left on the fuse (0 when not dying). */
  fuseLeft: number;
}

/** Seat roles for the HUD and for the "can I shoot this" questions. */
export function seatLabel(seat: number, spec: VehicleSpec): string {
  if (seat === 0) return "DRIVER";
  if (spec.turret !== null && seat === spec.seats - 1) return "GUNNER";
  return "PASSENGER";
}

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
  readonly spec: VehicleSpec;
  pos = new THREE.Vector3();
  heading = 0;
  /** Forward speed (m/s). Negative in reverse: this is the HUD's number. */
  speed = 0;
  /** World velocity, carried between substeps so a drift can exist. */
  readonly velocity = new THREE.Vector2();
  steer = 0;
  /** Lateral slip in m/s (positive = sliding to the right of the nose). */
  slip = 0;
  hp: number;
  maxHp: number;
  dead = false;
  occupied = false;
  /** Seat the occupant is in, or -1 when empty. Seat 0 drives. */
  seat = -1;
  /** Boost charge 0..1 and whether it is being spent. */
  boostCharge = 1;
  boostActive = false;
  /** Damage stage: 0 intact, 1 smoke, 2 fire, 3 critical. */
  stage = 0;
  /** Detonation fuse, seconds. 0 when not dying. */
  fuse = 0;
  mesh = new THREE.Group();
  wheels: THREE.Group[] = [];
  frontWheels: THREE.Group[] = [];
  smokeAcc = 0;
  fireAcc = 0;
  /** Turret state (humvee only; the boat has its own). */
  turretYaw = 0;
  turretPitch = 0;
  private turretTargetYaw = 0;
  private turretTargetPitch = 0;
  private gunAccum = 0;
  private turretGroup: THREE.Group | null = null;
  private gunGroup: THREE.Group | null = null;
  private readonly flames: THREE.Mesh[] = [];
  seatOffset = new THREE.Vector3();
  /** Radius used to convert road speed into wheel spin. */
  readonly wheelRadius: number;
  /** Public, reused: reset at the top of every `update`. */
  readonly events: VehicleEvents = {
    horn: false,
    detonated: false,
    fuseStarted: false,
    shots: 0,
    slip: 0,
    stage: 0,
    stageChanged: false,
    boosting: false,
    fuseLeft: 0,
  };
  /** True while the hull is in water deeper than a wading depth. */
  wading = false;
  private bodyMats: THREE.MeshStandardMaterial[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly headlightMats: THREE.MeshStandardMaterial[] = [];
  /** Reused collider list (this runs for every vehicle, every frame). */
  private readonly nearColliders: number[] = [];
  /** Reused lateral axis for the slope tilt. */
  private readonly sideScratch = new THREE.Vector3();
  /** Scratch forward/right basis, so the substep allocates nothing. */
  private readonly fwd = new THREE.Vector2();
  private readonly right = new THREE.Vector2();

  constructor(kind: VehicleKind, x: number, z: number, rot: number, library?: MaterialLibrary) {
    this.kind = kind;
    this.spec = VEHICLE_SPECS[kind];
    this.pos.set(x, terrainHeight(x, z), z);
    this.heading = rot;
    this.hp = this.maxHp = this.spec.hp;
    this.wheelRadius = this.spec.wheelRadius;
    this.build(library);
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.y = rot;
  }

  // ------------------------------------------------------------------
  // seats
  // ------------------------------------------------------------------

  /** Number of seats, driver included. */
  get seats(): number {
    return this.spec.seats;
  }

  /** True when somebody is driving. A hull with no driver does not move. */
  get driven(): boolean {
    return this.occupied && this.seat === 0;
  }

  /** True when the occupied seat can fire the mounted gun. */
  get onGun(): boolean {
    return this.spec.turret !== null && this.occupied && this.seat === this.spec.seats - 1 && !this.dead;
  }

  /** Takes a seat. Refused (and answered `false`) once the hull is out of action. */
  enter(seat = 0): boolean {
    if (this.dead) return false;
    this.seat = clamp(Math.round(seat), 0, this.spec.seats - 1);
    this.occupied = true;
    return true;
  }

  /** Leaves the vehicle. */
  leave(): void {
    this.seat = -1;
    this.occupied = false;
    this.boostActive = false;
  }

  /** Steps to the next seat, wrapping. Returns the new seat (-1 if dead). */
  cycleSeat(): number {
    if (this.dead || !this.occupied) return -1;
    this.seat = (this.seat + 1) % this.spec.seats;
    return this.seat;
  }

  /** Aims the turret; it slews toward the target rather than snapping. */
  aimTurret(yaw: number, pitch: number): void {
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return;
    this.turretTargetYaw = yaw;
    this.turretTargetPitch = clamp(pitch, -0.5, 0.35);
  }

  /**
   * Steps the mounted gun. Returns the rounds that left the barrel this frame.
   *
   * The 900 rpm figure is honoured by an accumulator, so the rate is exact at
   * any frame rate and a stalled frame cannot dump a magazine in one tick.
   */
  stepGun(dt: number, firing: boolean): number {
    if (this.spec.turret === null || !this.onGun || !firing) {
      this.gunAccum = 0;
      return 0;
    }
    const interval = 60 / this.spec.turret.rpm;
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;
    this.gunAccum += step;
    let shots = 0;
    while (this.gunAccum >= interval && shots < 6) {
      this.gunAccum -= interval;
      shots += 1;
    }
    return shots;
  }

  /** Damage with the 60 % / 30 % stage thresholds and the fuse. */
  damage(amount: number): boolean {
    if (this.dead || !Number.isFinite(amount) || amount <= 0) return false;
    this.hp = Math.max(0, this.hp - amount);
    const frac = this.hp / this.maxHp;
    const stage = frac <= 0 ? 3 : frac <= VEHICLE.stages.fire ? 2 : frac <= VEHICLE.stages.smoke ? 1 : 0;
    if (stage !== this.stage) {
      this.stage = stage;
      this.events.stageChanged = true;
    }
    if (this.hp <= 0) this.kill();
    return true;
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

  private paintFor(kind: VehicleKind): number {
    switch (kind) {
      case "truck": return 0x4a5340;
      case "buggy": return 0x8a7a52;
      case "humvee": return 0x5b5f4c;
      case "atv": return 0x7a3b2a;
    }
  }

  /** Builds the hull, the wheels, the turret and the exhaust flames. */
  private build(library?: MaterialLibrary): void {
    const paint = this.surface(library, "metalPainted", this.paintFor(this.kind), 0.62, 0.22);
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
    switch (this.kind) {
      case "truck": this.buildTruck(kit); break;
      case "buggy": this.buildBuggy(kit); break;
      case "humvee": this.buildHumvee(kit); break;
      case "atv": this.buildAtv(kit); break;
    }
    this.geometries.push(
      ...kit.finish(this.mesh, { paint, dark, glass, rubber, liner, light, rim }, this.kind),
    );

    const wheels: [number, number][] =
      this.kind === "truck" ? [[-0.98, 1.32], [0.98, 1.32], [-0.98, -1.5], [0.98, -1.5]]
        : this.kind === "buggy" ? [[-0.82, 1.02], [0.82, 1.02], [-0.82, -1.06], [0.82, -1.06]]
          : this.kind === "humvee" ? [[-1.0, 1.45], [1.0, 1.45], [-1.0, -1.5], [1.0, -1.5]]
            : [[-0.56, 0.72], [0.56, 0.72], [-0.56, -0.75], [0.56, -0.75]];
    this.buildWheels(wheels, rubber, rim);
    if (this.spec.turret !== null) this.buildTurret(paint, dark);
    this.buildFlames();
  }

  /**
   * The humvee: a 4 200 kg armoured box with a roof ring and a 900 rpm gun.
   *
   * Sculpted the same way as the truck — extruded side profiles for the hull and
   * the armoured doors, a raked windscreen, chamfered fenders, a brush guard,
   * a snorkel, and a turret ring that the gun actually rotates on.
   */
  private buildHumvee(kit: VehicleKit): void {
    // Chassis and lower hull with chamfered sills.
    kit.profile("dark", [[-2.9, 0.5], [2.7, 0.5], [2.7, 0.78], [-2.9, 0.78]], 1.9, 0, 0.02);
    kit.profile("paint", [[-2.95, 0.72], [1.1, 0.72], [1.1, 1.66], [-2.95, 1.72]], 2.16, 0, 0.05);
    // Sloped hood and the armoured grille block.
    kit.profile("paint", [[1.05, 0.74], [2.55, 0.9], [2.55, 1.2], [1.05, 1.58]], 2.0, 0, 0.05);
    kit.profile("dark", [[2.5, 0.86], [2.66, 0.92], [2.66, 1.24], [2.5, 1.2]], 1.86, 0, 0.02);
    // Raked windscreen and armoured side glass.
    kit.box("glass", 1.84, 0.72, 0.07, 0, 1.75, 1.02, -0.34);
    for (const sx of [-1.02, 1.02]) {
      kit.box("glass", 0.06, 0.5, 0.86, sx, 1.7, -0.15);
      kit.box("glass", 0.06, 0.44, 0.76, sx, 1.68, -1.32);
    }
    kit.box("glass", 1.8, 0.4, 0.06, 0, 1.66, -2.05);
    // Door seams, hinges and the armoured shoulder line.
    for (const sx of [-1.11, 1.11]) {
      kit.box("dark", 0.05, 0.9, 0.05, sx, 1.2, 0.5);
      kit.box("dark", 0.05, 0.9, 0.05, sx, 1.2, -0.62);
      kit.box("dark", 0.1, 0.12, 0.22, sx, 1.05, 0.42);
      kit.box("dark", 0.1, 0.12, 0.22, sx, 1.05, -0.54);
      // Fender flares over both axles.
      kit.box("dark", 0.16, 0.14, 1.0, sx + sx * 0.05, 0.92, 1.45);
      kit.box("dark", 0.16, 0.14, 1.0, sx + sx * 0.05, 0.92, -1.5);
      // Side steps.
      kit.box("dark", 0.22, 0.09, 1.7, sx * 1.05, 0.6, -0.1);
    }
    // Brush guard, tow hooks, winch and skid plate.
    for (const sx of [-0.72, -0.24, 0.24, 0.72]) {
      kit.strut("dark", 0.045, new THREE.Vector3(sx, 0.72, 2.62), new THREE.Vector3(sx, 1.36, 2.5));
    }
    kit.strut("dark", 0.05, new THREE.Vector3(-0.78, 1.36, 2.5), new THREE.Vector3(0.78, 1.36, 2.5));
    kit.strut("dark", 0.05, new THREE.Vector3(-0.78, 0.98, 2.62), new THREE.Vector3(0.78, 0.98, 2.62));
    kit.cylinder("dark", 0.13, 0.13, 0.5, 0, 0.95, 2.58, "x", 12);
    kit.box("dark", 1.7, 0.12, 0.62, 0, 0.55, 2.5);
    // Roof, turret ring and the hatch surround.
    kit.profile("paint", [[-2.9, 1.64], [-0.25, 1.6], [-0.25, 1.9], [-2.9, 1.94]], 2.1, 0, 0.04);
    kit.cylinder("dark", 0.62, 0.66, 0.16, 0, 1.96, -0.85, "y", 20);
    // Snorkel up the A-pillar, antenna, spare, jerry cans, marker bar.
    kit.box("dark", 0.16, 1.3, 0.16, -1.02, 1.9, 0.82);
    kit.strut("dark", 0.06, new THREE.Vector3(-1.02, 2.5, 0.86), new THREE.Vector3(-1.02, 2.62, 0.5));
    kit.strut("dark", 0.012, new THREE.Vector3(1.0, 1.9, -2.4), new THREE.Vector3(1.16, 2.9, -2.5));
    kit.cylinder("rubber", 0.54, 0.54, 0.28, 0, 1.3, -3.0, "z", 16);
    kit.cylinder("rim", 0.26, 0.26, 0.3, 0, 1.3, -3.02, "z", 12);
    for (const jx of [-0.62, 0.62]) {
      kit.box("dark", 0.34, 0.46, 0.22, jx, 1.14, -2.6);
    }
    kit.box("dark", 0.8, 0.06, 0.14, 0, 2.02, -1.6);
    for (let i = -1; i <= 1; i += 1) kit.box("light", 0.12, 0.05, 0.07, i * 0.2, 2.06, -1.6);
    // Interior: two seats, dash, wheel.
    for (const sx of [-0.5, 0.5]) {
      kit.box("liner", 0.5, 0.16, 0.5, sx, 0.96, -0.5);
      kit.box("liner", 0.5, 0.56, 0.14, sx, 1.26, -0.78, 0.1);
      kit.box("liner", 0.22, 0.28, 0.12, sx, 1.44, -0.8);
    }
    kit.box("dark", 1.9, 0.2, 0.34, 0, 1.16, 0.62);
    kit.torus("dark", 0.17, 0.024, -0.5, 1.28, -1.15, -0.12);
    // Lights.
    for (const sx of [-0.76, 0.76]) kit.box("light", 0.36, 0.22, 0.07, sx, 1.14, 2.66);
    for (const sx of [-0.9, 0.9]) kit.box("light", 0.14, 0.1, 0.06, sx, 0.98, 2.64);
    for (const sx of [-0.74, 0.74]) kit.box("dark", 0.32, 0.24, 0.07, sx, 1.12, -2.94);
    // Exhaust.
    kit.strut("dark", 0.055, new THREE.Vector3(0.82, 0.5, -2.7), new THREE.Vector3(0.82, 0.55, -3.08));
    this.seatOffset.set(-0.5, 1.28, -0.5);
  }

  /** The ATV: a 90 hp quad that will out-run everything and survive nothing. */
  private buildAtv(kit: VehicleKit): void {
    // Tub and seat base.
    kit.profile("paint", [[-0.85, 0.36], [0.9, 0.36], [0.95, 0.62], [0.55, 0.7], [-0.55, 0.7], [-0.85, 0.6]], 1.05, 0, 0.03);
    // Nose, mudguards and the front rack.
    kit.profile("paint", [[0.85, 0.56], [1.2, 0.5], [1.22, 0.72], [0.9, 0.8]], 0.95, 0, 0.02);
    for (const sx of [-0.5, 0.5]) {
      kit.box("paint", 0.34, 0.06, 0.5, sx, 0.62, 0.66, 0, 0, sx > 0 ? -0.08 : 0.08);
      kit.box("paint", 0.34, 0.06, 0.5, sx, 0.62, -0.7, 0, 0, sx > 0 ? 0.08 : -0.08);
    }
    kit.box("dark", 0.7, 0.05, 0.28, 0, 0.78, 1.05);
    kit.box("dark", 0.72, 0.05, 0.26, 0, 0.76, -0.92);
    // Saddle, bars, headlight pod.
    kit.box("liner", 0.44, 0.16, 0.66, 0, 0.8, -0.28);
    kit.box("liner", 0.4, 0.14, 0.24, 0, 0.92, -0.66);
    kit.strut("dark", 0.03, new THREE.Vector3(-0.42, 0.95, 0.52), new THREE.Vector3(0.42, 0.95, 0.52));
    kit.strut("dark", 0.03, new THREE.Vector3(-0.42, 0.95, 0.52), new THREE.Vector3(-0.46, 0.86, 0.4));
    kit.strut("dark", 0.03, new THREE.Vector3(0.42, 0.95, 0.52), new THREE.Vector3(0.46, 0.86, 0.4));
    kit.box("dark", 0.5, 0.16, 0.14, 0, 0.92, 0.78);
    kit.box("light", 0.16, 0.1, 0.06, -0.15, 0.92, 0.86);
    kit.box("light", 0.16, 0.1, 0.06, 0.15, 0.92, 0.86);
    kit.box("light", 0.1, 0.07, 0.05, 0, 0.82, -0.98);
    // Engine block, exhaust, foot pegs, rear cargo box.
    kit.box("dark", 0.6, 0.24, 0.36, 0, 0.56, 0.3);
    kit.strut("dark", 0.04, new THREE.Vector3(0.34, 0.5, -0.1), new THREE.Vector3(0.5, 0.62, -0.7));
    kit.box("dark", 0.24, 0.05, 0.1, -0.54, 0.42, -0.1);
    kit.box("dark", 0.24, 0.05, 0.1, 0.54, 0.42, -0.1);
    kit.box("liner", 0.5, 0.22, 0.34, 0, 0.82, -0.92);
    this.seatOffset.set(0, 0.98, -0.3);
  }

  /**
   * The roof gun.
   *
   * Two nested groups: the ring yaws, the cradle pitches, the merged receiver +
   * barrel + ammo box ride in the cradle. Three draws for the whole mount, all
   * disposed with the hull.
   */
  private buildTurret(paint: THREE.Material, dark: THREE.Material): void {
    const ring = new THREE.Group();
    ring.position.set(0, 2.02, -0.85);
    const gun = new THREE.Group();
    ring.add(gun);
    const kit = new VehicleKit();
    // Shield and mount.
    kit.box("paint", 0.9, 0.5, 0.08, 0, 0.28, 0.3);
    kit.cylinder("dark", 0.16, 0.2, 0.24, 0, 0, 0, "y", 12);
    // Receiver, barrel shroud, muzzle, ammo box and belt.
    kit.box("dark", 0.2, 0.22, 0.7, 0, 0.34, -0.16);
    kit.cylinder("dark", 0.055, 0.06, 0.95, 0, 0.34, -0.9, "z", 12);
    kit.cylinder("dark", 0.075, 0.075, 0.24, 0, 0.34, -0.52, "z", 12);
    kit.box("dark", 0.24, 0.26, 0.3, 0.24, 0.26, 0.02);
    kit.box("liner", 0.06, 0.05, 0.34, 0.24, 0.36, -0.12);
    kit.strut("dark", 0.03, new THREE.Vector3(-0.26, 0.62, 0.06), new THREE.Vector3(-0.12, 0.34, -0.12));
    const materials = { paint, dark, glass: dark, rubber: dark, liner: dark, light: dark, rim: dark };
    this.geometries.push(...kit.finish(gun, materials, "turret"));
    ring.visible = true;
    this.mesh.add(ring);
    this.turretGroup = ring;
    this.gunGroup = gun;
  }

  /** Two exhaust flames that only exist while the boost is lit. */
  private buildFlames(): void {
    const material = new THREE.MeshBasicMaterial({ color: 0xff8a2a, transparent: true, opacity: 0.9 });
    this.materials.push(material);
    const zones: [number, number, number][] = this.kind === "humvee"
      ? [[0.82, 0.55, -3.1]]
      : this.kind === "atv" ? [[0.5, 0.62, -0.72]] : [[0.7, 0.5, -2.98]];
    for (const [x, y, z] of zones) {
      const geo = new THREE.ConeGeometry(0.09, 0.5, 8, 1, true);
      geo.rotateX(Math.PI / 2);
      geo.translate(0, 0, -0.25);
      this.geometries.push(geo);
      const flame = new THREE.Mesh(geo, material);
      flame.position.set(x, y, z);
      flame.rotation.x = Math.PI;
      flame.visible = false;
      this.mesh.add(flame);
      this.flames.push(flame);
    }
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
    const ext = this.spec.size;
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

  /**
   * One frame of vehicle physics.
   *
   * The frame is split into fixed `1/120 s` substeps, which is what makes the
   * integration stable at any frame time the browser can hand us: a 16 ms frame
   * runs two substeps, a 50 ms frame runs six, and a stalled tab is clamped to
   * 50 ms rather than exploding. The velocity is carried as a world vector, so
   * the nose can rotate faster than the travel direction — that difference *is*
   * the drift, and the handbrake is what lets it build.
   */
  update(dt: number, input: InputState | null, world: VehicleWorld, binds: Keybinds = DEFAULT_KEYBINDS) {
    const e = this.events;
    e.horn = false;
    e.detonated = false;
    e.fuseStarted = false;
    e.shots = 0;
    e.slip = 0;
    e.boosting = false;
    e.stage = this.stage;
    e.fuseLeft = this.fuse;
    if (!Number.isFinite(dt) || dt <= 0) return;
    const frame = Math.min(dt, VEHICLE.maxStepSeconds);

    // ---- boost meter: 3 s of 1.6×, 18 s to refill ----
    const wantsBoost =
      input !== null && !this.dead && this.driven && held(input.keys, binds, "boost") && this.boostCharge > 0;
    if (wantsBoost) {
      this.boostCharge = Math.max(0, this.boostCharge - frame / VEHICLE.boost.seconds);
      this.boostActive = this.boostCharge > 0;
    } else {
      this.boostCharge = Math.min(1, this.boostCharge + frame / VEHICLE.boost.regenSeconds);
      this.boostActive = false;
    }
    e.boosting = this.boostActive;
    for (const flame of this.flames) flame.visible = this.boostActive;

    if (input !== null && !this.dead) e.horn = input.justPressed.has(binds.horn);

    // ---- the fuse: 0.9 s of warning, then the caller blows it up ----
    if (this.dead) {
      this.boostActive = false;
      if (this.fuse > 0) {
        this.fuse = Math.max(0, this.fuse - frame);
        e.fuseLeft = this.fuse;
        if (this.fuse === 0) {
          e.detonated = true;
          this.fuse = 0;
        }
      }
      this.speed = damp(this.speed, 0, 2.4, frame);
      this.velocity.set(this.speed * Math.sin(this.heading), this.speed * Math.cos(this.heading));
    }

    // ---- fixed substeps ----
    const steps = Math.max(1, Math.ceil(frame / VEHICLE.substep));
    const h = frame / steps;
    for (let i = 0; i < steps; i += 1) this.step(h, input, world, binds);

    // ---- visuals: pose, wheels, lights, turret, damage FX clocks ----
    this.mesh.position.copy(this.pos);
    const dir = this.forwardDir();
    const aheadH = terrainHeight(this.pos.x + dir.x * 2, this.pos.z + dir.z * 2);
    const side = this.sideScratch.set(-dir.z, 0, dir.x);
    const sideH = terrainHeight(this.pos.x + side.x, this.pos.z + side.z);
    const sideH2 = terrainHeight(this.pos.x - side.x, this.pos.z - side.z);
    const groundH = terrainHeight(this.pos.x, this.pos.z);
    this.mesh.rotation.set(
      clamp((groundH - aheadH) / 2.4, -0.4, 0.4),
      this.heading,
      clamp((sideH2 - sideH) / 2.2, -0.35, 0.35),
    );
    const spin = (this.speed / this.wheelRadius) * frame;
    for (const w of this.wheels) w.rotation.x += spin;
    for (const w of this.frontWheels) w.rotation.y = this.steer * 0.45;
    const braking = input !== null && this.speed > 0.5 && held(input.keys, binds, "back");
    for (const material of this.headlightMats) {
      material.emissiveIntensity = this.dead ? 0 : braking ? 3.4 : this.boostActive ? 3 : 1.8;
    }
    // Turret: slew toward the aim, and only visible while somebody can use it.
    if (this.turretGroup !== null) {
      const wantRelative = this.turretTargetYaw - this.heading;
      this.turretYaw = angleDamp(this.turretYaw, wantRelative, VEHICLE.turretSlew, frame);
      this.turretPitch = damp(this.turretPitch, this.turretTargetPitch, VEHICLE.turretSlew, frame);
      this.turretGroup.rotation.y = this.turretYaw;
      if (this.gunGroup !== null) this.gunGroup.rotation.x = -this.turretPitch;
    }
    e.slip = Math.abs(this.slip);
    if (this.smokeAcc > 0) this.smokeAcc = Math.max(0, this.smokeAcc - frame);
    if (this.fireAcc > 0) this.fireAcc = Math.max(0, this.fireAcc - frame);
  }

  /** One fixed substep: engine, grip, collision, water and contact. */
  private step(h: number, input: InputState | null, world: VehicleWorld, binds: Keybinds): void {
    const spec = this.spec;
    const canDrive = input !== null && this.driven && !this.dead;
    const maxSpeed = spec.maxSpeed * (this.boostActive ? VEHICLE.boost.multiplier : 1);
    const forwardHeld = canDrive && held(input.keys, binds, "forward");
    const backHeld = canDrive && held(input.keys, binds, "back");
    const steerIn = canDrive
      ? (held(input.keys, binds, "left") ? 1 : 0) - (held(input.keys, binds, "right") ? 1 : 0)
      : 0;
    const handbrake = canDrive && held(input.keys, binds, "handbrake");

    // ---- engine on the forward axis ----
    if (forwardHeld) {
      // Never clamp *down*: a hull that just spent its nitro must be allowed to
      // carry the speed until drag takes it, not snap back the frame it ends.
      this.speed = Math.min(this.speed + spec.accel * h, Math.max(maxSpeed, this.speed));
    } else if (backHeld) {
      this.speed = Math.max(this.speed - spec.accel * 1.2 * h, -spec.maxSpeed * 0.35);
    } else {
      this.speed = damp(this.speed, 0, 0.6, h);
    }
    // The handbrake scrubs speed slowly on purpose: lock the rears and the car
    // keeps travelling, which is exactly what a drift needs.
    if (handbrake) this.speed = damp(this.speed, 0, 0.9, h);
    if (this.speed > maxSpeed) this.speed = damp(this.speed, maxSpeed, 1.1, h);

    // ---- steering: the nose turns faster than the travel direction ----
    this.steer = damp(this.steer, steerIn, 8, h);
    const authority = clamp(Math.abs(this.speed) / 6, 0, 1) * 1.5;
    const extra = handbrake ? VEHICLE.drift.steerScale : 1;
    this.heading += this.steer * authority * extra * h * Math.sign(this.speed || 1);

    // ---- grip: world velocity is projected onto the new nose ----
    this.fwd.set(Math.sin(this.heading), Math.cos(this.heading));
    this.right.set(this.fwd.y, -this.fwd.x);
    let vf = this.velocity.x * this.fwd.x + this.velocity.y * this.fwd.y;
    let vl = this.velocity.x * this.right.x + this.velocity.y * this.right.y;
    // `this.speed` is the engine's forward speed (and the HUD's number); the
    // tyres pull the actual velocity toward it, which is what lets a handbrake
    // slide exist without the throttle being thrown away every substep.
    vf = damp(vf, this.speed, 8, h);
    const grip = spec.grip * (handbrake ? VEHICLE.drift.gripScale : 1);
    vl *= Math.exp(-grip * h);
    // Slip is capped: past 28° the tyres bite and the slide dies.
    const maxSlip = Math.tan((VEHICLE.drift.maxSlipDegrees * Math.PI) / 180) * Math.abs(vf) + 0.4;
    vl = clamp(vl, -maxSlip, maxSlip);
    this.slip = vl;
    this.velocity.set(this.fwd.x * vf + this.right.x * vl, this.fwd.y * vf + this.right.y * vl);

    // ---- integrate + collide ----
    const nx = this.pos.x + this.velocity.x * h;
    const nz = this.pos.z + this.velocity.y * h;
    const moving = Math.hypot(this.velocity.x, this.velocity.y) > 0.05;
    let blocked = false;
    if (moving) {
      const idxs = world.collidersNear(nx, nz, 3.4, this.nearColliders);
      const half = this.footprint();
      for (const i of idxs) {
        const c = world.colliders[i];
        if (c.max.y < this.pos.y + 0.4) continue;
        if (nx + half.x > c.min.x && nx - half.x < c.max.x && nz + half.z > c.min.z && nz - half.z < c.max.z) {
          blocked = true;
          break;
        }
      }
      // Water is a domain bound, not a suggestion: a land vehicle stops at the
      // wading depth instead of driving to the bottom of the bay.
      const ground = terrainHeight(nx, nz);
      this.wading = ground < WATER_Y - 0.05;
      if (ground < WATER_Y - VEHICLE.wadeDepth) blocked = true;
    } else {
      this.wading = terrainHeight(this.pos.x, this.pos.z) < WATER_Y - 0.05;
    }
    if (blocked) {
      if (Math.abs(this.speed) > 10) this.damage(Math.abs(this.speed) * 1.2);
      this.speed *= -0.25;
      this.velocity.multiplyScalar(-0.25);
      this.slip *= -0.25;
    } else {
      this.pos.x = clamp(nx, -600, 600);
      this.pos.z = clamp(nz, -600, 600);
    }
    // Contact: damp onto the ground, and slow down fording water.
    const hGround = terrainHeight(this.pos.x, this.pos.z);
    this.pos.y = damp(this.pos.y, hGround, 12, h);
    if (this.wading) this.speed = damp(this.speed, 0, 1.4, h);
  }

  /** Half extents of the collision footprint, rotated to the current heading. */
  private footprint(): { x: number; z: number } {
    const c = Math.abs(Math.cos(this.heading));
    const s = Math.abs(Math.sin(this.heading));
    return {
      x: this.spec.size.w * c + this.spec.size.l * s,
      z: this.spec.size.w * s + this.spec.size.l * c,
    };
  }

  /**
   * Puts the hull out of action and starts the 0.9 s detonation fuse.
   *
   * `dead` is immediate — seats are refused, the gun will not fire, the hull
   * will not drive — but the *blast* waits for the fuse, which is what the
   * warning tone and the HUD countdown are timed against.
   */
  kill() {
    if (this.dead) return;
    this.dead = true;
    this.fuse = VEHICLE.fuseSeconds;
    this.stage = 3;
    this.events.fuseStarted = true;
    this.events.stageChanged = true;
    this.events.stage = 3;
    this.events.fuseLeft = this.fuse;
    this.occupied = false;
    this.seat = -1;
    this.boostActive = false;
    for (const flame of this.flames) flame.visible = false;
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
    this.turretGroup?.removeFromParent();
    this.turretGroup = null;
    this.gunGroup = null;
    this.flames.length = 0;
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
