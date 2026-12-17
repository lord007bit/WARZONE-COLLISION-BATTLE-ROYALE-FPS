// ============================================================
// SMOKE LOS — does the cloud actually hide you? (Phase 5C)
// ============================================================
//
// A smoke grenade that only *looks* like smoke is worse than no smoke at all:
// the player trusts it and dies. The acceptance criterion in the plan is a
// property test — 2 000 sampled rays through a live cloud, at least 95 % of them
// blocked — and that is what this suite runs, plus the cases where smoke must
// NOT block:
//
//   • a ray that grazes the outermost shell of the cloud;
//   • a ray that passes beside it entirely;
//   • a ray shorter than the cloud (spawned inside it, aiming out).
//
// It also pins the pool: 200 throws in a match must not grow the field.

import assert from "node:assert/strict";
import { SMOKE, SmokeField, type Vec3Like } from "../../../src/game/smoke";
import { suite, section, test } from "../harness";

suite("smoke-los");

const at = (x: number, y: number, z: number): Vec3Like => ({ x, y, z });

section("the field and its pool");

test("a fresh field is empty and preallocated", () => {
  const f = new SmokeField();
  assert.equal(f.live, 0);
  assert.equal(f.volumes.length, SMOKE.maxVolumes, "the pool exists before the first grenade");
  for (const v of f.volumes) assert.equal(v.alive, false);
});

test("200 throws never grow the pool", () => {
  const f = new SmokeField();
  for (let i = 0; i < 200; i += 1) {
    f.spawn(i % 50, 0, (i * 7) % 50);
    f.update(0.1);
  }
  assert.equal(f.volumes.length, SMOKE.maxVolumes, "the array is fixed");
  assert.ok(f.live > 0 && f.live <= SMOKE.maxVolumes);
});

test("volumes live their full life, fade and die on schedule", () => {
  const f = new SmokeField();
  const v = f.spawn(0, 0, 0);
  assert.ok(v);
  if (!v) return;
  f.update(SMOKE.fullSeconds / 2);
  assert.equal(f.live, 1);
  assert.equal(v.density, 1, "full density for the first phase");

  f.update(SMOKE.fullSeconds / 2 + 0.5);
  assert.ok(v.density > 0.5 && v.density < 1, "fading in the second phase");

  f.update(SMOKE.fadeSeconds);
  assert.equal(f.live, 0, "the cloud is gone after its life");
  f.clear();
  assert.equal(f.live, 0);
});

test("update ignores junk dt and the field survives a long pause", () => {
  const f = new SmokeField();
  f.spawn(0, 0, 0);
  f.update(Number.NaN);
  f.update(-1);
  f.update(0);
  assert.equal(f.live, 1, "a bad frame must not delete the smoke");
});

section("occlusion");

test("a ray through the middle of the cloud is blocked", () => {
  const f = new SmokeField();
  f.spawn(0, 1.5, 0, 5.2);
  f.update(1.5);
  assert.equal(f.blocks(at(-40, 1.6, 0), at(40, 1.6, 0)), true);
  assert.equal(f.blocks(at(0, 1.5, -40), at(0, 1.5, 40)), true);
  assert.equal(f.blocks(at(-30, 1.5, -30), at(30, 1.5, 30)), true);
});

test("a ray that passes beside or grazes the cloud is not blocked", () => {
  const f = new SmokeField();
  f.spawn(0, 1.5, 0, 5);
  f.update(1.5);
  // Beside it entirely.
  assert.equal(f.blocks(at(-40, 1.6, 9), at(40, 1.6, 9)), false, "9 m off-axis is clear");
  // Grazes the outer 2 % of the radius: a chord far below `chordForBlock`.
  assert.equal(f.blocks(at(-40, 1.6, 4.97), at(40, 1.6, 4.97)), false, "a graze does not blind");
  // Above it.
  assert.equal(f.blocks(at(-40, 8, 0), at(40, 8, 0)), false, "over the top is clear");
});

test("property: ≥ 95 % of rays through a live cloud are blocked", () => {
  const f = new SmokeField();
  f.spawn(0, 2, 0, SMOKE.radius);
  f.update(2); // settled, full density
  const center = at(0, 2, 0);
  let blocked = 0;
  const rays = 2000;
  // Deterministic pseudo-random sampling: a fixed LCG, so a failure is
  // reproducible instead of "sometimes red".
  let seed = 0x2f6e2b1;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < rays; i += 1) {
    // Two points on a sphere shell around the cloud, 30–60 m out.
    const theta = next() * Math.PI * 2;
    const phi = Math.acos(2 * next() - 1);
    const a: Vec3Like = {
      x: center.x + Math.sin(phi) * Math.cos(theta) * 45,
      y: center.y + Math.cos(phi) * 20,
      z: center.z + Math.sin(phi) * Math.sin(theta) * 45,
    };
    // The far end is the mirrored point, so the ray always crosses near the core.
    const b: Vec3Like = { x: 2 * center.x - a.x, y: 2 * center.y - a.y, z: 2 * center.z - a.z };
    if (f.blocks(a, b)) blocked += 1;
  }
  const ratio = blocked / rays;
  assert.ok(ratio >= 0.95, `only ${(ratio * 100).toFixed(1)} % of ${rays} rays were blocked`);
});

test("obscuration rises as you look into the cloud", () => {
  const f = new SmokeField();
  f.spawn(0, 2, 0, SMOKE.radius);
  f.update(2);
  const eye = at(-12, 2, 0);
  const through = f.obscuration(eye, at(12, 2, 0));
  const graze = f.obscuration(eye, at(-12, 8, 40));
  const away = f.obscuration(eye, at(-40, 2, 0));
  assert.ok(through > graze, "the core obscures more than a graze");
  assert.ok(graze >= 0);
  assert.equal(away, 0, "looking away from the cloud shows nothing");
  assert.ok(through <= 1);
});

test("two clouds do not stack into a 2.0 obscuration", () => {
  const f = new SmokeField();
  f.spawn(-4, 2, 0);
  f.spawn(4, 2, 0);
  f.update(2);
  const o = f.obscuration(at(-30, 2, 0), at(30, 2, 0));
  assert.ok(o <= 1, `obscuration ${o} must stay a fraction`);
});

test("a ray shorter than the cloud is still handled", () => {
  const f = new SmokeField();
  f.spawn(0, 1.5, 0, 6);
  f.update(2);
  // Both ends inside the cloud: a short chord, but you still cannot see through
  // the smoke you are standing in.
  assert.equal(f.blocks(at(-1, 1.5, 0), at(1, 1.5, 0)), true);
  // Degenerate segment: nothing to march, no crash — and still blocked, because
  // the point is inside the volume.
  assert.equal(f.blocks(at(0, 1.5, 0), at(0, 1.5, 0)), true);
  // ...but a point outside it with no chord is clear.
  assert.equal(f.blocks(at(20, 1.5, 0), at(20, 1.5, 0)), false);
});

test("clearing the field restores full sight", () => {
  const f = new SmokeField();
  f.spawn(0, 1.5, 0);
  f.update(1);
  assert.equal(f.blocks(at(-20, 1.6, 0), at(20, 1.6, 0)), true);
  f.clear();
  assert.equal(f.blocks(at(-20, 1.6, 0), at(20, 1.6, 0)), false);
  assert.equal(f.obscuration(at(-20, 1.6, 0), at(20, 1.6, 0)), 0);
});
