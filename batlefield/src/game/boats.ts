// ============================================================
// BOATS — the coastal patrol boat (task 5J)
// ============================================================
//
// The island has a bay, and until 5J that bay was scenery: a vehicle that
// reached the water stalled and sank. The patrol boat is the answer — 19 m/s of
// planing hull with a pintle gun on the bow and room for two passengers, moored
// at four docks around the coast.
//
// Three things make it feel like a boat rather than a car with a different mesh:
//
//   • **It only floats on water.** The hull is refused the beach: a land contact
//     below the keel draft stops it and the engine reverses, so a boat can never
//     end up parked in a field (the mirror of the land vehicles' wade limit).
//   • **It is never still.** Buoyancy is a slow swell plus a squat that grows
//     with speed, applied to the hull's height, pitch and roll. Even moored it
//     breathes.
//   • **It leaves a wake.** A `WakeTrail` ribbon (in `water.ts`) samples the
//     stern each frame, fades over 2.6 s and costs one draw call.
//
// Ownership is the same contract as `vehicles.ts`: every geometry and material
// this module creates is private and released in `dispose()`.

import * as THREE from "three";
import { terrainHeight, WATER_Y, type BoatSpawn, type VehicleSpawn } from "./world";
import { InputState } from "./player";
import { angleDamp, clamp, damp, type AABB } from "./utils";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { MaterialLibrary } from "./materials";
import { DEFAULT_KEYBINDS, held, type Keybinds } from "@/lib/keybinds";
import { WakeTrail } from "./water";

/** Everything that makes a boat a boat, in one readable block. */
export const BOAT = {
  /** Planing speed (m/s), from the brief. */
  maxSpeed: 19,
  accel: 6.5,
  hp: 320,
  seats: 3,
  /** Pintle-mounted light gun: slower than the humvee's, but it is a boat. */
  gun: { rpm: 420, damage: 9, range: 110, spread: 0.02 },
  /** Lateral grip — a planing hull slides, but not like a car on a handbrake. */
  grip: 2.2,
  /** Steering authority at speed. */
  steer: 1.25,
  /** Buoyancy swell: amplitude (m) and angular response (rad). */
  bob: { height: 0.075, pitch: 0.035, roll: 0.05, rate: 1.25 },
  /** Draft: water shallower than this under the keel is a beach. */
  draft: 0.45,
  /** Shortest interval between wake samples (s) — 30 Hz is plenty. */
  wakeInterval: 1 / 30,
  /** Hull half-extents for collision. */
  size: { w: 1.5, l: 3.2, h: 1.9 },
} as const;

export interface BoatEvents {
  horn: boolean;
  detonated: boolean;
  shots: number;
  /** 0..1 wake strength this frame (speed over max). */
  wake: number;
}

type Slot = "hull" | "deck" | "dark" | "glass" | "light" | "rubber";

/** Accumulates part geometry per material, then merges one mesh per slot. */
class BoatKit {
  private readonly buckets = new Map<Slot, THREE.BufferGeometry[]>();

  private bucket(slot: Slot): THREE.BufferGeometry[] {
    const found = this.buckets.get(slot);
    if (found !== undefined) return found;
    const created: THREE.BufferGeometry[] = [];
    this.buckets.set(slot, created);
    return created;
  }

  private push(slot: Slot, geo: THREE.BufferGeometry): void {
    if (geo.index === null) {
      this.bucket(slot).push(geo);
      return;
    }
    const flat = geo.toNonIndexed();
    geo.dispose();
    this.bucket(slot).push(flat);
  }

  /** Lofted hull: a `z, width` profile extruded along the keel. */
  hull(points: [number, number][], from: number, to: number, slot: Slot = "hull"): void {
    if (points.length < 3) return;
    const shape = new THREE.Shape();
    shape.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i += 1) shape.lineTo(points[i][0], points[i][1]);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: to - from,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.04,
      bevelSegments: 1,
      steps: 1,
    });
    geo.rotateY(-Math.PI / 2);
    geo.translate(0, 0, from);
    this.push(slot, geo);
  }

  box(slot: Slot, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0): void {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (rx !== 0) geo.rotateX(rx);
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

  strut(slot: Slot, radius: number, from: THREE.Vector3, to: THREE.Vector3, segments = 8): void {
    const length = from.distanceTo(to);
    if (length < 1e-4) return;
    const geo = new THREE.CylinderGeometry(radius, radius, length, segments, 1, false);
    const mid = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);
    const dir = new THREE.Vector3().subVectors(to, from).normalize();
    geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
    geo.translate(mid.x, mid.y, mid.z);
    this.push(slot, geo);
  }

  torus(slot: Slot, radius: number, tube: number, x: number, y: number, z: number, rx = 0, ry = 0): void {
    const geo = new THREE.TorusGeometry(radius, tube, 8, 16);
    if (rx !== 0) geo.rotateX(rx);
    if (ry !== 0) geo.rotateY(ry);
    geo.translate(x, y, z);
    this.push(slot, geo);
  }

  finish(parent: THREE.Object3D, materials: Record<Slot, THREE.Material>, name: string): THREE.BufferGeometry[] {
    const out: THREE.BufferGeometry[] = [];
    for (const [slot, list] of this.buckets) {
      if (list.length === 0) continue;
      const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
      if (merged === null) {
        for (const part of list) part.dispose();
        continue;
      }
      if (list.length > 1) for (const part of list) part.dispose();
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, materials[slot]);
      mesh.name = `${name}:${slot}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      out.push(merged);
    }
    this.buckets.clear();
    return out;
  }
}

/** One coastal patrol boat. */
export class Boat {
  readonly mesh = new THREE.Group();
  readonly pos = new THREE.Vector3();
  readonly velocity = new THREE.Vector2();
  readonly wake: WakeTrail;
  heading = 0;
  speed = 0;
  steer = 0;
  hp: number = BOAT.hp;
  readonly maxHp: number = BOAT.hp;
  dead = false;
  occupied = false;
  seat = -1;
  fuse = 0;
  /** True when the keel is touching bottom (the boat is refused the beach). */
  aground = false;
  /** Turret state. */
  turretYaw = 0;
  turretPitch = 0;
  /** Reused per-frame events (reset at the top of `update`). */
  readonly events: BoatEvents = { horn: false, detonated: false, shots: 0, wake: 0 };

  private time = 0;
  private wakeClock = 0;
  private gunAccum = 0;
  private turretTargetYaw = 0;
  private turretTargetPitch = 0;
  private readonly turretGroup: THREE.Group;
  private readonly gunGroup: THREE.Group;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly nearColliders: number[] = [];
  private readonly fwd = new THREE.Vector2();
  private readonly right = new THREE.Vector2();
  /** Where the player sits: helm, then the two thwarts. */
  readonly seatOffset = new THREE.Vector3(0, 1.15, -0.35);

  constructor(x: number, z: number, rot: number, library?: MaterialLibrary) {
    this.pos.set(x, WATER_Y, z);
    this.heading = rot;
    this.wake = new WakeTrail(36, 3.0);
    this.turretGroup = new THREE.Group();
    this.gunGroup = new THREE.Group();
    this.build(library);
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.y = rot;
  }

  get seats(): number {
    return BOAT.seats;
  }

  get driven(): boolean {
    return this.occupied && this.seat === 0 && !this.dead;
  }

  get onGun(): boolean {
    return this.occupied && this.seat === BOAT.seats - 1 && !this.dead;
  }

  enter(seat = 0): boolean {
    if (this.dead) return false;
    this.seat = clamp(Math.round(seat), 0, BOAT.seats - 1);
    this.occupied = true;
    return true;
  }

  leave(): void {
    this.seat = -1;
    this.occupied = false;
  }

  cycleSeat(): number {
    if (this.dead || !this.occupied) return -1;
    this.seat = (this.seat + 1) % BOAT.seats;
    return this.seat;
  }

  /** World position of a seat, for the chase camera and for boarding checks. */
  seatWorld(out: THREE.Vector3, seat = this.seat): THREE.Vector3 {
    const offset = this.seatOffset;
    const localZ = seat === 0 ? offset.z : seat === 1 ? -1.1 : -2.2;
    out.set(0, seat === 0 ? offset.y : 1.0, localZ);
    out.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.heading);
    return out.add(this.pos);
  }

  aimTurret(yaw: number, pitch: number): void {
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return;
    this.turretTargetYaw = yaw;
    this.turretTargetPitch = clamp(pitch, -0.4, 0.5);
  }

  /** Rounds that left the pintle gun this frame (420 rpm, accumulator-driven). */
  stepGun(dt: number, firing: boolean): number {
    if (!this.onGun || !firing) {
      this.gunAccum = 0;
      return 0;
    }
    const interval = 60 / BOAT.gun.rpm;
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0;
    this.gunAccum += step;
    let shots = 0;
    while (this.gunAccum >= interval && shots < 4) {
      this.gunAccum -= interval;
      shots += 1;
    }
    return shots;
  }

  /** Hull damage. Zero HP starts the same 0.9 s fuse the land vehicles use. */
  damage(amount: number): boolean {
    if (this.dead || !Number.isFinite(amount) || amount <= 0) return false;
    this.hp = Math.max(0, this.hp - amount);
    if (this.hp <= 0) this.kill();
    return true;
  }

  kill(): void {
    if (this.dead) return;
    this.dead = true;
    this.fuse = 0.9;
    this.occupied = false;
    this.seat = -1;
    for (const material of this.materials) {
      if (material instanceof THREE.MeshStandardMaterial) {
        material.color.set(0x1a1a1a);
        material.roughness = 1;
      }
    }
  }

  /**
   * One frame of boat physics.
   *
   * Same fixed-substep contract as the land vehicles: 1/120 s slices, a clamped
   * frame, a world-space velocity so the hull can slide, and never a NaN out of
   * a zero or absurd `dt`.
   */
  update(dt: number, input: InputState | null, world: { colliders: AABB[]; collidersNear(x: number, z: number, r: number, out: number[]): number[] }, binds: Keybinds = DEFAULT_KEYBINDS) {
    const e = this.events;
    e.horn = false;
    e.detonated = false;
    e.shots = 0;
    e.wake = 0;
    if (!Number.isFinite(dt) || dt <= 0) return;
    const frame = Math.min(dt, 0.05);
    this.time += frame;

    if (this.dead) {
      if (this.fuse > 0) {
        this.fuse = Math.max(0, this.fuse - frame);
        if (this.fuse === 0) e.detonated = true;
      }
      this.speed = damp(this.speed, 0, 2, frame);
    }

    const steps = Math.max(1, Math.ceil(frame / (1 / 120)));
    const h = frame / steps;
    for (let i = 0; i < steps; i += 1) this.step(h, input, world, binds);

    // ---- buoyancy: a hull is never still ----
    const swell = Math.sin(this.time * BOAT.bob.rate + this.pos.x * 0.02) * BOAT.bob.height;
    const squat = -Math.min(0.14, Math.abs(this.speed) * 0.006);
    this.pos.y = WATER_Y + swell + squat;
    this.mesh.position.copy(this.pos);
    const pitch = Math.sin(this.time * BOAT.bob.rate * 0.8 + this.pos.z * 0.015) * BOAT.bob.pitch
      - Math.min(0.16, this.speed * 0.006);
    const roll = Math.sin(this.time * BOAT.bob.rate * 0.6 + this.pos.x * 0.03) * BOAT.bob.roll
      + this.steer * Math.min(0.18, Math.abs(this.speed) * 0.008);
    this.mesh.rotation.set(pitch, this.heading, roll);

    // ---- wake ----
    this.wakeClock += frame;
    if (this.wakeClock >= BOAT.wakeInterval) {
      this.wakeClock = 0;
      const sternX = this.pos.x - Math.sin(this.heading) * 2.6;
      const sternZ = this.pos.z - Math.cos(this.heading) * 2.6;
      if (Math.abs(this.speed) > 1.2) this.wake.push(sternX, sternZ, this.heading, Math.abs(this.speed));
    }
    this.wake.update(frame);
    e.wake = clamp(Math.abs(this.speed) / BOAT.maxSpeed, 0, 1);

    // ---- gun ----
    const wantRel = this.turretTargetYaw - this.heading;
    this.turretYaw = angleDamp(this.turretYaw, wantRel, 2.4, frame);
    this.turretPitch = damp(this.turretPitch, this.turretTargetPitch, 2.4, frame);
    this.turretGroup.rotation.y = this.turretYaw;
    this.gunGroup.rotation.x = -this.turretPitch;

    if (input !== null && !this.dead) e.horn = input.justPressed.has(binds.horn);
  }

  private step(h: number, input: InputState | null, world: { colliders: AABB[]; collidersNear(x: number, z: number, r: number, out: number[]): number[] }, binds: Keybinds): void {
    const canDrive = input !== null && this.driven;
    const forwardHeld = canDrive && held(input.keys, binds, "forward");
    const backHeld = canDrive && held(input.keys, binds, "back");
    const steerIn = canDrive
      ? (held(input.keys, binds, "left") ? 1 : 0) - (held(input.keys, binds, "right") ? 1 : 0)
      : 0;

    if (forwardHeld) this.speed = Math.min(this.speed + BOAT.accel * h, BOAT.maxSpeed);
    else if (backHeld) this.speed = Math.max(this.speed - BOAT.accel * 1.1 * h, -BOAT.maxSpeed * 0.3);
    else this.speed = damp(this.speed, 0, 0.5, h);

    this.steer = damp(this.steer, steerIn, 6, h);
    const authority = clamp(Math.abs(this.speed) / 7, 0, 1) * BOAT.steer;
    this.heading += this.steer * authority * h * Math.sign(this.speed || 1);

    this.fwd.set(Math.sin(this.heading), Math.cos(this.heading));
    this.right.set(this.fwd.y, -this.fwd.x);
    let vf = this.velocity.x * this.fwd.x + this.velocity.y * this.fwd.y;
    let vl = this.velocity.x * this.right.x + this.velocity.y * this.right.y;
    // The planing hull follows the throttle with a soft lag; the slide is the
    // lateral part, bled off by grip over time.
    vf = damp(vf, this.speed, 5, h);
    vl *= Math.exp(-BOAT.grip * h);
    this.velocity.set(this.fwd.x * vf + this.right.x * vl, this.fwd.y * vf + this.right.y * vl);

    const nx = this.pos.x + this.velocity.x * h;
    const nz = this.pos.z + this.velocity.y * h;
    // The beach is a wall: the keel needs BOAT.draft of water under it.
    let blocked = terrainHeight(nx, nz) > WATER_Y - BOAT.draft;
    this.aground = blocked;
    if (!blocked && Math.hypot(this.velocity.x, this.velocity.y) > 0.05) {
      const idxs = world.collidersNear(nx, nz, 4.2, this.nearColliders);
      for (const i of idxs) {
        const c = world.colliders[i];
        if (c.max.y < this.pos.y + 0.3) continue;
        if (
          nx + BOAT.size.w > c.min.x && nx - BOAT.size.w < c.max.x &&
          nz + BOAT.size.l > c.min.z && nz - BOAT.size.l < c.max.z
        ) {
          blocked = true;
          break;
        }
      }
    }
    if (blocked) {
      if (Math.abs(this.speed) > 8) this.damage(Math.abs(this.speed) * 0.8);
      this.speed *= -0.2;
      this.velocity.multiplyScalar(-0.2);
    } else {
      this.pos.x = clamp(nx, -600, 600);
      this.pos.z = clamp(nz, -600, 600);
    }
  }

  /** The hull, sculpted from lofted profiles rather than boxes. */
  private build(library?: MaterialLibrary): void {
    const surface = (name: "metalPainted" | "metalDark" | "glass" | "steel", color: number, roughness: number, metalness: number): THREE.MeshStandardMaterial => {
      if (library === undefined) return new THREE.MeshStandardMaterial({ color, roughness, metalness });
      const material = library.get(name).clone();
      material.color.setHex(color);
      material.roughness = roughness;
      material.metalness = metalness;
      return material;
    };
    const hull = surface("metalPainted", 0x5d6b6a, 0.48, 0.3);
    const deck = surface("metalPainted", 0x8d9184, 0.62, 0.15);
    const dark = surface("metalDark", 0x22282a, 0.6, 0.5);
    const glass = surface("glass", 0x18262e, 0.12, 0.55);
    glass.transparent = true;
    glass.opacity = 0.55;
    const light = new THREE.MeshStandardMaterial({ color: 0xfff1c6, emissive: 0xffe6a0, emissiveIntensity: 2.0, roughness: 0.3, metalness: 0.1 });
    const rubber = surface("metalPainted", 0x141516, 0.95, 0.02);
    this.materials.push(hull, deck, dark, glass, light, rubber);

    const kit = new BoatKit();
    // Planing hull: a deep V that flares to a squared transom. The profile is
    // (width, height) and it is extruded along the keel, so the stem is sharp.
    kit.hull(
      [
        [-0.9, -0.55], [-1.05, 0.1], [-1.15, 0.62], [-0.95, 0.86],
        [0.95, 0.86], [1.15, 0.62], [1.05, 0.1], [0.9, -0.55],
      ],
      -2.7,
      2.9,
    );
    // Gunwale, foredeck and the transom plate.
    kit.hull([[-1.18, 0.8], [-1.18, 0.98], [1.18, 0.98], [1.18, 0.8]], -2.7, 2.95, "deck");
    kit.hull([[-0.7, 0.5], [0.7, 0.5], [0.9, 0.9], [-0.9, 0.9]], 1.9, 2.85, "deck");
    kit.box("deck", 2.3, 0.08, 0.16, 0, 0.9, -2.78);
    // Cockpit well and the console.
    kit.box("deck", 1.9, 0.06, 2.1, 0, 0.86, 0.15);
    kit.box("dark", 1.1, 0.5, 0.7, 0, 1.12, 0.55, -0.12);
    kit.box("glass", 1.0, 0.42, 0.06, 0, 1.42, 0.9, -0.35);
    kit.torus("dark", 0.16, 0.024, 0, 1.22, 0.3, -0.2);
    // Thwart seats.
    for (const sx of [-0.55, 0.55]) kit.box("deck", 0.5, 0.1, 0.5, sx, 0.95, -0.9);
    kit.box("deck", 1.5, 0.1, 0.45, 0, 0.95, -2.0);
    // Rails, cleats, fenders and the light bar.
    for (const sx of [-1.05, 1.05]) {
      kit.strut("dark", 0.03, new THREE.Vector3(sx, 0.98, 2.4), new THREE.Vector3(sx, 0.98, -2.4));
      for (const z of [-1.6, 0, 1.6]) kit.strut("dark", 0.028, new THREE.Vector3(sx, 0.98, z), new THREE.Vector3(sx, 1.16, z));
      kit.cylinder("rubber", 0.16, 0.16, 0.3, sx * 1.08, 0.78, 0.9, "y", 10);
    }
    kit.box("dark", 0.8, 0.08, 0.1, 0, 1.2, 2.55);
    for (const sx of [-0.28, 0.28]) kit.box("light", 0.14, 0.08, 0.05, sx, 1.2, 2.6);
    kit.strut("dark", 0.014, new THREE.Vector3(0.9, 0.98, -2.3), new THREE.Vector3(0.98, 2.4, -2.4));
    // Outboard wells and the engine block, so it reads as powered.
    kit.box("dark", 0.7, 0.3, 0.4, 0, 0.7, -2.6);
    for (const sx of [-0.4, 0.4]) kit.cylinder("dark", 0.14, 0.14, 0.5, sx, 0.62, -2.95, "y", 10);
    // Pintle gun on the foredeck.
    this.turretGroup.position.set(0, 1.0, 1.55);
    const gun = new BoatKit();
    gun.cylinder("dark", 0.14, 0.18, 0.2, 0, 0, 0, "y", 10);
    gun.box("dark", 0.16, 0.16, 0.55, 0, 0.2, -0.12);
    gun.cylinder("dark", 0.04, 0.045, 0.7, 0, 0.2, -0.7, "z", 10);
    gun.box("dark", 0.16, 0.2, 0.2, 0.18, 0.16, 0.02);
    gun.strut("dark", 0.025, new THREE.Vector3(-0.2, 0.4, 0.04), new THREE.Vector3(-0.08, 0.2, -0.1));
    this.geometries.push(...gun.finish(this.gunGroup, { hull: dark, deck: dark, dark, glass: dark, light: dark, rubber: dark }, "boat:gun"));
    const turret = new BoatKit();
    turret.cylinder("dark", 0.3, 0.34, 0.1, 0, 0, 0, "y", 14);
    this.geometries.push(...turret.finish(this.turretGroup, { hull: dark, deck: dark, dark, glass: dark, light: dark, rubber: dark }, "boat:turret"));
    this.turretGroup.add(this.gunGroup);
    this.mesh.add(this.turretGroup);

    this.geometries.push(
      ...kit.finish(this.mesh, { hull, deck, dark, glass, light, rubber }, "boat"),
    );
  }

  aabb(out: { min: THREE.Vector3; max: THREE.Vector3 }): void {
    const c = Math.abs(Math.cos(this.heading));
    const s = Math.abs(Math.sin(this.heading));
    const ew = BOAT.size.w * c + BOAT.size.l * s;
    const el = BOAT.size.w * s + BOAT.size.l * c;
    out.min.set(this.pos.x - ew, this.pos.y - 0.5, this.pos.z - el);
    out.max.set(this.pos.x + ew, this.pos.y + BOAT.size.h, this.pos.z + el);
  }

  dispose(): void {
    this.turretGroup.removeFromParent();
    this.wake.dispose();
    this.mesh.removeFromParent();
    for (const geo of this.geometries) geo.dispose();
    this.geometries.length = 0;
    for (const material of this.materials) material.dispose();
    this.materials.length = 0;
    this.mesh.clear();
  }
}

/** Owns the boats, their dock spawns and their per-frame update. */
export class BoatManager {
  boats: Boat[] = [];
  private readonly scene: THREE.Scene;
  private readonly library: MaterialLibrary | undefined;

  constructor(scene: THREE.Scene, library?: MaterialLibrary) {
    this.scene = scene;
    this.library = library;
  }

  clear(): void {
    for (const b of this.boats) b.dispose();
    this.boats = [];
  }

  /** Spawns one hull per dock. Every dock must be in water. */
  spawnAll(spawns: readonly BoatSpawn[]): number {
    this.clear();
    let refused = 0;
    for (const s of spawns) {
      if (terrainHeight(s.x, s.z) > WATER_Y - BOAT.draft) {
        refused += 1;
        continue;
      }
      const boat = new Boat(s.x, s.z, s.rot, this.library);
      this.boats.push(boat);
      this.scene.add(boat.mesh);
      this.scene.add(boat.wake.mesh);
    }
    return refused;
  }

  nearest(pos: THREE.Vector3, range: number): Boat | null {
    let best: Boat | null = null;
    let bd = range;
    for (const boat of this.boats) {
      if (boat.dead) continue;
      const d = boat.pos.distanceTo(pos);
      if (d < bd) {
        bd = d;
        best = boat;
      }
    }
    return best;
  }

  update(
    dt: number,
    input: InputState | null,
    driven: Boat | null,
    world: VehicleLikeWorld,
    binds: Keybinds = DEFAULT_KEYBINDS,
  ): void {
    for (const boat of this.boats) {
      boat.update(dt, boat === driven ? input : null, world, binds);
    }
  }
}

/** The slice of `World` the boats ask for (structural, like `VehicleWorld`). */
export interface VehicleLikeWorld {
  colliders: AABB[];
  collidersNear(x: number, z: number, r: number, out: number[]): number[];
}

/** Re-exported so callers can name the spawn type without importing `world`. */
export type { BoatSpawn, VehicleSpawn };
