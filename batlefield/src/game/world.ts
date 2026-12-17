// ============================================================
// WORLD — island terrain, districts, structures, colliders
// ============================================================
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { AABB, clamp, lerp, fbm2, rayAABB, mulberry32 } from "./utils";
import { AssetManager } from "./assets";
import { MaterialLibrary, type SurfaceName } from "./materials";
import { bakeTerrainAttributes, createTerrainMaterial, type TerrainSurface } from "./terrain";
import { createWater, type WaterSurface } from "./water";
import { FoliageSystem } from "./foliage";
import { Landmarks } from "./landmarks";
import { InteriorSet } from "./interiors";
import { wetSurface, type WetSurface } from "./wetness";
import {
  buildHangar,
  buildHouse,
  buildLighthouse,
  buildRadar,
  buildTower,
  buildWarehouse,
} from "./structures";
import {
  antennaMast,
  container,
  crate,
  drum,
  hvacUnit,
  jerseyBarrier,
  pallet,
  railing,
  sandbagWall,
  streetLamp,
} from "./props";

export const MAP_SIZE = 1200;
export const ISLAND_R = 555;
export const WATER_Y = 0;

const smooth01 = (t: number) => t * t * (3 - 2 * t);
const sstep = (a: number, b: number, x: number) =>
  smooth01(clamp((x - a) / (b - a), 0, 1));

function gauss(x: number, z: number, cx: number, cz: number, s: number) {
  const dx = x - cx;
  const dz = z - cz;
  return Math.exp(-(dx * dx + dz * dz) / (2 * s * s));
}

// ---------------- districts ----------------
export interface POI {
  name: string;
  x: number;
  z: number;
}
export const POIS: POI[] = [
  { name: "DOWNTOWN", x: -250, z: -150 },
  { name: "INDUSTRIAL PORT", x: 260, z: -80 },
  { name: "MILITARY BASE", x: -280, z: 260 },
  { name: "BUNKER 07", x: -300, z: 250 },
  { name: "HILLSIDE HOMES", x: 0, z: 300 },
  { name: "AIRPORT", x: 350, z: 300 },
  { name: "PINE FOREST", x: 0, z: -320 },
  { name: "VERDANSK HEIGHTS", x: 300, z: -350 },
  { name: "RADAR STATION", x: -400, z: -320 },
  { name: "LIGHTHOUSE POINT", x: -500, z: 60 },
];

interface FlatRect { cx: number; cz: number; hw: number; hd: number; h: number; feather: number; }
const FLATS: FlatRect[] = [
  { cx: -250, cz: -150, hw: 115, hd: 115, h: 5, feather: 45 },
  { cx: 260, cz: -80, hw: 125, hd: 95, h: 4, feather: 45 },
  { cx: -280, cz: 260, hw: 135, hd: 115, h: 6, feather: 45 },
  { cx: 0, cz: 300, hw: 115, hd: 85, h: 5.5, feather: 40 },
  { cx: 350, cz: 300, hw: 155, hd: 115, h: 5, feather: 45 },
  { cx: -400, cz: -320, hw: 60, hd: 60, h: 20, feather: 40 },
  { cx: -500, cz: 60, hw: 35, hd: 35, h: 8, feather: 30 },
];

// bunker pit geometry
const PIT = { x0: -316, x1: -284, z0: 239, z1: 261, floor: 0.6 };
const RAMP = { x0: -284, x1: -262, z0: 245, z1: 255 }; // descends west into pit

export function terrainHeight(x: number, z: number): number {
  const d = Math.hypot(x, z);
  const edge = 1 - sstep(ISLAND_R * 0.84, ISLAND_R * 1.02, d);
  if (edge <= 0.001) return -6;
  let h = 3.2;
  h += fbm2(x * 0.0045 + 10, z * 0.0045 + 10, 3) * 7;
  h += fbm2(x * 0.02 + 3, z * 0.02 + 7, 2) * 1.1;
  h += gauss(x, z, 300, -350, 150) * 46;
  h += gauss(x, z, -400, -320, 110) * 16;
  h += gauss(x, z, -500, 60, 70) * 6;
  for (const f of FLATS) {
    const dx = Math.abs(x - f.cx) - f.hw;
    const dz = Math.abs(z - f.cz) - f.hd;
    const dist = Math.max(dx, dz);
    if (dist < f.feather) {
      const t = dist <= 0 ? 1 : 1 - dist / f.feather;
      h = lerp(h, f.h, smooth01(t) * 0.96);
    }
  }
  h = h * edge + -6 * (1 - edge);
  // bunker pit
  if (x > PIT.x0 - 2 && x < PIT.x1 + 2 && z > PIT.z0 - 2 && z < PIT.z1 + 2) {
    const fx = Math.min(sstep(PIT.x0 - 2, PIT.x0 + 1.5, x), 1 - sstep(PIT.x1 - 1.5, PIT.x1 + 2, x));
    const fz = Math.min(sstep(PIT.z0 - 2, PIT.z0 + 1.5, z), 1 - sstep(PIT.z1 - 1.5, PIT.z1 + 2, z));
    const k = Math.min(fx, fz);
    h = lerp(h, PIT.floor, k);
  }
  // ramp corridor (descends from east surface to pit floor)
  if (x >= PIT.x1 && x <= RAMP.x1 && z >= RAMP.z0 && z <= RAMP.z1) {
    const t = clamp(1 - (x - PIT.x1) / (RAMP.x1 - PIT.x1), 0, 1);
    h = lerp(6, PIT.floor, smooth01(t));
  }
  return h;
}

// roads (asphalt strips painted + used for surface checks)
export const ROADS: [number, number, number, number][] = [
  [-250, -150, 260, -80],   // downtown -> industrial
  [260, -80, 350, 300],     // industrial -> airport
  [350, 300, 0, 300],       // airport -> residential
  [0, 300, -280, 260],      // residential -> military
  [-280, 260, -500, 60],    // military -> lighthouse
  [-500, 60, -400, -320],   // lighthouse -> radar
  [-400, -320, 0, -320],    // radar -> forest
  [0, -320, -250, -150],    // forest -> downtown
  [0, -320, 300, -350],     // forest -> heights
  [300, -350, 260, -80],    // heights -> industrial
  [0, 300, 0, -320],        // north-south spine
  [-250, -150, -280, 260],  // downtown -> military
];

function distToRoad(x: number, z: number): number {
  let best = Infinity;
  for (const [x1, z1, x2, z2] of ROADS) {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len2 = dx * dx + dz * dz;
    let t = ((x - x1) * dx + (z - z1) * dz) / len2;
    t = clamp(t, 0, 1);
    const px = x1 + dx * t;
    const pz = z1 + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) best = d;
  }
  return best;
}

export type Surface = "grass" | "hard" | "sand" | "water";
export function surfaceAt(x: number, z: number): Surface {
  const h = terrainHeight(x, z);
  if (h < WATER_Y + 0.15) return "water";
  if (h < 2.0) return "sand";
  for (const f of FLATS) {
    if (Math.abs(x - f.cx) < f.hw && Math.abs(z - f.cz) < f.hd) {
      if (f.h <= 6 && (f.cx === 0 && f.cz === 300)) return "grass";
      return "hard";
    }
  }
  if (distToRoad(x, z) < 5) return "hard";
  return "grass";
}

export interface LootSpawn {
  x: number; y: number; z: number;
  tier: 1 | 2 | 3;
  indoor: boolean;
}

export interface VehicleSpawn { x: number; z: number; rot: number; kind: "truck" | "buggy" | "humvee" | "atv"; }

/** A boat moored at a dock (task 5J). Boats only ever spawn on water. */
export interface BoatSpawn { x: number; z: number; rot: number; }

export interface Explosive { aabb: AABB; hp: number; pos: THREE.Vector3; mesh?: THREE.Object3D; dead: boolean; }

// ============================================================
export class World {
  group = new THREE.Group();
  colliders: AABB[] = [];
  grid = new Map<string, number[]>();
  lootSpawns: LootSpawn[] = [];
  vehicleSpawns: VehicleSpawn[] = [];
  /** Coastal patrol boats, moored at the four docks (task 5J). */
  boatSpawns: BoatSpawn[] = [];
  explosives: Explosive[] = [];
  mapCanvas: HTMLCanvasElement;
  windowMat!: THREE.MeshStandardMaterial;
  lampMat!: THREE.MeshStandardMaterial;
  waterMat!: THREE.MeshStandardMaterial;
  treeMeshes: THREE.InstancedMesh[] = [];
  /** Shared PBR asset cache (textures + HDRIs). */
  readonly assets = new AssetManager();
  /** Surface library every builder draws from. */
  readonly materials: MaterialLibrary = new MaterialLibrary(this.assets);
  /** Terrain splat material (kept so the game can refresh/update it). */
  terrainSurface: TerrainSurface | null = null;
  /** The ten POI silhouettes and their animated parts (task 5G). */
  landmarks: Landmarks | null = null;
  /** Doors, windows, ladders and chests (task 5H). */
  interiors: InteriorSet | null = null;
  /** 0..1 rain wetness applied to every surface in the library (task 5H). */
  wetness = 0;
  waterSurface: WaterSurface | null = null;
  foliage: FoliageSystem | null = null;
  private rng = mulberry32(1337);

  constructor() {
    this.mapCanvas = document.createElement("canvas");
  }

  // -------- SceneBuilder adapter (structures.ts / props.ts) --------
  /** Adds raw geometry to the merge bag for a material. */
  add(material: THREE.Material, geometry: THREE.BufferGeometry) {
    let arr = this.bag.get(material);
    if (!arr) { arr = []; this.bag.set(material, arr); }
    arr.push(geometry);
  }

  /** Registers a collider by bounds (railings, glass, thin frames). */
  collider(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number, tag?: string) {
    this.addCollider({
      min: new THREE.Vector3(minX, minY, minZ),
      max: new THREE.Vector3(maxX, maxY, maxZ),
      tag,
    });
  }

  /** Material by semantic surface name. */
  material(name: SurfaceName, scale = 1, tint?: number): THREE.Material {
    return this.materials.get(name, scale, tint);
  }

  /** Advances animated surfaces (water ripples, foliage wind, landmarks). */
  update(dt: number, focus?: THREE.Vector3) {
    this.waterSurface?.update(dt);
    this.foliage?.update(dt);
    this.terrainSurface?.refresh();
    if (this.landmarks !== null && focus !== undefined) this.landmarks.update(dt, focus);
    this.interiors?.update(dt, focus);
  }

  /**
   * Applies rain wetness to the whole surface library (task 5H).
   *
   * The multiplier chain is deliberately one-way — wet surfaces get *darker*
   * and slightly less rough, never brighter or glossier than their dry spec
   * (`wetness.ts` floors the roughness). The value is damped by the game, so
   * this is only ever called with a smooth 0..1.
   */
  setWetness(level: number) {
    const next = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0));
    if (Math.abs(next - this.wetness) < 0.002) return;
    this.wetness = next;
    this.materials.applyWetness(next);
  }

  /** Releases every GPU resource the world owns. */
  dispose() {
    this.terrainSurface?.dispose();
    this.terrainSurface = null;
    this.waterSurface?.dispose();
    this.waterSurface = null;
    this.foliage?.dispose();
    this.foliage = null;
    this.landmarks?.dispose();
    this.landmarks = null;
    this.interiors?.dispose();
    this.interiors = null;
    for (const mesh of this.treeMeshes) mesh.dispose();
    this.treeMeshes.length = 0;
    this.group.traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.InstancedMesh) {
        child.geometry.dispose();
        const material = child.material;
        const list = Array.isArray(material) ? material : [material];
        for (const entry of list) entry.dispose();
      }
    });
    this.group.clear();
    this.matCache.clear();
    this.bag.clear();
    this.colliders.length = 0;
    this.grid.clear();
    this.materials.dispose();
    this.assets.dispose();
  }

  // -------- collider broadphase --------
  private gridKey(cx: number, cz: number) { return cx + ":" + cz; }
  addCollider(a: AABB) {
    this.colliders.push(a);
    const cs = 40;
    const x0 = Math.floor(a.min.x / cs);
    const x1 = Math.floor(a.max.x / cs);
    const z0 = Math.floor(a.min.z / cs);
    const z1 = Math.floor(a.max.z / cs);
    const idx = this.colliders.length - 1;
    for (let cx = x0; cx <= x1; cx++)
      for (let cz = z0; cz <= z1; cz++) {
        const k = this.gridKey(cx, cz);
        let arr = this.grid.get(k);
        if (!arr) { arr = []; this.grid.set(k, arr); }
        arr.push(idx);
      }
  }

  /**
   * Collider indices whose cell overlaps the square around `(x, z)`.
   *
   * This runs several times per entity per frame (movement, ground height,
   * raycasts), so it allocates nothing: de-duplication uses a stamp array
   * instead of a fresh `Set`, and the result is written into the caller's array.
   */
  collidersNear(x: number, z: number, r: number, out: number[]): number[] {
    out.length = 0;
    const cs = 40;
    const x0 = Math.floor((x - r) / cs);
    const x1 = Math.floor((x + r) / cs);
    const z0 = Math.floor((z - r) / cs);
    const z1 = Math.floor((z + r) / cs);
    if (this.colliders.length === 0) return out;
    if (this.visitStamp.length < this.colliders.length) {
      const grown = new Int32Array(Math.max(64, this.colliders.length * 2));
      grown.set(this.visitStamp);
      this.visitStamp = grown;
    }
    // int32 wrap: start a fresh generation long before it could ever collide.
    if (this.visitMark >= 2_000_000_000) {
      this.visitStamp.fill(0);
      this.visitMark = 0;
    }
    this.visitMark += 1;
    const mark = this.visitMark;
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const arr = this.grid.get(this.gridKey(cx, cz));
        if (!arr) continue;
        for (const i of arr) {
          if (this.visitStamp[i] === mark) continue;
          this.visitStamp[i] = mark;
          out.push(i);
        }
      }
    }
    return out;
  }
  /** Generation counter for `collidersNear`'s de-duplication. */
  private visitStamp = new Int32Array(0);
  private visitMark = 0;

  // ray vs world (colliders + terrain). returns {t, aabb?} 
  raycast(ro: THREE.Vector3, rd: THREE.Vector3, maxT: number): { t: number; aabb?: AABB } {
    let bestT = Infinity;
    let bestA: AABB | undefined;
    // walk grid along segment bounds
    const midX = ro.x + rd.x * maxT * 0.5;
    const midZ = ro.z + rd.z * maxT * 0.5;
    const r = maxT * 0.5 + 2;
    const idxs = this.collidersNear(midX, midZ, r, this._tmpIdx);
    for (const i of idxs) {
      const t = rayAABB(ro, rd, this.colliders[i], Math.min(bestT, maxT));
      if (t < bestT) { bestT = t; bestA = this.colliders[i]; }
    }
    // terrain march (skipped for rays that can't hit terrain)
    const skipTerrain = rd.y > 0.02 && ro.y > 66;
    if (!skipTerrain) {
      const step = 2.5;
      const limit = Math.min(bestT, maxT, rd.y > 0.02 ? Math.max(0, (70 - ro.y) / rd.y) : maxT);
      for (let t = step; t < limit; t += step) {
        const px = ro.x + rd.x * t;
        const py = ro.y + rd.y * t;
        const pz = ro.z + rd.z * t;
        const dy = py - terrainHeight(px, pz);
        if (dy <= 0) {
          // bisect refine
          let lo = t - step;
          let hi = t;
          for (let i = 0; i < 5; i++) {
            const m = (lo + hi) / 2;
            const my = ro.y + rd.y * m - terrainHeight(ro.x + rd.x * m, ro.z + rd.z * m);
            if (my <= 0) hi = m; else lo = m;
          }
          if (hi < bestT) { bestT = hi; bestA = undefined; }
          break;
        }
      }
    }
    return bestA !== undefined || bestT < Infinity ? { t: bestT, aabb: bestA } : { t: Infinity };
  }
  private _tmpIdx: number[] = [];
  /** Scratch list for `groundHeight` (raycast already owns `_tmpIdx`). */
  private _groundIdx: number[] = [];

  groundHeight(x: number, z: number, footY: number, step = 0.55): number {
    let g = terrainHeight(x, z);
    const idxs = this.collidersNear(x, z, 1.2, this._groundIdx);
    for (const i of idxs) {
      const c = this.colliders[i];
      if (
        x > c.min.x - 0.28 && x < c.max.x + 0.28 &&
        z > c.min.z - 0.28 && z < c.max.z + 0.28 &&
        c.max.y <= footY + step && c.max.y > g
      ) {
        g = c.max.y;
      }
    }
    return g;
  }

  // ================= BUILD =================
  build(quality: string) {
    // Textures and HDRIs stream in while the map is built; every material
    // upgrades itself in place when its maps land, so nothing blocks.
    this.assets.preload();
    this.buildTerrain();
    this.buildWater();
    this.buildDistricts();
    this.buildCoverProps();
    this.buildForest(quality);
    this.paintMapCanvas();
  }

  private terrainCache: HTMLCanvasElement | null = null;

  // ---------- terrain ----------
  private buildTerrain() {
    const segs = 200;
    const geo = new THREE.PlaneGeometry(MAP_SIZE, MAP_SIZE, segs, segs);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, terrainHeight(x, z));
    }
    geo.computeVertexNormals();
    // Layer weights are baked from the heightfield: slope + altitude decide the
    // grass/dirt/rock split, the road network paints asphalt, and the beach band
    // fades in near sea level. The shader then blends five real PBR layers.
    bakeTerrainAttributes(geo, terrainHeight, distToRoad, 6.5);
    this.terrainCache = this.renderTerrainTexture(1024);
    this.terrainSurface = createTerrainMaterial(this.assets);
    const mesh = new THREE.Mesh(geo, this.terrainSurface.material);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    this.group.add(mesh);
  }

  private renderTerrainTexture(res: number): HTMLCanvasElement {
    const cv = document.createElement("canvas");
    cv.width = res;
    cv.height = res;
    const ctx = cv.getContext("2d")!;
    const img = ctx.createImageData(res, res);
    const d = img.data;
    for (let py = 0; py < res; py++) {
      for (let px = 0; px < res; px++) {
        const x = (px / res - 0.5) * MAP_SIZE;
        const z = (py / res - 0.5) * MAP_SIZE;
        const h = terrainHeight(x, z);
        const n = fbm2(x * 0.05, z * 0.05, 2) * 0.5 + 0.5;
        let r = 86, g = 102, b = 54; // grass
        if (h < WATER_Y + 0.2) { r = 30; g = 60; b = 80; }
        else if (h < 2.2) { r = 176; g = 158; b = 110; } // sand
        else if (h > 34) { r = 110; g = 110; b = 108; } // rock
        else if (h > 26) { r = 96; g = 100; b = 82; }
        const shade = 0.85 + n * 0.3;
        const i = (py * res + px) * 4;
        d[i] = r * shade;
        d[i + 1] = g * shade;
        d[i + 2] = b * shade;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const toPx = (x: number, z: number): [number, number] => [
      (x / MAP_SIZE + 0.5) * res,
      (z / MAP_SIZE + 0.5) * res,
    ];
    // district concrete
    ctx.fillStyle = "rgba(70,72,74,0.85)";
    for (const f of FLATS) {
      if (f.cx === 0 && f.cz === 300) continue; // residential stays grassy-ish
      if (f.h > 10) continue;
      const [px, py] = toPx(f.cx - f.hw, f.cz - f.hd);
      ctx.fillRect(px, py, ((f.hw * 2) / MAP_SIZE) * res, ((f.hd * 2) / MAP_SIZE) * res);
    }
    // roads
    ctx.strokeStyle = "#242628";
    ctx.lineCap = "round";
    ctx.lineWidth = (9 / MAP_SIZE) * res;
    for (const [x1, z1, x2, z2] of ROADS) {
      const [ax, ay] = toPx(x1, z1);
      const [bx, by] = toPx(x2, z2);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
    ctx.strokeStyle = "#c8b25a";
    ctx.lineWidth = Math.max(1, (0.5 / MAP_SIZE) * res);
    ctx.setLineDash([6, 6]);
    for (const [x1, z1, x2, z2] of ROADS) {
      const [ax, ay] = toPx(x1, z1);
      const [bx, by] = toPx(x2, z2);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
    ctx.setLineDash([]);
    // runway
    const [rx, ry] = toPx(350 - 130, 285 - 14);
    ctx.fillStyle = "#1d1f21";
    ctx.fillRect(rx, ry, (260 / MAP_SIZE) * res, (28 / MAP_SIZE) * res);
    ctx.fillStyle = "#e8e8e8";
    for (let i = 0; i < 12; i++) {
      const [mx] = toPx(350 - 120 + i * 20, 285);
      const [, my] = toPx(0, 285);
      ctx.fillRect(mx, my - 1, (10 / MAP_SIZE) * res, 2);
    }
    // bunker pit shading
    const [bx2, by2] = toPx(PIT.x0, PIT.z0);
    ctx.fillStyle = "rgba(20,22,24,0.9)";
    ctx.fillRect(bx2, by2, ((PIT.x1 - PIT.x0) / MAP_SIZE) * res, ((PIT.z1 - PIT.z0) / MAP_SIZE) * res);
    return cv;
  }

  private buildWater() {
    this.waterSurface = createWater({
      assets: this.assets,
      seaLevel: WATER_Y,
      size: 3600,
      heightAt: terrainHeight,
      mapSize: MAP_SIZE,
    });
    this.waterMat = this.waterSurface.mesh.material;
    this.group.add(this.waterSurface.mesh);
  }

  // ---------- shared builder ----------
  private matCache = new Map<string, THREE.MeshStandardMaterial>();
  private mat(color: number, rough = 0.9, metal = 0.05, emissive = 0, emissiveInt = 0): THREE.MeshStandardMaterial {
    const key = `${color}|${rough}|${metal}|${emissive}|${emissiveInt}`;
    let m = this.matCache.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color, roughness: rough, metalness: metal,
        emissive, emissiveIntensity: emissiveInt,
      });
      this.matCache.set(key, m);
    }
    return m;
  }

  private bag = new Map<THREE.Material, THREE.BufferGeometry[]>();
  box(mat: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0, collide = true, tag?: string) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (ry) g.rotateY(ry);
    g.translate(x, y + h / 2, z);
    let arr = this.bag.get(mat);
    if (!arr) { arr = []; this.bag.set(mat, arr); }
    arr.push(g);
    if (collide) {
      if (Math.abs(ry) > 0.01) {
        // conservative AABB for rotated box
        const c = Math.abs(Math.cos(ry));
        const s = Math.abs(Math.sin(ry));
        const ew = w * c + d * s;
        const ed = w * s + d * c;
        this.addCollider({
          min: new THREE.Vector3(x - ew / 2, y, z - ed / 2),
          max: new THREE.Vector3(x + ew / 2, y + h, z + ed / 2),
          tag,
        });
      } else {
        this.addCollider({
          min: new THREE.Vector3(x - w / 2, y, z - d / 2),
          max: new THREE.Vector3(x + w / 2, y + h, z + d / 2),
          tag,
        });
      }
    }
  }

  private cyl(mat: THREE.Material, x: number, y: number, z: number, r: number, h: number, collide = true, tag?: string) {
    const g = new THREE.CylinderGeometry(r, r, h, 10);
    g.translate(x, y + h / 2, z);
    let arr = this.bag.get(mat);
    if (!arr) { arr = []; this.bag.set(mat, arr); }
    arr.push(g);
    if (collide)
      this.addCollider({
        min: new THREE.Vector3(x - r, y, z - r),
        max: new THREE.Vector3(x + r, y + h, z + r),
        tag,
      });
  }

  private flushBag(shadows: boolean) {
    for (const [mat, geos] of this.bag) {
      // normalize: all geometries non-indexed so merge never fails
      const norm = geos.map((g) => (g.index ? g.toNonIndexed() : g));
      const merged = mergeGeometries(norm, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = shadows;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      for (const g of geos) g.dispose();
    }
    this.bag.clear();
  }

  private addLoot(x: number, z: number, tier: 1 | 2 | 3, indoor = false, yOff = 0) {
    const y = yOff > 0 ? yOff : terrainHeight(x, z) + 0.05;
    this.lootSpawns.push({ x, y: y + 0.25, z, tier, indoor });
  }

  // standalone explosive (mesh can be hidden on detonation)
  private explosiveBarrel(mat: THREE.Material, x: number, y: number, z: number, r: number, h: number, hp: number) {
    const geo = new THREE.CylinderGeometry(r, r, h, 12);
    const mesh = new THREE.Mesh(geo, mat.clone());
    mesh.position.set(x, y + h / 2, z);
    mesh.castShadow = true;
    this.group.add(mesh);
    const aabb: AABB = {
      min: new THREE.Vector3(x - r, y, z - r),
      max: new THREE.Vector3(x + r, y + h, z + r),
      tag: "fuel",
    };
    this.addCollider(aabb);
    this.explosives.push({ aabb, hp, pos: new THREE.Vector3(x, y + h / 2, z), mesh, dead: false });
  }

  // ---------- districts ----------
  private buildDistricts() {
    const rng = this.rng;
    this.windowMat = new THREE.MeshStandardMaterial({
      color: 0x11151c, roughness: 0.3, metalness: 0.4,
      emissive: 0xffc37a, emissiveIntensity: 0.04,
    });
    this.lampMat = new THREE.MeshStandardMaterial({
      color: 0x222222, emissive: 0xffe6b0, emissiveIntensity: 0.1,
    });
    // Every wall, roof and prop now shares the PBR surface library, so a
    // concrete tower, a corrugated warehouse and a wooden crate all respond to
    // the sun and the IBL differently instead of being flat coloured blocks.
    const concrete = this.materials.get("concrete");
    const concreteDark = this.materials.get("concreteDark");
    const brickRed = this.materials.get("brick");
    const paintBlue = this.materials.get("metalPainted", 1, 0x44708f);
    const paintTan = this.materials.get("concreteDark", 0.8, 0x9c8a63);
    const paintWhite = this.materials.get("concrete", 1.2, 0xd6d7d2);
    const metalDark = this.materials.get("metalDark");
    const roofDark = this.materials.get("metalDark", 2.2, 0x4a4e52);
    const rust = this.materials.get("steelRust");
    const wood = this.materials.get("wood");
    const armyGreen = this.materials.get("camo", 1.6, 0x8f9a78);
    const tent = this.materials.get("camo", 1.2, 0x9aa383);
    const containerTints = [0x3f6f9e, 0x9c4b3d, 0x4c7c56, 0xb08a3a, 0x6b6f75];

    const gY = (x: number, z: number) => terrainHeight(x, z);

    // ============ DOWNTOWN ============
    {
      const cx = -250;
      const cz = -150;
      const block = 44;
      for (let bx = -2; bx <= 2; bx++) {
        for (let bz = -2; bz <= 2; bz++) {
          if (rng() < 0.18) continue; // empty lot
          const x = cx + bx * block + (rng() - 0.5) * 6;
          const z = cz + bz * block + (rng() - 0.5) * 6;
          const w = 16 + rng() * 14;
          const d = 16 + rng() * 14;
          const h = 12 + rng() * rng() * 55;
          const y = gY(x, z);
          const wallNames = ["concrete", "concreteDark", "brick", "metalPainted"] as const;
          const wall = wallNames[Math.floor(rng() * wallNames.length)] ?? "concrete";
          // Cornice, parapet, recessed window bays, roof plant, entrance
          // canopy and (on the tall ones) a fire escape.
          buildTower(this, { x, z, y: y - 0.5, w, d, h, wall, seed: bx * 131 + bz * 17, roll: rng });
          // ground loot around building
          this.addLoot(x + w / 2 + 2, z + (rng() - 0.5) * d, rng() < 0.3 ? 2 : 1);
          if (rng() < 0.6) this.addLoot(x - w / 2 - 2, z + (rng() - 0.5) * d, 1);
        }
      }
      // plaza loot cluster
      for (let i = 0; i < 6; i++)
        this.addLoot(cx + (rng() - 0.5) * 40, cz + (rng() - 0.5) * 40, 2);
    }

    // ============ INDUSTRIAL PORT ============
    {
      const cx = 260;
      const cz = -80;
      // warehouses (enterable)
      for (let i = 0; i < 3; i++) {
        const x = cx - 60 + i * 55;
        const z = cz - 40;
        const w = 34, d = 18, h = 9;
        const y = gY(x, z);
        const m = i % 2 ? rust : metalDark;
        // walls with big openings on east/west
        this.box(m, x, y - 0.3, z - d / 2 + 0.3, w, h, 0.6); // N wall
        this.box(m, x, y - 0.3, z + d / 2 - 0.3, w, h, 0.6); // S wall
        this.box(m, x - w / 2 + 0.3, y - 0.3, z - d / 4 - 1, 0.6, h, d / 2 - 2); // W partial
        this.box(m, x - w / 2 + 0.3, y - 0.3, z + d / 4 + 1, 0.6, h, d / 2 - 2);
        this.box(m, x + w / 2 - 0.3, y - 0.3, z - d / 4 - 1, 0.6, h, d / 2 - 2); // E partial
        this.box(m, x + w / 2 - 0.3, y - 0.3, z + d / 4 + 1, 0.6, h, d / 2 - 2);
        this.box(roofDark, x, y + h - 0.4, z, w + 1, 0.7, d + 1, 0, true); // roof (can stand)
        // loot inside
        for (let k = 0; k < 4; k++)
          this.addLoot(x + (rng() - 0.5) * (w - 6), z + (rng() - 0.5) * (d - 4), rng() < 0.5 ? 2 : 1, true);
      }
      // container yard: ribbed steel, corner castings and locking bars
      for (let i = 0; i < 26; i++) {
        const x = cx + (rng() - 0.5) * 180;
        const z = cz + 30 + (rng() - 0.5) * 80;
        const y = gY(x, z);
        const tint = containerTints[Math.floor(rng() * containerTints.length)] ?? 0x3f6f9e;
        const ry = rng() < 0.7 ? 0 : Math.PI / 2;
        container(this, x, y - 0.2, z, ry, tint, 6.2);
        if (rng() < 0.35) {
          const upper = containerTints[Math.floor(rng() * containerTints.length)] ?? 0x9c4b3d;
          container(this, x, y + 2.42, z, ry, upper, 6.2);
        }
        if (rng() < 0.3) this.addLoot(x + 4, z + 1, 2);
      }
      // cranes
      for (const [dx, dz] of [[-80, 60], [60, 70]] as const) {
        const x = cx + dx;
        const z = cz + dz;
        const y = gY(x, z);
        this.box(metalDark, x, y, z, 3, 26, 3);
        this.box(metalDark, x, y + 26, z - 10, 2, 2, 34, 0, false);
        this.box(rust, x, y + 24, z, 5, 3, 5, 0, false);
        this.box(metalDark, x + 8, y, z, 3, 26, 3);
      }
      // fuel tanks (explosive)
      for (let i = 0; i < 3; i++) {
        const x = cx + 80;
        const z = cz - 60 + i * 16;
        const y = gY(x, z);
        this.explosiveBarrel(rust, x, y, z, 4.5, 7, 40);
      }
      for (let i = 0; i < 5; i++)
        this.addLoot(cx + (rng() - 0.5) * 200, cz + (rng() - 0.5) * 140, 2);
    }

    // ============ MILITARY BASE ============
    {
      const cx = -280;
      const cz = 260;
      const y0 = 6;
      // perimeter walls with gates N and E
      const wallM = concreteDark;
      const hw = 120, hd = 100;
      const segs: [number, number, number, number][] = [
        [cx - hw, cz - hd, cx - 20, cz - hd], // N wall west part
        [cx + 20, cz - hd, cx + hw, cz - hd], // N wall east part (gate gap middle)
        [cx - hw, cz + hd, cx + hw, cz + hd], // S wall
        [cx - hw, cz - hd, cx - hw, cz + hd], // W wall
        [cx + hw, cz - hd, cx + hw, cz - 20], // E wall north part
        [cx + hw, cz + 20, cx + hw, cz + hd], // E wall south part
      ];
      for (const [x1, z1, x2, z2] of segs) {
        const w = Math.max(Math.abs(x2 - x1), 1.2);
        const d = Math.max(Math.abs(z2 - z1), 1.2);
        this.box(wallM, (x1 + x2) / 2, y0 - 0.5, (z1 + z2) / 2, w, 3.4, d);
      }
      // barracks: steel huts with window bays, door canopies and racks
      for (let i = 0; i < 4; i++) {
        const x = cx - 70 + (i % 2) * 46;
        const z = cz - 60 + Math.floor(i / 2) * 40;
        buildWarehouse(this, { x, z, y: y0, w: 26, d: 10, h: 4.5, roll: rng });
        for (let w = 0; w < 4; w++) {
          const wx = x - 9 + w * 6;
          this.box(this.materials.get("glass"), wx, y0 + 1.5, z + 5.02, 1.4, 1.1, 0.08, 0, false);
          this.box(metalDark, wx, y0 + 2.55, z + 5.08, 1.7, 0.12, 0.2, 0, false);
        }
        this.addLoot(x + 14, z, 2);
        this.addLoot(x - 14, z, 2);
      }
      // tents
      for (let i = 0; i < 3; i++) {
        const x = cx + 40 + i * 22;
        const z = cz - 70;
        this.box(tent, x, y0 - 0.2, z, 8, 3.2, 6, 0.3);
        this.addLoot(x, z + 5, 2);
      }
      // watchtowers
      for (const [dx, dz] of [[-hw + 8, -hd + 8], [hw - 8, -hd + 8], [-hw + 8, hd - 8], [hw - 8, hd - 8]] as const) {
        const x = cx + dx;
        const z = cz + dz;
        this.box(wood, x - 1.6, y0, z - 1.6, 0.5, 9, 0.5);
        this.box(wood, x + 1.6, y0, z - 1.6, 0.5, 9, 0.5);
        this.box(wood, x - 1.6, y0, z + 1.6, 0.5, 9, 0.5);
        this.box(wood, x + 1.6, y0, z + 1.6, 0.5, 9, 0.5);
        this.box(wood, x, y0 + 9, z, 5, 0.4, 5, 0, true);
        this.box(armyGreen, x, y0 + 9.4, z, 5, 1.1, 0.3, 0, false);
        this.box(roofDark, x, y0 + 12, z, 5.6, 0.3, 5.6, 0, false);
        railing(this, x, y0 + 9.4, z + 2.4, 0, 5, 1.05);
        railing(this, x + 2.4, y0 + 9.4, z, Math.PI / 2, 5, 1.05);
        railing(this, x - 2.4, y0 + 9.4, z, Math.PI / 2, 5, 1.05);
      }
      // hangar (enterable): barrel vault, interior lighting, hangar floor
      {
        const x = cx + 60;
        const z = cz + 55;
        buildHangar(this, { x, z, y: y0, w: 30, d: 24, h: 9 });
        // parked helicopter (hero vehicle work lands in Phase 4B)
        this.box(armyGreen, x, y0, z + 2, 4, 3, 9);
        this.box(armyGreen, x, y0 + 1, z + 9, 1, 1.4, 8, 0, false);
        this.box(metalDark, x, y0 + 3.4, z + 2, 14, 0.15, 0.6, 0, false);
        this.box(metalDark, x, y0 + 3.4, z + 2, 0.6, 0.15, 14, 0, false);
        for (let k = 0; k < 4; k++)
          this.addLoot(x + (rng() - 0.5) * 22, z + (rng() - 0.5) * 16, 3, true);
      }
      // sandbag emplacements and concrete anti-vehicle barriers
      for (let i = 0; i < 8; i++) {
        const x = cx + (rng() - 0.5) * 180;
        const z = cz + (rng() - 0.5) * 150;
        sandbagWall(this, x, y0 - 0.05, z, rng() * Math.PI, 5 + rng() * 3, 3);
      }
      for (let i = 0; i < 6; i++) {
        const x = cx + (rng() - 0.5) * 170;
        const z = cz + (rng() - 0.5) * 140;
        jerseyBarrier(this, x, y0 - 0.05, z, rng() * Math.PI);
      }
      // helipad
      this.cyl(concreteDark, cx - 60, y0 - 0.1, cz + 60, 12, 0.25, false);
      // ======= BUNKER 07 (underground) =======
      {
        const p = PIT;
        const wallH = 7;
        const cxp = (p.x0 + p.x1) / 2;
        const czp = (p.z0 + p.z1) / 2;
        // interior concrete walls at pit edges
        this.box(concreteDark, cxp, p.floor - 1, p.z0 + 0.3, p.x1 - p.x0, wallH, 0.6); // N
        this.box(concreteDark, cxp, p.floor - 1, p.z1 - 0.3, p.x1 - p.x0, wallH, 0.6); // S
        this.box(concreteDark, p.x0 + 0.3, p.floor - 1, czp, 0.6, wallH, p.z1 - p.z0); // W
        // E wall with doorway gap at ramp (z 245-255 open)
        this.box(concreteDark, p.x1 - 0.3, p.floor - 1, (p.z0 + RAMP.z0) / 2, 0.6, wallH, RAMP.z0 - p.z0);
        this.box(concreteDark, p.x1 - 0.3, p.floor - 1, (RAMP.z1 + p.z1) / 2, 0.6, wallH, p.z1 - RAMP.z1);
        // covered roof over west 2/3
        this.box(roofDark, p.x0 + 10, 5.4, czp, 20, 0.8, p.z1 - p.z0, 0, true);
        // interior divider with gap
        this.box(concreteDark, p.x0 + 14, p.floor, czp - 5.5, 0.5, 4.4, (p.z1 - p.z0) / 2 - 2.5);
        this.box(concreteDark, p.x0 + 14, p.floor, czp + 8, 0.5, 4.4, (p.z1 - p.z0) / 2 - 5);
        // ramp side walls
        this.box(concreteDark, (PIT.x1 + RAMP.x1) / 2, p.floor, RAMP.z0 - 0.3, RAMP.x1 - PIT.x1, wallH, 0.6);
        this.box(concreteDark, (PIT.x1 + RAMP.x1) / 2, p.floor, RAMP.z1 + 0.3, RAMP.x1 - PIT.x1, wallH, 0.6);
        // crates inside
        this.box(armyGreen, p.x0 + 6, p.floor, czp + 6, 2, 1.4, 2);
        this.box(armyGreen, p.x0 + 9, p.floor, czp - 5, 2, 1.4, 2);
        this.box(wood, p.x0 + 16, p.floor, czp + 3, 1.6, 1.2, 1.6);
        // high-tier loot
        this.addLoot(p.x0 + 5, czp - 2, 3, true, p.floor + 0.1);
        this.addLoot(p.x0 + 11, czp + 4, 3, true, p.floor + 0.1);
        this.addLoot(p.x0 + 17, czp - 6, 3, true, p.floor + 0.1);
        this.addLoot(p.x0 + 24, czp, 2, true, p.floor + 0.1);
        this.bunkerLightPos = new THREE.Vector3(p.x0 + 10, 4.4, czp);
      }
      for (let i = 0; i < 6; i++)
        this.addLoot(cx + (rng() - 0.5) * 200, cz + (rng() - 0.5) * 160, rng() < 0.5 ? 3 : 2);
    }

    // ============ RESIDENTIAL ============
    {
      const cx = 0;
      const cz = 300;
      const houseWalls = ["concrete", "concreteDark", "brick", "metalPainted"] as const;
      for (let i = 0; i < 14; i++) {
        const gx2 = i % 5;
        const gz2 = Math.floor(i / 5);
        const x = cx - 88 + gx2 * 42 + (rng() - 0.5) * 8;
        const z = cz - 55 + gz2 * 48 + (rng() - 0.5) * 8;
        const y = gY(x, z);
        const w = 9 + rng() * 3;
        const d = 7 + rng() * 2;
        const h = 3.6 + rng() * 1.6;
        const wall = houseWalls[Math.floor(rng() * houseWalls.length)] ?? "concrete";
        const ry = (rng() < 0.5 ? 0 : Math.PI / 2) + (rng() - 0.5) * 0.2;
        // Wall bays with a real door opening, window bays, a pitched roof and a
        // chimney — the house is enterable, and every wall is its own collider.
        buildHouse(this, { x, z, y, w, d, h, ry, wall, roll: rng });
      }
    }

    // ============ AIRPORT ============
    {
      const cx = 350;
      const cz = 300;
      const y = 5;
      // runway is painted; add threshold blocks & lights
      for (let i = -6; i <= 6; i++) {
        const lx = cx + i * 20;
        this.box(this.lampMat, lx, y, cz - 15.5, 0.3, 0.5, 0.3, 0, false);
        this.box(this.lampMat, lx, y, cz + 15.5, 0.3, 0.5, 0.3, 0, false);
      }
      // terminal
      {
        const x = cx - 30;
        const z = cz - 60;
        this.box(paintWhite, x, y - 0.3, z - 6.8, 46, 7, 0.6);
        this.box(paintWhite, x, y - 0.3, z + 6.8, 46, 7, 0.6);
        this.box(paintWhite, x - 22.8, y - 0.3, z, 0.6, 7, 14);
        this.box(paintWhite, x + 22.8, y - 0.3, z - 4.5, 0.6, 7, 5);
        this.box(paintWhite, x + 22.8, y - 0.3, z + 4.5, 0.6, 7, 5);
        this.box(roofDark, x, y + 6.8, z, 47, 0.6, 15, 0, true);
        for (let k = 0; k < 5; k++)
          this.addLoot(x + (rng() - 0.5) * 38, z + (rng() - 0.5) * 10, 2, true);
      }
      // control tower
      {
        const x = cx + 30;
        const z = cz - 62;
        this.box(concrete, x, y - 0.3, z, 5, 18, 5);
        this.box(paintBlue, x, y + 17.5, z, 8, 3.4, 8, 0, true);
        this.box(roofDark, x, y + 20.9, z, 8.6, 0.4, 8.6, 0, false);
        this.addLoot(x + 6, z + 2, 3);
      }
      // hangars: barrel-vault steel sheds with a wide door either end
      for (let i = 0; i < 2; i++) {
        const x = cx - 90 + i * 40;
        const z = cz - 58;
        buildHangar(this, { x, z, y, w: 26, d: 20, h: 8 });
        for (let k = 0; k < 3; k++)
          this.addLoot(x + (rng() - 0.5) * 18, z + (rng() - 0.5) * 14, rng() < 0.6 ? 3 : 2, true);
      }
      // parked cargo plane on apron
      {
        const x = cx + 60;
        const z = cz - 40;
        const fus = new THREE.CylinderGeometry(2.6, 2.6, 30, 12);
        fus.rotateX(Math.PI / 2);
        fus.translate(x, y + 3, z);
        let arr = this.bag.get(paintWhite);
        if (!arr) { arr = []; this.bag.set(paintWhite, arr); }
        arr.push(fus);
        const nose = new THREE.SphereGeometry(2.6, 10, 8);
        nose.translate(x, y + 3, z - 15);
        arr.push(nose);
        this.addCollider({ min: new THREE.Vector3(x - 3, y, z - 16), max: new THREE.Vector3(x + 3, y + 6, z + 16) });
        this.box(paintWhite, x, y + 2.6, z - 1, 30, 0.5, 4, 0, true); // wing (stand on)
        this.box(paintWhite, x, y + 5.6, z + 14, 1, 4, 2.4, 0, false); // tail
        this.addLoot(x - 8, z + 8, 3);
        this.addLoot(x + 8, z + 8, 2);
      }
      // fuel barrels (explosive)
      for (let i = 0; i < 4; i++) {
        const x = cx - 10 + i * 6;
        const z = cz + 45;
        this.explosiveBarrel(rust, x, y, z, 0.7, 1.6, 20);
      }
      for (let i = 0; i < 6; i++)
        this.addLoot(cx + (rng() - 0.5) * 240, cz + (rng() - 0.5) * 60, 2);
    }

    // ============ RADAR STATION ============
    {
      const cx = -400;
      const cz = -320;
      const y = 20;
      // Equipment hut, lattice mast, dish and roof railing.
      buildRadar(this, cx, y - 0.5, cz);
      this.box(armyGreen, cx - 14, y - 0.4, cz + 8, 8, 3, 6);
      antennaMast(this, cx + 5, y + 3.4, cz - 5, 7);
      this.addLoot(cx - 14, cz + 12, 3);
      this.addLoot(cx + 6, cz - 8, 2);
      this.addLoot(cx - 4, cz + 3, 2);
    }

    // ============ VERDANSK HEIGHTS ============
    {
      const cx = 300;
      const cz = -350;
      const y = gY(cx, cz);
      // comm tower (truss)
      const metal = metalDark;
      for (const [ox, oz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]] as const)
        this.box(metal, cx + ox * 0.8, y - 0.5, cz + oz * 0.8, 0.35, 34, 0.35);
      for (let i = 0; i < 6; i++)
        this.box(metal, cx, y + i * 5.5 + 2, cz, 3.4 - i * 0.35, 0.25, 3.4 - i * 0.35, 0, false);
      this.box(this.lampMat, cx, y + 33.6, cz, 0.5, 0.5, 0.5, 0, false);
      // small shack
      this.box(concreteDark, cx + 10, gY(cx + 10, cz + 6) - 0.3, cz + 6, 6, 3.4, 5);
      this.addLoot(cx + 10, cz + 11, 3);
      this.addLoot(cx - 8, cz + 4, 3);
      this.addLoot(cx + 4, cz - 10, 2);
      // sniper platform
      this.box(wood, cx - 14, gY(cx - 14, cz - 6) + 4, cz - 6, 4, 0.3, 4, 0, true);
      for (const [ox, oz] of [[-1.8, -1.8], [1.8, -1.8], [-1.8, 1.8], [1.8, 1.8]] as const)
        this.box(wood, cx - 14 + ox, gY(cx - 14, cz - 6), cz - 6 + oz, 0.3, 4.3, 0.3);
    }

    // ============ LIGHTHOUSE ============
    {
      const cx = -500;
      const cz = 60;
      const y = gY(cx, cz);
      // Lathed tapered tower with red bands, a gallery deck and a lantern room.
      buildLighthouse(this, cx, y - 0.4, cz);
      this.box(wood, cx + 8, y - 0.2, cz + 4, 5, 2.6, 4, 0.4);
      this.addLoot(cx + 8, cz + 8, 2);
      this.addLoot(cx - 6, cz - 6, 2);
    }

    // ============ PIER (south of residential) ============
    {
      const x = 10;
      const z = 420;
      this.box(wood, x, 1.2, z, 4, 0.4, 40, 0, true);
      this.addLoot(x, z - 18, 2, false, 1.6);
    }

    // scattered cover: rocks & wrecks across island
    for (let i = 0; i < 40; i++) {
      const a = rng() * Math.PI * 2;
      const r = 80 + rng() * 400;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const h = terrainHeight(x, z);
      if (h < 2.5) continue;
      const sc = 1 + rng() * 2.5;
      const rockG = new THREE.DodecahedronGeometry(sc, 0);
      rockG.rotateY(rng() * Math.PI);
      rockG.scale(1, 0.7, 1);
      rockG.translate(x, h + sc * 0.25, z);
      const rockM = this.mat(0x6f6e68, 1);
      let arr = this.bag.get(rockM);
      if (!arr) { arr = []; this.bag.set(rockM, arr); }
      arr.push(rockG);
      if (sc > 1.6)
        this.addCollider({
          min: new THREE.Vector3(x - sc * 0.7, h - 1, z - sc * 0.7),
          max: new THREE.Vector3(x + sc * 0.7, h + sc * 0.8, z + sc * 0.7),
        });
    }

    // vehicle spawns (5J: the humvee and the ATV join the truck and buggy)
    this.vehicleSpawns = [
      { x: -230, z: -120, rot: 0.4, kind: "truck" },
      { x: 250, z: -50, rot: 2.2, kind: "buggy" },
      { x: -260, z: 240, rot: 1.2, kind: "truck" },
      { x: 20, z: 290, rot: -0.6, kind: "buggy" },
      { x: 330, z: 270, rot: 3.0, kind: "truck" },
      { x: -390, z: -290, rot: 0.8, kind: "buggy" },
      { x: -460, z: 80, rot: 2.6, kind: "truck" },
      { x: 100, z: -300, rot: 1.9, kind: "buggy" },
      { x: 60, z: -160, rot: 0.9, kind: "humvee" },
      { x: -90, z: 200, rot: 2.1, kind: "atv" },
      { x: 150, z: 120, rot: 0.2, kind: "atv" },
      { x: 380, z: 60, rot: 2.8, kind: "humvee" },
    ];

    // ---- boat docks (5J) ----
    // Four hulls moored in water deep enough to float, each a short swim from a
    // beach: the patrol boat is the only way to cross the bay without drowning.
    this.boatSpawns = [
      { x: -520, z: 120, rot: 1.2 },
      { x: -120, z: 520, rot: 3.4 },
      { x: 100, z: -540, rot: 0.4 },
      { x: 540, z: -120, rot: 2.3 },
    ];

    // ---- the ten landmark silhouettes (task 5G) ----
    // Built *before* the flush so their static geometry rides the existing
    // per-material merge (0 extra draw calls) and only the animated parts —
    // dish, beacon, flag, cable car, beam, vents, lamps — become their own
    // meshes, which `landmarks.test.ts` counts against the draw budget.
    this.landmarks = new Landmarks(this, (x, z) => terrainHeight(x, z));

    // ---- doors, breakable windows, ladders and humming chests (task 5H) ----
    this.interiors = new InteriorSet(this, (x, z) => terrainHeight(x, z));
    this.group.add(this.interiors.group);

    this.flushBag(true);
  }

  bunkerLightPos = new THREE.Vector3(-306, 4.4, 250);

  // ---------- forest ----------
  private buildForest(quality: string) {
    const rng = mulberry32(777);
    const trees = quality === "low" ? 240 : quality === "medium" ? 420 : 560;
    const foliage = new FoliageSystem({ assets: this.assets, materials: this.materials });
    this.foliage = foliage;

    let placed = 0;
    let guard = 0;
    while (placed < trees && guard++ < trees * 12) {
      let x: number, z: number;
      if (rng() < 0.55) {
        // dense pine band across the north of the island
        x = (rng() - 0.5) * 560;
        z = -320 + (rng() - 0.5) * 260;
      } else {
        const a = rng() * Math.PI * 2;
        const r = 60 + rng() * 460;
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
      }
      const h = terrainHeight(x, z);
      if (h < 2.5) continue;
      let inDistrict = false;
      for (const f of FLATS) {
        if (Math.abs(x - f.cx) < f.hw + 8 && Math.abs(z - f.cz) < f.hd + 8) { inDistrict = true; break; }
      }
      if (inDistrict || distToRoad(x, z) < 7) continue;
      if (Math.hypot(x - 300, z + 350) < 30) continue; // comm-tower clearing
      const height = (5.5 + rng() * 6) * (quality === "low" ? 1.1 : 1);
      foliage.addPine(x, z, h - 0.1, height, placed * 7919 + 13);
      // Trunks are solid: shoulder-width colliders, tall enough to matter.
      this.addCollider({
        min: new THREE.Vector3(x - 0.42, h - 0.2, z - 0.42),
        max: new THREE.Vector3(x + 0.42, h + height * 0.35, z + 0.42),
      });
      placed++;
    }

    // Sculpted boulders: shoreline, heights and forest floor.
    for (let i = 0; i < 90; i++) {
      const a = rng() * Math.PI * 2;
      const r = 70 + rng() * 470;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const h = terrainHeight(x, z);
      if (h < 1.2) continue;
      const scale = 1.1 + rng() * 3.4;
      foliage.addRock(x, z, h + scale * 0.12, scale, i * 131 + 7);
      if (scale > 2) {
        this.addCollider({
          min: new THREE.Vector3(x - scale * 0.5, h - 0.6, z - scale * 0.5),
          max: new THREE.Vector3(x + scale * 0.5, h + scale * 0.62, z + scale * 0.5),
        });
      }
    }

    // Wind-swept grass tufts, concentrated where players actually walk.
    const tuftCount = quality === "low" ? 500 : quality === "medium" ? 900 : 1300;
    for (let i = 0; i < tuftCount; i++) {
      let x: number, z: number;
      if (rng() < 0.6) {
        const poi = POIS[Math.floor(rng() * POIS.length)];
        if (poi === undefined) continue;
        const a = rng() * Math.PI * 2;
        const r = 18 + rng() * 90;
        x = poi.x + Math.cos(a) * r;
        z = poi.z + Math.sin(a) * r;
      } else {
        const a = rng() * Math.PI * 2;
        const r = 60 + rng() * 430;
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
      }
      const h = terrainHeight(x, z);
      if (h < 2.6) continue;
      foliage.addGrass(x, z, h - 0.05, 0.5 + rng() * 0.85, i * 977 + 3);
    }

    foliage.build(this.group);
  }

  // ---------- tactical cover ----------
  /**
   * Micro-cover around every POI: the things a real firefight uses. Each prop
   * registers its own collider, so what you can hide behind is exactly what the
   * collision system thinks is solid.
   */
  private buildCoverProps() {
    const rng = mulberry32(424242);
    const tints = [0x3f6f9e, 0x9c4b3d, 0x4c7c56, 0xb08a3a, 0x6b6f75];
    const pickup = (): number => tints[Math.floor(rng() * tints.length)] ?? 0x3f6f9e;

    for (const poi of POIS) {
      // Barrier lines and sandbag nests.
      for (let i = 0; i < 6; i++) {
        const a = rng() * Math.PI * 2;
        const r = 22 + rng() * 95;
        const x = poi.x + Math.cos(a) * r;
        const z = poi.z + Math.sin(a) * r;
        const y = terrainHeight(x, z);
        if (y < 1.5) continue;
        jerseyBarrier(this, x, y - 0.05, z, rng() * Math.PI);
      }
      for (let i = 0; i < 4; i++) {
        const a = rng() * Math.PI * 2;
        const r = 30 + rng() * 90;
        const x = poi.x + Math.cos(a) * r;
        const z = poi.z + Math.sin(a) * r;
        const y = terrainHeight(x, z);
        if (y < 1.5) continue;
        sandbagWall(this, x, y - 0.05, z, rng() * Math.PI, 4 + rng() * 3, 2 + Math.floor(rng() * 2));
      }
      // Shipping containers as flanking cover.
      for (let i = 0; i < 3; i++) {
        const a = rng() * Math.PI * 2;
        const r = 45 + rng() * 80;
        const x = poi.x + Math.cos(a) * r;
        const z = poi.z + Math.sin(a) * r;
        const y = terrainHeight(x, z);
        if (y < 2) continue;
        container(this, x, y - 0.2, z, rng() < 0.5 ? 0 : Math.PI / 2, pickup(), 6.2);
      }
      // Fuel drums, crates and pallets.
      for (let i = 0; i < 5; i++) {
        const a = rng() * Math.PI * 2;
        const r = 18 + rng() * 85;
        const x = poi.x + Math.cos(a) * r;
        const z = poi.z + Math.sin(a) * r;
        const y = terrainHeight(x, z);
        if (y < 1.5) continue;
        drum(this, x, y - 0.02, z, pickup());
      }
      for (let i = 0; i < 5; i++) {
        const a = rng() * Math.PI * 2;
        const r = 14 + rng() * 80;
        const x = poi.x + Math.cos(a) * r;
        const z = poi.z + Math.sin(a) * r;
        const y = terrainHeight(x, z);
        if (y < 1.5) continue;
        if (rng() < 0.55) crate(this, x, y - 0.05, z, rng() * Math.PI, 1 + rng() * 0.5);
        else pallet(this, x, y, z, rng() * Math.PI);
      }
      // Street furniture along the approach.
      for (let i = 0; i < 2; i++) {
        const a = rng() * Math.PI * 2;
        const r = 40 + rng() * 70;
        const x = poi.x + Math.cos(a) * r;
        const z = poi.z + Math.sin(a) * r;
        const y = terrainHeight(x, z);
        if (y < 1.5) continue;
        streetLamp(this, x, y, z, rng() * Math.PI, 6 + rng() * 2);
      }
    }

    // Rooftop plant on the POI fringes where no tower builder ran.
    hvacUnit(this, 350 + 30, 5, 300 - 70, 0, 2);
  }

  // ---------- tactical map ----------
  private paintMapCanvas() {
    const res = 1024;
    this.mapCanvas.width = res;
    this.mapCanvas.height = res;
    const ctx = this.mapCanvas.getContext("2d")!;
    ctx.drawImage(this.terrainCache ?? this.renderTerrainTexture(res), 0, 0, res, res);
    // vignette grid
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for (let i = 1; i < 8; i++) {
      const p = (i / 8) * res;
      ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, res); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(res, p); ctx.stroke();
    }
  }
}
