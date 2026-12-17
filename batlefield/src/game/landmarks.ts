// ============================================================
// LANDMARKS — the ten POIs as unmistakable silhouettes (task 5G)
// ============================================================
//
// The districts already fill their flats with buildings, but from 500 m — from
// the aircraft, from the hill, from across the bay — every district looked like
// the same grey rectangle soup. A player who reads the map should be able to
// name where they are from the silhouette alone, so each POI gets one piece of
// *identity* architecture:
//
//   DOWNTOWN            twin towers (96 m / 84 m) with a pulsing beacon
//   INDUSTRIAL PORT     two gantry cranes, booms out over the quay
//   MILITARY BASE       parade ground, rotating radar, wind-driven flag
//   BUNKER 07           blast door, steam vents, flickering emergency lamps
//   HILLSIDE HOMES      34 m water tower on splayed legs
//   AIRPORT             control tower, rotating beacon, runway lights, windsock
//   PINE FOREST         fire lookout tower with a glazed cab
//   VERDANSK HEIGHTS    cable-car pylons with a car moving on the wire
//   RADAR STATION       big dish on a turntable, sweeping a real shadow
//   LIGHTHOUSE POINT    lighthouse with a sweeping beam and a keeper's cottage
//
// Budget rules that shape every function below:
//
//  * **Static** geometry goes through `SceneBuilder.add` into the world's merge
//    bag, i.e. it costs *triangles*, not draw calls. Each landmark therefore
//    only uses surfaces the world already draws.
//  * **Animated** parts are a handful of small meshes (one per moving thing),
//    gated by distance: past `animationRange` they stop updating and hide, which
//    is what keeps the draw count flat on the far side of the island.
//  * Every number the animation needs is a pure function of time, so
//    `landmarks.test.ts` and the soak can assert the motion without a GPU.

import * as THREE from "three";
import { clamp } from "./utils";
import type { SceneBuilder } from "./props";
import type { SurfaceName } from "./materials";

/** Parsed geometry sinks, so tri/draw accounting is a build-time number. */
export interface LandmarkStats {
  /** Distinct materials the static geometry was merged into. */
  staticMaterials: number;
  /** Triangles added to the world's merge bag. */
  staticTriangles: number;
  /** Meshes the landmark set owns and animates. */
  dynamicMeshes: number;
  /** Triangles in the animated meshes. */
  dynamicTriangles: number;
}

export type LandmarkId =
  | "downtown"
  | "port"
  | "base"
  | "bunker"
  | "water-tower"
  | "airport"
  | "lookout"
  | "cable-car"
  | "radar"
  | "lighthouse";

export interface LandmarkSpec {
  id: LandmarkId;
  name: string;
  x: number;
  z: number;
  /** Silhouette height above local terrain (m). */
  height: number;
  /**
   * Metres at which the animated parts stop updating. Legibility is 500 m by
   * requirement, so every moving piece is authored to read inside that ring.
   */
  animationRange: number;
  /** Collision footprint half-width, for the map and the spawn filter. */
  footprint: number;
}

/** The ten POIs, in the map's own order. */
export const LANDMARKS: readonly LandmarkSpec[] = [
  { id: "downtown", name: "DOWNTOWN", x: -250, z: -150, height: 96, animationRange: 520, footprint: 26 },
  { id: "port", name: "INDUSTRIAL PORT", x: 260, z: -80, height: 42, animationRange: 520, footprint: 34 },
  { id: "base", name: "MILITARY BASE", x: -280, z: 260, height: 22, animationRange: 460, footprint: 30 },
  { id: "bunker", name: "BUNKER 07", x: -300, z: 250, height: 12, animationRange: 320, footprint: 18 },
  { id: "water-tower", name: "HILLSIDE HOMES", x: 0, z: 300, height: 34, animationRange: 420, footprint: 9 },
  { id: "airport", name: "AIRPORT", x: 350, z: 300, height: 46, animationRange: 520, footprint: 12 },
  { id: "lookout", name: "PINE FOREST", x: 0, z: -320, height: 28, animationRange: 380, footprint: 8 },
  { id: "cable-car", name: "VERDANSK HEIGHTS", x: 300, z: -350, height: 30, animationRange: 500, footprint: 26 },
  { id: "radar", name: "RADAR STATION", x: -400, z: -320, height: 24, animationRange: 480, footprint: 16 },
  { id: "lighthouse", name: "LIGHTHOUSE POINT", x: -500, z: 60, height: 34, animationRange: 520, footprint: 12 },
];

/** How far a landmark must stay legible (m) — the brief's number. */
export const LANDMARK_LEGIBLE_M = 500;

export function landmarkById(id: LandmarkId): LandmarkSpec {
  const spec = LANDMARKS.find((l) => l.id === id);
  if (spec === undefined) throw new Error(`unknown landmark ${id}`);
  return spec;
}

/** LOD gate: 1 inside the animation range, fading to 0 over the last 60 m. */
export function landmarkLod(distance: number, range = LANDMARK_LEGIBLE_M): number {
  if (!Number.isFinite(distance) || !Number.isFinite(range) || range <= 0) return 0;
  if (distance <= range - 60) return 1;
  if (distance >= range) return 0;
  return clamp((range - distance) / 60, 0, 1);
}

// ------------------------------------------------------------
// Pure animation channels (asserted by the unit suite and the soak)
// ------------------------------------------------------------

/** Radar/turntable angle (rad/s = 0.55, i.e. one sweep every ~11.4 s). */
export function radarSpin(seconds: number): number {
  return (Number.isFinite(seconds) ? seconds : 0) * 0.55;
}

/** Aviation beacon pulse: two flashes per second, never fully dark. */
export function beaconPulse(seconds: number): number {
  const t = Number.isFinite(seconds) ? seconds : 0;
  const phase = (t * 1.1) % 1;
  const flash = phase < 0.14 ? 1 - phase / 0.14 : 0;
  return 0.16 + 0.84 * flash * flash;
}

/** Emergency-lamp flicker: deterministic, never strobes faster than ~6 Hz. */
export function lampFlicker(seconds: number, seed = 1): number {
  const t = Number.isFinite(seconds) ? seconds : 0;
  const s = Number.isFinite(seed) ? seed : 1;
  const a = Math.sin(t * 5.1 + s * 2.3);
  const b = Math.sin(t * 13.7 + s * 5.1);
  const drop = a + b > 1.35 ? 0.25 : 1;
  return clamp(0.45 + 0.4 * (a * 0.5 + 0.5) * drop, 0.12, 1);
}

/** Windsock/flag: a 0..1 "wind fill" and the yaw it produces. */
export function flagFill(seconds: number, wind = 0.6): number {
  const t = Number.isFinite(seconds) ? seconds : 0;
  const w = clamp(Number.isFinite(wind) ? wind : 0.6, 0, 1);
  return clamp(w * (0.82 + 0.18 * Math.sin(t * 3.1)), 0, 1);
}

/** Cable car: 0..1 along the wire, ping-pong, ~42 s end to end. */
export function cableCarProgress(seconds: number): number {
  const t = Number.isFinite(seconds) ? seconds : 0;
  const period = 84;
  const phase = ((t % period) + period) % period;
  const half = phase / (period / 2);
  return half <= 1 ? half : 2 - half;
}

/** Steam puff: 0..1 rise for vent `index`, cycling every `period` seconds. */
export function steamPhase(seconds: number, index = 0, period = 5.5): number {
  const t = Number.isFinite(seconds) ? seconds : 0;
  const p = period > 0 ? period : 5.5;
  const offset = ((Number.isFinite(index) ? index : 0) * 0.37) % 1;
  return ((t / p + offset) % 1 + 1) % 1;
}

/** Lighthouse beam yaw (rad): one revolution every 9 s. */
export function beaconYaw(seconds: number): number {
  return (Number.isFinite(seconds) ? seconds : 0) * ((Math.PI * 2) / 9);
}

/**
 * Lightning envelope for the sky rig (task 5G).
 *
 * The strike itself is a one-frame spike, and everything after it must be a
 * *decay*: the 5F rig added `lightning * 6` to the sun intensity with a 0.25 s
 * decay, which is fine for a flash but is also the kind of thing that sticks
 * bright if a frame is missed. `flash` is clamped to 1, the added intensity to
 * {@link LIGHTNING_SUN_ADD}, and `rainLightning` refuses to fire when the
 * weather has no rain — so "never sticks bright" is structural, not tuning.
 */
export const LIGHTNING_SUN_ADD = 2.4;

export function lightningSunBoost(flashLevel: number): number {
  const f = clamp(Number.isFinite(flashLevel) ? flashLevel : 0, 0, 1);
  return f * f * LIGHTNING_SUN_ADD;
}

/** True only for a rainy frame where a strike is due. */
export function rainLightning(rainLevel: number, roll: number): boolean {
  const rain = clamp(Number.isFinite(rainLevel) ? rainLevel : 0, 0, 1);
  return rain > 0.35 && Number.isFinite(roll) && roll > 1 - 0.012 * rain;
}

// ------------------------------------------------------------
// Geometry helpers
// ------------------------------------------------------------

type YAt = (x: number, z: number) => number;

interface Kit {
  b: SceneBuilder;
  y: YAt;
}

const add = (k: Kit, mat: THREE.Material, geo: THREE.BufferGeometry): void => {
  k.b.add(mat, geo);
};

function boxAt(
  k: Kit,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  ry = 0,
  collide = true,
  tag?: string,
): void {
  k.b.box(mat, x, y, z, w, h, d, ry, collide, tag);
}

function column(
  k: Kit,
  mat: THREE.Material,
  x: number,
  baseY: number,
  z: number,
  radius: number,
  height: number,
  segments = 8,
  collide = true,
): void {
  const geo = new THREE.CylinderGeometry(radius * 0.86, radius, height, segments);
  geo.translate(x, baseY + height / 2, z);
  add(k, mat, geo);
  if (collide) k.b.collider(x - radius, baseY, z - radius, x + radius, baseY + height, z + radius, "landmark");
}

/** Four legs splayed from `spread` to `top`, plus cross-bracing. */
function braceFrame(
  k: Kit,
  mat: THREE.Material,
  x: number,
  baseY: number,
  z: number,
  spread: number,
  top: number,
  height: number,
  collide = true,
): void {
  const legs: [number, number][] = [
    [spread, spread],
    [spread, -spread],
    [-spread, spread],
    [-spread, -spread],
  ];
  for (const [lx, lz] of legs) {
    const span = Math.hypot(lx, lz);
    const len = Math.hypot(span, height);
    const geo = new THREE.BoxGeometry(0.55, len, 0.55);
    geo.rotateZ(Math.atan2(lx, height));
    geo.rotateX(-Math.atan2(lz, height));
    geo.translate(x + lx / 2, baseY + height / 2, z + lz / 2);
    add(k, mat, geo);
    if (collide) k.b.collider(x + lx - 0.5, baseY, z + lz - 0.5, x + lx + 0.5, baseY + 1.6, z + lz + 0.5, "landmark");
  }
  for (const t of [0.34, 0.67]) {
    const ringY = baseY + height * t;
    const inset = spread * (1 - t) + top * t;
    for (const axis of [0, 1]) {
      const geo = new THREE.BoxGeometry(inset * 2, 0.24, 0.24);
      if (axis === 1) geo.rotateY(Math.PI / 2);
      geo.translate(x, ringY, z);
      add(k, mat, geo);
    }
  }
}

/** Downlight/lamp housing on a mast, merged as emissive-friendly metal. */
function mast(
  k: Kit,
  mat: THREE.Material,
  x: number,
  baseY: number,
  z: number,
  height: number,
  radius = 0.3,
): void {
  column(k, mat, x, baseY, z, radius, height, 6, false);
}

/** Run of runway/edge lights: one merged strip per row, not one draw per lamp. */
function lightRun(
  k: Kit,
  mat: THREE.Material,
  x: number,
  z: number,
  count: number,
  spacing: number,
  ry = 0,
): void {
  const cos = Math.cos(ry);
  const sin = Math.sin(ry);
  for (let i = 0; i < count; i += 1) {
    const t = (i - (count - 1) / 2) * spacing;
    const wx = x + cos * t;
    const wz = z + sin * t;
    const geo = new THREE.BoxGeometry(0.5, 0.22, 0.5);
    geo.translate(wx, k.y(wx, wz) + 0.28, wz);
    add(k, mat, geo);
  }
}

// ------------------------------------------------------------
// The landmark set
// ------------------------------------------------------------

interface DynamicPart {
  spec: LandmarkSpec;
  mesh: THREE.Mesh;
  /** How this part moves; keeps the update loop a switch, not a zoo. */
  motion: "radar" | "beacon" | "flag" | "cable" | "beam" | "windsock" | "steam" | "lamps";
  /** Extra data per motion (e.g. the cable car's wire endpoints). */
  data?: { from?: THREE.Vector3; to?: THREE.Vector3; base?: number; material?: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial };
}

export class Landmarks {
  /** Animated meshes live here; static geometry went into the merge bag. */
  readonly group = new THREE.Group();
  private readonly parts: DynamicPart[] = [];
  private readonly specs = LANDMARKS;
  private readonly baseMaterials: THREE.Material[] = [];
  time = 0;
  /** Parts animated on the last frame (LOD-gated), for the perf overlay/soak. */
  animated = 0;
  /** Static geometry accounting, filled while building. */
  readonly stats: LandmarkStats = {
    staticMaterials: 0,
    staticTriangles: 0,
    dynamicMeshes: 0,
    dynamicTriangles: 0,
  };

  private readonly builder: SceneBuilder;
  /** The builder every piece is written through — counts what it merges. */
  private readonly sink: SceneBuilder;
  private readonly yAt: YAt;
  private readonly building = new Set<THREE.Material>();
  private triangles = 0;

  constructor(builder: SceneBuilder, yAt: YAt = () => 0) {
    this.builder = builder;
    this.yAt = yAt;
    this.sink = this.countingSink(builder);
    this.group.name = "landmarks";
    this.buildAll();
    this.stats.staticMaterials = this.building.size;
    this.stats.staticTriangles = this.triangles;
    for (const part of this.parts) {
      this.group.add(part.mesh);
      const geo = part.mesh.geometry;
      const tri = geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3;
      this.stats.dynamicTriangles += tri;
    }
    this.stats.dynamicMeshes = this.parts.length;
  }

  /** Material from the shared surface library, counted for the budget report. */
  private mat(name: SurfaceName, scale = 1, tint?: number): THREE.Material {
    const material = this.builder.material(name, scale, tint);
    if (!this.building.has(material)) this.building.add(material);
    return material;
  }

  private kit(): Kit {
    return { b: this.sink, y: this.yAt };
  }

  /**
   * A pass-through builder that records the triangle count.
   *
   * Everything — including the helpers in this file that call `box` directly —
   * goes through it, so `stats.staticTriangles` is the true merge cost rather
   * than a number only some builders remember to add. No GPU, no merge.
   */
  private countingSink(b: SceneBuilder): SceneBuilder {
    const tri = (g: THREE.BufferGeometry): number =>
      g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    return {
      box: (material, x, y, z, w, h, d, ry, collide, tag) => {
        this.triangles += 12;
        b.box(material, x, y, z, w, h, d, ry, collide, tag);
      },
      add: (material, geometry) => {
        this.triangles += tri(geometry);
        b.add(material, geometry);
      },
      collider: (minX, minY, minZ, maxX, maxY, maxZ, tag) =>
        b.collider(minX, minY, minZ, maxX, maxY, maxZ, tag),
      material: (name, scale, tint) => b.material(name, scale, tint),
    };
  }

  /** Counts triangles pushed into the merge bag without touching the renderer. */
  private addCounted(mat: THREE.Material, geo: THREE.BufferGeometry): void {
    this.sink.add(mat, geo);
  }

  private owned<T extends THREE.Material>(material: T): T {
    this.baseMaterials.push(material);
    return material;
  }

  private part(spec: LandmarkSpec, mesh: THREE.Mesh, motion: DynamicPart["motion"], data?: DynamicPart["data"]): void {
    mesh.name = `landmark-${spec.id}-${motion}`;
    mesh.castShadow = motion !== "steam" && motion !== "beam";
    mesh.receiveShadow = false;
    mesh.matrixAutoUpdate = true;
    mesh.visible = true;
    this.parts.push({ spec, mesh, motion, data });
  }

  // ----------------------------------------------------------
  // build
  // ----------------------------------------------------------

  private buildAll(): void {
    this.buildDowntown();
    this.buildPort();
    this.buildBase();
    this.buildBunker();
    this.buildWaterTower();
    this.buildAirport();
    this.buildLookout();
    this.buildCableCar();
    this.buildRadarStation();
    this.buildLighthouse();
  }

  /** DOWNTOWN — the twin towers, a beacon you can see from the water. */
  private buildDowntown(): void {
    const spec = landmarkById("downtown");
    const k = this.kit();
    const concrete = this.mat("concrete");
    const dark = this.mat("concreteDark");
    const glass = this.mat("glass");
    const metal = this.mat("metalDark");
    const base = this.yAt(spec.x, spec.z);

    // Two slabs, offset so the pair reads as a gate from every approach.
    const towers: [number, number, number, number][] = [
      [-14, -8, 22, 96],
      [16, 10, 19, 84],
    ];
    towers.forEach(([dx, dz, w, h], index) => {
      const x = spec.x + dx;
      const z = spec.z + dz;
      const y = this.yAt(x, z);
      // Podium, shaft, crown, antenna.
      this.addCounted(concrete, new THREE.BoxGeometry(w + 12, 7, w + 12).translate(x, y + 3.5, z));
      this.builder.collider(x - (w + 12) / 2, y, z - (w + 12) / 2, x + (w + 12) / 2, y + 7, z + (w + 12) / 2, "landmark");
      this.addCounted(concrete, new THREE.BoxGeometry(w, h, w).translate(x, y + 7 + h / 2, z));
      this.builder.collider(x - w / 2, y + 7, z - w / 2, x + w / 2, y + 7 + h, z + w / 2, "landmark");
      // Glazed band every 9 m: four thin panes per level, merged.
      for (let level = 8; level < h - 4; level += 9) {
        const band = new THREE.BoxGeometry(w + 0.3, 2.4, w + 0.3);
        band.translate(x, y + 7 + level, z);
        this.addCounted(glass, band);
      }
      // Crown + parapet so the roof is a silhouette, not a razor edge.
      this.addCounted(dark, new THREE.BoxGeometry(w + 2, 3, w + 2).translate(x, y + 7 + h + 1.5, z));
      this.addCounted(metal, new THREE.BoxGeometry(w * 0.4, 1.2, w * 0.4).translate(x, y + 7 + h + 3.6, z));
      const topY = y + 7 + h + 4;
      mast(k, metal, x, topY, z, index === 0 ? 16 : 11, 0.34);
      if (index === 0) {
        // The beacon itself: its own mesh so the pulse does not relight the city.
        const mat = this.owned(new THREE.MeshStandardMaterial({
          color: 0x331a06,
          emissive: 0xff5522,
          emissiveIntensity: 1,
          roughness: 0.5,
        }));
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.85, 10, 8), mat);
        mesh.position.set(x, topY + 16.4, z);
        this.part(spec, mesh, "beacon", { material: mat, base: topY + 16.4 });
      }
    });
    // Sky bridge between the two, so the pair reads as one landmark.
    const bridgeY = base + 7 + 58;
    this.addCounted(metal, new THREE.BoxGeometry(26, 2.6, 5).translate(spec.x + 1, bridgeY, spec.z + 1));
  }

  /** INDUSTRIAL PORT — two gantry cranes, booms out over the water. */
  private buildPort(): void {
    const spec = landmarkById("port");
    const steel = this.mat("steel");
    const rust = this.mat("steelRust");
    const painted = this.mat("metalPainted", 1, 0xb0762c);

    const cranes: [number, number][] = [
      [spec.x - 34, spec.z - 26],
      [spec.x + 6, spec.z - 26],
    ];
    for (const [cx, cz] of cranes) {
      const y = this.yAt(cx, cz);
      // Two portal legs + top beam.
      for (const dx of [-9, 9]) {
        this.addCounted(steel, new THREE.BoxGeometry(1.6, 30, 1.6).translate(cx + dx, y + 15, cz));
        this.builder.collider(cx + dx - 0.8, y, cz - 0.8, cx + dx + 0.8, y + 30, cz + 0.8, "landmark");
      }
      for (const dz of [-6, 6]) {
        this.addCounted(steel, new THREE.BoxGeometry(19, 1.3, 1.3).translate(cx, y + 30, cz + dz));
      }
      // Boom over the quay (east) with a lattice under it.
      this.addCounted(painted, new THREE.BoxGeometry(54, 1.8, 3.2).translate(cx + 18, y + 33.5, cz));
      for (let i = 0; i < 9; i += 1) {
        const bx = cx + 2 + i * 5.4;
        this.addCounted(steel, new THREE.BoxGeometry(0.7, 6, 0.7).translate(bx, y + 30.4, cz));
      }
      // Machine house, cab and hook block.
      this.addCounted(rust, new THREE.BoxGeometry(9, 6, 7).translate(cx - 6, y + 33, cz));
      this.addCounted(steel, new THREE.BoxGeometry(3.4, 3.4, 3.4).translate(cx + 12, y + 31.5, cz + 0));
      this.addCounted(rust, new THREE.BoxGeometry(2.4, 2.2, 2.4).translate(cx + 34, y + 20, cz));
      this.addCounted(steel, new THREE.BoxGeometry(0.3, 12, 0.3).translate(cx + 34, y + 26.5, cz));
      // Truss diagonals: 8 thin boxes, cheap and structural.
      for (let i = 0; i < 8; i += 1) {
        const diag = new THREE.BoxGeometry(0.35, 5.2, 0.35);
        diag.rotateZ(i % 2 === 0 ? 0.7 : -0.7);
        diag.translate(cx + 4 + i * 6, y + 31.4, cz + (i % 2 === 0 ? 1.2 : -1.2));
        this.addCounted(steel, diag);
      }
    }
    // Quay edge wall, so the cranes stand on something.
    const qy = this.yAt(spec.x, spec.z);
    this.addCounted(this.mat("concreteDark"), new THREE.BoxGeometry(120, 2.2, 4).translate(spec.x + 10, qy + 1, spec.z - 40));
  }

  /** MILITARY BASE — parade ground, rotating radar and a flag that fills. */
  private buildBase(): void {
    const spec = landmarkById("base");
    const k = this.kit();
    const asphalt = this.mat("asphalt");
    const camo = this.mat("camo", 1.6, 0x8f9a78);
    const metal = this.mat("metalDark");
    const sandbag = this.mat("sandbag");
    const centre = { x: spec.x + 6, z: spec.z };
    const y = this.yAt(centre.x, centre.z);

    // Parade ground: a painted slab, marked with a centre stripe.
    this.addCounted(asphalt, new THREE.BoxGeometry(62, 0.3, 44).translate(centre.x, y + 0.16, centre.z));
    for (const off of [-14, -7, 7, 14]) {
      this.addCounted(camo, new THREE.BoxGeometry(54, 0.12, 0.7).translate(centre.x, y + 0.34, centre.z + off));
    }
    // Barracks row along the north edge.
    for (let i = 0; i < 3; i += 1) {
      const bx = centre.x - 22 + i * 22;
      const bz = centre.z - 26;
      const by = this.yAt(bx, bz);
      this.addCounted(camo, new THREE.BoxGeometry(16, 5.2, 9).translate(bx, by + 2.6, bz));
      this.addCounted(metal, new THREE.BoxGeometry(17, 0.8, 10).translate(bx, by + 5.8, bz));
      this.builder.collider(bx - 8, by, bz - 4.5, bx + 8, by + 5.6, bz + 4.5, "landmark");
    }
    // Sandbag wall at the south edge (cover, and a legible low band).
    for (let i = 0; i < 10; i += 1) {
      this.addCounted(sandbag, new THREE.BoxGeometry(5.6, 1.3, 1.6).translate(centre.x - 27 + i * 6, y + 0.9, centre.z + 22));
    }
    // Radar tower: the turntable, the dish and its moving shadow.
    const rx = centre.x + 24;
    const rz = centre.z + 16;
    const ry = this.yAt(rx, rz);
    mast(k, metal, rx, ry, rz, 14, 0.5);
    const dish = new THREE.CylinderGeometry(5.4, 5.4, 0.5, 16, 1, false, 0, Math.PI);
    dish.rotateX(-Math.PI / 2);
    dish.rotateZ(0.3);
    const dishMesh = new THREE.Mesh(
      dish,
      this.owned(new THREE.MeshStandardMaterial({ color: 0x9aa2a4, roughness: 0.62, metalness: 0.35 })),
    );
    dishMesh.position.set(rx, ry + 14.6, rz);
    this.part(spec, dishMesh, "radar", { base: ry + 14.6 });
    // Flag pole + cloth.
    const fx = centre.x - 24;
    const fz = centre.z + 14;
    const fy = this.yAt(fx, fz);
    mast(k, metal, fx, fy, fz, 16, 0.22);
    const cloth = new THREE.PlaneGeometry(7, 4, 6, 1);
    const flagMesh = new THREE.Mesh(
      cloth,
      this.owned(new THREE.MeshStandardMaterial({
        color: 0xb8443a,
        roughness: 0.86,
        metalness: 0,
        side: THREE.DoubleSide,
      })),
    );
    flagMesh.position.set(fx + 3.6, fy + 13.6, fz);
    this.part(spec, flagMesh, "flag", { base: fy + 13.6 });
  }

  /** BUNKER 07 — blast door, steam vents, flickering emergency lamps. */
  private buildBunker(): void {
    const spec = landmarkById("bunker");
    const k = this.kit();
    const concrete = this.mat("concreteDark");
    const metal = this.mat("metalDark");
    const rust = this.mat("steelRust");
    // The pit and its ramp already exist in `world.ts`, so the landmark is the
    // *gate*: it stands at the ramp mouth (x = -256, just east of the ramp's
    // -262 cut) and faces the approach. Putting it on the POI centre would have
    // walled off the bunker interior the 5B loot spawns live in.
    const x = spec.x + 44;
    const z = spec.z;
    const y = this.yAt(x, z);

    // Portal: two jambs, a heavy lintel, and the door leaf between them.
    this.addCounted(concrete, new THREE.BoxGeometry(6, 7, 1.8).translate(x, y + 3.5, z - 6));
    this.addCounted(concrete, new THREE.BoxGeometry(6, 7, 1.8).translate(x, y + 3.5, z + 6));
    this.addCounted(concrete, new THREE.BoxGeometry(7, 1.6, 13).translate(x, y + 6.8, z));
    this.builder.collider(x - 3.5, y, z - 7, x + 3.5, y + 7.6, z + 7, "landmark");
    // The blast door leaf + its hinge ribs (5H makes this interactive).
    this.addCounted(rust, new THREE.BoxGeometry(0.5, 5.6, 7.6).translate(x + 0.3, y + 2.9, z));
    for (let i = 0; i < 5; i += 1) {
      this.addCounted(metal, new THREE.BoxGeometry(0.7, 5.4, 0.35).translate(x + 0.62, y + 2.9, z - 3 + i * 1.5));
    }
    // Vent stacks: three pipes on the pit roof, each with a lip.
    for (let i = 0; i < 3; i += 1) {
      const vx = x - 12 - i * 4;
      const vz = z - 4;
      const vy = this.yAt(vx, vz);
      column(k, rust, vx, vy, vz, 0.55, 4.4, 8, false);
      this.addCounted(metal, new THREE.CylinderGeometry(0.78, 0.7, 0.4, 10).translate(vx, vy + 4.5, vz));
    }
    // Steam: one instanced puff plane, alpha capped by `steamAlpha`.
    const steamMat = this.owned(new THREE.MeshBasicMaterial({
      color: 0xd8dcd6,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    }));
    const steamGeo = new THREE.PlaneGeometry(2.4, 2.4);
    const steam = new THREE.InstancedMesh(steamGeo, steamMat, 3);
    steam.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    steam.frustumCulled = false;
    steam.position.set(x - 16, this.yAt(x - 16, z - 4), z - 4);
    this.part(spec, steam as unknown as THREE.Mesh, "steam", { material: steamMat });
    // Emergency lamps on the portal face: one merged mesh, one flicker value.
    const lampMat = this.owned(new THREE.MeshStandardMaterial({
      color: 0x2a1c10,
      emissive: 0xff7a2a,
      emissiveIntensity: 0.9,
      roughness: 0.6,
    }));
    const lampGeo = new THREE.BoxGeometry(0.5, 0.5, 0.26);
    const lamps = new THREE.InstancedMesh(lampGeo, lampMat, 4);
    const dummy = new THREE.Object3D();
    const spots: [number, number, number][] = [
      [x + 0.8, y + 5.6, z - 4.6],
      [x + 0.8, y + 5.6, z + 4.6],
      [x + 0.8, y + 1.2, z - 4.6],
      [x + 0.8, y + 1.2, z + 4.6],
    ];
    spots.forEach(([lx, ly, lz], i) => {
      dummy.position.set(lx, ly, lz);
      dummy.updateMatrix();
      lamps.setMatrixAt(i, dummy.matrix);
    });
    lamps.instanceMatrix.needsUpdate = true;
    this.part(spec, lamps as unknown as THREE.Mesh, "lamps", { material: lampMat });
  }

  /** HILLSIDE HOMES — the water tower on splayed legs. */
  private buildWaterTower(): void {
    const spec = landmarkById("water-tower");
    const k = this.kit();
    const steel = this.mat("steel");
    const rust = this.mat("steelRust");
    const x = spec.x + 30;
    const z = spec.z - 40;
    const y = this.yAt(x, z);
    braceFrame(k, steel, x, y, z, 6.4, 2.2, 22);
    // Tank: a cylinder with a conical cap and a service ring.
    this.addCounted(rust, new THREE.CylinderGeometry(6.2, 6.2, 7.4, 14).translate(x, y + 25.7, z));
    this.addCounted(steel, new THREE.ConeGeometry(6.6, 2.6, 14).translate(x, y + 30.7, z));
    this.addCounted(steel, new THREE.CylinderGeometry(6.5, 6.5, 0.5, 14).translate(x, y + 21.8, z));
    this.builder.collider(x - 6.4, y, z - 6.4, x + 6.4, y + 32, z + 6.4, "landmark");
    // Ladder cage up one leg.
    for (let i = 0; i < 11; i += 1) {
      this.addCounted(steel, new THREE.BoxGeometry(1.1, 0.12, 0.12).translate(x - 5.6, y + 2 + i * 2, z - 5.6));
    }
    // The town's water main running downhill, so the tower belongs to the hill.
    this.addCounted(rust, new THREE.BoxGeometry(0.7, 0.7, 34).translate(x, y + 0.6, z + 20));
  }

  /** AIRPORT — control tower, beacon, runway lights, windsock. */
  private buildAirport(): void {
    const spec = landmarkById("airport");
    const k = this.kit();
    const concrete = this.mat("concrete");
    const glass = this.mat("glass");
    const metal = this.mat("metalDark");
    const paint = this.mat("metalPainted", 1, 0xc8ccd0);
    const lamp = this.mat("lampGlass");
    const tx = spec.x - 96;
    const tz = spec.z - 18;
    const y = this.yAt(tx, tz);

    // Shaft, flared cab, roof mast.
    this.addCounted(concrete, new THREE.BoxGeometry(9, 34, 9).translate(tx, y + 17, tz));
    this.builder.collider(tx - 4.5, y, tz - 4.5, tx + 4.5, y + 34, tz + 4.5, "landmark");
    this.addCounted(glass, new THREE.CylinderGeometry(7.4, 5.4, 5.4, 12).translate(tx, y + 36.7, tz));
    this.addCounted(metal, new THREE.CylinderGeometry(7.8, 7.8, 0.8, 12).translate(tx, y + 39.8, tz));
    mast(k, paint, tx, y + 40.2, tz, 6, 0.24);
    const beaconMat = this.owned(new THREE.MeshStandardMaterial({
      color: 0x2a2a22,
      emissive: 0xd9f4ff,
      emissiveIntensity: 1,
      roughness: 0.4,
    }));
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.7, 10, 8), beaconMat);
    beacon.position.set(tx, y + 46.4, tz);
    this.part(spec, beacon, "beacon", { material: beaconMat, base: y + 46.4 });

    // Approach light bars beyond each threshold (the runway's own edge lights
    // are already drawn by `world.ts`; these are the ones you see from 500 m).
    lightRun(k, lamp, spec.x - 136, spec.z - 10, 5, 6);
    lightRun(k, lamp, spec.x - 136, spec.z + 10, 5, 6);
    lightRun(k, lamp, spec.x + 136, spec.z - 10, 5, 6);
    lightRun(k, lamp, spec.x + 136, spec.z + 10, 5, 6);
    // Windsock: mast + a tapered cone that flutters with the weather.
    const wx = spec.x - 120;
    const wz = spec.z - 52;
    const wy = this.yAt(wx, wz);
    mast(k, paint, wx, wy, wz, 8, 0.18);
    const sockMat = this.owned(new THREE.MeshStandardMaterial({
      color: 0xd9663a,
      roughness: 0.8,
      metalness: 0,
      side: THREE.DoubleSide,
    }));
    const sock = new THREE.Mesh(new THREE.ConeGeometry(0.85, 4.4, 8, 1, true), sockMat);
    sock.rotation.z = -Math.PI / 2;
    sock.position.set(wx + 2.4, wy + 7.6, wz);
    this.part(spec, sock, "windsock", { material: sockMat });
  }

  /** PINE FOREST — the fire lookout above the canopy. */
  private buildLookout(): void {
    const spec = landmarkById("lookout");
    const k = this.kit();
    const wood = this.mat("wood");
    const paint = this.mat("metalPainted", 1, 0x6b6f5e);
    const glass = this.mat("glass");
    const x = spec.x + 46;
    const z = spec.z + 52;
    const y = this.yAt(x, z);
    braceFrame(k, paint, x, y, z, 3.6, 1.6, 20);
    // Deck, cab, roof, railing and the ladder.
    this.addCounted(wood, new THREE.BoxGeometry(8, 0.5, 8).translate(x, y + 20.2, z));
    this.addCounted(wood, new THREE.BoxGeometry(6, 3, 6).translate(x, y + 22, z));
    this.addCounted(glass, new THREE.BoxGeometry(6.26, 1.9, 6.26).translate(x, y + 22.4, z));
    this.addCounted(paint, new THREE.ConeGeometry(5.4, 2.2, 4).translate(x, y + 24.7, z));
    for (const [dx, dz] of [[-3.9, -3.9], [3.9, -3.9], [-3.9, 3.9], [3.9, 3.9]] as const) {
      this.addCounted(paint, new THREE.BoxGeometry(0.18, 1.3, 0.18).translate(x + dx, y + 21, z + dz));
    }
    for (let i = 0; i < 10; i += 1) {
      this.addCounted(paint, new THREE.BoxGeometry(0.7, 0.1, 0.1).translate(x + 3.4, y + 2 + i * 1.9, z + 3.4));
    }
    // Antenna + a heliograph mirror, the two things that catch the sun.
    mast(k, paint, x + 2.2, y + 25, z - 2.2, 4, 0.09);
    this.addCounted(glass, new THREE.BoxGeometry(0.9, 0.9, 0.12).translate(x - 1.4, y + 25.6, z + 1.2));
  }

  /** VERDANSK HEIGHTS — pylons with a car moving along the wire. */
  private buildCableCar(): void {
    const spec = landmarkById("cable-car");
    const k = this.kit();
    const steel = this.mat("steel");
    const paint = this.mat("metalPainted", 1, 0x8d4a3c);
    const metal = this.mat("metalDark");
    const span = 128;
    const pillars: [number, number, number][] = [
      [spec.x - span / 2, spec.z, 26],
      [spec.x + span / 2, spec.z, 20],
    ];
    const tops: THREE.Vector3[] = [];
    for (const [px, pz, h] of pillars) {
      const py = this.yAt(px, pz);
      // Lattice pylon: four legs to a point, cross-braced, with a crossarm.
      braceFrame(k, steel, px, py, pz, 4.4, 1.2, h);
      this.addCounted(paint, new THREE.BoxGeometry(9, 0.7, 0.9).translate(px, py + h - 0.4, pz));
      this.addCounted(metal, new THREE.BoxGeometry(1.2, 0.9, 1.2).translate(px, py + h + 0.5, pz));
      tops.push(new THREE.Vector3(px, py + h + 1.1, pz));
    }
    // The wire itself: a thin box between the two crossarms (always visible).
    const [from, to] = tops;
    const length = from.distanceTo(to);
    const wire = new THREE.BoxGeometry(length, 0.12, 0.12);
    wire.rotateZ(Math.atan2(to.y - from.y, to.x - from.x));
    wire.translate((from.x + to.x) / 2, (from.y + to.y) / 2, from.z);
    this.addCounted(metal, wire);
    // Station huts at both ends.
    for (const [px, pz] of [[spec.x - 88, spec.z + 10], [spec.x + 88, spec.z - 10]] as const) {
      const py = this.yAt(px, pz);
      this.addCounted(paint, new THREE.BoxGeometry(10, 4.4, 7).translate(px, py + 2.2, pz));
      this.addCounted(metal, new THREE.BoxGeometry(11, 0.5, 8).translate(px, py + 4.6, pz));
      this.builder.collider(px - 5, py, pz - 3.5, px + 5, py + 4.4, pz + 3.5, "landmark");
    }
    // The car: a cabin with a roof rail and a hanger arm.
    const cabin = new THREE.Group();
    const body = new THREE.BoxGeometry(4.6, 2.8, 3.2);
    const roof = new THREE.BoxGeometry(5, 0.3, 3.6).translate(0, 1.55, 0);
    const hanger = new THREE.BoxGeometry(0.4, 2.4, 0.4).translate(0, 2.8, 0);
    const merged = new THREE.BufferGeometry();
    const parts = [body, roof, hanger].map((g) => (g.index ? g.toNonIndexed() : g));
    const positions: number[] = [];
    for (const g of parts) {
      const arr = g.attributes.position.array;
      for (let i = 0; i < arr.length; i += 1) positions.push(arr[i] as number);
      g.dispose();
    }
    merged.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    merged.computeVertexNormals();
    const carMesh = new THREE.Mesh(
      merged,
      this.owned(new THREE.MeshStandardMaterial({ color: 0xb4472f, roughness: 0.72, metalness: 0.2 })),
    );
    carMesh.position.copy(from);
    cabin.add(carMesh);
    this.part(spec, carMesh, "cable", { from: from.clone(), to: to.clone() });
  }

  /** RADAR STATION — the big dish on its turntable. */
  private buildRadarStation(): void {
    const spec = landmarkById("radar");
    const concrete = this.mat("concreteDark");
    const steel = this.mat("steel");
    const metal = this.mat("metalDark");
    // `world.ts` already has a small static dish on the POI centre
    // (`buildRadar`); this is the big sweeping one, on its own bunker beside it.
    const x = spec.x + 30;
    const z = spec.z + 18;
    const y = this.yAt(x, z);
    // Bunker base + turntable ring + gantry legs.
    this.addCounted(concrete, new THREE.BoxGeometry(26, 5, 22).translate(x, y + 2.5, z));
    this.builder.collider(x - 13, y, z - 11, x + 13, y + 5, z + 11, "landmark");
    this.addCounted(metal, new THREE.CylinderGeometry(6.2, 6.6, 1.2, 16).translate(x, y + 5.6, z));
    for (const [dx, dz] of [[-4, -3], [4, -3], [-4, 3], [4, 3]] as const) {
      this.addCounted(steel, new THREE.BoxGeometry(0.7, 8, 0.7).translate(x + dx, y + 10, z + dz));
    }
    // The dish: a half-cylinder shell, tilted, cast shadow = the sweep.
    const shell = new THREE.CylinderGeometry(9.4, 9.4, 0.8, 28, 1, false, 0, Math.PI);
    shell.rotateX(-Math.PI / 2);
    const dish = new THREE.Mesh(
      shell,
      this.owned(new THREE.MeshStandardMaterial({
        color: 0xb9bfc0,
        roughness: 0.58,
        metalness: 0.42,
        side: THREE.DoubleSide,
      })),
    );
    dish.position.set(x, y + 15.2, z);
    this.part(spec, dish, "radar", { base: y + 15.2 });
    // Feed horn on a tripod, in front of the dish.
    this.addCounted(metal, new THREE.BoxGeometry(0.5, 6, 0.5).translate(x, y + 12, z + 3.4));
    this.addCounted(metal, new THREE.BoxGeometry(1.4, 1.4, 1.4).translate(x, y + 15.4, z + 5));
  }

  /** LIGHTHOUSE POINT — the tower, the beam and the keeper's cottage. */
  private buildLighthouse(): void {
    const spec = landmarkById("lighthouse");
    const paint = this.mat("concrete", 1.2, 0xe4e2da);
    const brick = this.mat("brick");
    const metal = this.mat("metalDark");
    const glass = this.mat("glass");
    const x = spec.x + 14;
    const z = spec.z - 16;
    const y = this.yAt(x, z);
    // Tapered tower: stacked drums, banded so the silhouette reads at 500 m.
    let baseY = y;
    for (let i = 0; i < 6; i += 1) {
      const r = 4.2 - i * 0.36;
      const h = 5.2;
      this.addCounted(i % 2 === 0 ? paint : brick, new THREE.CylinderGeometry(r, r + 0.18, h, 14).translate(x, baseY + h / 2, z));
      baseY += h;
    }
    this.builder.collider(x - 4, y, z - 4, x + 4, baseY, z + 4, "landmark");
    // Gallery, lantern room and roof.
    this.addCounted(metal, new THREE.CylinderGeometry(4.6, 4.6, 0.5, 14).translate(x, baseY + 0.25, z));
    this.addCounted(glass, new THREE.CylinderGeometry(3.1, 3.1, 3.4, 12).translate(x, baseY + 2.2, z));
    this.addCounted(metal, new THREE.ConeGeometry(3.8, 2.4, 12).translate(x, baseY + 5.1, z));
    // The beam: a long cone, alpha-blended (never additive — see lighting.ts).
    const beamMat = this.owned(new THREE.MeshBasicMaterial({
      color: 0xdfe9ef,
      transparent: true,
      opacity: 0.1,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    }));
    const beamGeo = new THREE.ConeGeometry(7.5, 90, 10, 1, true);
    beamGeo.rotateZ(Math.PI / 2);
    beamGeo.translate(45, 0, 0);
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(x, baseY + 2.4, z);
    beam.rotation.z = 0;
    this.part(spec, beam, "beam", { material: beamMat });
    // Keeper's cottage.
    const cx = x - 26;
    const cz = z + 18;
    const cy = this.yAt(cx, cz);
    this.addCounted(paint, new THREE.BoxGeometry(14, 5, 9).translate(cx, cy + 2.5, cz));
    this.addCounted(brick, new THREE.ConeGeometry(9.4, 3.4, 4).translate(cx, cy + 6.7, cz));
    this.addCounted(metal, new THREE.BoxGeometry(0.8, 3, 0.8).translate(cx + 4, cy + 8.4, cz - 2));
    this.builder.collider(cx - 7, cy, cz - 4.5, cx + 7, cy + 5, cz + 4.5, "landmark");
  }

  // ----------------------------------------------------------
  // per-frame update (LOD gated)
  // ----------------------------------------------------------

  /** Advances the animated parts that are within their animation range. */
  update(dt: number, camera: THREE.Vector3): number {
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    this.time += step;
    const t = this.time;
    let animated = 0;
    for (const part of this.parts) {
      const distance = Math.hypot(camera.x - part.spec.x, camera.z - part.spec.z);
      const lod = landmarkLod(distance, part.spec.animationRange);
      part.mesh.visible = lod > 0;
      if (lod <= 0) continue;
      animated += 1;
      switch (part.motion) {
        case "radar":
          part.mesh.rotation.y = radarSpin(t) * (part.spec.id === "radar" ? -1 : 1);
          break;
        case "beacon": {
          const pulse = beaconPulse(t);
          const mat = part.data?.material;
          if (mat instanceof THREE.MeshStandardMaterial) mat.emissiveIntensity = 0.35 + pulse * 1.8;
          break;
        }
        case "flag":
          part.mesh.rotation.y = Math.sin(t * 1.7) * 0.35;
          part.mesh.scale.z = 0.55 + flagFill(t, 0.7) * 0.45;
          part.mesh.rotation.x = Math.sin(t * 3.3) * 0.06;
          break;
        case "windsock": {
          const fill = flagFill(t, 0.85);
          part.mesh.rotation.z = -Math.PI / 2 + (1 - fill) * 0.55;
          part.mesh.rotation.y = Math.sin(t * 4.4) * 0.12;
          break;
        }
        case "cable": {
          const from = part.data?.from;
          const to = part.data?.to;
          if (from !== undefined && to !== undefined) {
            const p = cableCarProgress(t);
            part.mesh.position.lerpVectors(from, to, p);
            part.mesh.rotation.z = Math.sin(t * 2.1) * 0.03;
          }
          break;
        }
        case "beam":
          part.mesh.rotation.y = beaconYaw(t);
          break;
        case "steam": {
          const mesh = part.mesh as THREE.InstancedMesh;
          const dummy = new THREE.Object3D();
          for (let i = 0; i < mesh.count; i += 1) {
            const p = steamPhase(t, i);
            dummy.position.set((i - 1) * 4 + Math.sin(t * 0.7 + i) * 0.3, 4.6 + p * 7, -4 + p * 1.4);
            const s = 0.4 + p * 1.5;
            dummy.scale.set(s, s, s);
            dummy.rotation.y = t * 0.4 + i;
            dummy.updateMatrix();
            mesh.setMatrixAt(i, dummy.matrix);
          }
          mesh.instanceMatrix.needsUpdate = true;
          break;
        }
        case "lamps": {
          const mat = part.data?.material;
          if (mat instanceof THREE.MeshStandardMaterial) {
            mat.emissiveIntensity = 0.25 + lampFlicker(t, 2.5) * 1.5;
          }
          break;
        }
      }
    }
    this.animated = animated;
    return animated;
  }

  /** Releases every animated mesh and the materials this set owns. */
  dispose(): void {
    for (const part of this.parts) {
      part.mesh.geometry.dispose();
      if (part.mesh instanceof THREE.InstancedMesh) part.mesh.dispose();
      const mat = (part.mesh as THREE.Mesh).material;
      const list = Array.isArray(mat) ? mat : [mat];
      for (const entry of list) entry.dispose();
    }
    for (const material of this.baseMaterials) material.dispose();
    this.baseMaterials.length = 0;
    this.parts.length = 0;
    this.group.clear();
    this.group.removeFromParent();
  }
}
