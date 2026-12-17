// ============================================================
// ASSETS — cached, strictly typed loader for textures and HDRIs
// ============================================================
//
// Everything the renderer needs at runtime lives under `public/assets/` and is
// served from our own origin: no hotlinks, no CDN, no build-time downloads.
// The manager is deliberately defensive because two environments matter:
//
//  * the browser, where textures arrive asynchronously while a match is already
//    running (materials start untextured and upgrade themselves in place), and
//  * head-less Node (the test suite and the soak), where there is no `document`,
//    no `Image`, and therefore no texture at all. There the manager reports
//    `enabled === false`, hands out `null` for every texture, and every caller
//    is required to keep working — a missing map must never be a crash.
//
// Maps are cached by `<material>_<kind>` so twenty buildings share one concrete
// normal map, and `dispose()` releases every texture, data texture and model GPU
// resource exactly once (the soak asserts the world returns to its baseline
// object count after every match).

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js";

/** Material families shipped under `public/assets/textures/`. */
export type TextureName =
  | "asphalt"
  | "brick"
  | "camo"
  | "concrete"
  | "dirt"
  | "grass"
  | "metal"
  | "road"
  | "rock"
  | "sand"
  | "steel"
  | "wood";

/** Channel kinds. `color` is sRGB, everything else is linear data. */
export type MapKind = "color" | "normal" | "roughness" | "ao" | "metalness";

/** HDRI environments used for image-based lighting + sky background. */
export type SkyKind = "day" | "overcast" | "night";

export const TEXTURE_NAMES: readonly TextureName[] = [
  "asphalt",
  "brick",
  "camo",
  "concrete",
  "dirt",
  "grass",
  "metal",
  "road",
  "rock",
  "sand",
  "steel",
  "wood",
];

export const MAP_KINDS: readonly MapKind[] = ["color", "normal", "roughness", "ao", "metalness"];

export const SKY_KINDS: readonly SkyKind[] = ["day", "overcast", "night"];

/** Which channels each family actually ships (see `public/assets/CREDITS.md`). */
export const TEXTURE_CHANNELS: Record<TextureName, readonly MapKind[]> = {
  asphalt: ["color", "normal", "roughness"],
  brick: ["color", "normal", "roughness", "ao"],
  camo: ["color", "normal", "roughness"],
  concrete: ["color", "normal", "roughness"],
  dirt: ["color", "normal", "roughness", "ao"],
  grass: ["color", "normal", "roughness", "ao"],
  metal: ["color", "normal", "roughness", "metalness"],
  road: ["color", "normal", "roughness"],
  rock: ["color", "normal", "roughness", "ao"],
  sand: ["color", "normal", "roughness"],
  steel: ["color", "normal", "roughness", "metalness"],
  wood: ["color", "normal", "roughness"],
};

/** A family's full set of maps; any channel may be missing on failure. */
export type TextureSet = Partial<Record<MapKind, THREE.Texture>>;

export interface AssetManagerOptions {
  /** Prefix for every URL, defaults to `/assets`. */
  basePath?: string;
  /** Anisotropic filtering level requested for tiling maps. */
  anisotropy?: number;
  /** Called once per (family, kind) when it resolves, so materials can upgrade. */
  onTexture?: (name: TextureName, kind: MapKind, texture: THREE.Texture | null) => void;
  /** Extra listeners; the material library subscribes here. */
  onTextureListeners?: readonly ((name: TextureName, kind: MapKind, texture: THREE.Texture | null) => void)[];
}

/**
 * Pure description of how a channel must be configured.
 *
 * Split out of the loader so the rule itself is testable without a browser:
 * colour maps are sRGB encoded, every other channel is linear data, and all of
 * them tile.
 */
export interface TextureConfig {
  colorSpace: string;
  wrap: THREE.Wrapping;
  flipY: boolean;
}

export function textureConfig(kind: MapKind): TextureConfig {
  return {
    colorSpace: kind === "color" ? THREE.SRGBColorSpace : THREE.NoColorSpace,
    wrap: THREE.RepeatWrapping,
    flipY: false,
  };
}

export function textureUrl(basePath: string, name: TextureName, kind: MapKind): string {
  return `${basePath}/textures/${name}_${kind}.webp`;
}

export function skyUrl(basePath: string, kind: SkyKind): string {
  return `${basePath}/hdri/sky_${kind}.hdr`;
}

/** True when the runtime can decode images (a browser, not Node). */
export function canLoadImages(): boolean {
  return typeof document !== "undefined" && typeof Image !== "undefined";
}

/**
 * Loads and owns every GPU resource that comes from `public/assets/`.
 *
 * Synchronous accessors (`texture`, `textureSet`) return whatever is cached
 * right now and start the load on first touch; the optional `onTexture` hook
 * fires when the map lands so a live material can pick it up.
 */
export class AssetManager {
  readonly basePath: string;
  readonly anisotropy: number;
  /** False in head-less Node: every accessor then answers `null`. */
  readonly enabled: boolean;

  private readonly loader: THREE.TextureLoader | null;
  private readonly hdrLoader: RGBELoader | null;
  private readonly gltfLoader: GLTFLoader | null;

  private readonly textures = new Map<string, THREE.Texture>();
  private readonly sets = new Map<TextureName, TextureSet>();
  private readonly envs = new Map<SkyKind, Promise<THREE.DataTexture | null>>();
  private readonly models = new Map<string, Promise<THREE.Group | null>>();
  private readonly disposables: THREE.Texture[] = [];
  private readonly listeners: ((name: TextureName, kind: MapKind, texture: THREE.Texture | null) => void)[] = [];

  private requested = 0;
  private loaded = 0;
  private failed = 0;
  private disposed = false;

  constructor(options: AssetManagerOptions = {}) {
    this.basePath = options.basePath ?? "/assets";
    this.anisotropy = options.anisotropy ?? 8;
    if (options.onTexture !== undefined) this.listeners.push(options.onTexture);
    if (options.onTextureListeners !== undefined) this.listeners.push(...options.onTextureListeners);
    this.enabled = canLoadImages();
    if (this.enabled) {
      this.loader = new THREE.TextureLoader();
      this.hdrLoader = new RGBELoader();
      this.gltfLoader = new GLTFLoader();
    } else {
      this.loader = null;
      this.hdrLoader = null;
      this.gltfLoader = null;
    }
  }

  /** Registers another listener (the material library uses this). */
  onLoaded(listener: (name: TextureName, kind: MapKind, texture: THREE.Texture | null) => void): void {
    this.listeners.push(listener);
  }

  private notify(name: TextureName, kind: MapKind, texture: THREE.Texture | null): void {
    for (const listener of this.listeners) listener(name, kind, texture);
  }

  /** Load stats, mirrored into the debug HUD. */
  stats(): { requested: number; loaded: number; failed: number; cached: number } {
    return {
      requested: this.requested,
      loaded: this.loaded,
      failed: this.failed,
      cached: this.textures.size,
    };
  }

  /**
   * Map for `<name>_<kind>`, or `null` if it has not arrived (or cannot exist).
   * Safe to call every frame: the result is a cache hit after the first call.
   */
  texture(name: TextureName, kind: MapKind): THREE.Texture | null {
    if (!this.enabled || this.disposed) return null;
    const key = `${name}_${kind}`;
    const cached = this.textures.get(key);
    if (cached !== undefined) return cached;
    if (this.sets.get(name)?.[kind] !== undefined) {
      return this.sets.get(name)?.[kind] ?? null;
    }
    if (this.failedKeys.has(key)) return null;
    this.startTexture(name, kind);
    return null;
  }

  private readonly failedKeys = new Set<string>();

  /**
   * Loads a single stand-alone map (ripple normals, foliage alpha cards) that
   * does not belong to a PBR family. Cached by path; the optional callback
   * fires when it lands, mirroring the family API.
   */
  file(relativePath: string, kind: MapKind, onReady?: (texture: THREE.Texture) => void): THREE.Texture | null {
    if (!this.enabled || this.disposed) return null;
    const key = `file:${relativePath}`;
    const cached = this.textures.get(key);
    if (cached !== undefined) {
      onReady?.(cached);
      return cached;
    }
    const waiters = this.fileWaiters.get(key);
    if (waiters !== undefined) {
      if (onReady !== undefined) waiters.push(onReady);
      return null;
    }
    if (this.failedKeys.has(key)) return null;
    const loader = this.loader;
    if (loader === null) return null;
    const queue: ((texture: THREE.Texture) => void)[] = onReady === undefined ? [] : [onReady];
    this.fileWaiters.set(key, queue);
    this.requested += 1;
    loader.load(
      `${this.basePath}/${relativePath}`,
      (texture) => {
        if (this.disposed) {
          texture.dispose();
          return;
        }
        this.configure(texture, kind);
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        this.textures.set(key, texture);
        this.disposables.push(texture);
        this.loaded += 1;
        this.fileWaiters.delete(key);
        for (const waiter of queue) waiter(texture);
      },
      undefined,
      () => {
        this.failed += 1;
        this.failedKeys.add(key);
        this.fileWaiters.delete(key);
      },
    );
    return null;
  }

  private readonly fileWaiters = new Map<string, ((texture: THREE.Texture) => void)[]>();

  /** All maps that have arrived for a family (possibly empty). */
  textureSet(name: TextureName): TextureSet {
    const existing = this.sets.get(name);
    if (existing !== undefined) return existing;
    const set: TextureSet = {};
    this.sets.set(name, set);
    for (const kind of TEXTURE_CHANNELS[name]) this.texture(name, kind);
    return set;
  }

  /** Kick off every map so materials have them before the player lands. */
  preload(names: readonly TextureName[] = TEXTURE_NAMES): void {
    for (const name of names) this.textureSet(name);
  }

  private startTexture(name: TextureName, kind: MapKind): void {
    const loader = this.loader;
    if (loader === null || this.disposed) return;
    const key = `${name}_${kind}`;
    if (this.pendingKeys.has(key)) return;
    this.pendingKeys.add(key);
    this.requested += 1;
    loader.load(
      textureUrl(this.basePath, name, kind),
      (texture) => {
        if (this.disposed) {
          texture.dispose();
          return;
        }
        this.configure(texture, kind);
        this.textures.set(key, texture);
        this.disposables.push(texture);
        const set = this.sets.get(name) ?? {};
        set[kind] = texture;
        this.sets.set(name, set);
        this.loaded += 1;
        this.pendingKeys.delete(key);
        this.notify(name, kind, texture);
      },
      undefined,
      () => {
        // A missing map is a supported state: the material keeps its fallback
        // colour and the game stays playable. Counted for the debug overlay.
        this.failed += 1;
        this.failedKeys.add(key);
        this.pendingKeys.delete(key);
        this.notify(name, kind, null);
      },
    );
  }

  private readonly pendingKeys = new Set<string>();

  private configure(texture: THREE.Texture, kind: MapKind): void {
    const config = textureConfig(kind);
    texture.colorSpace = config.colorSpace as THREE.ColorSpace;
    texture.wrapS = config.wrap;
    texture.wrapT = config.wrap;
    texture.flipY = config.flipY;
    texture.anisotropy = this.anisotropy;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
  }

  /**
   * Loads an HDRI as a linear float data texture (PMREM builds the cube from it
   * in `render/pipeline.ts`). Resolves `null` when unavailable or on failure, so
   * callers can fall back to the procedural sky.
   */
  loadSky(kind: SkyKind): Promise<THREE.DataTexture | null> {
    if (!this.enabled || this.disposed || this.hdrLoader === null) return Promise.resolve(null);
    const cached = this.envs.get(kind);
    if (cached !== undefined) return cached;
    const url = skyUrl(this.basePath, kind);
    const promise = new Promise<THREE.DataTexture | null>((resolve) => {
      this.hdrLoader!.load(
        url,
        (texture) => {
          if (this.disposed) {
            texture.dispose();
            resolve(null);
            return;
          }
          texture.mapping = THREE.EquirectangularReflectionMapping;
          texture.colorSpace = THREE.LinearSRGBColorSpace;
          this.disposables.push(texture);
          resolve(texture);
        },
        undefined,
        () => {
          this.failed += 1;
          resolve(null);
        },
      );
    });
    this.envs.set(kind, promise);
    return promise;
  }

  /**
   * Optional glTF loader. Phase 4A ships no `.glb` (no realistic CC0 model host
   * was reachable — see CREDITS.md), but the pipeline exists for Phase 4B's
   * hero weapons, soldiers and vehicles: clone-safe, cached per URL, disposed
   * with the manager.
   */
  loadModel(url: string): Promise<THREE.Group | null> {
    if (!this.enabled || this.disposed || this.gltfLoader === null) return Promise.resolve(null);
    const cached = this.models.get(url);
    if (cached !== undefined) return cached;
    const promise = new Promise<THREE.Group | null>((resolve) => {
      this.gltfLoader!.load(
        url,
        (gltf) => {
          if (this.disposed) {
            disposeObject(gltf.scene);
            resolve(null);
            return;
          }
          gltf.scene.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.castShadow = true;
              child.receiveShadow = true;
              for (const material of materialsOf(child)) this.disposables.push(...texturesOf(material));
            }
          });
          resolve(gltf.scene);
        },
        undefined,
        () => {
          this.failed += 1;
          resolve(null);
        },
      );
    });
    this.models.set(url, promise);
    return promise;
  }

  /** Releases every texture, data texture and cached model exactly once. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const texture of this.disposables) texture.dispose();
    this.disposables.length = 0;
    this.textures.clear();
    this.sets.clear();
    this.envs.clear();
    this.pendingKeys.clear();
    for (const promise of this.models.values()) {
      void promise.then((root) => {
        if (root !== null) disposeObject(root);
      });
    }
    this.models.clear();
  }
}

function materialsOf(mesh: THREE.Mesh): THREE.Material[] {
  const material = mesh.material;
  return Array.isArray(material) ? material : [material];
}

function texturesOf(material: THREE.Material): THREE.Texture[] {
  const out: THREE.Texture[] = [];
  for (const value of Object.values(material)) {
    if (value instanceof THREE.Texture) out.push(value);
  }
  return out;
}

/** Disposes the geometry and materials of a subtree (used for cached models). */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh) && !(child instanceof THREE.Points) && !(child instanceof THREE.Line)) return;
    child.geometry.dispose();
    for (const material of materialsOf(child as THREE.Mesh)) {
      for (const texture of texturesOf(material)) texture.dispose();
      material.dispose();
    }
  });
}
