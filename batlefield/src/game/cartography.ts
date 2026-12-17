// ============================================================
// CARTOGRAPHY — contours, footprints and named sub-areas (task 5H)
// ============================================================
//
// The tactical map was a screenshot with zone rings on it. A shooter's map has
// to answer three questions the rings never did: *how high is that?*, *what
// shape is that building?* and *what is that place called?*
//
// This module computes all three from data the world already has — the terrain
// height function and the collider list — and hands them to `Game.drawMap` as
// plain geometry. It is pure: no canvas, no three.js, so `pings.test.ts`
// asserts that the contour rings actually close, that every POI has a sub-area
// and that a footprint is inside the collider it came from.

import { clamp } from "./utils";
import { ISLAND_R } from "./world";

/** Contour interval in metres. 20 m gives nine readable rings on this island. */
export const CONTOUR_STEP = 20;

/** A polyline in map space, ready for `ctx.moveTo/lineTo`. */
export interface ContourLine {
  height: number;
  points: [number, number][];
  closed: boolean;
}

/**
 * Marching-squares contours at a fixed interval over a square height grid.
 *
 * `samples` is the grid resolution per axis; the default (72) is the resolution
 * the map is drawn at, and the result is cached by the caller because the
 * terrain never changes during a match. Only cells whose four corners straddle
 * the level produce segments, so a 20 m interval costs a few hundred points.
 */
export function contourLines(
  heightAt: (x: number, z: number) => number,
  mapSize: number,
  samples = 72,
  step = CONTOUR_STEP,
): ContourLine[] {
  const n = clamp(Math.floor(samples), 8, 256);
  const levels: number[] = [];
  let min = Infinity;
  let max = -Infinity;
  const grid: number[][] = [];
  for (let iz = 0; iz <= n; iz += 1) {
    const row: number[] = [];
    for (let ix = 0; ix <= n; ix += 1) {
      const x = (ix / n - 0.5) * mapSize;
      const z = (iz / n - 0.5) * mapSize;
      const h = heightAt(x, z);
      row.push(h);
      if (h < min) min = h;
      if (h > max) max = h;
    }
    grid.push(row);
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  // `|| 0` normalises a -0 (from `Math.ceil(-0)`) into a plain 0, so a
  // sea-level contour cannot fail an `Object.is` comparison downstream.
  const first = Math.ceil(min / step) * step || 0;
  for (let level = first; level <= max; level += step) levels.push(level);

  const out: ContourLine[] = [];
  for (const level of levels) {
    const points: [number, number][] = [];
    for (let iz = 0; iz < n; iz += 1) {
      for (let ix = 0; ix < n; ix += 1) {
        const h00 = grid[iz][ix];
        const h10 = grid[iz][ix + 1];
        const h01 = grid[iz + 1][ix];
        const h11 = grid[iz + 1][ix + 1];
        const cross: [number, number][] = [];
        const lerpX = (a: number, b: number, t: number): number => a + (b - a) * t;
        const x0 = (ix / n - 0.5) * mapSize;
        const x1 = ((ix + 1) / n - 0.5) * mapSize;
        const z0 = (iz / n - 0.5) * mapSize;
        const z1 = ((iz + 1) / n - 0.5) * mapSize;
        if ((h00 < level) !== (h10 < level)) cross.push([lerpX(x0, x1, (level - h00) / (h10 - h00)), z0]);
        if ((h10 < level) !== (h11 < level)) cross.push([x1, lerpX(z0, z1, (level - h10) / (h11 - h10))]);
        if ((h01 < level) !== (h11 < level)) cross.push([lerpX(x0, x1, (level - h01) / (h11 - h01)), z1]);
        if ((h00 < level) !== (h01 < level)) cross.push([x0, lerpX(z0, z1, (level - h00) / (h01 - h00))]);
        // Two crossings = one segment; four = an ambiguous saddle, drawn as the
        // two opposite pairs (a chevron is better than a hole in the map).
        if (cross.length >= 4) {
          points.push(cross[0], cross[1]);
          points.push(cross[2], cross[3]);
        } else if (cross.length >= 2) {
          points.push(cross[0], cross[1]);
        }
      }
    }
    if (points.length >= 2) out.push({ height: level, points, closed: false });
  }
  return out;
}

/** A building footprint in map space: a rectangle plus the collider it came from. */
export interface Footprint {
  x: number;
  z: number;
  w: number;
  d: number;
  /** Height of the structure (roof) in metres. */
  height: number;
}

/**
 * Turns collider boxes into footprints.
 *
 * Only boxes that are tall enough to be a building and small enough to be one
 * are kept: a terrain slab or a 4 m railing would otherwise fill the map with
 * rectangles. The colliders are the *authority* — a footprint on the map is a
 * place the player can actually reach and be blocked by.
 */
export function footprintsFrom(
  colliders: readonly { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }[],
  limit = 220,
): Footprint[] {
  const out: Footprint[] = [];
  for (const box of colliders) {
    if (out.length >= limit) break;
    const w = box.max.x - box.min.x;
    const d = box.max.z - box.min.z;
    const h = box.max.y - box.min.y;
    if (w < 2.5 || d < 2.5 || h < 3 || h > 140) continue;
    if (w > 140 || d > 140) continue;
    out.push({ x: (box.min.x + box.max.x) / 2, z: (box.min.z + box.max.z) / 2, w, d, height: h });
  }
  return out;
}

/** A named sub-area inside a POI (the brief's "named sub-areas"). */
export interface SubArea {
  name: string;
  x: number;
  z: number;
  /** Radius in metres: how much of the district the name owns. */
  radius: number;
}

/**
 * The map's vocabulary: districts plus the sub-areas a player actually calls
 * out ("twin towers", "the cranes", "parade ground"). Coordinates are world
 * space, matching `LANDMARKS`/`POIS` so the names land on the right geometry.
 */
export const SUB_AREAS: readonly SubArea[] = [
  { name: "TWIN TOWERS", x: -250, z: -150, radius: 46 },
  { name: "MAIN STREET", x: -250, z: -60, radius: 40 },
  { name: "GANTRY CRANES", x: 260, z: -106, radius: 52 },
  { name: "CONTAINER YARD", x: 300, z: -40, radius: 46 },
  { name: "PARADE GROUND", x: -274, z: 260, radius: 40 },
  { name: "RADAR MAST", x: -256, z: 276, radius: 26 },
  { name: "BUNKER GATE", x: -256, z: 250, radius: 22 },
  { name: "BUNKER 07", x: -300, z: 250, radius: 24 },
  { name: "HILLSIDE HOMES", x: 0, z: 300, radius: 54 },
  { name: "WATER TOWER", x: 30, z: 260, radius: 30 },
  { name: "CONTROL TOWER", x: 254, z: 282, radius: 30 },
  { name: "RUNWAY", x: 350, z: 285, radius: 58 },
  { name: "PINE FOREST", x: 0, z: -320, radius: 60 },
  { name: "FIRE LOOKOUT", x: 46, z: -268, radius: 30 },
  { name: "CABLE CAR", x: 300, z: -350, radius: 46 },
  { name: "DISH PAD", x: -370, z: -302, radius: 30 },
  { name: "RADAR STATION", x: -400, z: -320, radius: 34 },
  { name: "LIGHTHOUSE", x: -486, z: 44, radius: 26 },
  { name: "KEEPER'S COTTAGE", x: -512, z: 62, radius: 20 },
];

/** The sub-area a point falls inside, smallest first (the most specific name). */
export function subAreaAt(x: number, z: number): SubArea | null {
  let best: SubArea | null = null;
  for (const area of SUB_AREAS) {
    const d = Math.hypot(x - area.x, z - area.z);
    if (d > area.radius) continue;
    if (best === null || area.radius < best.radius) best = area;
  }
  return best;
}

/** Labels worth drawing at a given zoom: the map has room for these only. */
export function visibleSubAreas(scale: number): readonly SubArea[] {
  const s = Number.isFinite(scale) ? scale : 1;
  const minRadius = s > 1.4 ? 20 : 30;
  return SUB_AREAS.filter((area) => area.radius >= minRadius);
}

/** True for a point on the island (the map draws ocean outside this). */
export function onIsland(x: number, z: number): boolean {
  return Math.hypot(x, z) <= ISLAND_R;
}
