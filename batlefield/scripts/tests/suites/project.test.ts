// ============================================================
// PROJECTION — world → screen for DOM-space HUD elements (Phase 5C)
// ============================================================
//
// Damage numbers and the landing marker are DOM nodes, so their placement has to
// agree with the renderer or the HUD lies about where the bullet went. This is
// the pure maths under that, checked against known geometry:
//
//   • the aim point lands dead centre at any aspect;
//   • the right of the view is +x on screen, the top is −y;
//   • depth falls out of the maths (a distant point projects closer to centre);
//   • points behind the camera are marked invisible rather than mirrored;
//   • scoping in widens the projection the way a narrower FOV should.

import assert from "node:assert/strict";
import { REFERENCE_METRES, distanceToRay, normalise, projectPoint, stackOffset, type ViewFrame } from "../../../src/lib/project";
import { suite, section, test } from "../harness";

suite("project");

const VIEW = { width: 1600, height: 900 };

function frame(over: Partial<ViewFrame> = {}): ViewFrame {
  return {
    position: { x: 0, y: 1.7, z: 0 },
    forward: { x: 0, y: 0, z: -1 },
    right: { x: 1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 },
    fovDeg: 75,
    aspect: VIEW.width / VIEW.height,
    ...over,
  };
}

section("the centre and the axes");

test("a point straight ahead projects to the centre of the viewport", () => {
  const p = projectPoint({ x: 0, y: 1.7, z: -20 }, frame(), VIEW);
  assert.ok(Math.abs(p.x - 800) < 1e-6, `x ${p.x}`);
  assert.ok(Math.abs(p.y - 450) < 1e-6, `y ${p.y}`);
  assert.equal(p.visible, true);
  assert.equal(p.onScreen, true);
  assert.ok(Math.abs(p.depth - 20) < 1e-6);
});

test("right is +x and up is −y", () => {
  const right = projectPoint({ x: 5, y: 1.7, z: -20 }, frame(), VIEW);
  assert.ok(right.x > 800, "a point to the right draws to the right");
  const up = projectPoint({ x: 0, y: 6.7, z: -20 }, frame(), VIEW);
  assert.ok(up.y < 450, "a point above draws above (screen y grows down)");
});

test("depth shrinks the offset from centre", () => {
  const near = projectPoint({ x: 5, y: 1.7, z: -8 }, frame(), VIEW);
  const far = projectPoint({ x: 5, y: 1.7, z: -40 }, frame(), VIEW);
  assert.ok(near.x - 800 > far.x - 800, "the same world offset is smaller far away");
});

section("behind the camera");

test("a point behind the camera is invisible, not mirrored", () => {
  const behind = projectPoint({ x: 0, y: 1.7, z: 10 }, frame(), VIEW);
  assert.equal(behind.visible, false);
  assert.equal(behind.onScreen, false);
  assert.equal(behind.scale, 0);
  // Mirrored projection would put it at the centre too; the flag is what saves us.
  const side = projectPoint({ x: 30, y: 1.7, z: 10 }, frame(), VIEW);
  assert.equal(side.visible, false);
});

test("a point at the eye is not usable", () => {
  const p = projectPoint({ x: 0, y: 1.7, z: 0 }, frame(), VIEW);
  assert.equal(p.visible, false);
});

section("aspect and field of view");

test("the same point moves out as the aspect widens", () => {
  const wide = projectPoint({ x: 4, y: 1.7, z: -20 }, frame({ aspect: 21 / 9 }), { width: 2100, height: 900 });
  const narrow = projectPoint({ x: 4, y: 1.7, z: -20 }, frame({ aspect: 4 / 3 }), { width: 1200, height: 900 });
  assert.ok(wide.x > narrow.x, "horizontal FOV is derived from the vertical one and the aspect");
});

test("scoping in pushes points outward", () => {
  const hip = projectPoint({ x: 3, y: 3, z: -20 }, frame({ fovDeg: 75 }), VIEW);
  const scoped = projectPoint({ x: 3, y: 3, z: -20 }, frame({ fovDeg: 20 }), VIEW);
  assert.ok(scoped.x - 800 > hip.x - 800, "a narrow FOV magnifies the same offset");
});

test("off-screen points are projected but flagged", () => {
  const p = projectPoint({ x: 400, y: 1.7, z: -20 }, frame(), VIEW);
  assert.equal(p.visible, true, "projection still succeeds");
  assert.equal(p.onScreen, false, "but the HUD must not draw it");
});

test("junk fov and aspect fall back instead of producing NaN", () => {
  const p = projectPoint({ x: 1, y: 1.7, z: -10 }, frame({ fovDeg: 0, aspect: 0 }), VIEW);
  for (const n of [p.x, p.y, p.depth, p.scale]) assert.ok(Number.isFinite(n), `finite ${n}`);
  const zeroClip = projectPoint({ x: 1, y: 1.7, z: -10 }, frame(), { width: 0, height: 0 });
  assert.ok(Number.isFinite(zeroClip.x) && Number.isFinite(zeroClip.y));
});

section("stacking and helpers");

test("stackOffset separates coincident numbers deterministically", () => {
  const a = stackOffset(1, 0);
  const b = stackOffset(1, 1);
  const c = stackOffset(2, 1);
  assert.notEqual(a.x, b.x);
  assert.notEqual(b.x, c.x, "the slot matters as well as the node id");
  // Deterministic: same inputs, same answer, forever.
  assert.deepEqual(stackOffset(1, 1), b);
  // Bounded: a busy slot never throws a number off the screen.
  assert.ok(Math.abs(a.x) < 80 && Math.abs(a.y) < 80);
});

test("normalise gives the direction between two points", () => {
  const n = normalise({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 10 });
  for (const v of [n.x, n.y, n.z]) assert.ok(Number.isFinite(v));
  assert.ok(Math.abs(n.z + 1) < 1e-9, "points down −Z, from the source toward the target");
  const unit = normalise({ x: 3, y: 0, z: 4 }, { x: 0, y: 0, z: 0 });
  assert.ok(Math.abs(unit.x - 0.6) < 1e-9 && Math.abs(unit.z - 0.8) < 1e-9);
  // Coincident points cannot produce a direction; the zero vector is the answer.
  const same = normalise({ x: 1, y: 2, z: 3 }, { x: 1, y: 2, z: 3 });
  assert.deepEqual({ x: same.x, y: same.y, z: same.z }, { x: 0, y: 0, z: 0 });
});

test("distanceToRay measures the perpendicular miss", () => {
  const origin = { x: 0, y: 0, z: 0 };
  const dir = { x: 0, y: 0, z: -1 };
  assert.ok(Math.abs(distanceToRay({ x: 0, y: 0, z: -10 }, origin, dir)) < 1e-9, "on the ray");
  assert.ok(Math.abs(distanceToRay({ x: 3, y: 0, z: -10 }, origin, dir) - 3) < 1e-9, "3 m to the side");
  assert.ok(Math.abs(distanceToRay({ x: 0, y: 2, z: -10 }, origin, dir) - 2) < 1e-9, "2 m above");
  // Behind the origin: the ray is a half-line, so the miss is the distance back.
  assert.ok(distanceToRay({ x: 0, y: 0, z: 5 }, origin, dir) >= 5 - 1e-9, "behind the muzzle");
});

test("the reference distance is the scale anchor", () => {
  assert.ok(REFERENCE_METRES > 0);
  const p = projectPoint({ x: 0, y: 1.7, z: -REFERENCE_METRES }, frame(), VIEW);
  assert.ok(Math.abs(p.scale - 1) < 1e-6, "one scale unit at the reference distance");
  const far = projectPoint({ x: 0, y: 1.7, z: -REFERENCE_METRES * 4 }, frame(), VIEW);
  assert.ok(far.scale < p.scale && far.scale >= 0.35, "scale shrinks but clamps");
});
