// ============================================================
// ZONE — collapsing safe area
// ============================================================
import * as THREE from "three";
import { clamp, lerp } from "./utils";

interface Phase {
  wait: number;
  shrink: number;
  radiusMult: number;
  dps: number;
}

const PHASES: Phase[] = [
  { wait: 55, shrink: 45, radiusMult: 0.6, dps: 1 },
  { wait: 38, shrink: 32, radiusMult: 0.45, dps: 2 },
  { wait: 32, shrink: 26, radiusMult: 0.3, dps: 4 },
  { wait: 26, shrink: 22, radiusMult: 0.17, dps: 8 },
  { wait: 22, shrink: 18, radiusMult: 0.085, dps: 13 },
  { wait: 18, shrink: 15, radiusMult: 0.03, dps: 20 },
  { wait: 14, shrink: 12, radiusMult: 0.0, dps: 30 },
];

export class Zone {
  center = new THREE.Vector2(0, 0);
  radius = 720;
  fromCenter = new THREE.Vector2(0, 0);
  fromRadius = 720;
  toCenter = new THREE.Vector2(0, 0);
  toRadius = 430;
  phase = 0;
  state: "waiting" | "shrinking" | "done" = "waiting";
  timer = PHASES[0].wait;
  active = true;
  wall: THREE.Mesh;
  wallMat: THREE.MeshBasicMaterial;
  pulse = 0;
  rng: () => number;

  constructor(scene: THREE.Scene, rng: () => number) {
    this.rng = rng;
    const geo = new THREE.CylinderGeometry(1, 1, 260, 64, 1, true);
    this.wallMat = new THREE.MeshBasicMaterial({
      color: 0x3fa9ff,
      transparent: true,
      opacity: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    this.wall = new THREE.Mesh(geo, this.wallMat);
    this.wall.position.y = 80;
    this.wall.frustumCulled = false;
    scene.add(this.wall);
    this.pickNext();
  }

  reset() {
    this.center.set(0, 0);
    this.radius = 720;
    this.phase = 0;
    this.state = "waiting";
    this.timer = PHASES[0].wait;
    this.active = true;
    this.pickNext();
  }

  private pickNext() {
    this.fromCenter.copy(this.center);
    this.fromRadius = this.radius;
    const mult = PHASES[this.phase]?.radiusMult ?? 0;
    const target = this.radius * mult;
    const maxOff = Math.max(0, (this.radius - target) * 0.55);
    const ang = this.rng() * Math.PI * 2;
    const off = this.rng() * maxOff;
    this.toCenter.set(
      clamp(this.center.x + Math.cos(ang) * off, -350, 350),
      clamp(this.center.y + Math.sin(ang) * off, -350, 350)
    );
    this.toRadius = Math.max(target, 3);
  }

  update(dt: number): { started: boolean; closed: boolean } {
    let started = false;
    let closed = false;
    if (!this.active) return { started, closed };
    this.timer -= dt;
    if (this.state === "waiting" && this.timer <= 0) {
      this.state = "shrinking";
      this.timer = PHASES[this.phase].shrink;
      started = true;
    } else if (this.state === "shrinking") {
      const total = PHASES[this.phase].shrink;
      const t = clamp(1 - this.timer / total, 0, 1);
      const e = t * t * (3 - 2 * t);
      this.radius = lerp(this.fromRadius, this.toRadius, e);
      this.center.set(
        lerp(this.fromCenter.x, this.toCenter.x, e),
        lerp(this.fromCenter.y, this.toCenter.y, e)
      );
      if (this.timer <= 0) {
        this.phase++;
        closed = true;
        if (this.phase >= PHASES.length) {
          this.state = "done";
          this.radius = 2;
        } else {
          this.state = "waiting";
          this.timer = PHASES[this.phase].wait;
          this.pickNext();
        }
      }
    }
    // wall visual
    this.pulse += dt * 2;
    this.wall.scale.set(this.radius, 1, this.radius);
    this.wall.position.set(this.center.x, 80, this.center.y);
    this.wallMat.opacity = 0.09 + Math.sin(this.pulse) * 0.025;
    return { started, closed };
  }

  dps(): number {
    return PHASES[Math.min(this.phase, PHASES.length - 1)].dps;
  }

  isOutside(x: number, z: number): boolean {
    return Math.hypot(x - this.center.x, z - this.center.y) > this.radius;
  }

  distToEdge(x: number, z: number): number {
    return this.radius - Math.hypot(x - this.center.x, z - this.center.y);
  }

  // time until shrink starts / current shrink remaining
  timeLabel(): { state: "waiting" | "shrinking"; t: number } {
    return { state: this.state === "shrinking" ? "shrinking" : "waiting", t: Math.max(0, this.timer) };
  }
}
