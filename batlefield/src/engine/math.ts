// ============================================================
// Math, Deterministic Noise, Colliders, Spatial Hash & Rays
// ============================================================
import * as THREE from "three";

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const damp = (a: number, b: number, lambda: number, dt: number): number =>
  lerp(a, b, 1 - Math.exp(-lambda * dt));

export const smooth01 = (t: number): number => t * t * (3 - 2 * t);

export const smoothstep = (edge0: number, edge1: number, x: number): number =>
  smooth01(clamp((x - edge0) / (edge1 - edge0), 0, 1));

export function angleDiff(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function angleDamp(a: number, b: number, lambda: number, dt: number): number {
  return a + angleDiff(a, b) * (1 - Math.exp(-lambda * dt));
}

export const dist2d = (ax: number, az: number, bx: number, bz: number): number =>
  Math.hypot(ax - bx, az - bz);

// Fast deterministic 2D hash & value noise in [-1, 1]
function hash2(ix: number, iy: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

export function noise2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}

export function fbm2(x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise2(x * freq, y * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

export function ridged2(x: number, y: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise2(x * freq, y * freq));
    sum += n * n * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.12;
  }
  return sum / norm;
}

// ---------- Collision Primitives ----------
export interface AABB {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  surface?: "concrete" | "metal" | "wood" | "glass" | "rock" | "fuel";
  disabled?: boolean;
  noBullet?: boolean;
  noWalk?: boolean;
}

/** Axis-aligned walkable sloped ramp (used for stairs, bunker entrances, watchtowers) */
export interface RampCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  axis: "x" | "z";
  yAtMin: number;
  yAtMax: number;
  surface?: "concrete" | "metal" | "wood";
}

export function rampHeightAt(r: RampCollider, x: number, z: number): number {
  const t =
    r.axis === "x"
      ? clamp((x - r.minX) / Math.max(0.001, r.maxX - r.minX), 0, 1)
      : clamp((z - r.minZ) / Math.max(0.001, r.maxZ - r.minZ), 0, 1);
  return lerp(r.yAtMin, r.yAtMax, t);
}

export function rayAABB(
  ox: number, oy: number, oz: number,
  invX: number, invY: number, invZ: number,
  b: AABB,
  maxT: number
): number {
  let t1 = (b.minX - ox) * invX;
  let t2 = (b.maxX - ox) * invX;
  let tmin = t1 < t2 ? t1 : t2;
  let tmax = t1 > t2 ? t1 : t2;

  t1 = (b.minY - oy) * invY;
  t2 = (b.maxY - oy) * invY;
  tmin = Math.max(tmin, t1 < t2 ? t1 : t2);
  tmax = Math.min(tmax, t1 > t2 ? t1 : t2);

  t1 = (b.minZ - oz) * invZ;
  t2 = (b.maxZ - oz) * invZ;
  tmin = Math.max(tmin, t1 < t2 ? t1 : t2);
  tmax = Math.min(tmax, t1 > t2 ? t1 : t2);

  if (tmax < 0 || tmin > tmax || tmin > maxT) return Infinity;
  return tmin >= 0 ? tmin : 0;
}

export function rayAABBWithNormal(
  ro: THREE.Vector3,
  rd: THREE.Vector3,
  b: AABB,
  maxT: number,
  outNormal?: THREE.Vector3
): number {
  const eps = 1e-9;
  const invX = 1 / (Math.abs(rd.x) < eps ? (rd.x < 0 ? -eps : eps) : rd.x);
  const invY = 1 / (Math.abs(rd.y) < eps ? (rd.y < 0 ? -eps : eps) : rd.y);
  const invZ = 1 / (Math.abs(rd.z) < eps ? (rd.z < 0 ? -eps : eps) : rd.z);
  const t = rayAABB(ro.x, ro.y, ro.z, invX, invY, invZ, b, maxT);
  if (t === Infinity || !outNormal) return t;
  const hx = ro.x + rd.x * t;
  const hy = ro.y + rd.y * t;
  const hz = ro.z + rd.z * t;
  const dx1 = Math.abs(hx - b.minX);
  const dx2 = Math.abs(hx - b.maxX);
  const dy1 = Math.abs(hy - b.minY);
  const dy2 = Math.abs(hy - b.maxY);
  const dz1 = Math.abs(hz - b.minZ);
  const dz2 = Math.abs(hz - b.maxZ);
  const m = Math.min(dx1, dx2, dy1, dy2, dz1, dz2);
  if (m === dx1) outNormal.set(-1, 0, 0);
  else if (m === dx2) outNormal.set(1, 0, 0);
  else if (m === dy1) outNormal.set(0, -1, 0);
  else if (m === dy2) outNormal.set(0, 1, 0);
  else if (m === dz1) outNormal.set(0, 0, -1);
  else outNormal.set(0, 0, 1);
  return t;
}

export function raySphere(
  ro: THREE.Vector3,
  rd: THREE.Vector3,
  cx: number, cy: number, cz: number,
  r: number,
  maxT: number
): number {
  const ox = cx - ro.x;
  const oy = cy - ro.y;
  const oz = cz - ro.z;
  const tca = ox * rd.x + oy * rd.y + oz * rd.z;
  if (tca < 0) return Infinity;
  const d2 = ox * ox + oy * oy + oz * oz - tca * tca;
  const r2 = r * r;
  if (d2 > r2) return Infinity;
  const thc = Math.sqrt(r2 - d2);
  const t = tca - thc;
  return t >= 0 && t <= maxT ? t : Infinity;
}

/** Fast integer-keyed 2D spatial hash grid with stamp-based dedup (zero GC!) */
export class SpatialHash {
  private cellSize: number;
  private cells = new Map<number, number[]>();
  private stamps = new Int32Array(16384);
  private stamp = 1;

  constructor(cellSize = 32) {
    this.cellSize = cellSize;
  }

  private key(cx: number, cz: number): number {
    return ((cx + 512) << 12) | ((cz + 512) & 0xfff);
  }

  insert(index: number, minX: number, minZ: number, maxX: number, maxZ: number) {
    if (index >= this.stamps.length) {
      const next = new Int32Array(this.stamps.length * 2);
      next.set(this.stamps);
      this.stamps = next;
    }
    const cs = this.cellSize;
    const x0 = Math.floor(minX / cs);
    const x1 = Math.floor(maxX / cs);
    const z0 = Math.floor(minZ / cs);
    const z1 = Math.floor(maxZ / cs);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const k = this.key(cx, cz);
        let arr = this.cells.get(k);
        if (!arr) {
          arr = [];
          this.cells.set(k, arr);
        }
        arr.push(index);
      }
    }
  }

  queryBox(minX: number, minZ: number, maxX: number, maxZ: number, out: number[]): number[] {
    out.length = 0;
    const s = ++this.stamp;
    const cs = this.cellSize;
    const x0 = Math.floor(minX / cs);
    const x1 = Math.floor(maxX / cs);
    const z0 = Math.floor(minZ / cs);
    const z1 = Math.floor(maxZ / cs);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const arr = this.cells.get(this.key(cx, cz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const idx = arr[i];
          if (this.stamps[idx] !== s) {
            this.stamps[idx] = s;
            out.push(idx);
          }
        }
      }
    }
    return out;
  }

  /** 2D DDA grid traversal for ultra-fast long-range bullet/LOS raycasts */
  queryRay(ox: number, oz: number, dx: number, dz: number, maxT: number, out: number[]): number[] {
    out.length = 0;
    const s = ++this.stamp;
    const cs = this.cellSize;
    let cx = Math.floor(ox / cs);
    let cz = Math.floor(oz / cs);
    const stepX = dx >= 0 ? 1 : -1;
    const stepZ = dz >= 0 ? 1 : -1;
    const tDeltaX = Math.abs(dx) > 1e-6 ? Math.abs(cs / dx) : 1e9;
    const tDeltaZ = Math.abs(dz) > 1e-6 ? Math.abs(cs / dz) : 1e9;
    let tMaxX = Math.abs(dx) > 1e-6
      ? ((stepX > 0 ? (cx + 1) * cs : cx * cs) - ox) / dx
      : 1e9;
    let tMaxZ = Math.abs(dz) > 1e-6
      ? ((stepZ > 0 ? (cz + 1) * cs : cz * cs) - oz) / dz
      : 1e9;

    let t = 0;
    let guard = 0;
    while (t <= maxT && guard++ < 96) {
      const arr = this.cells.get(this.key(cx, cz));
      if (arr) {
        for (let i = 0; i < arr.length; i++) {
          const idx = arr[i];
          if (this.stamps[idx] !== s) {
            this.stamps[idx] = s;
            out.push(idx);
          }
        }
      }
      if (tMaxX < tMaxZ) {
        t = tMaxX;
        tMaxX += tDeltaX;
        cx += stepX;
      } else {
        t = tMaxZ;
        tMaxZ += tDeltaZ;
        cz += stepZ;
      }
    }
    return out;
  }
}

export function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

export function weightedPick<T>(rng: () => number, items: readonly (readonly [T, number])[]): T {
  let total = 0;
  for (let i = 0; i < items.length; i++) total += items[i][1];
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= items[i][1];
    if (r <= 0) return items[i][0];
  }
  return items[items.length - 1][0];
}

export function fmtTime(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

export function fmtCash(n: number): string {
  return `$${Math.max(0, Math.floor(n)).toLocaleString("en-US")}`;
}

export function uuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

let uidSeq = 1;
export function shortUid(prefix = "w"): string {
  return `${prefix}_${uidSeq++}_${Math.floor(Math.random() * 9999)}`;
}
