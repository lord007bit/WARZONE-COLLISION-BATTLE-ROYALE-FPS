// ============================================================
// WORLD — Kestrel Island (1.4km x 1.4km), All 9 Regions,
// Enterable Multi-Story Architecture, 2 Underground Bunkers,
// Animated Props, Instanced Nature, Fast DDA Collision/Raycast
// ============================================================
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  AABB,
  RampCollider,
  SpatialHash,
  clamp,
  mulberry32,
  rampHeightAt,
  rayAABB,
} from "./math";
import {
  BUNKERS,
  BunkerCutout,
  FLAT_PADS,
  HALF_MAP,
  MapFootprint,
  WATER_Y,
  buildRoadMeshes,
  buildTerrainMesh,
  distToRoad,
  renderTacticalMap,
  terrainHeight,
} from "./terrain";
import {
  MaterialLibrary,
  MeshBatcher,
  createMaterialLibrary,
  makeTiledBox,
  normalizeForMerge,
} from "./textures";
import { ContractKind, QualitySetting } from "./types";

export interface LootSpawn {
  x: number;
  y: number;
  z: number;
  tier: 1 | 2 | 3;
}

export interface CrateSpawn {
  x: number;
  y: number;
  z: number;
  rot: number;
  tier: 1 | 2 | 3; // 3 = legendary/vault
}

export interface VehicleSpawn {
  x: number;
  z: number;
  rot: number;
  kind: "rover" | "truck" | "buggy";
}

export interface BuyStationSpawn {
  x: number;
  y: number;
  z: number;
  rot: number;
  name: string;
}

export interface ContractSpawn {
  x: number;
  y: number;
  z: number;
  kind: ContractKind;
}

export interface ExplosiveProp {
  aabb: AABB;
  hp: number;
  maxHp: number;
  pos: THREE.Vector3;
  radius: number;
  mesh: THREE.Object3D;
  dead: boolean;
}

export interface RayHit {
  t: number;
  surface: "terrain" | "concrete" | "metal" | "wood" | "glass" | "rock" | "fuel";
  normal: THREE.Vector3;
  aabb?: AABB;
}

interface BoxOpts {
  collide?: boolean;
  shadow?: boolean;
  tileU?: number;
  tileV?: number;
  surface?: AABB["surface"];
  noBullet?: boolean;
  noWalk?: boolean;
}

export class World {
  group = new THREE.Group();
  mats!: MaterialLibrary;
  colliders: AABB[] = [];
  ramps: RampCollider[] = [];
  private hash = new SpatialHash(32);
  private batch = new MeshBatcher();
  private footprints: MapFootprint[] = [];

  lootSpawns: LootSpawn[] = [];
  crateSpawns: CrateSpawn[] = [];
  vehicleSpawns: VehicleSpawn[] = [];
  buySpawns: BuyStationSpawn[] = [];
  contractSpawns: ContractSpawn[] = [];
  explosives: ExplosiveProp[] = [];
  mapCanvas!: HTMLCanvasElement;

  private spinners: { obj: THREE.Object3D; speed: number }[] = [];
  private boats: { obj: THREE.Object3D; baseY: number; phase: number }[] = [];
  private beacons: THREE.Mesh[] = [];
  private bunkerLights: THREE.PointLight[] = [];
  private tmpIdx: number[] = [];
  private tmpRayIdx: number[] = [];
  private rng = mulberry32(202607);

  build(quality: QualitySetting, maxAniso: number) {
    this.mats = createMaterialLibrary(maxAniso);
    const segs = quality === "low" ? 160 : quality === "medium" ? 200 : 230;
    this.group.add(buildTerrainMesh(this.mats, segs));
    this.group.add(buildRoadMeshes(this.mats));

    this.buildDowntown();
    this.buildIndustrial();
    this.buildMilitary();
    for (const b of BUNKERS) this.buildBunker(b);
    this.buildResidential();
    this.buildAirport();
    this.buildForestStructures();
    this.buildCoastal();
    this.buildHighGround();
    this.buildSpawnsAndContracts();

    this.batch.flush(this.group, quality !== "low");
    this.buildNature(quality);

    this.mapCanvas = renderTacticalMap(this.footprints, 768);
  }

  resetExplosives() {
    for (const e of this.explosives) {
      e.dead = false;
      e.hp = e.maxHp;
      e.aabb.disabled = false;
      e.mesh.visible = true;
    }
  }

  update(dt: number, time: number) {
    for (const s of this.spinners) s.obj.rotation.y += s.speed * dt;
    for (const b of this.boats) {
      b.obj.position.y = b.baseY + Math.sin(time * 1.4 + b.phase) * 0.14;
      b.obj.rotation.z = Math.sin(time * 1.1 + b.phase) * 0.04;
    }
    const blink = Math.sin(time * 3.2) > 0.2 ? 2.4 : 0.25;
    this.mats.emissiveRed.emissiveIntensity = blink;
  }

  // ---------------- Collision & Raycast ----------------
  addCollider(a: AABB): AABB {
    const idx = this.colliders.length;
    this.colliders.push(a);
    this.hash.insert(idx, a.minX, a.minZ, a.maxX, a.maxZ);
    return a;
  }

  queryNear(x: number, z: number, r: number, out = this.tmpIdx): number[] {
    return this.hash.queryBox(x - r, z - r, x + r, z + r, out);
  }

  groundHeight(x: number, z: number, footY: number, stepUp = 0.65): { y: number; surface: string } {
    let g = terrainHeight(x, z);
    let surf = "terrain";
    const idxs = this.hash.queryBox(x - 0.6, z - 0.6, x + 0.6, z + 0.6, this.tmpIdx);
    const pad = 0.26;
    for (let k = 0; k < idxs.length; k++) {
      const c = this.colliders[idxs[k]];
      if (c.disabled || c.noWalk) continue;
      if (
        x > c.minX - pad && x < c.maxX + pad &&
        z > c.minZ - pad && z < c.maxZ + pad &&
        c.maxY <= footY + stepUp &&
        c.maxY > g
      ) {
        g = c.maxY;
        surf = c.surface ?? "concrete";
      }
    }
    for (let i = 0; i < this.ramps.length; i++) {
      const r = this.ramps[i];
      if (x >= r.minX - 0.25 && x <= r.maxX + 0.25 && z >= r.minZ - 0.25 && z <= r.maxZ + 0.25) {
        const ry = rampHeightAt(r, x, z);
        if (ry <= footY + stepUp + 0.45 && ry > g) {
          g = ry;
          surf = r.surface ?? "concrete";
        }
      }
    }
    return { y: g, surface: surf };
  }

  /** Fast cylinder-vs-AABB horizontal slide resolution */
  resolveHorizontal(
    pos: THREE.Vector3,
    radius: number,
    height: number,
    stepUp = 0.62
  ): boolean {
    let hit = false;
    const idxs = this.hash.queryBox(pos.x - radius - 1, pos.z - radius - 1, pos.x + radius + 1, pos.z + radius + 1, this.tmpIdx);
    for (let k = 0; k < idxs.length; k++) {
      const c = this.colliders[idxs[k]];
      if (c.disabled) continue;
      if (c.maxY <= pos.y + stepUp || c.minY >= pos.y + height) continue;
      const cx = clamp(pos.x, c.minX, c.maxX);
      const cz = clamp(pos.z, c.minZ, c.maxZ);
      const dx = pos.x - cx;
      const dz = pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < radius * radius) {
        hit = true;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          const push = radius - d;
          pos.x += (dx / d) * push;
          pos.z += (dz / d) * push;
        } else {
          // Inside box: push out nearest face
          const pl = pos.x - c.minX;
          const pr = c.maxX - pos.x;
          const pf = pos.z - c.minZ;
          const pb = c.maxZ - pos.z;
          const m = Math.min(pl, pr, pf, pb);
          if (m === pl) pos.x = c.minX - radius;
          else if (m === pr) pos.x = c.maxX + radius;
          else if (m === pf) pos.z = c.minZ - radius;
          else pos.z = c.maxZ + radius;
        }
      }
    }
    pos.x = clamp(pos.x, -HALF_MAP + 20, HALF_MAP - 20);
    pos.z = clamp(pos.z, -HALF_MAP + 20, HALF_MAP - 20);
    return hit;
  }

  ceilingHeight(x: number, z: number, footY: number, height: number): number {
    let ceil = Infinity;
    const idxs = this.hash.queryBox(x - 0.35, z - 0.35, x + 0.35, z + 0.35, this.tmpIdx);
    for (let k = 0; k < idxs.length; k++) {
      const c = this.colliders[idxs[k]];
      if (c.disabled) continue;
      if (x > c.minX - 0.25 && x < c.maxX + 0.25 && z > c.minZ - 0.25 && z < c.maxZ + 0.25) {
        if (c.minY >= footY + height * 0.55 && c.minY < ceil) ceil = c.minY;
      }
    }
    return ceil;
  }

  raycast(ro: THREE.Vector3, rd: THREE.Vector3, maxT: number, out?: RayHit): RayHit | null {
    const eps = 1e-9;
    const invX = 1 / (Math.abs(rd.x) < eps ? (rd.x < 0 ? -eps : eps) : rd.x);
    const invY = 1 / (Math.abs(rd.y) < eps ? (rd.y < 0 ? -eps : eps) : rd.y);
    const invZ = 1 / (Math.abs(rd.z) < eps ? (rd.z < 0 ? -eps : eps) : rd.z);

    let bestT = maxT;
    let bestBox: AABB | undefined;
    let hitTerrain = false;

    const idxs = this.hash.queryRay(ro.x, ro.z, rd.x, rd.z, maxT, this.tmpRayIdx);
    for (let i = 0; i < idxs.length; i++) {
      const c = this.colliders[idxs[i]];
      if (c.disabled || c.noBullet) continue;
      const t = rayAABB(ro.x, ro.y, ro.z, invX, invY, invZ, c, bestT);
      if (t < bestT && t > 0.02) {
        bestT = t;
        bestBox = c;
      }
    }

    // Terrain ray march (skip when climbing above max peak ~58m)
    if (!(rd.y > 0.01 && ro.y > 58)) {
      const limit = Math.min(bestT, rd.y > 0.01 ? Math.max(0, (60 - ro.y) / rd.y) : bestT);
      const step = limit > 180 ? 3.5 : 2.2;
      for (let t = 0.8; t < limit; t += step) {
        const px = ro.x + rd.x * t;
        const py = ro.y + rd.y * t;
        const pz = ro.z + rd.z * t;
        if (py <= terrainHeight(px, pz)) {
          let lo = Math.max(0, t - step);
          let hi = t;
          for (let b = 0; b < 5; b++) {
            const m = (lo + hi) * 0.5;
            if (ro.y + rd.y * m <= terrainHeight(ro.x + rd.x * m, ro.z + rd.z * m)) hi = m;
            else lo = m;
          }
          if (hi < bestT) {
            bestT = hi;
            bestBox = undefined;
            hitTerrain = true;
          }
          break;
        }
      }
    }

    if (!bestBox && !hitTerrain) return null;
    const res: RayHit = out ?? { t: bestT, surface: "terrain", normal: new THREE.Vector3(0, 1, 0) };
    res.t = bestT;
    res.aabb = bestBox;
    const hx = ro.x + rd.x * bestT;
    const hy = ro.y + rd.y * bestT;
    const hz = ro.z + rd.z * bestT;
    if (bestBox) {
      res.surface = bestBox.surface ?? "concrete";
      const d1 = Math.abs(hx - bestBox.minX);
      const d2 = Math.abs(hx - bestBox.maxX);
      const d3 = Math.abs(hy - bestBox.minY);
      const d4 = Math.abs(hy - bestBox.maxY);
      const d5 = Math.abs(hz - bestBox.minZ);
      const d6 = Math.abs(hz - bestBox.maxZ);
      const m = Math.min(d1, d2, d3, d4, d5, d6);
      if (m === d1) res.normal.set(-1, 0, 0);
      else if (m === d2) res.normal.set(1, 0, 0);
      else if (m === d3) res.normal.set(0, -1, 0);
      else if (m === d4) res.normal.set(0, 1, 0);
      else if (m === d5) res.normal.set(0, 0, -1);
      else res.normal.set(0, 0, 1);
    } else {
      res.surface = "terrain";
      const e = 0.8;
      const nx = terrainHeight(hx - e, hz) - terrainHeight(hx + e, hz);
      const nz = terrainHeight(hx, hz - e) - terrainHeight(hx, hz + e);
      res.normal.set(nx, 2 * e, nz).normalize();
    }
    return res;
  }

  // ---------------- Geometry Helpers ----------------
  private box(
    mat: THREE.Material,
    cx: number,
    y: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    opts: BoxOpts = {}
  ) {
    const g = makeTiledBox(w, h, d, opts.tileU ?? 4, opts.tileV ?? 4);
    g.translate(cx, y + h * 0.5, cz);
    this.batch.add(mat, g, opts.shadow !== false);
    if (opts.collide !== false) {
      this.addCollider({
        minX: cx - w * 0.5,
        minY: y,
        minZ: cz - d * 0.5,
        maxX: cx + w * 0.5,
        maxY: y + h,
        maxZ: cz + d * 0.5,
        surface: opts.surface ?? "concrete",
        noBullet: opts.noBullet,
        noWalk: opts.noWalk,
      });
    }
  }

  private cyl(
    mat: THREE.Material,
    cx: number,
    y: number,
    cz: number,
    rTop: number,
    rBot: number,
    h: number,
    segs = 14,
    collide = true,
    surface: AABB["surface"] = "metal"
  ) {
    const g = new THREE.CylinderGeometry(rTop, rBot, h, segs);
    g.translate(cx, y + h * 0.5, cz);
    this.batch.add(mat, g, true);
    if (collide) {
      const r = Math.max(rTop, rBot) * 0.86;
      this.addCollider({
        minX: cx - r, minY: y, minZ: cz - r,
        maxX: cx + r, maxY: y + h, maxZ: cz + r,
        surface,
      });
    }
  }

  /** Walkable sloped ramp or staircase along X or Z */
  private ramp(
    mat: THREE.Material,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    axis: "x" | "z",
    yAtMin: number,
    yAtMax: number,
    opts?: { steps?: boolean; rails?: boolean; surface?: "concrete" | "metal" | "wood" }
  ) {
    const w = maxX - minX;
    const d = maxZ - minZ;
    const run = axis === "x" ? w : d;
    const rise = yAtMax - yAtMin;
    const len = Math.hypot(run, rise);
    const angle = Math.atan2(rise, run);
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const cy = (yAtMin + yAtMax) * 0.5;

    if (opts?.steps) {
      const count = Math.max(4, Math.round(Math.abs(rise) / 0.35));
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count;
        const sy = yAtMin + rise * t - 0.12;
        const sx = axis === "x" ? minX + w * t : cx;
        const sz = axis === "z" ? minZ + d * t : cz;
        const sw = axis === "x" ? w / count + 0.08 : w;
        const sd = axis === "z" ? d / count + 0.08 : d;
        const sg = makeTiledBox(sw, 0.24, sd, 2, 2);
        sg.translate(sx, sy, sz);
        this.batch.add(mat, sg, true);
      }
    } else {
      const g = axis === "x"
        ? makeTiledBox(len, 0.35, d, 4, 4)
        : makeTiledBox(w, 0.35, len, 4, 4);
      if (axis === "x") g.rotateZ(angle);
      else g.rotateX(-angle);
      g.translate(cx, cy - 0.16, cz);
      this.batch.add(mat, g, true);
    }

    if (opts?.rails) {
      const rm = this.mats.metalDark;
      for (const s of [-1, 1]) {
        const rg = axis === "x"
          ? makeTiledBox(len, 0.08, 0.08, 2, 2)
          : makeTiledBox(0.08, 0.08, len, 2, 2);
        if (axis === "x") {
          rg.rotateZ(angle);
          rg.translate(cx, cy + 0.92, cz + s * (d * 0.5 - 0.06));
        } else {
          rg.rotateX(-angle);
          rg.translate(cx + s * (w * 0.5 - 0.06), cy + 0.92, cz);
        }
        this.batch.add(rm, rg, false);
      }
    }

    this.ramps.push({
      minX, maxX, minZ, maxZ, axis, yAtMin, yAtMax,
      surface: opts?.surface ?? "concrete",
    });
  }

  /** Wall with centered doorway (true open gap, lintel properly ABOVE doorway!) */
  private wallWithDoor(
    mat: THREE.Material,
    cx: number, y: number, cz: number,
    len: number, h: number, thick: number,
    along: "x" | "z",
    doorW = 2.4, doorH = 2.55,
    tile = 4
  ) {
    const side = (len - doorW) * 0.5;
    if (side > 0.15) {
      const off = doorW * 0.5 + side * 0.5;
      if (along === "x") {
        this.box(mat, cx - off, y, cz, side, h, thick, { tileU: tile, tileV: tile });
        this.box(mat, cx + off, y, cz, side, h, thick, { tileU: tile, tileV: tile });
      } else {
        this.box(mat, cx, y, cz - off, thick, h, side, { tileU: tile, tileV: tile });
        this.box(mat, cx, y, cz + off, thick, h, side, { tileU: tile, tileV: tile });
      }
    }
    const lintelH = h - doorH;
    if (lintelH > 0.1) {
      if (along === "x") this.box(mat, cx, y + doorH, cz, doorW, lintelH, thick, { tileU: tile, tileV: tile });
      else this.box(mat, cx, y + doorH, cz, thick, lintelH, doorW, { tileU: tile, tileV: tile });
    }
  }

  /** Wall with shoot-through waist-high tactical window openings */
  private wallWithWindows(
    mat: THREE.Material,
    cx: number, y: number, cz: number,
    len: number, h: number, thick: number,
    along: "x" | "z",
    winCount = 2,
    tile = 4
  ) {
    const sillH = 1.05;
    const winH = Math.min(1.45, h - sillH - 0.55);
    const headH = h - (sillH + winH);
    if (along === "x") {
      this.box(mat, cx, y, cz, len, sillH, thick, { tileU: tile, tileV: tile });
      this.box(mat, cx, y + sillH + winH, cz, len, headH, thick, { tileU: tile, tileV: tile });
    } else {
      this.box(mat, cx, y, cz, thick, sillH, len, { tileU: tile, tileV: tile });
      this.box(mat, cx, y + sillH + winH, cz, thick, headH, len, { tileU: tile, tileV: tile });
    }
    const piers = winCount + 1;
    const winW = Math.min(2.6, (len * 0.48) / winCount);
    const pierW = (len - winW * winCount) / piers;
    for (let i = 0; i < piers; i++) {
      const p = -len * 0.5 + pierW * 0.5 + i * (pierW + winW);
      if (along === "x") this.box(mat, cx + p, y + sillH, cz, pierW, winH, thick, { tileU: tile, tileV: tile });
      else this.box(mat, cx, y + sillH, cz + p, thick, winH, pierW, { tileU: tile, tileV: tile });
    }
  }

  /** Enterable 1- or 2-story tactical building with optional exterior roof staircase */
  private enterableBuilding(
    cx: number, y: number, cz: number,
    w: number, d: number,
    floors: 1 | 2,
    wallMat: THREE.Material,
    tier: 1 | 2 | 3,
    opts?: { roofStairs?: "east" | "west" | "none"; pitched?: boolean; roofMat?: THREE.Material; fpColor?: string }
  ) {
    const M = this.mats;
    const fh = 3.8;
    const t = 0.42;
    this.footprints.push({ x: cx, z: cz, w, d, color: opts?.fpColor ?? "#9ca3af" });

    // Foundation / ground floor
    this.box(M.concreteFloor, cx, y - 0.35, cz, w + 0.4, 0.45, d + 0.4, { tileU: 4, tileV: 4 });
    const fy = y + 0.1;

    // Ground floor walls (doors N & S, windows E & W)
    this.wallWithDoor(wallMat, cx, fy, cz + d / 2 - t / 2, w, fh, t, "x", 2.6, 2.6, 4);
    this.wallWithDoor(wallMat, cx, fy, cz - d / 2 + t / 2, w, fh, t, "x", 2.4, 2.6, 4);
    this.wallWithWindows(wallMat, cx - w / 2 + t / 2, fy, cz, d - t * 2, fh, t, "z", d > 12 ? 3 : 2, 4);
    this.wallWithWindows(wallMat, cx + w / 2 - t / 2, fy, cz, d - t * 2, fh, t, "z", d > 12 ? 3 : 2, 4);

    // Interior cover (table/crate) & loot
    this.box(M.woodDark, cx - w * 0.2, fy, cz, 2.2, 0.95, 1.1, { surface: "wood" });
    this.addCrate(cx + w * 0.26, fy, cz - d * 0.22, 0.4, tier);
    this.addLoot(cx - w * 0.24, fy, cz + d * 0.2, tier);
    this.addLoot(cx + w * 0.15, fy, cz + d * 0.2, Math.max(1, tier - 1) as 1 | 2 | 3);

    if (floors === 2) {
      const f2y = fy + fh;
      // Leave stairwell gap on west side if interior, or use crisp exterior metal staircase
      this.box(M.concreteFloor, cx, f2y - 0.25, cz, w, 0.3, d, { tileU: 4, tileV: 4 });
      this.wallWithWindows(wallMat, cx, f2y, cz + d / 2 - t / 2, w, fh, t, "x", w > 12 ? 3 : 2, 4);
      this.wallWithWindows(wallMat, cx, f2y, cz - d / 2 + t / 2, w, fh, t, "x", w > 12 ? 3 : 2, 4);
      this.wallWithDoor(wallMat, cx + w / 2 - t / 2, f2y, cz, d - t * 2, fh, t, "z", 2.2, 2.5, 4);
      this.wallWithWindows(wallMat, cx - w / 2 + t / 2, f2y, cz, d - t * 2, fh, t, "z", 2, 4);
      // Exterior landing + stairs to 2nd floor on east wall
      const lx = cx + w / 2 + 1.3;
      this.box(M.diamondPlate, lx, f2y - 0.2, cz, 2.4, 0.25, 3.0, { surface: "metal" });
      this.ramp(M.metalDark, lx - 1.1, lx + 1.1, cz + 1.5, cz + 1.5 + 6.2, "z", f2y, fy, {
        steps: true, rails: true, surface: "metal",
      });
      this.addCrate(cx - w * 0.25, f2y + 0.05, cz, 1.2, tier);
      this.addLoot(cx + w * 0.18, f2y + 0.05, cz - d * 0.2, tier);

      // Roof + parapet + stairs from 2nd floor landing to roof
      const ry = f2y + fh;
      this.box(M.roofTar, cx, ry - 0.25, cz, w + 0.5, 0.35, d + 0.5, { tileU: 5, tileV: 5 });
      this.addParapet(cx, ry + 0.1, cz, w, d, 0.95);
      if (opts?.roofStairs !== "none") {
        this.ramp(M.metalDark, lx - 1.1, lx + 1.1, cz - 1.5 - 6.2, cz - 1.5, "z", ry + 0.1, f2y, {
          steps: true, rails: true, surface: "metal",
        });
        this.addLoot(cx, ry + 0.1, cz, Math.min(3, tier + 1) as 1 | 2 | 3);
      }
      // Rooftop AC unit
      this.box(M.metalLight, cx - w * 0.25, ry + 0.1, cz - d * 0.2, 2.0, 1.1, 1.6, { surface: "metal" });
    } else {
      const ry = fy + fh;
      if (opts?.pitched) {
        const rm = opts.roofMat ?? M.shingle;
        const slopeH = 2.4;
        const halfD = d * 0.5 + 0.7;
        const slopeLen = Math.hypot(halfD, slopeH);
        const ang = Math.atan2(slopeH, halfD);
        // Flat ceiling
        this.box(M.interiorWall, cx, ry - 0.15, cz, w, 0.2, d, { shadow: false });
        // Two properly positioned pitched roof planes
        const r1 = makeTiledBox(w + 1.2, 0.22, slopeLen, 3, 3);
        r1.rotateX(ang);
        r1.translate(cx, ry + slopeH * 0.5, cz + halfD * 0.5);
        this.batch.add(rm, r1, true);
        const r2 = makeTiledBox(w + 1.2, 0.22, slopeLen, 3, 3);
        r2.rotateX(-ang);
        r2.translate(cx, ry + slopeH * 0.5, cz - halfD * 0.5);
        this.batch.add(rm, r2, true);
        // Gable triangle walls (east & west)
        const shape = new THREE.Shape();
        shape.moveTo(-d * 0.5, 0);
        shape.lineTo(d * 0.5, 0);
        shape.lineTo(0, slopeH);
        shape.closePath();
        for (const sx of [-1, 1]) {
          const eg = new THREE.ExtrudeGeometry(shape, { depth: 0.35, bevelEnabled: false });
          eg.rotateY(Math.PI / 2);
          eg.translate(cx + sx * (w * 0.5 - 0.2) - 0.17, ry, cz);
          this.batch.add(wallMat, eg, true);
        }
        // Chimney
        this.box(M.brickWall, cx + w * 0.28, ry + 0.4, cz - d * 0.18, 0.9, 2.7, 0.9, { collide: false, tileU: 1.5, tileV: 1.5 });
      } else {
        this.box(M.roofTar, cx, ry - 0.2, cz, w + 0.5, 0.32, d + 0.5, { tileU: 5, tileV: 5 });
        this.addParapet(cx, ry + 0.12, cz, w, d, 0.85);
        if (opts?.roofStairs === "east") {
          const lx = cx + w / 2 + 1.2;
          this.ramp(M.metalDark, lx - 1.0, lx + 1.0, cz - 3.2, cz + 3.2, "z", ry + 0.12, fy, {
            steps: true, rails: true, surface: "metal",
          });
          this.addLoot(cx, ry + 0.12, cz, tier);
        }
      }
    }
  }

  private addParapet(cx: number, y: number, cz: number, w: number, d: number, h: number) {
    const M = this.mats.concreteDark;
    const t = 0.32;
    this.box(M, cx, y, cz - d / 2 + t / 2, w, h, t);
    this.box(M, cx, y, cz + d / 2 - t / 2, w, h, t);
    this.box(M, cx - w / 2 + t / 2, y, cz, t, h, d - t * 2);
    // Leave small gap on east for roof stairs
    this.box(M, cx + w / 2 - t / 2, y, cz + d * 0.22, t, h, d * 0.46);
  }

  private addHelipad(cx: number, y: number, cz: number, size = 18) {
    const g = new THREE.PlaneGeometry(size, size);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, this.mats.helipad);
    m.position.set(cx, y + 0.08, cz);
    m.receiveShadow = true;
    this.group.add(m);
  }

  private addStreetlight(x: number, y: number, z: number, armDirX = 1) {
    const M = this.mats;
    this.box(M.metalDark, x, y, z, 0.22, 6.8, 0.22, { collide: false });
    this.box(M.metalDark, x + armDirX * 0.9, y + 6.65, z, 1.9, 0.16, 0.16, { collide: false, shadow: false });
    this.box(M.emissiveWarm, x + armDirX * 1.65, y + 6.52, z, 0.55, 0.12, 0.28, { collide: false, shadow: false });
  }

  private addParkedCar(x: number, y: number, z: number, alongZ: boolean, colorMat: THREE.Material) {
    const M = this.mats;
    const w = alongZ ? 1.95 : 4.3;
    const d = alongZ ? 4.3 : 1.95;
    this.box(colorMat, x, y + 0.35, z, w, 0.72, d, { surface: "metal", tileU: 4, tileV: 4 });
    this.box(M.glassTowerDark, x, y + 1.05, z, alongZ ? 1.7 : 2.1, 0.56, alongZ ? 2.1 : 1.7, {
      collide: false, tileU: 8, tileV: 8,
    });
    const wx = alongZ ? 0.92 : 1.35;
    const wz = alongZ ? 1.35 : 0.92;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.box(M.metalDark, x + sx * wx, y, z + sz * wz, 0.45, 0.62, 0.45, { collide: false, shadow: false });
      }
    }
  }

  private addExplosive(x: number, y: number, z: number, r: number, h: number, hp: number, blastR: number) {
    const grp = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r, h, 14),
      this.mats.redPaint
    );
    body.position.y = h * 0.5;
    body.castShadow = true;
    grp.add(body);
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 1.02, r * 1.02, h * 0.2, 14),
      this.mats.hazard
    );
    band.position.y = h * 0.55;
    grp.add(band);
    grp.position.set(x, y, z);
    this.group.add(grp);
    const aabb = this.addCollider({
      minX: x - r, minY: y, minZ: z - r,
      maxX: x + r, maxY: y + h, maxZ: z + r,
      surface: "fuel",
    });
    this.explosives.push({
      aabb, hp, maxHp: hp, pos: new THREE.Vector3(x, y + h * 0.5, z),
      radius: blastR, mesh: grp, dead: false,
    });
  }

  private addWatchtower(cx: number, y: number, cz: number, h = 8.2, withStairs = true, wood = false) {
    const M = this.mats;
    const legM = wood ? M.woodDark : M.metalDark;
    const deckM = wood ? M.woodPlank : M.diamondPlate;
    for (const sx of [-1.9, 1.9]) {
      for (const sz of [-1.9, 1.9]) {
        this.box(legM, cx + sx, y - 0.3, cz + sz, 0.38, h + 0.3, 0.38, { surface: wood ? "wood" : "metal" });
      }
    }
    this.box(legM, cx, y + h * 0.45, cz - 1.9, 3.8, 0.22, 0.22, { collide: false });
    this.box(legM, cx, y + h * 0.45, cz + 1.9, 3.8, 0.22, 0.22, { collide: false });
    this.box(deckM, cx, y + h, cz, 5.2, 0.32, 5.2, { surface: wood ? "wood" : "metal" });
    // Waist-high cover on 3 sides
    const wallM = wood ? M.woodPlank : M.armyWall;
    this.box(wallM, cx, y + h + 0.32, cz - 2.4, 5.2, 1.05, 0.26);
    this.box(wallM, cx - 2.4, y + h + 0.32, cz, 0.26, 1.05, 4.8);
    this.box(wallM, cx + 2.4, y + h + 0.32, cz, 0.26, 1.05, 4.8);
    // Roof canopy
    for (const sx of [-2.3, 2.3]) {
      for (const sz of [-2.3, 2.3]) {
        this.box(legM, cx + sx, y + h + 0.32, cz + sz, 0.2, 2.8, 0.2, { collide: false });
      }
    }
    this.box(M.roofTar, cx, y + h + 3.05, cz, 6.0, 0.3, 6.0, { collide: false });
    if (withStairs) {
      this.ramp(legM, cx - 1.0, cx + 1.0, cz + 2.5, cz + 2.5 + h * 1.45, "z", y + h + 0.32, y, {
        steps: true, rails: true, surface: wood ? "wood" : "metal",
      });
    }
    this.addLoot(cx, y + h + 0.35, cz - 0.8, 3);
  }

  private addLoot(x: number, y: number, z: number, tier: 1 | 2 | 3) {
    this.lootSpawns.push({ x, y: y + 0.05, z, tier });
  }

  private addCrate(x: number, y: number, z: number, rot: number, tier: 1 | 2 | 3) {
    this.crateSpawns.push({ x, y, z, rot, tier });
  }

  private addBeacon(x: number, y: number, z: number) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), this.mats.emissiveRed);
    m.position.set(x, y, z);
    this.group.add(m);
    this.beacons.push(m);
  }

  // ============================================================
  // 1. APEX DOWNTOWN (Urban Skyscrapers + Enterable Blocks + Plaza)
  // ============================================================
  private buildDowntown() {
    const M = this.mats;
    const cx = -165, cz = -85, y = 6.5;

    // Asphalt city base slab
    this.box(M.asphalt, cx, y - 0.35, cz, 212, 0.42, 196, { tileU: 10, tileV: 10, shadow: false });
    const gy = y + 0.07;

    // Sidewalk blocks (3x3 grid with wide 16m avenues between them; center = plaza)
    const bxOff = [-66, 0, 66];
    const bzOff = [-62, 0, 62];
    for (const ox of bxOff) {
      for (const oz of bzOff) {
        this.box(M.sidewalk, cx + ox, gy, cz + oz, 50, 0.18, 46, { tileU: 4, tileV: 4, shadow: false });
      }
    }
    const sy = gy + 0.18;

    // Iconic stepped skyscrapers (textured reflective glass & concrete, rooftop details)
    const towers: { ox: number; oz: number; w: number; d: number; h: number; mat: THREE.Material; heli?: boolean }[] = [
      { ox: -74, oz: -68, w: 26, d: 24, h: 74, mat: M.glassTowerBlue, heli: true },
      { ox: -54, oz: -52, w: 18, d: 18, h: 42, mat: M.officeConcrete },
      { ox: 68, oz: -66, w: 26, d: 24, h: 64, mat: M.glassTowerDark },
      { ox: -70, oz: 66, w: 24, d: 24, h: 56, mat: M.glassTowerTeal },
      { ox: 72, oz: 66, w: 24, d: 22, h: 48, mat: M.officeTan },
      { ox: 0, oz: -68, w: 30, d: 22, h: 68, mat: M.glassTowerBlue },
      { ox: -74, oz: -2, w: 22, d: 28, h: 50, mat: M.glassTowerDark },
      { ox: 74, oz: 2, w: 22, d: 26, h: 44, mat: M.brickFacade },
    ];
    for (const t of towers) {
      const tx = cx + t.ox, tz = cz + t.oz;
      this.footprints.push({ x: tx, z: tz, w: t.w, d: t.d, color: "#cbd5e1" });
      // Podium base
      this.box(M.concreteDark, tx, sy - 0.2, tz, t.w + 1.4, 5.2, t.d + 1.4, { tileU: 6, tileV: 6 });
      // Main shaft
      this.box(t.mat, tx, sy + 5, tz, t.w, t.h - 5, t.d, { tileU: 14, tileV: 14, surface: "glass" });
      // Stepped crown on tall towers
      if (t.h >= 55) {
        this.box(t.mat, tx, sy + t.h, tz, t.w * 0.72, 9, t.d * 0.72, { tileU: 14, tileV: 14 });
        this.box(M.roofTar, tx, sy + t.h + 9, tz, t.w * 0.74, 0.8, t.d * 0.74);
        if (t.heli) {
          this.addHelipad(tx, sy + t.h + 9.8, tz, 14);
          this.addCrate(tx - 5, sy + t.h + 9.85, tz, 0, 3);
        } else {
          this.cyl(M.metalLight, tx, sy + t.h + 9.8, tz, 0.15, 0.45, 11, 8, false);
          this.addBeacon(tx, sy + t.h + 21, tz);
        }
      } else {
        this.box(M.roofTar, tx, sy + t.h, tz, t.w + 0.6, 0.9, t.d + 0.6);
        this.box(M.metalLight, tx - 3, sy + t.h + 0.9, tz + 2, 4.5, 2.2, 3.5, { collide: false });
      }
      // Corner ground loot
      this.addLoot(tx + t.w * 0.5 + 2.6, sy, tz, 2);
      this.addLoot(tx - t.w * 0.5 - 2.6, sy, tz + 3, 2);
    }

    // Elevated Skybridge connecting two north towers!
    this.box(M.metalDark, cx - 36, sy + 28, cz - 68, 46, 0.6, 4.6, { collide: false });
    this.box(M.glassTowerBlue, cx - 36, sy + 28.6, cz - 68, 46, 3.6, 4.2, { collide: false, tileU: 8, tileV: 4 });
    this.box(M.metalDark, cx - 36, sy + 32.2, cz - 68, 46, 0.5, 4.6, { collide: false });

    // Enterable 2-story urban buildings (with stairs to 2nd floor & roof!)
    this.enterableBuilding(cx - 50, sy, cz + 56, 15, 13, 2, M.brickWall, 2, { fpColor: "#b47b69" });
    this.enterableBuilding(cx + 50, sy, cz - 52, 15, 13, 2, M.concrete, 3, { fpColor: "#cbd5e1" });
    this.enterableBuilding(cx - 4, sy, cz + 62, 20, 14, 2, M.officeTan, 2, { fpColor: "#d6c7ae" });
    this.enterableBuilding(cx + 50, sy, cz + 54, 14, 12, 1, M.brickWall, 2, { roofStairs: "east" });
    this.enterableBuilding(cx - 48, sy, cz + 6, 14, 14, 2, M.concrete, 3);
    this.enterableBuilding(cx + 48, sy, cz - 4, 14, 14, 2, M.brickWall, 2);

    // Central Monument Plaza
    this.cyl(M.concrete, cx, sy, cz, 9.5, 10, 0.7, 20, true);
    this.cyl(M.emissiveCyan, cx, sy + 0.55, cz, 7.6, 7.6, 0.12, 20, false);
    this.box(M.concreteDark, cx, sy + 0.7, cz, 3.2, 12, 3.2, { tileU: 3, tileV: 3 });
    this.box(M.craneYellow, cx, sy + 12.7, cz, 1.8, 1.8, 1.8, { collide: false });
    this.addCrate(cx + 12, sy, cz - 8, 0.2, 3);
    this.addCrate(cx - 12, sy, cz + 10, 1.1, 2);
    this.addLoot(cx + 10, sy, cz + 9, 2);
    this.addLoot(cx - 11, sy, cz - 9, 2);
    // Plaza planters & benches
    for (const sx of [-16, 16]) {
      for (const sz of [-15, 15]) {
        this.box(M.concrete, cx + sx, sy, cz + sz, 4.2, 0.85, 2.2);
      }
    }

    // Crosswalks, streetlights, jersey barriers & parked cars along avenues
    for (const a of [-33, 33]) {
      for (let i = -3; i <= 3; i++) {
        this.addStreetlight(cx + a - 7.5, gy, cz + i * 26, 1);
        this.addStreetlight(cx + a + 7.5, gy, cz + i * 26, -1);
      }
      // Crosswalk stripes
      for (let s = -2; s <= 2; s++) {
        this.box(M.whitePaint, cx + a + s * 2.2, gy, cz - 26, 0.9, 0.05, 3.6, { collide: false, shadow: false });
        this.box(M.whitePaint, cx + a + s * 2.2, gy, cz + 26, 0.9, 0.05, 3.6, { collide: false, shadow: false });
      }
    }
    const carMats = [M.redPaint, M.whitePaint, M.sidingSlate, M.craneYellow, M.metalDark];
    const cars: [number, number, boolean][] = [
      [-36, -42, true], [-30, 14, true], [30, -35, true], [36, 40, true],
      [-12, -34, false], [18, 30, false], [-55, -30, false], [58, 34, false],
    ];
    cars.forEach(([ox, oz, az], i) => this.addParkedCar(cx + ox, gy, cz + oz, az, carMats[i % carMats.length]));
    // Tactical jersey barriers
    for (const [ox, oz, w, d] of [[-28, -8, 1.0, 4.2], [28, 12, 1.0, 4.2], [0, -29, 4.5, 1.0], [8, 29, 4.5, 1.0]] as const) {
      this.box(M.concrete, cx + ox, gy, cz + oz, w, 1.1, d);
    }

    this.buySpawns.push({ x: cx + 18, y: sy, z: cz, rot: -Math.PI / 2, name: "DOWNTOWN PLAZA" });
  }

  // ============================================================
  // 2. IRONWORKS PORT (Warehouses, Cranes, Silos, Containers, Dock)
  // ============================================================
  private buildIndustrial() {
    const M = this.mats;
    const cx = 245, cz = -55, y = 4.2;
    this.box(M.concreteFloor, cx, y - 0.35, cz, 220, 0.42, 172, { tileU: 8, tileV: 8, shadow: false });
    const gy = y + 0.07;

    // 3 large enterable corrugated warehouses with interior crates & catwalk
    for (let i = 0; i < 3; i++) {
      const wx = cx - 64 + i * 54;
      const wz = cz - 46;
      const w = 36, d = 20, h = 9.2;
      const wm = i === 1 ? M.rustMetal : M.hangarMetal;
      this.footprints.push({ x: wx, z: wz, w, d, color: "#78828c" });
      this.wallWithDoor(wm, wx, gy, wz - d / 2 + 0.3, w, h, 0.55, "x", 6.5, 5.2, 5);
      this.wallWithDoor(wm, wx, gy, wz + d / 2 - 0.3, w, h, 0.55, "x", 6.5, 5.2, 5);
      this.wallWithDoor(wm, wx - w / 2 + 0.3, gy, wz, d - 1, h, 0.55, "z", 5.5, 4.8, 5);
      this.wallWithDoor(wm, wx + w / 2 - 0.3, gy, wz, d - 1, h, 0.55, "z", 5.5, 4.8, 5);
      this.box(M.roofTar, wx, gy + h, wz, w + 1.2, 0.5, d + 1.2, { tileU: 6, tileV: 6 });
      // Interior catwalk + stairs
      this.box(M.diamondPlate, wx, gy + 4.2, wz - d * 0.32, w - 4, 0.28, 3.2, { surface: "metal" });
      this.ramp(M.metalDark, wx - 14, wx - 8, wz - d * 0.32 + 1.6, wz - d * 0.32 + 3.4, "x", gy, gy + 4.48, {
        steps: true, rails: true, surface: "metal",
      });
      // Interior crates & loot
      this.box(M.woodPlank, wx - 6, gy, wz + 2, 2.4, 1.8, 2.4, { surface: "wood" });
      this.box(M.woodPlank, wx + 8, gy, wz - 1, 3.0, 1.5, 2.0, { surface: "wood" });
      this.addCrate(wx + 2, gy, wz + 3, 0, 2);
      this.addCrate(wx + 10, gy + 4.5, wz - d * 0.32, 0, 3);
      this.addLoot(wx - 10, gy, wz + 4, 2);
      this.addLoot(wx + 12, gy, wz + 4, 1);
    }

    // Shipping container yard (neat tactical CQB grid, single & double-stacked)
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 5; col++) {
        if ((row === 1 && col === 2) || (row === 2 && col === 0)) continue;
        const x = cx - 72 + col * 24 + (row % 2) * 3;
        const z = cz + 14 + row * 15;
        const cm = M.containers[(row * 5 + col) % M.containers.length];
        const rot90 = (row + col) % 4 === 0;
        const cw = rot90 ? 3.0 : 10.5;
        const cd = rot90 ? 10.5 : 3.0;
        this.box(cm, x, gy, z, cw, 3.0, cd, { tileU: 3, tileV: 3, surface: "metal" });
        this.footprints.push({ x, z, w: cw, d: cd, color: "#6b7280" });
        if ((row + col) % 2 === 0) {
          const cm2 = M.containers[(row * 3 + col + 2) % M.containers.length];
          this.box(cm2, x, gy + 3.0, z, cw, 3.0, cd, { tileU: 3, tileV: 3, surface: "metal" });
        }
        if (col % 2 === 0 && row % 2 === 1) this.addLoot(x + 2, gy, z + 5.5, 2);
      }
    }
    this.addCrate(cx - 24, gy, cz + 30, 0.5, 2);
    this.addCrate(cx + 22, gy, cz + 42, 1.5, 2);

    // 2 towering hazard-yellow Gantry Cranes
    for (const [ox, oz] of [[-12, 68], [68, 38]] as const) {
      const gx = cx + ox, gz = cz + oz;
      for (const sx of [-6, 6]) {
        for (const sz of [-4, 4]) {
          this.box(M.craneYellow, gx + sx, gy, gz + sz, 1.3, 28, 1.3, { surface: "metal" });
        }
      }
      this.box(M.craneYellow, gx, gy + 14, gz - 4, 13.5, 1.1, 1.1, { collide: false });
      this.box(M.craneYellow, gx, gy + 14, gz + 4, 13.5, 1.1, 1.1, { collide: false });
      this.box(M.craneYellow, gx + 10, gy + 28, gz, 46, 1.8, 9.2, { collide: false });
      this.box(M.whitePaint, gx + 4, gy + 25.2, gz, 3.6, 2.8, 3.2, { collide: false });
      // Suspended container
      this.box(M.metalDark, gx + 18, gy + 16, gz, 0.15, 12, 0.15, { collide: false, shadow: false });
      this.box(M.containers[0], gx + 18, gy + 13, gz, 8.5, 2.8, 2.8, { collide: false, tileU: 3, tileV: 3 });
      this.addBeacon(gx + 32, gy + 30.5, gz);
    }

    // Refinery Silos & Twin Smokestacks
    for (let i = 0; i < 4; i++) {
      const sx = cx + 78 + (i % 2) * 16;
      const sz = cz - 58 + Math.floor(i / 2) * 16;
      this.cyl(M.metalLight, sx, gy, sz, 5.6, 5.6, 13, 18, true, "metal");
      this.cyl(M.metalDark, sx, gy + 13, sz, 2.2, 5.6, 2.2, 18, false);
      this.footprints.push({ x: sx, z: sz, w: 11, d: 11, color: "#d1d5db" });
    }
    // Connecting overhead pipe
    this.box(M.metalLight, cx + 86, gy + 8, cz - 50, 18, 0.9, 0.9, { collide: false });
    for (const sz of [-66, -34]) {
      this.cyl(M.concrete, cx + 100, gy, cz + sz, 1.8, 3.1, 40, 14, true);
      this.cyl(M.redPaint, cx + 100, gy + 32, cz + sz, 2.0, 2.15, 3.5, 14, false);
      this.addBeacon(cx + 100, gy + 40.8, cz + sz);
    }

    // Explosive fuel tanks & barrels
    this.addExplosive(cx + 62, gy, cz - 14, 2.4, 5.2, 45, 13);
    this.addExplosive(cx + 70, gy, cz - 14, 2.4, 5.2, 45, 13);
    this.addExplosive(cx - 12, gy, cz - 18, 0.65, 1.5, 20, 8.5);
    this.addExplosive(cx + 14, gy, cz + 6, 0.65, 1.5, 20, 8.5);

    // East Harbor Cargo Pier extending toward ocean bay
    this.box(M.concreteDark, cx + 150, 0.5, cz - 10, 90, 2.6, 16, { tileU: 6, tileV: 6 });
    this.box(M.containers[1], cx + 168, 3.1, cz - 12, 10, 3, 3, { tileU: 3, tileV: 3 });
    this.addCrate(cx + 185, 3.1, cz - 10, 0, 3);
    this.addBoat(cx + 175, cz + 8, 0.1, 1.6);

    this.buySpawns.push({ x: cx - 10, y: gy, z: cz - 12, rot: 0, name: "IRONWORKS PORT" });
  }

  // ============================================================
  // 3. FORT VANGUARD (Military Base)
  // ============================================================
  private buildMilitary() {
    const M = this.mats;
    const cx = -245, cz = 235, y = 7.5;
    const hw = 100, hd = 82;
    this.box(M.asphalt, cx, y - 0.35, cz, hw * 2, 0.42, hd * 2, { tileU: 10, tileV: 10, shadow: false });
    const gy = y + 0.07;

    // Perimeter reinforced walls with wide gates (N, E, W)
    const wh = 3.8;
    this.wallWithDoor(M.concreteDark, cx, gy, cz - hd, hw * 2, wh, 1.1, "x", 22, wh, 5);
    this.box(M.concreteDark, cx, gy, cz + hd, hw * 2, wh, 1.1, { tileU: 5, tileV: 5 });
    this.wallWithDoor(M.concreteDark, cx + hw, gy, cz, hd * 2, wh, 1.1, "z", 22, wh, 5);
    this.wallWithDoor(M.concreteDark, cx - hw, gy, cz, hd * 2, wh, 1.1, "z", 18, wh, 5);

    // Gate checkpoint booths & sandbags
    this.box(M.armyWall, cx + 14, gy, cz - hd + 4, 3.4, 2.8, 3.4);
    this.box(M.hazard, cx - 12, gy, cz - hd + 2, 3.2, 1.0, 0.9);
    this.box(M.sandbag, cx + hw - 5, gy, cz - 14, 1.4, 1.25, 5.5, { tileU: 2, tileV: 1 });
    this.box(M.sandbag, cx + hw - 5, gy, cz + 14, 1.4, 1.25, 5.5, { tileU: 2, tileV: 1 });

    // 4 Corner Watchtowers (walkable stairs!)
    this.addWatchtower(cx - hw + 8, gy, cz - hd + 8, 8.2, true);
    this.addWatchtower(cx + hw - 8, gy, cz - hd + 8, 8.2, true);
    this.addWatchtower(cx - hw + 8, gy, cz + hd - 16, 8.2, false);
    this.addWatchtower(cx + hw - 8, gy, cz + hd - 16, 8.2, false);

    // 2-story Command HQ + 3 enterable barracks
    this.enterableBuilding(cx - 48, gy, cz - 36, 22, 14, 2, M.armyWall, 3, { fpColor: "#657058" });
    this.enterableBuilding(cx - 56, gy, cz + 12, 20, 10, 1, M.armyWall, 2, { roofStairs: "east", fpColor: "#657058" });
    this.enterableBuilding(cx - 56, gy, cz + 38, 20, 10, 1, M.armyWall, 2, { fpColor: "#657058" });
    this.enterableBuilding(cx + 8, gy, cz - 44, 18, 11, 1, M.concreteDark, 3, { roofStairs: "east", fpColor: "#657058" });

    // Camo field tents (open-ended)
    for (let i = 0; i < 3; i++) {
      const tx = cx + 46 + i * 16;
      const tz = cz - 44;
      this.box(M.camoTent, tx - 4, gy, tz, 0.25, 2.8, 11, { tileU: 4, tileV: 4 });
      this.box(M.camoTent, tx + 4, gy, tz, 0.25, 2.8, 11, { tileU: 4, tileV: 4 });
      this.box(M.camoTent, tx, gy + 2.8, tz, 8.6, 0.4, 11.4, { tileU: 4, tileV: 4 });
      this.addLoot(tx, gy, tz, 2);
      if (i === 1) this.addCrate(tx, gy, tz - 2, 0, 3);
    }

    // Large Enterable Armored Hangar + Parked Tactical Helicopter
    {
      const hx = cx + 48, hz = cz + 34, w = 34, d = 26, h = 10;
      this.footprints.push({ x: hx, z: hz, w, d, color: "#576050" });
      this.box(M.hangarMetal, hx, gy, hz + d / 2 - 0.3, w, h, 0.6, { tileU: 5, tileV: 5 });
      this.box(M.hangarMetal, hx - w / 2 + 0.3, gy, hz, 0.6, h, d, { tileU: 5, tileV: 5 });
      this.box(M.hangarMetal, hx + w / 2 - 0.3, gy, hz, 0.6, h, d, { tileU: 5, tileV: 5 });
      this.box(M.roofTar, hx, gy + h, hz, w + 1.4, 0.6, d + 1.4);
      this.addHelicopter(hx, gy, hz + 1);
      this.addCrate(hx - 11, gy, hz + 7, 0.3, 3);
      this.addCrate(hx + 11, gy, hz + 6, -0.4, 3);
      this.addLoot(hx - 10, gy, hz - 5, 3);
    }

    // Outdoor Helipad + SAM Battery + Sandbag courtyard
    this.addHelipad(cx - 2, gy, cz + 36, 20);
    this.box(M.armyWall, cx + 4, gy, cz - 2, 4.2, 1.8, 4.2);
    for (const sx of [-1.1, 1.1]) {
      const pod = makeTiledBox(0.9, 0.9, 4.2, 2, 2);
      pod.rotateX(-0.55);
      pod.translate(cx + 4 + sx, gy + 2.8, cz - 2);
      this.batch.add(M.metalDark, pod, true);
    }
    // Sandbag positions & explosive fuel drums
    for (const [ox, oz, w, d] of [[-18, -10, 6, 1.2], [22, -10, 6, 1.2], [-18, 16, 1.2, 6], [24, 6, 1.2, 6]] as const) {
      this.box(M.sandbag, cx + ox, gy, cz + oz, w, 1.2, d, { tileU: 2, tileV: 1 });
    }
    this.addExplosive(cx + 22, gy, cz + 26, 0.7, 1.6, 22, 9);
    this.addExplosive(cx - 26, gy, cz - 18, 0.7, 1.6, 22, 9);
    this.addLoot(cx, gy, cz + 36, 3);
    this.addLoot(cx - 12, gy, cz - 6, 2);

    this.buySpawns.push({ x: cx - 16, y: gy, z: cz + 4, rot: Math.PI / 2, name: "FORT VANGUARD" });
  }

  private addHelicopter(x: number, y: number, z: number) {
    const M = this.mats;
    this.box(M.armyWall, x, y + 0.6, z, 2.8, 2.3, 8.2, { surface: "metal" });
    this.box(M.glassTowerDark, x, y + 1.1, z - 4.4, 2.4, 1.4, 1.8, { collide: false });
    this.box(M.armyWall, x, y + 1.7, z + 6.8, 0.85, 0.9, 6.2, { collide: false });
    this.box(M.armyWall, x, y + 2.4, z + 9.6, 0.3, 1.9, 1.2, { collide: false });
    this.box(M.metalDark, x, y + 2.9, z, 0.5, 0.7, 0.5, { collide: false });
    this.box(M.metalDark, x, y + 3.55, z, 13.5, 0.12, 0.45, { collide: false });
    this.box(M.metalDark, x, y + 3.55, z, 0.45, 0.12, 13.5, { collide: false });
    for (const sx of [-1.25, 1.25]) {
      this.box(M.metalDark, x + sx, y, z, 0.2, 0.6, 6.2, { collide: false });
    }
  }

  // ============================================================
  // 4. UNDERGROUND FACILITIES (Bunker 07 & Silo 04)
  // ============================================================
  private buildBunker(b: BunkerCutout) {
    const M = this.mats;
    const { cx, cz, hw, hd, surfaceY, floorY, rampLen, rampHalfW } = b;
    const h = surfaceY - floorY;
    const w = hw * 2;
    const d = hd * 2;

    // Solid subterranean diamond-plate/concrete floor
    this.box(M.diamondPlate, cx, floorY - 0.6, cz, w + 1.2, 0.6, d + 1.2, {
      tileU: 3, tileV: 3, surface: "metal", shadow: false,
    });

    // North & South bunker walls
    this.box(M.bunkerWall, cx, floorY, cz - hd, w + 1, h, 0.8, { tileU: 5, tileV: h });
    this.box(M.bunkerWall, cx, floorY, cz + hd, w + 1, h, 0.8, { tileU: 5, tileV: h });

    // East & West walls with wide blast-door openings aligned to ramps
    this.wallWithDoor(M.bunkerWall, cx - hw, floorY, cz, d, h, 0.8, "z", rampHalfW * 2 - 0.4, 3.8, 5);
    this.wallWithDoor(M.bunkerWall, cx + hw, floorY, cz, d, h, 0.8, "z", rampHalfW * 2 - 0.4, 3.8, 5);

    // Thick overhead reinforced roof slab (walkable from surface!) + surface vents
    this.box(M.concreteDark, cx, surfaceY - 0.5, cz, w + 2.4, 0.85, d + 2.4, { tileU: 6, tileV: 6 });
    this.box(M.grassBerm, cx, surfaceY + 0.35, cz, w - 3, 0.28, d - 3, { tileU: 8, tileV: 8 });
    this.box(M.metalDark, cx - 5, surfaceY + 0.6, cz, 3.2, 1.4, 3.2, { surface: "metal" });
    this.box(M.metalDark, cx + 5, surfaceY + 0.6, cz, 3.2, 1.4, 3.2, { surface: "metal" });

    // East & West sloped concrete entry ramps + retaining walls + blast-door portals!
    for (const dir of [-1, 1] as const) {
      const x0 = dir > 0 ? cx + hw : cx - hw - rampLen;
      const x1 = dir > 0 ? cx + hw + rampLen : cx - hw;
      const yMin = dir > 0 ? floorY : surfaceY;
      const yMax = dir > 0 ? surfaceY : floorY;
      this.ramp(M.concreteFloor, x0, x1, cz - rampHalfW, cz + rampHalfW, "x", yMin, yMax, {
        surface: "concrete",
      });
      // Retaining side walls along trench
      const rcx = (x0 + x1) * 0.5;
      for (const sz of [-1, 1]) {
        this.box(M.concreteDark, rcx, floorY - 0.5, cz + sz * (rampHalfW + 0.4), rampLen + 1, h + 1.1, 0.75, {
          tileU: 5, tileV: 5,
        });
        this.box(M.hazard, rcx, surfaceY + 0.55, cz + sz * (rampHalfW + 0.4), rampLen + 1, 0.28, 0.82, {
          collide: false, tileU: 2, tileV: 1,
        });
      }
      // Massive portal header + open blast doors + glowing amber entrance beacon
      const px = cx + dir * (hw + 0.6);
      this.box(M.hazard, px, floorY + 3.8, cz, 1.2, 0.9, rampHalfW * 2 + 1.6, { collide: false, tileU: 2, tileV: 1 });
      this.box(M.concreteDark, px, surfaceY + 0.3, cz, 2.2, 2.2, rampHalfW * 2 + 2.4);
      this.box(M.emissiveAmber, px + dir * 1.15, surfaceY + 1.3, cz, 0.2, 0.55, 3.2, { collide: false, shadow: false });
      this.box(M.metalDark, px - dir * 1.4, floorY, cz - rampHalfW + 0.35, 2.4, 3.6, 0.35, { collide: false });
      this.box(M.metalDark, px - dir * 1.4, floorY, cz + rampHalfW - 0.35, 2.4, 3.6, 0.35, { collide: false });
    }

    // Interior War Room: glowing cyan tactical holo-table, dividers, server racks, pipes, lights
    this.box(M.metalDark, cx, floorY, cz, 5.2, 1.0, 3.0, { surface: "metal" });
    this.box(M.emissiveCyan, cx, floorY + 1.02, cz, 4.4, 0.1, 2.2, { collide: false, shadow: false });
    // Flanking divider walls (leave wide center + side lanes)
    for (const sx of [-hw * 0.48, hw * 0.48]) {
      this.box(M.bunkerWall, cx + sx, floorY, cz - hd * 0.58, 0.6, h - 0.6, hd * 0.55, { tileU: 4, tileV: 4 });
      this.box(M.bunkerWall, cx + sx, floorY, cz + hd * 0.58, 0.6, h - 0.6, hd * 0.55, { tileU: 4, tileV: 4 });
    }
    // Server racks along north wall
    for (let i = -2; i <= 2; i++) {
      this.box(M.serverRack, cx + i * 2.4, floorY, cz - hd + 1.4, 1.5, 2.6, 1.1, { tileU: 1.5, tileV: 2.6, surface: "metal" });
    }
    // Glowing reactor/generator cylinder on south side
    this.cyl(M.metalDark, cx - hw * 0.72, floorY, cz + hd * 0.55, 1.8, 1.8, 3.8, 12, true, "metal");
    this.cyl(M.emissiveAmber, cx - hw * 0.72, floorY + 1.2, cz + hd * 0.55, 1.86, 1.86, 1.1, 12, false);
    // Overhead fluorescent ceiling strips
    for (const sx of [-hw * 0.55, 0, hw * 0.55]) {
      this.box(M.emissiveWarm, cx + sx, surfaceY - 0.62, cz, 4.2, 0.12, 0.45, { collide: false, shadow: false });
    }
    // Real interior point lights (warm overhead + cyan war-room + red accent)
    const l1 = new THREE.PointLight(0x9be2ff, 28, 28, 1.4);
    l1.position.set(cx, floorY + 3.8, cz);
    this.group.add(l1);
    const l2 = new THREE.PointLight(0xffb866, 22, 22, 1.5);
    l2.position.set(cx - hw * 0.62, floorY + 3.6, cz);
    this.group.add(l2);
    const l3 = new THREE.PointLight(0xffb866, 22, 22, 1.5);
    l3.position.set(cx + hw * 0.62, floorY + 3.6, cz);
    this.group.add(l3);
    this.bunkerLights.push(l1, l2, l3);

    // Guaranteed high-tier Vault Crates & loot!
    this.addCrate(cx + hw * 0.72, floorY, cz - hd * 0.55, 0, 3);
    this.addCrate(cx - hw * 0.72, floorY, cz - hd * 0.55, 0, 3);
    this.addCrate(cx + hw * 0.72, floorY, cz + hd * 0.55, Math.PI, 3);
    this.addLoot(cx, floorY, cz + 4.5, 3);
    this.addLoot(cx - 5, floorY, cz - 4, 3);
    this.addLoot(cx + 5, floorY, cz + 4, 3);
  }

  // ============================================================
  // 5. OAKRIDGE ESTATES (Residential Neighborhood)
  // ============================================================
  private buildResidential() {
    const M = this.mats;
    const cx = 15, cz = 245, y = 6.0;

    // Suburban cross streets & sidewalks
    this.box(M.asphalt, cx, y - 0.25, cz, 192, 0.32, 12, { tileU: 8, tileV: 8, shadow: false });
    this.box(M.asphalt, cx, y - 0.25, cz, 12, 0.32, 148, { tileU: 8, tileV: 8, shadow: false });
    this.box(M.sidewalk, cx, y - 0.15, cz - 7.5, 192, 0.28, 3, { tileU: 4, tileV: 4, shadow: false });
    this.box(M.sidewalk, cx, y - 0.15, cz + 7.5, 192, 0.28, 3, { tileU: 4, tileV: 4, shadow: false });

    const sidings = [M.sidingCream, M.sidingSlate, M.sidingSage, M.sidingTerracotta];
    const roofs = [M.shingle, M.shingleBrown];
    const lots: [number, number, 1 | 2][] = [
      [-68, -32, 1], [-34, -32, 2], [34, -32, 1], [68, -32, 1],
      [-68, 32, 1], [-34, 32, 1], [34, 32, 2], [68, 32, 1],
      [-52, -62, 1], [52, -62, 1], [-52, 60, 1], [52, 60, 1],
    ];
    lots.forEach(([ox, oz, fl], i) => {
      const hx = cx + ox, hz = cz + oz;
      const hy = terrainHeight(hx, hz);
      const w = 12.5, d = 10;
      this.enterableBuilding(hx, hy, hz, w, d, fl, sidings[i % sidings.length], i % 3 === 0 ? 2 : 1, {
        pitched: fl === 1,
        roofMat: roofs[i % 2],
        fpColor: "#d6ccc2",
      });
      // Front porch & wooden fence
      const dir = oz < 0 ? 1 : -1;
      this.box(M.woodPlank, hx, hy - 0.1, hz + dir * (d / 2 + 1.2), 4.8, 0.22, 2.4, { surface: "wood" });
      this.box(M.woodPlank, hx - 9.5, hy, hz, 0.22, 1.15, 11, { surface: "wood", tileU: 3, tileV: 1 });
      if (i % 2 === 0) {
        this.box(M.woodDark, hx + 9.2, hy, hz - dir * 2, 3.2, 2.4, 3.2, { surface: "wood" });
      }
    });

    // Streetlights & parked suburban cars
    for (const ox of [-75, -35, 35, 75]) {
      this.addStreetlight(cx + ox, y, cz - 7.5, 0);
    }
    this.addParkedCar(cx - 26, y + 0.08, cz + 3.2, false, M.whitePaint);
    this.addParkedCar(cx + 42, y + 0.08, cz - 3.2, false, M.sidingSlate);

    // Neighborhood park gazebo & basketball court (north-center)
    this.box(M.concreteFloor, cx + 18, y - 0.1, cz - 58, 16, 0.2, 10, { shadow: false });
    this.box(M.metalDark, cx + 10.5, y, cz - 58, 0.2, 3.4, 0.2, { collide: false });
    this.box(M.whitePaint, cx + 10.8, y + 2.8, cz - 58, 0.12, 1.0, 1.6, { collide: false });
    this.box(M.metalDark, cx + 25.5, y, cz - 58, 0.2, 3.4, 0.2, { collide: false });
    this.box(M.whitePaint, cx + 25.2, y + 2.8, cz - 58, 0.12, 1.0, 1.6, { collide: false });
    this.addCrate(cx + 18, y + 0.1, cz - 58, 0, 2);

    this.buySpawns.push({ x: cx - 12, y: y + 0.1, z: cz - 12, rot: 0, name: "OAKRIDGE ESTATES" });
  }

  // ============================================================
  // 6. KESTREL AIRFIELD (Runway, Terminal, ATC, Hangars, Aircraft)
  // ============================================================
  private buildAirport() {
    const M = this.mats;
    const cx = 295, cz = 225, y = 5.0;
    this.box(M.asphalt, cx, y - 0.35, cz, 296, 0.42, 176, { tileU: 12, tileV: 12, shadow: false });
    const gy = y + 0.07;

    // Dedicated 280m x 32m textured Runway (09 / 27)
    const rwGeo = new THREE.PlaneGeometry(280, 32);
    rwGeo.rotateX(-Math.PI / 2);
    const rw = new THREE.Mesh(rwGeo, M.runway);
    rw.position.set(cx, gy + 0.08, cz + 30);
    rw.receiveShadow = true;
    this.group.add(rw);

    // Runway edge lights
    for (let i = -7; i <= 7; i++) {
      const lx = cx + i * 19;
      const lm = Math.abs(i) === 7 ? M.emissiveGreen : M.emissiveAmber;
      this.box(lm, lx, gy + 0.05, cz + 13.4, 0.35, 0.45, 0.35, { collide: false, shadow: false });
      this.box(lm, lx, gy + 0.05, cz + 46.6, 0.35, 0.45, 0.35, { collide: false, shadow: false });
    }

    // Modern Enterable Airport Terminal
    {
      const tx = cx - 18, tz = cz - 48, w = 58, d = 18, h = 7.4;
      this.footprints.push({ x: tx, z: tz, w, d, color: "#e2e8f0" });
      this.box(M.concreteFloor, tx, gy, tz, w, 0.16, d, { tileU: 4, tileV: 4 });
      this.wallWithDoor(M.whitePaint, tx, gy, tz + d / 2 - 0.3, w, h, 0.5, "x", 9, 4.2, 6);
      this.wallWithDoor(M.whitePaint, tx, gy, tz - d / 2 + 0.3, w, h, 0.5, "x", 7, 3.8, 6);
      this.wallWithWindows(M.whitePaint, tx - w / 2 + 0.3, gy, tz, d - 1, h, 0.5, "z", 3, 6);
      this.wallWithWindows(M.whitePaint, tx + w / 2 - 0.3, gy, tz, d - 1, h, 0.5, "z", 3, 6);
      // Blue glass overhang band & roof
      this.box(M.glassTowerBlue, tx, gy + 4.4, tz + d / 2 + 0.05, w - 2, 2.4, 0.2, { collide: false, tileU: 12, tileV: 6 });
      this.box(M.roofTar, tx, gy + h, tz, w + 2.4, 0.55, d + 2.4);
      // Interior check-in counters & pillars
      for (const ox of [-18, -6, 6, 18]) {
        this.box(M.concreteDark, tx + ox, gy, tz - 3, 4.8, 1.15, 1.2);
        this.box(M.metalLight, tx + ox, gy, tz + 3, 0.65, h, 0.65);
      }
      // Exterior stairs to terminal roof
      this.ramp(M.metalDark, tx + w / 2 + 0.2, tx + w / 2 + 2.4, tz - 5, tz + 6, "z", gy + h + 0.5, gy, {
        steps: true, rails: true, surface: "metal",
      });
      this.addCrate(tx - 16, gy + 0.16, tz + 1, 0, 2);
      this.addCrate(tx + 14, gy + 0.16, tz - 5, 0, 3);
      this.addLoot(tx, gy + 0.16, tz, 2);
      this.addLoot(tx, gy + h + 0.6, tz, 3);
    }

    // Air Traffic Control (ATC) Tower with spinning radar!
    {
      const ax = cx + 30, az = cz - 52;
      this.footprints.push({ x: ax, z: az, w: 9, d: 9, color: "#f8fafc" });
      this.box(M.whitePaint, ax, gy, az, 6.2, 21, 6.2, { tileU: 6, tileV: 6 });
      this.box(M.concreteDark, ax, gy + 21, az, 9.6, 1.2, 9.6);
      this.box(M.glassTowerTeal, ax, gy + 22.2, az, 10.6, 4.0, 10.6, { tileU: 10, tileV: 6 });
      this.box(M.whitePaint, ax, gy + 26.2, az, 11.4, 0.8, 11.4);
      const radar = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.7, 0.6), M.craneYellow);
      radar.position.set(ax, gy + 28.2, az);
      this.group.add(radar);
      this.spinners.push({ obj: radar, speed: 1.8 });
      this.addBeacon(ax, gy + 29.8, az);
    }

    // 2 Large Enterable Hangars
    for (let i = 0; i < 2; i++) {
      const hx = cx - 102 + i * 38;
      const hz = cz - 46;
      const w = 28, d = 24, h = 9.5;
      this.footprints.push({ x: hx, z: hz, w, d, color: "#94a3b8" });
      this.box(M.hangarMetal, hx, gy, hz - d / 2 + 0.3, w, h, 0.6, { tileU: 5, tileV: 5 });
      this.box(M.hangarMetal, hx - w / 2 + 0.3, gy, hz, 0.6, h, d, { tileU: 5, tileV: 5 });
      this.box(M.hangarMetal, hx + w / 2 - 0.3, gy, hz, 0.6, h, d, { tileU: 5, tileV: 5 });
      this.box(M.roofTar, hx, gy + h, hz, w + 1.2, 0.6, d + 1.2);
      if (i === 0) this.addFighterJet(hx, gy, hz + 1);
      this.addCrate(hx + 8, gy, hz - 6, 0, 3);
      this.addLoot(hx - 8, gy, hz - 5, 2);
    }

    // Parked Cargo Plane on east apron + Fighter Jet
    this.addCargoPlane(cx + 88, gy, cz - 28);
    this.addFighterJet(cx + 12, gy, cz - 14);

    // Fuel depot (explosive!)
    for (let i = 0; i < 3; i++) {
      this.addExplosive(cx + 68 + i * 7, gy, cz + 62, 1.8, 3.8, 35, 11);
    }
    this.addLoot(cx + 50, gy, cz - 15, 2);
    this.addLoot(cx - 45, gy, cz - 12, 2);
    this.addCrate(cx + 88, gy, cz - 10, 0.5, 3);

    this.buySpawns.push({ x: cx - 18, y: gy, z: cz - 30, rot: 0, name: "KESTREL AIRFIELD" });
  }

  private addCargoPlane(x: number, y: number, z: number) {
    const M = this.mats;
    const fus = new THREE.CylinderGeometry(2.5, 2.5, 28, 14);
    fus.rotateZ(Math.PI / 2);
    fus.translate(x, y + 3.6, z);
    this.batch.add(M.whitePaint, fus, true);
    const nose = new THREE.SphereGeometry(2.5, 12, 10);
    nose.translate(x - 14, y + 3.6, z);
    this.batch.add(M.whitePaint, nose, true);
    this.addCollider({ minX: x - 15, minY: y, minZ: z - 2.6, maxX: x + 14, maxY: y + 6, maxZ: z + 2.6, surface: "metal" });
    this.box(M.whitePaint, x - 1, y + 4.8, z, 4.4, 0.45, 32, { collide: false });
    this.box(M.redPaint, x + 12.5, y + 5.8, z, 3.2, 5.4, 0.5, { collide: false });
    this.box(M.whitePaint, x + 12.5, y + 5.4, z, 2.4, 0.35, 11, { collide: false });
    for (const sz of [-10, -5.5, 5.5, 10]) {
      this.box(M.metalDark, x - 2.6, y + 3.9, z + sz, 3.2, 1.1, 1.1, { collide: false });
    }
    this.footprints.push({ x, z, w: 28, d: 6, color: "#f1f5f9" });
  }

  private addFighterJet(x: number, y: number, z: number) {
    const M = this.mats;
    this.box(M.metalLight, x, y + 1.0, z, 2.0, 1.1, 11.5, { surface: "metal" });
    this.box(M.glassTowerDark, x, y + 2.0, z + 2.0, 1.1, 0.65, 3.0, { collide: false });
    this.box(M.metalLight, x, y + 1.35, z - 0.8, 9.6, 0.22, 3.6, { collide: false });
    for (const sx of [-1.1, 1.1]) {
      this.box(M.metalDark, x + sx, y + 2.0, z - 4.6, 0.18, 1.9, 1.8, { collide: false });
    }
  }

  // ============================================================
  // 7. BLACKPINE FOREST (Cabins, Sawmill, Ranger Tower, Camp)
  // ============================================================
  private buildForestStructures() {
    const M = this.mats;
    const cabins: [number, number][] = [[-55, -310], [18, -330], [-105, -245]];
    for (const [x, z] of cabins) {
      const y = terrainHeight(x, z);
      this.enterableBuilding(x, y, z, 10.5, 8.5, 1, M.woodPlank, 2, {
        pitched: true, roofMat: M.shingleBrown, fpColor: "#8b6b4a",
      });
    }
    // Climbable wooden Ranger Fire-Watch Tower
    const rx = -15, rz = -305;
    this.addWatchtower(rx, terrainHeight(rx, rz), rz, 10.0, true, true);
    // Sawmill timber stacks & open shed
    const sx = 55, sz = -275, sy = terrainHeight(sx, sz);
    for (const ox of [-5, 5]) {
      for (const oz of [-3.5, 3.5]) {
        this.box(M.woodDark, sx + ox, sy - 0.4, sz + oz, 0.35, 4.2, 0.35);
      }
    }
    this.box(M.rustMetal, sx, sy + 3.8, sz, 11.6, 0.35, 8.4, { collide: false });
    this.box(M.woodPlank, sx - 2, sy, sz, 4.8, 1.4, 2.2, { surface: "wood" });
    this.addCrate(sx + 2.5, sy, sz, 0.3, 2);
    // Campfire clearing
    const fx = -28, fz = -292, fy = terrainHeight(fx, fz);
    this.cyl(M.emissiveAmber, fx, fy, fz, 0.65, 0.8, 0.35, 8, false);
    this.box(M.camoTent, fx - 5, fy - 0.2, fz - 3, 4.2, 2.2, 3.4);
    this.addLoot(fx + 2, fy, fz + 2, 2);
  }

  // ============================================================
  // 8. COASTAL AREAS (Lighthouse Point & Sunset Cove)
  // ============================================================
  private buildCoastal() {
    const M = this.mats;
    // Lighthouse Point (west headland)
    {
      const lx = -455, lz = 35, ly = terrainHeight(lx, lz);
      this.cyl(M.whitePaint, lx, ly - 0.6, lz, 2.3, 3.6, 22, 18, true, "concrete");
      this.cyl(M.redPaint, lx, ly + 4.5, lz, 3.22, 3.38, 3.6, 18, false);
      this.cyl(M.redPaint, lx, ly + 12.2, lz, 2.72, 2.9, 3.6, 18, false);
      this.cyl(M.metalDark, lx, ly + 21.4, lz, 3.2, 2.6, 0.8, 18, false);
      this.cyl(M.emissiveWarm, lx, ly + 22.2, lz, 1.8, 1.8, 2.6, 14, false);
      this.cyl(M.redPaint, lx, ly + 24.8, lz, 0.2, 2.4, 2.2, 14, false);
      // Rotating volumetric-style lighthouse beam
      const beamPivot = new THREE.Group();
      beamPivot.position.set(lx, ly + 23.5, lz);
      const beamMat = new THREE.MeshBasicMaterial({
        color: 0xffe8a3, transparent: true, opacity: 0.14,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      });
      const cone = new THREE.Mesh(new THREE.ConeGeometry(10, 68, 14, 1, true), beamMat);
      cone.rotation.z = Math.PI / 2;
      cone.position.x = 34;
      beamPivot.add(cone);
      this.group.add(beamPivot);
      this.spinners.push({ obj: beamPivot, speed: 0.55 });

      // Keeper's cottage
      this.enterableBuilding(lx + 15, terrainHeight(lx + 15, lz + 8), lz + 8, 10, 8.5, 1, M.sidingCream, 2, {
        pitched: true, roofMat: M.shingle,
      });
      this.addCrate(lx - 5, ly, lz - 6, 0, 2);
      // West wooden pier & boat
      this.box(M.woodPlank, lx - 58, 1.4, lz + 10, 48, 0.4, 5.2, { surface: "wood", tileU: 3, tileV: 3 });
      for (let i = 0; i < 6; i++) {
        this.cyl(M.woodDark, lx - 38 - i * 8, -3, lz + 7.8, 0.28, 0.28, 5.2, 8, false);
        this.cyl(M.woodDark, lx - 38 - i * 8, -3, lz + 12.2, 0.28, 0.28, 5.2, 8, false);
      }
      this.addBoat(lx - 78, lz + 18, 0.4, 1.0);
    }

    // Sunset Cove (south beach boardwalk, pier, cabanas, lifeguard tower)
    {
      const cx = 20, cz = 435;
      this.box(M.woodPlank, cx, 1.5, cz + 28, 6.2, 0.45, 58, { surface: "wood", tileU: 3, tileV: 3 });
      for (let i = 0; i < 7; i++) {
        this.cyl(M.woodDark, cx - 2.6, -3.5, cz + 4 + i * 8.5, 0.28, 0.28, 5.8, 8, false);
        this.cyl(M.woodDark, cx + 2.6, -3.5, cz + 4 + i * 8.5, 0.28, 0.28, 5.8, 8, false);
      }
      this.addCrate(cx, 1.95, cz + 52, 0, 2);
      this.addBoat(cx + 10, cz + 48, -0.3, 1.1);
      this.addBoat(cx - 12, cz + 42, 0.5, 0.9);
      // Beach cabanas
      for (let i = -2; i <= 2; i++) {
        if (i === 0) continue;
        const bx = cx + i * 16;
        const bz = cz - 14;
        const by = Math.max(0.8, terrainHeight(bx, bz));
        this.box(i % 2 === 0 ? M.sidingTerracotta : M.sidingSlate, bx, by - 0.2, bz, 5.5, 2.8, 4.5);
        this.box(M.whitePaint, bx, by + 2.6, bz, 6.2, 0.35, 5.2, { collide: false });
        this.addLoot(bx, by, bz + 4, 1);
      }
    }
  }

  private addBoat(x: number, z: number, rot: number, scale: number) {
    const M = this.mats;
    const g = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.BoxGeometry(3.2 * scale, 1.2 * scale, 8.2 * scale), M.whitePaint);
    hull.position.y = 0.4 * scale;
    g.add(hull);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.28 * scale, 0.35 * scale, 8.25 * scale), M.redPaint);
    stripe.position.y = 0.2 * scale;
    g.add(stripe);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.2 * scale, 1.4 * scale, 2.8 * scale), M.glassTowerDark);
    cab.position.set(0, 1.5 * scale, -0.8 * scale);
    g.add(cab);
    g.position.set(x, WATER_Y, z);
    g.rotation.y = rot;
    this.group.add(g);
    this.boats.push({ obj: g, baseY: WATER_Y, phase: x * 0.1 + z * 0.1 });
  }

  // ============================================================
  // 9. STRATEGIC HIGH GROUND (Overwatch Peak, Aegis Radar, Central Ridge)
  // ============================================================
  private buildHighGround() {
    const M = this.mats;

    // Overwatch Peak (NE summit, y=44)
    {
      const cx = 255, cz = -295, y = terrainHeight(cx, cz);
      // 36m lattice comm tower
      for (const sx of [-2.0, 2.0]) {
        for (const sz of [-2.0, 2.0]) {
          this.box(M.redPaint, cx + sx, y - 0.5, cz + sz, 0.42, 36, 0.42, { surface: "metal" });
        }
      }
      for (let i = 0; i < 7; i++) {
        this.box(i % 2 ? M.whitePaint : M.redPaint, cx, y + 4 + i * 4.8, cz, 4.4, 0.35, 4.4, { collide: false });
      }
      this.addBeacon(cx, y + 36.4, cz);
      // Fortified sniper outpost
      this.enterableBuilding(cx - 14, y, cz + 8, 12, 10, 1, M.concreteDark, 3, { roofStairs: "east" });
      this.addHelipad(cx + 15, y, cz + 8, 13);
      this.box(M.sandbag, cx, y, cz + 18, 9, 1.2, 1.3, { tileU: 2, tileV: 1 });
      this.addCrate(cx + 4, y, cz + 4, 0, 3);
    }

    // Aegis Radar Ridge (NW plateau, y=28)
    {
      const cx = -340, cz = -265, y = 28.0;
      this.box(M.concreteFloor, cx, y - 0.35, cz, 82, 0.42, 74, { tileU: 8, tileV: 8, shadow: false });
      const gy = y + 0.07;
      // Giant white geodesic radome
      this.cyl(M.concreteDark, cx + 16, gy, cz - 10, 6.2, 7.0, 6.5, 16, true);
      const dome = new THREE.Mesh(new THREE.IcosahedronGeometry(7.8, 1), M.whitePaint);
      dome.position.set(cx + 16, gy + 11.5, cz - 10);
      dome.castShadow = true;
      this.group.add(dome);
      this.footprints.push({ x: cx + 16, z: cz - 10, w: 14, d: 14, color: "#f8fafc" });
      // Spinning parabolic radar dish
      this.cyl(M.metalDark, cx - 18, gy, cz - 12, 1.6, 2.4, 7.5, 12, true);
      const dishPivot = new THREE.Group();
      dishPivot.position.set(cx - 18, gy + 8.8, cz - 12);
      const dish = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 1.2, 1.8, 16), M.whitePaint);
      dish.rotation.x = 1.05;
      dishPivot.add(dish);
      this.group.add(dishPivot);
      this.spinners.push({ obj: dishPivot, speed: 0.9 });
      // Enterable radar control building
      this.enterableBuilding(cx - 4, gy, cz + 14, 16, 11, 1, M.armyWall, 3, { roofStairs: "east" });
      this.addHelipad(cx + 22, gy, cz + 18, 14);
      this.box(M.sandbag, cx, gy, cz + 32, 10, 1.2, 1.2);
    }

    // Central Ridge Citadel (heart of the map, y=17)
    {
      const cx = 30, cz = 35, y = 17.0;
      this.box(M.concreteFloor, cx, y - 0.35, cz, 48, 0.42, 40, { tileU: 6, tileV: 6, shadow: false });
      const gy = y + 0.07;
      this.enterableBuilding(cx, gy, cz, 16, 12, 2, M.concreteDark, 3, { fpColor: "#94a3b8" });
      this.box(M.sandbag, cx - 16, gy, cz, 1.2, 1.2, 10);
      this.box(M.sandbag, cx + 16, gy, cz, 1.2, 1.2, 10);
      this.box(M.sandbag, cx, gy, cz - 14, 10, 1.2, 1.2);
      this.addWatchtower(cx - 16, gy, cz - 13, 6.5, false);
      this.buySpawns.push({ x: cx + 13, y: gy, z: cz + 12, rot: -Math.PI * 0.75, name: "CENTRAL RIDGE" });
    }
  }

  // ============================================================
  // VEHICLES & CONTRACT SPAWNS
  // ============================================================
  private buildSpawnsAndContracts() {
    this.vehicleSpawns = [
      { x: -132, z: -60, rot: 0, kind: "rover" },
      { x: -198, z: -115, rot: Math.PI / 2, kind: "buggy" },
      { x: 185, z: -55, rot: Math.PI / 2, kind: "truck" },
      { x: 255, z: 12, rot: 0, kind: "rover" },
      { x: -185, z: 210, rot: Math.PI, kind: "truck" },
      { x: -245, z: 185, rot: 0.4, kind: "rover" },
      { x: 15, z: 215, rot: 0, kind: "rover" },
      { x: 65, z: 245, rot: Math.PI / 2, kind: "buggy" },
      { x: 225, z: 195, rot: Math.PI / 2, kind: "buggy" },
      { x: 340, z: 205, rot: -Math.PI / 2, kind: "truck" },
      { x: -20, z: -265, rot: 1.2, kind: "buggy" },
      { x: -315, z: -240, rot: 0.8, kind: "rover" },
      { x: -420, z: 38, rot: 1.1, kind: "buggy" },
      { x: -22, z: 35, rot: 0.2, kind: "rover" },
    ];

    const cList: [number, number, ContractKind][] = [
      [-150, -82, "bounty"],
      [-182, -45, "scavenger"],
      [230, -35, "scavenger"],
      [265, -80, "bounty"],
      [-230, 225, "bounty"],
      [-260, 260, "recon"],
      [5, 232, "scavenger"],
      [275, 195, "recon"],
      [310, 210, "bounty"],
      [-20, -295, "recon"],
      [245, -285, "recon"],
      [-335, -252, "bounty"],
      [22, 46, "bounty"],
      [-440, 35, "scavenger"],
      [20, 418, "scavenger"],
    ];
    for (const [x, z, kind] of cList) {
      this.contractSpawns.push({ x, y: terrainHeight(x, z) + 0.3, z, kind });
    }
  }

  // ============================================================
  // INSTANCED NATURE (Multi-tier Pines, Oaks, Bushes, Boulders, Grass)
  // ============================================================
  private buildNature(quality: QualitySetting) {
    const rng = this.rng;
    const treeCount = quality === "low" ? 360 : quality === "medium" ? 560 : 760;
    const bushCount = quality === "low" ? 180 : quality === "medium" ? 320 : 480;
    const rockCount = quality === "low" ? 90 : 160;
    const grassCount = quality === "low" ? 0 : quality === "medium" ? 600 : 1200;

    const isClear = (x: number, z: number, padMargin = 8): boolean => {
      for (const f of FLAT_PADS) {
        if (Math.abs(x - f.cx) < f.hw + padMargin && Math.abs(z - f.cz) < f.hd + padMargin) return false;
      }
      if (distToRoad(x, z).dist < 5.5) return false;
      // Keep forest cabins & ranger tower clear
      if (Math.hypot(x + 55, z + 310) < 12) return false;
      if (Math.hypot(x - 18, z + 330) < 12) return false;
      if (Math.hypot(x + 15, z + 305) < 14) return false;
      if (Math.hypot(x - 55, z + 275) < 14) return false;
      return true;
    };

    const pineMats: THREE.Matrix4[] = [];
    const pineCols: THREE.Color[] = [];
    const oakMats: THREE.Matrix4[] = [];
    const oakCols: THREE.Color[] = [];
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const eu = new THREE.Euler();
    const sv = new THREE.Vector3();
    const pv = new THREE.Vector3();

    const pinePalette = [0x264428, 0x2f5230, 0x385c34, 0x1f3a23, 0x3f5d32];
    const oakPalette = [0x3d612d, 0x4e6e33, 0x5c7638, 0x6f7534, 0x8a6d32];

    let guard = 0;
    while (pineMats.length + oakMats.length < treeCount && guard++ < treeCount * 12) {
      let x: number, z: number;
      const inForest = rng() < 0.48;
      if (inForest) {
        x = -25 + (rng() - 0.5) * 440;
        z = -315 + (rng() - 0.5) * 240;
      } else {
        const a = rng() * Math.PI * 2;
        const r = Math.sqrt(rng()) * 540;
        x = Math.cos(a) * r;
        z = Math.sin(a) * r;
      }
      const h = terrainHeight(x, z);
      if (h < 3.4 || h > 36) continue;
      if (!isClear(x, z, 7)) continue;
      const s = 0.85 + rng() * 0.95;
      eu.set((rng() - 0.5) * 0.08, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
      q.setFromEuler(eu);
      pv.set(x, h - 0.25, z);
      sv.set(s, s * (0.9 + rng() * 0.35), s);
      m4.compose(pv, q, sv);

      if (inForest || rng() < 0.65) {
        pineMats.push(m4.clone());
        pineCols.push(new THREE.Color(pinePalette[Math.floor(rng() * pinePalette.length)]));
      } else {
        oakMats.push(m4.clone());
        oakCols.push(new THREE.Color(oakPalette[Math.floor(rng() * oakPalette.length)]));
      }
      if (s > 1.05) {
        this.addCollider({
          minX: x - 0.32, minY: h - 0.2, minZ: z - 0.32,
          maxX: x + 0.32, maxY: h + 4.5 * s, maxZ: z + 0.32,
          surface: "wood", noWalk: true,
        });
      }
    }

    // Build clean separate InstancedMeshes (trunk + foliage) — guaranteed zero merge errors!
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4d3826, roughness: 0.96 });
    const foliageMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });

    if (pineMats.length > 0) {
      const pTrunk = new THREE.CylinderGeometry(0.18, 0.34, 4.2, 6);
      pTrunk.translate(0, 2.1, 0);
      const c1 = new THREE.ConeGeometry(2.5, 4.4, 7); c1.translate(0, 4.4, 0);
      const c2 = new THREE.ConeGeometry(2.0, 3.9, 7); c2.translate(0, 6.7, 0);
      const c3 = new THREE.ConeGeometry(1.35, 3.2, 7); c3.translate(0, 8.8, 0);
      const pCrown = mergeGeometries([normalizeForMerge(c1), normalizeForMerge(c2), normalizeForMerge(c3)], false)!;
      const imT = new THREE.InstancedMesh(pTrunk, trunkMat, pineMats.length);
      const imC = new THREE.InstancedMesh(pCrown, foliageMat, pineMats.length);
      pineMats.forEach((m, i) => {
        imT.setMatrixAt(i, m);
        imC.setMatrixAt(i, m);
        imC.setColorAt(i, pineCols[i]);
      });
      imT.instanceMatrix.needsUpdate = true;
      imC.instanceMatrix.needsUpdate = true;
      if (imC.instanceColor) imC.instanceColor.needsUpdate = true;
      imC.castShadow = quality !== "low";
      imC.receiveShadow = true;
      this.group.add(imT, imC);
    }

    if (oakMats.length > 0) {
      const oTrunk = new THREE.CylinderGeometry(0.22, 0.38, 3.6, 6);
      oTrunk.translate(0, 1.8, 0);
      const b1 = new THREE.IcosahedronGeometry(2.4, 1); b1.scale(1.1, 0.85, 1.1); b1.translate(0, 5.2, 0);
      const b2 = new THREE.IcosahedronGeometry(1.6, 0); b2.translate(1.3, 4.4, 0.6);
      const b3 = new THREE.IcosahedronGeometry(1.5, 0); b3.translate(-1.2, 4.6, -0.5);
      const oCrown = mergeGeometries([normalizeForMerge(b1), normalizeForMerge(b2), normalizeForMerge(b3)], false)!;
      const imT = new THREE.InstancedMesh(oTrunk, trunkMat, oakMats.length);
      const imC = new THREE.InstancedMesh(oCrown, foliageMat, oakMats.length);
      oakMats.forEach((m, i) => {
        imT.setMatrixAt(i, m);
        imC.setMatrixAt(i, m);
        imC.setColorAt(i, oakCols[i]);
      });
      imT.instanceMatrix.needsUpdate = true;
      imC.instanceMatrix.needsUpdate = true;
      if (imC.instanceColor) imC.instanceColor.needsUpdate = true;
      imC.castShadow = quality !== "low";
      imC.receiveShadow = true;
      this.group.add(imT, imC);
    }

    // Bushes
    const bushGeo = new THREE.IcosahedronGeometry(1.05, 0);
    bushGeo.scale(1.2, 0.72, 1.1);
    bushGeo.translate(0, 0.55, 0);
    const bushIM = new THREE.InstancedMesh(bushGeo, foliageMat, bushCount);
    let bi = 0;
    for (let i = 0; i < bushCount * 6 && bi < bushCount; i++) {
      const a = rng() * Math.PI * 2;
      const r = Math.sqrt(rng()) * 540;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const h = terrainHeight(x, z);
      if (h < 2.8 || h > 34 || !isClear(x, z, 3)) continue;
      const s = 0.65 + rng() * 1.15;
      eu.set(0, rng() * Math.PI * 2, 0);
      q.setFromEuler(eu);
      m4.compose(pv.set(x, h - 0.1, z), q, sv.set(s, s, s));
      bushIM.setMatrixAt(bi, m4);
      bushIM.setColorAt(bi, new THREE.Color(pinePalette[bi % pinePalette.length]).offsetHSL(0, 0, 0.05));
      bi++;
    }
    bushIM.count = bi;
    bushIM.instanceMatrix.needsUpdate = true;
    if (bushIM.instanceColor) bushIM.instanceColor.needsUpdate = true;
    this.group.add(bushIM);

    // Boulders & coastal rocks (real tactical cover!)
    const rockGeo = new THREE.DodecahedronGeometry(1.0, 0);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, flatShading: true });
    const rockIM = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
    const rockPal = [0x6e706d, 0x7d7b74, 0x5d615e, 0x857f72];
    let ri = 0;
    for (let i = 0; i < rockCount * 6 && ri < rockCount; i++) {
      const a = rng() * Math.PI * 2;
      const r = 60 + Math.sqrt(rng()) * 520;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const h = terrainHeight(x, z);
      if (h < -1.5 || !isClear(x, z, 5)) continue;
      const sx = 1.1 + rng() * 2.8;
      const sy = sx * (0.55 + rng() * 0.45);
      const sz = 1.1 + rng() * 2.6;
      eu.set(rng() * 0.4, rng() * Math.PI * 2, rng() * 0.4);
      q.setFromEuler(eu);
      m4.compose(pv.set(x, h + sy * 0.35, z), q, sv.set(sx, sy, sz));
      rockIM.setMatrixAt(ri, m4);
      rockIM.setColorAt(ri, new THREE.Color(rockPal[ri % rockPal.length]));
      if (sx > 1.5 && h > 0) {
        const cr = Math.min(sx, sz) * 0.68;
        this.addCollider({
          minX: x - cr, minY: h - 0.5, minZ: z - cr,
          maxX: x + cr, maxY: h + sy * 0.95, maxZ: z + cr,
          surface: "rock",
        });
      }
      ri++;
    }
    rockIM.count = ri;
    rockIM.instanceMatrix.needsUpdate = true;
    if (rockIM.instanceColor) rockIM.instanceColor.needsUpdate = true;
    rockIM.castShadow = quality === "high";
    rockIM.receiveShadow = true;
    this.group.add(rockIM);

    // Grass tufts (crossed mini blades for lush ground feel)
    if (grassCount > 0) {
      const g1 = new THREE.ConeGeometry(0.18, 0.55, 3); g1.translate(-0.1, 0.25, 0); g1.rotateZ(0.2);
      const g2 = new THREE.ConeGeometry(0.18, 0.62, 3); g2.translate(0.1, 0.28, 0.05); g2.rotateZ(-0.22);
      const g3 = new THREE.ConeGeometry(0.16, 0.48, 3); g3.translate(0, 0.22, -0.1); g3.rotateX(-0.2);
      const tuft = mergeGeometries([normalizeForMerge(g1), normalizeForMerge(g2), normalizeForMerge(g3)], false)!;
      const grassIM = new THREE.InstancedMesh(tuft, foliageMat, grassCount);
      let gi = 0;
      for (let i = 0; i < grassCount * 4 && gi < grassCount; i++) {
        const a = rng() * Math.PI * 2;
        const r = Math.sqrt(rng()) * 510;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        const h = terrainHeight(x, z);
        if (h < 3.2 || h > 28 || !isClear(x, z, 1)) continue;
        const s = 0.8 + rng() * 1.1;
        eu.set(0, rng() * Math.PI * 2, 0);
        q.setFromEuler(eu);
        m4.compose(pv.set(x, h - 0.04, z), q, sv.set(s, s, s));
        grassIM.setMatrixAt(gi, m4);
        grassIM.setColorAt(gi, new THREE.Color(rng() < 0.5 ? 0x5c7539 : 0x7a8544));
        gi++;
      }
      grassIM.count = gi;
      grassIM.instanceMatrix.needsUpdate = true;
      if (grassIM.instanceColor) grassIM.instanceColor.needsUpdate = true;
      this.group.add(grassIM);
    }
  }
}
