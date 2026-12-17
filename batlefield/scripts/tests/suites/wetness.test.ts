// ============================================================
// WETNESS — rain darkening the world, never glossing it (task 5H)
// ============================================================
//
// The failure mode this suite exists for is the one 5G.0 just fixed: a wet
// surface rendered with a very low roughness under a 1.95-intensity sun is a
// mirror, and a mirror is a whiteout. So the assertions are one-directional —
// wetness may lower roughness and darken albedo, never the reverse — and the
// puddle mask may only appear where the ground is flat.

import assert from "node:assert/strict";
import {
  WETNESS,
  createWetness,
  puddleMask,
  rippleAlpha,
  stepWetness,
  surfaceRepelsWetness,
  wetSurface,
  wetnessTarget,
} from "../../../src/game/wetness";
import { SURFACE_NAMES, surfaceSpec } from "../../../src/game/materials";
import { suite, section, test } from "../harness";

suite("wetness");

section("the model");

test("rain maps onto wetness with a full-soak threshold", () => {
  assert.equal(wetnessTarget(0), 0);
  assert.equal(wetnessTarget(WETNESS.fullAt), 1);
  assert.equal(wetnessTarget(1), 1, "more rain than the threshold is still soaked");
  assert.equal(wetnessTarget(Number.NaN), 0);
  assert.ok(wetnessTarget(0.2) > 0 && wetnessTarget(0.2) < 1);
});

test("wetting is damped in both directions, not switched", () => {
  let state = createWetness(0);
  // One 1/60 s frame cannot soak anything.
  state = stepWetness(state, 1 / 60, 1);
  assert.ok(state.level > 0 && state.level < 0.02, `one frame soaked ${state.level}`);
  // A few seconds gets most of the way.
  for (let i = 0; i < 60 * 4; i += 1) state = stepWetness(state, 1 / 60, 1);
  assert.ok(state.level > 0.6 && state.level <= 1, `4 s soaked ${state.level}`);
  // Dry weather dries it again at the same rate.
  for (let i = 0; i < 60 * 12; i += 1) state = stepWetness(state, 1 / 60, 0);
  assert.ok(state.level < 0.05, `12 dry seconds left ${state.level}`);
  // The clock only runs while wet (it drives the ripple shader).
  const dry = stepWetness(createWetness(0), 1 / 60, 0);
  assert.equal(dry.clock, 0);
});

test("wet surfaces get darker and less rough, never glossier than the floor", () => {
  for (const name of SURFACE_NAMES) {
    const spec = surfaceSpec(name);
    const dry = wetSurface(name, spec.roughness, 0);
    assert.equal(dry.roughness, spec.roughness, `${name} changed while dry`);
    assert.equal(dry.albedo, 1, `${name} changed albedo while dry`);
    const wet = wetSurface(name, spec.roughness, 1);
    assert.ok(wet.roughness <= spec.roughness + 1e-9, `${name} got rougher when wet`);
    if (spec.roughness >= WETNESS.minRoughness) {
      assert.ok(wet.roughness >= WETNESS.minRoughness - 1e-9, `${name} became a mirror (${wet.roughness})`);
    } else {
      // Glass already ships below the floor: wetting must not touch it at all.
      assert.equal(wet.roughness, spec.roughness, `${name} was re-roughened`);
    }
    assert.ok(wet.albedo <= 1 && wet.albedo >= WETNESS.albedo - 1e-9, `${name} albedo ${wet.albedo}`);
    // Wet is monotonically darker as the rain ramps up.
    let last = 1;
    for (const w of [0, 0.25, 0.5, 0.75, 1]) {
      const value = wetSurface(name, spec.roughness, w);
      assert.ok(value.albedo <= last + 1e-9, `${name} brightened at ${w}`);
      last = value.albedo;
    }
  }
});

test("sand and grass shed water; asphalt and metal do not", () => {
  for (const name of ["sand", "grass", "dirt", "camo", "sandbag"] as const) {
    assert.equal(surfaceRepelsWetness(name), true, `${name} should shed water`);
  }
  for (const name of ["asphalt", "road", "metalDark", "steel"] as const) {
    assert.equal(surfaceRepelsWetness(name), false, `${name} should hold water`);
  }
  const sand = wetSurface("sand", 0.9, 1);
  const asphalt = wetSurface("asphalt", 0.72, 1);
  assert.ok(sand.albedo > asphalt.albedo, "sand must not darken as much as asphalt");
  assert.ok(sand.roughness > asphalt.roughness, "sand must stay rougher than asphalt");
});

section("puddles and ripples");

test("water only pools where the ground is flat", () => {
  assert.equal(puddleMask(0, 0), 0, "a dry world has no puddles");
  assert.equal(puddleMask(0, 1), 1, "flat ground is a puddle when soaked");
  assert.equal(puddleMask(WETNESS.puddleSlope, 1), 0, "a bank sheds water");
  assert.equal(puddleMask(1, 1), 0);
  // A missing slope reads as flat ground (a puddle), never as NaN.
  const nanPuddle = puddleMask(Number.NaN, 1);
  assert.ok(Number.isFinite(nanPuddle) && nanPuddle >= 0 && nanPuddle <= 1, `NaN slope gave ${nanPuddle}`);
  const gentle = puddleMask(WETNESS.puddleSlope * 0.5, 1);
  assert.ok(gentle > 0 && gentle < 1, `gentle slope ${gentle}`);

});

test("ripples are capped and vanish without a puddle", () => {
  assert.equal(rippleAlpha(0, 1), 0);
  for (let t = 0; t < 3; t += 0.05) {
    for (const offset of [0, 1, 2]) {
      const a = rippleAlpha(1, t, offset);
      assert.ok(a >= 0 && a <= WETNESS.rippleAlpha + 1e-9, `ripple ${a}`);
    }
  }
  // A ripple on a partial puddle is weaker than on a full one.
  assert.ok(rippleAlpha(0.4, 0.3) <= rippleAlpha(1, 0.3) + 1e-9);
  assert.equal(rippleAlpha(1, Number.NaN) >= 0, true);
});
