// ============================================================
// PROJECT — world point → screen pixel, without a renderer (Phase 5C)
// ============================================================
//
// Damage numbers are DOM nodes positioned over a 3D scene, so every hit needs
// the same answer: where is that point on screen, is it in front of the camera,
// and how big should the text be at that distance. The naive version of this
// (call `Vector3.project(camera)` per number per frame) drags `three` into the
// React layer and still leaves the behind-camera case to the caller.
//
// This module is the pure version: give it a view frame (position + basis +
// fov + aspect) and a viewport, get back a pixel, a scale and a visibility flag.
// It is unit-tested for all four aspect ratios and for points behind the camera,
// which is exactly where a HUD projection normally breaks.

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/** The camera as a basis, not as a matrix: what the renderer already has. */
export interface ViewFrame {
  position: Vec3Like;
  /** Unit vector the camera looks along. */
  forward: Vec3Like;
  /** Unit vector to the camera's right. */
  right: Vec3Like;
  /** Unit vector up. */
  up: Vec3Like;
  /** Vertical field of view, degrees. */
  fovDeg: number;
  /** Viewport aspect (width / height). */
  aspect: number;
}

export interface Viewport {
  width: number;
  height: number;
}

export interface ScreenPoint {
  /** Pixel coordinates of the projected point (may be outside the viewport). */
  x: number;
  y: number;
  /** Depth along the camera axis, metres. */
  depth: number;
  /** Distance from the camera, metres. */
  distance: number;
  /**
   * Scale factor for a HUD element at that depth: 1 at `referenceMetres`, larger
   * when closer, smaller when further. Clamped so a point 10 cm from the lens
   * does not produce a 4000 px label.
   */
  scale: number;
  /** False when the point is behind the camera or inside the near plane. */
  visible: boolean;
  /** True when the projected pixel lands inside the viewport. */
  onScreen: boolean;
}

const NEAR = 0.05;
/** Distance at which `scale` is 1. */
export const REFERENCE_METRES = 12;

function dot(a: Vec3Like, b: Vec3Like): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** Projects one world point. Never throws, never returns NaN for sane input. */
export function projectPoint(point: Vec3Like, frame: ViewFrame, viewport: Viewport): ScreenPoint {
  const rel = {
    x: point.x - frame.position.x,
    y: point.y - frame.position.y,
    z: point.z - frame.position.z,
  };
  const depth = dot(rel, frame.forward);
  const horizontal = dot(rel, frame.right);
  const vertical = dot(rel, frame.up);
  const distance = Math.hypot(rel.x, rel.y, rel.z);

  if (!(depth > NEAR) || !Number.isFinite(depth)) {
    // Behind the camera (or exactly on the lens): no screen position exists.
    return { x: 0, y: 0, depth, distance, scale: 0, visible: false, onScreen: false };
  }

  const fov = Number.isFinite(frame.fovDeg) && frame.fovDeg > 1 ? frame.fovDeg : 75;
  const aspect = Number.isFinite(frame.aspect) && frame.aspect > 0 ? frame.aspect : 1;
  const tanHalf = Math.tan((fov * Math.PI) / 360);
  const ndcX = horizontal / (depth * tanHalf * aspect);
  const ndcY = vertical / (depth * tanHalf);

  const x = (ndcX * 0.5 + 0.5) * viewport.width;
  const y = (1 - (ndcY * 0.5 + 0.5)) * viewport.height;
  const scale = Math.max(0.35, Math.min(2.2, REFERENCE_METRES / Math.max(NEAR, depth)));

  return {
    x,
    y,
    depth,
    distance,
    scale,
    visible: true,
    onScreen: x >= 0 && x <= viewport.width && y >= 0 && y <= viewport.height,
  };
}

/**
 * A deterministic stack offset for overlapping damage numbers.
 *
 * Two numbers spawning on the same pixel look like one; this spreads them on a
 * short arc keyed by the node's id, so the same id always lands in the same
 * place (no jitter between frames).
 */
export function stackOffset(id: number, index: number): { x: number; y: number } {
  const a = (id % 97) * 0.7 + index * 1.9;
  return { x: Math.cos(a) * (index === 0 ? 0 : 10), y: Math.sin(a) * 6 - index * 7 };
}

/** Direction from `from` to `to`, normalised; zero vector when coincident. */
export function normalise(to: Vec3Like, from: Vec3Like): Vec3Like {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return { x: 0, y: 0, z: 0 };
  return { x: dx / len, y: dy / len, z: dz / len };
}

/** Shortest distance from a point to a ray `origin + t * dir`, t ≥ 0. */
export function distanceToRay(point: Vec3Like, origin: Vec3Like, dir: Vec3Like): number {
  const px = point.x - origin.x;
  const py = point.y - origin.y;
  const pz = point.z - origin.z;
  const t = Math.max(0, px * dir.x + py * dir.y + pz * dir.z);
  return Math.hypot(px - dir.x * t, py - dir.y * t, pz - dir.z * t);
}
