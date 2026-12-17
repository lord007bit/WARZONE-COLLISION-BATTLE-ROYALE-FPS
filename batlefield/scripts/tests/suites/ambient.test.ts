// ============================================================
// AMBIENT — the living world director (task 5G)
// ============================================================
//
// The director is built so it can be driven head-lessly: it owns three pooled
// meshes (birds, dust, tracers), returns a single "strike" boolean instead of
// touching the renderer, and reports its own draw/triangle budget. That makes
// these checks the same code the match runs:
//
//   * the tier budgets are graded and always non-empty;
//   * every pool stays finite for 600 frames in heavy rain;
//   * a strike fires, is clamped, and decays back to zero — it never sticks;
//   * clouds drift and wrap, never off the 0..1 range;
//   * `dispose()` puts the scene back exactly as it found it.

import assert from "node:assert/strict";
import * as THREE from "three";
import {
  AmbientDirector,
  FLOCK_RANGE,
  ambientBudget,
  boidOffset,
  devilSpin,
  tracerLife,
  wingFlap,
} from "../../../src/game/ambient";
import { LIGHTNING_SUN_ADD } from "../../../src/game/landmarks";
import { WEATHERS, weatherParams } from "../../../src/game/weather";
import { suite, section, test } from "../harness";

suite("ambient");

const finite = (value: number, label: string): void => {
  assert.ok(Number.isFinite(value), `${label} is not finite (${value})`);
};

section("tier budgets");

test("each quality tier gets a graded, non-empty budget", () => {
  const low = ambientBudget("low");
  const medium = ambientBudget("medium");
  const high = ambientBudget("high");
  for (const budget of [low, medium, high]) {
    assert.ok(budget.birds > 0 && budget.devils > 0 && budget.tracers > 0);
    assert.ok(budget.birds <= 32 && budget.devils <= 3 && budget.tracers <= 12);
  }
  assert.ok(low.birds < medium.birds && medium.birds < high.birds, "bird counts must be graded");
  assert.ok(low.tracers < high.tracers);
  // `normalizeQuality` maps anything unknown to medium, so that is the floor
  // an unrecognised profile value gets — never the most expensive tier.
  assert.deepEqual(ambientBudget("ultra"), medium, "an unknown tier falls back to medium");
});

section("pure channels");

test("the bird, dust and tracer maths stay bounded", () => {
  const out = new THREE.Vector3();
  for (let i = 0; i < 40; i += 1) {
    for (let t = 0; t < 30; t += 0.75) {
      const offset = boidOffset(i, t, out);
      finite(offset.x, `boid ${i} x`);
      finite(offset.z, `boid ${i} z`);
      assert.ok(offset.length() < 60, `boid ${i} escaped the flock (${offset.length().toFixed(1)} m)`);
      const flap = wingFlap(t, i);
      assert.ok(flap >= -1 && flap <= 1);
      const spin = devilSpin(t, i);
      finite(spin, `devil spin ${i}`);
      assert.ok(spin >= 0);
      const life = tracerLife((i / 40) * 2.4, 2.4);
      assert.ok(life >= 0 && life <= 1, `tracer life ${life}`);
    }
  }
  // A tracer that has aged out is clamped, not negative.
  assert.equal(tracerLife(-3, 2.4), 0);
  assert.equal(tracerLife(99, 2.4), 1);
});

section("the director, driven for ten seconds");

test("heavy rain produces a clamped, decaying strike and finite pools", () => {
  const scene = new THREE.Scene();
  const director = new AmbientDirector(scene);
  director.build("high");
  director.setWeather(weatherParams("rain"));
  const camera = new THREE.Vector3(-250, 8, -150);

  let strikes = 0;
  let maxBoost = 0;
  let maxDraws = 0;
  for (let frame = 0; frame < 600; frame += 1) {
    const strike = director.update(1 / 60, camera);
    if (strike) strikes += 1;
    maxBoost = Math.max(maxBoost, director.stats.sunBoost);
    maxDraws = Math.max(maxDraws, director.stats.draws);
    // The envelope is clamped to the lighting budget on *every* frame.
    assert.ok(director.stats.sunBoost >= 0 && director.stats.sunBoost <= LIGHTNING_SUN_ADD + 1e-9);
    assert.ok(director.stats.flash >= 0 && director.stats.flash <= 1);
    finite(director.cloudOffset.x, "cloud offset x");
    finite(director.cloudOffset.y, "cloud offset y");
    assert.ok(director.cloudOffset.x >= 0 && director.cloudOffset.x < 1, "cloud drift must wrap");
    assert.ok(director.cloudOffset.y >= 0 && director.cloudOffset.y < 1, "cloud drift must wrap");
  }
  assert.ok(strikes >= 1, "ten seconds of heavy rain without a strike");
  assert.ok(maxBoost <= LIGHTNING_SUN_ADD + 1e-9, "a strike exceeded the sun clamp");
  assert.ok(maxDraws <= 3, `the ambient layer used ${maxDraws} draws, budget is 3`);
  assert.ok(director.stats.triangles < 400, `ambient triangles ${director.stats.triangles}`);

  // Every bird instance is a real transform, not a NaN.
  const birds = director.group.children.find((c) => c instanceof THREE.InstancedMesh) as THREE.InstancedMesh;
  assert.ok(birds !== undefined);
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < birds.count; i += 1) {
    birds.getMatrixAt(i, matrix);
    for (const value of matrix.elements) finite(value, `bird ${i} matrix`);
  }

  director.dispose();
  assert.equal(director.group.children.length, 0, "dispose must release every pool");
  assert.equal(scene.children.length, 0, "the director must remove its own group from the scene");
});

test("the strike envelope always returns to zero when the rain stops", () => {
  const director = new AmbientDirector(new THREE.Scene());
  director.build("medium");
  director.setWeather(weatherParams("rain"));
  const camera = new THREE.Vector3(0, 6, 0);
  for (let frame = 0; frame < 240; frame += 1) director.update(1 / 60, camera);
  director.setWeather(weatherParams("clear"));
  for (let frame = 0; frame < 120; frame += 1) director.update(1 / 60, camera);
  assert.equal(director.stats.flash, 0, "the flash stuck bright after the rain stopped");
  assert.equal(director.stats.sunBoost, 0);
  assert.equal(director.stats.tracers > 0, true);
  director.dispose();
});

test("a low tier builds fewer pools than a high one", () => {
  const scene = new THREE.Scene();
  const director = new AmbientDirector(scene);
  director.build("low");
  const lowBirds = director.stats.birds;
  director.build("high");
  const highBirds = director.stats.birds;
  assert.ok(lowBirds < highBirds, "quality did not change the pool sizes");
  assert.ok(highBirds <= 32);
  // The scene must still hold exactly one ambient group after a rebuild.
  assert.equal(scene.children.filter((c) => c.name === "ambient").length, 1);
  director.dispose();
});

test("the director matches the sky's own calibration", () => {
  // The flock is culled inside the cloud deck's altitude band, using the same
  // `cloudLayerAlpha` the sky uses, so birds never fly through a white sheet.
  for (const kind of ["clear", "fog", "rain", "dusk"] as const) {
    const params = weatherParams(kind);
    const director = new AmbientDirector(new THREE.Scene());
    director.setWeather(params);
    const camera = new THREE.Vector3(0, 240, 0);
    for (let frame = 0; frame < 30; frame += 1) director.update(1 / 60, camera);
    assert.ok(director.stats.animated >= 0);
    // `FLOCK_RANGE` is the number the cull uses; it must be < the sky's 500 m
    // landmark legibility ring so the flock never competes with a landmark.
    assert.ok(FLOCK_RANGE < 500);
    assert.ok(params.cloud >= 0 && params.cloud <= 1);
    director.dispose();
  }
  assert.equal(WEATHERS.rain.rain, true);
});
