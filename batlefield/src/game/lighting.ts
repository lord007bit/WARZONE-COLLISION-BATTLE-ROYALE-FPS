// ============================================================
// LIGHTING — the pure, head-less calibration of every additive-looking effect
// ============================================================
//
// Phase 4B fixed the *rig* (sun + hemisphere + a deliberately dim HDRI at
// exposure 0.86). Wave II then added two big pieces of screen-space content —
// the 5D cloud deck and the 5F animated gas wall — and both were authored by
// brightness rather than by calibration. The playtest showed the washed-out
// framing the Phase 4B.0 pass had removed, so this module (task 5G.0) owns the
// numbers that make those two effects *atmospheric* instead of *lit*.
//
// Three rules, and every function here is a pure function of its arguments so
// `scripts/tests/suites/lighting.test.ts` can assert them without a GPU:
//
//  1. A cloud layer is never a white sheet. Its alpha is capped
//     ({@link CLOUD_LAYER.maxAlpha}) and it fades out while the camera is still
//     *inside* it, so the insertion camera can never be looking through 52 % of
//     a 2600 m white plane (which is what washed the island out).
//  2. The gas wall is not additive. `AdditiveBlending` in a linear HalfFloat
//     target adds its colour straight into the frame: at Phase 5 the 5F wall
//     added ≈(0.99, 0.14, 0.07) to every pixel it covered, which clips concrete
//     to white *before* ACES. It now alpha-blends a dim, desaturated gas colour
//     ({@link GAS_WALL.maxAlpha}), so it tints the view instead of lighting it.
//  3. Exposure has exactly one write path and one multiplier
//     ({@link exposureFor}), identical for `low`, `medium` and `high`, so the
//     three quality tiers cannot drift apart in brightness.

import { clamp, lerp } from "./utils";

/** Cloud deck calibration (task 5D content, re-tuned by 5G.0). */
export const CLOUD_LAYER = {
  /** Alpha of a solid overcast deck. Above ~0.25 the deck reads as paper. */
  maxAlpha: 0.22,
  /** Alpha of the thinnest clear-sky deck the layer will draw. */
  minAlpha: 0.05,
  /** Metres from the deck plane at which the layer starts to draw at all. */
  insideMeters: 34,
  /** Metres from the deck plane at which the layer reaches full strength. */
  fullMeters: 72,
  /** Below this camera altitude the deck is not drawn (combat happens here). */
  groundCutoff: 58,
  /** How much of the sky-horizon colour the cloud keeps (rest → white). */
  tintFromSky: 0.72,
} as const;

/**
 * Alpha multiplier for one deck plane.
 *
 * @param cameraY  camera altitude above the ground plane (metres)
 * @param deckY    altitude of the deck plane (metres)
 * @param cloud    0..1 cloud cover for the current weather
 */
export function cloudLayerAlpha(cameraY: number, deckY: number, cloud: number): number {
  if (!Number.isFinite(cameraY) || !Number.isFinite(deckY) || !Number.isFinite(cloud)) return 0;
  // Never draw over the play space: the deck is an insertion/freefall effect.
  if (cameraY < CLOUD_LAYER.groundCutoff) return 0;
  const cover = clamp(cloud, 0, 1);
  const distance = Math.abs(cameraY - deckY);
  if (distance < CLOUD_LAYER.insideMeters) return 0;
  const inside = clamp(
    (distance - CLOUD_LAYER.insideMeters) / (CLOUD_LAYER.fullMeters - CLOUD_LAYER.insideMeters),
    0,
    1,
  );
  // Smoothstep so passing through the deck is a fade, not a pop.
  const fade = inside * inside * (3 - 2 * inside);
  const strength = lerp(CLOUD_LAYER.minAlpha, CLOUD_LAYER.maxAlpha, cover);
  return strength * fade;
}

/**
 * Colour for the cloud layer: mostly the live sky horizon, so a storm cloud is
 * grey, a dusk cloud is amber, and only a clear midday cloud is near-white —
 * and even then it is held back by {@link CLOUD_LAYER.tintFromSky}.
 *
 * Returns a 0xRRGGBB integer (the renderer converts it to linear itself).
 */
export function cloudLayerColor(skyHorizon: number, daytime = 1): number {
  const held = tintTowardsWhite(skyHorizon, 1 - CLOUD_LAYER.tintFromSky * clamp(daytime, 0, 1));
  return held;
}

/** Blends `hex` toward white by `amount` (0 keeps the colour, 1 is white). */
export function tintTowardsWhite(hex: number, amount: number): number {
  const a = clamp(amount, 0, 1);
  const mix = (channel: number): number => Math.round(channel + (255 - channel) * a);
  const r = mix((hex >> 16) & 0xff);
  const g = mix((hex >> 8) & 0xff);
  const b = mix(hex & 0xff);
  return (r << 16) | (g << 8) | b;
}

/** Gas wall calibration (task 5F content, re-tuned by 5G.0). */
export const GAS_WALL = {
  /** Peak alpha of the wall shader at the final ring. */
  maxAlpha: 0.26,
  /** Alpha at the first ring: a haze on the horizon, not a colour wash. */
  minAlpha: 0.10,
  /** Brightest channel the wall may contribute (linear-ish, pre-ACES). */
  maxLuma: 0.42,
  /** Palette: a cold industrial cyan at ring 0 → a dull amber-red at ring 5. */
  colors: [0x2f6f86, 0x336b78, 0x3a636a, 0x4d5c58, 0x6b4e42, 0x7c4034] as const,
  /** Seconds of flow the shader wraps on, so bands travel at a readable speed. */
  driftSeconds: 9,
} as const;

/** Alpha for the wall shader at a 0-based ring index. */
export function gasWallAlpha(phaseIndex: number): number {
  const p = clamp(Number.isFinite(phaseIndex) ? phaseIndex : 0, 0, 5);
  return lerp(GAS_WALL.minAlpha, GAS_WALL.maxAlpha, p / 5);
}

/** Colour for the wall shader at a 0-based ring index. */
export function gasWallColor(phaseIndex: number): number {
  const p = clamp(Number.isFinite(phaseIndex) ? phaseIndex : 0, 0, 5);
  const index = Math.round((p / 5) * (GAS_WALL.colors.length - 1));
  return GAS_WALL.colors[clamp(index, 0, GAS_WALL.colors.length - 1)];
}

/** Luminance of a 0xRRGGBB colour in the same 0..1 space the shader works in. */
export function hexLuma(hex: number): number {
  const r = ((hex >> 16) & 0xff) / 255;
  const g = ((hex >> 8) & 0xff) / 255;
  const b = (hex & 0xff) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Weather exposure times the player's Brightness slider. One write path. */
export function exposureFor(weatherExposure: number, scale = 1): number {
  const base = Number.isFinite(weatherExposure) ? weatherExposure : 0.82;
  const s = Number.isFinite(scale) ? clamp(scale, 0.7, 1.2) : 1;
  return clamp(base * s, 0.45, 1.15);
}

/** The player's Brightness/Exposure slider (task 5G.0). */
export const EXPOSURE_SLIDER = {
  min: 0.7,
  max: 1.2,
  step: 0.01,
  default: 1,
} as const;
