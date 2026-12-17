// ============================================================
// STRUCTURES — architectural builders for the ten POIs
// ============================================================
//
// The districts used to be one box per building with flat window planes stuck
// on the front. These builders give a building a silhouette and depth: a
// cornice and parapet so the roof line is not a razor edge, recessed window
// bays with frames and sills, a bulkhead and HVAC plant on the roof, an antenna,
// a canopy and doors at street level, and fire-escape stairs on the tall ones.
//
// Everything is parametric and seeded so the map is identical every match, and
// every solid piece registers its own collider — cover that looks real is also
// cover the collision system agrees with.

import * as THREE from "three";
import type { SurfaceName } from "./materials";
import type { SceneBuilder } from "./props";
import { antennaMast, externalStair, hvacUnit, railing, streetLamp } from "./props";

export interface TowerSpec {
  x: number;
  z: number;
  y: number;
  w: number;
  d: number;
  h: number;
  wall: SurfaceName;
  seed: number;
  /** 0..1 from the caller's RNG, keeps variants deterministic. */
  roll: () => number;
}

/** Recessed window bay: frame, sill, header and a dark glazed panel. */
export function windowBay(
  b: SceneBuilder,
  x: number,
  y: number,
  z: number,
  ry: number,
  width: number,
  height: number,
): void {
  const frame = b.material("metalDark", 2.2);
  const glass = b.material("glass");
  const cos = Math.cos(ry);
  const sin = Math.sin(ry);
  const place = (mat: THREE.Material, lx: number, ly: number, lz: number, w: number, h: number, d: number) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    geo.rotateY(ry);
    geo.translate(x + lx * cos - lz * sin, y + ly, z + lx * sin + lz * cos);
    b.add(mat, geo);
  };
  // Glass sits 12 cm inside the wall so the frame reads as a recess.
  place(glass, 0, 0, -0.12, width - 0.16, height - 0.16, 0.04);
  place(frame, 0, height / 2, 0, width + 0.12, 0.1, 0.24);      // head
  place(frame, 0, -height / 2, 0, width + 0.16, 0.12, 0.32);    // sill
  place(frame, -width / 2, 0, 0, 0.1, height, 0.24);            // jambs
  place(frame, width / 2, 0, 0, 0.1, height, 0.24);
  place(frame, 0, 0, -0.02, 0.06, height - 0.1, 0.16);          // mullion
}

/** Multi-storey urban block. */
export function buildTower(b: SceneBuilder, spec: TowerSpec): void {
  const { x, z, y, w, d, h, wall, roll } = spec;
  const wallMat = b.material(wall, 1 + (w % 3) * 0.12);
  const trimMat = b.material("concreteDark", 1.4);
  const metalMat = b.material("metalDark", 1.8);

  // Mass. Slightly inset base plinth grounds the building.
  b.box(trimMat, x, y - 0.6, z, w + 0.9, 0.9, d + 0.9, 0, false);
  b.box(wallMat, x, y, z, w, h, d, 0, true, "building");

  // Corner pilasters.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.box(trimMat, x + sx * (w / 2 - 0.28), y + 0.6, z + sz * (d / 2 - 0.28), 0.56, h - 0.6, 0.56, 0, false);
    }
  }

  // Floor bands: a shallow ledge every storey, which is what stops a tall box
  // from reading as a single flat face.
  const storeys = Math.max(2, Math.floor(h / 3.6));
  for (let s = 1; s < storeys; s++) {
    const bandY = y + s * (h / storeys);
    b.box(trimMat, x, bandY, z, w + 0.3, 0.18, d + 0.3, 0, false);
  }

  // Cornice + parapet.
  b.box(trimMat, x, y + h - 0.4, z, w + 0.7, 0.45, d + 0.7, 0, false);
  const parapetH = 0.85;
  const py = y + h + 0.05;
  b.box(trimMat, x, py, z - d / 2 + 0.2, w, parapetH, 0.4, 0, true);
  b.box(trimMat, x, py, z + d / 2 - 0.2, w, parapetH, 0.4, 0, true);
  b.box(trimMat, x - w / 2 + 0.2, py, z, 0.4, parapetH, d, 0, true);
  b.box(trimMat, x + w / 2 - 0.2, py, z, 0.4, parapetH, d, 0, true);

  // Window bays on the two street faces and the two flank faces.
  const colsZ = Math.max(2, Math.floor(w / 3.1));
  const colsX = Math.max(2, Math.floor(d / 3.1));
  for (let f = 0; f < storeys; f++) {
    const wy = y + 1.9 + f * (h / storeys);
    if (wy > y + h - 1.2) continue;
    for (let c = 0; c < colsZ; c++) {
      if (roll() < 0.18) continue;
      const wx = x - w / 2 + (c + 0.5) * (w / colsZ);
      windowBay(b, wx, wy, z + d / 2 + 0.01, 0, 1.5, 1.9);
      windowBay(b, wx, wy, z - d / 2 - 0.01, Math.PI, 1.5, 1.9);
    }
    for (let c = 0; c < colsX; c++) {
      if (roll() < 0.25) continue;
      const wz = z - d / 2 + (c + 0.5) * (d / colsX);
      windowBay(b, x + w / 2 + 0.01, wy, wz, Math.PI / 2, 1.5, 1.9);
      windowBay(b, x - w / 2 - 0.01, wy, wz, -Math.PI / 2, 1.5, 1.9);
    }
  }

  // Entrance: canopy, two doors, a sign band and two lamps.
  const doorZ = z + d / 2;
  b.box(trimMat, x, y + 2.55, doorZ + 0.5, Math.min(w * 0.55, 6), 0.25, 1.6, 0, false);
  b.box(b.material("glass"), x - 1.1, y + 0.05, doorZ + 0.06, 1.8, 2.5, 0.12, 0, false);
  b.box(b.material("glass"), x + 1.1, y + 0.05, doorZ + 0.06, 1.8, 2.5, 0.12, 0, false);
  b.box(metalMat, x, y + 2.62, doorZ + 0.1, Math.min(w * 0.55, 6), 0.16, 0.2, 0, false);

  // Roof plant.
  if (roll() < 0.75) hvacUnit(b, x + w * 0.22, py + parapetH, z + d * 0.1, 0, 2.2 + roll());
  if (roll() < 0.5) hvacUnit(b, x - w * 0.2, py + parapetH, z - d * 0.18, Math.PI / 2, 1.7);
  if (roll() < 0.6) antennaMast(b, x - w * 0.32, py + parapetH, z - d * 0.3, 5 + roll() * 4);
  // Stair bulkhead.
  b.box(wallMat, x + w * 0.18, py, z - d * 0.22, 3.2, 2.6, 2.6, 0, true);
  b.box(metalMat, x + w * 0.18, py + 2.6, z - d * 0.22, 3.5, 0.18, 2.9, 0, false);
  if (roll() < 0.5) streetLamp(b, x + w / 2 + 2.4, y, z + d / 2 + 2.4, Math.PI * 0.75, 6.5);

  if (h > 24 && roll() < 0.7) externalStair(b, x - w / 2 - 1.6, y, z - d * 0.2, 0, Math.min(h - 3, 14), 1.3);
}

export interface WarehouseSpec {
  x: number;
  z: number;
  y: number;
  w: number;
  d: number;
  h: number;
  roll: () => number;
}

/** Port warehouse: steel cladding, roof trusses, roller doors, clerestory. */
export function buildWarehouse(b: SceneBuilder, spec: WarehouseSpec): void {
  const { x, z, y, w, d, h, roll } = spec;
  const shell = b.material("steel", 1.6, 0x8d949a);
  const rust = b.material("steelRust", 1.2);
  const trim = b.material("metalDark", 1.8);

  const wallT = 0.5;
  // North and south walls with timber kick plate.
  b.box(shell, x, y - 0.3, z - d / 2 + wallT / 2, w, h, wallT, 0, true, "building");
  b.box(shell, x, y - 0.3, z + d / 2 - wallT / 2, w, h, wallT, 0, true, "building");
  // East and west walls leave a wide vehicle opening either side.
  for (const sx of [-1, 1]) {
    const openW = d * 0.42;
    b.box(shell, x + sx * (w / 2 - wallT / 2), y - 0.3, z - d / 2 + (d - openW) / 4 + 0.2, wallT, h, (d - openW) / 2, 0, true, "building");
    b.box(shell, x + sx * (w / 2 - wallT / 2), y - 0.3, z + d / 2 - (d - openW) / 4 - 0.2, wallT, h, (d - openW) / 2, 0, true, "building");
    // Header beam above the opening.
    b.box(trim, x + sx * (w / 2 - wallT / 2), y + h - 1.1, z, wallT + 0.2, 1.1, openW, 0, false);
    // Roller door rolled up under the header.
    const roller = new THREE.CylinderGeometry(0.3, 0.3, openW, 10);
    roller.rotateX(Math.PI / 2);
    roller.translate(x + sx * (w / 2 - wallT / 2), y + h - 1.3, z);
    b.add(rust, roller);
  }
  // Roof deck with parapet and trusses underneath.
  b.box(trim, x, y + h - 0.4, z, w + 1, 0.7, d + 1, 0, true);
  for (let i = 0; i < 5; i++) {
    const tz = z - d / 2 + (i + 0.5) * (d / 5);
    const truss = new THREE.BoxGeometry(w - 1, 0.22, 0.22);
    truss.translate(x, y + h - 1.1, tz);
    b.add(trim, truss);
  }
  // Clerestory strip windows just under the eaves.
  for (let i = 0; i < 4; i++) {
    const tw = (w - 4) / 4;
    b.box(b.material("glass"), x - (w - 4) / 2 + tw * (i + 0.5), y + h - 2.2, z - d / 2 + 0.16, tw * 0.8, 0.9, 0.08, 0, false);
    b.box(b.material("glass"), x - (w - 4) / 2 + tw * (i + 0.5), y + h - 2.2, z + d / 2 - 0.16, tw * 0.8, 0.9, 0.08, 0, false);
  }
  // Exterior wall lamps.
  for (const sx of [-1, 1]) {
    streetLamp(b, x + sx * (w / 2 + 1.4), y, z + d / 2 + 1.4, 0, 5.5);
  }
  if (roll() < 0.8) railing(b, x, y + h - 0.4, z + d / 2 + 0.4, 0, w, 1);
}

export interface HouseSpec {
  x: number;
  z: number;
  y: number;
  w: number;
  d: number;
  h: number;
  ry: number;
  wall: SurfaceName;
  roll: () => number;
}

/** Suburban house: wall bays, door and window openings, pitched roof, chimney. */
export function buildHouse(b: SceneBuilder, spec: HouseSpec): void {
  const { x, z, y, w, d, h, ry, wall, roll } = spec;
  const wallMat = b.material(wall, 1.2);
  const trim = b.material("wood", 0.8, 0xb9b3a4);
  const roofMat = b.material("metalDark", 2.6, 0x585c60);
  const cos = Math.cos(ry);
  const sin = Math.sin(ry);
  const place = (mat: THREE.Material, lx: number, lz: number, bw: number, bh: number, bd: number, collide = true) => {
    const wx = x + lx * cos - lz * sin;
    const wz = z + lx * sin + lz * cos;
    b.box(mat, wx, y - 0.3, wz, bw, bh, bd, ry, collide, "building");
  };

  const wallT = 0.4;
  const doorW = 1.3;
  const bayW = (w - doorW) / 2;
  place(wallMat, 0, -d / 2 + wallT / 2, w, h, wallT);
  place(wallMat, -w / 2 + wallT / 2, 0, wallT, h, d);
  place(wallMat, w / 2 - wallT / 2, 0, wallT, h, d);
  place(wallMat, -doorW / 2 - bayW / 2, d / 2 - wallT / 2, bayW, h, wallT);
  place(wallMat, doorW / 2 + bayW / 2, d / 2 - wallT / 2, bayW, h, wallT);
  place(wallMat, 0, d / 2 - wallT / 2, w, h - 2.3, wallT, false);

  // Window bays on the front and back walls.
  for (const side of [1, -1] as const) {
    const wz = side * (d / 2 - 0.05);
    windowBay(b, x + (-bayW / 2 - doorW / 2) * cos - wz * sin, y + 1.55, z + (-bayW / 2 - doorW / 2) * sin + wz * cos, ry + (side === 1 ? 0 : Math.PI), 1.15, 1.25);
    if (roll() < 0.7) {
      windowBay(b, x + (bayW / 2 + doorW / 2) * cos - wz * sin, y + 1.55, z + (bayW / 2 + doorW / 2) * sin + wz * cos, ry + (side === 1 ? 0 : Math.PI), 1.15, 1.25);
    }
    // Eaves / gable trim.
    b.box(trim, x - wz * sin, y + h - 0.15, z + wz * cos, w + 0.5, 0.16, 0.3, ry, false);
  }

  // Door and porch light.
  place(trim, 0, d / 2 - 0.1, doorW, 2.25, 0.14, false);
  b.box(b.material("lampGlass"), x + (doorW / 2 + 0.35) * cos + (d / 2 + 0.1) * sin, y + 2.1, z + (doorW / 2 + 0.35) * sin - (d / 2 + 0.1) * cos, 0.22, 0.3, 0.22, ry, false);

  // Pitched roof: two slabs meeting at the ridge, plus a chimney.
  const roofGeo = new THREE.BoxGeometry(w + 1, 0.24, d / 2 + 0.9);
  const r1 = roofGeo.clone();
  r1.rotateX(0.5);
  r1.rotateY(ry);
  r1.translate(x, y + h + 0.7, z);
  b.add(roofMat, r1);
  const r2 = roofGeo.clone();
  r2.rotateX(-0.5);
  r2.rotateY(ry);
  const offZ = -d / 4;
  r2.translate(x + Math.sin(ry) * offZ, y + h + 0.7, z + Math.cos(ry) * offZ);
  b.add(roofMat, r2);
  roofGeo.dispose();
  b.box(b.material("brick", 1.4), x + w * 0.28 * cos, y + h + 0.9, z + w * 0.28 * sin - d * 0.15, 0.7, 1.6, 0.7, ry, false);
}

export interface HangarSpec {
  x: number;
  z: number;
  y: number;
  w: number;
  d: number;
  h: number;
  ry?: number;
}

/** Arched steel hangar (airport / military): extrude a barrel-vault profile. */
export function buildHangar(b: SceneBuilder, spec: HangarSpec): void {
  const { x, z, y, w, d, h } = spec;
  const ry = spec.ry ?? 0;
  const shell = b.material("steel", 1.2, 0x7f868c);
  const trim = b.material("metalDark", 1.6);
  const wallT = 0.5;

  // Side walls.
  for (const sx of [-1, 1]) {
    b.box(shell, x + sx * (w / 2 - wallT / 2), y - 0.3, z, wallT, h * 0.55, d, ry, true, "building");
  }
  // Back wall.
  b.box(shell, x, y - 0.3, z - d / 2 + wallT / 2, w, h * 0.55, wallT, ry, true, "building");
  // Front: two stub walls leaving a wide door.
  for (const sx of [-1, 1]) {
    b.box(shell, x + sx * (w / 4 + 1.2), y - 0.3, z + d / 2 - wallT / 2, w / 2 - 2.4, h * 0.55, wallT, ry, true, "building");
  }
  b.box(trim, x, y + h * 0.55 - 0.5, z + d / 2 - wallT / 2, w, 1.0, wallT + 0.2, ry, false);

  // Barrel vault: panels laid along the arc, each aligned to its own chord.
  const radius = w / 2;
  const segments = 16;
  const wallTop = y + h * 0.55;
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI;
    const a1 = ((i + 1) / segments) * Math.PI;
    const x0 = Math.cos(a0) * radius;
    const y0 = Math.sin(a0) * radius;
    const x1 = Math.cos(a1) * radius;
    const y1 = Math.sin(a1) * radius;
    const chord = Math.hypot(x1 - x0, y1 - y0);
    const angle = Math.atan2(y1 - y0, x1 - x0);
    const panel = new THREE.BoxGeometry(chord + 0.08, 0.24, d);
    panel.rotateZ(angle);
    panel.translate(x + (x0 + x1) / 2, wallTop + (y0 + y1) / 2, z);
    b.add(shell, panel);
  }

  // Interior lights and floor markings.
  for (let i = 0; i < 3; i++) {
    const lampZ = z - d / 2 + (i + 0.5) * (d / 3);
    b.box(b.material("lampGlass"), x, y + h * 0.5, lampZ, 1.6, 0.14, 0.4, ry, false);
  }
  b.box(b.material("road", 2), x, y + 0.02, z, w * 0.5, 0.04, d * 0.9, ry, false);
}

/** Radar station: lattice mast, dish and equipment hut. */
export function buildRadar(b: SceneBuilder, x: number, y: number, z: number): void {
  const steel = b.material("metalDark", 1.4);
  const concrete = b.material("concrete");
  b.box(concrete, x, y - 0.4, z, 9, 3.4, 7, 0, true, "building");
  b.box(steel, x, y + 3, z, 9.4, 0.25, 7.4, 0, false);
  // Lattice mast.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.box(steel, x + sx * 1.4, y + 3.2, z + sz * 1.1, 0.18, 9, 0.18, 0, false);
    }
  }
  for (let i = 1; i < 6; i++) {
    const braceY = y + 3.4 + i * 1.45;
    const brace = new THREE.BoxGeometry(2.9, 0.1, 0.1);
    brace.rotateZ(0.42);
    brace.translate(x, braceY, z + 1.1);
    b.add(steel, brace);
    const brace2 = new THREE.BoxGeometry(2.9, 0.1, 0.1);
    brace2.rotateZ(-0.42);
    brace2.translate(x, braceY, z - 1.1);
    b.add(steel, brace2);
  }
  // Dish on a yoke.
  const dish = new THREE.SphereGeometry(2.6, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.36);
  dish.rotateX(-0.9);
  dish.rotateY(0.5);
  dish.translate(x, y + 12.4, z);
  b.add(b.material("metalPainted", 2), dish);
  const feed = new THREE.CylinderGeometry(0.08, 0.08, 3.2, 6);
  feed.rotateX(0.5);
  feed.translate(x, y + 13.6, z + 0.9);
  b.add(steel, feed);
  railing(b, x, y + 3.1, z + 3.4, 0, 9, 1);
}

/** Lighthouse: lathed tapered tower, gallery railing, lantern room, beacon. */
export function buildLighthouse(b: SceneBuilder, x: number, y: number, z: number): void {
  const white = b.material("concrete", 1.6, 0xe6e2d8);
  const red = b.material("steel", 1.4, 0xa63a30);
  const steel = b.material("metalDark", 1.6);
  const height = 22;

  const profile: THREE.Vector2[] = [];
  const rings = 14;
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const radius = 2.9 - t * 1.5;
    profile.push(new THREE.Vector2(radius, t * height));
  }
  profile.reverse();
  const tower = new THREE.LatheGeometry(profile, 18);
  tower.translate(x, y, z);
  b.add(white, tower);
  b.collider(x - 2.9, y, z - 2.9, x + 2.9, y + height, z + 2.9, "lighthouse");

  // Red bands.
  for (let i = 0; i < 3; i++) {
    const bandY = y + 5 + i * 6;
    const radius = 2.9 - ((bandY - y) / height) * 1.5 + 0.03;
    const band = new THREE.CylinderGeometry(radius, radius, 1.5, 18, 1, true);
    band.translate(x, bandY, z);
    b.add(red, band);
  }
  // Gallery deck + railing.
  const deck = new THREE.CylinderGeometry(2.5, 2.5, 0.22, 18);
  deck.translate(x, y + height, z);
  b.add(steel, deck);
  railing(b, x, y + height + 0.1, z + 2.3, 0, 4.6, 1);
  railing(b, x, y + height + 0.1, z - 2.3, 0, 4.6, 1);
  railing(b, x + 2.3, y + height + 0.1, z, Math.PI / 2, 4.6, 1);
  railing(b, x - 2.3, y + height + 0.1, z, Math.PI / 2, 4.6, 1);
  // Lantern room with glazing and a beacon.
  b.box(b.material("glass"), x, y + height + 0.2, z, 2.4, 2.4, 2.4, 0, false);
  b.box(steel, x, y + height + 2.7, z, 2.9, 0.2, 2.9, 0, false);
  b.box(b.material("lampGlass"), x, y + height + 0.9, z, 0.7, 1.2, 0.7, 0, false);
  b.box(steel, x, y + height + 2.9, z, 1.6, 0.2, 1.6, 0, false);
  b.box(red, x, y + height + 3.1, z, 1.1, 0.9, 1.1, 0, false);
}
