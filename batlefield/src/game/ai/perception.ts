// ============================================================
// AI / PERCEPTION — what a bot can actually know (task 5I)
// ============================================================
//
// Every "the AI cheats" complaint has the same shape: the bot reacted to
// information the player could not have had. This module is the single place
// where a bot turns the world into knowledge, and it is deliberately stingy:
//
//   • **Sight is gated by the same occlusion the player obeys.** `canSee` takes
//     a world line-of-sight callback *and* the 5C `SmokeField`, and a segment
//     through opaque smoke is a hard "no" — a bot behind smoke does not shoot
//     through it, exactly like the player cannot (property-tested).
//   • **Memory decays.** Losing sight does not erase the target; it starts a
//     3.5 s clock on the last known position, then the bot goes back to
//     searching. Nothing here reads the target's live position after that.
//   • **Hearing is a radius, not a wallhack.** A gunshot is audible at 180 m
//     (60 m suppressed), and all it gives the bot is a *place to look*, which is
//     what makes a third party a threat rather than an executioner.
//   • **Suppression is a state with a cost.** Being shot at widens the spread and
//     briefly narrows the field of view, and it decays on its own so a bot that
//     breaks contact recovers.
//   • **Blindness is respected.** A flashbanged bot has no perception at all;
//     the 5C flash sets `blind`, and this module refuses to see while it is up.
//
// Pure module: no three.js, no DOM, no allocation in the per-tick path.

import { clamp } from "../utils";

/** Structural view of 5C smoke — the real `SmokeField` satisfies it. */
export interface SmokeView {
  blocks(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): boolean;
  inside(p: { x: number; y: number; z: number }): boolean;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type SightBlock = "none" | "range" | "smoke" | "wall" | "blind";

export interface Perception {
  /** True once the bot has seen anything this life (a cold bot is easier to sneak up on). */
  seenOnce: boolean;
  /** Last *known* target position — the only position the AI is allowed to use. */
  lastSeenX: number;
  lastSeenY: number;
  lastSeenZ: number;
  /** Seconds since that position was observed (Infinity when never). */
  lastSeenAge: number;
  /** Seconds the current target has been continuously visible. */
  exposure: number;
  /** 0..1 suppression; 1 means "pinned". */
  suppression: number;
  /** Seconds of suppression left at the current level (for HUD/debug). */
  suppressedFor: number;
  /** Last heard gunshot (a place to look, nothing more). */
  heardX: number;
  heardZ: number;
  heardAge: number;
  /** Gunshots heard this life — the soak counts these. */
  heardShots: number;
  /** Seconds of flash blindness still to run. */
  blind: number;
  /** Result of the last `observe` call (sticky, read by the tactics layer). */
  visible: boolean;
  blocked: SightBlock;
  distance: number;
}

export const PERCEPTION = {
  /** Seconds a last-known-position stays actionable. */
  memorySeconds: 3.5,
  /** After this, the bot stops hunting and goes back to looting (s). */
  giveUpSeconds: 6,
  /** Suppression added per inbound near-miss, and its decay per second. */
  suppressionPerHit: 0.22,
  suppressionDecay: 0.45,
  /** Suppression this high counts as "pinned" for the HUD and the tactics layer. */
  pinnedAt: 0.55,
  /** Aim error multiplier at full suppression. */
  spreadAtFull: 2.1,
  /** Gunshot audibility (m) — full and suppressed. */
  gunshotRadius: 180,
  suppressedGunshotRadius: 60,
  /** A mounted gun (5J) is louder than a rifle and carries further. */
  heavyGunshotRadius: 240,
  footstepRadius: 26,
  /** A target closer than this is heard even without line of sight. */
  closeAwareness: 12,
} as const;

export function createPerception(): Perception {
  return {
    seenOnce: false,
    lastSeenX: 0,
    lastSeenY: 0,
    lastSeenZ: 0,
    lastSeenAge: Number.POSITIVE_INFINITY,
    exposure: 0,
    suppression: 0,
    suppressedFor: 0,
    heardX: 0,
    heardZ: 0,
    heardAge: Number.POSITIVE_INFINITY,
    heardShots: 0,
    blind: 0,
    visible: false,
    blocked: "range",
    distance: Number.POSITIVE_INFINITY,
  };
}

/** Ages memory and suppression. Called once per bot tick, before sensing. */
export function stepPerception(p: Perception, dt: number): void {
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if (step === 0) return;
  if (Number.isFinite(p.lastSeenAge)) p.lastSeenAge += step;
  if (Number.isFinite(p.heardAge)) p.heardAge += step;
  if (p.suppression > 0) p.suppression = Math.max(0, p.suppression - PERCEPTION.suppressionDecay * step);
  p.suppressedFor = p.suppression > 0 ? p.suppressedFor + step : 0;
  p.blind = Math.max(0, p.blind - step);
}

/**
 * Can `eye` see `target`?
 *
 * Order matters for cost *and* for honesty:
 *
 *   1. blindness — a flashed bot sees nothing, whatever the geometry says;
 *   2. range — the bot's own spot distance (difficulty-scaled);
 *   3. smoke — evaluated before walls because a bot standing *in* smoke is
 *      blocked even when the wall test is cheap, and this is the rule the brief
 *      calls out as a property;
 *   4. walls — the caller's own line-of-sight test, so the AI and the bullets
 *      agree about what a wall is.
 */
export function canSee(
  eye: Vec3,
  target: Vec3,
  perception: Perception,
  opts: { range: number; smoke?: SmokeView | null; los?: ((a: Vec3, b: Vec3) => boolean) | null },
): { visible: boolean; blocked: SightBlock; distance: number } {
  const distance = Math.hypot(target.x - eye.x, target.y - eye.y, target.z - eye.z);
  if (perception.blind > 0) return { visible: false, blocked: "blind", distance };
  if (distance > opts.range) return { visible: false, blocked: "range", distance };
  const smoke = opts.smoke ?? null;
  if (smoke !== null && (smoke.inside(eye) || smoke.inside(target) || smoke.blocks(eye, target))) {
    return { visible: false, blocked: "smoke", distance };
  }
  if (opts.los && !opts.los(eye, target)) return { visible: false, blocked: "wall", distance };
  return { visible: true, blocked: "none", distance };
}

/**
 * Records one observation: refreshes memory, tracks exposure, and returns
 * whether the target is visible *now*.
 */
export function observe(
  p: Perception,
  eye: Vec3,
  target: Vec3,
  dt: number,
  opts: { range: number; smoke?: SmokeView | null; los?: ((a: Vec3, b: Vec3) => boolean) | null },
): boolean {
  const sight = canSee(eye, target, p, opts);
  p.visible = sight.visible;
  p.blocked = sight.blocked;
  p.distance = sight.distance;
  if (sight.visible) {
    p.seenOnce = true;
    p.lastSeenX = target.x;
    p.lastSeenY = target.y;
    p.lastSeenZ = target.z;
    p.lastSeenAge = 0;
    p.exposure += Number.isFinite(dt) && dt > 0 ? dt : 0;
    // Seeing the target at all is itself a mild un-suppression: you answered.
    p.suppression = Math.max(0, p.suppression - dt * 0.5);
  } else {
    p.exposure = 0;
  }
  return sight.visible;
}

/** True while the last-known position is still worth acting on. */
export function memoryFresh(p: Perception): boolean {
  return p.seenOnce && p.lastSeenAge <= PERCEPTION.memorySeconds;
}

/** True when the bot should give up the hunt entirely. */
export function memoryStale(p: Perception): boolean {
  return !p.seenOnce || p.lastSeenAge > PERCEPTION.giveUpSeconds;
}

/**
 * A gunshot happened at `shot`. Returns true when this bot heard it.
 *
 * Hearing only ever writes a *place*; the tactics layer decides whether that is
 * worth a third-party flank. `radius` scales the audibility (a suppressed weapon
 * is 60 m, a sniper 180 m).
 */
export function hearShot(
  p: Perception,
  self: { x: number; z: number },
  shot: { x: number; z: number },
  radius: number = PERCEPTION.gunshotRadius,
): boolean {
  const d = Math.hypot(shot.x - self.x, shot.z - self.z);
  if (!(d <= radius)) return false;
  p.heardX = shot.x;
  p.heardZ = shot.z;
  p.heardAge = 0;
  p.heardShots += 1;
  return true;
}

/** Adds suppression from a near-miss / whip-crack. Returns the new level. */
export function suppress(p: Perception, amount: number = PERCEPTION.suppressionPerHit): number {
  const add = Number.isFinite(amount) && amount > 0 ? amount : 0;
  p.suppression = clamp(p.suppression + add, 0, 1);
  return p.suppression;
}

/** True when suppression is high enough to change behaviour. */
export function pinned(p: Perception): boolean {
  return p.suppression >= PERCEPTION.pinnedAt;
}

/**
 * Aim error multiplier from suppression: 1 when calm, `spreadAtFull` when pinned.
 *
 * A pinned bot still shoots — it just does not land the shot, which is what
 * makes suppression a tool instead of a stun.
 */
export function suppressionSpread(p: Perception): number {
  const s = clamp(p.suppression, 0, 1);
  return 1 + (PERCEPTION.spreadAtFull - 1) * s;
}

/** Blinds the bot (5C flash) and clears its target knowledge. */
export function blind(p: Perception, seconds: number): void {
  const s = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  if (s <= 0) return;
  p.blind = Math.max(p.blind, s);
  p.visible = false;
  p.blocked = "blind";
  p.lastSeenAge = Number.POSITIVE_INFINITY;
  p.seenOnce = false;
  p.exposure = 0;
}
