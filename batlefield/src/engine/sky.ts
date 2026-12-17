// ============================================================
// Atmospheric Sky Dome, Volumetric-Feel Clouds, PMREM & Weather
// ============================================================
import * as THREE from "three";
import { WeatherKind } from "./types";
import { clamp, lerp } from "./math";

export interface WeatherPreset {
  kind: WeatherKind;
  label: string;
  sunElev: number;
  sunAzim: number;
  sunColor: number;
  sunIntensity: number;
  skyZenith: number;
  skyMid: number;
  skyHorizon: number;
  fogColor: number;
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  cloudCover: number;
  cloudLit: number;
  cloudDark: number;
  rain: boolean;
  exposure: number;
  nightGlow: number;
  stars: number;
}

export const WEATHER_PRESETS: Record<WeatherKind, WeatherPreset> = {
  clear: {
    kind: "clear",
    label: "CLEAR DAY",
    sunElev: 42,
    sunAzim: 48,
    sunColor: 0xfff1d6,
    sunIntensity: 3.1,
    skyZenith: 0x1e5799,
    skyMid: 0x5696cc,
    skyHorizon: 0xcfe2ec,
    fogColor: 0xc2d8e4,
    fogDensity: 0.00068,
    hemiSky: 0x9ec6ea,
    hemiGround: 0x4f5a42,
    hemiIntensity: 1.05,
    cloudCover: 0.38,
    cloudLit: 0xffffff,
    cloudDark: 0x8ea4b8,
    rain: false,
    exposure: 1.06,
    nightGlow: 0.18,
    stars: 0,
  },
  dusk: {
    kind: "dusk",
    label: "GOLDEN HOUR",
    sunElev: 13,
    sunAzim: 242,
    sunColor: 0xffa454,
    sunIntensity: 3.0,
    skyZenith: 0x1a2a54,
    skyMid: 0x5a4c74,
    skyHorizon: 0xf59a56,
    fogColor: 0xc48b69,
    fogDensity: 0.00088,
    hemiSky: 0x9e84b0,
    hemiGround: 0x3d332a,
    hemiIntensity: 0.85,
    cloudCover: 0.46,
    cloudLit: 0xffbd7a,
    cloudDark: 0x483c59,
    rain: false,
    exposure: 1.12,
    nightGlow: 1.35,
    stars: 0.45,
  },
  rain: {
    kind: "rain",
    label: "STORM FRONT",
    sunElev: 32,
    sunAzim: 110,
    sunColor: 0xc8d6e0,
    sunIntensity: 1.25,
    skyZenith: 0x222c36,
    skyMid: 0x43525f,
    skyHorizon: 0x73838f,
    fogColor: 0x677782,
    fogDensity: 0.00165,
    hemiSky: 0x7c8f9e,
    hemiGround: 0x2e362c,
    hemiIntensity: 0.88,
    cloudCover: 0.88,
    cloudLit: 0x8d9ca8,
    cloudDark: 0x2f3a44,
    rain: true,
    exposure: 1.0,
    nightGlow: 0.95,
    stars: 0,
  },
  overcast: {
    kind: "overcast",
    label: "MISTY DAWN",
    sunElev: 24,
    sunAzim: 135,
    sunColor: 0xe6e2d5,
    sunIntensity: 1.75,
    skyZenith: 0x4e6478,
    skyMid: 0x8498a6,
    skyHorizon: 0xc2cbd0,
    fogColor: 0xb5c0c4,
    fogDensity: 0.00195,
    hemiSky: 0xaab8c2,
    hemiGround: 0x495244,
    hemiIntensity: 1.0,
    cloudCover: 0.72,
    cloudLit: 0xdce2e6,
    cloudDark: 0x6c7a85,
    rain: false,
    exposure: 1.04,
    nightGlow: 0.55,
    stars: 0,
  },
};

const SKY_VERT = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vWorldDir = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_Position.z = gl_Position.w * 0.9999;
}
`;

const SKY_FRAG = /* glsl */ `
varying vec3 vWorldDir;
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform vec3 uCloudLit;
uniform vec3 uCloudDark;
uniform float uCloudCover;
uniform float uTime;
uniform float uStars;
uniform float uFlash;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = rot * p * 2.05;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 d = normalize(vWorldDir);
  float h = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.28, h));
  col = mix(col, uZenith, smoothstep(0.22, 0.88, h));

  // Subtle below-horizon fade
  if (d.y < 0.0) {
    col = mix(uHorizon, uHorizon * 0.55, clamp(-d.y * 5.0, 0.0, 1.0));
  }

  // Sun disc + Mie scattering glow
  vec3 sd = normalize(uSunDir);
  float cosT = max(dot(d, sd), 0.0);
  col += uSunColor * pow(cosT, 6.0) * 0.22;
  col += uSunColor * pow(cosT, 48.0) * 0.35;
  float sunDisc = smoothstep(0.99935, 0.99975, cosT);
  col += uSunColor * sunDisc * 3.2;

  // Stars at dusk
  if (uStars > 0.01 && d.y > 0.12) {
    vec2 sp = floor(d.xz / (d.y + 0.3) * 260.0);
    float st = step(0.996, hash(sp));
    col += vec3(0.9, 0.95, 1.0) * st * uStars * smoothstep(0.12, 0.5, d.y);
  }

  // Layered sunlit drifting clouds
  if (d.y > 0.015) {
    vec2 uv = d.xz / (d.y + 0.16);
    vec2 drift = vec2(uTime * 0.006, uTime * 0.0025);
    float n1 = fbm(uv * 1.15 + drift);
    float n2 = fbm(uv * 1.15 + drift + sd.xz * 0.09);
    float thresh = mix(0.76, 0.28, uCloudCover);
    float density = smoothstep(thresh, thresh + 0.28, n1);
    float lit = clamp(0.55 + (n1 - n2) * 2.2 + pow(cosT, 4.0) * 0.35, 0.0, 1.0);
    vec3 cCol = mix(uCloudDark, uCloudLit, lit);
    float horizonFade = smoothstep(0.015, 0.22, d.y);
    col = mix(col, cCol, density * horizonFade * 0.88);
  }

  // Horizon haze band
  float haze = exp(-abs(d.y) * 14.0);
  col = mix(col, uHorizon, haze * 0.45);

  // Lightning flash
  col += vec3(0.75, 0.85, 1.0) * uFlash * 0.65;

  gl_FragColor = vec4(col, 1.0);
}
`;

export class SkySystem {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  dome: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  fill: THREE.DirectionalLight;
  fog: THREE.FogExp2;
  preset: WeatherPreset = WEATHER_PRESETS.dusk;
  sunDir = new THREE.Vector3(0.5, 0.6, 0.5).normalize();
  private time = 0;
  private flash = 0;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private targetPreset: WeatherPreset = WEATHER_PRESETS.dusk;
  private blendT = 1;
  private fromPreset: WeatherPreset = WEATHER_PRESETS.dusk;
  private cA = new THREE.Color();
  private cB = new THREE.Color();
  private onGlow?: (g: number) => void;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, quality: "low" | "medium" | "high", shadows: boolean, onGlow?: (g: number) => void) {
    this.scene = scene;
    this.renderer = renderer;
    this.onGlow = onGlow;
    this.pmrem = new THREE.PMREMGenerator(renderer);

    this.mat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: {
        uZenith: { value: new THREE.Color() },
        uMid: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uSunColor: { value: new THREE.Color() },
        uSunDir: { value: this.sunDir.clone() },
        uCloudLit: { value: new THREE.Color() },
        uCloudDark: { value: new THREE.Color() },
        uCloudCover: { value: 0.4 },
        uTime: { value: 0 },
        uStars: { value: 0 },
        uFlash: { value: 0 },
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });

    this.dome = new THREE.Mesh(new THREE.SphereGeometry(2200, 28, 18), this.mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    scene.add(this.dome);

    this.sun = new THREE.DirectionalLight(0xfff1d6, 3.0);
    this.sun.castShadow = shadows && quality !== "low";
    const mapSz = quality === "high" ? 2048 : 1024;
    this.sun.shadow.mapSize.set(mapSz, mapSz);
    this.sun.shadow.camera.near = 10;
    this.sun.shadow.camera.far = 480;
    const ext = 105;
    this.sun.shadow.camera.left = -ext;
    this.sun.shadow.camera.right = ext;
    this.sun.shadow.camera.top = ext;
    this.sun.shadow.camera.bottom = -ext;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.035;
    scene.add(this.sun);
    scene.add(this.sun.target);

    // Soft cool bounce fill light from opposite horizon for crisp 3D readability
    this.fill = new THREE.DirectionalLight(0x7aa6d6, 0.42);
    this.fill.position.set(-100, 60, -100);
    scene.add(this.fill);

    this.hemi = new THREE.HemisphereLight(0x9ec6ea, 0x4f5a42, 1.0);
    scene.add(this.hemi);

    this.fog = new THREE.FogExp2(0xc2d8e4, 0.0007);
    scene.fog = this.fog;

    this.setWeather("dusk", true);
  }

  setWeather(kind: WeatherKind, instant = false) {
    const p = WEATHER_PRESETS[kind];
    this.targetPreset = p;
    if (instant) {
      this.fromPreset = p;
      this.preset = p;
      this.blendT = 1;
      this.applyBlend(1);
      this.rebuildEnv();
    } else {
      this.fromPreset = this.preset;
      this.blendT = 0;
    }
  }

  private rebuildEnv() {
    try {
      const envScene = new THREE.Scene();
      const m = new THREE.Mesh(new THREE.SphereGeometry(50, 16, 12), this.mat);
      envScene.add(m);
      const next = this.pmrem.fromScene(envScene, 0.03);
      if (this.envRT) this.envRT.dispose();
      this.envRT = next;
      this.scene.environment = next.texture;
      m.geometry.dispose();
    } catch {
      // fallback gracefully on constrained WebGL
    }
  }

  private mixCol(out: THREE.Color, a: number, b: number, t: number) {
    this.cA.setHex(a);
    this.cB.setHex(b);
    out.copy(this.cA).lerp(this.cB, t);
  }

  private applyBlend(t: number) {
    const a = this.fromPreset;
    const b = this.targetPreset;
    const u = this.mat.uniforms;
    this.mixCol(u.uZenith.value, a.skyZenith, b.skyZenith, t);
    this.mixCol(u.uMid.value, a.skyMid, b.skyMid, t);
    this.mixCol(u.uHorizon.value, a.skyHorizon, b.skyHorizon, t);
    this.mixCol(u.uSunColor.value, a.sunColor, b.sunColor, t);
    this.mixCol(u.uCloudLit.value, a.cloudLit, b.cloudLit, t);
    this.mixCol(u.uCloudDark.value, a.cloudDark, b.cloudDark, t);
    u.uCloudCover.value = lerp(a.cloudCover, b.cloudCover, t);
    u.uStars.value = lerp(a.stars, b.stars, t);

    this.mixCol(this.fog.color, a.fogColor, b.fogColor, t);
    this.fog.density = lerp(a.fogDensity, b.fogDensity, t);
    this.mixCol(this.hemi.color, a.hemiSky, b.hemiSky, t);
    this.mixCol(this.hemi.groundColor, a.hemiGround, b.hemiGround, t);
    this.hemi.intensity = lerp(a.hemiIntensity, b.hemiIntensity, t);
    this.mixCol(this.sun.color, a.sunColor, b.sunColor, t);
    this.renderer.toneMappingExposure = lerp(a.exposure, b.exposure, t);

    const elev = (lerp(a.sunElev, b.sunElev, t) * Math.PI) / 180;
    const azim = (lerp(a.sunAzim, b.sunAzim, t) * Math.PI) / 180;
    this.sunDir.set(Math.cos(elev) * Math.sin(azim), Math.sin(elev), Math.cos(elev) * Math.cos(azim)).normalize();
    u.uSunDir.value.copy(this.sunDir);
    this.sun.intensity = lerp(a.sunIntensity, b.sunIntensity, t) + this.flash * 5;
    this.fill.position.copy(this.sunDir).multiplyScalar(-120).setY(70);
    this.onGlow?.(lerp(a.nightGlow, b.nightGlow, t));
  }

  triggerLightning() {
    this.flash = 1.0;
  }

  update(dt: number, focus: THREE.Vector3) {
    this.time += dt;
    this.mat.uniforms.uTime.value = this.time;
    if (this.blendT < 1) {
      this.blendT = clamp(this.blendT + dt * 0.08, 0, 1);
      this.applyBlend(this.blendT);
      if (this.blendT >= 1) {
        this.preset = this.targetPreset;
        this.rebuildEnv();
      }
    }
    if (this.flash > 0) {
      this.flash = Math.max(0, this.flash - dt * 4.5);
      this.mat.uniforms.uFlash.value = this.flash;
      this.sun.intensity = this.targetPreset.sunIntensity + this.flash * 5.5;
    }
    // Snap shadow camera to texel-ish increments to prevent shimmer
    const sx = Math.round(focus.x / 4) * 4;
    const sz = Math.round(focus.z / 4) * 4;
    this.sun.target.position.set(sx, 8, sz);
    this.sun.position.set(sx + this.sunDir.x * 240, 8 + this.sunDir.y * 240, sz + this.sunDir.z * 240);
    this.dome.position.set(focus.x, 0, focus.z);
  }

  dispose() {
    this.envRT?.dispose();
    this.pmrem.dispose();
  }
}
