// ============================================================
// WEATHER — deterministic schedule, blends, locked presets (task 2.7)
// ============================================================
//
// Ported from the Phase 1/2 `verify-logic.ts` monolith; only the file
// boundary changed, so every assertion below is the one that already
// guarded this module. 4 checks.

import assert from "node:assert/strict";
import { WEATHER_SEQUENCE, WEATHER_TRANSITION_SEC, blendWeather, buildWeatherTimeline, isDynamicWeather, mixHex, normalizeWeatherSetting, weatherAt, weatherParams, weatherParamsAt } from "../../../src/game/weather";
import { suite, section, test } from "../harness";

suite("weather");

section("dynamic weather (task 2.7)");

test("the scheduler is deterministic for a seed and varies between seeds", () => {
  const a = buildWeatherTimeline("dynamic", 4242);
  const b = buildWeatherTimeline("dynamic", 4242);
  assert.deepEqual(a, b, "same seed → same schedule");
  assert.equal(a.segments.length, WEATHER_SEQUENCE.length);
  assert.ok(a.cycleSec > 0);
  // Same sequence order — only the rotation and the lengths may differ.
  const order = a.segments.map((s) => s.kind).join(">");
  const kinds = new Set(a.segments.map((s) => s.kind));
  assert.equal(kinds.size, WEATHER_SEQUENCE.length, "every condition appears once per cycle");
  assert.ok(order.length > 0);
  const other = buildWeatherTimeline("dynamic", 999);
  assert.notEqual(JSON.stringify(a.segments), JSON.stringify(other.segments), "different seed → different schedule");
  // Segments are contiguous and forward-only.
  for (let i = 1; i < a.segments.length; i++) {
    assert.equal(a.segments[i].start, a.segments[i - 1].end);
    assert.ok(a.segments[i].end > a.segments[i].start);
  }
});

test("a locked preset never blends or drifts", () => {
  for (const kind of ["clear", "rain", "dusk", "fog"] as const) {
    const timeline = buildWeatherTimeline(kind, 77);
    assert.equal(timeline.dynamic, false);
    for (const t of [0, 30, 300, 1200]) {
      const sample = weatherAt(timeline, t);
      assert.equal(sample.from, kind);
      assert.equal(sample.to, kind);
      assert.equal(sample.kind, kind);
      assert.equal(sample.mix, 0);
      assert.equal(sample.transitioning, false);
    }
  }
  // Legacy `random` (the pre-2B value) behaves as dynamic, and nothing else.
  assert.equal(isDynamicWeather("random"), true);
  assert.equal(isDynamicWeather("dynamic"), true);
  assert.equal(isDynamicWeather("rain"), false);
  assert.equal(normalizeWeatherSetting("nonsense"), "dynamic");
  assert.equal(normalizeWeatherSetting(null), "dynamic");
  assert.equal(normalizeWeatherSetting("fog"), "fog");
});

test("blend factors stay inside 0..1 and every output is finite", () => {
  const timeline = buildWeatherTimeline("dynamic", 2026);
  for (let t = 0; t <= 1400; t += 7) {
    const sample = weatherAt(timeline, t);
    assert.ok(sample.mix >= 0 && sample.mix <= 1, `mix bounded at t=${t}`);
    const { params } = weatherParamsAt(timeline, t);
    for (const [key, value] of Object.entries(params)) {
      assert.ok(Number.isFinite(value), `${key} finite at t=${t}`);
    }
    assert.ok(params.rainLevel >= 0 && params.rainLevel <= 1);
    assert.ok(params.cloud >= 0 && params.cloud <= 1);
    assert.ok(params.fogDensity >= 0);
    assert.ok(params.exposure > 0);
  }
  // Junk time never produces NaN.
  const junk = weatherAt(timeline, Number.NaN);
  assert.ok(Number.isFinite(junk.mix));
  assert.ok(junk.mix >= 0 && junk.mix <= 1);
});

test("transitions interpolate between two real conditions", () => {
  const timeline = buildWeatherTimeline("dynamic", 7);
  const transition = timeline.segments[0].end - WEATHER_TRANSITION_SEC / 2;
  const mid = weatherAt(timeline, transition);
  assert.ok(mid.mix > 0 && mid.mix < 1, "mid-transition samples blend");
  assert.notEqual(mid.from, mid.to);
  assert.equal(mid.transitioning, true);
  // The blend is a true interpolation: endpoints reproduce the presets.
  const a = weatherParams("clear");
  const b = weatherParams("rain");
  assert.deepEqual(blendWeather(a, b, 0), a);
  assert.deepEqual(blendWeather(a, b, 1), b);
  const half = blendWeather(a, b, 0.5);
  assert.ok(half.rainLevel > 0 && half.rainLevel < 1);
  assert.ok(half.fogDensity > Math.min(a.fogDensity, b.fogDensity));
  // Out-of-range alphas clamp instead of extrapolating.
  assert.deepEqual(blendWeather(a, b, -5), a);
  assert.deepEqual(blendWeather(a, b, 9), b);
  assert.equal(mixHex(0x000000, 0xffffff, 0.5), 0x808080);
  assert.equal(mixHex(0x102030, 0x102030, Number.NaN), 0x102030);
});

/* ---------------------------------------------------------------- task 2.3 */
