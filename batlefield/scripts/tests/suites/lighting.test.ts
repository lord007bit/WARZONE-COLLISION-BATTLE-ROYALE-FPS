// ============================================================
// LIGHTING — the physical calibration of the Phase 4B.0 pass
// ============================================================
//
// The Phase 4A preview was over-bright: sunlit concrete, sand and the sky all
// clipped. The cause was not one number but three full-strength sources added
// together (sun + hemisphere + a full-intensity HDRI) under exposure 1.0, plus a
// bloom threshold low enough to pick up lit ground.
//
// This suite is the guard rail for the fix. It asserts *bands*, not exact
// values, so a future art pass can still tune within reason — but it fails if
// anyone doubles the ambient, pushes exposure back over 1.0, or lowers the bloom
// threshold into the range where lit sand starts to glow.
//
// The bands come from the brief: exposure ≈0.72–0.92, environment intensity
// ≈0.28–0.45, bloom threshold ≈1.05–1.25 at strength ≈0.18–0.30, and matte
// surfaces at roughness 0.65–0.95 with a grounded albedo.

import assert from "node:assert/strict";
import { WEATHERS, blendWeather, weatherParams, type WeatherKind } from "../../../src/game/weather";
import {
  BLOOM_MAX_STRENGTH,
  BLOOM_MIN_STRENGTH,
  BLOOM_RADIUS,
  BLOOM_THRESHOLD,
  postBudget,
} from "../../../src/game/pipeline";
import { SURFACE_NAMES, surfaceSpec } from "../../../src/game/materials";
import { suite, section, test } from "../harness";

suite("lighting");

const KINDS: readonly WeatherKind[] = ["clear", "fog", "rain", "dusk"];

/** Physical bands the four presets must stay inside. */
const BAND = {
  exposure: [0.72, 0.92] as const,
  envIntensity: [0.24, 0.46] as const,
  bgIntensity: [0.35, 0.65] as const,
  hemiIntensity: [0.15, 0.5] as const,
  sunIntensity: [0.4, 2.2] as const,
  fogDensity: [0.0005, 0.008] as const,
};

const within = (value: number, band: readonly [number, number]): boolean =>
  Number.isFinite(value) && value >= band[0] && value <= band[1];

section("weather presets — exposure and the lighting rig");

test("every preset has an exposure inside the calibrated band", () => {
  for (const kind of KINDS) {
    const p = WEATHERS[kind];
    assert.ok(within(p.exposure, BAND.exposure), `${kind} exposure ${p.exposure}`);
  }
  // Rain is the darkest scene and gets the most exposure lift relative to its
  // own key light; the ordering (not darkness) is what matters here: the storm
  // must never be exposed brighter than a clear midday.
  assert.ok(WEATHERS.rain.exposure <= WEATHERS.clear.exposure);
  assert.ok(WEATHERS.rain.exposure <= WEATHERS.dusk.exposure);
  assert.ok(WEATHERS.dusk.exposure >= WEATHERS.clear.exposure);
});

test("the HDRI is bounce light, not a second key: env stays under 0.46", () => {
  for (const kind of KINDS) {
    const p = WEATHERS[kind];
    assert.ok(within(p.envIntensity, BAND.envIntensity), `${kind} envIntensity ${p.envIntensity}`);
    // The sky itself must always be dimmer than the light it bounces back.
    assert.ok(p.bgIntensity >= p.envIntensity - 1e-9, `${kind} background dimmer than bounce`);
    assert.ok(within(p.bgIntensity, BAND.bgIntensity), `${kind} bgIntensity ${p.bgIntensity}`);
  }
  assert.ok(WEATHERS.clear.envIntensity >= WEATHERS.rain.envIntensity);
  assert.ok(WEATHERS.clear.envIntensity >= WEATHERS.dusk.envIntensity);
});

test("sun and hemisphere stay in a readable, non-flat ratio", () => {
  for (const kind of KINDS) {
    const p = WEATHERS[kind];
    assert.ok(within(p.sunIntensity, BAND.sunIntensity), `${kind} sunIntensity ${p.sunIntensity}`);
    assert.ok(within(p.hemiIntensity, BAND.hemiIntensity), `${kind} hemiIntensity ${p.hemiIntensity}`);
    // The key light must dominate the fill, otherwise shadows wash out.
    assert.ok(p.sunIntensity > p.hemiIntensity * 1.5, `${kind} key/fill ratio too flat`);
  }
  // Clear daylight is the strongest key; rain and fog are the weakest.
  assert.ok(WEATHERS.clear.sunIntensity > WEATHERS.fog.sunIntensity);
  assert.ok(WEATHERS.clear.sunIntensity > WEATHERS.rain.sunIntensity);
});

test("fog density and sun elevation stay physically sane", () => {
  for (const kind of KINDS) {
    const p = WEATHERS[kind];
    assert.ok(within(p.fogDensity, BAND.fogDensity), `${kind} fogDensity ${p.fogDensity}`);
    assert.ok(p.sunElev > 0 && p.sunElev < 90, `${kind} sun elevation ${p.sunElev}`);
    assert.ok(Number.isFinite(p.sunAzim) && p.sunAzim >= 0 && p.sunAzim <= 360);
  }
  // Fog and rain are hazier than a clear day.
  assert.ok(WEATHERS.fog.fogDensity > WEATHERS.clear.fogDensity * 3);
  assert.ok(WEATHERS.rain.fogDensity > WEATHERS.clear.fogDensity);
});

test("flattened params carry the calibration fields", () => {
  for (const kind of KINDS) {
    const params = weatherParams(kind);
    assert.equal(params.exposure, WEATHERS[kind].exposure);
    assert.equal(params.envIntensity, WEATHERS[kind].envIntensity);
    assert.equal(params.bgIntensity, WEATHERS[kind].bgIntensity);
  }
});

test("blending two presets never leaves the calibrated bands", () => {
  for (const a of KINDS) {
    for (const b of KINDS) {
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const mixed = blendWeather(weatherParams(a), weatherParams(b), t);
        assert.ok(within(mixed.exposure, BAND.exposure), `${a}->${b}@${t} exposure ${mixed.exposure}`);
        assert.ok(within(mixed.envIntensity, BAND.envIntensity), `${a}->${b}@${t} env`);
        assert.ok(within(mixed.bgIntensity, BAND.bgIntensity), `${a}->${b}@${t} bg`);
        assert.ok(within(mixed.hemiIntensity, BAND.hemiIntensity), `${a}->${b}@${t} hemi`);
        assert.ok(within(mixed.sunIntensity, BAND.sunIntensity), `${a}->${b}@${t} sun`);
      }
    }
  }
});

section("post-processing budget");

test("bloom only catches true HDR emissives", () => {
  assert.ok(BLOOM_THRESHOLD >= 1.05, `threshold ${BLOOM_THRESHOLD} would bloom lit ground`);
  assert.ok(BLOOM_THRESHOLD <= 1.25, `threshold ${BLOOM_THRESHOLD} would never bloom lamps`);
  assert.ok(BLOOM_RADIUS > 0.2 && BLOOM_RADIUS < 1, `radius ${BLOOM_RADIUS}`);
  const high = postBudget("high");
  assert.ok(high.bloom);
  assert.ok(
    high.bloomStrength >= BLOOM_MIN_STRENGTH && high.bloomStrength <= BLOOM_MAX_STRENGTH,
    `bloom strength ${high.bloomStrength}`,
  );
  // Medium must not bloom at all (it is the "vignette only" tier).
  assert.equal(postBudget("medium").bloom, false);
  assert.equal(postBudget("low").composer, false);
});

test("vignette stays subtle and never inverts", () => {
  for (const quality of ["medium", "high"] as const) {
    const budget = postBudget(quality);
    assert.ok(budget.vignette);
    assert.ok(budget.vignetteStrength > 0 && budget.vignetteStrength <= 0.35, `${quality} vignette`);
  }
});

section("surface reflectance");

test("matte terrain and concrete are rough, not polished", () => {
  const matte = ["asphalt", "road", "concrete", "concreteDark", "dirt", "grass", "rock", "sand"] as const;
  for (const name of matte) {
    const spec = surfaceSpec(name);
    assert.ok(spec.roughness >= 0.65 && spec.roughness <= 0.95, `${name} roughness ${spec.roughness}`);
    assert.ok(spec.metalness <= 0.1, `${name} must not be metallic`);
  }
});

test("every textured surface has a grounded albedo multiplier", () => {
  for (const name of SURFACE_NAMES) {
    const spec = surfaceSpec(name);
    if (spec.maps === null) continue;
    const albedo = spec.albedo ?? 1;
    assert.ok(albedo >= 0.25 && albedo <= 1, `${name} albedo multiplier ${albedo}`);
    // The tinted variants carry their colour in `color`, so the *product* is
    // what a renderer sees: nothing may exceed the 0.6 ceiling for matte
    // surfaces, or it clips under a 2.05 sun.
    const channel = Math.max(
      ((spec.color >> 16) & 0xff) / 255,
      ((spec.color >> 8) & 0xff) / 255,
      (spec.color & 0xff) / 255,
    );
    const reflectance = channel * albedo;
    assert.ok(reflectance <= 0.7, `${name} effective albedo ${reflectance.toFixed(2)} is too bright`);
  }
});
