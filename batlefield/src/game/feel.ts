// ============================================================
// FEEL — the one tuning surface for gunplay (Phase 5A)
// ============================================================
//
// Recoil used to be `recoilP += def.recoilV * 0.011` plus a `Math.random()`
// horizontal nudge, applied in `player.ts`, mirrored loosely by the view model's
// `kick()` and shaken again by the camera. Three systems, three shapes, and a
// pattern that could never be learned because every shot was random.
//
// Now every art-directed number lives here:
//
//   • a **recoil pattern** per weapon class — a deterministic function of the
//     shot index, so the tenth bullet goes where the player learned it goes;
//   • **camera punch** and roll, clamped so sustained fire shakes the frame but
//     never the player's lunch;
//   • **sprint-to-fire** time per class: the accuracy cost of running;
//   • **breath** budgets for the hold-your-breath steady aim;
//   • **inspect** timing, so the animation and its audio cannot drift apart.
//
// Pure data and pure maths. No DOM, no three.js, no `Math.random()`: the same
// shot index always produces the same kick, which is what makes the pattern
// learnable and the tests exact.

import type { WeaponClass } from "./types";

export interface RecoilPattern {
  /** Steps before the pattern repeats. */
  steps: number;
  /** Vertical climb per shot, degrees. */
  climb: number;
  /** Horizontal amplitude, degrees. */
  drift: number;
  /** Radians per step of the horizontal sine that gives the pattern its hook. */
  driftRate: number;
  /** Phase offset (radians) so classes do not share a shape. */
  phase: number;
  /** Steepness of the late-pattern vertical ramp (0 = flat climb). */
  ramp: number;
}

/**
 * Per-class recoil.
 *
 * Shape notes, so a future tuning pass does not flatten them into each other:
 *   pistol   short, snappy, returns quickly
 *   smg      fast and tight with a left bias
 *   ar       climbs then hooks right — the classic "learn the L"
 *   shotgun  one big push, no pattern worth learning
 *   dmr      slow, tall, almost vertical
 *   sniper   one violent step per shot
 *   lmg      long, wide, wanders — the reason you mount a bipod
 */
export const RECOIL_PATTERNS: Record<WeaponClass, RecoilPattern> = {
  pistol: { steps: 8, climb: 0.42, drift: 0.16, driftRate: 0.9, phase: 0.0, ramp: 0.0 },
  smg: { steps: 14, climb: 0.3, drift: 0.26, driftRate: 1.15, phase: 0.9, ramp: 0.15 },
  ar: { steps: 18, climb: 0.46, drift: 0.32, driftRate: 0.95, phase: 0.35, ramp: 0.55 },
  shotgun: { steps: 4, climb: 1.05, drift: 0.22, driftRate: 1.4, phase: 0.2, ramp: 0.0 },
  dmr: { steps: 12, climb: 0.72, drift: 0.2, driftRate: 0.7, phase: 1.4, ramp: 0.35 },
  sniper: { steps: 6, climb: 1.3, drift: 0.14, driftRate: 0.6, phase: 2.1, ramp: 0.0 },
  lmg: { steps: 24, climb: 0.38, drift: 0.42, driftRate: 0.72, phase: 1.9, ramp: 0.8 },
};

/** How hard the camera answers a shot, relative to the weapon's own kick. */
export const CAMERA_FEEL = {
  pitch: 0.55,
  yaw: 0.35,
  /** Radians of roll at full kick (≈1.2°). */
  rollMax: 0.021,
  /** Roll decay rate. */
  rollRecovery: 8.5,
  /** Punch decay, per second. */
  punchRecovery: 11,
  /** Hard ceiling so a 24-step LMG burst cannot spin the camera. */
  punchMax: 0.055,
} as const;

/**
 * Global gain on event-driven camera shake (explosions, gunshots, landings).
 *
 * Events are authored at "100 %" and this constant is the 100 %; the player's
 * `cameraShake` setting and `prefers-reduced-motion` scale it down from here.
 */
export const CAMERA_SHAKE_GAIN = 1;

/** Degrees of permanent (not recovered) climb per shot, as a fraction of kick. */
export const PERMANENT_CLIMB = 0.34;

/** ADS kick multiplier — aiming is steadier, not weightless. */
export const ADS_RECOIL_MULT = 0.72;

/** Attachment effects on the pattern. */
export const ATTACHMENT_RECOIL = {
  compensator: { vertical: 0.7, horizontal: 1 },
  suppressor: { vertical: 1.04, horizontal: 1.04 },
  grip: { vertical: 1, horizontal: 0.65 },
  laser: { vertical: 1, horizontal: 1 },
} as const;

/** Accuracy cost of firing straight out of a sprint, seconds. */
export const SPRINT_TO_FIRE: Record<WeaponClass, number> = {
  pistol: 0.14,
  smg: 0.16,
  ar: 0.22,
  shotgun: 0.26,
  dmr: 0.3,
  sniper: 0.42,
  lmg: 0.32,
};

/** Breath / steady-aim budget. */
export const BREATH = {
  /** Seconds of hold at full breath. */
  holdSeconds: 4.5,
  /** Seconds to refill from empty. */
  regenSeconds: 9,
  /** Sway multiplier at full hold (0.22 = 78 % calmer). */
  swayMult: 0.22,
  /** Extra spread reduction while holding. */
  spreadMult: 0.72,
} as const;

/** Weapon inspect: total length and the four animation beats. */
export const INSPECT = {
  duration: 2.6,
  beats: [0, 0.65, 1.35, 1.95] as const,
  /** Inspect is refused while reloading/sprinting — it is a quiet animation. */
  requiresIdle: true,
} as const;

/** Idle sway (breathing), in radians, before optic steadiness. */
export const SWAY = {
  vertical: 0.0055,
  horizontal: 0.0042,
  rate: 1.15,
  adsMult: 0.55,
} as const;

export interface RecoilStep {
  /** Degrees of upward kick for this shot. */
  pitch: number;
  /** Degrees of horizontal kick for this shot (signed). */
  yaw: number;
  /** Fraction of the pattern used up, 0..1 — drives the view model's shake. */
  progress: number;
}

/**
 * One deterministic shot of a pattern.
 *
 * `index` is the shot number *within the current burst* (0-based). The vertical
 * term ramps so the first shots are controllable and a long spray eventually
 * climbs out of the sight; the horizontal term is a sine whose phase is derived
 * from the index, giving each class a repeatable silhouette.
 */
export function recoilStep(
  cls: WeaponClass,
  index: number,
  adsAmt: number,
  opts: { compensator?: boolean; suppressor?: boolean; grip?: boolean; scale?: number } = {},
): RecoilStep {
  const pattern = RECOIL_PATTERNS[cls] ?? RECOIL_PATTERNS.ar;
  const i = Math.max(0, Math.floor(index));
  const step = i % pattern.steps;
  const cycle = Math.floor(i / pattern.steps);
  const ramp = 1 + (step / pattern.steps) * pattern.ramp + cycle * 0.25;
  const hScale = opts.grip === true ? ATTACHMENT_RECOIL.grip.horizontal : 1;
  const vScale = opts.compensator === true ? ATTACHMENT_RECOIL.compensator.vertical : 1;
  const suppress = opts.suppressor === true ? ATTACHMENT_RECOIL.suppressor.vertical : 1;
  const ads = 1 - Math.min(Math.max(adsAmt, 0), 1) * (1 - ADS_RECOIL_MULT);
  const scale = Math.max(0, opts.scale ?? 1);

  const pitch = pattern.climb * ramp * vScale * suppress * ads * scale;
  const yaw =
    Math.sin(step * pattern.driftRate + pattern.phase) * pattern.drift * hScale * ads * scale;
  return { pitch, yaw, progress: (step + 1) / pattern.steps };
}

/**
 * Camera punch for a shot: what the frame does, as opposed to what the aim does.
 *
 * Returned in radians so the camera can add it to pitch/yaw directly.
 */
export function cameraPunch(step: RecoilStep, scale = 1, sensitivity = 1): { pitch: number; yaw: number; roll: number } {
  const s = Math.max(0, scale) * Math.max(0, sensitivity);
  const pitch = (step.pitch * Math.PI) / 180 * CAMERA_FEEL.pitch * s;
  const yaw = (step.yaw * Math.PI) / 180 * CAMERA_FEEL.yaw * s;
  const capped = Math.max(-CAMERA_FEEL.punchMax, Math.min(CAMERA_FEEL.punchMax, pitch + yaw));
  const roll = Math.max(-CAMERA_FEEL.rollMax, Math.min(CAMERA_FEEL.rollMax, yaw * 1.6 + capped * 0.4));
  return { pitch: capped, yaw: Math.max(-CAMERA_FEEL.punchMax, Math.min(CAMERA_FEEL.punchMax, yaw)), roll };
}

/** Seconds before the pattern resets to step 0 (no shot for this long). */
export const BURST_RESET = 0.42;

/** Accuracy multiplier while the sprint-to-fire timer is running. */
export function sprintToFirePenalty(remaining: number, cls: WeaponClass): number {
  const total = SPRINT_TO_FIRE[cls] ?? SPRINT_TO_FIRE.ar;
  if (remaining <= 0 || total <= 0) return 1;
  const k = Math.min(1, remaining / total);
  // Up to 2.6× spread for the first shot out of a sprint, easing to 1.
  return 1 + k * 1.6;
}

/** Breath state: drain while holding, refill while not. Mutates the passed state. */
export interface BreathState {
  /** 0..1 of a full breath. */
  amount: number;
  /** True on the frame the hold started draining. */
  holding: boolean;
}

export function stepBreath(state: BreathState, dt: number, wantsHold: boolean, canHold: boolean): BreathState {
  const holding = wantsHold && canHold && state.amount > 0.02;
  if (holding) {
    state.amount = Math.max(0, state.amount - dt / BREATH.holdSeconds);
  } else {
    state.amount = Math.min(1, state.amount + dt / BREATH.regenSeconds);
  }
  // An empty lung is not a held breath: the state must agree with itself, or
  // the HUD draws a bar that says "holding" with nothing left to spend.
  state.holding = holding && state.amount > 0.001;
  return state;
}

/** Sway amplitude multiplier from breath + optic + movement. */
export function swayScale(breath: BreathState, opticSteadiness: number, moveSpeed: number, adsAmt: number): number {
  const hold = breath.holding ? BREATH.swayMult : 1;
  const move = 1 + Math.min(1.6, moveSpeed / 6) * (1 - adsAmt * 0.5);
  return hold * move / Math.max(1, opticSteadiness);
}
