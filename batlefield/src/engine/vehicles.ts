// ============================================================
// VEHICLES — Tactical Rover, LTV Cargo Truck & Recon Buggy
// Forward is +Z; steering pivots separated from wheel spin
// ============================================================
import * as THREE from "three";
import { World } from "./world";
import { HALF_MAP, terrainHeight } from "./terrain";
import { AABB, clamp, damp } from "./math";

export type VehicleKind = "rover" | "truck" | "buggy";

const SPECS: Record<VehicleKind, { name: string; hp: number; maxSpd: number; accel: number; turn: number; w: number; l: number; h: number }> = {
  rover: { name: "TACTICAL ROVER", hp: 340, maxSpd: 25, accel: 12, turn: 1.85, w: 1.15, l: 2.35, h: 1.95 },
  truck: { name: "LTV CARGO TRUCK", hp: 520, maxSpd: 20, accel: 8.5, turn: 1.45, w: 1.3, l: 2.95, h: 2.4 },
  buggy: { name: "RECON BUGGY", hp: 220, maxSpd: 31, accel: 16, turn: 2.25, w: 0.98, l: 1.85, h: 1.55 },
};

export class Vehicle {
  kind: VehicleKind;
  name: string;
  pos = new THREE.Vector3();
  heading = 0;
  speed = 0;
  steer = 0;
  pitch = 0;
  roll = 0;
  hp: number;
  maxHp: number;
  boost = 100;
  dead = false;
  occupied = false;
  mesh = new THREE.Group();
  private wheelSpins: THREE.Mesh[] = [];
  private frontPivots: THREE.Group[] = [];
  private paintMats: THREE.MeshStandardMaterial[] = [];
  private seatLocal = new THREE.Vector3();

  constructor(kind: VehicleKind, x: number, z: number, rot: number) {
    this.kind = kind;
    const sp = SPECS[kind];
    this.name = sp.name;
    this.hp = this.maxHp = sp.hp;
    this.pos.set(x, terrainHeight(x, z) + 0.05, z);
    this.heading = rot;
    this.build();
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.order = "YXZ";
    this.mesh.rotation.y = rot;
  }

  private addBox(m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    this.mesh.add(mesh);
    return mesh;
  }

  private addWheel(x: number, z: number, r: number, front: boolean, tireM: THREE.Material, rimM: THREE.Material) {
    const pivot = new THREE.Group();
    pivot.position.set(x, r, z);
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.34, 14).rotateZ(Math.PI / 2), tireM);
    tire.castShadow = true;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.55, r * 0.55, 0.36, 8).rotateZ(Math.PI / 2), rimM);
    tire.add(rim);
    pivot.add(tire);
    this.mesh.add(pivot);
    this.wheelSpins.push(tire);
    if (front) this.frontPivots.push(pivot);
  }

  private build() {
    const color = this.kind === "rover" ? 0x3b444b : this.kind === "truck" ? 0x4b553f : 0x9c8254;
    const body = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.42 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1c2024, roughness: 0.65, metalness: 0.45 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x1e3344, roughness: 0.14, metalness: 0.78 });
    const tire = new THREE.MeshStandardMaterial({ color: 0x141618, roughness: 0.94 });
    const rim = new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.4, metalness: 0.7 });
    const headL = new THREE.MeshStandardMaterial({ color: 0xfff7d6, emissive: 0xffe699, emissiveIntensity: 1.6 });
    const tailL = new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xdc2626, emissiveIntensity: 1.4 });
    this.paintMats = [body, dark, glass];

    if (this.kind === "rover") {
      this.addBox(body, 2.05, 0.78, 4.4, 0, 0.85, 0);        // lower chassis
      this.addBox(body, 1.92, 0.68, 2.45, 0, 1.54, -0.35);   // SUV cabin
      this.addBox(glass, 1.82, 0.5, 0.12, 0, 1.52, 0.86);    // windshield (+Z front)
      this.addBox(glass, 1.95, 0.44, 1.9, 0, 1.54, -0.35);   // side windows
      this.addBox(dark, 2.1, 0.28, 0.25, 0, 0.62, 2.24);     // bullbar
      this.addBox(dark, 1.6, 0.1, 1.8, 0, 1.92, -0.4);       // roof rack
      this.addBox(headL, 0.34, 0.16, 0.08, -0.68, 0.92, 2.21);
      this.addBox(headL, 0.34, 0.16, 0.08, 0.68, 0.92, 2.21);
      this.addBox(tailL, 0.34, 0.16, 0.08, -0.68, 0.92, -2.21);
      this.addBox(tailL, 0.34, 0.16, 0.08, 0.68, 0.92, -2.21);
      this.addWheel(-0.98, 1.4, 0.46, true, tire, rim);
      this.addWheel(0.98, 1.4, 0.46, true, tire, rim);
      this.addWheel(-0.98, -1.4, 0.46, false, tire, rim);
      this.addWheel(0.98, -1.4, 0.46, false, tire, rim);
      this.seatLocal.set(0.42, 1.55, 0.15);
    } else if (this.kind === "truck") {
      this.addBox(body, 2.3, 0.9, 1.5, 0, 1.0, 2.0);         // armored hood (+Z)
      this.addBox(body, 2.32, 1.45, 1.75, 0, 1.52, 0.55);    // armored cab
      this.addBox(glass, 2.05, 0.52, 0.12, 0, 1.82, 1.42);   // windshield
      this.addBox(dark, 2.36, 0.55, 3.1, 0, 0.92, -1.65);    // cargo bed
      this.addBox(body, 0.18, 0.85, 3.0, -1.1, 1.55, -1.65); // bed rails
      this.addBox(body, 0.18, 0.85, 3.0, 1.1, 1.55, -1.65);
      this.addBox(dark, 2.38, 0.35, 0.3, 0, 0.72, 2.8);      // bumper
      this.addBox(headL, 0.36, 0.18, 0.08, -0.78, 1.05, 2.76);
      this.addBox(headL, 0.36, 0.18, 0.08, 0.78, 1.05, 2.76);
      this.addBox(tailL, 0.36, 0.18, 0.08, -0.78, 0.95, -3.21);
      this.addBox(tailL, 0.36, 0.18, 0.08, 0.78, 0.95, -3.21);
      this.addWheel(-1.12, 1.85, 0.56, true, tire, rim);
      this.addWheel(1.12, 1.85, 0.56, true, tire, rim);
      this.addWheel(-1.12, -1.65, 0.56, false, tire, rim);
      this.addWheel(1.12, -1.65, 0.56, false, tire, rim);
      this.seatLocal.set(0.5, 1.85, 0.55);
    } else {
      this.addBox(body, 1.55, 0.48, 3.2, 0, 0.68, 0);        // tub
      this.addBox(body, 1.35, 0.36, 1.1, 0, 0.96, 1.05);     // nose (+Z)
      this.addBox(dark, 1.5, 0.48, 0.9, 0, 1.0, -1.15);      // rear engine
      for (const sx of [-0.68, 0.68]) {
        this.addBox(dark, 0.1, 0.92, 0.1, sx, 1.32, -0.55);
        this.addBox(dark, 0.1, 0.85, 0.1, sx, 1.28, 0.45);
        this.addBox(dark, 0.1, 0.1, 1.15, sx, 1.72, -0.05);
      }
      this.addBox(dark, 1.45, 0.08, 0.95, 0, 1.74, -0.05);
      this.addBox(headL, 0.28, 0.14, 0.08, -0.5, 0.98, 1.61);
      this.addBox(headL, 0.28, 0.14, 0.08, 0.5, 0.98, 1.61);
      this.addBox(tailL, 0.28, 0.14, 0.08, -0.5, 0.95, -1.61);
      this.addBox(tailL, 0.28, 0.14, 0.08, 0.5, 0.95, -1.61);
      this.addWheel(-0.92, 1.15, 0.46, true, tire, rim);
      this.addWheel(0.92, 1.15, 0.46, true, tire, rim);
      this.addWheel(-0.96, -1.15, 0.5, false, tire, rim);
      this.addWheel(0.96, -1.15, 0.5, false, tire, rim);
      this.seatLocal.set(0.32, 1.32, -0.05);
    }
  }

  getAABB(): AABB {
    const sp = SPECS[this.kind];
    const c = Math.abs(Math.cos(this.heading));
    const s = Math.abs(Math.sin(this.heading));
    const ew = sp.w * c + sp.l * s;
    const el = sp.w * s + sp.l * c;
    return {
      minX: this.pos.x - ew, minY: this.pos.y, minZ: this.pos.z - el,
      maxX: this.pos.x + ew, maxY: this.pos.y + sp.h, maxZ: this.pos.z + el,
      surface: "metal",
    };
  }

  forward(): THREE.Vector3 {
    return new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
  }

  seatWorld(): THREE.Vector3 {
    return this.seatLocal.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), this.heading).add(this.pos);
  }

  update(
    dt: number,
    controls: { fwd: number; steer: number; brake: boolean; boost: boolean } | null,
    world: World
  ) {
    if (this.dead) return;
    const sp = SPECS[this.kind];
    const boosting = !!(controls && controls.boost && controls.fwd > 0 && this.boost > 2);
    if (boosting) this.boost = Math.max(0, this.boost - dt * 32);
    else this.boost = Math.min(100, this.boost + dt * 14);

    const maxSpd = sp.maxSpd * (boosting ? 1.32 : 1);
    const accel = sp.accel * (boosting ? 1.55 : 1);

    if (controls) {
      if (controls.fwd > 0) this.speed = Math.min(maxSpd, this.speed + accel * dt);
      else if (controls.fwd < 0) this.speed = Math.max(-sp.maxSpd * 0.42, this.speed - accel * 1.25 * dt);
      else this.speed = damp(this.speed, 0, 1.4, dt);
      if (controls.brake) this.speed = damp(this.speed, 0, 5.5, dt);
      this.steer = damp(this.steer, controls.steer, 10, dt);
      const auth = clamp(Math.abs(this.speed) / 5.5, 0, 1) * sp.turn * (controls.brake ? 1.35 : 1);
      if (Math.abs(this.speed) > 0.2) {
        this.heading += this.steer * auth * dt * (this.speed >= 0 ? 1 : -1);
      }
    } else {
      this.speed = damp(this.speed, 0, 2.2, dt);
      this.steer = damp(this.steer, 0, 8, dt);
    }

    const fwd = this.forward();
    if (Math.abs(this.speed) > 0.05) {
      const prevX = this.pos.x;
      const prevZ = this.pos.z;
      this.pos.x = clamp(this.pos.x + fwd.x * this.speed * dt, -HALF_MAP + 25, HALF_MAP - 25);
      this.pos.z = clamp(this.pos.z + fwd.z * this.speed * dt, -HALF_MAP + 25, HALF_MAP - 25);
      const hit = world.resolveHorizontal(this.pos, sp.w + 0.35, sp.h, 0.7);
      if (hit) {
        const moved = Math.hypot(this.pos.x - prevX, this.pos.z - prevZ);
        const expected = Math.abs(this.speed) * dt;
        if (moved < expected * 0.45) {
          if (Math.abs(this.speed) > 13) this.hp -= (Math.abs(this.speed) - 12) * 1.8;
          this.speed *= -0.22;
        } else {
          this.speed *= 0.92;
        }
      }
    }

    const gh = world.groundHeight(this.pos.x, this.pos.z, this.pos.y + 0.4, 0.8).y;
    const hF = terrainHeight(this.pos.x + fwd.x * 2.0, this.pos.z + fwd.z * 2.0);
    const hB = terrainHeight(this.pos.x - fwd.x * 2.0, this.pos.z - fwd.z * 2.0);
    const rx = fwd.z, rz = -fwd.x;
    const hR = terrainHeight(this.pos.x + rx * 1.1, this.pos.z + rz * 1.1);
    const hL = terrainHeight(this.pos.x - rx * 1.1, this.pos.z - rz * 1.1);

    this.pos.y = damp(this.pos.y, gh, 14, dt);
    this.pitch = damp(this.pitch, clamp((hB - hF) / 4.2, -0.38, 0.38), 10, dt);
    this.roll = damp(this.roll, clamp((hR - hL) / 2.4, -0.32, 0.32) - this.steer * clamp(this.speed / 28, 0, 1) * 0.06, 10, dt);

    this.mesh.position.copy(this.pos);
    this.mesh.rotation.set(this.pitch, this.heading, this.roll, "YXZ");

    const spin = (this.speed / 0.48) * dt;
    for (const w of this.wheelSpins) w.rotation.x += spin;
    for (const fp of this.frontPivots) fp.rotation.y = this.steer * 0.48;

    if (gh < -0.9) {
      this.speed = damp(this.speed, 0, 3.5, dt);
      this.hp -= dt * 12;
    }
  }

  kill() {
    if (this.dead) return;
    this.dead = true;
    this.speed = 0;
    for (const m of this.paintMats) {
      m.color.setHex(0x161718);
      m.roughness = 0.98;
      m.metalness = 0.1;
    }
  }
}

export class VehicleManager {
  vehicles: Vehicle[] = [];
  private scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  clear() {
    for (const v of this.vehicles) this.scene.remove(v.mesh);
    this.vehicles = [];
  }

  spawnAll(world: World) {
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
}
