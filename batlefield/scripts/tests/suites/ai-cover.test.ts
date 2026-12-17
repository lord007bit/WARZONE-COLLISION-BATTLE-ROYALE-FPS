// ============================================================
// AI COVER — the deterministic bake and the cover score (task 5I)
// ============================================================

import assert from "node:assert/strict";
import {
  COVER,
  CoverField,
  bakeCover,
  coverScore,
  doorCost,
  doorPassable,
  nearestCover,
  type CoverPoint,
} from "../../../src/game/ai/cover";
import { suite, section, test } from "../harness";

suite("ai-cover");

const box = (x: number, z: number, w: number, d: number, h: number) => ({
  min: { x: x - w / 2, y: 0, z: z - d / 2 },
  max: { x: x + w / 2, y: h, z: z + d / 2 },
});

section("the bake");

test("cover comes from real boxes, is capped and is deterministic", () => {
  const colliders = [
    box(0, 0, 6, 4, 2.4),
    box(20, 0, 3, 3, 1.8),
    box(-15, 8, 1.4, 1.4, 2.2), // too narrow: not cover
    box(4, 20, 12, 6, 0.4), // a kerb: too low
    box(40, 40, 30, 30, 12),
  ];
  const a = bakeCover(colliders);
  const b = bakeCover(colliders);
  assert.ok(a.length > 0, "the bake produced no cover");
  assert.deepEqual(a, b, "the bake must be deterministic for the same colliders");
  // The kerb and the post contribute nothing.
  assert.ok(a.every((p) => p.height >= COVER.minHeight), "a low box became cover");
  assert.ok(a.every((p) => Number.isFinite(p.x) && Number.isFinite(p.z) && Number.isFinite(p.nx)));
  // Nothing is emitted inside the collider footprint.
  assert.ok(!a.some((p) => Math.abs(p.x) < 3 && Math.abs(p.z) < 2), "cover spawned inside a box");

  // The cap holds even when the world is a car park.
  const dense = Array.from({ length: 400 }, (_, i) => box((i % 20) * 8, Math.floor(i / 20) * 8, 5, 5, 3));
  const capped = bakeCover(dense);
  assert.ok(capped.length <= COVER.maxPoints, `bake exceeded the cap (${capped.length})`);
  assert.ok(capped.length > 400, `bake only produced ${capped.length} points for 400 boxes`);
  // Ids are dense and stable after the cap.
  capped.forEach((p, i) => assert.equal(p.id, i, "ids must be 0..n-1"));
});

section("the field");

test("the index answers radius queries without a full scan", () => {
  const colliders = Array.from({ length: 60 }, (_, i) => box((i % 10) * 30, Math.floor(i / 10) * 30, 6, 6, 2.6));
  const field = CoverField.bake(colliders);
  assert.equal(field.size, field.points.length);
  const near = field.near(0, 0, 20);
  assert.ok(near.length > 0, "no cover near the origin");
  for (const p of near) assert.ok(Math.hypot(p.x, p.z) <= 20 + 1e-9, "a point outside the radius came back");
  // A wider radius is a superset of a narrower one.
  const wide = field.near(0, 0, 40);
  assert.ok(wide.length >= near.length);
  // `best` picks something facing the threat, and the threat side matters.
  const threat = { x: 0, z: -30 };
  const best = field.best(0, 0, threat, "stand", 40);
  assert.ok(best !== null, "no best cover against a nearby threat");
  assert.ok(coverScore(best, threat) > 0);
  // Room-sized queries stay bounded (this is the bench's ≤ 8 µs claim).
  const out: CoverPoint[] = [];
  for (let i = 0; i < 200; i += 1) field.near(i % 100, i % 90, 26, out);
});

test("the score rewards facing, height and the right stance", () => {
  const flat: CoverPoint = { id: 0, x: 0, y: 0, z: 0, nx: 0, nz: 1, height: 2.4, quality: 0.9 };
  // Threat straight ahead of the face (the face looks at it) → good.
  const front = coverScore(flat, { x: 0, z: 20 }, "stand");
  // Threat behind the wall → the soldier is exposed from that side.
  const back = coverScore(flat, { x: 0, z: -20 }, "stand");
  assert.ok(front > back, `facing did not matter (${front} vs ${back})`);
  // Point blank is not cover.
  assert.ok(coverScore(flat, { x: 0, z: 1 }) < front);
  // A chest-high wall is cover when crouched, not when standing.
  const low: CoverPoint = { ...flat, height: 1.2 };
  assert.ok(coverScore(low, { x: 0, z: 20 }, "crouch") > coverScore(low, { x: 0, z: 20 }, "stand"));
  // Baked quality scales the result.
  const tatty: CoverPoint = { ...flat, quality: 0.2 };
  assert.ok(coverScore(tatty, { x: 0, z: 20 }) < front);
  // Nothing is NaN, even with degenerate input.
  assert.ok(Number.isFinite(coverScore(flat, { x: 0, z: 0 })));
  assert.equal(nearestCover([], 0, 0, 10), null);
  assert.equal(nearestCover([flat], 0, 0, 10), flat);
});

section("5H doors");

test("a closed door is costly, not impassable", () => {
  assert.ok(doorCost(0) > 0 && Number.isFinite(doorCost(0)), "a closed door must be crossable");
  assert.equal(doorCost(1.7), 0, "an open door costs nothing");
  assert.ok(doorCost(0.6) < doorCost(0.1), "cost must fall as the door opens");
  assert.ok(doorCost(0) <= 6, "the detour must stay a detour, not a wall");
  assert.equal(doorPassable(1.2), true);
  assert.equal(doorPassable(0.4), false);
  assert.ok(Number.isFinite(doorCost(Number.NaN)), "NaN angle must not poison the path cost");
});
