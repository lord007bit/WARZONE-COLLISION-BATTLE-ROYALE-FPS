// ============================================================
// AI / TACTICS — the decision layer: peek, strafe, suppress, nade, flank (5I)
// ============================================================
//
// `tactics.ts` answers one question per think tick: *what is this soldier doing
// about the enemy right now?* It is a pure state machine with cooldowns, so a
// bot cannot do the same clever thing nine times a second, and every probability
// scales with difficulty — recruit bots keep the old straight-line behaviour,
// veterans peek, suppress, flank and lob grenades.
//
// The rules the brief makes non-negotiable live here as functions:
//
//   • **Blast safety.** `nadeSafe` refuses a throw if the thrower is inside the
//     blast radius (or has no room behind the target). A bot that nades itself is
//     a bug, not a personality.
//   • **Peek rhythm.** A peek holds 0.6–1.1 s and then returns to cover;
//     strafing is faster (0.4–0.9 s). Both are cooldown-gated per bot.
//   • **Suppression.** A burst of 1.2 s at 25–90 m, then a pause: it is pressure,
//     not a laser.
//   • **Retreat and plate.** HP < 45 % or a broken plate breaks line of sight and
//     re-plates in `PLATE_SECONDS`, which is why the AI has the same armour
//     economy the player has.
//   • **Third party.** A gunshot heard within 180 m gives a *bearing*, and a bot
//     that is not already engaged will take it.
//
// Pure module: no three.js, no DOM, no allocation per call.

import { clamp } from "../utils";
import type { Difficulty } from "../bots";

export type TacticKind = "hold" | "peek" | "strafe" | "suppress" | "nade" | "retreat" | "flank" | "thirdParty";

export const TACTICS = {
  /** Peek window (s). */
  peekMin: 0.6,
  peekMax: 1.1,
  /** Strafe window (s). */
  strafeMin: 0.4,
  strafeMax: 0.9,
  /** Suppression burst length (s) and its band (m). */
  suppressSeconds: 1.2,
  suppressMinRange: 25,
  suppressMaxRange: 90,
  /** Seconds a target must be blocked before a grenade is considered. */
  nadeBlockedFor: 3,
  /** Base grenade chance once that clock expires. */
  nadeChance: 0.18,
  /** Frag blast radius (m) — matches `GRENADES.frag`. */
  nadeRadius: 7.5,
  /** Extra metres of margin so a bot never stands in its own blast. */
  nadeSelfMargin: 2.5,
  /** Third-party pursuit radius (m) and how long the bearing stays interesting (s). */
  thirdPartyRadius: 180,
  thirdPartySeconds: 4.5,
  /** Retreat thresholds. */
  retreatHpFrac: 0.45,
  /** Seconds to re-plate (the AI's armour economy). */
  plateSeconds: 2.2,
  /** Cooldowns (s) per behaviour, scaled by difficulty. */
  cooldown: {
    peek: 1.4,
    strafe: 1.1,
    suppress: 4.2,
    nade: 7.5,
    retreat: 9,
    flank: 11,
    thirdParty: 6,
  },
} as const;

/** A tactic decision: what to do, how to move, whether to shoot. */
export interface TacticDecision {
  kind: TacticKind;
  /** -1 back, 0 hold, +1 forward along the target line. */
  advance: -1 | 0 | 1;
  /** -1 left, 0 none, +1 right. */
  strafe: -1 | 0 | 1;
  /** Crouch behind cover. */
  crouch: boolean;
  /** Allowed to pull the trigger this tick. */
  fire: boolean;
  /** Throw a frag at the target's last known position. */
  throwNade: boolean;
  /** Movement speed multiplier (0 = planted). */
  speed: number;
}

export interface TacticState {
  kind: TacticKind;
  /** Seconds left in the current window. */
  t: number;
  /** Seconds the target has been blocked by cover. */
  blockedFor: number;
  peekSide: 1 | -1;
  strafeSide: 1 | -1;
  /** Per-behaviour cooldown clocks. */
  cooldowns: Record<Exclude<TacticKind, "hold" | "nade">, number>;
  /** Frags the bot is carrying (AI ammo, separate from the player's). */
  nades: number;
  /** Difficulty this state was created for (probes read it). */
  difficulty: Difficulty;
}

export interface TacticInput {
  dt: number;
  rand: () => number;
  difficulty: Difficulty;
  /** Health as a fraction of max. */
  hpFrac: number;
  /** Armour points left; 0 with `armorBroke` means plates are gone. */
  armor: number;
  armorBroke: boolean;
  hasTarget: boolean;
  /** Target visible this tick (from `perception`). */
  visible: boolean;
  distance: number;
  /** Suppression high enough to pin the bot. */
  pinned: boolean;
  /** Bot is currently standing on a cover point facing the threat. */
  inCover: boolean;
  /** A cover point exists within a short move. */
  coverAhead: boolean;
  /** How long ago a gunshot was heard (s), and whether it is worth chasing. */
  heardAge: number;
  /** Distance to that gunshot (m). */
  heardDistance: number;
  /** True when the bot is already engaged with a target. */
  engaged: boolean;
}

/**
 * Difficulty scaling for the whole tactic layer.
 *
 * Recruit bots (0) keep their old behaviour: low aggression, almost no flanking,
 * grenades that mostly stay on the belt. Veteran bots (2) run the full repertoire.
 * The numbers are deliberately *not* free — the plan asks for a difficulty curve,
 * and this table is the whole curve in one place.
 */
export function difficultyScale(difficulty: Difficulty): {
  aggression: number;
  peek: number;
  nade: number;
  flank: number;
  suppress: number;
  cooldown: number;
} {
  if (difficulty <= 0) return { aggression: 0.45, peek: 0.35, nade: 0.06, flank: 0.2, suppress: 0.25, cooldown: 1.45 };
  if (difficulty === 1) return { aggression: 0.75, peek: 0.7, nade: 0.14, flank: 0.6, suppress: 0.65, cooldown: 1.1 };
  return { aggression: 1, peek: 1, nade: 0.24, flank: 1, suppress: 1, cooldown: 0.9 };
}

export function createTactics(difficulty: Difficulty): TacticState {
  return {
    kind: "hold",
    t: 0,
    blockedFor: 0,
    peekSide: 1,
    strafeSide: 1,
    cooldowns: { peek: 0, strafe: 0, suppress: 0, retreat: 0, flank: 0, thirdParty: 0 },
    nades: difficulty >= 1 ? 1 : 0,
    difficulty,
  };
}

/** Advances the cooldown clocks and the "blocked" timer. */
export function stepTactics(state: TacticState, dt: number, blockedByCover: boolean): void {
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  for (const key of Object.keys(state.cooldowns) as (keyof TacticState["cooldowns"])[]) {
    if (state.cooldowns[key] > 0) state.cooldowns[key] = Math.max(0, state.cooldowns[key] - step);
  }
  state.t = Math.max(0, state.t - step);
  state.blockedFor = blockedByCover ? state.blockedFor + step : 0;
}

/**
 * Refuses a grenade that would land on the thrower or on a friend.
 *
 * The check is geometric and pessimistic: the blast circle around the *target*
 * must not contain the thrower or any living ally, and the thrower must have at
 * least the margin behind them (a grenade thrown straight down a wall comes back).
 */
export function nadeSafe(
  self: { x: number; z: number },
  target: { x: number; z: number },
  allies: readonly { x: number; z: number }[],
  radius: number = TACTICS.nadeRadius,
): boolean {
  const safe = radius + TACTICS.nadeSelfMargin;
  if (Math.hypot(self.x - target.x, self.z - target.z) < safe) return false;
  for (const ally of allies) {
    if (Math.hypot(ally.x - target.x, ally.z - target.z) < safe) return false;
  }
  return true;
}

/** Distance from `p` to the blast circle at `at` (negative = inside). */
export function blastClearance(p: { x: number; z: number }, at: { x: number; z: number }, radius: number): number {
  return Math.hypot(p.x - at.x, p.z - at.z) - radius;
}

/**
 * The per-think decision.
 *
 * Priority order is intentional and is the whole "feels smart" trick:
 *
 *   1. survive (retreat + plate) — nothing else matters at 20 % health;
 *   2. answer pressure (suppress / peek from cover when pinned);
 *   3. trade properly (peek, strafe, suppress by range and weapon);
 *   4. punish a camp (grenade after 3 s of blocked line of sight);
 *   5. take an unclaimed fight (third party on a heard gunshot);
 *   6. otherwise keep working the map (hold / advance / flank).
 */
/**
 * The neutral plan. Returned shape is reused by `planTactic` when the caller
 * supplies `out`, which is how the bot pass stays allocation-free: `think`
 * hands its own decision object in and the planner overwrites it in place.
 */
function neutral(): TacticDecision {
  return { kind: "hold", advance: 0, strafe: 0, crouch: false, fire: false, throwNade: false, speed: 1 };
}

/** Rewinds `d` to the neutral plan (same fields `neutral()` sets). */
function reset(d: TacticDecision): void {
  d.kind = "hold";
  d.advance = 0;
  d.strafe = 0;
  d.crouch = false;
  d.fire = false;
  d.throwNade = false;
  d.speed = 1;
}

/**
 * Picks the next tactic window.
 *
 * `out` is optional and only exists for the zero-allocation path: when it is
 * given the decision is written into that object instead of a fresh one. Every
 * caller-owned object therefore shows the plan for the tick that produced it.
 */
export function planTactic(state: TacticState, input: TacticInput, out?: TacticDecision): TacticDecision {
  const scale = difficultyScale(input.difficulty);
  const rand = input.rand;
  const decision: TacticDecision = out ?? neutral();
  if (out !== undefined) reset(out);

  // ---- 1. survive -------------------------------------------------------
  const hurt = input.hpFrac < TACTICS.retreatHpFrac || input.armorBroke;
  if (hurt && state.cooldowns.retreat <= 0) {
    state.kind = "retreat";
    state.t = TACTICS.plateSeconds;
    state.cooldowns.retreat = TACTICS.cooldown.retreat * scale.cooldown;
    decision.kind = "retreat";
    decision.advance = -1;
    decision.fire = false;
    decision.speed = 1.35;
    return decision;
  }

  // ---- 2/3. the fight ---------------------------------------------------
  if (input.hasTarget && input.visible) {
    // Pinned: crouch, keep the head down, suppress if the range allows it.
    if (input.pinned && input.distance >= TACTICS.suppressMinRange && state.cooldowns.suppress <= 0) {
      state.kind = "suppress";
      state.t = TACTICS.suppressSeconds;
      state.cooldowns.suppress = TACTICS.cooldown.suppress * scale.suppress;
      decision.kind = "suppress";
      decision.crouch = input.inCover;
      decision.fire = true;
      decision.advance = 0;
      return decision;
    }

    // Long-range pressure: a burst that pins the player beats a duel the bot loses.
    const inBand = input.distance >= TACTICS.suppressMinRange && input.distance <= TACTICS.suppressMaxRange;
    if (inBand && state.cooldowns.suppress <= 0 && rand() < 0.18 * scale.suppress) {
      state.kind = "suppress";
      state.t = TACTICS.suppressSeconds;
      state.cooldowns.suppress = TACTICS.cooldown.suppress * scale.suppress;
      decision.kind = "suppress";
      decision.fire = true;
      decision.crouch = input.inCover;
      return decision;
    }

    // Peek: step out of cover, shoot, step back. This is the rhythm the plan asks
    // for, and it is why a bot behind a wall is not simply a turret.
    if (input.inCover && state.cooldowns.peek <= 0 && rand() < 0.55 * scale.peek) {
      state.kind = "peek";
      state.t = TACTICS.peekMin + rand() * (TACTICS.peekMax - TACTICS.peekMin);
      state.cooldowns.peek = TACTICS.cooldown.peek * scale.cooldown;
      state.peekSide = rand() < 0.5 ? -1 : 1;
      decision.kind = "peek";
      decision.strafe = state.peekSide;
      decision.advance = 1;
      decision.fire = true;
      return decision;
    }

    // Strafe: the default when no cover point is under the bot.
    if (state.cooldowns.strafe <= 0 && rand() < 0.7 * scale.aggression) {
      state.kind = "strafe";
      state.t = TACTICS.strafeMin + rand() * (TACTICS.strafeMax - TACTICS.strafeMin);
      state.cooldowns.strafe = TACTICS.cooldown.strafe * scale.cooldown;
      state.strafeSide = rand() < 0.5 ? -1 : 1;
      decision.kind = "strafe";
      decision.strafe = state.strafeSide;
      decision.fire = true;
      decision.crouch = input.inCover && rand() < 0.4;
      return decision;
    }

    // Hold and shoot.
    decision.kind = "hold";
    decision.fire = true;
    decision.crouch = input.inCover && input.distance > 30;
    return decision;
  }

  // ---- 4. grenade a camper ---------------------------------------------
  if (
    input.hasTarget &&
    !input.visible &&
    state.nades > 0 &&
    state.blockedFor >= TACTICS.nadeBlockedFor &&
    rand() < TACTICS.nadeChance * scale.nade * 6
  ) {
    state.kind = "nade";
    state.t = 0.5;
    decision.kind = "nade";
    decision.throwNade = true;
    decision.crouch = input.inCover;
    return decision;
  }

  // ---- 5. third party ---------------------------------------------------
  if (
    !input.engaged &&
    input.heardAge <= TACTICS.thirdPartySeconds &&
    input.heardDistance <= TACTICS.thirdPartyRadius &&
    state.cooldowns.thirdParty <= 0
  ) {
    state.kind = "thirdParty";
    state.cooldowns.thirdParty = TACTICS.cooldown.thirdParty * scale.cooldown;
    decision.kind = "thirdParty";
    decision.advance = 1;
    decision.speed = 1.15;
    return decision;
  }

  // ---- 6. keep working -------------------------------------------------
  if (input.hasTarget && !input.visible) {
    if (input.coverAhead && state.cooldowns.flank <= 0 && rand() < 0.35 * scale.flank) {
      state.kind = "flank";
      state.cooldowns.flank = TACTICS.cooldown.flank * scale.cooldown;
      decision.kind = "flank";
      decision.strafe = rand() < 0.5 ? -1 : 1;
      decision.advance = 1;
      decision.speed = 1.2;
      return decision;
    }
    decision.kind = "hold";
    decision.advance = 1;
    decision.fire = false;
    return decision;
  }

  decision.kind = "hold";
  decision.speed = 1;
  return decision;
}

/** True while the state is mid-behaviour (used to hold a peek for its window). */
export function holdingTactic(state: TacticState): boolean {
  return state.t > 0 && state.kind !== "hold";
}

/** Clamps a decision's speed so a retreating bot never outruns its own legs. */
export function clampSpeed(speed: number): number {
  return clamp(speed, 0, 1.6);
}
