// ============================================================
// WETNESS — rain making the world darker, not shinier (task 5H)
// ============================================================
//
// Rain in this build changed the sky, the fog and the particles; the *ground*
// stayed bone dry. Wet surfaces are one of the strongest readability cues a
// shooter has: asphalt goes dark and slightly reflective, concrete keeps a
// dull sheen, sand barely changes, and puddles collect where the terrain is
// flat. The trap is doing it with roughness alone — a wet road at roughness
// 0.05 next to a 1.95-intensity sun is a mirror, and the frame blows out in
// exactly the way 5G.0 just fixed.
//
// So the model is deliberately conservative:
//
//   * roughness moves from a per-surface dry value to a per-surface *wet*
//     value, and the wet value is floor-limited (`WETNESS.minRoughness`);
//   * albedo darkens (water absorbs, it does not emit) — the 0.72 factor is a
//     *multiplier*, so nothing becomes brighter than it was dry;
//   * the wetness value itself is damped with a ~3.5 s time constant, so a
//     weather transition is a soak, not a switch;
//   * puddles are a slope mask (flat ground holds water, a bank does not) and
//     they only *deepen* the contrast of the surface they sit on.

import { clamp, lerp } from "./utils";
import type { SurfaceName } from "./materials";

export const WETNESS = {
  /** Seconds to go from bone dry to soaked (and back). */
  tau: 3.5,
  /** Roughness floor: even a soaked road is not a mirror. */
  minRoughness: 0.22,
  /** Albedo multiplier at full wetness (1 = unchanged). */
  albedo: 0.72,
  /** Rain level at which the world is considered fully wet. */
  fullAt: 0.65,
  /** Terrain slope (rise/run) below which water pools. */
  puddleSlope: 0.14,
  /** Ripple cadence (Hz) and the maximum ripple alpha. */
  rippleHz: 2.4,
  rippleAlpha: 0.34,
  /** Surfaces that barely hold water, whatever the rain does. */
  repels: ["sand", "grass", "dirt", "camo", "sandbag"] as readonly SurfaceName[],
} as const;

export interface WetnessState {
  /** 0 = dry, 1 = soaked. */
  level: number;
  /** Seconds of rain still being absorbed (drives the shader's ripple clock). */
  clock: number;
}

export function createWetness(level = 0): WetnessState {
  return { level: clamp(Number.isFinite(level) ? level : 0, 0, 1), clock: 0 };
}

/** Target wetness for a rain level (0..1). */
export function wetnessTarget(rainLevel: number): number {
  const rain = clamp(Number.isFinite(rainLevel) ? rainLevel : 0, 0, 1);
  return clamp(rain / WETNESS.fullAt, 0, 1);
}

/** Exponential approach, frame-rate independent (`1 - e^(-dt/tau)`). */
export function stepWetness(state: WetnessState, dt: number, rainLevel: number): WetnessState {
  const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
  const target = wetnessTarget(rainLevel);
  const k = 1 - Math.exp(-step / WETNESS.tau);
  const level = clamp(lerp(state.level, target, k), 0, 1);
  return { level, clock: state.clock + step * (level > 0.02 ? 1 : 0) };
}

/** Surfaces that shed water keep their dry roughness longer. */
export function surfaceRepelsWetness(name: SurfaceName): boolean {
  return WETNESS.repels.includes(name);
}

export interface WetSurface {
  roughness: number;
  /** Multiplier on the surface's albedo (≤ 1: wet surfaces never brighten). */
  albedo: number;
}

/**
 * The wet version of a surface's dry spec.
 *
 * Matte, porous surfaces (concrete, sandbags) lose roughness slowly and keep
 * their dull look; sealed surfaces (asphalt, metal, glass) drop much faster,
 * which is what makes a wet road read as wet rather than as a wet wall.
 */
export function wetSurface(name: SurfaceName, dryRoughness: number, wetness: number): WetSurface {
  const w = clamp(Number.isFinite(wetness) ? wetness : 0, 0, 1);
  const affinity = surfaceRepelsWetness(name) ? 0.35 : 1;
  const k = w * affinity;
  // A dry surface keeps exactly the values it shipped with: the wetness pass
  // must never roughen or brighten anything on its own account.
  if (k <= 0) return { roughness: dryRoughness, albedo: 1 };
  const target = Math.max(WETNESS.minRoughness, dryRoughness * 0.45);
  // Water polishes: the wet roughness is the dry value pulled toward the wet
  // target, but never *above* the dry value (that would roughen a smooth pane)
  // and never below the mirror floor.
  const polished = lerp(dryRoughness, target, k);
  const roughness = Math.min(dryRoughness, Math.max(WETNESS.minRoughness, polished));
  const albedo = lerp(1, WETNESS.albedo, w * affinity);
  return { roughness, albedo };
}

/** Puddle coverage at a terrain slope: flat ground pools, slopes shed. */
export function puddleMask(slope: number, wetness: number): number {
  const s = Number.isFinite(slope) && slope >= 0 ? slope : 0;
  const w = clamp(Number.isFinite(wetness) ? wetness : 0, 0, 1);
  if (w <= 0.05) return 0;
  if (s >= WETNESS.puddleSlope) return 0;
  const flat = 1 - s / WETNESS.puddleSlope;
  return clamp(w * flat * flat, 0, 1);
}

/** Ripple alpha for a puddle: a 0..1 sine, capped so it never blows out. */
export function rippleAlpha(mask: number, seconds: number, offset = 0): number {
  const m = clamp(Number.isFinite(mask) ? mask : 0, 0, 1);
  if (m <= 0) return 0;
  const t = Number.isFinite(seconds) ? seconds : 0;
  const phase = Math.sin(t * WETNESS.rippleHz * Math.PI * 2 + offset * 2.4);
  return clamp(WETNESS.rippleAlpha * m * (0.5 + 0.5 * phase), 0, WETNESS.rippleAlpha);
}
