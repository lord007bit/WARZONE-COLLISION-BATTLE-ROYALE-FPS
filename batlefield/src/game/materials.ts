// ============================================================
// MATERIALS — PBR surface library shared by every world builder
// ============================================================
//
// One place decides how a surface looks: a base colour, a roughness/metalness
// pair, and which of the loaded map families gets applied at what texel density
// (in metres per tile, so a brick wall and a runway can share one texture set
// without either looking stretched).
//
// Textures arrive asynchronously and materials start as plain tinted surfaces;
// `MaterialLibrary` subscribes to `AssetManager` and upgrades each material in
// place (`needsUpdate = true`, one recompile) as its maps land. In head-less
// Node nothing ever arrives, so every material simply stays a lit colour — the
// soak and the unit tests therefore never depend on a decoded image.

import * as THREE from "three";
import { AssetManager, type MapKind, type TextureName } from "./assets";
import { wetSurface } from "./wetness";

/** Every surface the world builders can ask for. */
export type SurfaceName =
  | "asphalt"
  | "brick"
  | "camo"
  | "concrete"
  | "concreteDark"
  | "containerBlue"
  | "containerGreen"
  | "containerRed"
  | "containerRust"
  | "dirt"
  | "glass"
  | "grass"
  | "lampGlass"
  | "metalDark"
  | "metalPainted"
  | "road"
  | "rock"
  | "sand"
  | "sandbag"
  | "steel"
  | "steelRust"
  | "wood";

interface SurfaceSpec {
  /** Base tint; textures multiply it. */
  color: number;
  roughness: number;
  metalness: number;
  /** Metres covered by one tile of every map on this surface. */
  tile: number;
  /**
   * Albedo multiplier applied on top of the map (Phase 4B.0).
   *
   * The textures are photographs of real surfaces, but they were authored for
   * the ambientCG renders, which are much brighter than a mid-day overcast. Left
   * at 1.0 the sunlit concrete/sand/grass tripled in value and clipped. These
   * factors put the *rendered* reflectance back into the physical band
   * (concrete ≈ 0.55, sand ≈ 0.52, asphalt ≈ 0.28) and are asserted by
   * `scripts/tests/suites/lighting.test.ts`.
   */
  albedo?: number;
  /** Map family, or `null` for an untextured surface (glass, emissive). */
  maps: TextureName | null;
  normalScale?: number;
  /** Base colour multiplied into the albedo map for tinted variants. */
  tint?: number;
  emissive?: number;
  emissiveIntensity?: number;
  transparent?: boolean;
  opacity?: number;
  envMapIntensity?: number;
}

const SPECS: Record<SurfaceName, SurfaceSpec> = {
  asphalt: { color: 0xffffff, albedo: 0.3, roughness: 0.95, metalness: 0.02, tile: 7, maps: "asphalt", normalScale: 1.1 },
  brick: { color: 0xffffff, albedo: 0.46, roughness: 0.92, metalness: 0.0, tile: 3.2, maps: "brick", normalScale: 1.0 },
  camo: { color: 0xdfe3cf, albedo: 0.4, roughness: 0.93, metalness: 0.0, tile: 2.4, maps: "camo", normalScale: 0.7 },
  concrete: { color: 0xffffff, albedo: 0.55, roughness: 0.93, metalness: 0.0, tile: 4.5, maps: "concrete", normalScale: 1.0 },
  concreteDark: { color: 0x8e9094, albedo: 0.72, roughness: 0.94, metalness: 0.0, tile: 3.6, maps: "concrete", normalScale: 1.0 },
  containerBlue: { color: 0x3f6f9e, albedo: 0.85, roughness: 0.66, metalness: 0.32, tile: 2.2, maps: "steel", normalScale: 1.4 },
  containerGreen: { color: 0x4c7c56, albedo: 0.85, roughness: 0.68, metalness: 0.3, tile: 2.2, maps: "steel", normalScale: 1.4 },
  containerRed: { color: 0x9c4b3d, albedo: 0.85, roughness: 0.7, metalness: 0.28, tile: 2.2, maps: "steel", normalScale: 1.4 },
  containerRust: { color: 0x8a6a4a, albedo: 0.82, roughness: 0.8, metalness: 0.24, tile: 2.2, maps: "metal", normalScale: 1.2 },
  dirt: { color: 0xffffff, albedo: 0.4, roughness: 0.95, metalness: 0.0, tile: 5, maps: "dirt", normalScale: 1.1 },
  glass: {
    color: 0x1b2630,
    roughness: 0.06,
    metalness: 0.55,
    tile: 4,
    maps: null,
    envMapIntensity: 2.4,
    transparent: true,
    opacity: 0.72,
  },
  grass: { color: 0xffffff, albedo: 0.36, roughness: 0.95, metalness: 0.0, tile: 4, maps: "grass", normalScale: 1.0 },
  lampGlass: { color: 0x2a2622, roughness: 0.35, metalness: 0.1, tile: 2, maps: null, emissive: 0xffd9a0, emissiveIntensity: 2.2 },
  metalDark: { color: 0x6b7076, albedo: 0.62, roughness: 0.58, metalness: 0.8, tile: 3, maps: "metal", normalScale: 0.9 },
  metalPainted: { color: 0x9aa2a6, albedo: 0.72, roughness: 0.62, metalness: 0.4, tile: 3.4, maps: "steel", normalScale: 0.8 },
  road: { color: 0xffffff, albedo: 0.28, roughness: 0.93, metalness: 0.02, tile: 7, maps: "road", normalScale: 1.0 },
  rock: { color: 0xffffff, albedo: 0.42, roughness: 0.92, metalness: 0.02, tile: 6, maps: "rock", normalScale: 1.4 },
  sand: { color: 0xffffff, albedo: 0.5, roughness: 0.95, metalness: 0.0, tile: 5, maps: "sand", normalScale: 0.9 },
  sandbag: { color: 0xb9a887, albedo: 0.6, roughness: 0.95, metalness: 0.0, tile: 1.4, maps: "camo", normalScale: 1.2 },
  steel: { color: 0xffffff, albedo: 0.66, roughness: 0.66, metalness: 0.68, tile: 3, maps: "steel", normalScale: 1.2 },
  steelRust: { color: 0xb08a68, albedo: 0.62, roughness: 0.84, metalness: 0.38, tile: 2.6, maps: "metal", normalScale: 1.1 },
  wood: { color: 0xffffff, albedo: 0.34, roughness: 0.9, metalness: 0.0, tile: 2.2, maps: "wood", normalScale: 1.1 },
};

export const SURFACE_NAMES: readonly SurfaceName[] = Object.keys(SPECS) as SurfaceName[];

/** The speculative spec, exposed so the world builders and tests agree. */
export function surfaceSpec(name: SurfaceName): Readonly<SurfaceSpec> {
  return SPECS[name];
}

/** Repeat count for a surface at a given world scale (metres per unit tile). */
export function repeatFor(name: SurfaceName, scale = 1): number {
  const spec = SPECS[name];
  return Math.max(0.05, scale / spec.tile);
}

interface TexturedMaterial {
  material: THREE.MeshStandardMaterial;
  name: SurfaceName;
  /** Cloned maps owned by this material (same `source`, different repeat). */
  owned: THREE.Texture[];
  repeat: number;
  /** The material's dry spec, so wetness is always applied from a known base. */
  dry: { roughness: number; color: THREE.Color };
}

/**
 * Cache of PBR materials, keyed by surface + repeat + tint.
 *
 * Cloning a texture in three.js keeps the decoded image in a shared `Source`,
 * so the same 768 px concrete normal map backs every repeat variant without a
 * second upload — only the UV transform differs.
 */
export class MaterialLibrary {
  private readonly cache = new Map<string, TexturedMaterial>();
  private readonly assets: AssetManager;
  private disposed = false;

  constructor(assets: AssetManager) {
    this.assets = assets;
    assets.onLoaded((name, kind, texture) => this.upgrade(name, kind, texture));
  }

  /**
   * Material for a surface. `scale` multiplies the tile size (2 = half the
   * detail, e.g. a big runway), `tint` recolours a shared family (containers).
   */
  get(name: SurfaceName, scale = 1, tint?: number): THREE.MeshStandardMaterial {
    const repeat = repeatFor(name, scale);
    const key = `${name}|${repeat.toFixed(3)}|${tint ?? 0}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit.material;

    const spec = SPECS[name];
    const material = new THREE.MeshStandardMaterial({
      color: spec.color,
      roughness: spec.roughness,
      metalness: spec.metalness,
      envMapIntensity: spec.envMapIntensity ?? 1,
      ...(spec.transparent === true ? { transparent: true, opacity: spec.opacity ?? 1 } : {}),
      ...(spec.emissive !== undefined
        ? { emissive: spec.emissive, emissiveIntensity: spec.emissiveIntensity ?? 1 }
        : {}),
    });
    if (tint !== undefined) material.color.setHex(tint);
    // Ground the reflectance *after* the tint, so a tinted container or a bright
    // concrete still lands in a physically plausible albedo range.
    const albedo = spec.albedo ?? 1;
    if (albedo !== 1) material.color.multiplyScalar(albedo);
    material.name = `surface:${name}`;

    const entry: TexturedMaterial = {
      material,
      name,
      owned: [],
      repeat,
      dry: { roughness: material.roughness, color: material.color.clone() },
    };
    this.cache.set(key, entry);
    this.applyMaps(entry);
    return material;
  }

  /** Re-applies every cached material when a map lands. */
  private upgrade(name: TextureName, kind: MapKind, texture: THREE.Texture | null): void {
    if (this.disposed || texture === null) return;
    for (const entry of this.cache.values()) {
      if (SPECS[entry.name].maps !== name) continue;
      this.applyMaps(entry);
      entry.material.needsUpdate = true;
    }
    void kind;
  }

  private applyMaps(entry: TexturedMaterial): void {
    const spec = SPECS[entry.name];
    const family = spec.maps;
    if (family === null) return;
    const material = entry.material;

    const assign = (kind: MapKind, apply: (texture: THREE.Texture) => void): void => {
      const base = this.assets.texture(family, kind);
      if (base === null) return;
      const clone = base.clone();
      clone.needsUpdate = true;
      clone.wrapS = THREE.RepeatWrapping;
      clone.wrapT = THREE.RepeatWrapping;
      clone.repeat.set(entry.repeat, entry.repeat);
      clone.anisotropy = base.anisotropy;
      entry.owned.push(clone);
      apply(clone);
    };

    assign("color", (texture) => {
      material.map = texture;
    });
    assign("normal", (texture) => {
      material.normalMap = texture;
      const scale = spec.normalScale ?? 1;
      material.normalScale.set(scale, scale);
    });
    assign("roughness", (texture) => {
      material.roughnessMap = texture;
    });
    assign("metalness", (texture) => {
      material.metalnessMap = texture;
    });
    assign("ao", (texture) => {
      material.aoMap = texture;
      material.aoMapIntensity = 0.9;
    });
  }

  /**
   * Rain wetness (task 5H): roughness down, albedo down, never up.
   *
   * Applied from each entry's *dry* spec every time, so repeated calls cannot
   * compound, and a surface that sheds water (`sand`, `grass`) moves a third as
   * far as asphalt does.
   */
  applyWetness(level: number): void {
    const wet = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0));
    for (const entry of this.cache.values()) {
      const spec = wetSurface(entry.name, entry.dry.roughness, wet);
      entry.material.roughness = spec.roughness;
      entry.material.color.copy(entry.dry.color).multiplyScalar(spec.albedo);
    }
  }

  /** Every cached material (the perf overlay and the tests read this). */
  entries(): readonly { name: SurfaceName; material: THREE.MeshStandardMaterial }[] {
    return [...this.cache.values()];
  }

  /** Disposes every material and every cloned map it owns. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.cache.values()) {
      for (const texture of entry.owned) texture.dispose();
      entry.owned.length = 0;
      entry.material.dispose();
    }
    this.cache.clear();
  }
}

/** Height-fog / distance tint used by the sky and the world material fog. */
export function applyFog(material: THREE.Material, fog: boolean): void {
  const standard = material as THREE.MeshStandardMaterial;
  standard.fog = fog;
  standard.needsUpdate = true;
}
