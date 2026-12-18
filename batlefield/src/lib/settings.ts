// ============================================================
// SETTINGS — the only place a `SettingsData` may be built from untrusted data
// ============================================================
//
// Settings arrive from three untrusted directions: `localStorage` (which any
// browser extension or a previous broken build can corrupt), `POST /api/profile`
// (a client sandbox) and the database (`jsonb`, so the column accepts anything).
//
// Two entry points, on purpose:
//   `sanitizeSettings`    lenient — used for the local cache and DB rows; it
//                         drops unknown keys and replaces bad values with the
//                         defaults so the game always boots with a usable config.
//   `parseSettingsPatch`  strict  — used by the API; a payload that carries a
//                         non-finite number or an unknown enum value is rejected
//                         with a 400 instead of being silently repaired.

import type { SettingsData } from "../game/types";
import { DEFAULT_SETTINGS } from "../game/types";
import {
  ADS_MODES,
  COLORBLIND_MODES,
  adsModeOf,
  type AdsMode,
  type ColorblindMode,
} from "./accessibility";
import { keybindsEqual, parseKeybinds, sanitizeKeybinds, type Keybinds } from "./keybinds";

export const QUALITY_OPTIONS = ["low", "medium", "high"] as const;
/**
 * Every value `settings.weather` may carry. `dynamic` is the Phase 2B setting;
 * `random` is kept so a profile saved by an older build still validates and
 * still behaves like `dynamic`.
 */
export const WEATHER_OPTIONS = ["dynamic", "random", "clear", "rain", "dusk", "fog"] as const;

/** The options the settings modal offers, in display order. */
export const WEATHER_CHOICES = ["dynamic", "clear", "rain", "dusk", "fog"] as const;

type NumericKey =
  | "sensitivity"
  | "fov"
  | "volumeMaster"
  | "volumeSfx"
  | "volumeMusic"
  | "volumeAmbience"
  | "cameraShake"
  | "reticleScale"
  | "recoilScale"
  | "exposure";

/** One table drives both the lenient and the strict validator. */
const NUMERIC_SPEC: readonly { key: NumericKey; min: number; max: number }[] = [
  { key: "sensitivity", min: 0.1, max: 3 },
  { key: "fov", min: 60, max: 110 },
  { key: "volumeMaster", min: 0, max: 1 },
  { key: "volumeSfx", min: 0, max: 1 },
  { key: "volumeMusic", min: 0, max: 1 },
  { key: "volumeAmbience", min: 0, max: 1 },
  // Phase 5A feel settings. Ranges are the documented ones, so `parseSettingsPatch`
  // rejects 2.0 with a 400 instead of silently clamping it.
  { key: "cameraShake", min: 0, max: 1.5 },
  { key: "reticleScale", min: 0.6, max: 1.4 },
  { key: "recoilScale", min: 0.5, max: 1.5 },
  // Phase 5G.0 brightness. Out-of-band values are a 400, not a silent clamp, so
  // a client cannot sneak a 3x exposure into a shared profile.
  { key: "exposure", min: 0.7, max: 1.2 },
];

const NUMERIC_KEYS = new Set<string>(NUMERIC_SPEC.map((s) => s.key));

export type SettingsPatch = Partial<SettingsData>;

export type SettingsParseResult =
  | { ok: true; value: SettingsPatch }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Rounds to two decimals so slider noise does not accumulate in the DB. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Lenient: always returns a complete, valid `SettingsData`.
 * Unknown keys are dropped; invalid values fall back to the default for that key.
 */
export function sanitizeSettings(input: unknown): SettingsData {
  const out: SettingsData = { ...DEFAULT_SETTINGS };
  if (!isRecord(input)) return out;

  for (const spec of NUMERIC_SPEC) {
    const raw = input[spec.key];
    if (typeof raw === "number" && Number.isFinite(raw)) {
      out[spec.key] = round2(clampNumber(raw, spec.min, spec.max));
    }
  }

  const quality = input.quality;
  if (typeof quality === "string" && (QUALITY_OPTIONS as readonly string[]).includes(quality)) {
    out.quality = quality as SettingsData["quality"];
  }

  const weather = input.weather;
  if (typeof weather === "string" && (WEATHER_OPTIONS as readonly string[]).includes(weather)) {
    out.weather = weather as SettingsData["weather"];
  }

  if (typeof input.invertY === "boolean") out.invertY = input.invertY;

  // ---- Phase 3 accessibility + bindings (all optional in older profiles) ----
  if (input.adsMode === "hold" || input.adsMode === "toggle") {
    out.adsMode = adsModeOf(input.adsMode);
  }
  const palette = input.colorblind;
  if (typeof palette === "string" && (COLORBLIND_MODES as readonly string[]).includes(palette)) {
    out.colorblind = palette as ColorblindMode;
  }
  if (typeof input.subtitles === "boolean") out.subtitles = input.subtitles;
  // Phase 5D: opt-in skip of the insertion cinematic. Absent in older profiles,
  // which is exactly the default (`false`).
  if (typeof input.autoSkipInsertion === "boolean") out.autoSkipInsertion = input.autoSkipInsertion;
  // Phase 5N: the auto-quality stepper. Absent means on, which is the default.
  if (typeof input.autoQuality === "boolean") out.autoQuality = input.autoQuality;
  // Always complete: a corrupt or missing map yields the shipped defaults, so
  // the player can always move.
  out.keybinds = sanitizeKeybinds(input.keybinds);

  return out;
}

/**
 * Strict: validates a settings patch sent to the API.
 *
 * - values outside their documented range are rejected (the cap is the range);
 * - `NaN`, `Infinity`, wrong types and unknown enum values are rejected;
 * - unknown keys are ignored (forward compatibility for newer clients);
 * - an empty object is valid and changes nothing.
 */
export function parseSettingsPatch(input: unknown): SettingsParseResult {
  if (!isRecord(input)) return { ok: false, error: "settings must be an object" };

  const patch: SettingsPatch = {};
  for (const [key, raw] of Object.entries(input)) {
    if (NUMERIC_KEYS.has(key)) {
      const spec = NUMERIC_SPEC.find((s) => s.key === key);
      if (!spec) continue;
      if (typeof raw !== "number" || !Number.isFinite(raw)) {
        return { ok: false, error: `settings.${key} must be a finite number` };
      }
      if (raw < spec.min || raw > spec.max) {
        return { ok: false, error: `settings.${key} must be between ${spec.min} and ${spec.max}` };
      }
      patch[spec.key] = round2(raw);
      continue;
    }

    if (key === "quality") {
      if (typeof raw !== "string" || !(QUALITY_OPTIONS as readonly string[]).includes(raw)) {
        return { ok: false, error: `settings.quality must be one of ${QUALITY_OPTIONS.join(", ")}` };
      }
      patch.quality = raw as SettingsData["quality"];
      continue;
    }

    if (key === "weather") {
      if (typeof raw !== "string" || !(WEATHER_OPTIONS as readonly string[]).includes(raw)) {
        return { ok: false, error: `settings.weather must be one of ${WEATHER_OPTIONS.join(", ")}` };
      }
      patch.weather = raw as SettingsData["weather"];
      continue;
    }

    if (key === "invertY") {
      if (typeof raw !== "boolean") return { ok: false, error: "settings.invertY must be a boolean" };
      patch.invertY = raw;
      continue;
    }

    if (key === "adsMode") {
      if (typeof raw !== "string" || !(ADS_MODES as readonly string[]).includes(raw)) {
        return { ok: false, error: `settings.adsMode must be one of ${ADS_MODES.join(", ")}` };
      }
      patch.adsMode = raw as AdsMode;
      continue;
    }

    if (key === "colorblind") {
      if (typeof raw !== "string" || !(COLORBLIND_MODES as readonly string[]).includes(raw)) {
        return { ok: false, error: `settings.colorblind must be one of ${COLORBLIND_MODES.join(", ")}` };
      }
      patch.colorblind = raw as ColorblindMode;
      continue;
    }

    if (key === "subtitles") {
      if (typeof raw !== "boolean") return { ok: false, error: "settings.subtitles must be a boolean" };
      patch.subtitles = raw;
      continue;
    }

    if (key === "autoSkipInsertion") {
      if (typeof raw !== "boolean") return { ok: false, error: "settings.autoSkipInsertion must be a boolean" };
      patch.autoSkipInsertion = raw;
      continue;
    }

    if (key === "autoQuality") {
      if (typeof raw !== "boolean") return { ok: false, error: "settings.autoQuality must be a boolean" };
      patch.autoQuality = raw;
      continue;
    }

    if (key === "keybinds") {
      const parsed = parseKeybinds(raw);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      patch.keybinds = parsed.value;
      continue;
    }
  }

  return { ok: true, value: patch };
}

/** Applies a validated patch on top of a complete settings object. */
export function applySettingsPatch(base: SettingsData, patch: SettingsPatch): SettingsData {
  return sanitizeSettings({ ...base, ...patch });
}

/** True when two settings objects carry the same values. */
export function settingsEqual(a: SettingsData, b: SettingsData): boolean {
  return (
    a.sensitivity === b.sensitivity &&
    a.fov === b.fov &&
    a.volumeMaster === b.volumeMaster &&
    a.volumeSfx === b.volumeSfx &&
    a.volumeMusic === b.volumeMusic &&
    a.volumeAmbience === b.volumeAmbience &&
    a.quality === b.quality &&
    a.invertY === b.invertY &&
    a.weather === b.weather &&
    a.adsMode === b.adsMode &&
    a.colorblind === b.colorblind &&
    a.subtitles === b.subtitles &&
    a.autoSkipInsertion === b.autoSkipInsertion &&
    a.autoQuality === b.autoQuality &&
    a.cameraShake === b.cameraShake &&
    a.reticleScale === b.reticleScale &&
    a.recoilScale === b.recoilScale &&
    a.exposure === b.exposure &&
    keybindsEqual(a.keybinds, b.keybinds)
  );
}
