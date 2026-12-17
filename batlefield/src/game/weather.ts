// ============================================================
// WEATHER — pure weather domain: presets, deterministic schedule, blending
// ============================================================
//
// This module owns *what* the weather is at any second of a match and *how* two
// conditions interpolate. It deliberately imports nothing but the seeded RNG, so
// the renderer (`sky.ts`), the particle system (`particles.ts`), the loop
// (`game.ts`) and the head-less verification script can all share one source of
// truth — and so the schedule maths is unit-testable without WebGL.
//
// Two modes, one code path:
//   `dynamic` / `random`  a seeded timeline that moves the match through
//                         clear → fog → rain → dusk, blending across
//                         `WEATHER_TRANSITION_SEC` at every boundary.
//   `clear|rain|dusk|fog` a single-segment timeline: the player locked a
//                         condition and must get exactly that preset, forever.
//
// `"random"` is the pre-Phase-2B setting value; it is still accepted (and shown
// as DYNAMIC) so a saved profile can never lose its setting.

import { clamp, lerp, mulberry32 } from "./utils";

export type WeatherKind = "clear" | "rain" | "dusk" | "fog";

/** The `settings.weather` union: a lockable preset, or the dynamic scheduler. */
export type WeatherSetting = "dynamic" | "random" | WeatherKind;

export interface WeatherPreset {
  kind: WeatherKind;
  name: string;
  sunElev: number;      // degrees
  sunAzim: number;      // degrees
  sunColor: number;
  sunIntensity: number;
  skyTop: number;
  skyHorizon: number;
  fogColor: number;
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  rain: boolean;
  cloud: number;        // 0..1
  /**
   * Post-exposure applied to the whole frame (`renderer.toneMappingExposure`).
   *
   * Phase 4B calibrated this band against the tonemapped output: below ~0.7 the
   * scene turns muddy, above ~0.95 sunlit concrete and sand clip to white.
   *
   * 5G.0 pulled the whole band down a further ~0.04 (clear 0.86 → 0.82) after
   * the Wave II playtest reported the washed-out framing had returned. The cause
   * was content (a 52 %-white cloud deck and an additive gas wall), not this
   * number, but the lowered band buys back the *contrast* the brief asks for:
   * richer shadows on concrete, sand and road, with no clipping on any of the
   * three quality tiers (exposure is tier-blind — see `pipeline.applyExposure`).
   * Every preset lives in 0.78–0.86 and the calibration suite enforces the
   * 0.72–0.92 window.
   */
  exposure: number;
  /** `scene.environmentIntensity`: how much HDRI bounce light reaches surfaces. */
  envIntensity: number;
  /** `scene.backgroundIntensity`: the sky itself, kept dimmer than the bounce. */
  bgIntensity: number;
}

export const WEATHERS: Record<WeatherKind, WeatherPreset> = {
  // Calibration (Phase 4B.0): a single key light plus a *small* HDRI bounce and a
  // dim ambient. Before this pass the rig summed three full-strength sources
  // (sun 2.6 + hemi 0.85 + a full-intensity HDRI) under exposure 1.0, which is
  // what pushed sunlit concrete, sand and the sky into clipped white.
  clear: {
    kind: "clear", name: "CLEAR SKIES",
    sunElev: 52, sunAzim: 35, sunColor: 0xfff4e2, sunIntensity: 1.95,
    skyTop: 0x2a63a8, skyHorizon: 0xa8c4d6, fogColor: 0xaec4d2, fogDensity: 0.00105,
    hemiSky: 0x8fb2d8, hemiGround: 0x424c3a, hemiIntensity: 0.28,
    rain: false, cloud: 0.25, exposure: 0.82, envIntensity: 0.34, bgIntensity: 0.46,
  },
  rain: {
    kind: "rain", name: "STORM FRONT",
    sunElev: 38, sunAzim: 60, sunColor: 0xc3ccd2, sunIntensity: 0.58,
    skyTop: 0x323c46, skyHorizon: 0x67717a, fogColor: 0x5e6a73, fogDensity: 0.0024,
    hemiSky: 0x6b7681, hemiGround: 0x2f362d, hemiIntensity: 0.28,
    rain: true, cloud: 1.0, exposure: 0.78, envIntensity: 0.26, bgIntensity: 0.40,
  },
  dusk: {
    kind: "dusk", name: "GOLDEN HOUR",
    sunElev: 9, sunAzim: 268, sunColor: 0xff8f45, sunIntensity: 1.3,
    skyTop: 0x1f2b55, skyHorizon: 0xe07a45, fogColor: 0xa9714f, fogDensity: 0.0014,
    hemiSky: 0x4d4576, hemiGround: 0x3a2f26, hemiIntensity: 0.22,
    rain: false, cloud: 0.35, exposure: 0.86, envIntensity: 0.26, bgIntensity: 0.44,
  },
  fog: {
    kind: "fog", name: "DENSE FOG",
    sunElev: 30, sunAzim: 120, sunColor: 0xc9cfca, sunIntensity: 0.62,
    skyTop: 0x7c848a, skyHorizon: 0xa2a8a7, fogColor: 0x9aa2a0, fogDensity: 0.0056,
    hemiSky: 0x939b9d, hemiGround: 0x444a40, hemiIntensity: 0.36,
    rain: false, cloud: 0.9, exposure: 0.82, envIntensity: 0.30, bgIntensity: 0.46,
  },
};

/** The order the dynamic scheduler walks through. */
export const WEATHER_SEQUENCE: readonly WeatherKind[] = ["clear", "fog", "rain", "dusk"];

/** Seconds a condition holds before it starts blending into the next one. */
export const WEATHER_SEGMENT_SEC = 150;

/** Seconds a blend lasts. Long enough to be a transition, not a switch. */
export const WEATHER_TRANSITION_SEC = 20;

export const FIXED_WEATHER: readonly WeatherKind[] = ["clear", "rain", "dusk", "fog"];

/** All values a `settings.weather` field may legitimately carry. */
export const WEATHER_SETTINGS: readonly WeatherSetting[] = [
  "dynamic", "random", "clear", "rain", "dusk", "fog",
];

export function isWeatherKind(value: unknown): value is WeatherKind {
  return typeof value === "string" && (FIXED_WEATHER as readonly string[]).includes(value);
}

/** True when the scheduler drives the match instead of a locked preset. */
export function isDynamicWeather(setting: unknown): boolean {
  return setting === "dynamic" || setting === "random";
}

/**
 * Coerces anything (a saved profile, an old cache, an API payload) to a valid
 * setting. Unknown values become DYNAMIC — the same thing the old `"random"`
 * default did, so no player loses behaviour on upgrade.
 */
export function normalizeWeatherSetting(value: unknown): WeatherSetting {
  if (typeof value !== "string") return "dynamic";
  if (value === "dynamic" || value === "random") return value;
  return isWeatherKind(value) ? value : "dynamic";
}

/** Human label for a setting, used by the settings modal and the HUD. */
export function weatherSettingLabel(setting: WeatherSetting): string {
  if (isDynamicWeather(setting)) return "DYNAMIC";
  return setting.toUpperCase();
}

/* ------------------------------ timeline ------------------------------- */

export interface WeatherSegment {
  kind: WeatherKind;
  /** Seconds from match start at which the segment takes over. */
  start: number;
  /** Seconds at which it has fully handed over to the next segment. */
  end: number;
}

export interface WeatherTimeline {
  /** `false` for a locked preset: one segment, no blending. */
  dynamic: boolean;
  segments: WeatherSegment[];
  transitionSec: number;
  /** Total cycle length in seconds (a single segment's length when fixed). */
  cycleSec: number;
  /** Seed the timeline was built from (echoed for debugging / HUD). */
  seed: number;
}

/**
 * Builds the match's weather timeline.
 *
 * Deterministic: the same `(setting, seed)` always produces the same sequence,
 * which is what lets two clients in the same online room agree on the weather
 * without sending a single byte about it. `seed` is irrelevant for a locked
 * preset — a locked condition must never drift.
 */
export function buildWeatherTimeline(setting: WeatherSetting, seed = 1): WeatherTimeline {
  const clean = normalizeWeatherSetting(setting);
  const seedInt = Number.isFinite(seed) ? Math.trunc(seed) : 0;

  if (!isDynamicWeather(clean)) {
    const kind = clean as WeatherKind;
    return {
      dynamic: false,
      segments: [{ kind, start: 0, end: Number.POSITIVE_INFINITY }],
      transitionSec: 0,
      cycleSec: 0,
      seed: seedInt,
    };
  }

  const rng = mulberry32(seedInt ^ 0x5eed1a3);
  // Seeded rotation + jitter: matches differ, but the sequence order is fixed
  // (clear → fog → rain → dusk), so conditions always read as plausible.
  const offset = Math.floor(rng() * WEATHER_SEQUENCE.length) % WEATHER_SEQUENCE.length;
  const segments: WeatherSegment[] = [];
  let cursor = 0;
  for (let i = 0; i < WEATHER_SEQUENCE.length; i++) {
    const kind = WEATHER_SEQUENCE[(i + offset) % WEATHER_SEQUENCE.length];
    // ±25 s of jitter keeps the schedule from feeling metronomic.
    const length = Math.max(
      WEATHER_TRANSITION_SEC * 3,
      WEATHER_SEGMENT_SEC + Math.round((rng() - 0.5) * 50),
    );
    segments.push({ kind, start: cursor, end: cursor + length });
    cursor += length;
  }

  return {
    dynamic: true,
    segments,
    transitionSec: WEATHER_TRANSITION_SEC,
    cycleSec: cursor,
    seed: seedInt,
  };
}

export interface WeatherSample {
  /** Condition being left. */
  from: WeatherKind;
  /** Condition being moved into (equal to `from` outside a transition). */
  to: WeatherKind;
  /** 0..1 blend factor, always finite and clamped. */
  mix: number;
  /** The dominant condition, used for labels, lightning and particles. */
  kind: WeatherKind;
  /** Which cycle the match is in (0-based); always 0 for a locked preset. */
  cycle: number;
  /** True while a transition is in progress. */
  transitioning: boolean;
}

/**
 * Weather at `elapsedSec` of match time.
 *
 * The blend always happens in the *last* `transitionSec` seconds of a segment,
 * so the start of a match is a settled condition instead of a half-blended sky.
 * Time wraps around the cycle, so a 20-minute match cycles without a jump.
 */
export function weatherAt(timeline: WeatherTimeline, elapsedSec: number): WeatherSample {
  const segs = timeline.segments;
  if (segs.length === 0) {
    return { from: "clear", to: "clear", mix: 0, kind: "clear", cycle: 0, transitioning: false };
  }
  if (!timeline.dynamic || segs.length === 1) {
    const only = segs[0];
    return { from: only.kind, to: only.kind, mix: 0, kind: only.kind, cycle: 0, transitioning: false };
  }

  const cycleSec = timeline.cycleSec > 0 ? timeline.cycleSec : segs[segs.length - 1].end;
  const t = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;
  const cycle = cycleSec > 0 ? Math.floor(t / cycleSec) : 0;
  const local = cycleSec > 0 ? t % cycleSec : 0;

  let index = 0;
  for (let i = 0; i < segs.length; i++) {
    if (local >= segs[i].start && local < segs[i].end) {
      index = i;
      break;
    }
  }
  const seg = segs[index];
  const next = segs[(index + 1) % segs.length];
  const transition = Math.max(0, timeline.transitionSec);
  const rawMix = transition > 0 ? (local - (seg.end - transition)) / transition : 0;
  const mix = clamp(Number.isFinite(rawMix) ? rawMix : 0, 0, 1);
  const kind = mix >= 0.5 ? next.kind : seg.kind;

  return {
    from: seg.kind,
    to: next.kind,
    mix,
    kind,
    cycle,
    transitioning: mix > 0 && mix < 1,
  };
}

/* ------------------------------- blending ------------------------------ */

/**
 * Everything the renderer needs for one frame of weather, already flattened:
 * no `kind`/`name`, no booleans — only numbers that can be interpolated. The
 * derived `rainLevel` / `windowGlow` / `lampGlow` fields exist so that rain
 * particles, building windows and street lamps fade *with* the sky instead of
 * snapping at a condition boundary.
 */
export interface WeatherParams {
  sunElev: number;
  sunAzim: number;
  sunColor: number;
  sunIntensity: number;
  skyTop: number;
  skyHorizon: number;
  fogColor: number;
  fogDensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  cloud: number;
  exposure: number;
  /** HDRI bounce strength for this condition (see `WeatherPreset`). */
  envIntensity: number;
  /** Sky-background strength for this condition. */
  bgIntensity: number;
  /** 0..1 rain particle + audio intensity. */
  rainLevel: number;
  /** Emissive intensity for building windows. */
  windowGlow: number;
  /** Emissive intensity for street lamps. */
  lampGlow: number;
}

/** Flattens a preset (plus its derived emissive/rain values) into `WeatherParams`. */
export function weatherParams(kind: WeatherKind): WeatherParams {
  const p = WEATHERS[kind] ?? WEATHERS.clear;
  return {
    sunElev: p.sunElev,
    sunAzim: p.sunAzim,
    sunColor: p.sunColor,
    sunIntensity: p.sunIntensity,
    skyTop: p.skyTop,
    skyHorizon: p.skyHorizon,
    fogColor: p.fogColor,
    fogDensity: p.fogDensity,
    hemiSky: p.hemiSky,
    hemiGround: p.hemiGround,
    hemiIntensity: p.hemiIntensity,
    cloud: p.cloud,
    exposure: p.exposure,
    envIntensity: p.envIntensity,
    bgIntensity: p.bgIntensity,
    rainLevel: p.rain ? 1 : 0,
    windowGlow: kind === "dusk" ? 1.4 : kind === "rain" || kind === "fog" ? 0.5 : 0.05,
    lampGlow: kind === "dusk" ? 2.2 : 0.15,
  };
}

/** Linear blend of two colours packed as 0xRRGGBB. Always returns a valid int. */
export function mixHex(a: number, b: number, t: number): number {
  const k = clamp(Number.isFinite(t) ? t : 0, 0, 1);
  const ch = (shift: number): number => {
    const ca = (a >> shift) & 0xff;
    const cb = (b >> shift) & 0xff;
    return Math.round(clamp(lerp(ca, cb, k), 0, 255)) & 0xff;
  };
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

function mixNum(a: number, b: number, t: number): number {
  const k = clamp(Number.isFinite(t) ? t : 0, 0, 1);
  // Exact endpoints on purpose: `lerp(a, b, 1)` can land a float epsilon away
  // from `b`, which would make a settled transition differ from its preset.
  if (k <= 0) return a;
  if (k >= 1) return b;
  const value = lerp(a, b, k);
  return Number.isFinite(value) ? value : a;
}

/**
 * Interpolates two conditions. `t` is clamped to 0..1 and every output is
 * finite, so a bad frame time can never poison a Three.js uniform with NaN.
 */
export function blendWeather(a: WeatherParams, b: WeatherParams, t: number): WeatherParams {
  const k = clamp(Number.isFinite(t) ? t : 0, 0, 1);
  return {
    sunElev: mixNum(a.sunElev, b.sunElev, k),
    sunAzim: mixNum(a.sunAzim, b.sunAzim, k),
    sunColor: mixHex(a.sunColor, b.sunColor, k),
    sunIntensity: mixNum(a.sunIntensity, b.sunIntensity, k),
    skyTop: mixHex(a.skyTop, b.skyTop, k),
    skyHorizon: mixHex(a.skyHorizon, b.skyHorizon, k),
    fogColor: mixHex(a.fogColor, b.fogColor, k),
    fogDensity: Math.max(0, mixNum(a.fogDensity, b.fogDensity, k)),
    hemiSky: mixHex(a.hemiSky, b.hemiSky, k),
    hemiGround: mixHex(a.hemiGround, b.hemiGround, k),
    hemiIntensity: Math.max(0, mixNum(a.hemiIntensity, b.hemiIntensity, k)),
    cloud: clamp(mixNum(a.cloud, b.cloud, k), 0, 1),
    exposure: Math.max(0.1, mixNum(a.exposure, b.exposure, k)),
    envIntensity: Math.max(0, mixNum(a.envIntensity, b.envIntensity, k)),
    bgIntensity: Math.max(0, mixNum(a.bgIntensity, b.bgIntensity, k)),
    rainLevel: clamp(mixNum(a.rainLevel, b.rainLevel, k), 0, 1),
    windowGlow: Math.max(0, mixNum(a.windowGlow, b.windowGlow, k)),
    lampGlow: Math.max(0, mixNum(a.lampGlow, b.lampGlow, k)),
  };
}

/** Sample → concrete params, the single call the renderer makes each frame. */
export function weatherParamsAt(timeline: WeatherTimeline, elapsedSec: number): {
  params: WeatherParams;
  sample: WeatherSample;
} {
  const sample = weatherAt(timeline, elapsedSec);
  const params = sample.mix <= 0
    ? weatherParams(sample.from)
    : sample.mix >= 1
      ? weatherParams(sample.to)
      : blendWeather(weatherParams(sample.from), weatherParams(sample.to), sample.mix);
  return { params, sample };
}

/** Short HUD/pause-menu description of the current condition. */
export function weatherLabel(kind: WeatherKind): string {
  return WEATHERS[kind]?.name ?? "CLEAR SKIES";
}
