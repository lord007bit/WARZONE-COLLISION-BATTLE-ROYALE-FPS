// ============================================================
// SKY — atmosphere, sun, lighting, weather presets
// ============================================================
import * as THREE from "three";
import { clamp, lerp } from "./utils";

export type WeatherKind = "clear" | "rain" | "dusk" | "fog";

export interface WeatherPreset {
  kind: WeatherKind;
  name: string;
  sunElev: number;      // degrees
  sunAzim: number;      // degrees
  sunColor: number;
  sunIntensity: number;
  skyTop: number;
  skyHorizon: number;
  fogColor: number;
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  rain: boolean;
  cloud: number;        // 0..1
  exposure: number;
}

export const WEATHERS: Record<WeatherKind, WeatherPreset> = {
  clear: {
    kind: "clear", name: "CLEAR SKIES",
    sunElev: 52, sunAzim: 35, sunColor: 0xfff2d8, sunIntensity: 2.6,
    skyTop: 0x2e6fb8, skyHorizon: 0xbfd9e8, fogColor: 0xc3d8e2, fogDensity: 0.00085,
    hemiSky: 0x9fc4e8, hemiGround: 0x54604a, hemiIntensity: 0.85,
    rain: false, cloud: 0.25, exposure: 1.0,
  },
  rain: {
    kind: "rain", name: "STORM FRONT",
    sunElev: 38, sunAzim: 60, sunColor: 0xcfd8dd, sunIntensity: 0.9,
    skyTop: 0x3a4550, skyHorizon: 0x77828a, fogColor: 0x6d7982, fogDensity: 0.0022,
    hemiSky: 0x7d8894, hemiGround: 0x3c4438, hemiIntensity: 0.65,
    rain: true, cloud: 1.0, exposure: 0.9,
  },
  dusk: {
    kind: "dusk", name: "GOLDEN HOUR",
    sunElev: 9, sunAzim: 268, sunColor: 0xff9c4a, sunIntensity: 2.1,
    skyTop: 0x2c3a6e, skyHorizon: 0xff9e5e, fogColor: 0xc98d6a, fogDensity: 0.0013,
    hemiSky: 0x6a5f9e, hemiGround: 0x4a3c30, hemiIntensity: 0.55,
    rain: false, cloud: 0.35, exposure: 1.05,
  },
  fog: {
    kind: "fog", name: "DENSE FOG",
    sunElev: 30, sunAzim: 120, sunColor: 0xd8ddd8, sunIntensity: 0.8,
    skyTop: 0x8d969c, skyHorizon: 0xb8bebd, fogColor: 0xaeb6b4, fogDensity: 0.005,
    hemiSky: 0xa8b0b2, hemiGround: 0x555c50, hemiIntensity: 0.8,
    rain: false, cloud: 0.9, exposure: 0.95,
  },
};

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

export class SkyEnv {
  scene: THREE.Scene;
  dome: THREE.Mesh;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  amb: THREE.AmbientLight;
  mat: THREE.ShaderMaterial;
  preset: WeatherPreset = WEATHERS.clear;
  time = 0;
  dayProgress = 0; // 0..1 over match, sun slowly sets
  lightning = 0;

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

    this.sun = new THREE.DirectionalLight(0xfff2d8, 2.6);
    this.sun.castShadow = quality !== "low";
    const size = quality === "high" ? 2048 : 1024;
    this.sun.shadow.mapSize.set(size, size);
    this.sun.shadow.camera.near = 10;
    this.sun.shadow.camera.far = 400;
    const ext = 90;
    this.sun.shadow.camera.left = -ext;
    this.sun.shadow.camera.right = ext;
    this.sun.shadow.camera.top = ext;
    this.sun.shadow.camera.bottom = -ext;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.02;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.hemi = new THREE.HemisphereLight(0x9fc4e8, 0x54604a, 0.85);
    scene.add(this.hemi);
    this.amb = new THREE.AmbientLight(0xffffff, 0.12);
    scene.add(this.amb);

    scene.fog = new THREE.FogExp2(0xc3d8e2, 0.00085);
  }

  setWeather(p: WeatherPreset, renderer: THREE.WebGLRenderer) {
    this.preset = p;
    this.mat.uniforms.topColor.value.set(p.skyTop);
    this.mat.uniforms.horizonColor.value.set(p.skyHorizon);
    this.mat.uniforms.sunColor.value.set(p.sunColor);
    this.mat.uniforms.cloud.value = p.cloud;
    (this.scene.fog as THREE.FogExp2).color.set(p.fogColor);
    (this.scene.fog as THREE.FogExp2).density = p.fogDensity;
    this.hemi.color.set(p.hemiSky);
    this.hemi.groundColor.set(p.hemiGround);
    this.hemi.intensity = p.hemiIntensity;
    this.sun.color.set(p.sunColor);
    renderer.toneMappingExposure = p.exposure;
    this.updateSun(new THREE.Vector3());
  }

  updateSun(focus: THREE.Vector3) {
    const p = this.preset;
    const elev = (p.sunElev - this.dayProgress * 14) * (Math.PI / 180);
    const azim = p.sunAzim * (Math.PI / 180);
    const dir = new THREE.Vector3(
      Math.cos(elev) * Math.sin(azim),
      Math.sin(elev),
      Math.cos(elev) * Math.cos(azim)
    );
    this.mat.uniforms.sunDir.value.copy(dir);
    this.sun.position.copy(focus).addScaledVector(dir, 220);
    this.sun.target.position.copy(focus);
    const horizon = clamp(dir.y * 3, 0.15, 1);
    this.sun.intensity = p.sunIntensity * horizon + this.lightning * 6;
  }

  update(dt: number, focus: THREE.Vector3) {
    this.time += dt;
    this.mat.uniforms.time.value = this.time;
    if (this.lightning > 0) this.lightning = Math.max(0, this.lightning - dt * 4);
    this.updateSun(focus);
    this.dome.position.set(focus.x, 0, focus.z);
  }

  flash() {
    this.lightning = 1;
  }
}
