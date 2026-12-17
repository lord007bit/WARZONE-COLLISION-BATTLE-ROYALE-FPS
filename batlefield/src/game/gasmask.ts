// ============================================================
// GAS MASK — durability, auto-equip and the cost of wearing it (Phase 5F)
// ============================================================
//
// A mask that the player has to think about is a mask that kills them while they
// think. So the rule is automatic and boring, and this module is the whole of it:
//
//   • **auto.** In gas → on. Out of gas → off. No key, no timer the player has to
//     watch, and (critically) no breathing loop playing in a quiet field.
//   • **finite.** 100 durability, 0.85/s while filtering. A mask lasts ~2 minutes
//     of gas, which is roughly one full late circle: enough to rotate, not enough
//     to camp.
//   • **audible cost.** While on, movement is 8 % slower and aim sway is 15 %
//     higher. The mask is a trade, and the trade is legible in the stats.
//
// The audio and the HUD read this state; neither of them decides anything.

export const MASK = {
  /** Durability at full. */
  maxDurability: 100,
  /** Durability per second while the filter is doing work. */
  drainPerSecond: 0.85,
  /**
   * The zone phase (1-based) at which the gas becomes bad enough that the mask
   * starts filtering. Earlier circles hiss but do not need protection, which
   * keeps the mask a late-game decision instead of a tax on the whole match.
   */
  activeFromPhase: 5,
  /** Movement multiplier while worn (0.92 = 8 % slower). */
  moveScale: 0.92,
  /** Aim-sway multiplier while worn (1.15 = 15 % more sway). */
  swayScale: 1.15,
  /** Fraction of gas damage that still gets through a working filter. */
  gasDamageScale: 0.15,
  /** Seconds of the put-on / take-off beat (the HUD shows the mask moving). */
  equipSeconds: 0.45,
} as const;

export interface MaskState {
  /** Durability 0–100. */
  durability: number;
  /** True while the filter is on the face. */
  on: boolean;
  /** True once a mask has been acquired (found or bought). */
  owned: boolean;
  /** 0..1 through the equip animation; 1 = settled. */
  equip: number;
  /** Cumulative gas damage prevented, for the end-of-match summary. */
  filtered: number;
}

export function createMask(owned = false): MaskState {
  return { durability: owned ? MASK.maxDurability : 0, on: false, owned, equip: 1, filtered: 0 };
}

/** True when the gas at this phase is strong enough to need a filter. */
export function gasNeedsMask(phase: number): boolean {
  const p = Number.isFinite(phase) ? Math.max(1, Math.floor(phase)) : 1;
  return p >= MASK.activeFromPhase;
}

/**
 * Whether the player should be masked right now.
 *
 * `inGas` is the *safe-area* test, not the "is there a wall nearby" test: the gas
 * is everywhere outside the circle, and the mask is irrelevant inside it.
 */
export function wantsMask(inGas: boolean, phase: number, state: MaskState): boolean {
  return state.owned && state.durability > 0 && inGas && gasNeedsMask(phase);
}

export interface MaskStep {
  state: MaskState;
  /** True on the step the mask went on. */
  putOn: boolean;
  /** True on the step the mask came off. */
  putOff: boolean;
  /** True on the step the filter ran dry. */
  broke: boolean;
  /** Gas damage multiplier to apply this step (1 = no protection). */
  damageScale: number;
}

/**
 * Advances the mask one step.
 *
 * Junk `dt` is ignored rather than clamped, because a paused frame must not drain
 * a filter. The returned `damageScale` is the only thing the damage path needs to
 * consult, so "is the mask on" never has to be re-derived in the engine.
 */
export function stepMask(
  state: MaskState,
  dt: number,
  opts: { inGas: boolean; phase: number },
): MaskStep {
  const result: MaskStep = { state, putOn: false, putOff: false, broke: false, damageScale: 1 };
  if (!state.owned) return result;
  const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.5) : 0;
  const want = wantsMask(opts.inGas, opts.phase, state);
  let next = state;

  if (want && !state.on) {
    next = { ...next, on: true, equip: 0 };
    result.putOn = true;
  } else if (!want && state.on) {
    next = { ...next, on: false, equip: 0 };
    result.putOff = true;
  }

  if (step > 0) {
    const equip = Math.min(1, next.equip + step / MASK.equipSeconds);
    let durability = next.durability;
    if (next.on && step > 0) durability = Math.max(0, durability - MASK.drainPerSecond * step);
    const broke = next.on && durability === 0 && next.durability > 0;
    if (broke) {
      // A dry filter comes off. The mask is not destroyed, just useless until the
      // player finds another one (or a station sells one).
      next = { ...next, durability: 0, on: false, equip, owned: false };
      result.broke = true;
    } else {
      next = { ...next, durability, equip };
    }
  }

  if (next.on) {
    result.damageScale = MASK.gasDamageScale;
    result.state = next;
    return result;
  }
  result.state = next;
  return result;
}

/** Movement multiplier (1 when the mask is off). */
export function maskMoveScale(state: MaskState): number {
  return state.on ? MASK.moveScale : 1;
}

/** Aim-sway multiplier (1 when the mask is off). */
export function maskSwayScale(state: MaskState): number {
  return state.on ? MASK.swayScale : 1;
}

export interface MaskBar {
  visible: boolean;
  /** 0..1 of the bar. */
  fraction: number;
  tone: "ok" | "low" | "empty";
  /** `true` when the mask is on (the HUD animates the mask in). */
  active: boolean;
}

/**
 * The HUD bar.
 *
 * Hidden entirely when the player owns no mask — a full bar for someone who has no
 * mask is worse than no bar at all. Low is under 25 %, which is about 30 s of gas.
 */
export function maskBar(state: MaskState): MaskBar {
  const fraction = Math.max(0, Math.min(1, state.durability / MASK.maxDurability));
  if (!state.owned && state.durability <= 0) {
    return { visible: false, fraction: 0, tone: "empty", active: false };
  }
  const tone: MaskBar["tone"] = fraction <= 0 ? "empty" : fraction < 0.25 ? "low" : "ok";
  return { visible: true, fraction, tone, active: state.on };
}

/**
 * The pass's authored vignette tint (`pipeline.ts`). The gas grade must return
 * *these* channels at `amount === 0` — not an approximation — so an un-gassed
 * frame is bit-identical to a pre-5F frame (task 5G.0).
 */
export const GAS_GRADE_TINT = 0x05070a;

/** The hot end of the grade: a mid red, still a *tint*, not a light. */
export const GAS_GRADE_HOT = { r: 0.62, g: 0.11, b: 0.03 } as const;

/**
 * The screen grade for the gas (task 5F, identity-hardened by 5G.0).
 *
 * Pure so the pipeline's uniform values can be asserted without a GL context.
 * `amount = 0` returns the pass's authored tint and strength exactly (an
 * identity transform); as `amount` rises the tint moves toward a hot red and the
 * vignette tightens. The channels are **sRGB**, which is what the pipeline feeds
 * to `Color.setRGB(..., SRGBColorSpace)` — the same conversion `new Color(hex)`
 * performs, so the round-trip closes.
 *
 * `amount` is clamped, so a caller that passes a NaN cannot black out the screen.
 */
export function gasGrade(
  amount: number,
  baseStrength = 0.3,
): { tint: { r: number; g: number; b: number }; strength: number } {
  const k = Number.isFinite(amount) ? Math.max(0, Math.min(1, amount)) : 0;
  const from = {
    r: ((GAS_GRADE_TINT >> 16) & 0xff) / 255,
    g: ((GAS_GRADE_TINT >> 8) & 0xff) / 255,
    b: (GAS_GRADE_TINT & 0xff) / 255,
  };
  const base = Number.isFinite(baseStrength) ? Math.max(0, Math.min(0.35, baseStrength)) : 0.3;
  if (k === 0) return { tint: { ...from }, strength: base };
  return {
    tint: {
      r: from.r + (GAS_GRADE_HOT.r - from.r) * k,
      g: from.g + (GAS_GRADE_HOT.g - from.g) * k,
      b: from.b + (GAS_GRADE_HOT.b - from.b) * k,
    },
    strength: Math.min(0.55, base + 0.25 * k),
  };
}

/** How many seconds of filtering are left. Shown in the HUD tooltip. */
export function maskSecondsLeft(state: MaskState): number {
  return Math.max(0, Math.round((state.durability / MASK.drainPerSecond) * 10) / 10);
}
