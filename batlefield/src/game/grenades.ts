// ============================================================
// GRENADES — four throwables, one set of rules (Phase 5C)
// ============================================================
//
// The pre-5C grenade was a sphere with a 2.4 s timer that always exploded for
// `lerp(160, 20, d / 9)` damage. There was one type, no cooking, no arc preview,
// no smoke and no flash — so the only decision a grenade asked was "do I have
// one".
//
// Now:
//
//   • four types with real identities (`frag` kills, `smoke` hides, `flash`
//     blinds, `incendiary` denies ground);
//   • a **cook** model with an explicit in-hand detonation rule;
//   • a **throw solve** that the predicted arc and the real throw both use, so
//     the preview cannot lie;
//   • damage/blind curves that are functions, not inline lerps, so they can be
//     tuned and tested without a renderer.
//
// Pure module: no three.js, no DOM, no `Math.random()`.

export const GRENADE_KINDS = ["frag", "smoke", "flash", "incendiary"] as const;
export type GrenadeKind = (typeof GRENADE_KINDS)[number];

export interface GrenadeSpec {
  kind: GrenadeKind;
  label: string;
  /** Seconds from pin pull to detonation (the fuse). */
  fuse: number;
  /** Longest cook before it goes off in your hand. */
  cookMax: number;
  /** Effect radius, metres. */
  radius: number;
  /** Damage at the centre, and at the edge (frag only). */
  damageNear: number;
  damageFar: number;
  /** Throw impulse along the aim, m/s. */
  throwSpeed: number;
  /** Upward component added to the throw, m/s. */
  throwLift: number;
  /** Seconds the effect persists after detonation. */
  duration: number;
  /** Player-facing one-liner for the HUD. */
  blurb: string;
}

export const GRENADES: Record<GrenadeKind, GrenadeSpec> = {
  frag: {
    kind: "frag",
    label: "FRAG",
    fuse: 3.5,
    cookMax: 2.5,
    radius: 9,
    damageNear: 120,
    damageFar: 12,
    throwSpeed: 17,
    throwLift: 4.5,
    duration: 0,
    blurb: "COOK TO AIRBURST",
  },
  smoke: {
    kind: "smoke",
    label: "SMOKE",
    fuse: 1.6,
    cookMax: 1.0,
    radius: 5.2,
    damageNear: 0,
    damageFar: 0,
    throwSpeed: 16,
    throwLift: 4.0,
    duration: 18,
    blurb: "BLOCKS SIGHT, NOT BULLETS",
  },
  flash: {
    kind: "flash",
    label: "FLASH",
    fuse: 1.8,
    cookMax: 1.0,
    radius: 14,
    damageNear: 0,
    damageFar: 0,
    throwSpeed: 18,
    throwLift: 4.4,
    duration: 0,
    blurb: "LOOK AWAY",
  },
  incendiary: {
    kind: "incendiary",
    label: "MOLOTOV",
    fuse: 2.2,
    cookMax: 0,
    radius: 7.5,
    damageNear: 0,
    damageFar: 0,
    throwSpeed: 15,
    throwLift: 4.8,
    duration: 12,
    blurb: "DENIES GROUND",
  },
};

/** Frag damage falls off from `damageNear` at 1.5 m to `damageFar` at the edge. */
export const FRAG_FALLOFF = { fullRadius: 1.5, zeroAtEdge: 0.25 } as const;

/** Flash blindness, in seconds, by distance and view angle. */
export const FLASH = {
  /** Half-angle of the blinding cone, degrees. */
  coneHalfAngle: 100,
  maxBlind: 3.2,
  minBlind: 0.4,
  /** Blind fraction still applied when facing away. */
  awayMult: 0.12,
  /** Seconds of extra glare after the blind itself. */
  glare: 0.6,
} as const;

/** Incendiary field. */
export const FIRE = {
  dps: 12,
  /** Seconds between damage ticks. */
  tick: 0.5,
  /** Players inside the outer ring take nothing. */
  radius: 6.5,
  duration: 12,
  /** Damage is also applied once on touch, so running through hurts. */
  entryDamage: 8,
} as const;

export interface CookState {
  /** Seconds the pin has been out. */
  held: number;
  /** Seconds left on the fuse. */
  remaining: number;
  /** 0..1 through the cook window. */
  progress: number;
  /** True once the cook exceeded the safe window: it will go off in hand. */
  detonatesInHand: boolean;
  /**
   * True when the cook is nearly out of safe window, or the fuse itself is nearly
   * gone — the HUD pulses and the click speeds up.
   */
  urgent: boolean;
}

/** What cooking has done to the fuse. */
export function cookState(kind: GrenadeKind, held: number): CookState {
  const spec = GRENADES[kind];
  const h = Number.isFinite(held) ? Math.max(0, held) : 0;
  const safe = spec.cookMax > 0 ? Math.min(h, spec.cookMax) : 0;
  const progress = spec.cookMax > 0 ? Math.min(1, h / spec.cookMax) : 0;
  return {
    held: h,
    remaining: Math.max(0, spec.fuse - h),
    progress,
    detonatesInHand: spec.cookMax > 0 && h > spec.cookMax,
    urgent: spec.fuse - h <= 0.6 || (spec.cookMax > 0 && h >= spec.cookMax - 0.1),
  };
}

/**
 * What the HUD needs to draw the throwable selector and cook ring.
 *
 * One function so the ring, the fuse text and the over-cook warning can never
 * disagree: `cook` is zero unless the throwable is actually in hand, and
 * `remaining` is the *fuse*, not the safe window — those are different numbers
 * and confusing them is how a grenade goes off in your face on the HUD's say-so.
 */
export interface ThrowReadout {
  kind: GrenadeKind;
  label: string;
  cook: number;
  cookMax: number;
  /** Fuse left, in seconds. */
  remaining: number;
  /** 0..1 across the safe cook window. */
  progress: number;
  canCook: boolean;
  overCooked: boolean;
}

export function throwReadout(kind: GrenadeKind, cooking: boolean, held: number): ThrowReadout {
  const safe: GrenadeKind = isGrenadeKind(kind) ? kind : "frag";
  const spec = GRENADES[safe];
  const cook = cooking ? Math.max(0, Number.isFinite(held) ? held : 0) : 0;
  const state = cookState(safe, cook);
  return {
    kind: safe,
    label: spec.label,
    cook,
    cookMax: spec.cookMax,
    remaining: state.remaining,
    progress: state.progress,
    canCook: spec.cookMax > 0,
    overCooked: state.detonatesInHand,
  };
}

/** Launch velocity for a throw: aim direction, scaled, plus the lift. */
export function throwVelocity(dirX: number, dirY: number, dirZ: number, kind: GrenadeKind): { x: number; y: number; z: number } {
  const spec = GRENADES[kind];
  const len = Math.hypot(dirX, dirY, dirZ);
  const nx = len > 1e-6 ? dirX / len : 0;
  const ny = len > 1e-6 ? dirY / len : 0;
  const nz = len > 1e-6 ? dirZ / len : -1;
  return {
    x: nx * spec.throwSpeed,
    y: ny * spec.throwSpeed + spec.throwLift,
    z: nz * spec.throwSpeed,
  };
}

export interface ArcPoint {
  x: number;
  y: number;
  z: number;
  t: number;
}

export interface ThrowSolve {
  points: ArcPoint[];
  /** Where the first point that reaches `groundY` lands, if it does. */
  landing: ArcPoint | null;
  /** True when the arc never reached the ground inside `maxTime`. */
  overshoots: boolean;
}

/**
 * Integrates a ballistic arc for the preview.
 *
 * The same integrator the grenade itself uses, with a coarser step: this is why
 * the preview ring lands where the grenade lands. `steps` is fixed (no
 * allocation inside the frame), and the returned array is a fresh one only
 * because the caller rebuilds a line geometry from it.
 */
export function solveThrowArc(
  origin: { x: number; y: number; z: number },
  velocity: { x: number; y: number; z: number },
  groundY: number,
  opts: { steps?: number; dt?: number; gravity?: number; maxTime?: number } = {},
): ThrowSolve {
  const steps = Math.max(4, Math.min(160, opts.steps ?? 48));
  const dt = opts.dt ?? 0.05;
  const gravity = opts.gravity ?? 18;
  const maxTime = opts.maxTime ?? 4;
  let x = origin.x;
  let y = origin.y;
  let z = origin.z;
  let vy = velocity.y;
  const points: ArcPoint[] = [{ x, y, z, t: 0 }];
  let landing: ArcPoint | null = null;
  for (let i = 1; i <= steps; i += 1) {
    vy -= gravity * dt;
    x += velocity.x * dt;
    y += vy * dt;
    z += velocity.z * dt;
    const t = i * dt;
    points.push({ x, y, z, t });
    if (y <= groundY && landing === null) {
      landing = { x, y: groundY, z, t };
      break;
    }
    if (t >= maxTime) break;
  }
  return { points, landing, overshoots: landing === null };
}

/** Frag damage at `distance` from the blast centre, before armour. */
export function blastDamage(kind: GrenadeKind, distance: number): number {
  const spec = GRENADES[kind];
  if (spec.damageNear <= 0) return 0;
  const d = Number.isFinite(distance) ? Math.max(0, distance) : spec.radius;
  if (d >= spec.radius) return 0;
  if (d <= FRAG_FALLOFF.fullRadius) return spec.damageNear;
  const k = (d - FRAG_FALLOFF.fullRadius) / (spec.radius - FRAG_FALLOFF.fullRadius);
  // Linear from full damage to the edge value, then a small floor at the rim.
  const linear = spec.damageNear + (spec.damageFar - spec.damageNear) * k;
  return Math.max(spec.damageFar * FRAG_FALLOFF.zeroAtEdge, linear);
}

/**
 * Flash blindness in seconds.
 *
 * `angleDeg` is the angle between the victim's view and the flash (0 = staring
 * straight at it). `blocked` means a wall is between them, which is total cover.
 */
export function flashBlind(distance: number, angleDeg: number, blocked = false): number {
  const spec = GRENADES.flash;
  if (blocked) return 0;
  const d = Number.isFinite(distance) ? Math.max(0, distance) : spec.radius;
  if (d >= spec.radius) return 0;
  const a = Number.isFinite(angleDeg) ? Math.abs(angleDeg) : 180;
  if (a > FLASH.coneHalfAngle) return FLASH.maxBlind * FLASH.awayMult * (1 - d / spec.radius);
  // Full blindness inside the near field (a quarter of the radius), then a linear
  // falloff to nothing at the rim. Without the near field a flash at two metres
  // would be *less* effective than the numbers claim, which reads as a bug.
  const near = spec.radius * 0.25;
  const distK = d <= near ? 1 : Math.max(0, 1 - (d - near) / (spec.radius - near));
  const angK = 1 - a / FLASH.coneHalfAngle;
  const blind = FLASH.minBlind + (FLASH.maxBlind - FLASH.minBlind) * distK * (0.35 + 0.65 * angK);
  return Math.max(0, Math.min(FLASH.maxBlind, blind));
}

/** Incendiary damage per tick at a point, or 0 outside the fire. */
/**
 * Damage from standing in fire for `dt` seconds.
 *
 * `dps × dt`, capped at one tick's worth so a long frame (or a tab that was
 * backgrounded) cannot silently delete a player. The caller applies it once per
 * tick cadence; the cap is the guard, not the schedule.
 */
export function fireDamage(distance: number, dt: number): number {
  const d = Number.isFinite(distance) ? distance : FIRE.radius + 1;
  if (d > FIRE.radius) return 0;
  const step = Number.isFinite(dt) ? Math.min(Math.max(0, dt), FIRE.tick) : 0;
  return FIRE.dps * step;
}

/** The label the HUD shows for the selected throwable. */
export function grenadeLabel(kind: GrenadeKind): string {
  return GRENADES[kind].label;
}

/** Cycles the throwable ring. */
export function nextGrenade(kind: GrenadeKind, step = 1): GrenadeKind {
  const i = GRENADE_KINDS.indexOf(kind);
  return GRENADE_KINDS[(i + step + GRENADE_KINDS.length) % GRENADE_KINDS.length];
}

/** Narrowing guard for untrusted input (a URL param, a saved setting). */
export function isGrenadeKind(value: unknown): value is GrenadeKind {
  return typeof value === "string" && (GRENADE_KINDS as readonly string[]).includes(value);
}
