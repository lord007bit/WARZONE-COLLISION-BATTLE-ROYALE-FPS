// ============================================================
// ZONE — the seven-phase collapsing safe area
// ============================================================
//
// The zone drives the whole match clock, so its ladder (wait/shrink times,
// radius multipliers and damage per second) is pinned here. The ring is a real
// `THREE` object but needs no renderer, which is why this runs head-lessly.

import assert from "node:assert/strict";
import * as THREE from "three";
import { Zone } from "../../../src/game/zone";
import { mulberry32 } from "../../../src/game/utils";
import { suite, section, test } from "../harness";

suite("zone");

const PHASE_COUNT = 7;
/** wait + shrink per phase, straight from the design table. */
const PHASE_SECONDS = [100, 70, 58, 48, 40, 33, 26];
const DPS_LADDER = [1, 2, 4, 8, 13, 20, 30];

function makeZone(): { zone: Zone; scene: THREE.Scene } {
  const scene = new THREE.Scene();
  return { zone: new Zone(scene, mulberry32(2024)), scene };
}

function tick(zone: Zone, seconds: number, step = 0.05): void {
  const iterations = Math.round(seconds / step);
  for (let i = 0; i < iterations; i++) zone.update(step);
}

section("initial state");

test("a fresh zone waits on a 720 m ring with phase-1 damage", () => {
  const { zone, scene } = makeZone();
  assert.equal(zone.phase, 0);
  assert.equal(zone.state, "waiting");
  assert.equal(zone.radius, 720);
  assert.equal(zone.active, true);
  assert.equal(zone.dps(), 1);
  assert.deepEqual(zone.timeLabel(), { state: "waiting", t: 55 });
  assert.ok(scene.children.includes(zone.wall), "the wall is added to the scene");
});

test("the first shrink target is a legitimate smaller circle", () => {
  const { zone } = makeZone();
  assert.ok(zone.toRadius < zone.radius, "the ring must get smaller");
  assert.ok(zone.toRadius >= 3);
  // The next centre may drift, but never further than the ring allows and
  // never outside the world bounds.
  const drift = zone.toCenter.distanceTo(zone.center);
  assert.ok(drift <= (zone.radius - zone.toRadius) * 0.55 + 1e-6, `drift ${drift} too large`);
  assert.ok(Math.abs(zone.toCenter.x) <= 350 && Math.abs(zone.toCenter.y) <= 350);
});

section("phase transitions");

test("waiting → shrinking fires `started` exactly once", () => {
  const { zone } = makeZone();
  let starts = 0;
  const iterations = Math.round(54 / 0.05);
  for (let i = 0; i < iterations; i++) {
    if (zone.update(0.05).started) starts += 1;
  }
  assert.equal(zone.state, "waiting", "54 s is not yet 55 s");
  assert.equal(starts, 0);

  const transition = zone.update(1.1);
  assert.equal(transition.started, true);
  assert.equal(zone.state, "shrinking");
  assert.equal(starts + 1, 1);
  assert.equal(zone.timeLabel().state, "shrinking");
});

test("the ring only ever shrinks while it shrinks", () => {
  const { zone } = makeZone();
  tick(zone, 56); // through the first wait, into the shrink
  let previous = zone.radius;
  let closings = 0;
  for (let i = 0; i < Math.round(46 / 0.05); i++) {
    const result = zone.update(0.05);
    if (result.closed) closings += 1;
    assert.ok(zone.radius <= previous + 1e-9, `radius grew: ${previous} → ${zone.radius}`);
    previous = zone.radius;
  }
  assert.equal(closings, 1, "one phase closes per shrink");
  assert.equal(zone.phase, 1);
  assert.equal(zone.state, "waiting");
  assert.equal(zone.dps(), 2);
});

test("all seven phases run out, then the zone is done at 2 m", () => {
  const { zone } = makeZone();
  const total = PHASE_SECONDS.reduce((a, b) => a + b, 0);
  const seen: number[] = [];
  let closings = 0;
  const step = 0.05;
  for (let t = 0; t < total + 10; t += step) {
    const before = zone.phase;
    const result = zone.update(step);
    if (result.closed) closings += 1;
    if (zone.phase !== before) seen.push(zone.dps());
  }
  assert.equal(closings, PHASE_COUNT, `expected ${PHASE_COUNT} closures, saw ${closings}`);
  assert.equal(zone.state, "done");
  assert.equal(zone.radius, 2);
  // Each closure promotes the zone to the next phase, so the *observed* damage
  // ladder is phases 1..6 plus the final closure, which keeps the top value.
  assert.deepEqual(seen.slice(0, PHASE_COUNT - 1), DPS_LADDER.slice(1), "damage escalates phase by phase");
  assert.equal(seen.length, PHASE_COUNT, "one promotion per closure");
  assert.equal(zone.dps(), DPS_LADDER[PHASE_COUNT - 1], "final phase keeps the top dps");
});

test("an inactive zone freezes completely", () => {
  const { zone } = makeZone();
  zone.active = false;
  const before = { radius: zone.radius, timer: zone.timer, phase: zone.phase };
  tick(zone, 120);
  assert.deepEqual({ radius: zone.radius, timer: zone.timer, phase: zone.phase }, before);
  assert.equal(zone.state, "waiting");
});

test("reset() restores the opening ring", () => {
  const { zone } = makeZone();
  tick(zone, 130);
  assert.notEqual(zone.radius, 720);
  zone.reset();
  assert.equal(zone.radius, 720);
  assert.equal(zone.phase, 0);
  assert.equal(zone.state, "waiting");
  assert.equal(zone.timer, 55);
  assert.equal(zone.active, true);
  assert.equal(zone.dps(), 1);
});

section("geometry queries");

test("isOutside and distToEdge agree with the circle", () => {
  const { zone } = makeZone();
  assert.equal(zone.isOutside(0, 0), false);
  assert.equal(zone.isOutside(719, 0), false);
  assert.equal(zone.isOutside(721, 0), true);
  assert.ok(Math.abs(zone.distToEdge(0, 0) - 720) < 1e-6);
  assert.ok(zone.distToEdge(721, 0) < 0);
  // Both must follow the centre after a shrink, not the world origin.
  tick(zone, 60);
  const { x, y } = zone.center;
  assert.equal(zone.isOutside(x, y), false);
  assert.ok(zone.distToEdge(x, y) > 0);
});

test("the wall visual tracks radius and centre", () => {
  const { zone } = makeZone();
  tick(zone, 70);
  assert.ok(Math.abs(zone.wall.scale.x - zone.radius) < 1e-6);
  assert.ok(Math.abs(zone.wall.scale.z - zone.radius) < 1e-6);
  assert.equal(zone.wall.position.x, zone.center.x);
  assert.equal(zone.wall.position.z, zone.center.y);
  assert.ok(zone.wallMat.opacity > 0 && zone.wallMat.opacity < 0.2, "the pulse stays subtle");
});
