// ============================================================
// TERRAIN — layered PBR splat material for the island mesh
// ============================================================
//
// The island used to be one vertex-coloured plane with a painted canvas on top,
// which is why it read as a flat green sheet: no surface detail, no normal
// response, no material distinction between a meadow, a cliff face and a road.
//
// This module replaces it with five real layers — grass, dirt, cliff rock,
// beach sand and weathered asphalt — blended in the fragment shader from three
// per-vertex attributes that the world bakes while it builds the heightfield:
//
//   aLayer  = (grass, dirt, rock) weights from slope + altitude
//   aSand   = beach proximity (altitude above the water line)
//   aRoad   = distance to the road network (asphalt)
//
// Baking the weights into the mesh has a deliberate side effect: the blend is a
// plain data problem, so `terrainWeights()` can be unit-tested head-lessly and
// the shader is guaranteed to agree with it.

import * as THREE from "three";
import type { AssetManager, TextureName } from "./assets";



export interface TerrainWeights {
  grass: number;
  dirt: number;
  rock: number;
  sand: number;
  road: number;
}

/** Altitude band where the beach transitions to grass (metres above the sea). */
export const SHORE_TOP = 3.4;
export const SHORE_BOTTOM = 1.9;
/** Slope (0 = flat, 1 = vertical) where rock takes over from soil. */
export const ROCK_SLOPE_START = 0.42;
export const ROCK_SLOPE_FULL = 0.72;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * Layer weights for one point of the heightfield.
 *
 * `slope` is `1 - normal.y` of the terrain triangle, `road` is the 0..1 mask
 * the road network bakes, and `height` is metres above sea level.
 */
export function terrainWeights(height: number, slope: number, road: number): TerrainWeights {
  // Layered partition: each mask claims the ground that is left over, so the
  // four soil weights always sum to exactly one. Order matters — a beach is
  // sand even where the slope is steep, and a cliff above the tideline is rock
  // even where the altitude would otherwise suggest soil.
  const sand = 1 - smoothstep(SHORE_BOTTOM, SHORE_TOP, height);
  const rockRaw = clamp01(
    smoothstep(ROCK_SLOPE_START, ROCK_SLOPE_FULL, slope) + smoothstep(38, 52, height) * 0.55,
  );
  const rock = rockRaw * (1 - sand);
  // Dirt takes the mid slopes and the higher ground; grass keeps what is flat,
  // low and gentle.
  const dirtRaw = smoothstep(6, 26, height) * 0.75 + smoothstep(0.16, 0.4, slope) * 0.7;
  const dirt = clamp01(dirtRaw) * clamp01(1 - rock - sand);
  const grass = clamp01(1 - rock - dirt - sand);

  const roadMask = clamp01(road);
  const soil = 1 - roadMask;
  return {
    grass: grass * soil,
    dirt: dirt * soil,
    rock: rock * soil,
    sand: sand * soil,
    road: roadMask,
  };
}

/** Converts weights into the three channel the shader reads. */
export function weightChannels(weights: TerrainWeights): { layer: THREE.Vector3; sand: number; road: number } {
  return {
    layer: new THREE.Vector3(weights.grass, weights.dirt, weights.rock),
    sand: weights.sand,
    road: weights.road,
  };
}

export interface TerrainSurface {
  material: THREE.MeshStandardMaterial;
  /** Re-reads the asset cache; call once per frame while loading. */
  refresh(): void;
  dispose(): void;
}

/** Fallback albedo per layer, matched to the averages of the shipped maps. */
const FALLBACK = {
  grass: new THREE.Color(0x5f6f3c),
  dirt: new THREE.Color(0x7d6a4e),
  rock: new THREE.Color(0x7c7a74),
  sand: new THREE.Color(0xb3a179),
  road: new THREE.Color(0x35383b),
};

interface LayerUniforms {
  color: THREE.IUniform<THREE.Texture | null>;
  normal: THREE.IUniform<THREE.Texture | null>;
  roughness: THREE.IUniform<THREE.Texture | null>;
  has: THREE.IUniform<number>;
  tile: number;
}

export function createTerrainMaterial(assets: AssetManager): TerrainSurface {
  const uniforms = {
    uGrassColor: { value: null as THREE.Texture | null },
    uGrassNormal: { value: null as THREE.Texture | null },
    uGrassRough: { value: null as THREE.Texture | null },
    uHasGrass: { value: 0 },
    uDirtColor: { value: null as THREE.Texture | null },
    uDirtNormal: { value: null as THREE.Texture | null },
    uDirtRough: { value: null as THREE.Texture | null },
    uHasDirt: { value: 0 },
    uRockColor: { value: null as THREE.Texture | null },
    uRockNormal: { value: null as THREE.Texture | null },
    uRockRough: { value: null as THREE.Texture | null },
    uHasRock: { value: 0 },
    uSandColor: { value: null as THREE.Texture | null },
    uHasSand: { value: 0 },
    uRoadColor: { value: null as THREE.Texture | null },
    uRoadRough: { value: null as THREE.Texture | null },
    uHasRoad: { value: 0 },
    uGrassTint: { value: FALLBACK.grass },
    uDirtTint: { value: FALLBACK.dirt },
    uRockTint: { value: FALLBACK.rock },
    uSandTint: { value: FALLBACK.sand },
    uRoadTint: { value: FALLBACK.road },
    uNormalStrength: { value: 1.15 },
  };

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.95,
    metalness: 0.02,
    dithering: true,
  });
  material.name = "terrain:splat";

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec3 aLayer;
        attribute float aSand;
        attribute float aRoad;
        varying vec3 vTerrainWorld;
        varying vec3 vTerrainLayer;
        varying float vTerrainSand;
        varying float vTerrainRoad;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vTerrainWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTerrainLayer = aLayer;
        vTerrainSand = aSand;
        vTerrainRoad = aRoad;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vTerrainWorld;
        varying vec3 vTerrainLayer;
        varying float vTerrainSand;
        varying float vTerrainRoad;
        uniform sampler2D uGrassColor;
        uniform sampler2D uGrassNormal;
        uniform sampler2D uGrassRough;
        uniform float uHasGrass;
        uniform sampler2D uDirtColor;
        uniform sampler2D uDirtNormal;
        uniform sampler2D uDirtRough;
        uniform float uHasDirt;
        uniform sampler2D uRockColor;
        uniform sampler2D uRockNormal;
        uniform sampler2D uRockRough;
        uniform float uHasRock;
        uniform sampler2D uSandColor;
        uniform float uHasSand;
        uniform sampler2D uRoadColor;
        uniform sampler2D uRoadRough;
        uniform float uHasRoad;
        uniform vec3 uGrassTint;
        uniform vec3 uDirtTint;
        uniform vec3 uRockTint;
        uniform vec3 uSandTint;
        uniform vec3 uRoadTint;
        uniform float uNormalStrength;`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        vec2 terrainUv = vTerrainWorld.xz;
        vec3 layerW = max(vTerrainLayer, vec3(0.0005));
        layerW /= (layerW.x + layerW.y + layerW.z);
        float wSand = clamp(vTerrainSand, 0.0, 1.0);
        float wRoad = clamp(vTerrainRoad, 0.0, 1.0);

        vec3 grassAlbedo = mix(uGrassTint, texture2D(uGrassColor, terrainUv / 4.0).rgb, uHasGrass);
        vec3 dirtAlbedo = mix(uDirtTint, texture2D(uDirtColor, terrainUv / 5.0).rgb, uHasDirt);
        vec3 rockAlbedo = mix(uRockTint, texture2D(uRockColor, terrainUv / 6.5).rgb, uHasRock);
        vec3 sandAlbedo = mix(uSandTint, texture2D(uSandColor, terrainUv / 5.0).rgb, uHasSand);
        vec3 roadAlbedo = mix(uRoadTint, texture2D(uRoadColor, terrainUv / 7.0).rgb, uHasRoad);

        vec3 terrainAlbedo = grassAlbedo * layerW.x + dirtAlbedo * layerW.y + rockAlbedo * layerW.z;
        terrainAlbedo = mix(terrainAlbedo, sandAlbedo, wSand);
        terrainAlbedo = mix(terrainAlbedo, roadAlbedo, wRoad);
        diffuseColor.rgb *= terrainAlbedo;`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        float grassRough = mix(0.94, texture2D(uGrassRough, terrainUv / 4.0).g, uHasGrass);
        float dirtRough = mix(0.96, texture2D(uDirtRough, terrainUv / 5.0).g, uHasDirt);
        float rockRough = mix(0.88, texture2D(uRockRough, terrainUv / 6.5).g, uHasRock);
        float roadRough = mix(0.9, texture2D(uRoadRough, terrainUv / 7.0).g, uHasRoad);
        float terrainRough = grassRough * layerW.x + dirtRough * layerW.y + rockRough * layerW.z;
        terrainRough = mix(terrainRough, 0.95, wSand);
        terrainRough = mix(terrainRough, roadRough, wRoad);
        roughnessFactor = clamp(terrainRough, 0.04, 1.0);`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `// World-space splat normals: the terrain's tangent frame is the XZ plane,
        // so a layer normal map can be treated as a Y-up perturbation and pushed
        // into view space with the current view matrix (no tangents required).
        vec3 grassN = (texture2D(uGrassNormal, terrainUv / 4.0).xyz * 2.0 - 1.0) * uHasGrass;
        vec3 dirtN = (texture2D(uDirtNormal, terrainUv / 5.0).xyz * 2.0 - 1.0) * uHasDirt;
        vec3 rockN = (texture2D(uRockNormal, terrainUv / 6.5).xyz * 2.0 - 1.0) * uHasRock;
        vec3 blendN = grassN * layerW.x + dirtN * layerW.y + rockN * layerW.z;
        blendN = mix(blendN, vec3(0.0), wRoad * 0.85);
        vec3 worldN = normalize(vec3(blendN.x * uNormalStrength, 1.0, blendN.z * uNormalStrength));
        normal = normalize((viewMatrix * vec4(worldN, 0.0)).xyz);`,
      );
  };

  const layers: {
    name: TextureName;
    color: THREE.IUniform<THREE.Texture | null>;
    normal?: THREE.IUniform<THREE.Texture | null>;
    rough?: THREE.IUniform<THREE.Texture | null>;
    has: THREE.IUniform<number>;
  }[] = [
    { name: "grass", color: uniforms.uGrassColor, normal: uniforms.uGrassNormal, rough: uniforms.uGrassRough, has: uniforms.uHasGrass },
    { name: "dirt", color: uniforms.uDirtColor, normal: uniforms.uDirtNormal, rough: uniforms.uDirtRough, has: uniforms.uHasDirt },
    { name: "rock", color: uniforms.uRockColor, normal: uniforms.uRockNormal, rough: uniforms.uRockRough, has: uniforms.uHasRock },
    { name: "sand", color: uniforms.uSandColor, has: uniforms.uHasSand },
    { name: "road", color: uniforms.uRoadColor, rough: uniforms.uRoadRough, has: uniforms.uHasRoad },
  ];

  let lastSignature = "";

  const refresh = (): void => {
    let signature = "";
    for (const layer of layers) {
      const color = assets.texture(layer.name, "color");
      const normal = layer.normal === undefined ? null : assets.texture(layer.name, "normal");
      const rough = layer.rough === undefined ? null : assets.texture(layer.name, "roughness");
      signature += `${color === null ? 0 : 1}${normal === null ? 0 : 1}${rough === null ? 0 : 1}`;
      layer.color.value = color;
      if (layer.normal !== undefined) layer.normal.value = normal;
      if (layer.rough !== undefined) layer.rough.value = rough;
      layer.has.value = color === null ? 0 : 1;
    }
    if (signature !== lastSignature) {
      lastSignature = signature;
      material.needsUpdate = true;
    }
  };

  refresh();

  return {
    material,
    refresh,
    dispose: () => {
      material.dispose();
    },
  };
}

export interface HeightSampler {
  (x: number, z: number): number;
}

/**
 * Bakes the splat attributes onto a heightfield mesh (already displaced).
 *
 * `slope` is derived from the height gradient so the weight is independent of
 * the triangle size — a coarse and a fine mesh classify the same point the same
 * way, which is what the unit tests pin down.
 */
export function bakeTerrainAttributes(
  geometry: THREE.BufferGeometry,
  heightAt: HeightSampler,
  roadDistance: (x: number, z: number) => number,
  roadWidth = 5.5,
): void {
  const position = geometry.getAttribute("position");
  const count = position.count;
  const layers = new Float32Array(count * 3);
  const sand = new Float32Array(count);
  const road = new Float32Array(count);
  const eps = 1.2;

  for (let i = 0; i < count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const y = position.getY(i);
    const dhdx = (heightAt(x + eps, z) - heightAt(x - eps, z)) / (2 * eps);
    const dhdz = (heightAt(x, z + eps) - heightAt(x, z - eps)) / (2 * eps);
    const normal = new THREE.Vector3(-dhdx, 1, -dhdz).normalize();
    const slope = 1 - normal.y;
    const roadMask = 1 - smoothstep(roadWidth * 0.55, roadWidth, roadDistance(x, z));
    const weights = terrainWeights(y, slope, roadMask);
    const channels = weightChannels(weights);
    layers[i * 3] = channels.layer.x;
    layers[i * 3 + 1] = channels.layer.y;
    layers[i * 3 + 2] = channels.layer.z;
    sand[i] = channels.sand;
    road[i] = channels.road;
  }

  geometry.setAttribute("aLayer", new THREE.BufferAttribute(layers, 3));
  geometry.setAttribute("aSand", new THREE.BufferAttribute(sand, 1));
  geometry.setAttribute("aRoad", new THREE.BufferAttribute(road, 1));
}
