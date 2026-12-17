// ============================================================
// ZONE — 7-Phase Dynamic Safe Zone with Shifting Final Circles,
// Recon Future-Ring Preview & Animated GLSL Toxic Gas Wall
// ============================================================
import * as THREE from "three";
import { clamp, lerp } from "./math";

interface PhaseDef {
  wait: number;
  shrink: number;
  radius: number;
  dps: number;
  shift?: boolean;
}

const PHASES: PhaseDef[] = [
  { wait: 48, shrink: 40, radius: 430, dps: 2 },
  { wait: 36, shrink: 32, radius: 270, dps: 4 },
  { wait: 30, shrink: 26, radius: 160, dps: 6 },
  { wait: 25, shrink: 22, radius: 92, dps: 10 },
  { wait: 20, shrink: 18, radius: 46, dps: 14 },
  { wait: 16, shrink: 18, radius: 20, dps: 20, shift: true },
  { wait: 12, shrink: 16, radius: 2, dps: 28, shift: true },
];

const WALL_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WALL_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
uniform float uTime;
uniform float uShrinking;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
}

void main() {
  vec2 uv = vec2(vUv.x * 48.0, vUv.y * 6.0);
  float n1 = noise(uv + vec2(uTime * 0.25, -uTime * 0.18));
  float n2 = noise(uv * 2.3 - vec2(uTime * 0.15, uTime * 0.3));
  float swirl = n1 * 0.6 + n2 * 0.4;
  float scan = sin(vWorld.y * 0.55 - uTime * 3.0) * 0.5 + 0.5;
  float vFade = (1.0 - smoothstep(0.12, 0.98, vUv.y)) * smoothstep(0.0, 0.03, vUv.y);
  float groundBand = exp(-max(0.0, vWorld.y) * 0.055);
  vec3 col = mix(vec3(0.56, 0.72, 0.16), vec3(0.85, 0.68, 0.14), swirl + uShrinking * 0.25);
  float alpha = (0.14 + swirl * 0.24 + groundBand * 0.22 + scan * 0.05) * vFade;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.52));
}
`;

export interface Circle {
  x: number;
  z: number;
  r: number;
}

export class Zone {
  center = new THREE.Vector2(0, 0);
  radius = 740;
  private from: Circle = { x: 0, z: 0, r: 740 };
  plan: Circle[] = [];
  phase = 0;
  state: "waiting" | "shrinking" | "done" = "waiting";
  timer = PHASES[0].wait;
  revealedExtra = 0; // incremented by Recon contracts!
  wall: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private time = 0;

  constructor(scene: THREE.Scene) {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: WALL_VERT,
      fragmentShader: WALL_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uShrinking: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const geo = new THREE.CylinderGeometry(1, 1, 240, 72, 1, true);
    this.wall = new THREE.Mesh(geo, this.mat);
    this.wall.position.y = 110;
    this.wall.frustumCulled = false;
    this.wall.renderOrder = 4;
    this.wall.visible = false;
    scene.add(this.wall);
  }

  reset(rng: () => number) {
    this.center.set(0, 0);
    this.radius = 740;
    this.from = { x: 0, z: 0, r: 740 };
    this.phase = 0;
    this.state = "waiting";
    this.timer = PHASES[0].wait;
    this.revealedExtra = 0;

    // Precompute deterministic circle chain so multiplayer & Recon previews agree
    this.plan = [];
    let cx = 0, cz = 0, cr = 740;
    for (let i = 0; i < PHASES.length; i++) {
      const p = PHASES[i];
      const ang = rng() * Math.PI * 2;
      const maxOff = p.shift ? cr * 0.75 : Math.max(0, (cr - p.radius) * 0.55);
      const off = (0.2 + rng() * 0.8) * maxOff;
      cx = clamp(cx + Math.cos(ang) * off, -290, 290);
      cz = clamp(cz + Math.sin(ang) * off, -260, 260);
      cr = p.radius;
      this.plan.push({ x: cx, z: cz, r: cr });
    }
    this.syncWall();
  }

  get nextCircle(): Circle {
    return this.plan[Math.min(this.phase, this.plan.length - 1)] ?? { x: 0, z: 0, r: 10 };
  }

  get futureCircles(): Circle[] {
    const out: Circle[] = [];
    for (let i = 1; i <= this.revealedExtra; i++) {
      const c = this.plan[this.phase + i];
      if (c) out.push(c);
    }
    return out;
  }

  get dps(): number {
    return PHASES[Math.min(this.phase, PHASES.length - 1)].dps;
  }

  isOutside(x: number, z: number): boolean {
    return Math.hypot(x - this.center.x, z - this.center.y) > this.radius;
  }

  distToEdge(x: number, z: number): number {
    return this.radius - Math.hypot(x - this.center.x, z - this.center.y);
  }

  update(dt: number): { started: boolean; closed: boolean; phaseIdx: number } {
    this.time += dt;
    this.mat.uniforms.uTime.value = this.time;
    this.mat.uniforms.uShrinking.value = this.state === "shrinking" ? 1 : 0;

    let started = false;
    let closed = false;
    if (this.state === "done") return { started, closed, phaseIdx: this.phase };

    this.timer -= dt;
    if (this.state === "waiting" && this.timer <= 0) {
      this.from = { x: this.center.x, z: this.center.y, r: this.radius };
      this.state = "shrinking";
      this.timer = PHASES[this.phase].shrink;
      started = true;
    } else if (this.state === "shrinking") {
      const dur = PHASES[this.phase].shrink;
      const t = clamp(1 - this.timer / dur, 0, 1);
      const tgt = this.nextCircle;
      this.center.set(lerp(this.from.x, tgt.x, t), lerp(this.from.z, tgt.z, t));
      this.radius = Math.max(1.5, lerp(this.from.r, tgt.r, t));
      if (this.timer <= 0) {
        closed = true;
        this.phase++;
        if (this.phase >= PHASES.length) {
          this.state = "done";
          this.timer = 0;
        } else {
          this.state = "waiting";
          this.timer = PHASES[this.phase].wait;
        }
      }
    }
    this.syncWall();
    return { started, closed, phaseIdx: this.phase };
  }

  private syncWall() {
    this.wall.scale.set(this.radius, 1, this.radius);
    this.wall.position.set(this.center.x, 110, this.center.y);
  }
}
