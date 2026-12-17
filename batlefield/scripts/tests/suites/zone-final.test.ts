// ============================================================
// ZONE FINAL — six phases, drifting circles and a clean close (Phase 5F)
// ============================================================
//
// The zone decides where the match happens, so its geometry has to be provable
// rather than eyeballed on the map:
//
//   • **six phases** with the plan's wait/shrink ladder and damage ladder;
//   • **radii** on the plan's fractions of the 720 m island;
//   • **drift** 30–120 m per late circle, and always fully inside the parent —
//     a child circle that pokes out would gas players the map calls safe;
//   • **one clean close** — the last phase ends in a point, not in a seventh
//     circle or a NaN radius;
//   • **the wall is a shader** with the uniforms the frame loop writes.

import assert from "node:assert/strict";
import * as THREE from "three";
import {
  PHASES,
  ZONE_START_RADIUS,
  Zone,
  dpsForPhase,
  driftForPhase,
  nextCircle,
  radiusForPhase,
  zoneDurationSeconds,
} from "../../../src/game/zone";
import { mulberry32 } from "../../../src/game/utils";
import { suite, section, test } from "../harness";

suite("zone-final");

section("the phase ladder");

test("six phases, the plan's clock", () => {
  assert.equal(PHASES.length, 6);
  assert.deepEqual(
    PHASES.map((p) => [p.wait, p.shrink]),
    [
      [60, 40],
      [45, 30],
      [35, 25],
      [28, 20],
      [20, 16],
      [14, 12],
    ],
  );
  // 100 + 75 + 60 + 48 + 36 + 26 = 345 s of circle movement.
  assert.equal(zoneDurationSeconds(), 345);
  for (const p of PHASES) {
    assert.ok(p.wait > 0 && p.shrink > 0);
    assert.ok(p.shrink <= p.wait, "a shrink shorter than its wait keeps the pace readable");
  }
});

test("the damage ladder", () => {
  assert.deepEqual(
    PHASES.map((p) => p.dps),
    [1, 2, 4, 7, 11, 18],
  );
  for (let i = 0; i < PHASES.length; i += 1) {
    assert.equal(dpsForPhase(i), PHASES[i].dps);
  }
  // Out-of-range phases clamp instead of throwing: the engine reads this with a
  // counter that can run one past the end on the closing frame.
  assert.equal(dpsForPhase(-3), 1);
  assert.equal(dpsForPhase(99), 18);
});

test("radii are the plan's fractions of the island", () => {
  const expected = [0.62, 0.46, 0.32, 0.2, 0.11, 0].map((f) => Math.round(ZONE_START_RADIUS * f * 10) / 10);
  for (let i = 0; i < 6; i += 1) {
    assert.equal(Math.round(radiusForPhase(i) * 10) / 10, expected[i], `phase ${i}`);
  }
  assert.equal(ZONE_START_RADIUS, 720);
  assert.equal(radiusForPhase(5), 0, "the last circle is a point");
  assert.equal(radiusForPhase(99), 0, "clamped");
});

section("drift");

test("only the late circles drift, inside their band", () => {
  assert.equal(PHASES[0].drift.max, 0, "the first circle lands where it always lands");
  assert.equal(PHASES[5].drift.max, 0, "the final circle has no room to move");
  for (let phase = 1; phase <= 4; phase += 1) {
    assert.equal(PHASES[phase].drift.min, 30);
    assert.equal(PHASES[phase].drift.max, 120);
    for (let seed = 1; seed <= 20; seed += 1) {
      const d = driftForPhase(phase, mulberry32(seed));
      assert.ok(d >= 30 && d <= 120, `phase ${phase} seed ${seed}: drift ${d}`);
    }
  }
  assert.equal(driftForPhase(0, mulberry32(1)), 0);
  // A junk rng rolls to the band's floor rather than producing NaN.
  assert.equal(driftForPhase(2, () => Number.NaN), 30);
});

test("a child circle is always fully inside its parent", () => {
  let cx = 0;
  let cz = 0;
  let radius = ZONE_START_RADIUS;
  for (let phase = 0; phase < PHASES.length; phase += 1) {
    const next = nextCircle(cx, cz, radius, phase, mulberry32(100 + phase));
    const gap = Math.hypot(next.x - cx, next.z - cz);
    assert.ok(
      gap + next.radius <= radius + 1e-6,
      `phase ${phase}: child (${gap.toFixed(1)} m off, r ${next.radius.toFixed(1)}) escapes parent r ${radius.toFixed(1)}`,
    );
    assert.ok(next.x >= -350 && next.x <= 350 && next.z >= -350 && next.z <= 350);
    assert.ok(Number.isFinite(next.radius) && next.radius > 0);
    cx = next.x;
    cz = next.z;
    radius = next.radius;
  }
});

test("drift is seeded, so a replay is identical", () => {
  const a = nextCircle(10, -10, 400, 2, mulberry32(7));
  const b = nextCircle(10, -10, 400, 2, mulberry32(7));
  assert.deepEqual(a, b);
  const c = nextCircle(10, -10, 400, 2, mulberry32(8));
  assert.notDeepEqual(a, c);
});

section("the live zone");

test("a full match runs to a closed point and stops", () => {
  const scene = new THREE.Scene();
  const zone = new Zone(scene, mulberry32(3));
  let starts = 0;
  let closes = 0;
  let guard = 0;
  while (zone.state !== "done" && guard < 20000) {
    const ev = zone.update(0.1);
    if (ev.started) starts += 1;
    if (ev.closed) closes += 1;
    assert.ok(Number.isFinite(zone.radius) && zone.radius >= 0, `radius ${zone.radius}`);
    assert.ok(Number.isFinite(zone.center.x) && Number.isFinite(zone.center.y), "centre NaN");
    guard += 1;
  }
  assert.equal(zone.state, "done");
  assert.equal(zone.endgame, true);
  assert.equal(starts, PHASES.length);
  assert.equal(closes, PHASES.length);
  assert.equal(zone.phase, PHASES.length);
  assert.ok(zone.radius <= 2, `closed radius ${zone.radius}`);
  // A closed zone is inert: no further phases, no NaN.
  const after = zone.update(1);
  assert.equal(after.closed, false);
  assert.equal(zone.phase, PHASES.length);
  zone.dispose();
  assert.equal(scene.children.length, 0, "the wall was not removed from the scene");
});

test("the wall is a gas shader with animatable uniforms", () => {
  const scene = new THREE.Scene();
  const zone = new Zone(scene, mulberry32(1));
  assert.ok(zone.wallMat.isShaderMaterial, "the wall must be a ShaderMaterial");
  for (const name of ["uTime", "uPhase", "uColor"]) {
    assert.ok(name in zone.wallMat.uniforms, `missing uniform ${name}`);
  }
  // `fog` is a material property, not a uniform: a gas wall must not be fogged out.
  assert.equal(zone.wallMat.fog, false);
  const t0 = zone.wallMat.uniforms.uTime.value as number;
  zone.update(0.5);
  assert.ok((zone.wallMat.uniforms.uTime.value as number) > t0, "the shader clock must advance");
  // The wall follows the circle it belongs to.
  assert.ok(Math.abs(zone.wall.scale.x - Math.max(1, zone.radius)) < 1e-6);
  assert.ok(Math.abs(zone.wall.position.x - zone.center.x) < 1e-6);
  zone.dispose();
});

test("isOutside, distToEdge and timeLabel agree with the geometry", () => {
  const scene = new THREE.Scene();
  const zone = new Zone(scene, mulberry32(2));
  assert.equal(zone.isOutside(0, 0), false, "the island centre is always safe");
  assert.equal(zone.isOutside(2000, 0), true);
  assert.equal(zone.isOutside(Number.NaN, 0), false, "junk is not a gas death");
  assert.ok(zone.distToEdge(0, 0) > 0);
  assert.ok(zone.distToEdge(2000, 0) < 0);
  const label = zone.timeLabel();
  assert.equal(label.state, "waiting");
  assert.ok(label.t > 0);
  // The map's "next circle" is the one being closed.
  const next = zone.nextCircle();
  assert.equal(next.x, zone.toCenter.x);
  assert.equal(next.z, zone.toCenter.y);
  assert.equal(next.radius, zone.toRadius);
  assert.equal(zone.phaseCount, 6);
  zone.dispose();
});

test("reset returns a fresh match, wall colour included", () => {
  const scene = new THREE.Scene();
  const zone = new Zone(scene, mulberry32(4));
  for (let i = 0; i < 4000; i += 1) zone.update(0.1);
  assert.equal(zone.state, "done");
  zone.reset();
  assert.equal(zone.phase, 0);
  assert.equal(zone.state, "waiting");
  assert.equal(zone.radius, ZONE_START_RADIUS);
  assert.equal(zone.timer, PHASES[0].wait);
  assert.equal(zone.center.x, 0);
  assert.equal((zone.wallMat.uniforms.uPhase.value as number), 0);
  zone.dispose();
});
