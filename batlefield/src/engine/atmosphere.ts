// ============================================================
// Atmosphere: Physical-Feel Sky Shader, Lit Clouds, PMREM IBL,
// Dynamic Weather Transitions, Animated Ocean & Gas Zone Wall
// ============================================================
import * as THREE from "three";
import { QualitySetting, WeatherKind } from "./types";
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
  cloudLight: number;
  cloudDark: number;
  cloudCover: number;
  fogColor: number;
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  exposure: number;
  rain: number;      // 0..1
  wetness: number;   // 0..1
  nightGlow: number; // 0..1
  waterDeep: number;
  waterShallow: number;
}

export const WEATHER_PRESETS: Record<WeatherKind, WeatherPreset> = {
  clear: {
    kind: "clear",
    label: "CLEAR",
    sunElev: 44,
    sunAzim: 42,
    sunColor: 0xfff1d6,
    sunIntensity: 2.85,
    skyZenith: 0x1d5fa8,
    skyMid: 0x5c9bd6,
    skyHorizon: 0xd6e6f0,
    cloudLight: 0xffffff,
    cloudDark: 0x9ab2c9,
    cloudCover: 0.38,
    fogColor: 0xcbdce8,
    fogDensity: 0.00072,
    hemiSky: 0xaed2f2,
    hemiGround: 0x5b6149,
    hemiIntensity: 0.95,
    exposure: 1.06,
    rain: 0,
    wetness: 0,
    nightGlow: 0.08,
    waterDeep: 0x0d3654,
    waterShallow: 0x26828e,
  },
  dusk: {
    kind: "dusk",
    label: "GOLDEN HOUR",
    sunElev: 13,
    sunAzim: 245,
    sunColor: 0xffa454,
    sunIntensity: 2.55,
    skyZenith: 0x1c2b59,
    skyMid: 0x6b5378,
    skyHorizon: 0xf6a265,
    cloudLight: 0xffc68a,
    cloudDark: 0x4d3f5e,
    cloudCover: 0.44,
    fogColor: 0xd1956d,
    fogDensity: 0.00095,
    hemiSky: 0xb88ea8,
    hemiGround: 0x4a3d33,
    hemiIntensity: 0.78,
    exposure: 1.12,
    rain: 0,
    wetness: 0,
    nightGlow: 0.88,
    waterDeep: 0x10253d,
    waterShallow: 0x2a6170,
  },
  rain: {
    kind: "rain",
    label: "STORM",
    sunElev: 32,
    sunAzim: 95,
    sunColor: 0xc7d6e3,
    sunIntensity: 1.15,
    skyZenith: 0x273340,
    skyMid: 0x495866,
    skyHorizon: 0x7b8994,
    cloudLight: 0x9aa6b0,
    cloudDark: 0x313c46,
    cloudCover: 0.86,
    fogColor: 0x717f8a,
    fogDensity: 0.00175,
    hemiSky: 0x8ea0b0,
    hemiGround: 0x394238,
    hemiIntensity: 0.82,
    exposure: 1.02,
    rain: 1,
    wetness: 0.95,
    nightGlow: 0.55,
    waterDeep: 0x102838,
    waterShallow: 0x24525e,
  },
  fog: {
    kind: "fog",
    label: "COASTAL FOG",
    sunElev: 28,
    sunAzim: 130,
    sunColor: 0xe6e4dc,
    sunIntensity: 1.25,
    skyZenith: 0x6f7e8a,
    skyMid: 0x9aa7b0,
    skyHorizon: 0xc4cccf,
    cloudLight: 0xd8dfe2,
    cloudDark: 0x7f8b94,
    cloudCover: 0.78,
    fogColor: 0xb7c1c4,
    fogDensity: 0.0029,
    hemiSky: 0xb8c3c9,
    hemiGround: 0x525a4d,
    hemiIntensity: 0.95,
    exposure: 1.02,
    rain: 0,
    wetness: 0.35,
    nightGlow: 0.35,
    waterDeep: 0x1a3b4d,
    waterShallow: 0x3b6e78,
  },
};

const SKY_VERT = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vWorldDir = normalize(position);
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
uniform vec3 uCloudLight;
uniform vec3 uCloudDark;
uniform float uCloudCover;
uniform float uTime;
uniform float uLightning;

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
    p = rot * p * 2.05 + vec2(13.1, 7.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 d = normalize(vWorldDir);
  float h = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uMid, pow(h, 0.38));
  col = mix(col, uZenith, pow(h, 0.95));

  // Below horizon subtle haze
  if (d.y < 0.0) {
    col = mix(uHorizon, uHorizon * 0.55, clamp(-d.y * 5.0, 0.0, 1.0));
  }

  vec3 sDir = normalize(uSunDir);
  float sd = max(dot(d, sDir), 0.0);
  // Mie glow + crisp solar disc
  col += uSunColor * pow(sd, 7.0) * 0.24 * (1.0 - uCloudCover * 0.55);
  col += uSunColor * pow(sd, 64.0) * 0.45 * (1.0 - uCloudCover * 0.65);
  col += uSunColor * smoothstep(0.9991, 0.9997, sd) * 2.6 * (1.0 - uCloudCover * 0.75);

  // Drifting lit cloud deck
  if (d.y > 0.015) {
    vec2 uv = d.xz / (d.y + 0.16);
    vec2 drift = vec2(uTime * 0.009, uTime * 0.003);
    float n = fbm(uv * 1.15 + drift);
    float n2 = fbm(uv * 1.15 + drift + sDir.xz * 0.09);
    float thresh = mix(0.76, 0.28, uCloudCover);
    float density = smoothstep(thresh, thresh + 0.26, n);
    float lit = clamp(0.55 + (n - n2) * 2.6 + pow(sd, 5.0) * 0.45, 0.0, 1.0);
    vec3 cCol = mix(uCloudDark, uCloudLight, lit);
    float fade = smoothstep(0.015, 0.2, d.y);
    col = mix(col, cCol, density * fade * 0.88);
  }

  // Horizon atmospheric band
  float hBand = exp(-abs(d.y) * 14.0);
  col = mix(col, uHorizon, hBand * 0.35);

  // Lightning sheet flash
  col += vec3(0.75, 0.86, 1.0) * uLightning * 0.55;

  gl_FragColor = vec4(col, 1.0);
}
`;

const OCEAN_VERT = /* glsl */ `
attribute float aDepth;
varying vec3 vWorldPos;
varying float vDepth;
uniform float uTime;

void main() {
  vDepth = aDepth;
  vec3 p = position;
  float wAmp = clamp(aDepth * 0.14, 0.04, 0.42);
  float w1 = sin(p.x * 0.055 + uTime * 1.45) * cos(p.z * 0.048 + uTime * 1.15);
  float w2 = sin((p.x * 0.09 - p.z * 0.08) + uTime * 2.1) * 0.5;
  p.y += (w1 + w2) * wAmp;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const OCEAN_FRAG = /* glsl */ `
varying vec3 vWorldPos;
varying float vDepth;
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uSkyHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uFogDensity;

float wave(vec2 p, float t) {
  float a = sin(p.x * 0.23 + p.y * 0.17 + t * 1.8);
  float b = sin(p.x * -0.37 + p.y * 0.29 + t * 2.3) * 0.6;
  float c = sin(p.x * 0.71 + p.y * -0.63 + t * 3.1) * 0.3;
  return a + b + c;
}

void main() {
  vec2 xz = vWorldPos.xz;
  float e = 0.65;
  float h0 = wave(xz, uTime);
  float hx = wave(xz + vec2(e, 0.0), uTime);
  float hz = wave(xz + vec2(0.0, e), uTime);
  vec3 N = normalize(vec3((h0 - hx) * 0.18, 1.0, (h0 - hz) * 0.18));

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec3 H = normalize(L + V);

  float depthT = clamp(vDepth / 5.5, 0.0, 1.0);
  vec3 waterCol = mix(uShallow, uDeep, pow(depthT, 0.7));

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.6);
  fresnel = clamp(0.08 + fresnel * 0.78, 0.0, 0.88);
  vec3 col = mix(waterCol, uSkyHorizon * 0.92, fresnel);

  // Sparkling sun specular
  float spec = pow(max(dot(N, H), 0.0), 180.0) * 1.8 + pow(max(dot(N, H), 0.0), 28.0) * 0.14;
  col += uSunColor * spec;

  // Animated shoreline foam
  if (vDepth < 2.2) {
    float ripple = sin(vDepth * 6.5 - uTime * 2.8 + h0 * 0.9) * 0.5 + 0.5;
    float shore = (1.0 - smoothstep(0.0, 1.9, vDepth)) * smoothstep(0.32, 0.78, ripple);
    float edge = 1.0 - smoothstep(0.0, 0.42, vDepth);
    float foam = clamp(shore * 0.75 + edge * 0.85, 0.0, 1.0);
    col = mix(col, vec3(0.92, 0.96, 0.98), foam * 0.82);
  }

  // Exponential squared fog matching scene.fog
  float dist = length(cameraPosition - vWorldPos);
  float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  col = mix(col, uFogColor, clamp(fogF, 0.0, 1.0));

  float alpha = clamp(0.58 + depthT * 0.38 + (1.0 - smoothstep(0.0, 0.35, vDepth)) * 0.25, 0.55, 0.96);
  gl_FragColor = vec4(col, alpha);
}
`;

export class Atmosphere {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  skyMat: THREE.ShaderMaterial;
  skyDome: THREE.Mesh;
  oceanMat: THREE.ShaderMaterial | null = null;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  fog: THREE.FogExp2;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;

  currentKind: WeatherKind = "clear";
  targetKind: WeatherKind = "clear";
  private cur: WeatherPreset = { ...WEATHER_PRESETS.clear };
  private blend = 1;
  private fromPreset: WeatherPreset = WEATHER_PRESETS.clear;
  private toPreset: WeatherPreset = WEATHER_PRESETS.clear;
  private envDirty = false;
  time = 0;
  lightning = 0;
  private shadowExt = 95;
  private shadowSize = 2048;
  private sunDir = new THREE.Vector3(0.5, 0.7, 0.5).normalize();
  private tmpA = new THREE.Color();
  private tmpB = new THREE.Color();

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, quality: QualitySetting) {
    this.scene = scene;
    this.renderer = renderer;
    this.pmrem = new THREE.PMREMGenerator(renderer);

    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: {
        uZenith: { value: new THREE.Color(0x1d5fa8) },
        uMid: { value: new THREE.Color(0x5c9bd6) },
        uHorizon: { value: new THREE.Color(0xd6e6f0) },
        uSunColor: { value: new THREE.Color(0xfff1d6) },
        uSunDir: { value: this.sunDir.clone() },
        uCloudLight: { value: new THREE.Color(0xffffff) },
        uCloudDark: { value: new THREE.Color(0x9ab2c9) },
        uCloudCover: { value: 0.38 },
        uTime: { value: 0 },
        uLightning: { value: 0 },
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(2400, 28, 18), this.skyMat);
    this.skyDome.frustumCulled = false;
    this.skyDome.renderOrder = -10;
    scene.add(this.skyDome);

    this.sun = new THREE.DirectionalLight(0xfff1d6, 2.85);
    this.sun.castShadow = quality !== "low";
    this.shadowSize = quality === "high" ? 2048 : 1024;
    this.shadowExt = quality === "high" ? 110 : 80;
    this.sun.shadow.mapSize.set(this.shadowSize, this.shadowSize);
    this.sun.shadow.camera.near = 20;
    this.sun.shadow.camera.far = 520;
    this.sun.shadow.camera.left = -this.shadowExt;
    this.sun.shadow.camera.right = this.shadowExt;
    this.sun.shadow.camera.top = this.shadowExt;
    this.sun.shadow.camera.bottom = -this.shadowExt;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.035;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.hemi = new THREE.HemisphereLight(0xaed2f2, 0x5b6149, 0.95);
    scene.add(this.hemi);

    this.fog = new THREE.FogExp2(0xcbdce8, 0.00072);
    scene.fog = this.fog;

    this.setWeather("clear", true);
  }

  buildOcean(heightFn: (x: number, z: number) => number, waterY = 0): THREE.Group {
    const grp = new THREE.Group();
    const size = 1900;
    const segs = 110;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const depths = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      depths[i] = Math.max(0, waterY - heightFn(x, z));
    }
    geo.setAttribute("aDepth", new THREE.BufferAttribute(depths, 1));

    this.oceanMat = new THREE.ShaderMaterial({
      vertexShader: OCEAN_VERT,
      fragmentShader: OCEAN_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uDeep: { value: new THREE.Color(this.cur.waterDeep) },
        uShallow: { value: new THREE.Color(this.cur.waterShallow) },
        uSkyHorizon: { value: new THREE.Color(this.cur.skyHorizon) },
        uSunDir: { value: this.sunDir.clone() },
        uSunColor: { value: new THREE.Color(this.cur.sunColor) },
        uFogColor: { value: new THREE.Color(this.cur.fogColor) },
        uFogDensity: { value: this.cur.fogDensity },
      },
      transparent: true,
      depthWrite: false,
    });
    const inner = new THREE.Mesh(geo, this.oceanMat);
    inner.position.y = waterY;
    inner.renderOrder = 1;
    grp.add(inner);

    // Outer distant sea horizon plane (zero seam from plane altitude)
    const outerGeo = new THREE.RingGeometry(size * 0.49, 3200, 48, 1);
    outerGeo.rotateX(-Math.PI / 2);
    const outerDepth = new Float32Array(outerGeo.attributes.position.count).fill(20);
    outerGeo.setAttribute("aDepth", new THREE.BufferAttribute(outerDepth, 1));
    const outer = new THREE.Mesh(outerGeo, this.oceanMat);
    outer.position.y = waterY - 0.15;
    grp.add(outer);
    return grp;
  }

  get state(): WeatherPreset {
    return this.cur;
  }

  get envTexture(): THREE.Texture | null {
    return this.envRT?.texture ?? null;
  }

  setWeather(kind: WeatherKind, instant = false) {
    this.targetKind = kind;
    this.toPreset = WEATHER_PRESETS[kind];
    if (instant) {
      this.currentKind = kind;
      this.fromPreset = this.toPreset;
      this.cur = { ...this.toPreset };
      this.blend = 1;
      this.applyUniforms();
      this.bakeEnv();
    } else {
      this.fromPreset = { ...this.cur };
      this.blend = 0;
      this.envDirty = true;
    }
  }

  private lerpHex(a: number, b: number, t: number): number {
    this.tmpA.setHex(a);
    this.tmpB.setHex(b);
    return this.tmpA.lerp(this.tmpB, t).getHex();
  }

  private bakeEnv() {
    try {
      const envScene = new THREE.Scene();
      const dome = new THREE.Mesh(new THREE.SphereGeometry(20, 12, 8), this.skyMat);
      envScene.add(dome);
      const next = this.pmrem.fromScene(envScene, 0.04);
      if (this.envRT) this.envRT.dispose();
      this.envRT = next;
      this.scene.environment = next.texture;
      this.scene.environmentIntensity = 0.55;
      dome.geometry.dispose();
    } catch {
      // Ignore if context lost
    }
  }

  private applyUniforms() {
    const p = this.cur;
    const el = (p.sunElev * Math.PI) / 180;
    const az = (p.sunAzim * Math.PI) / 180;
    this.sunDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();

    this.skyMat.uniforms.uZenith.value.setHex(p.skyZenith);
    this.skyMat.uniforms.uMid.value.setHex(p.skyMid);
    this.skyMat.uniforms.uHorizon.value.setHex(p.skyHorizon);
    this.skyMat.uniforms.uSunColor.value.setHex(p.sunColor);
    this.skyMat.uniforms.uSunDir.value.copy(this.sunDir);
    this.skyMat.uniforms.uCloudLight.value.setHex(p.cloudLight);
    this.skyMat.uniforms.uCloudDark.value.setHex(p.cloudDark);
    this.skyMat.uniforms.uCloudCover.value = p.cloudCover;
    this.skyMat.uniforms.uLightning.value = this.lightning;

    this.sun.color.setHex(p.sunColor);
    this.sun.intensity = p.sunIntensity + this.lightning * 4.5;
    this.hemi.color.setHex(p.hemiSky);
    this.hemi.groundColor.setHex(p.hemiGround);
    this.hemi.intensity = p.hemiIntensity + this.lightning * 0.8;
    this.fog.color.setHex(p.fogColor);
    this.fog.density = p.fogDensity;
    this.renderer.toneMappingExposure = p.exposure;

    if (this.oceanMat) {
      this.oceanMat.uniforms.uDeep.value.setHex(p.waterDeep);
      this.oceanMat.uniforms.uShallow.value.setHex(p.waterShallow);
      this.oceanMat.uniforms.uSkyHorizon.value.setHex(p.skyHorizon);
      this.oceanMat.uniforms.uSunDir.value.copy(this.sunDir);
      this.oceanMat.uniforms.uSunColor.value.setHex(p.sunColor);
      this.oceanMat.uniforms.uFogColor.value.setHex(p.fogColor);
      this.oceanMat.uniforms.uFogDensity.value = p.fogDensity;
    }
  }

  flashLightning() {
    this.lightning = 1;
  }

  setQuality(q: QualitySetting) {
    this.sun.castShadow = q !== "low";
  }

  update(dt: number, focus: THREE.Vector3, inBunker = false) {
    this.time += dt;
    this.skyMat.uniforms.uTime.value = this.time;
    if (this.oceanMat) this.oceanMat.uniforms.uTime.value = this.time;

    if (this.lightning > 0) {
      this.lightning = Math.max(0, this.lightning - dt * 3.8);
    }

    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt * 0.045); // ~22s smooth weather shift
      const t = this.blend * this.blend * (3 - 2 * this.blend);
      const a = this.fromPreset;
      const b = this.toPreset;
      this.cur = {
        kind: t > 0.5 ? b.kind : a.kind,
        label: t > 0.5 ? b.label : a.label,
        sunElev: lerp(a.sunElev, b.sunElev, t),
        sunAzim: lerp(a.sunAzim, b.sunAzim, t),
        sunColor: this.lerpHex(a.sunColor, b.sunColor, t),
        sunIntensity: lerp(a.sunIntensity, b.sunIntensity, t),
        skyZenith: this.lerpHex(a.skyZenith, b.skyZenith, t),
        skyMid: this.lerpHex(a.skyMid, b.skyMid, t),
        skyHorizon: this.lerpHex(a.skyHorizon, b.skyHorizon, t),
        cloudLight: this.lerpHex(a.cloudLight, b.cloudLight, t),
        cloudDark: this.lerpHex(a.cloudDark, b.cloudDark, t),
        cloudCover: lerp(a.cloudCover, b.cloudCover, t),
        fogColor: this.lerpHex(a.fogColor, b.fogColor, t),
        fogDensity: lerp(a.fogDensity, b.fogDensity, t),
        hemiSky: this.lerpHex(a.hemiSky, b.hemiSky, t),
        hemiGround: this.lerpHex(a.hemiGround, b.hemiGround, t),
        hemiIntensity: lerp(a.hemiIntensity, b.hemiIntensity, t),
        exposure: lerp(a.exposure, b.exposure, t),
        rain: lerp(a.rain, b.rain, t),
        wetness: lerp(a.wetness, b.wetness, t),
        nightGlow: lerp(a.nightGlow, b.nightGlow, t),
        waterDeep: this.lerpHex(a.waterDeep, b.waterDeep, t),
        waterShallow: this.lerpHex(a.waterShallow, b.waterShallow, t),
      };
      this.currentKind = this.cur.kind;
      if (this.blend >= 1 && this.envDirty) {
        this.envDirty = false;
        this.bakeEnv();
      }
    }

    this.applyUniforms();
    if (inBunker) {
      this.hemi.intensity = this.cur.hemiIntensity * 0.42;
      this.fog.density = clamp(this.cur.fogDensity * 0.4, 0.0002, 0.001);
    }

    // Snap shadow target to texel grid to prevent edge shimmer
    const snap = (this.shadowExt * 2) / this.shadowSize;
    const fx = Math.round(focus.x / snap) * snap;
    const fz = Math.round(focus.z / snap) * snap;
    this.sun.target.position.set(fx, Math.max(0, focus.y * 0.3), fz);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 240);
    this.skyDome.position.set(focus.x, 0, focus.z);
  }

  dispose() {
    this.envRT?.dispose();
    this.pmrem.dispose();
  }
}
