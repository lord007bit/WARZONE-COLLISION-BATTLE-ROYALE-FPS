// ============================================================
// SKY — atmosphere, sun, lighting, weather presets
// ============================================================
import * as THREE from "three";
import { clamp } from "./utils";
import { cloudLayerAlpha, cloudLayerColor } from "./lighting";
import { lightningSunBoost } from "./landmarks";

/** The two deck altitudes (metres): one under the flight path, one above it. */
const CLOUD_DECK_ALTITUDES: readonly number[] = [188, 320];

import {
  WEATHERS,
  weatherParams,
  type WeatherKind,
  type WeatherParams,
  type WeatherPreset,
} from "./weather";

// Weather presets, kinds and blending live in the pure `weather.ts` domain
// module (Phase 2B) so the schedule and the interpolation can be verified
// without a WebGL context. This file only applies them to the scene.
export { WEATHERS } from "./weather";
export type { WeatherKind, WeatherParams, WeatherPreset } from "./weather";

const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_Position.z = gl_Position.w; // depth = far
}
`;

const SKY_FRAG = `
varying vec3 vDir;
uniform vec3 topColor;
uniform vec3 horizonColor;
uniform vec3 sunColor;
uniform vec3 sunDir;
uniform float cloud;
uniform float time;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p);
  f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x),
             mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
}
float fbm(vec2 p){
  float s = 0.0; float a = 0.5;
  for(int i=0;i<4;i++){ s += noise(p)*a; p *= 2.13; a *= 0.5; }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(horizonColor, topColor, pow(h, 0.62));
  // sun disc + halo
  float sd = max(dot(d, normalize(sunDir)), 0.0);
  col += sunColor * pow(sd, 900.0) * 3.0;
  col += sunColor * pow(sd, 18.0) * 0.22;
  // clouds on upper dome
  if (d.y > 0.02) {
    vec2 uv = d.xz / (d.y + 0.12);
    float cl = fbm(uv * 1.4 + vec2(time * 0.008, 0.0));
    cl = smoothstep(1.0 - cloud * 0.55, 1.05 - cloud * 0.2, cl);
    vec3 cloudCol = mix(vec3(0.95), horizonColor * 0.9, 0.35);
    float fade = smoothstep(0.02, 0.2, d.y);
    col = mix(col, cloudCol, cl * 0.75 * fade);
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

/**
 * A soft, tiling cloud texture built without a canvas (task 5D).
 *
 * A `DataTexture` keeps `SkyEnv` constructible in a head-less test and avoids a
 * 1-frame hitch on the first altitude frame. The pattern is two octaves of
 * integer-hash value noise, which tiles exactly because the hash wraps on 8.
 */
function cloudTexture(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const hash = (x: number, y: number): number => {
    const h = (x * 374761393 + y * 668265263) & 0x7fffffff;
    return ((h ^ (h >> 13)) & 0xff) / 255;
  };
  const smooth = (v: number) => v * v * (3 - 2 * v);
  const noise = (x: number, y: number): number => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = smooth(x - xi);
    const yf = smooth(y - yi);
    const w = 8;
    const a = hash(((xi % w) + w) % w, ((yi % w) + w) % w);
    const b = hash((((xi + 1) % w) + w) % w, ((yi % w) + w) % w);
    const c = hash(((xi % w) + w) % w, (((yi + 1) % w) + w) % w);
    const d = hash((((xi + 1) % w) + w) % w, (((yi + 1) % w) + w) % w);
    return (a + (b - a) * xf) * (1 - yf) + (c + (d - c) * xf) * yf;
  };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = (x / size) * 8;
      const v = (y / size) * 8;
      // Sparser and softer than the 5D draft: the deck must read as broken
      // cloud, not as an opaque sheet (task 5G.0).
      const n = noise(u, v) * 0.6 + noise(u * 2, v * 2) * 0.4;
      const alpha = Math.max(0, Math.min(0.85, (n - 0.52) * 1.9));
      const i = (y * size + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  tex.needsUpdate = true;
  return tex;
}

export class SkyEnv {
  scene: THREE.Scene;
  dome: THREE.Mesh;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  mat: THREE.ShaderMaterial;
  preset: WeatherPreset = WEATHERS.clear;
  /** Flattened, interpolatable form of the current condition (weather.ts). */
  params: WeatherParams = weatherParams("clear");
  /** 0..1 rain intensity currently applied (drives lightning + ripples). */
  rainLevel = 0;
  time = 0;
  dayProgress = 0; // 0..1 over match, sun slowly sets
  lightning = 0;

  /** Cloud deck, seen from the insertion altitude (shared with 5G). */
  cloudDeck: THREE.Group = new THREE.Group();
  private cloudTex: THREE.DataTexture;
  private cloudMat: THREE.MeshBasicMaterial;
  private cloudGeo: THREE.PlaneGeometry | null = null;

  constructor(scene: THREE.Scene, quality: string) {
    this.scene = scene;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: {
        topColor: { value: new THREE.Color(0x2e6fb8) },
        horizonColor: { value: new THREE.Color(0xbfd9e8) },
        sunColor: { value: new THREE.Color(0xfff2d8) },
        sunDir: { value: new THREE.Vector3(0, 1, 0) },
        cloud: { value: 0.25 },
        time: { value: 0 },
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1800, 24, 16), this.mat);
    this.dome.frustumCulled = false;
    scene.add(this.dome);

    // ---- cloud deck (task 5D, calibrated in 5G.0) ----
    // Two flat planes, one above the flight path and one below it, so the
    // aircraft can be *in* weather rather than always above it. Two draws total.
    //
    // 5G.0: the 5D draft drew these at `cloud * 1.5 + 0.15` opacity of pure
    // white — 52 % on a clear day and 100 % in fog — across a 2600 m plane that
    // the insertion camera (240 m) sits *between*. That was the washed-out
    // playtest: a white sheet over the island for the whole cinematic. The alpha
    // now comes from `lighting.cloudLayerAlpha` (≤ 0.22, zero within 34 m of the
    // plane, zero below 58 m) and the colour is the live sky horizon held 28 %
    // toward white, so the deck is part of the sky rather than a light source.
    this.cloudTex = cloudTexture();
    this.cloudMat = new THREE.MeshBasicMaterial({
      map: this.cloudTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.cloudMat.color.setHex(cloudLayerColor(WEATHERS.clear.skyHorizon));
    const geo = new THREE.PlaneGeometry(2600, 2600);
    this.cloudGeo = geo;
    for (const y of CLOUD_DECK_ALTITUDES) {
      const deck = new THREE.Mesh(geo, this.cloudMat.clone());
      deck.rotation.x = -Math.PI / 2;
      deck.position.y = y;
      deck.frustumCulled = false;
      deck.renderOrder = -1;
      this.cloudDeck.add(deck);
    }
    this.cloudDeck.visible = false;
    scene.add(this.cloudDeck);

    // The rig is one key light + a hemispheric fill + a *calibrated* HDRI bounce
    // (see `weather.ts`). There is deliberately no ambient light: a constant
    // white ambient on top of the IBL was one of the sources of the flat,
    // over-bright look Phase 4B removed.
    this.sun = new THREE.DirectionalLight(WEATHERS.clear.sunColor, WEATHERS.clear.sunIntensity);
    this.sun.castShadow = quality !== "low";
    scene.add(this.sun);
    scene.add(this.sun.target);
    this.applyShadowQuality(quality);

    this.hemi = new THREE.HemisphereLight(
      WEATHERS.clear.hemiSky,
      WEATHERS.clear.hemiGround,
      WEATHERS.clear.hemiIntensity,
    );
    scene.add(this.hemi);

    scene.fog = new THREE.FogExp2(WEATHERS.clear.fogColor, WEATHERS.clear.fogDensity);
  }

  /**
   * Fits the sun's shadow frustum around the player.
   *
   * The cascade is a single tight orthographic box that follows the camera: the
   * extent is kept as small as the quality allows (60 m on low, 110 m on high)
   * and the focus is snapped to whole shadow texels, which is what removes the
   * shimmer on thin geometry like railings and window frames.
   */
  applyShadowQuality(quality: string) {
    const q = quality === "high" ? "high" : quality === "medium" ? "medium" : "low";
    const size = q === "high" ? 2048 : q === "medium" ? 1536 : 1024;
    this.shadowExtent = q === "high" ? 110 : q === "medium" ? 85 : 60;
    this.sun.castShadow = q !== "low";
    this.sun.shadow.mapSize.set(size, size);
    if (this.sun.shadow.map !== null) {
      this.sun.shadow.map.dispose();
      this.sun.shadow.map = null;
    }
    const cam = this.sun.shadow.camera;
    cam.near = 1;
    cam.far = this.shadowExtent * 4;
    cam.left = -this.shadowExtent;
    cam.right = this.shadowExtent;
    cam.top = this.shadowExtent;
    cam.bottom = -this.shadowExtent;
    cam.updateProjectionMatrix();
    // Bias is a function of texel size: finer maps need less of it.
    this.sun.shadow.bias = -0.00035 * (this.shadowExtent / 90);
    this.sun.shadow.normalBias = 0.018 + this.shadowExtent * 0.00012;
    this.sun.shadow.radius = 2.4;
    this.shadowTexel = (this.shadowExtent * 2) / size;
  }

  /** World-space extent of the fitted shadow frustum (metres). */
  shadowExtent = 90;
  private shadowTexel = 0.09;

  /**
   * Applies a locked preset immediately (match start, locked weather).
   * Delegates to `setWeatherParams` so there is exactly one write path.
   */
  setWeather(p: WeatherPreset) {
    this.setWeatherParams(weatherParams(p.kind), p);
  }

  /**
   * Applies already-blended weather. Called by the dynamic scheduler as a
   * transition progresses: it writes the same handful of uniforms regardless of
   * how large the change is, so a transition costs no more than a steady frame.
   */
  setWeatherParams(params: WeatherParams, preset: WeatherPreset) {
    this.params = params;
    this.preset = preset;
    this.rainLevel = params.rainLevel;
    this.mat.uniforms.topColor.value.set(params.skyTop);
    this.mat.uniforms.horizonColor.value.set(params.skyHorizon);
    this.mat.uniforms.sunColor.value.set(params.sunColor);
    this.mat.uniforms.cloud.value = params.cloud;
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.set(params.fogColor);
    fog.density = params.fogDensity;
    this.hemi.color.set(params.hemiSky);
    this.hemi.groundColor.set(params.hemiGround);
    this.hemi.intensity = params.hemiIntensity;
    this.sun.color.set(params.sunColor);
    // 5G.0: exposure is **not** written here. `RenderPipeline.setExposure` is the
    // single writer, because it also applies the player's Brightness slider; a
    // weather transition that wrote `renderer.toneMappingExposure` directly used
    // to silently discard that multiplier. The two IBL strengths stay here: the
    // HDRI is sky bounce, not a second key light, so it stays well under 0.5.
    this.scene.environmentIntensity = params.envIntensity;
    this.scene.backgroundIntensity = params.bgIntensity;
    this.updateSun(new THREE.Vector3());
  }

  updateSun(focus: THREE.Vector3) {
    const p = this.params;
    const elev = (p.sunElev - this.dayProgress * 14) * (Math.PI / 180);
    const azim = p.sunAzim * (Math.PI / 180);
    const dir = new THREE.Vector3(
      Math.cos(elev) * Math.sin(azim),
      Math.sin(elev),
      Math.cos(elev) * Math.cos(azim)
    );
    this.mat.uniforms.sunDir.value.copy(dir);
    // Snap to the shadow texel grid so the shadow map does not crawl.
    const texel = this.shadowTexel;
    const snapX = Math.round(focus.x / texel) * texel;
    const snapZ = Math.round(focus.z / texel) * texel;
    this.sun.position.set(snapX, 0, snapZ).addScaledVector(dir, 220);
    this.sun.target.position.set(snapX, 0, snapZ);
    this.sun.target.updateMatrixWorld();
    const horizon = clamp(dir.y * 3, 0.15, 1);
    // The strike envelope is clamped by `lightningSunBoost` (≤ 2.4), so a
    // lightning flash can lift the key light but never blow the frame out, and
    // it always decays back to the preset (task 5G).
    this.sun.intensity = p.sunIntensity * horizon + lightningSunBoost(this.lightning);
  }

  update(dt: number, focus: THREE.Vector3) {
    this.time += dt;
    this.mat.uniforms.time.value = this.time;
    if (this.lightning > 0) this.lightning = Math.max(0, this.lightning - dt * 4);
    this.updateSun(focus);
    this.dome.position.set(focus.x, 0, focus.z);

    // Cloud deck: an atmospheric layer, never a sheet. Each plane fades in with
    // its *distance* from the camera, so the insertion camera at 240 m sees the
    // 188 m deck as haze rather than as 52 % white (task 5G.0).
    const alt = focus.y;
    const tint = cloudLayerColor(this.params.skyHorizon, clamp(this.params.sunElev / 45, 0.3, 1));
    let anyVisible = false;
    for (const deck of this.cloudDeck.children) {
      const mesh = deck as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
      const alpha = cloudLayerAlpha(alt, deck.position.y, this.params.cloud);
      mesh.material.opacity = alpha;
      mesh.material.color.setHex(tint);
      mesh.visible = alpha > 0.004;
      if (mesh.visible) anyVisible = true;
    }
    this.cloudDeck.visible = anyVisible;
    if (anyVisible) this.cloudDeck.position.set(focus.x, 0, focus.z);
  }

  /**
   * Applies the wind offset the ambient director computed (task 5G).
   *
   * The deck's scroll used to be advanced here, which meant two systems owned
   * one texture offset once the ambient layer arrived. `AmbientDirector` now
   * owns the wind (it also drives the dust and the tracers), and this is the
   * single write into the deck's `offset`.
   */
  driftCloud(x: number, y: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.cloudTex.offset.set(x, y);
  }

  flash() {
    this.lightning = 1;
  }

  /** Releases the cloud deck's geometry, materials and texture (task 5D). */
  dispose() {
    for (const deck of this.cloudDeck.children) {
      const mesh = deck as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
      mesh.material.dispose();
    }
    // One shared plane geometry across both decks: dispose it exactly once.
    this.cloudGeo?.dispose();
    this.cloudGeo = null;
    this.cloudDeck.clear();
    this.cloudTex.dispose();
    this.cloudMat.dispose();
    this.cloudDeck.removeFromParent();
  }
}
