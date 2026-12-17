// ============================================================
// PROPS — detailed tactical cover and urban furniture
// ============================================================
//
// Every prop here is built from real profiles instead of scaled cubes: a
// shipping container gets corner castings, top rails and locking bars; a Jersey
// barrier gets its classic sloped profile; sandbags are squashed spheres stacked
// in alternating courses; drums are lathed with rolling hoops; crates have
// slatted sides and steel corner brackets.
//
// Builders receive a `SceneBuilder` (implemented by `World`) so the geometry
// lands in the same merge bags the rest of the map uses — a container yard is
// still a handful of draw calls — and so colliders are registered in exactly one
// place. Everything is parametric and deterministic: no random inside, no state.

import * as THREE from "three";
import type { SurfaceName } from "./materials";

/** What a structure builder is allowed to do to the world. */
export interface SceneBuilder {
  box(
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    ry?: number,
    collide?: boolean,
    tag?: string,
  ): void;
  /** Adds raw geometry to the merge bag for a material. */
  add(material: THREE.Material, geometry: THREE.BufferGeometry): void;
  /** Registers a collider without geometry (railings, glass, thin frames). */
  collider(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    tag?: string,
  ): void;
  material(name: SurfaceName, scale?: number, tint?: number): THREE.Material;
}

const HALF_PI = Math.PI / 2;

/** Corrugation ribs are baked into the steel normal map; geometry adds edges. */
export function container(
  b: SceneBuilder,
  x: number,
  y: number,
  z: number,
  ry: number,
  tinted: number,
  length = 12.2,
): void {
  const body = b.material("steel", 1.1, tinted);
  const trim = b.material("metalDark", 1.4);
  const h = 2.6;
  const w = 2.44;
  const half = length / 2;

  // Body slightly inset so the corner castings read as a frame.
  const shell = new THREE.BoxGeometry(length - 0.28, h - 0.22, w - 0.12);
  shell.rotateY(ry);
  shell.translate(x, y + h / 2, z);
  b.add(body, shell);
  b.collider(
    x - Math.abs(Math.cos(ry)) * half - Math.abs(Math.sin(ry)) * (w / 2),
    y,
    z - Math.abs(Math.sin(ry)) * half - Math.abs(Math.cos(ry)) * (w / 2),
    x + Math.abs(Math.cos(ry)) * half + Math.abs(Math.sin(ry)) * (w / 2),
    y + h,
    z + Math.abs(Math.sin(ry)) * half + Math.abs(Math.cos(ry)) * (w / 2),
    "container",
  );

  const post = (lx: number, lz: number) => {
    const g = new THREE.BoxGeometry(0.24, h, 0.24);
    g.rotateY(ry);
    const ox = lx * Math.cos(ry) - lz * Math.sin(ry);
    const oz = lx * Math.sin(ry) + lz * Math.cos(ry);
    g.translate(x + ox, y + h / 2, z + oz);
    b.add(trim, g);
  };
  post(half - 0.12, w / 2 - 0.12);
  post(half - 0.12, -w / 2 + 0.12);
  post(-half + 0.12, w / 2 - 0.12);
  post(-half + 0.12, -w / 2 + 0.12);

  // Top and bottom rails plus the door end with locking bars.
  for (const dy of [0.14, h - 0.14]) {
    const rail = new THREE.BoxGeometry(length, 0.18, 0.16);
    rail.rotateY(ry);
    const ox = 0;
    const oz = w / 2 - 0.02;
    rail.translate(x + ox * Math.cos(ry) - oz * Math.sin(ry), y + dy, z + ox * Math.sin(ry) + oz * Math.cos(ry));
    b.add(trim, rail);
    const rail2 = rail.clone();
    rail2.translate(0, 0, -(w - 0.04));
    void rail2;
  }
  for (let i = 0; i < 4; i++) {
    const bar = new THREE.CylinderGeometry(0.045, 0.045, h - 0.5, 6);
    const lz = w / 2 + 0.03;
    const lx = -half + 0.5 + i * 0.42;
    bar.translate(
      x + lx * Math.cos(ry) - lz * Math.sin(ry),
      y + h / 2,
      z + lx * Math.sin(ry) + lz * Math.cos(ry),
    );
    b.add(trim, bar);
  }
  // Ground shadow plinth.
  const plinth = new THREE.BoxGeometry(length + 0.2, 0.16, w + 0.2);
  plinth.rotateY(ry);
  plinth.translate(x, y + 0.07, z);
  b.add(b.material("concreteDark", 2), plinth);
}

/** Jersey barrier: 3 m of classic sloped concrete profile. */
export function jerseyBarrier(b: SceneBuilder, x: number, y: number, z: number, ry: number): void {
  const shape = new THREE.Shape();
  shape.moveTo(-0.3, 0);
  shape.lineTo(0.3, 0);
  shape.lineTo(0.22, 0.28);
  shape.lineTo(0.13, 0.34);
  shape.lineTo(0.1, 0.88);
  shape.lineTo(-0.1, 0.88);
  shape.lineTo(-0.13, 0.34);
  shape.lineTo(-0.22, 0.28);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 3, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 2 });
  geo.rotateY(ry);
  geo.translate(x, y, z - 1.5 * Math.cos(ry));
  geo.rotateY(0);
  geo.translate(0, 0, 0);
  b.add(b.material("concrete"), geo);
  b.collider(x - 1.6, y, z - 0.45, x + 1.6, y + 0.9, z + 0.45, "barrier");
}

/** Stacked sandbag wall (alternating courses, squashed spheres). */
export function sandbagWall(
  b: SceneBuilder,
  x: number,
  y: number,
  z: number,
  ry: number,
  length = 6,
  rows = 3,
): void {
  const mat = b.material("sandbag");
  const bagGeo = new THREE.SphereGeometry(0.34, 10, 7);
  bagGeo.scale(1.05, 0.62, 0.75);
  const bagsPerRow = Math.max(3, Math.round(length / 0.72));
  for (let row = 0; row < rows; row++) {
    const offset = row % 2 === 0 ? 0 : 0.36;
    for (let i = 0; i < bagsPerRow; i++) {
      const t = (i + 0.5) / bagsPerRow - 0.5;
      const lx = t * length + offset - length / (bagsPerRow * 2);
      const g = bagGeo.clone();
      g.rotateY(ry + (i % 3) * 0.12);
      g.translate(
        x + lx * Math.cos(ry),
        y + 0.3 + row * 0.42,
        z + lx * Math.sin(ry),
      );
      b.add(mat, g);
    }
  }
  bagGeo.dispose();
  b.collider(x - length / 2, y, z - 0.55, x + length / 2, y + rows * 0.44, z + 0.55, "sandbags");
}

/** Steel drum with rolling hoops (optionally the explosive fuel drum). */
export function drum(b: SceneBuilder, x: number, y: number, z: number, tint: number, explosive = false): void {
  const profile: THREE.Vector2[] = [];
  profile.push(new THREE.Vector2(0.0, 0));
  profile.push(new THREE.Vector2(0.29, 0));
  profile.push(new THREE.Vector2(0.29, 0.28));
  profile.push(new THREE.Vector2(0.315, 0.32));
  profile.push(new THREE.Vector2(0.29, 0.36));
  profile.push(new THREE.Vector2(0.29, 0.55));
  profile.push(new THREE.Vector2(0.315, 0.59));
  profile.push(new THREE.Vector2(0.29, 0.63));
  profile.push(new THREE.Vector2(0.29, 0.88));
  profile.push(new THREE.Vector2(0.27, 0.9));
  profile.push(new THREE.Vector2(0.0, 0.9));
  const geo = new THREE.LatheGeometry(profile, 14);
  geo.translate(x, y, z);
  b.add(b.material(explosive ? "steelRust" : "metalPainted", 0.6, tint), geo);
  const band = new THREE.TorusGeometry(0.3, 0.018, 5, 16);
  band.rotateX(HALF_PI);
  band.translate(x, y + 0.35, z);
  b.add(b.material("metalDark", 0.8), band);
  b.collider(x - 0.33, y, z - 0.33, x + 0.33, y + 0.9, z + 0.33, explosive ? "fuel" : "drum");
}

/** Wooden supply crate with slatted sides and steel corners. */
export function crate(b: SceneBuilder, x: number, y: number, z: number, ry: number, size = 1.1): void {
  const wood = b.material("wood", 0.8);
  const steel = b.material("metalDark", 1.2);
  b.box(wood, x, y, z, size, size * 0.86, size, ry, true, "crate");
  // Slats: horizontal battens on all four sides.
  for (let i = 0; i < 3; i++) {
    const dy = y + 0.12 + i * (size * 0.24);
    const front = new THREE.BoxGeometry(size * 1.02, 0.07, 0.05);
    front.rotateY(ry);
    front.translate(x, dy, z + size / 2);
    b.add(steel, front);
    const side = new THREE.BoxGeometry(0.05, 0.07, size * 1.02);
    side.rotateY(ry);
    side.translate(x + size / 2, dy, z);
    b.add(steel, side);
  }
  const cap = new THREE.BoxGeometry(size * 1.04, 0.05, size * 1.04);
  cap.rotateY(ry);
  cap.translate(x, y + size * 0.86, z);
  b.add(steel, cap);
}

/** Pallet: three bearers and a slat deck. */
export function pallet(b: SceneBuilder, x: number, y: number, z: number, ry: number): void {
  const wood = b.material("wood", 0.5);
  for (let i = -1; i <= 1; i++) {
    const bearer = new THREE.BoxGeometry(1.2, 0.1, 0.14);
    bearer.rotateY(ry);
    bearer.translate(x, y + 0.05, z + i * 0.4);
    b.add(wood, bearer);
  }
  for (let i = 0; i < 5; i++) {
    const slat = new THREE.BoxGeometry(1.2, 0.04, 0.16);
    slat.rotateY(ry);
    slat.translate(x, y + 0.12, z - 0.5 + i * 0.25);
    b.add(wood, slat);
  }
  b.collider(x - 0.6, y, z - 0.6, x + 0.6, y + 0.16, z + 0.6, "pallet");
}

/** Rooftop HVAC package unit with fan grille and service panel. */
export function hvacUnit(b: SceneBuilder, x: number, y: number, z: number, ry: number, size = 2.4): void {
  const shell = b.material("metalPainted", 2.4);
  const dark = b.material("metalDark", 1.6);
  b.box(shell, x, y, z, size, size * 0.62, size * 0.8, ry, false);
  b.box(dark, x, y + size * 0.62, z, size * 0.9, 0.08, size * 0.7, ry, false);
  const fan = new THREE.CylinderGeometry(size * 0.28, size * 0.28, 0.1, 14);
  fan.translate(x, y + size * 0.66, z);
  b.add(dark, fan);
  for (let i = 0; i < 4; i++) {
    const grille = new THREE.BoxGeometry(size * 0.92, 0.03, 0.04);
    grille.rotateY(ry);
    grille.translate(x, y + size * 0.22 + i * 0.1, z + size * 0.41);
    b.add(dark, grille);
  }
}

/** Lattice antenna mast with dish and guy ring. */
export function antennaMast(b: SceneBuilder, x: number, y: number, z: number, height = 6): void {
  const steel = b.material("metalDark", 1.2);
  const pole = new THREE.CylinderGeometry(0.05, 0.09, height, 7);
  pole.translate(x, y + height / 2, z);
  b.add(steel, pole);
  for (let i = 1; i <= 3; i++) {
    const brace = new THREE.BoxGeometry(1.1 - i * 0.18, 0.035, 0.035);
    brace.rotateZ(0.5);
    brace.translate(x, y + (height * i) / 3.6, z);
    b.add(steel, brace);
  }
  const dish = new THREE.SphereGeometry(0.42, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.42);
  dish.rotateX(-0.7);
  dish.translate(x, y + height * 0.72, z);
  b.add(b.material("metalPainted", 1.4), dish);
}

/** Street lamp: tapered pole, curved arm and a glowing head. */
export function streetLamp(b: SceneBuilder, x: number, y: number, z: number, ry: number, height = 7): void {
  const steel = b.material("metalDark", 1.6);
  const pole = new THREE.CylinderGeometry(0.08, 0.13, height, 8);
  pole.translate(x, y + height / 2, z);
  b.add(steel, pole);
  const arm = new THREE.CylinderGeometry(0.07, 0.07, 1.5, 6);
  arm.rotateZ(HALF_PI);
  arm.translate(x + Math.cos(ry) * 0.75, y + height - 0.1, z + Math.sin(ry) * 0.75);
  b.add(steel, arm);
  const headX = x + Math.cos(ry) * 1.5;
  const headZ = z + Math.sin(ry) * 1.5;
  b.box(b.material("lampGlass"), headX, y + height - 0.32, headZ, 0.5, 0.16, 0.34, ry, false);
  b.box(steel, headX, y + height - 0.16, headZ, 0.6, 0.1, 0.42, ry, false);
  b.collider(x - 0.16, y, z - 0.16, x + 0.16, y + height, z + 0.16, "lamp");
}

/** External concrete stair with steel railing (fire escape for towers). */
export function externalStair(
  b: SceneBuilder,
  x: number,
  y: number,
  z: number,
  ry: number,
  height: number,
  width = 1.4,
): void {
  const concrete = b.material("concreteDark");
  const steel = b.material("metalDark", 1.6);
  const steps = Math.max(3, Math.round(height / 0.22));
  const run = Math.min(height, 9) ;
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    const g = new THREE.BoxGeometry(width, 0.16, run / steps + 0.05);
    g.rotateY(ry);
    g.translate(
      x + Math.cos(ry) * (t * run - run / 2),
      y + 0.08 + t * height,
      z + Math.sin(ry) * (t * run - run / 2),
    );
    b.add(concrete, g);
  }
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    const post = new THREE.CylinderGeometry(0.03, 0.03, 1, 5);
    post.translate(
      x + Math.cos(ry) * (t * run - run / 2) + Math.cos(ry + HALF_PI) * width * 0.5,
      y + 0.5 + t * height,
      z + Math.sin(ry) * (t * run - run / 2) + Math.sin(ry + HALF_PI) * width * 0.5,
    );
    b.add(steel, post);
  }
  b.collider(
    x - Math.abs(Math.cos(ry)) * run * 0.5 - width,
    y,
    z - Math.abs(Math.sin(ry)) * run * 0.5 - width,
    x + Math.abs(Math.cos(ry)) * run * 0.5 + width,
    y + height,
    z + Math.abs(Math.sin(ry)) * run * 0.5 + width,
    "stairs",
  );
}

/** Guard railing run (used on roofs, towers, lighthouse gallery). */
export function railing(
  b: SceneBuilder,
  x: number,
  y: number,
  z: number,
  ry: number,
  length: number,
  height = 1.05,
): void {
  const steel = b.material("metalDark", 1.8);
  const top = new THREE.BoxGeometry(length, 0.05, 0.05);
  top.rotateY(ry);
  top.translate(x, y + height, z);
  b.add(steel, top);
  const mid = top.clone();
  mid.translate(0, -height * 0.45, 0);
  b.add(steel, mid);
  const posts = Math.max(2, Math.round(length / 1.6));
  for (let i = 0; i <= posts; i++) {
    const t = i / posts - 0.5;
    const post = new THREE.BoxGeometry(0.05, height, 0.05);
    post.rotateY(ry);
    post.translate(x + Math.cos(ry) * t * length, y + height / 2, z + Math.sin(ry) * t * length);
    b.add(steel, post);
  }
}
