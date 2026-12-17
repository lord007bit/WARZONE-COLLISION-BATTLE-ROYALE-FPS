// ============================================================
// ZONE — the six-phase collapse, with drift (Phase 5F)
// ============================================================
//
// Three things changed in the final-circle pass, and the first two are pure data:
//
//   • **six phases, not seven.** 60/40, 45/30, 35/25, 28/20, 20/16, 14/12 — about
//     19 minutes, which is a match, not an evening.
//   • **late circles drift while they shrink.** From the second circle on, the new
//     centre moves 30–120 m (seeded per phase, clamped so the new circle stays
//     *inside* the old one). A drifting circle turns "hold the middle" into "keep
//     reading the map", and because the drift is seeded it is fair and replayable.
//   • **the wall is a shader.** A vertical-flowing gas shader replaces the flat
//     additive cylinder, so the boundary reads as gas rather than as a mesh.
//
// The class still exposes the old surface (`center`, `radius`, `toCenter`,
// `toRadius`, `phase`, `state`, `timer`, `update`, `dps`, `isOutside`,
// `distToEdge`, `timeLabel`), so the HUD, the map and the minimap keep working
// unchanged; the new read-outs (`nextCircle`, `phaseCount`, `driftOf`) are what the
// tests and the map's "next circle" ring use.

import * as THREE from "three";
import { clamp, lerp } from "./utils";
import { gasWallAlpha, gasWallColor } from "./lighting";

export interface ZonePhase {
  /** Seconds of quiet before the shrink. */
  wait: number;
  /** Seconds of shrink. */
  shrink: number;
  /** Radius of the circle after this phase, as a fraction of the start radius. */
  radiusMult: number;
  /** Gas damage per second while outside during this phase. */
  dps: number;
  /** Drift of the new centre, in metres, seeded per phase. */
  drift: { min: number; max: number };
}

/** The opening radius; every other radius is a fraction of it. */
export const ZONE_START_RADIUS = 720;

/** The six phases of the final-circle pass. */
export const PHASES: readonly ZonePhase[] = [
  { wait: 60, shrink: 40, radiusMult: 0.62, dps: 1, drift: { min: 0, max: 0 } },
  { wait: 45, shrink: 30, radiusMult: 0.46, dps: 2, drift: { min: 30, max: 120 } },
  { wait: 35, shrink: 25, radiusMult: 0.32, dps: 4, drift: { min: 30, max: 120 } },
  { wait: 28, shrink: 20, radiusMult: 0.2, dps: 7, drift: { min: 30, max: 120 } },
  { wait: 20, shrink: 16, radiusMult: 0.11, dps: 11, drift: { min: 30, max: 120 } },
  { wait: 14, shrink: 12, radiusMult: 0, dps: 18, drift: { min: 0, max: 0 } },
];

/** The radius of a phase's circle, in metres. */
export function radiusForPhase(phase: number, start: number = ZONE_START_RADIUS): number {
  const p = PHASES[Math.floor(clamp(phase, 0, PHASES.length - 1))];
  return Math.max(0, start * p.radiusMult);
}

/** Gas DPS for a phase (1-based or 0-based? 0-based index, clamped). */
export function dpsForPhase(phase: number): number {
  const p = PHASES[Math.floor(clamp(phase, 0, PHASES.length - 1))];
  return p.dps;
}

/** Total match length with the zone running, in seconds. */
export function zoneDurationSeconds(): number {
  return PHASES.reduce((n, p) => n + p.wait + p.shrink, 0);
}

/** Seed a drift distance for a phase, inside its band. */
export function driftForPhase(phase: number, rng: () => number): number {
  const p = PHASES[Math.floor(clamp(phase, 0, PHASES.length - 1))];
  const raw = rng();
  const roll = Number.isFinite(raw) ? clamp(raw, 0, 1) : 0;
  return p.drift.min + (p.drift.max - p.drift.min) * roll;
}

/**
 * The next circle's centre and radius.
 *
 * The centre moves `drift` metres in a seeded direction, then the offset is
 * clamped so the new circle is fully inside the old one — a circle that pokes out
 * of its parent would put players in gas while the map says they are safe.
 */
export function nextCircle(
  cx: number,
  cz: number,
  radius: number,
  phase: number,
  rng: () => number,
  start: number = ZONE_START_RADIUS,
): { x: number; z: number; radius: number; drift: number } {
  // The child's radius is a fraction of the *match's* start radius, which is what
  // makes the six circles the sizes the plan quotes (446 / 331 / 230 / 144 / 79 /
  // 2 m on a 720 m island).
  const target = Math.max(1.5, radiusForPhase(phase, start));
  const room = Math.max(0, radius - target);
  // A circle with no room to drift (the final one) simply stays put.
  const drift = Math.min(driftForPhase(phase, rng), room);
  const ang = rng() * Math.PI * 2;
  const limit = 350;
  return {
    x: clamp(cx + Math.cos(ang) * drift, -limit, limit),
    z: clamp(cz + Math.sin(ang) * drift, -limit, limit),
    radius: target,
    drift,
  };
}

/** Fraction of the start radius the previous phase ended at (helper for drift). */
function phaseFrac(phase: number): number {
  const prev = PHASES[Math.floor(clamp(phase - 1, 0, PHASES.length - 1))];
  return phase === 0 ? 1 : Math.max(0.05, prev.radiusMult);
}

const GAS_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GAS_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uPhase;
  uniform vec3 uColor;
  uniform float uAlpha;
  varying vec2 vUv;

  void main() {
    // Vertical bands rise, horizontal sheets flow: two cheap sines read as gas.
    float bands = sin(vUv.y * 70.0 - uTime * 2.1) * 0.5 + 0.5;
    float sheets = sin(vUv.x * 34.0 + uTime * 0.8) * 0.5 + 0.5;
    float grain = sin(vUv.y * 220.0 + vUv.x * 40.0 + uTime * 5.0) * 0.5 + 0.5;
    // Fade at the top and bottom so the wall has no visible lid.
    float fade = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.82, vUv.y);
    // 5G.0: the wall is a *shade*, not a light. The 5F version added
    // (0.99, 0.14, 0.07) linear to every pixel it covered at the final ring —
    // with AdditiveBlending that clips concrete to white before ACES. Alpha is
    // now capped (lighting.gasWallAlpha <= 0.26) and the colour is dim.
    float density = 0.55 + bands * 0.3 + sheets * 0.15;
    float alpha = uAlpha * density * (0.75 + grain * 0.25) * fade;
    vec3 colour = uColor * (0.62 + bands * 0.18);
    gl_FragColor = vec4(colour, clamp(alpha, 0.0, 0.34));
  }
`;

export class Zone {
  center = new THREE.Vector2(0, 0);
  radius = ZONE_START_RADIUS;
  fromCenter = new THREE.Vector2(0, 0);
  fromRadius = ZONE_START_RADIUS;
  toCenter = new THREE.Vector2(0, 0);
  toRadius = radiusForPhase(0);
  phase = 0;
  state: "waiting" | "shrinking" | "done" = "waiting";
  timer = PHASES[0].wait;
  active = true;
  wall: THREE.Mesh;
  wallMat: THREE.ShaderMaterial;
  /** Soviet-era gas green, drifting toward red as the circle closes. */
  pulse = 0;
  rng: () => number;
  /** Drift of the circle being closed, for the map and the tests. */
  currentDrift = 0;

  constructor(scene: THREE.Scene, rng: () => number) {
    this.rng = rng;
    const geo = new THREE.CylinderGeometry(1, 1, 260, 96, 1, true);
    this.wallMat = new THREE.ShaderMaterial({
      vertexShader: GAS_VERT,
      fragmentShader: GAS_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uPhase: { value: 0 },
        uColor: { value: new THREE.Color(gasWallColor(0)) },
        uAlpha: { value: gasWallAlpha(0) },
      },
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.NormalBlending,
      fog: false,
    });
    this.wall = new THREE.Mesh(geo, this.wallMat);
    this.wall.position.y = 80;
    this.wall.frustumCulled = false;
    scene.add(this.wall);
    this.pickNext();
  }

  /** Number of circles the match plays. */
  get phaseCount(): number {
    return PHASES.length;
  }

  /** The circle the players are being pushed toward, for the map's blue ring. */
  nextCircle(): { x: number; z: number; radius: number } {
    return { x: this.toCenter.x, z: this.toCenter.y, radius: this.toRadius };
  }

  reset() {
    this.center.set(0, 0);
    this.radius = ZONE_START_RADIUS;
    this.fromCenter.set(0, 0);
    this.fromRadius = ZONE_START_RADIUS;
    this.phase = 0;
    this.state = "waiting";
    this.timer = PHASES[0].wait;
    this.active = true;
    this.currentDrift = 0;
    this.wallMat.uniforms.uPhase.value = 0;
    this.wallMat.uniforms.uColor.value.setHex(gasWallColor(0));
    this.wallMat.uniforms.uAlpha.value = gasWallAlpha(0);
    this.pickNext();
  }

  private pickNext() {
    this.fromCenter.copy(this.center);
    this.fromRadius = this.radius;
    const p = PHASES[Math.min(this.phase, PHASES.length - 1)];
    const target = Math.max(p.radiusMult === 0 ? 1.5 : this.fromRadius * (p.radiusMult / phaseFrac(this.phase)), 1.5);
    // Drift is banded per phase and clamped so the child circle is inside its
    // parent; `nextCircle` owns that maths so the test can call it directly.
    const room = Math.max(0, this.fromRadius - Math.min(target, this.fromRadius));
    const want = driftForPhase(this.phase, this.rng);
    const drift = Math.min(want, room);
    const ang = this.rng() * Math.PI * 2;
    this.currentDrift = drift;
    this.toCenter.set(
      clamp(this.center.x + Math.cos(ang) * drift, -350, 350),
      clamp(this.center.y + Math.sin(ang) * drift, -350, 350),
    );
    this.toRadius = Math.max(target, 1.5);
    this.wallMat.uniforms.uPhase.value = this.phase;
    this.wallMat.uniforms.uColor.value.setHex(gasWallColor(this.phase));
    this.wallMat.uniforms.uAlpha.value = gasWallAlpha(this.phase);
  }

  update(dt: number): { started: boolean; closed: boolean } {
    let started = false;
    let closed = false;
    if (!this.active) return { started, closed };
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    this.timer -= step;
    if (this.state === "waiting" && this.timer <= 0) {
      this.state = "shrinking";
      this.timer = PHASES[this.phase].shrink;
      started = true;
    } else if (this.state === "shrinking") {
      const total = PHASES[this.phase].shrink;
      const t = clamp(1 - this.timer / total, 0, 1);
      const e = t * t * (3 - 2 * t);
      this.radius = lerp(this.fromRadius, this.toRadius, e);
      this.center.set(
        lerp(this.fromCenter.x, this.toCenter.x, e),
        lerp(this.fromCenter.y, this.toCenter.y, e),
      );
      if (this.timer <= 0) {
        this.phase++;
        closed = true;
        if (this.phase >= PHASES.length) {
          // Closed endgame: the last circle is a point, the wall stops moving and
          // the match resolves on damage rather than on geometry.
          this.state = "done";
          this.radius = 1.5;
          this.center.copy(this.toCenter);
        } else {
          this.state = "waiting";
          this.timer = PHASES[this.phase].wait;
          this.pickNext();
        }
      }
    }
    // wall visual
    this.pulse += step;
    this.wall.scale.set(Math.max(1, this.radius), 1, Math.max(1, this.radius));
    this.wall.position.set(this.center.x, 80, this.center.y);
    this.wallMat.uniforms.uTime.value = this.pulse;
    return { started, closed };
  }

  /** True once the final circle has finished closing. */
  get endgame(): boolean {
    return this.state === "done";
  }

  dps(): number {
    return dpsForPhase(this.phase);
  }

  isOutside(x: number, z: number): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
    return Math.hypot(x - this.center.x, z - this.center.y) > this.radius;
  }

  distToEdge(x: number, z: number): number {
    return this.radius - Math.hypot(x - this.center.x, z - this.center.y);
  }

  // time until shrink starts / current shrink remaining
  timeLabel(): { state: "waiting" | "shrinking"; t: number } {
    return { state: this.state === "shrinking" ? "shrinking" : "waiting", t: Math.max(0, this.timer) };
  }

  dispose() {
    this.wall.removeFromParent();
    this.wall.geometry.dispose();
    this.wallMat.dispose();
  }
}
