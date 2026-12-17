// ============================================================
// Math, RNG, noise, collision primitives
// ============================================================
import * as THREE from "three";

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
// framerate independent damping
export const damp = (a: number, b: number, lambda: number, dt: number) =>
  lerp(a, b, 1 - Math.exp(-lambda * dt));

export function angleLerp(a: number, b: number, t: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export function angleDamp(a: number, b: number, lambda: number, dt: number) {
  return angleLerp(a, b, 1 - Math.exp(-lambda * dt));
}

export const dist2d = (ax: number, az: number, bx: number, bz: number) =>
  Math.hypot(ax - bx, az - bz);

// ---------- deterministic 2D value noise ----------
const hash2 = (x: number, y: number) => {
  let h = x * 374761393 + y * 668265263;
  h = (h ^ (h >> 13)) * 1274126177;
  return (((h ^ (h >> 16)) >>> 0) % 10000) / 10000;
};
const smooth = (t: number) => t * t * (3 - 2 * t);

export function noise2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  const u = smooth(xf);
  const v = smooth(yf);
  return lerp(lerp(a, b, u), lerp(c, d, u), v) * 2 - 1;
}

export function fbm2(x: number, y: number, oct = 3): number {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += noise2(x * freq, y * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return sum / norm;
}

// ---------- AABB + ray helpers ----------
export interface AABB {
  min: THREE.Vector3;
  max: THREE.Vector3;
  tag?: string;
  entity?: unknown;
}

export function aabbFromCenter(
  cx: number,
  cy: number,
  cz: number,
  w: number,
  h: number,
  d: number,
  tag?: string
): AABB {
  return {
    min: new THREE.Vector3(cx - w / 2, cy, cz - d / 2),
    max: new THREE.Vector3(cx + w / 2, cy + h, cz + d / 2),
    tag,
  };
}

const EPS = 1e-8;
// slab method; returns t or Infinity
export function rayAABB(
  ro: THREE.Vector3,
  rd: THREE.Vector3,
  box: AABB,
  maxT: number
): number {
  let tmin = 0;
  let tmax = maxT;
  const axes: ("x" | "y" | "z")[] = ["x", "y", "z"];
  for (let i = 0; i < 3; i++) {
    const ax = axes[i];
    const inv = 1 / (rd[ax] + (Math.abs(rd[ax]) < EPS ? EPS : 0));
    let t0 = (box.min[ax] - ro[ax]) * inv;
    let t1 = (box.max[ax] - ro[ax]) * inv;
    if (inv < 0) {
      const tmp = t0;
      t0 = t1;
      t1 = tmp;
    }
    tmin = Math.max(tmin, t0);
    tmax = Math.min(tmax, t1);
    if (tmax < tmin) return Infinity;
  }
  return tmin;
}

export function raySphere(
  ro: THREE.Vector3,
  rd: THREE.Vector3,
  center: THREE.Vector3,
  r: number,
  maxT: number
): number {
  const ox = center.x - ro.x;
  const oy = center.y - ro.y;
  const oz = center.z - ro.z;
  const tca = ox * rd.x + oy * rd.y + oz * rd.z;
  if (tca < 0) return Infinity;
  const d2 = ox * ox + oy * oy + oz * oz - tca * tca;
  const r2 = r * r;
  if (d2 > r2) return Infinity;
  const thc = Math.sqrt(r2 - d2);
  const t = tca - thc;
  return t >= 0 && t <= maxT ? t : Infinity;
}

export function pointInAABB(p: THREE.Vector3, b: AABB): boolean {
  return (
    p.x >= b.min.x && p.x <= b.max.x &&
    p.y >= b.min.y && p.y <= b.max.y &&
    p.z >= b.min.z && p.z <= b.max.z
  );
}

export function pick<T>(rng: () => number, arr: T[]): T {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

export function weightedPick<T extends string>(
  rng: () => number,
  table: [T, number][]
): T {
  let total = 0;
  for (const [, w] of table) total += w;
  let r = rng() * total;
  for (const [k, w] of table) {
    r -= w;
    if (r <= 0) return k;
  }
  return table[table.length - 1][0];
}

export function fmtTime(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  return `${m}:${(s % 60).toString().padStart(2, "0")}`;
}

export function uuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto)
    return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx".replace(/x/g, () =>
    ((Math.random() * 16) | 0).toString(16)
  );
}
