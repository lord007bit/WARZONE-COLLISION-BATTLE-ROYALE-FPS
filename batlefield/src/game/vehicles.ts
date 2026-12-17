// ============================================================
// VEHICLES — drivable truck & buggy, arcade physics
// ============================================================
import * as THREE from "three";
import { terrainHeight, type VehicleSpawn } from "./world";
import { InputState } from "./player";
import { clamp, damp, type AABB } from "./utils";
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

const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.3, 12);
wheelGeo.rotateZ(Math.PI / 2);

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
  wheels: THREE.Mesh[] = [];
  frontWheels: THREE.Mesh[] = [];
  smokeAcc = 0;
  seatOffset = new THREE.Vector3();
  private bodyMats: THREE.MeshStandardMaterial[] = [];
  /** Reused collider list (this runs for every vehicle, every frame). */
  private readonly nearColliders: number[] = [];
  /** Reused lateral axis for the slope tilt. */
  private readonly sideScratch = new THREE.Vector3();

  constructor(kind: VehicleKind, x: number, z: number, rot: number) {
    this.kind = kind;
    this.pos.set(x, terrainHeight(x, z), z);
    this.heading = rot;
    this.hp = this.maxHp = kind === "truck" ? 260 : 150;
    this.build();
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.y = rot;
  }

  private box(mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    this.mesh.add(m);
    return m;
  }

  private build() {
    const isTruck = this.kind === "truck";
    const body = new THREE.MeshStandardMaterial({
      color: isTruck ? 0x4a5340 : 0x8a7a52, roughness: 0.55, metalness: 0.35,
    });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1e2124, roughness: 0.7, metalness: 0.4 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x2a3a44, roughness: 0.2, metalness: 0.6 });
    const wheelM = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.95 });
    this.bodyMats = [body, dark, glass];
    if (isTruck) {
      this.box(body, 2.0, 1.1, 1.6, 0, 1.15, 1.55);          // cab
      this.box(glass, 1.9, 0.55, 0.15, 0, 1.45, 0.78);       // windshield
      this.box(body, 2.0, 0.7, 1.1, 0, 0.85, 0.35);          // hood
      this.box(dark, 2.1, 0.5, 3.2, 0, 0.75, -1.1);          // bed
      this.box(body, 2.1, 0.6, 0.15, 0, 1.15, -2.65);        // tailgate
      this.seatOffset.set(-0.55, 1.35, 1.5);
      const wpos: [number, number][] = [[-0.95, 1.3], [0.95, 1.3], [-0.95, -1.4], [0.95, -1.4]];
      for (const [wx, wz] of wpos) {
        const w = new THREE.Mesh(wheelGeo, wheelM);
        w.position.set(wx, 0.42, wz);
        this.mesh.add(w);
        this.wheels.push(w);
        if (wz > 0) this.frontWheels.push(w);
      }
    } else {
      this.box(body, 1.4, 0.5, 2.6, 0, 0.65, 0);             // tub
      this.box(body, 1.4, 0.4, 0.8, 0, 0.9, 1.0);            // nose
      this.box(dark, 0.12, 0.9, 0.12, -0.6, 1.3, -0.6);      // roll bars
      this.box(dark, 0.12, 0.9, 0.12, 0.6, 1.3, -0.6);
      this.box(dark, 1.3, 0.1, 0.1, 0, 1.72, -0.6);
      this.box(dark, 1.5, 0.35, 0.2, 0, 0.9, -1.35);         // rear
      this.box(glass, 1.1, 0.4, 0.08, 0, 1.15, 0.55);        // windshield
      this.seatOffset.set(-0.35, 1.0, 0.1);
      const wpos: [number, number][] = [[-0.8, 1.0], [0.8, 1.0], [-0.8, -1.0], [0.8, -1.0]];
      for (const [wx, wz] of wpos) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.32, 12).rotateZ(Math.PI / 2), wheelM);
        w.position.set(wx, 0.46, wz);
        this.mesh.add(w);
        this.wheels.push(w);
        if (wz > 0) this.frontWheels.push(w);
      }
    }
    // headlights
    const lightM = new THREE.MeshStandardMaterial({ color: 0xfff2c8, emissive: 0xffe9a8, emissiveIntensity: 0.9 });
    this.box(lightM, 0.25, 0.15, 0.05, -0.6, isTruck ? 0.95 : 0.85, isTruck ? 0.92 : 1.42);
    this.box(lightM, 0.25, 0.15, 0.05, 0.6, isTruck ? 0.95 : 0.85, isTruck ? 0.92 : 1.42);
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
    this.mesh.rotation.set(
      clamp((h - aheadH) / 2.4, -0.4, 0.4),
      this.heading,
      clamp((sideH2 - sideH) / 2.2, -0.35, 0.35)
    );
    // wheels
    const spin = (this.speed / 0.42) * dt;
    for (const w of this.wheels) w.rotation.x += spin;
    for (const w of this.frontWheels) w.rotation.y = this.steer * 0.45;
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
    this.mesh.rotation.z += 0.12;
  }
}

export class VehicleManager {
  vehicles: Vehicle[] = [];
  scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  clear() {
    for (const v of this.vehicles) this.scene.remove(v.mesh);
    this.vehicles = [];
  }

  spawnAll(world: VehicleWorld) {
    this.clear();
    for (const s of world.vehicleSpawns) {
      const v = new Vehicle(s.kind, s.x, s.z, s.rot);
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
