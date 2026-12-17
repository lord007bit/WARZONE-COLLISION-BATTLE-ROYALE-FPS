// ============================================================
// SETTINGS — hydration hygiene and strict API validation (tasks 1.3, 1.10)
// ============================================================
//
// Ported from the Phase 1/2 `verify-logic.ts` monolith; only the file
// boundary changed, so every assertion below is the one that already
// guarded this module. 5 checks.

import assert from "node:assert/strict";
import { clampInt } from "../../../src/lib/progression";
import { DEFAULT_SETTINGS } from "../../../src/game/types";
import { parseSettingsPatch, sanitizeSettings } from "../../../src/lib/settings";
import { suite, section, test } from "../harness";

suite("settings");

section("settings (tasks 1.3, 1.10)");

test("sanitizeSettings clamps, drops unknown keys and repairs junk", () => {
  const cleaned = sanitizeSettings({
    sensitivity: 99,
    fov: 10,
    quality: "ultra",
    weather: "rain",
    invertY: "yes",
    hack: 1,
  });
  assert.equal(cleaned.sensitivity, 3, "sensitivity clamps to 3");
  assert.equal(cleaned.fov, 60, "fov clamps to 60");
  assert.equal(cleaned.quality, DEFAULT_SETTINGS.quality, "unknown quality falls back");
  assert.equal(cleaned.weather, "rain");
  assert.equal(cleaned.invertY, false, "non-boolean falls back");
  assert.equal("hack" in cleaned, false, "unknown keys are dropped");
  assert.deepEqual(sanitizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings("nonsense"), DEFAULT_SETTINGS);
});

test("NaN never survives sanitisation", () => {
  const cleaned = sanitizeSettings({ sensitivity: Number.NaN, volumeMaster: Number.POSITIVE_INFINITY });
  assert.equal(cleaned.sensitivity, DEFAULT_SETTINGS.sensitivity);
  assert.equal(cleaned.volumeMaster, DEFAULT_SETTINGS.volumeMaster);
});

test("the API validator rejects non-finite, out-of-range and wrong-typed values", () => {
  assert.equal(parseSettingsPatch({ sensitivity: Number.NaN }).ok, false);
  assert.equal(parseSettingsPatch({ sensitivity: 99 }).ok, false);
  assert.equal(parseSettingsPatch({ sensitivity: -1 }).ok, false);
  assert.equal(parseSettingsPatch({ quality: "ultra" }).ok, false);
  assert.equal(parseSettingsPatch({ invertY: "true" }).ok, false);
  assert.equal(parseSettingsPatch("nope").ok, false);
  assert.equal(parseSettingsPatch(null).ok, false);
});

test("the API validator accepts valid patches and ignores unknown keys", () => {
  const ok = parseSettingsPatch({ sensitivity: 1.5, weather: "fog", futureKey: 1 });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.sensitivity, 1.5);
    assert.equal(ok.value.weather, "fog");
    assert.equal("futureKey" in ok.value, false);
  }
  assert.equal(parseSettingsPatch({}).ok, true, "an empty patch is valid");
});

test("clampInt handles every non-finite input", () => {
  assert.equal(clampInt(Number.NaN, 0, 10), 0);
  assert.equal(clampInt(Number.POSITIVE_INFINITY, 0, 10), 0);
  assert.equal(clampInt(-3, 0, 10), 0);
  assert.equal(clampInt(42, 0, 10), 10);
  assert.equal(clampInt(7.9, 0, 10), 7);
});
