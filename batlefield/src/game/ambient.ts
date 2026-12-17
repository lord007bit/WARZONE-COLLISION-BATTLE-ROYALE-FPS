// ============================================================
// AMBIENT — the living world: clouds, birds, dust, tracers, thunder (5G)
// ============================================================
//
// The map was still: the sun moved, the rain fell, and nothing else. This
// director adds the cheap motion that makes an island feel inhabited — and it
// is written to a budget, because "atmosphere" is not a licence to spend draws:
//
//   cloud layer      drives the sky deck's wind offset (0 draws of its own)
//   bird flock       one InstancedMesh of 12–28 birds, LOD-gated to 360 m
//   dust devils      one InstancedMesh of 5–15 wisps, sand only, ≤ 0.16 alpha
//   horizon tracers  one pooled LineSegments, 6–12 live segments
//   thunder          a *decay envelope* fed to the sky rig, never an exposure
//
// Every number is either a pure function of time or a seeded draw, so the unit
// suite and the soak can drive the whole director head-lessly and assert that
// it stays inside the lighting calibration (`lighting.test.ts` owns the bands).

import * as THREE from "three";
import { clamp, mulberry32 } from "./utils";
import { cloudLayerAlpha } from "./lighting";
import { lightningSunBoost, rainLightning } from "./landmarks";
import type { WeatherParams } from "./weather";
import { normalizeQuality, type QualitySetting } from "./pipeline";

export interface AmbientBudget {
  birds: number;
  devils: number;
  tracers: number;
}

/** Per-tier content budget: this is what keeps `low` genuinely cheap. */
export function ambientBudget(quality: string): AmbientBudget {
  const tier: QualitySetting = normalizeQuality(quality);
  if (tier === "low") return { birds: 12, devils: 2, tracers: 6 };
  if (tier === "medium") return { birds: 20, devils: 2, tracers: 9 };
  return { birds: 28, devils: 3, tracers: 12 };
}

export interface AmbientStats {
  birds: number;
  devils: number;
  tracers: number;
  /** Birds/clouds/devils that actually updated this frame (LOD-gated). */
  animated: number;
  /** Draw calls the ambient layer adds (group meshes that are visible). */
  draws: number;
  /** Triangles in those meshes. */
  triangles: number;
  /** Current thunder envelope, 0..1. */
  flash: number;
  /** Added sun intensity from that envelope (≤ LIGHTNING_SUN_ADD). */
  sunBoost: number;
}

/** Birds circle their flock centre at this radius (m). */
export const FLOCK_RADIUS = 26;
/** Metres at which the flock stops being drawn at all. */
export const FLOCK_RANGE = 360;
/** Bird wing-flap rate (rad/s). */
export function wingFlap(seconds: number, index = 0): number {
  const t = Number.isFinite(seconds) ? seconds : 0;
  const i = Number.isFinite(index) ? index : 0;
  return Math.sin(t * 9.5 + i * 1.7);
}

/** Boid offset around the flock centre: a lazy 3-D circle with per-bird phase. */
export function boidOffset(index: number, seconds: number, out: THREE.Vector3): THREE.Vector3 {
  const i = Number.isFinite(index) ? index : 0;
  const t = Number.isFinite(seconds) ? seconds : 0;
  const phase = i * 2.399963; // golden angle: no two birds share a slot
  const radius = FLOCK_RADIUS * (0.55 + ((i * 37) % 11) / 22);
  const height = Math.sin(t * 0.6 + phase) * 3.2;
  return out.set(
    Math.cos(t * 0.55 + phase) * radius,
    height,
    Math.sin(t * 0.55 + phase) * radius,
  );
}

/** Dust-devil spin (rad/s) and the lift that makes it read as a column. */
export function devilSpin(seconds: number, seed = 1): number {
  const t = Number.isFinite(seconds) ? seconds : 0;
  return t * (1.6 + (seed % 3) * 0.45);
}

/** A tracer's 0..1 life, `period` seconds from launch to fade-out. */
export function tracerLife(age: number, period = 2.4): number {
  const a = Number.isFinite(age) && age > 0 ? age : 0;
  const p = period > 0 ? period : 2.4;
  return clamp(a / p, 0, 1);
}

export class AmbientDirector {
  readonly group = new THREE.Group();
  readonly stats: AmbientStats = {
    birds: 0,
    devils: 0,
    tracers: 0,
    animated: 0,
    draws: 0,
    triangles: 0,
    flash: 0,
    sunBoost: 0,
  };

  private readonly rng: () => number;

  private birds: THREE.InstancedMesh | null = null;
  private birdMat: THREE.MeshBasicMaterial | null = null;
  private flockCentre = new THREE.Vector3(0, 58, 0);
  private birdOffsets: THREE.Vector3[] = [];

  private devils: THREE.InstancedMesh | null = null;
  private devilMat: THREE.MeshBasicMaterial | null = null;
  private devilSeeds: { x: number; z: number; y: number; seed: number }[] = [];

  private tracers: THREE.LineSegments | null = null;
  private tracerMat: THREE.LineBasicMaterial | null = null;
  private tracerState: { from: THREE.Vector3; dir: THREE.Vector3; age: number; period: number }[] = [];

  private cloud = { x: 0, y: 0 };
  private flashLevel = 0;
  private cooldown = 0;
  private rain = 0;
  private cloudCover = 0.25;
  private time = 0;
  private quality: QualitySetting = "high";
  private readonly dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene, rng: () => number = mulberry32(90210)) {
    this.rng = rng;
    this.group.name = "ambient";
    scene.add(this.group);
    this.build("high");
  }

  /** Rebuilds the pools for a quality tier (also the constructor's path). */
  build(quality: string): void {
    this.quality = normalizeQuality(quality);
    const next = ambientBudget(this.quality);
    this.clear();
    this.buildBirds(next.birds);
    this.buildDevils(next.devils);
    this.buildTracers(next.tracers);
    this.stats.birds = next.birds;
    this.stats.devils = next.devils;
    this.stats.tracers = next.tracers;
  }

  /** Weather drives rain (thunder) and cloud cover (drift speed). */
  setWeather(params: WeatherParams): void {
    this.rain = clamp(params.rainLevel, 0, 1);
    this.cloudCover = clamp(params.cloud, 0, 1);
  }

  private buildBirds(count: number): void {
    if (count <= 0) return;
    // A bird is two triangles: a bent-wing chevron reads at 200 m and costs
    // nothing. One instanced draw for the whole flock.
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [
          -0.9, 0, 0, 0, 0.18, 0.35, 0, 0, -0.5,
          0.9, 0, 0, 0, 0.18, 0.35, 0, 0, -0.5,
        ],
        3,
      ),
    );
    geo.computeVertexNormals();
    this.birdMat = new THREE.MeshBasicMaterial({
      color: 0x2b2f33,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthWrite: true,
    });
    const mesh = new THREE.InstancedMesh(geo, this.birdMat, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    this.birds = mesh;
    this.group.add(mesh);
    this.birdOffsets = Array.from({ length: count }, () => new THREE.Vector3());
  }

  private buildDevils(count: number): void {
    if (count <= 0) return;
    const geo = new THREE.PlaneGeometry(6, 9);
    this.devilMat = new THREE.MeshBasicMaterial({
      color: 0xb9a37c,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    });
    const mesh = new THREE.InstancedMesh(geo, this.devilMat, count * 5);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    this.devils = mesh;
    this.group.add(mesh);
    // Seeded, deterministic sites on the beach band around the island.
    this.devilSeeds = Array.from({ length: count }, (_, i) => {
      const angle = (i * 2.399963 + this.rng() * 0.4) % (Math.PI * 2);
      const radius = 300 + this.rng() * 140;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      return { x, z, y: 3 + this.rng() * 4, seed: i + 1 };
    });
  }

  private buildTracers(count: number): void {
    if (count <= 0) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(count * 6), 3));
    geo.setDrawRange(0, 0);
    this.tracerMat = new THREE.LineBasicMaterial({
      color: 0xffd9a0,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.tracers = new THREE.LineSegments(geo, this.tracerMat);
    this.tracers.frustumCulled = false;
    this.group.add(this.tracers);
    this.tracerState = Array.from({ length: count }, (_, i) => {
      const angle = this.rng() * Math.PI * 2;
      const ra = 300 + this.rng() * 180;
      const from = new THREE.Vector3(
        Math.cos(angle) * ra,
        8 + this.rng() * 26,
        Math.sin(angle) * ra,
      );
      const dir = new THREE.Vector3(
        Math.cos(angle + Math.PI / 2 + (this.rng() - 0.5) * 0.6),
        (this.rng() - 0.5) * 0.12,
        Math.sin(angle + Math.PI / 2 + (this.rng() - 0.5) * 0.6),
      ).normalize();
      return { from, dir, age: (i / count) * 2.4, period: 2 + this.rng() * 1.6 };
    });
  }

  /**
   * Advances every pool.
   *
   * Returns `true` on the frame a lightning strike should fire; the caller owns
   * the sky rig, so the director never touches exposure or sun intensity itself.
   */
  update(dt: number, camera: THREE.Vector3): boolean {
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    this.time += step;
    let animated = 0;

    // ---- cloud layer: one wind vector, drifting with the sleeve at altitude ----
    const windSpeed = 0.9 + this.cloudCover * 2.1;
    this.cloud.x = (this.cloud.x + step * windSpeed * 0.004) % 1;
    this.cloud.y = (this.cloud.y + step * windSpeed * 0.0022) % 1;

    // ---- bird flock: anchored to the camera so it is always worth looking at --
    const flockVisible = camera.y > -20 && this.birds !== null;
    if (this.birds !== null && flockVisible) {
      const centreY = clamp(camera.y + 34, 34, 130);
      this.flockCentre.lerp(new THREE.Vector3(camera.x, centreY, camera.z), clamp(step * 0.35, 0, 1));
      let drawn = 0;
      for (let i = 0; i < this.birds.count; i += 1) {
        const offset = boidOffset(i, this.time, this.birdOffsets[i] ?? new THREE.Vector3());
        this.dummy.position.copy(this.flockCentre).add(offset);
        const flap = wingFlap(this.time, i);
        this.dummy.rotation.set(flap * 0.5, (this.time * 0.4 + i) % (Math.PI * 2), 0);
        this.dummy.scale.setScalar(1.5);
        this.dummy.updateMatrix();
        this.birds.setMatrixAt(i, this.dummy.matrix);
        drawn += 1;
      }
      this.birds.instanceMatrix.needsUpdate = true;
      const near = Math.hypot(camera.x - this.flockCentre.x, camera.z - this.flockCentre.z);
      this.birds.visible = near < FLOCK_RANGE && cloudLayerAlpha(camera.y, 188, this.cloudCover) < 0.2;
      if (this.birds.visible) animated += drawn;
    }

    // ---- dust devils: only when the air is dry and the camera is close ----
    const devils = this.devils;
    if (devils !== null) {
      const dry = this.rain < 0.25;
      let drawn = 0;
      this.devilSeeds.forEach((site, s) => {
        const near = Math.hypot(camera.x - site.x, camera.z - site.z);
        const visible = dry && near < 320;
        const spin = devilSpin(this.time, site.seed);
        for (let k = 0; k < 5; k += 1) {
          const index = s * 5 + k;
          if (!visible) {
            this.dummy.position.set(site.x, -50, site.z);
            this.dummy.scale.setScalar(0.0001);
          } else {
            const angle = spin + (k / 5) * Math.PI * 2;
            const lift = (k / 5) * 4;
            this.dummy.position.set(
              site.x + Math.cos(angle) * 2.2,
              site.y + lift,
              site.z + Math.sin(angle) * 2.2,
            );
            this.dummy.rotation.set(0, -angle, 0);
            this.dummy.scale.set(1 - k * 0.1, 1, 1);
            drawn += 1;
          }
          this.dummy.updateMatrix();
          devils.setMatrixAt(index, this.dummy.matrix);
        }
      });
      devils.instanceMatrix.needsUpdate = true;
      devils.visible = dry;
      animated += drawn;
    }

    // ---- distant horizon tracers: pooled line segments, always respawning ----
    if (this.tracers !== null) {
      const attr = this.tracers.geometry.getAttribute("position") as THREE.BufferAttribute;
      let live = 0;
      this.tracerState.forEach((tracer, i) => {
        tracer.age += step;
        if (tracer.age > tracer.period) {
          tracer.age = 0;
          const angle = this.rng() * Math.PI * 2;
          const ra = 300 + this.rng() * 200;
          tracer.from.set(Math.cos(angle) * ra, 6 + this.rng() * 30, Math.sin(angle) * ra);
          tracer.dir
            .set(Math.cos(angle + Math.PI / 2 + (this.rng() - 0.5) * 0.7), (this.rng() - 0.5) * 0.1, Math.sin(angle + Math.PI / 2 + (this.rng() - 0.5) * 0.7))
            .normalize();
          tracer.period = 1.8 + this.rng() * 1.8;
        }
        const life = tracerLife(tracer.age, tracer.period);
        const length = 12 + life * 34;
        attr.setXYZ(i * 2, tracer.from.x, tracer.from.y, tracer.from.z);
        attr.setXYZ(
          i * 2 + 1,
          tracer.from.x + tracer.dir.x * length,
          tracer.from.y + tracer.dir.y * length,
          tracer.from.z + tracer.dir.z * length,
        );
        if (life < 0.92) live += 1;
      });
      attr.needsUpdate = true;
      this.tracers.geometry.setDrawRange(0, this.tracerState.length * 2);
      this.tracers.visible = this.rain < 0.6;
      animated += this.tracers.visible ? live : 0;
    }

    // ---- thunder: a seeded roll and a hard decay envelope ----
    this.cooldown = Math.max(0, this.cooldown - step);
    let strike = false;
    if (this.cooldown <= 0 && rainLightning(this.rain, this.rng())) {
      this.flashLevel = 1;
      this.cooldown = 2.4 + this.rng() * 3.5;
      strike = true;
    }
    // Never sticks: even if a frame is dropped, the envelope falls at 4/s.
    this.flashLevel = Math.max(0, this.flashLevel - step * 4);

    this.stats.animated = animated;
    this.stats.flash = this.flashLevel;
    this.stats.sunBoost = lightningSunBoost(this.flashLevel);
    this.stats.draws = this.visibleDraws();
    this.stats.triangles = this.triangleCount();
    return strike;
  }

  /** The current cloud-deck offset (0..1, wrapped) to feed the sky. */
  get cloudOffset(): { x: number; y: number } {
    return this.cloud;
  }

  private visibleDraws(): number {
    let draws = 0;
    if (this.birds?.visible === true) draws += 1;
    if (this.devils?.visible === true) draws += 1;
    if (this.tracers?.visible === true) draws += 1;
    return draws;
  }

  private triangleCount(): number {
    let tris = 0;
    if (this.birds?.visible === true) tris += this.birds.count * 2;
    if (this.devils?.visible === true) tris += (this.devils.count * 6) / 3;
    if (this.tracers?.visible === true) tris += this.tracerState.length;
    return tris;
  }

  private clear(): void {
    for (const child of [...this.group.children]) {
      if (child instanceof THREE.InstancedMesh) {
        child.geometry.dispose();
        child.dispose();
      } else if (child instanceof THREE.LineSegments) {
        child.geometry.dispose();
      }
      this.group.remove(child);
    }
    this.birdMat?.dispose();
    this.devilMat?.dispose();
    this.tracerMat?.dispose();
    this.birds = null;
    this.devils = null;
    this.tracers = null;
    this.birdMat = null;
    this.devilMat = null;
    this.tracerMat = null;
    this.birdOffsets.length = 0;
    this.devilSeeds.length = 0;
    this.tracerState.length = 0;
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
  }
}
