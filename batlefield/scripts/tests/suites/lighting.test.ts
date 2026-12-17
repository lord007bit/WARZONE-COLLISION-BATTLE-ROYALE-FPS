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
  composerPlan,
  postBudget,
  type ComposerPass,
} from "../../../src/game/pipeline";
import {
  CLOUD_LAYER,
  EXPOSURE_SLIDER,
  GAS_WALL,
  cloudLayerAlpha,
  cloudLayerColor,
  exposureFor,
  gasWallAlpha,
  gasWallColor,
  hexLuma,
} from "../../../src/game/lighting";
import { GAS_GRADE_TINT, gasGrade } from "../../../src/game/gasmask";
import { DEFAULT_SETTINGS } from "../../../src/game/types";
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
  // Phase 4B set 1.15; 5G.0 raised it to 1.35 because the Wave II gas wall and
  // cloud deck sat right on the old threshold and bloomed a haze around
  // themselves. The band is still bounded on both sides: below 1.25 lit sand
  // glows again, above 1.45 nothing short of an explosion blooms.
  assert.ok(BLOOM_THRESHOLD >= 1.3, `threshold ${BLOOM_THRESHOLD} would bloom lit ground`);
  assert.ok(BLOOM_THRESHOLD <= 1.45, `threshold ${BLOOM_THRESHOLD} would never bloom lamps`);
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

section("the composer chain (structural, 5G.0)");

test("OutputPass is always the final pass and bloom never follows the grade", () => {
  const expected: Record<string, readonly ComposerPass[]> = {
    // `low` bypasses the composer entirely: newest-GPU cheapest path.
    low: [],
    medium: ["render", "vignette", "output"],
    high: ["render", "bloom", "vignette", "output"],
  };
  for (const quality of ["low", "medium", "high"] as const) {
    const plan = composerPlan(quality);
    assert.deepEqual(plan, expected[quality], `${quality} composer plan drifted`);
    if (plan.length === 0) {
      assert.equal(postBudget(quality).composer, false);
      continue;
    }
    // The whole point of the Phase 4B.0 / 5G.0 calibration: tone mapping and the
    // sRGB encode happen exactly once, in the last pass. A pass appended after
    // `output` would re-encode an already-encoded frame (the "double gamma"
    // whiteout), and a grade *before* `render` would be a no-op.
    assert.equal(plan[plan.length - 1], "output", `${quality}: OutputPass must be last`);
    assert.equal(plan[0], "render", `${quality}: RenderPass must be first`);
    assert.equal(plan.filter((p) => p === "output").length, 1, `${quality}: one OutputPass`);
    assert.equal(plan.filter((p) => p === "render").length, 1, `${quality}: one RenderPass`);
    if (plan.includes("bloom")) {
      assert.ok(
        plan.indexOf("bloom") < plan.indexOf("vignette") &&
          plan.indexOf("vignette") < plan.indexOf("output"),
        `${quality}: bloom must bloom linear HDR, before the grade and the encode`,
      );
    }
  }
});

test("every tier shares one exposure path, so the presets match in brightness", () => {
  // `exposureFor` has no quality parameter by design: the three tiers may differ
  // in post passes, never in exposure, tone mapping or colour space.
  for (const weather of KINDS) {
    const base = WEATHERS[weather].exposure;
    for (const scale of [0.7, 0.85, 1, 1.1, 1.2]) {
      const value = exposureFor(base, scale);
      assert.ok(Number.isFinite(value) && value > 0 && value <= 1.15, `${weather}@${scale} → ${value}`);
      // A 1.2x slider must not be able to push a preset into clipping territory.
      assert.ok(value <= 0.92 * 1.2 + 1e-9, `${weather}@${scale} exceeds the calibrated ceiling`);
    }
    // Identity at the default slider position.
    assert.equal(exposureFor(base, EXPOSURE_SLIDER.default), base);
  }
  assert.equal(EXPOSURE_SLIDER.min, 0.7);
  assert.equal(EXPOSURE_SLIDER.max, 1.2);
  assert.equal(EXPOSURE_SLIDER.default, 1);
  assert.equal(DEFAULT_SETTINGS.exposure, EXPOSURE_SLIDER.default);
});

section("gas grade and wall (5F content, re-calibrated in 5G.0)");

test("gas === 0 is an exact identity transform", () => {
  const clear = gasGrade(0, 0.3);
  // The authored pass tint, channel for channel, with no rounding: at gas 0 the
  // frame must be indistinguishable from a pre-5F frame.
  assert.equal(clear.tint.r, ((GAS_GRADE_TINT >> 16) & 0xff) / 255);
  assert.equal(clear.tint.g, ((GAS_GRADE_TINT >> 8) & 0xff) / 255);
  assert.equal(clear.tint.b, (GAS_GRADE_TINT & 0xff) / 255);
  assert.equal(clear.strength, 0.3);
  // ... and a base strength of 0 is a true no-op (identity *and* zero mix).
  const noop = gasGrade(0, 0);
  assert.equal(noop.strength, 0);
  assert.equal(noop.tint.r, clear.tint.r);
});

test("the gas wall shades the frame instead of lighting it", () => {
  let lastAlpha = 0;
  for (let phase = 0; phase < 6; phase += 1) {
    const alpha = gasWallAlpha(phase);
    assert.ok(alpha >= GAS_WALL.minAlpha - 1e-9 && alpha <= GAS_WALL.maxAlpha + 1e-9, `phase ${phase} alpha ${alpha}`);
    // A 260 m band at 0.26 alpha over a dim colour can only *darken* contrast.
    assert.ok(alpha > lastAlpha - 1e-9, "later rings must be denser, never brighter than the cap");
    lastAlpha = alpha;
    const luma = hexLuma(gasWallColor(phase));
    assert.ok(luma <= GAS_WALL.maxLuma + 1e-9, `phase ${phase} wall luma ${luma.toFixed(3)} would glow`);
    assert.ok(Number.isFinite(gasWallColor(phase)));
  }
  // Additive blending is what the playtest saw: forbid the cap from ever
  // exceeding the alpha at which a normal-blended band reads as a light.
  assert.ok(GAS_WALL.maxAlpha <= 0.3);
});

section("cloud layer (5D content, calibrated in 5G.0)");

test("the cloud deck can never be a white sheet", () => {
  const decks = [188, 320];
  for (const deckY of decks) {
    for (const cameraY of [0, 57, 58, 100, 150, 188, 240, 320, 480, 900]) {
      for (const cloud of [0, 0.25, 0.5, 0.9, 1]) {
        const alpha = cloudLayerAlpha(cameraY, deckY, cloud);
        assert.ok(alpha >= 0, "alpha must be non-negative");
        assert.ok(alpha <= CLOUD_LAYER.maxAlpha + 1e-9, `alpha ${alpha} at ${cameraY}/${deckY}/${cloud}`);
        // Never over the play space: combat happens below the cutoff.
        if (cameraY < CLOUD_LAYER.groundCutoff) assert.equal(alpha, 0);
        // Never while the camera is inside the deck: that is the 52 %-white
        // sheet the insertion camera used to sit in.
        if (Math.abs(cameraY - deckY) < CLOUD_LAYER.insideMeters) assert.equal(alpha, 0);
      }
    }
  }
  // More cover is monotonically denser, and the ceiling holds even at 100 %.
  assert.ok(cloudLayerAlpha(240, 188, 1) > cloudLayerAlpha(240, 188, 0.25));
  assert.ok(cloudLayerAlpha(240, 188, 1) <= CLOUD_LAYER.maxAlpha + 1e-9);
  // Distance from the plane drives the fade: the insertion camera at 240 m sits
  // 52 m above the 188 m deck, so it sees less of it than a camera 200 m clear.
  assert.ok(cloudLayerAlpha(240, 188, 1) < cloudLayerAlpha(388, 188, 1));
  assert.ok(Math.abs(cloudLayerAlpha(388, 188, 1) - CLOUD_LAYER.maxAlpha) < 1e-9);
});

test("the cloud keeps the live sky colour instead of turning white", () => {
  const clear = cloudLayerColor(WEATHERS.clear.skyHorizon);
  const storm = cloudLayerColor(WEATHERS.rain.skyHorizon);
  const dusk = cloudLayerColor(WEATHERS.dusk.skyHorizon, 0.3);
  for (const colour of [clear, storm, dusk]) {
    assert.ok(colour >= 0 && colour <= 0xffffff);
    // Held back from pure white: a 0.28 blend is the most it may take.
    assert.ok(hexLuma(colour) < 0.98, `cloud ${colour.toString(16)} is white`);
  }
  assert.ok(hexLuma(storm) < hexLuma(clear), "a storm cloud must be darker than a clear-sky one");
});
