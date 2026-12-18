// ============================================================
// WATER — animated coastal surface with sky reflection and foam
// ============================================================
//
// A flat blue plane was the single most "prototype" thing about the island.
// This replaces it with a PBR water surface: two scrolling ripple normal maps,
// image-based sky reflection (the material is a MeshStandardMaterial with a very
// low roughness, so the environment map feeds it for free), a gentle vertex
// swell, and shore foam driven by a depth mask that the world bakes once from
// the terrain heightfield.
//
// The mask is a DOM canvas — this module is only ever constructed from `World`,
// which is already browser-only. Nothing here is touched by the head-less soak.

import * as THREE from "three";
import type { AssetManager } from "./assets";

export interface WaterOptions {
  assets: AssetManager;
  /** Sea level (world units). */
  seaLevel: number;
  /** Width/depth of the water plane (world units). */
  size: number;
  /** Terrain sampler used to bake the shore mask. */
  heightAt: (x: number, z: number) => number;
  /** World extents covered by the mask (matches the terrain plane). */
  mapSize: number;
  /** Mask resolution in texels. */
  maskResolution?: number;
}

export interface WaterSurface {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  update(dt: number): void;
  dispose(): void;
}

const DEEP = new THREE.Color(0x0a2230);
const SHALLOW = new THREE.Color(0x2e6f74);
const FOAM = new THREE.Color(0xd9e6e4);

/**
 * Bakes a two-channel shore mask from the heightfield.
 *
 * R = foam (a narrow band right at the waterline, widening where the beach is
 *     flat), G = shallowness (0 in deep water, 1 at the shore) for the colour
 *     and transparency gradient.
 */
export function bakeShoreMask(
  heightAt: (x: number, z: number) => number,
  mapSize: number,
  seaLevel: number,
  resolution: number,
): Uint8Array {
  const data = new Uint8Array(resolution * resolution * 4);
  for (let py = 0; py < resolution; py++) {
    for (let px = 0; px < resolution; px++) {
      const x = (px / (resolution - 1) - 0.5) * mapSize;
      const z = (py / (resolution - 1) - 0.5) * mapSize;
      const depth = seaLevel - heightAt(x, z);
      const shallow = depth > 0 ? Math.max(0, 1 - depth / 9) : 0;
      const band = depth > 0 ? Math.max(0, 1 - Math.abs(depth - 0.35) / 1.1) : 0;
      const i = (py * resolution + px) * 4;
      data[i] = Math.round(band * 255);
      data[i + 1] = Math.round(shallow * 255);
      data[i + 2] = 0;
      data[i + 3] = 255;
    }
  }
  return data;
}

export function createWater(options: WaterOptions): WaterSurface {
  const { assets, seaLevel, size, heightAt, mapSize } = options;
  const resolution = options.maskResolution ?? 256;

  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = resolution;
  maskCanvas.height = resolution;
  const context = maskCanvas.getContext("2d");
  const maskData = bakeShoreMask(heightAt, mapSize, seaLevel, resolution);
  if (context !== null) {
    const image = context.createImageData(resolution, resolution);
    image.data.set(maskData);
    context.putImageData(image, 0, 0);
  }
  const shoreMask = new THREE.DataTexture(maskData, resolution, resolution, THREE.RGBAFormat);
  shoreMask.needsUpdate = true;
  shoreMask.magFilter = THREE.LinearFilter;
  shoreMask.minFilter = THREE.LinearMipmapLinearFilter;
  shoreMask.generateMipmaps = true;
  shoreMask.wrapS = THREE.ClampToEdgeWrapping;
  shoreMask.wrapT = THREE.ClampToEdgeWrapping;

  const geometry = new THREE.PlaneGeometry(size, size, 96, 96);
  geometry.rotateX(-Math.PI / 2);

  const material = new THREE.MeshStandardMaterial({
    color: DEEP,
    roughness: 0.08,
    metalness: 0.0,
    transparent: true,
    opacity: 0.94,
    envMapIntensity: 1.6,
    depthWrite: true,
  });
  material.name = "water:coast";

  const uniforms = {
    uTime: { value: 0 },
    uRipple: { value: null as THREE.Texture | null },
    uHasRipple: { value: 0 },
    uShore: { value: shoreMask as THREE.Texture },
    uDeep: { value: DEEP.clone() },
    uShallow: { value: SHALLOW.clone() },
    uFoam: { value: FOAM.clone() },
    uMapSize: { value: mapSize },
    uSwell: { value: 0.16 },
  };

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uTime;
        uniform float uSwell;
        varying vec3 vWaterWorld;
        varying float vSwell;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vec4 waterWorld = modelMatrix * vec4(transformed, 1.0);
        float swell =
          sin(waterWorld.x * 0.035 + uTime * 0.75) * 0.6 +
          sin(waterWorld.z * 0.048 - uTime * 0.55) * 0.4 +
          sin((waterWorld.x + waterWorld.z) * 0.019 + uTime * 0.31) * 0.5;
        transformed.y += swell * uSwell;
        vWaterWorld = waterWorld.xyz;
        vWaterWorld.y += swell * uSwell;
        vSwell = swell;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uTime;
        uniform sampler2D uRipple;
        uniform float uHasRipple;
        uniform sampler2D uShore;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        uniform vec3 uFoam;
        uniform float uMapSize;
        varying vec3 vWaterWorld;
        varying float vSwell;`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        vec2 shoreUv = vWaterWorld.xz / uMapSize + 0.5;
        vec4 shore = texture2D(uShore, shoreUv);
        float shallow = clamp(shore.g, 0.0, 1.0);
        float foamBand = clamp(shore.r, 0.0, 1.0);
        vec2 rippleUvA = vWaterWorld.xz * 0.06 + vec2(uTime * 0.021, uTime * 0.013);
        vec2 rippleUvB = vWaterWorld.xz * 0.021 - vec2(uTime * 0.011, uTime * 0.017);
        vec3 rippleA = (texture2D(uRipple, rippleUvA).xyz * 2.0 - 1.0) * uHasRipple;
        vec3 rippleB = (texture2D(uRipple, rippleUvB).xyz * 2.0 - 1.0) * uHasRipple;
        vec3 rippleBlend = rippleA + rippleB * 0.75;
        float foamNoise = 0.5 + 0.5 * sin(vWaterWorld.x * 0.6 + uTime * 1.6) * sin(vWaterWorld.z * 0.55 - uTime * 1.2);
        float foam = clamp(foamBand * (0.55 + foamNoise * 0.75), 0.0, 1.0);
        vec3 waterColour = mix(uDeep, uShallow, shallow * 0.85);
        waterColour = mix(waterColour, uFoam, foam * 0.85);
        diffuseColor.rgb *= waterColour;
        diffuseColor.a *= mix(0.62, 1.0, clamp(shallow + foam, 0.0, 1.0));`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(mix(0.06, 0.55, foam) + length(rippleBlend.xy) * 0.06, 0.03, 0.9);`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `vec3 waterN = normalize(vec3(rippleBlend.x * 0.55, 1.0, rippleBlend.z * 0.55));
        normal = normalize((viewMatrix * vec4(waterN, 0.0)).xyz);`,
      );
  };

  const adoptRipple = (texture: THREE.Texture): void => {
    uniforms.uRipple.value = texture;
    uniforms.uHasRipple.value = 1;
    material.needsUpdate = true;
  };
  const ripple = assets.file("textures/water_normal.webp", "normal", adoptRipple);
  if (ripple !== null) adoptRipple(ripple);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = seaLevel - 0.06;
  mesh.receiveShadow = false;
  mesh.name = "water";
  mesh.frustumCulled = false;

  let time = 0;
  return {
    mesh,
    update: (dt: number) => {
      time += dt;
      uniforms.uTime.value = time;
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
      shoreMask.dispose();
    },
  };
}

/* ---------------------------------------------------------------- the wake */

/** One point of a boat's wake: where the stern was and when it was there. */
interface WakeSample {
  x: number;
  z: number;
  /** Unit heading at the time the sample was laid down. */
  hx: number;
  hz: number;
  /** Seconds since the sample was laid. */
  age: number;
  /** Speed at the time (the ribbon width follows it). */
  speed: number;
}

/**
 * The ribbon a boat leaves behind it (task 5J).
 *
 * A fixed-length ring of stern samples becomes a triangle strip in world space:
 * two vertices per sample, a triangle pair per pair of samples. Width and
 * brightness both fade with age, which reads as foam settling behind the hull,
 * and the whole thing is exactly one draw call with no per-frame allocation —
 * the attribute arrays are sized once and rewritten in place.
 *
 * This is the only part of `water.ts` the head-less soak builds (no canvas, no
 * textures, no DOM), which is why it lives in this file rather than in the
 * renderer.
 */
export class WakeTrail {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  /** Seconds a sample survives before it fades out. */
  readonly life = 2.6;
  private readonly maxPoints: number;
  private readonly width: number;
  private readonly samples: WakeSample[] = [];
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  private laid = 0;

  constructor(maxPoints = 36, width = 2.8) {
    this.maxPoints = Math.max(4, Math.round(maxPoints));
    this.width = width;
    this.positions = new Float32Array(this.maxPoints * 2 * 3);
    this.colors = new Float32Array(this.maxPoints * 2 * 3);
    const index: number[] = [];
    for (let i = 0; i < this.maxPoints - 1; i += 1) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute("color", new THREE.BufferAttribute(this.colors, 3));
    this.geometry.setIndex(index);
    this.geometry.setDrawRange(0, 0);
    this.material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.55,
      // Additive so "faded" is genuinely invisible against the sea.
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = "wake";
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /** Samples a stern position. Called once per frame while the hull is moving. */
  push(x: number, z: number, heading: number, speed: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(heading)) return;
    if (!Number.isFinite(speed) || speed < 0.6) return;
    this.samples.push({
      x,
      z,
      hx: Math.sin(heading),
      hz: Math.cos(heading),
      age: 0,
      speed: Math.min(24, speed),
    });
    this.laid += 1;
    while (this.samples.length > this.maxPoints) this.samples.shift();
  }

  /** Ages the samples and rewrites the strip. */
  update(dt: number): void {
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    for (let i = this.samples.length - 1; i >= 0; i -= 1) {
      const s = this.samples[i];
      s.age += step;
      if (s.age >= this.life) this.samples.splice(i, 1);
    }
    const n = this.samples.length;
    if (n < 2) {
      this.geometry.setDrawRange(0, 0);
      return;
    }
    for (let i = 0; i < n; i += 1) {
      const s = this.samples[i];
      const fade = 1 - s.age / this.life;
      const half = (this.width * (0.25 + s.speed / 20) * (0.35 + fade * 0.65)) / 2;
      // Perpendicular to the heading the stern had when the sample was laid.
      const px = s.hz * half;
      const pz = -s.hx * half;
      const o = i * 6;
      this.positions[o] = s.x + px;
      this.positions[o + 1] = 0.04 + fade * 0.03;
      this.positions[o + 2] = s.z + pz;
      this.positions[o + 3] = s.x - px;
      this.positions[o + 4] = 0.04 + fade * 0.03;
      this.positions[o + 5] = s.z - pz;
      const shade = 0.15 + fade * 0.85;
      this.colors[o] = shade;
      this.colors[o + 1] = shade;
      this.colors[o + 2] = shade;
      this.colors[o + 3] = shade;
      this.colors[o + 4] = shade;
      this.colors[o + 5] = shade;
    }
    const posAttr = this.geometry.getAttribute("position") as THREE.BufferAttribute;
    const colAttr = this.geometry.getAttribute("color") as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    this.geometry.setDrawRange(0, (n - 1) * 6);
  }

  /** Samples currently in the ribbon (the soak counts these). */
  get size(): number {
    return this.samples.length;
  }

  /** Samples laid down since construction (the soak counts these). */
  get laidTotal(): number {
    return this.laid;
  }

  clear(): void {
    this.samples.length = 0;
    this.geometry.setDrawRange(0, 0);
  }

  dispose(): void {
    this.clear();
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
