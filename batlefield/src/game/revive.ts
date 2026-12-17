// ============================================================
// SELF-REVIVE — the 12-second channel that decides a late fight (Phase 5F)
// ============================================================
//
// Being downed with a self-revive kit is the most tense twelve seconds in the
// match, and the rules have to be exact or it stops being tense and starts being
// arbitrary:
//
//   • **one kit at a time.** Buying another at a station is the only way to get a
//     second chance, so a squad cannot farm them on the ground.
//   • **interruptible.** Damage, cancelling or moving off the channel resets it
//     with a 1.6× penalty on the *next* attempt — enough to punish a bad channel,
//     not enough to make it hopeless.
//   • **deterministic.** Every number below is pure, so the HUD ring and the
//     engine's state cannot disagree about how far through the channel you are.

export const SELF_REVIVE = {
  /** Seconds of uninterrupted channel. */
  channelSeconds: 12,
  /** Progress lost on interruption, as a multiplier of the channel. */
  interruptPenalty: 1.6,
  /** Health restored on a successful self-revive. */
  reviveHp: 35,
  /** Bleedout time, so a self-revive is a race against the clock too. */
  bleedoutSeconds: 45,
} as const;

export interface SelfReviveState {
  /** Kits carried (0 or 1). */
  kits: number;
  /** Seconds channelled on the current attempt. */
  progress: number;
  /** True while the channel is running. */
  active: boolean;
  /** Extra seconds the next attempt must play, from an interruption. */
  penalty: number;
  /** Attempts made this match (for the summary). */
  attempts: number;
}

export function createSelfRevive(kits = 0): SelfReviveState {
  return { kits: Math.max(0, Math.floor(kits)), progress: 0, active: false, penalty: 0, attempts: 0 };
}

/** True when the player can start (or restart) the channel. */
export function canSelfRevive(state: SelfReviveState, downed: boolean, dead: boolean): boolean {
  return downed && !dead && state.kits > 0;
}

/** Seconds the current attempt needs, including any interruption penalty. */
export function channelTarget(state: SelfReviveState): number {
  return SELF_REVIVE.channelSeconds + Math.max(0, state.penalty);
}

export interface ReviveStep {
  state: SelfReviveState;
  /** True when the channel finished on this step (the caller should stand up). */
  revived: boolean;
  /** 0..1 for the HUD ring. */
  fraction: number;
}

/** Starts the channel. Returns the same state object when it cannot start. */
export function beginSelfRevive(state: SelfReviveState, downed: boolean, dead: boolean): SelfReviveState {
  if (!canSelfRevive(state, downed, dead)) return state;
  if (state.active) return state;
  return { ...state, active: true, progress: 0, attempts: state.attempts + 1 };
}

/**
 * Advances the channel.
 *
 * The channel completes on the step that reaches the target and consumes the kit
 * exactly once; the returned state then has `kits` decremented, so a second call
 * cannot revive again.
 */
export function stepSelfRevive(
  state: SelfReviveState,
  dt: number,
  opts: { downed: boolean; dead: boolean; interrupted?: boolean },
): ReviveStep {
  const target = channelTarget(state);
  if (!state.active || state.kits <= 0 || opts.dead) {
    return { state, revived: false, fraction: 0 };
  }
  if (!opts.downed) {
    // Standing up by any other means cancels the channel without a penalty: the
    // kit is still in the pocket.
    return { state: { ...state, active: false, progress: 0 }, revived: false, fraction: 0 };
  }

  if (opts.interrupted) {
    // Interruption costs the kit's progress *and* adds time to the next attempt,
    // which is what makes channelling in the open a gamble.
    const penalty = Math.max(state.penalty, SELF_REVIVE.interruptPenalty);
    return {
      state: { ...state, active: false, progress: 0, penalty },
      revived: false,
      fraction: 0,
    };
  }

  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const progress = Math.min(target, state.progress + step);
  // Accumulating 60 frames into 12 s lands on 11.999999999999973. An epsilon is
  // the difference between "the channel finished" and "press F again", so the
  // comparison is against a tolerance rather than against the float.
  if (progress >= target - 1e-6) {
    return {
      state: { ...state, kits: Math.max(0, state.kits - 1), progress: 0, active: false, penalty: 0 },
      revived: true,
      fraction: 1,
    };
  }
  return {
    state: { ...state, progress },
    revived: false,
    fraction: Math.max(0, Math.min(1, progress / target)),
  };
}

/** Cancels the channel (bound to the same key that started it). */
export function cancelSelfRevive(state: SelfReviveState): SelfReviveState {
  if (!state.active) return state;
  return { ...state, active: false, progress: 0 };
}

/**
 * A purchased kit.
 *
 * The engine checks `kits === 0` before charging, so this just adds one; it is
 * here so the station's grant path has a single, testable entry point.
 */
export function grantSelfReviveKit(state: SelfReviveState): SelfReviveState {
  return { ...state, kits: 1 };
}

/** Seconds remaining on the current attempt. */
export function reviveSecondsLeft(state: SelfReviveState): number {
  return Math.max(0, Math.round((channelTarget(state) - state.progress) * 10) / 10);
}
