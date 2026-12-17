// ============================================================
// FOLIAGE — instanced conifers, boulders and wind-swept grass
// ============================================================
//
// The forest used to be two cones and a cylinder, which is exactly why it read
// as "low-poly toy". This module builds three procedural tree variants from a
// tapered trunk plus alpha-cut bough cards, sculpted boulders from a
// noise-displaced icosahedron, and grass tufts as crossed cards — all drawn
// through `InstancedMesh` so a 450-tree forest costs six draw calls.
//
// Wind is a vertex-shader displacement driven by one shared clock: the top of a
// card sways, the base stays planted, and each instance gets its own phase from
// its instance translation, so a hillside never moves in lockstep.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { AssetManager } from "./assets";
import type { MaterialLibrary } from "./materials";
import { fbm2, mulberry32 } from "./utils";

export interface FoliageOptions {
  assets: AssetManager;
  materials: MaterialLibrary;
  /** Sets how many bough cards a conifer is built from. */
  boughCards?: number;
}

interface Placement {
  x: number;
  z: number;
  y: number;
  scale: number;
  rotation: number;
  variant: number;
}

export interface FoliageStats {
  pines: number;
  rocks: number;
  grass: number;
}

const TREE_VARIANTS = 3;
const ROCK_VARIANTS = 3;

export class FoliageSystem {
  private readonly assets: AssetManager;
  private readonly materials: MaterialLibrary;
  private readonly boughCards: number;

  private readonly pines: Placement[][] = [[], [], []];
  private readonly rocks: Placement[][] = [[], [], []];
  private readonly grass: Placement[] = [];

  private readonly meshes: THREE.InstancedMesh[] = [];
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly owned: THREE.Material[] = [];

  private barkMat: THREE.MeshStandardMaterial;
  private boughMat: THREE.MeshStandardMaterial;
  private rockMat: THREE.MeshStandardMaterial;
  private grassMat: THREE.MeshStandardMaterial;

  private readonly uniforms = {
    uTime: { value: 0 },
    uWind: { value: 0.055 },
  };

  constructor(options: FoliageOptions) {
    this.assets = options.assets;
    this.materials = options.materials;
    this.boughCards = options.boughCards ?? 9;

    this.barkMat = this.materials.get("wood", 0.42, 0x6b5340);
    this.rockMat = this.materials.get("rock", 1.4);

    this.boughMat = new THREE.MeshStandardMaterial({
      color: 0xd8e4c8,
      roughness: 0.86,
      metalness: 0,
      side: THREE.DoubleSide,
      alphaTest: 0.42,
      transparent: false,
    });
    this.boughMat.name = "foliage:bough";

    this.grassMat = new THREE.MeshStandardMaterial({
      color: 0xdfe9c4,
      roughness: 0.9,
      metalness: 0,
      side: THREE.DoubleSide,
      alphaTest: 0.35,
      transparent: false,
    });
    this.grassMat.name = "foliage:grass";

    this.owned.push(this.boughMat, this.grassMat);
    this.installAlphaMap("textures/foliage_bough.webp", this.boughMat);
    this.installAlphaMap("textures/foliage_grass.webp", this.grassMat);
    this.installSway(this.boughMat, 1.0);
    this.installSway(this.grassMat, 0.55);
  }

  private installAlphaMap(path: string, material: THREE.MeshStandardMaterial): void {
    const adopt = (texture: THREE.Texture): void => {
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      material.map = texture;
      material.needsUpdate = true;
    };
    const ready = this.assets.file(path, "color", adopt);
    if (ready !== null) adopt(ready);
  }

  /** Adds the sway to a card material; the base of a card stays put. */
  private installSway(material: THREE.MeshStandardMaterial, strength: number): void {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform float uTime;
          uniform float uWind;`,
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          float swayPhase = uTime * 1.35;
          #ifdef USE_INSTANCING
            swayPhase += instanceMatrix[3].x * 0.15 + instanceMatrix[3].z * 0.11;
          #endif
          float swayAmount = uWind * ${strength.toFixed(2)} * max(uv.y, 0.0);
          transformed.x += sin(swayPhase) * swayAmount;
          transformed.z += cos(swayPhase * 0.85) * swayAmount * 0.6;`,
        );
    };
  }

  addPine(x: number, z: number, y: number, height: number, seed: number): void {
    const rng = mulberry32(seed);
    const variant = Math.floor(rng() * TREE_VARIANTS) % TREE_VARIANTS;
    const slot = this.pines[variant];
    if (slot === undefined) return;
    slot.push({ x, z, y, scale: height, rotation: rng() * Math.PI * 2, variant });
  }

  addRock(x: number, z: number, y: number, scale: number, seed: number): void {
    const rng = mulberry32(seed);
    const variant = Math.floor(rng() * ROCK_VARIANTS) % ROCK_VARIANTS;
    const slot = this.rocks[variant];
    if (slot === undefined) return;
    slot.push({ x, z, y, scale, rotation: rng() * Math.PI * 2, variant });
  }

  addGrass(x: number, z: number, y: number, scale: number, seed: number): void {
    this.grass.push({ x, z, y, scale, rotation: mulberry32(seed)() * Math.PI, variant: 0 });
  }

  stats(): FoliageStats {
    return {
      pines: this.pines.reduce((sum, slot) => sum + slot.length, 0),
      rocks: this.rocks.reduce((sum, slot) => sum + slot.length, 0),
      grass: this.grass.length,
    };
  }

  /** Builds the instanced meshes. Call once, after all placements are queued. */
  build(parent: THREE.Object3D): void {
    for (let v = 0; v < TREE_VARIANTS; v++) {
      const placements = this.pines[v] ?? [];
      if (placements.length === 0) continue;
      const { trunk, boughs } = this.buildTree(v);
      this.addInstanced(parent, trunk, this.barkMat, placements);
      this.addInstanced(parent, boughs, this.boughMat, placements);
      this.geos.push(trunk, boughs);
    }

    for (let v = 0; v < ROCK_VARIANTS; v++) {
      const placements = this.rocks[v] ?? [];
      if (placements.length === 0) continue;
      const geo = sculptRock(v);
      this.addInstanced(parent, geo, this.rockMat, placements);
      this.geos.push(geo);
    }

    if (this.grass.length > 0) {
      const geo = grassCardGeometry();
      this.addInstanced(parent, geo, this.grassMat, this.grass);
      this.geos.push(geo);
    }
  }

  private addInstanced(
    parent: THREE.Object3D,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    placements: readonly Placement[],
  ): void {
    const mesh = new THREE.InstancedMesh(geometry, material, placements.length);
    const matrix = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const position = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < placements.length; i++) {
      const p = placements[i];
      if (p === undefined) continue;
      position.set(p.x, p.y, p.z);
      quat.setFromAxisAngle(up, p.rotation);
      scale.setScalar(p.scale);
      matrix.compose(position, quat, scale);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;
    parent.add(mesh);
    this.meshes.push(mesh);
  }

  /** Unit-height conifer: tapered trunk + a skirt of crossed bough cards. */
  private buildTree(variant: number): { trunk: THREE.BufferGeometry; boughs: THREE.BufferGeometry } {
    const rng = mulberry32(9001 + variant * 77);
    const trunk = new THREE.CylinderGeometry(0.016, 0.045, 0.62, 7, 3);
    trunk.translate(0, 0.31, 0);

    const cards: THREE.BufferGeometry[] = [];
    const count = this.boughCards + variant;
    for (let i = 0; i < count; i++) {
      const t = i / Math.max(1, count - 1);
      const height = 0.24 + t * 0.72;                    // 0.24 → 0.96 of the tree
      const radius = (0.42 - t * 0.34) * (0.86 + rng() * 0.3);
      const cardW = (0.95 - t * 0.62) * (0.85 + rng() * 0.35);
      const cardH = cardW * (0.75 + rng() * 0.25);
      const card = new THREE.PlaneGeometry(cardW, cardH, 1, 1);
      // Tilt so boughs droop as they leave the trunk.
      card.rotateX(-Math.PI / 2 + 0.62 + rng() * 0.22);
      const spin = rng() * Math.PI * 2;
      card.rotateY(spin);
      card.translate(Math.cos(spin) * radius, height, Math.sin(spin) * radius);
      cards.push(card);

      // A second card at right angles gives the tier volume from every angle.
      const cross = new THREE.PlaneGeometry(cardW * 0.85, cardH * 0.85, 1, 1);
      cross.rotateX(-Math.PI / 2 + 0.7 + rng() * 0.2);
      cross.rotateY(spin + Math.PI / 2);
      cross.translate(Math.cos(spin + 1.2) * radius * 0.75, height + 0.02, Math.sin(spin + 1.2) * radius * 0.75);
      cards.push(cross);
    }
    const boughs = mergeGeometries(cards, false) ?? cards[0] ?? new THREE.PlaneGeometry(0.5, 0.5);
    for (const card of cards) if (card !== boughs) card.dispose();
    return { trunk, boughs };
  }

  update(dt: number): void {
    this.uniforms.uTime.value += dt;
  }

  dispose(): void {
    for (const mesh of this.meshes) {
      mesh.dispose();
      mesh.removeFromParent();
    }
    this.meshes.length = 0;
    for (const geo of this.geos) geo.dispose();
    this.geos.length = 0;
    for (const material of this.owned) material.dispose();
    this.owned.length = 0;
  }
}

/** Noise-sculpted boulder with smooth normals (three variants). */
export function sculptRock(variant: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(0.5, 3);
  const position = geo.getAttribute("position");
  const seed = 1200 + variant * 31;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const n =
      fbm2(x * 2.4 + seed, z * 2.4 + y * 1.7, 4) * 0.34 +
      fbm2(x * 6.1 + seed * 0.5, z * 5.3 - y * 2.1, 2) * 0.12;
    const squash = 1 + n;
    position.setXYZ(
      i,
      x * squash,
      y * squash * (variant === 1 ? 0.72 : 0.9),
      z * squash,
    );
  }
  geo.computeVertexNormals();
  return geo;
}

/** Three crossed quads — cheap tuft that reads from any angle. */
export function grassCardGeometry(): THREE.BufferGeometry {
  const quads: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const quad = new THREE.PlaneGeometry(1, 1, 1, 1);
    quad.translate(0, 0.5, 0);
    quad.rotateY((i * Math.PI) / 3);
    quads.push(quad);
  }
  const merged = mergeGeometries(quads, false) ?? new THREE.PlaneGeometry(1, 1);
  for (const quad of quads) quad.dispose();
  return merged;
}
