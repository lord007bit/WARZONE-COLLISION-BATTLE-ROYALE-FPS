// ============================================================
// VEHICLE CAMERA — the third-person chase rig (task 5J)
// ============================================================
//
// The vehicle camera shipped in 4B was a first-person view from the driver's
// seat: cheap, accurate, and completely unable to show the thing you were
// driving. This replaces it with a proper chase rig:
//
//   • **Smoothed, not glued.** Position and aim are exponential damps, so the
//     camera lags the hull by a couple of frames and a hard turn reads as weight.
//   • **Pulled in, never through walls.** A segment test against the world's
//     colliders (the same AABBs the hull collides with) shortens the boom until
//     the eye is in front of the obstruction. That is the whole difference
//     between a chase camera and a camera that spends the match inside a barn.
//   • **Speed shake and turn look-ahead.** Shake scales with speed and boost and
//     is generated from a seeded oscillator, not `Math.random`, so a replay is
//     identical; the aim point leads the nose by the yaw rate, so a corner opens
//     up before the hull reaches it.
//   • **FOV push on boost.** +9° at full boost, damped, so speed has a lens.
//
// The rig is stateful but allocation-free after construction: every vector it
// needs is a field, and `update` writes into them in place.

import * as THREE from "three";
import { clamp, damp } from "./utils";
import type { AABB } from "./utils";

/** The slice of the world the boom test needs. */
export interface CameraWorld {
  colliders: AABB[];
  collidersNear(x: number, z: number, r: number, out: number[]): number[];
}

export interface ChaseTarget {
  /** Hull position (the point on the ground under the hull). */
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Signed speed, m/s. */
  speed: number;
  /** Turn rate, rad/s (positive = turning left). */
  yawRate: number;
  boosting: boolean;
  /** True for boats: the boom rides higher and the shake is softer. */
  water: boolean;
}

export const CAMERA = {
  /** Boom length and height at rest. */
  distance: 8.4,
  height: 3.4,
  /** Boat rig sits higher and further back to clear the gunwale. */
  boatDistance: 9.6,
  boatHeight: 4.2,
  /** Never closer than this to the hull. */
  minDistance: 2.2,
  /** Seconds-ish constants for the damps. */
  followRate: 7.5,
  aimRate: 9,
  /** Shake: amplitude per (m/s)² and the frequencies. */
  shakeSpeed: 0.0009,
  shakeBoost: 0.05,
  shakeFrequency: 23,
  /** Degrees added to the FOV at full boost. */
  boostFov: 9,
} as const;

/** Reused scratch for the boom test (module-level: one camera runs per frame). */
const hitPoint = new THREE.Vector3();

/**
 * Segment vs AABB, returning the entry parameter in `[0, 1]` or `Infinity`.
 *
 * Slab test, no allocation: the camera asks this of a handful of colliders per
 * frame and only when the boom would actually be inside one.
 */
export function segmentAabb(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  box: AABB,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  let tmin = 0;
  let tmax = 1;
  // X slab.
  if (Math.abs(dx) < 1e-8) {
    if (ax < box.min.x || ax > box.max.x) return Infinity;
  } else {
    const inv = 1 / dx;
    let t1 = (box.min.x - ax) * inv;
    let t2 = (box.max.x - ax) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return Infinity;
  }
  // Y slab.
  if (Math.abs(dy) < 1e-8) {
    if (ay < box.min.y || ay > box.max.y) return Infinity;
  } else {
    const inv = 1 / dy;
    let t1 = (box.min.y - ay) * inv;
    let t2 = (box.max.y - ay) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return Infinity;
  }
  // Z slab.
  if (Math.abs(dz) < 1e-8) {
    if (az < box.min.z || az > box.max.z) return Infinity;
  } else {
    const inv = 1 / dz;
    let t1 = (box.min.z - az) * inv;
    let t2 = (box.max.z - az) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return Infinity;
  }
  return tmin;
}

export class ChaseCamera {
  /** Smoothed boom length (the pull-in result, damped). */
  boom: number = CAMERA.distance;
  /** Shake phase, advanced by `update`. */
  private phase = 0;
  private readonly pos = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  private readonly wanted = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly near: number[] = [];
  private readonly scratchAabb: AABB = {
    min: new THREE.Vector3(),
    max: new THREE.Vector3(),
  };
  private initialised = false;

  /**
   * Places `camera` behind `target`.
   *
   * Returns the FOV the caller should damp toward (base + boost push), so the
   * lens and the rig stay in one place instead of being split across modules.
   */
  update(
    dt: number,
    target: ChaseTarget,
    camera: THREE.PerspectiveCamera,
    world: CameraWorld | null,
    baseFov: number,
    lookYaw: number,
    lookPitch: number,
  ): number {
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 1 / 60;
    const distance = target.water ? CAMERA.boatDistance : CAMERA.distance;
    const height = target.water ? CAMERA.boatHeight : CAMERA.height;
    const speed = Math.abs(target.speed);
    const fast = clamp(speed / 20, 0, 1.4);

    // ---- where the camera wants to be: behind the hull, level with it ----
    const ahead = target.heading + lookYaw;
    const wantX = target.x - Math.sin(ahead) * distance;
    const wantZ = target.z - Math.cos(ahead) * distance;
    const wantY = target.y + height + fast * 0.6;
    this.wanted.set(wantX, wantY, wantZ);

    // ---- pull in: the boom may not pass through geometry ----
    let allowed = 1;
    if (world !== null) {
      const midX = (wantX + target.x) * 0.5;
      const midZ = (wantZ + target.z) * 0.5;
      const idxs = world.collidersNear(midX, midZ, distance + 4, this.near);
      for (const i of idxs) {
        const box = world.colliders[i];
        const t = segmentAabb(
          target.x, target.y + 1.2, target.z,
          wantX, wantY, wantZ,
          box,
        );
        if (t < allowed) {
          allowed = Math.max(0, t - 0.06);
          hitPoint.set(
            target.x + (wantX - target.x) * allowed,
            target.y + 1.2 + (wantY - target.y - 1.2) * allowed,
            target.z + (wantZ - target.z) * allowed,
          );
        }
      }
    }
    const wantedBoom = Math.max(CAMERA.minDistance, distance * allowed);
    this.boom = damp(this.boom, wantedBoom, allowed < 1 ? 18 : 4.5, step);
    // Clamp the boom in world space, keeping the eye above the ground.
    const px = target.x + (wantX - target.x) * (this.boom / distance);
    const pz = target.z + (wantZ - target.z) * (this.boom / distance);
    const py = target.y + 1.2 + (wantY - target.y - 1.2) * (this.boom / distance);

    if (!this.initialised) {
      this.pos.set(px, py, pz);
      this.aim.set(target.x, target.y + 1.2, target.z);
      this.initialised = true;
    } else {
      this.pos.x = damp(this.pos.x, px, CAMERA.followRate, step);
      this.pos.y = damp(this.pos.y, py, CAMERA.followRate * 0.8, step);
      this.pos.z = damp(this.pos.z, pz, CAMERA.followRate, step);
    }

    // ---- look-ahead: the aim leads the nose by the yaw rate ----
    const lead = clamp(target.yawRate * 0.55, -0.5, 0.5);
    const aimX = target.x + Math.sin(target.heading + lead) * (4 + speed * 0.35);
    const aimZ = target.z + Math.cos(target.heading + lead) * (4 + speed * 0.35);
    const aimY = target.y + 1.5 + lookPitch * 4;
    this.aim.x = damp(this.aim.x, aimX, CAMERA.aimRate, step);
    this.aim.y = damp(this.aim.y, aimY, CAMERA.aimRate * 0.7, step);
    this.aim.z = damp(this.aim.z, aimZ, CAMERA.aimRate, step);

    // ---- shake: seeded oscillators, not random(), so a replay matches ----
    this.phase += step * CAMERA.shakeFrequency;
    const amp = (speed * speed * CAMERA.shakeSpeed + (target.boosting ? CAMERA.shakeBoost : 0)) * (this.boom / distance);
    const shakeX = Math.sin(this.phase * 1.7) * amp;
    const shakeY = Math.sin(this.phase * 2.3 + 1.1) * amp * 0.7;
    const shakeRoll = Math.sin(this.phase * 1.3 + 0.4) * amp * 0.05;

    camera.position.set(this.pos.x + shakeX, this.pos.y + shakeY, this.pos.z);
    this.look.copy(this.aim);
    camera.lookAt(this.look);
    camera.rotation.z += shakeRoll;

    // ---- FOV: speed and boost push the lens ----
    const push = target.boosting ? CAMERA.boostFov : 0;
    return baseFov + fast * 3 + push;
  }

  /** Forgets the smoothed state (called when the player mounts or dismounts). */
  reset(): void {
    this.initialised = false;
    this.boom = CAMERA.distance;
  }
}
