// ============================================================
// LOCOMOTION — the movement model, as numbers instead of literals (Phase 5B)
// ============================================================
//
// Before this module the whole movement model was five literals inside
// `Player.update`: `6.8` sprint, `4.4` walk, `2.4` crouch, `1.3` downed, `6.4`
// jump. There was no tactical sprint, no slide, no mantle, and a landing was a
// single `landDip = 0.12` with a hard damage threshold at 13 m/s.
//
// Everything a player feels from the ground up is now here, pure and testable:
//
//   • `MOVE`          — the speed ladder, gravity, jump, step-up, eye heights;
//   • `TAC_SPRINT`    — the second gear, its stamina budget and recovery;
//   • `SLIDE`         — entry, friction curve, minimum exit speed, ADS cancel;
//   • `MANTLE`        — the ledge band, per-height durations, the vault profile;
//   • `LANDING`       — impact → dip, slow, dust and fall damage;
//   • `staminaArc()`  — what the HUD draws, so the bar cannot disagree with it.
//
// No three.js, no DOM, no `Math.random()`.

/** What the locomotion state machine is doing this frame. */
export type MoveMode = "walk" | "sprint" | "tac-sprint" | "slide" | "mantle" | "air" | "crouch" | "downed";

export interface MoveSpec {
  /** Metres per second. */
  walk: number;
  sprint: number;
  tacSprint: number;
  crouch: number;
  downed: number;
  /** Aiming down sights, as a fraction of the current speed. */
  adsMult: number;
  /** Gravity, m/s². */
  gravity: number;
  /** Jump impulse, m/s. */
  jump: number;
  /** The tallest step the player walks over without a mantle. */
  stepUp: number;
  /** Collision half-width and the two standing heights. */
  halfWidth: number;
  standHeight: number;
  crouchHeight: number;
  eyeStand: number;
  eyeCrouch: number;
  eyeSlide: number;
}

export const MOVE: MoveSpec = {
  walk: 4.4,
  sprint: 6.8,
  tacSprint: 8.4,
  crouch: 2.4,
  downed: 1.3,
  adsMult: 0.55,
  gravity: 21,
  jump: 6.4,
  stepUp: 0.56,
  halfWidth: 0.36,
  standHeight: 1.75,
  crouchHeight: 1.3,
  eyeStand: 1.62,
  eyeCrouch: 1.05,
  eyeSlide: 0.86,
};

/**
 * Tactical sprint.
 *
 * One extra gear, gated by a continuous sprint rather than a second key (a
 * second key would fight `Shift`-for-breath, which §13.3 protects). It is a
 * budget, not a toggle: the player spends it crossing open ground and it comes
 * back while they are doing something else.
 */
export const TAC_SPRINT = {
  /** Seconds of continuous sprint before the second gear engages. */
  engageAfter: 0.55,
  /** Seconds of tac sprint from full stamina. */
  duration: 4.5,
  /** Seconds to refill from empty. */
  regen: 7.5,
  /** Stamina fraction below which the gear disengages (hysteresis). */
  disengageAt: 0.06,
  /** Speed multiplier applied to the walk speed while at zero stamina. */
  exhaustedMult: 1.12,
} as const;

/** Slide: a committed, decaying burst with a cancel window. */
export const SLIDE = {
  /** Minimum horizontal speed to be allowed to start a slide. */
  minEntrySpeed: 4.2,
  /** Speed at the start of the slide, m/s. */
  entrySpeed: 9.4,
  /** Speed the slide decays to before it ends. */
  exitSpeed: 3.0,
  /** Slide length in seconds at entry speed. */
  duration: 0.72,
  /** Below this much slide left, crouch is already standing the player up. */
  standAt: 0.18,
  /** Earliest moment a slide may be cancelled into ADS (the "slide cancel"). */
  adsCancelAfter: 0.12,
  /** Eye height is dropped over this fraction of the slide, then held. */
  dipIn: 0.12,
  /** A slide that ends on a ledge this tall can chain into a mantle. */
  chainMantle: true,
} as const;

/** Mantle / vault over a ledge. */
export const MANTLE = {
  /** The ledge band: above the step-up, at or below this. */
  maxHeight: 1.35,
  /** Anything at or under the step-up is walked over instead. */
  minHeight: 0.58,
  /** Seconds for a low vault (≤ 0.9 m). */
  lowDuration: 0.34,
  /** Seconds for a full chest-high mantle (1.35 m). */
  highDuration: 0.62,
  /** How far past the edge the player is placed on top. */
  forwardOffset: 0.42,
  /** Peak of the vertical arc, as a fraction of the ledge height above it. */
  arc: 0.28,
  /** Camera dip at the start and end of the motion, metres. */
  cameraDip: 0.18,
  /** Mantle cannot be started again this soon after one finishes. */
  cooldown: 0.25,
} as const;

/** Landing weight: what a fall costs in camera, speed, dust and health. */
export const LANDING = {
  /** Below this impact speed nothing happens at all. */
  silentBelow: 4.0,
  /** From here the landing dips the camera and puffs dust. */
  heavyAbove: 8.5,
  /** From here it also slows the player and hurts. */
  damageAbove: 13.0,
  /** Damage per m/s of impact above `damageAbove`. */
  damagePerSpeed: 6,
  /** Camera dip in metres at `heavyAbove`, scaling with impact. */
  dipMax: 0.38,
  /** Seconds of movement slow after a heavy landing. */
  slowTime: 0.42,
  /** Speed multiplier during that slow. */
  slowMult: 0.55,
  /** Base dust strength handed to the FX pool, 0..1. */
  dust: 0.75,
} as const;

export interface SlideState {
  /** Seconds of slide remaining. */
  t: number;
  /** Total duration this slide started with. */
  duration: number;
  /** Unit direction (x,z) the slide was committed to. */
  dirX: number;
  dirZ: number;
}

export interface MantleState {
  /** Seconds elapsed. */
  t: number;
  /** Total duration. */
  duration: number;
  fromX: number;
  fromY: number;
  fromZ: number;
  toX: number;
  toY: number;
  toZ: number;
  /** Ledge height for the arc. */
  rise: number;
}

export interface StaminaState {
  /** 0..1 tac-sprint budget. */
  amount: number;
  /** True while the second gear is actually engaged. */
  engaged: boolean;
}

/** A weapon-agnostic speed for the current mode, before multipliers. */
export function baseSpeed(mode: MoveMode, stamina: StaminaState): number {
  switch (mode) {
    case "downed":
      return MOVE.downed;
    case "crouch":
      return MOVE.crouch;
    case "slide":
      return SLIDE.entrySpeed;
    case "tac-sprint":
      return MOVE.tacSprint;
    case "sprint":
      // An exhausted player still moves faster than a walk, but not much.
      return stamina.amount > 0.2 ? MOVE.sprint : MOVE.walk * TAC_SPRINT.exhaustedMult;
    default:
      return MOVE.walk;
  }
}

/**
 * Advances the tac-sprint budget and decides whether the gear is engaged.
 *
 * `holdingSprint` is "sprint is held and the player is moving forward"; `sprintT`
 * is how long that has been true. Hysteresis on the way out stops the gear
 * flickering on and off at the bottom of the bar.
 */
export function stepTacSprint(
  state: StaminaState,
  dt: number,
  holdingSprint: boolean,
  sprintT: number,
): StaminaState {
  const canEngage = holdingSprint && sprintT >= TAC_SPRINT.engageAfter;
  if (state.engaged) {
    if (!canEngage || state.amount <= TAC_SPRINT.disengageAt) {
      state.engaged = false;
    }
  } else if (canEngage && state.amount > TAC_SPRINT.disengageAt) {
    state.engaged = true;
  }

  if (state.engaged) {
    state.amount = Math.max(0, state.amount - dt / TAC_SPRINT.duration);
  } else {
    state.amount = Math.min(1, state.amount + dt / TAC_SPRINT.regen);
  }
  // The check above runs on the *entering* budget; a frame that spends the last
  // of it has to disengage now, or the gear would run on empty for one frame.
  if (state.engaged && state.amount <= TAC_SPRINT.disengageAt) state.engaged = false;
  return state;
}

/** Starts a slide, or `null` when the player is not eligible. */
export function startSlide(speed: number, dirX: number, dirZ: number): SlideState | null {
  if (speed < SLIDE.minEntrySpeed) return null;
  const len = Math.hypot(dirX, dirZ);
  const nx = len > 1e-6 ? dirX / len : 0;
  const nz = len > 1e-6 ? dirZ / len : -1;
  return { t: 0, duration: SLIDE.duration, dirX: nx, dirZ: nz };
}

/**
 * Slide speed at a point in time.
 *
 * Ease-out: most of the speed is lost in the first third, which is what makes a
 * slide feel like a commitment instead of a teleport.
 */
export function slideSpeed(t: number, duration: number = SLIDE.duration): number {
  const k = Math.max(0, Math.min(1, t / Math.max(0.001, duration)));
  const eased = 1 - Math.pow(k, 0.55);
  return SLIDE.exitSpeed + (SLIDE.entrySpeed - SLIDE.exitSpeed) * eased;
}

/** True once the crouch key may stand the player up out of a slide. */
export function slideCanCancel(t: number, duration: number = SLIDE.duration): boolean {
  return t >= duration - SLIDE.standAt || t >= duration;
}

/** Eye height while sliding: drops in over `dipIn`, then rides at `eyeSlide`. */
export function slideEyeHeight(t: number, duration: number = SLIDE.duration): number {
  const k = Math.max(0, Math.min(1, t / (duration * SLIDE.dipIn)));
  return MOVE.eyeStand + (MOVE.eyeSlide - MOVE.eyeStand) * k;
}

/** Builds the mantle motion for a ledge `height` metres above the player. */
export function planMantle(
  fromX: number,
  fromY: number,
  fromZ: number,
  height: number,
  dirX: number,
  dirZ: number,
): MantleState | null {
  if (height < MANTLE.minHeight || height > MANTLE.maxHeight) return null;
  const len = Math.hypot(dirX, dirZ);
  const nx = len > 1e-6 ? dirX / len : 0;
  const nz = len > 1e-6 ? dirZ / len : -1;
  const span = Math.max(0, Math.min(1, (height - MANTLE.minHeight) / (MANTLE.maxHeight - MANTLE.minHeight)));
  return {
    t: 0,
    duration: MANTLE.lowDuration + (MANTLE.highDuration - MANTLE.lowDuration) * span,
    fromX,
    fromY,
    fromZ,
    toX: fromX + nx * (MOVE.halfWidth * 2 + MANTLE.forwardOffset),
    toY: fromY + height + 0.02,
    toZ: fromZ + nz * (MOVE.halfWidth * 2 + MANTLE.forwardOffset),
    rise: height,
  };
}

/**
 * Position along the mantle path, and how far the camera should dip.
 *
 * Horizontal motion is eased (smoothstep), which is what makes the body swing
 * over the lip; the vertical term is **ease-out** so the hips are already above
 * the ledge while the shoulders are still coming across. Vertical progress is
 * monotonic on purpose — an arc that peaks above the destination and then drops
 * reads as a jump, and lands the player back on the wall's face.
 */
export function mantlePoint(m: MantleState): { x: number; y: number; z: number; dip: number; done: boolean } {
  const k = Math.max(0, Math.min(1, m.t / Math.max(0.001, m.duration)));
  const hs = k * k * (3 - 2 * k);
  const vs = 1 - (1 - k) * (1 - k);
  return {
    x: m.fromX + (m.toX - m.fromX) * hs,
    y: m.fromY + (m.toY - m.fromY) * vs,
    z: m.fromZ + (m.toZ - m.fromZ) * hs,
    dip: Math.sin(k * Math.PI) * MANTLE.cameraDip,
    done: k >= 1,
  };
}

export interface LandingResult {
  /** Health lost, floored to an integer; 0 for a safe landing. */
  damage: number;
  /** Camera dip in metres. */
  dip: number;
  /** Seconds of movement slow. */
  slow: number;
  /** Dust burst strength 0..1; 0 means no dust at all. */
  dust: number;
  /** True when this landing deserves a sound. */
  audible: boolean;
  /** Coarse weight band, for audio and animation selection. */
  band: "soft" | "firm" | "heavy" | "crushing";
}

/** What a landing at this impact speed (m/s, positive) costs the player. */
export function landingImpact(impact: number): LandingResult {
  const v = Number.isFinite(impact) ? Math.max(0, impact) : 0;
  if (v < LANDING.silentBelow) {
    return { damage: 0, dip: 0, slow: 0, dust: 0, audible: false, band: "soft" };
  }
  const heaviness = Math.max(0, Math.min(1, (v - LANDING.heavyAbove) / (LANDING.damageAbove - LANDING.heavyAbove + 6)));
  const over = Math.max(0, v - LANDING.damageAbove);
  const damage = over > 0 ? Math.floor(over * LANDING.damagePerSpeed) : 0;
  const band: LandingResult["band"] = v >= LANDING.damageAbove ? "crushing" : v >= LANDING.heavyAbove ? "heavy" : "firm";
  return {
    damage,
    dip: v >= LANDING.heavyAbove ? LANDING.dipMax * (0.45 + heaviness * 0.55) : 0.12,
    slow: v >= LANDING.heavyAbove ? LANDING.slowTime : 0,
    dust: v >= LANDING.heavyAbove ? LANDING.dust * (0.55 + heaviness * 0.45) : 0.18,
    audible: true,
    band,
  };
}

/**
 * The stamina arc the HUD draws.
 *
 * `sweep` is the fraction of a circle to fill, `alpha` how strongly, and `tone`
 * which colour the palette should use. A full bar is not drawn at all — the
 * HUD is quieter when there is nothing to report.
 */
export function staminaArc(state: StaminaState): { visible: boolean; sweep: number; alpha: number; tone: "ok" | "low" | "empty" } {
  const amount = Math.max(0, Math.min(1, state.amount));
  const tone: "ok" | "low" | "empty" = state.engaged ? (amount < 0.25 ? "low" : "ok") : amount <= 0.001 ? "empty" : "ok";
  return {
    visible: state.engaged || amount < 0.999,
    sweep: amount,
    alpha: state.engaged ? 0.85 : amount < 0.999 ? 0.45 : 0,
    tone,
  };
}

/** The HUD label for a mode; `null` for the silent modes. */
export function moveModeLabel(mode: MoveMode): string | null {
  switch (mode) {
    case "tac-sprint":
      return "TAC SPRINT";
    case "slide":
      return "SLIDE";
    case "mantle":
      return "MANTLE";
    default:
      return null;
  }
}
