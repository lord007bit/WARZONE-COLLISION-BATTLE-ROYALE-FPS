// ============================================================
// UTILS — RNG determinism, interpolation, noise, ray casts
// ============================================================
//
// These are the primitives every other system trusts: the world generator's
// noise, the bullet trace's ray/box tests and the deterministic RNG that makes
// a seeded world reproducible. A silent change here invalidates every other
// test, so they are pinned explicitly.

import assert from "node:assert/strict";
import * as THREE from "three";
import {
  aabbFromCenter,
  angleDamp,
  angleLerp,
  clamp,
  damp,
  dist2d,
  fbm2,
  fmtTime,
  lerp,
  mulberry32,
  noise2,
  pick,
  pointInAABB,
  rayAABB,
  raySphere,
  uuid,
  weightedPick,
} from "../../../src/game/utils";
import { suite, section, test } from "../harness";

suite("utils");

section("deterministic rng");

test("mulberry32 is reproducible and stays in [0,1)", () => {
  const a = mulberry32(1337);
  const b = mulberry32(1337);
  for (let i = 0; i < 500; i++) {
    const v = a();
    assert.equal(v, b(), "same seed must produce the same stream");
    assert.ok(v >= 0 && v < 1, `rng out of range at ${i}: ${v}`);
  }
});

test("different seeds diverge immediately", () => {
  const a = mulberry32(1);
  const b = mulberry32(2);
  assert.notEqual(a(), b());
});

test("stream is roughly uniform (10 buckets over 20 000 draws)", () => {
  const rng = mulberry32(90210);
  const buckets = new Array<number>(10).fill(0);
  const draws = 20_000;
  for (let i = 0; i < draws; i++) buckets[Math.floor(rng() * 10)] += 1;
  const expected = draws / 10;
  for (const [index, count] of buckets.entries()) {
    assert.ok(
      Math.abs(count - expected) < expected * 0.15,
      `bucket ${index} holds ${count}, expected ~${expected}`,
    );
  }
});

section("interpolation");

test("clamp / lerp / damp hit their endpoints", () => {
  assert.equal(clamp(5, 0, 1), 1);
  assert.equal(clamp(-5, 0, 1), 0);
  assert.equal(clamp(0.5, 0, 1), 0.5);
  assert.equal(lerp(2, 10, 0), 2);
  assert.equal(lerp(2, 10, 1), 10);
  assert.equal(damp(0, 10, 8, 0), 0);
  assert.ok(Math.abs(damp(0, 10, 8, 10) - 10) < 1e-3);
});

test("angleLerp takes the short way round the wrap", () => {
  const deg = (r: number) => (r * 180) / Math.PI;
  // 170° → -170° must travel +20°, not -340°.
  const start = (170 * Math.PI) / 180;
  const end = (-170 * Math.PI) / 180;
  const mid = deg(angleLerp(start, end, 0.5));
  assert.ok(Math.abs(mid - 180) < 1e-6 || Math.abs(mid + 180) < 1e-6, `midpoint was ${mid}`);
  // And the distance covered is the short arc.
  const travelled = Math.abs(deg(angleLerp(start, end, 1) - start));
  assert.ok(travelled < 21, `travelled ${travelled}° the wrong way`);
});

test("angleDamp converges on the target angle", () => {
  let a = 0;
  const target = Math.PI / 2;
  for (let i = 0; i < 240; i++) a = angleDamp(a, target, 12, 1 / 60);
  assert.ok(Math.abs(a - target) < 1e-3, `converged to ${a}`);
});

test("dist2d ignores height, as its name says", () => {
  assert.equal(dist2d(0, 0, 3, 4), 5);
  assert.equal(dist2d(-3, -4, 0, 0), 5);
});

section("noise");

test("noise2 is bounded, deterministic and continuous", () => {
  for (let i = 0; i < 200; i++) {
    const x = i * 0.37 - 20;
    const y = i * 0.11 + 4;
    const v = noise2(x, y);
    assert.ok(v >= -1 && v <= 1, `noise2 out of range: ${v}`);
    assert.equal(v, noise2(x, y), "noise2 must be deterministic");
  }
  // A tiny step inside one cell may not jump the whole range.
  const a = noise2(3.1, 7.2);
  const b = noise2(3.1 + 1e-4, 7.2);
  assert.ok(Math.abs(a - b) < 0.01, `noise2 is discontinuous: ${a} → ${b}`);
});

test("fbm2 stays inside the noise bounds for every octave count", () => {
  for (const oct of [1, 3, 5]) {
    for (let i = 0; i < 100; i++) {
      const v = fbm2(i * 0.13, i * -0.07, oct);
      assert.ok(v >= -1 && v <= 1, `fbm2(${oct}) out of range: ${v}`);
    }
  }
  // The default is three octaves: it must still equal an explicit 3.
  assert.equal(fbm2(1.5, 2.5), fbm2(1.5, 2.5, 3));
});

section("rays and boxes");

test("aabbFromCenter builds the expected extents", () => {
  const box = aabbFromCenter(0, 1, 0, 2, 2, 2, "crate");
  assert.equal(box.min.x, -1);
  assert.equal(box.max.x, 1);
  assert.equal(box.min.y, 1);
  assert.equal(box.max.y, 3);
  assert.equal(box.tag, "crate");
});

test("rayAABB hits the near face and reports the distance", () => {
  const box = aabbFromCenter(0, 0, -10, 2, 2, 2);
  const t = rayAABB(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1), box, 100);
  assert.ok(Math.abs(t - 9) < 1e-6, `hit distance ${t}, expected 9`);
});

test("rayAABB returns Infinity for a miss, a short maxT and a receding ray", () => {
  const box = aabbFromCenter(0, 0, -10, 2, 2, 2);
  const origin = new THREE.Vector3(0, 1, 0);
  const aside = new THREE.Vector3(1, 0, 0);
  const back = new THREE.Vector3(0, 0, 1);
  const forward = new THREE.Vector3(0, 0, -1);
  assert.equal(rayAABB(origin, aside, box, 100), Infinity);
  assert.equal(rayAABB(origin, forward, box, 5), Infinity, "maxT must clip the hit");
  assert.equal(rayAABB(origin, back, box, 100), Infinity, "a receding ray cannot hit");
});

test("rayAABB still resolves a ray that starts inside the box", () => {
  const box = aabbFromCenter(0, 0, 0, 4, 4, 4);
  const t = rayAABB(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), box, 10);
  assert.equal(t, 0, "an origin inside the box hits at t=0");
});

test("raySphere hits, misses and ignores the sphere behind it", () => {
  const origin = new THREE.Vector3(0, 0, 0);
  const centre = new THREE.Vector3(0, 0, -10);
  const t = raySphere(origin, new THREE.Vector3(0, 0, -1), centre, 1, 100);
  assert.ok(Math.abs(t - 9) < 1e-6, `sphere hit at ${t}`);
  assert.equal(raySphere(origin, new THREE.Vector3(1, 0, 0), centre, 1, 100), Infinity);
  assert.equal(raySphere(origin, new THREE.Vector3(0, 0, 1), centre, 1, 100), Infinity);
  assert.equal(raySphere(origin, new THREE.Vector3(0, 0, -1), centre, 1, 5), Infinity);
});

test("pointInAABB is inclusive on every face", () => {
  const box = aabbFromCenter(0, 0, 0, 2, 2, 2);
  assert.ok(pointInAABB(new THREE.Vector3(0, 1, 0), box));
  assert.ok(pointInAABB(new THREE.Vector3(1, 2, 1), box), "max corner is inside");
  assert.ok(pointInAABB(new THREE.Vector3(-1, 0, -1), box), "min corner is inside");
  assert.ok(!pointInAABB(new THREE.Vector3(1.001, 1, 0), box));
  assert.ok(!pointInAABB(new THREE.Vector3(0, -0.001, 0), box));
});

section("pickers and formatting");

test("pick is deterministic and always lands inside the array", () => {
  const rng = mulberry32(7);
  const values = ["a", "b", "c", "d"];
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const v = pick(rng, values);
    assert.ok(values.includes(v));
    seen.add(v);
  }
  assert.equal(seen.size, values.length, "every entry should be reachable");
});

test("weightedPick respects weights and the rng=0 boundary", () => {
  const table: [string, number][] = [["low", 90], ["high", 10]];
  assert.equal(weightedPick(() => 0, table), "low");
  assert.equal(weightedPick(() => 0.999999, table), "high");
  const rng = mulberry32(4242);
  let high = 0;
  const draws = 20_000;
  for (let i = 0; i < draws; i++) if (weightedPick(rng, table) === "high") high += 1;
  const share = high / draws;
  assert.ok(share > 0.07 && share < 0.13, `high share ${share.toFixed(3)}, expected ~0.10`);
});

test("weightedPick still answers when every weight is zero", () => {
  // A degenerate table must not divide by zero or return undefined.
  assert.equal(weightedPick(() => 0.5, [["a", 0], ["b", 0]] as [string, number][]), "a");
});

test("fmtTime prints m:ss and never shows a negative clock", () => {
  assert.equal(fmtTime(0), "0:00");
  assert.equal(fmtTime(9), "0:09");
  assert.equal(fmtTime(59.2), "1:00", "it rounds up, so a partial second still shows");
  assert.equal(fmtTime(60), "1:00");
  assert.equal(fmtTime(605), "10:05");
  assert.equal(fmtTime(-4), "0:00");
});

test("uuid produces unique, plausible ids", () => {
  const ids = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const id = uuid();
    assert.ok(id.length >= 18, `suspiciously short id: ${id}`);
    ids.add(id);
  }
  assert.equal(ids.size, 200, "ids must not repeat");
});
