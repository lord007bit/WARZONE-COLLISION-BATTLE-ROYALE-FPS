// ============================================================
// SETTINGS API — strict patch validation, lenient reads, backward compat
// ============================================================
//
// `POST /api/profile` is a client sandbox, so a settings patch is validated
// strictly (400 on junk) while the row that comes back out of `jsonb` is read
// leniently (always complete). Both halves of that contract are pinned here,
// including a profile written by the pre-3.5 build, which has none of the new
// fields and must still load with defaults.

import assert from "node:assert/strict";
import { DEFAULT_SETTINGS } from "../../../src/game/types";
import {
  QUALITY_OPTIONS,
  WEATHER_CHOICES,
  WEATHER_OPTIONS,
  applySettingsPatch,
  parseSettingsPatch,
  sanitizeSettings,
  settingsEqual,
} from "../../../src/lib/settings";
import { DEFAULT_KEYBINDS } from "../../../src/lib/keybinds";
import { HUD_PALETTES } from "../../../src/lib/accessibility";
import { suite, section, test } from "../harness";

suite("settings-api");

section("lenient reads (localStorage / jsonb)");

test("an absent or junk blob becomes the shipped defaults", () => {
  for (const input of [null, undefined, 42, "settings", [], {}]) {
    assert.deepEqual(sanitizeSettings(input), DEFAULT_SETTINGS, `input ${JSON.stringify(input) ?? "undefined"}`);
  }
});

test("numbers are clamped, rounded and otherwise left alone", () => {
  const settings = sanitizeSettings({
    sensitivity: 99,
    fov: 10,
    volumeMaster: 0.4567,
    volumeAmbience: -3,
    volumeSfx: Number.NaN,
  });
  assert.equal(settings.sensitivity, 3, "clamped to the max");
  assert.equal(settings.fov, 60, "clamped to the min");
  assert.equal(settings.volumeMaster, 0.46, "rounded to two decimals");
  assert.equal(settings.volumeAmbience, 0, "clamped up from negative");
  assert.equal(settings.volumeSfx, DEFAULT_SETTINGS.volumeSfx, "NaN falls back to the default");
});

test("enums are validated and unknown values fall back", () => {
  const settings = sanitizeSettings({ quality: "ultra", weather: "storm", adsMode: "double", colorblind: "rainbow" });
  assert.equal(settings.quality, DEFAULT_SETTINGS.quality);
  assert.equal(settings.weather, DEFAULT_SETTINGS.weather);
  assert.equal(settings.adsMode, "hold");
  assert.equal(settings.colorblind, "default");

  const valid = sanitizeSettings({ quality: "low", weather: "rain", adsMode: "toggle", colorblind: "tritanopia" });
  assert.equal(valid.quality, "low");
  assert.equal(valid.weather, "rain");
  assert.equal(valid.adsMode, "toggle");
  assert.equal(valid.colorblind, "tritanopia");
  assert.ok(valid.subtitles === true);
});

test("the legacy `random` weather value still reads as a valid setting", () => {
  assert.equal(sanitizeSettings({ weather: "random" }).weather, "random");
  assert.ok((WEATHER_OPTIONS as readonly string[]).includes("random"));
  assert.ok(!(WEATHER_CHOICES as readonly string[]).includes("random"), "the modal only offers the new values");
});

test("keybinds are always complete, whatever the blob holds", () => {
  const junk = sanitizeSettings({ keybinds: { forward: 12, nonsense: "KeyZ" } });
  assert.deepEqual(junk.keybinds, DEFAULT_KEYBINDS);

  const custom = sanitizeSettings({ keybinds: { forward: "ArrowUp", sprint: "ControlLeft" } });
  assert.equal(custom.keybinds.forward, "ArrowUp");
  assert.equal(custom.keybinds.sprint, "ControlLeft");
  assert.equal(custom.keybinds.back, DEFAULT_KEYBINDS.back);
  assert.deepEqual(Object.keys(custom.keybinds).sort(), Object.keys(DEFAULT_KEYBINDS).sort());
});

section("strict patches (POST /api/profile)");

test("a complete, valid patch is accepted verbatim", () => {
  const patch = {
    sensitivity: 1.5,
    fov: 90,
    volumeMaster: 0.4,
    volumeSfx: 1,
    volumeMusic: 0,
    volumeAmbience: 0.65,
    quality: "medium",
    invertY: true,
    weather: "fog",
    adsMode: "toggle",
    colorblind: "protanopia",
    subtitles: false,
    keybinds: { forward: "ArrowUp", sprint: "ControlLeft" },
  };
  const result = parseSettingsPatch(patch);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.value, {
    sensitivity: 1.5,
    fov: 90,
    volumeMaster: 0.4,
    volumeSfx: 1,
    volumeMusic: 0,
    volumeAmbience: 0.65,
    quality: "medium",
    invertY: true,
    weather: "fog",
    adsMode: "toggle",
    colorblind: "protanopia",
    subtitles: false,
    keybinds: { ...DEFAULT_KEYBINDS, forward: "ArrowUp", sprint: "ControlLeft" },
  });
});

test("an empty patch and unknown keys are accepted and change nothing", () => {
  const empty = parseSettingsPatch({});
  assert.equal(empty.ok, true);
  if (empty.ok) assert.deepEqual(empty.value, {});

  const future = parseSettingsPatch({ fov: 90, someFutureSetting: "x" });
  assert.equal(future.ok, true);
  if (future.ok) assert.deepEqual(future.value, { fov: 90 }, "unknown keys are dropped, not rejected");
});

test("out-of-range, non-finite and wrong-typed values are rejected", () => {
  const cases: [string, Record<string, unknown>][] = [
    ["fov too high", { fov: 120 }],
    ["fov too low", { fov: 40 }],
    ["sensitivity zero", { sensitivity: 0 }],
    ["volume above one", { volumeMaster: 1.5 }],
    ["volumeAmbience below zero", { volumeAmbience: -0.1 }],
    ["NaN", { volumeSfx: Number.NaN }],
    ["Infinity", { volumeMaster: Number.POSITIVE_INFINITY }],
    ["string number", { fov: "90" }],
    ["null", { fov: null }],
    ["bad quality", { quality: "ultra" }],
    ["bad weather", { weather: "storm" }],
    ["bad ads mode", { adsMode: "double" }],
    ["bad palette", { colorblind: "rainbow" }],
    ["non-boolean subtitles", { subtitles: "yes" }],
    ["non-boolean invertY", { invertY: 1 }],
  ];
  for (const [label, payload] of cases) {
    const result = parseSettingsPatch(payload);
    assert.equal(result.ok, false, `${label} should be rejected`);
    if (!result.ok) assert.ok(result.error.length > 0, `${label} needs a message`);
  }
});

test("a malformed keybind map is rejected, a partial one is completed", () => {
  for (const keybinds of [null, "KeyW", ["forward"], { notAnAction: "KeyZ" }, { forward: "Escape" }]) {
    const result = parseSettingsPatch({ keybinds });
    assert.equal(result.ok, false, `keybinds ${JSON.stringify(keybinds)} should be rejected`);
    if (!result.ok) assert.match(result.error, /keybind/i);
  }
  const partial = parseSettingsPatch({ keybinds: { jump: "KeyJ" } });
  assert.equal(partial.ok, true);
  if (partial.ok) {
    assert.equal(partial.value.keybinds?.jump, "KeyJ");
    assert.equal(partial.value.keybinds?.forward, DEFAULT_KEYBINDS.forward);
  }
});

test("a non-object body is rejected", () => {
  for (const body of [null, "settings", 12, [1, 2]]) {
    const result = parseSettingsPatch(body);
    assert.equal(result.ok, false, `body ${JSON.stringify(body)}`);
    if (!result.ok) assert.match(result.error, /object/);
  }
});

section("applying a patch");

test("applySettingsPatch keeps every field the patch omits", () => {
  const base = sanitizeSettings({ fov: 95, quality: "low", colorblind: "tritanopia", subtitles: false });
  const result = parseSettingsPatch({ volumeMaster: 0.25 });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const merged = applySettingsPatch(base, result.value);
  assert.equal(merged.volumeMaster, 0.25);
  assert.equal(merged.fov, 95, "untouched fields must survive");
  assert.equal(merged.quality, "low");
  assert.equal(merged.colorblind, "tritanopia");
  assert.equal(merged.subtitles, false);
  assert.equal(merged.keybinds.forward, DEFAULT_KEYBINDS.forward);
});

test("a profile written before Phase 3 still loads with the new defaults", () => {
  // Exactly what the pre-3.5 build persisted: no adsMode / colourblind /
  // subtitles / keybinds / volumeAmbience keys at all.
  const legacy = {
    sensitivity: 1.2,
    fov: 82,
    volumeMaster: 0.6,
    volumeSfx: 0.7,
    volumeMusic: 0.3,
    quality: "medium",
    invertY: true,
    weather: "dynamic",
  };
  const read = sanitizeSettings(legacy);
  assert.equal(read.sensitivity, 1.2);
  assert.equal(read.fov, 82);
  assert.equal(read.invertY, true);
  assert.equal(read.volumeAmbience, DEFAULT_SETTINGS.volumeAmbience, "the new bus defaults in");
  assert.equal(read.adsMode, "hold");
  assert.equal(read.colorblind, "default");
  assert.equal(read.subtitles, true);
  assert.deepEqual(read.keybinds, DEFAULT_KEYBINDS);
  // Phase 5A feel settings arrived later still: a pre-5A row gets their defaults
  // rather than `undefined`, which would reach the camera as NaN.
  assert.equal(read.cameraShake, DEFAULT_SETTINGS.cameraShake);
  assert.equal(read.reticleScale, DEFAULT_SETTINGS.reticleScale);
  assert.equal(read.recoilScale, DEFAULT_SETTINGS.recoilScale);

  // And the same legacy object is still a valid *patch* from an older client.
  const patch = parseSettingsPatch(legacy);
  assert.equal(patch.ok, true);
  if (patch.ok) {
    assert.equal(patch.value.fov, 82);
    assert.equal("keybinds" in patch.value, false, "an older client does not reset the bindings");
  }
});

test("every palette the API accepts produces a real HUD palette", () => {
  for (const mode of ["default", "deuteranopia", "protanopia", "tritanopia"]) {
    const result = parseSettingsPatch({ colorblind: mode });
    assert.equal(result.ok, true, `${mode} should be accepted`);
    if (result.ok) assert.ok(HUD_PALETTES[mode as keyof typeof HUD_PALETTES].danger.length > 0);
  }
  assert.ok(QUALITY_OPTIONS.includes("high"));
});

section("Phase 5A feel settings");

test("shake, reticle and recoil are validated on both paths", () => {
  // The shipped defaults are the documented 100 %.
  assert.equal(DEFAULT_SETTINGS.cameraShake, 1);
  assert.equal(DEFAULT_SETTINGS.reticleScale, 1);
  assert.equal(DEFAULT_SETTINGS.recoilScale, 1);

  // Strict: the range is the contract, so 151 % is a 400, not a clamp.
  const good = parseSettingsPatch({ cameraShake: 1.5, reticleScale: 0.6, recoilScale: 0.5 });
  assert.equal(good.ok, true);
  if (good.ok) {
    assert.deepEqual(good.value, { cameraShake: 1.5, reticleScale: 0.6, recoilScale: 0.5 });
  }
  for (const bad of [
    { cameraShake: 1.51 },
    { cameraShake: -0.01 },
    { cameraShake: Number.NaN },
    { cameraShake: "1" },
    { reticleScale: 0.59 },
    { reticleScale: 1.41 },
    { recoilScale: 1.6 },
    { recoilScale: 0.49 },
  ]) {
    assert.equal(parseSettingsPatch(bad).ok, false, `${JSON.stringify(bad)} must be rejected`);
  }

  // Lenient: a corrupt row still boots, clamped into range instead of refused.
  const repaired = sanitizeSettings({ cameraShake: 9, reticleScale: 0.1, recoilScale: Number.NaN });
  assert.equal(repaired.cameraShake, 1.5);
  assert.equal(repaired.reticleScale, 0.6);
  assert.equal(repaired.recoilScale, 1, "a non-finite value falls back to the default");
});

section("Phase 5G.0 brightness");

test("the brightness slider is validated on both paths and defaults to 100 %", () => {
  assert.equal(DEFAULT_SETTINGS.exposure, 1);
  // Strict: the documented 0.70–1.20 range is the contract.
  const good = parseSettingsPatch({ exposure: 1.2 });
  assert.equal(good.ok, true);
  if (good.ok) assert.deepEqual(good.value, { exposure: 1.2 });
  for (const bad of [{ exposure: 1.21 }, { exposure: 0.69 }, { exposure: Number.NaN }, { exposure: "1" }]) {
    assert.equal(parseSettingsPatch(bad).ok, false, `${JSON.stringify(bad)} must be rejected`);
  }
  // Lenient: an out-of-range or corrupt row clamps/falls back instead of failing.
  assert.equal(sanitizeSettings({ exposure: 5 }).exposure, 1.2);
  assert.equal(sanitizeSettings({ exposure: 0 }).exposure, 0.7);
  assert.equal(sanitizeSettings({ exposure: Number.NaN }).exposure, 1);
});

test("a pre-5G profile hydrates to 100 % brightness", () => {
  // Literally the row a Phase 4 client wrote: no `exposure` key at all.
  const legacy = { sensitivity: 2, fov: 95, quality: "high", weather: "rain", invertY: false };
  assert.equal(sanitizeSettings(legacy).exposure, 1);
  // ... and it is still accepted as a patch without resetting the setting.
  const patch = parseSettingsPatch(legacy);
  assert.equal(patch.ok, true);
  if (patch.ok) assert.equal("exposure" in patch.value, false);
  // `settingsEqual` must notice a brightness change, or the engine never rebinds.
  assert.equal(
    settingsEqual(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, exposure: 1.05 }),
    false,
  );
});

test("the 5A keybinds survive a round trip and old maps still hydrate", () => {
  // A profile saved before 5A has no `inspect` / `holdBreath` keys at all.
  const legacyMap = { forward: "ArrowUp", sprint: "ShiftRight", inventory: "KeyI" };
  const read = sanitizeSettings({ keybinds: legacyMap }).keybinds;
  assert.equal(read.forward, "ArrowUp", "the player's own rebinds are kept");
  assert.equal(read.sprint, "ShiftRight");
  assert.equal(read.inspect, DEFAULT_KEYBINDS.inspect, "the new action defaults in");
  assert.equal(read.holdBreath, DEFAULT_KEYBINDS.holdBreath);
  assert.equal(read.inventory, "KeyI", "inventory still owns I");

  // And a full patch may move them like any other action.
  const patched = parseSettingsPatch({ keybinds: { ...DEFAULT_KEYBINDS, inspect: "KeyH", holdBreath: "ControlLeft" } });
  assert.equal(patched.ok, true);
  if (patched.ok) {
    assert.equal(patched.value.keybinds?.inspect, "KeyH");
    assert.equal(patched.value.keybinds?.holdBreath, "ControlLeft");
  }
  assert.equal(parseSettingsPatch({ keybinds: { inspect: "Escape" } }).ok, false, "reserved keys are still refused");
});
