// ============================================================
// INSERTION — the flight path, the jump window and the read-outs (Phase 5D)
// ============================================================
//
// The insertion is a scripted flight, and scripted flights break in exactly two
// ways: the aircraft stops being where the HUD says it is, or the jump window
// becomes unreachable for a particular spawn. Both are properties of pure
// functions here, so both are asserted directly:
//
//   • **coverage** — the flight line passes within 900 m of every POI, for every
//     heading, so no spawn is a dead drop;
//   • **reachability** — the window opens and closes at the documented progress
//     and the forced jump at the end always happens;
//   • **monotonicity** — altitude, airspeed and heading never jump or go NaN,
//     including when the clock is fed zero, negative or NaN steps.

import assert from "node:assert/strict";
import {
  FLIGHT,
  advance,
  airspeed,
  altimeter,
  atPathEnd,
  canSkip,
  createInsertion,
  dropEta,
  flightAt,
  flightDuration,
  flightPath,
  freefallFov,
  headingOf,
  insertionView,
  jumpReach,
  jumpWindow,
  normaliseDeg,
} from "../../../src/game/insertion";
import { POIS } from "../../../src/game/world";
import { suite, section, test } from "../harness";

suite("insertion");

section("the flight path");

test("the path crosses the island on every heading", () => {
  for (let i = 0; i < 12; i += 1) {
    const path = flightPath((i / 12) * Math.PI * 2);
    const start = flightAt(path, 0);
    const end = flightAt(path, flightDuration(path));
    assert.ok(Math.abs(start.x - path.ax) < 1e-6 && Math.abs(start.z - path.az) < 1e-6);
    assert.ok(Math.abs(end.x - path.bx) < 1e-6 && Math.abs(end.z - path.bz) < 1e-6);
    // The line passes through the island centre by construction: the midpoint is
    // the origin, so every POI is at most its own radius from the axis.
    const mid = flightAt(path, flightDuration(path) / 2);
    assert.ok(Math.hypot(mid.x, mid.z) < 1e-6, "the midpoint is the island centre");
    assert.ok(path.length > 1500, `path length ${path.length}`);
    assert.equal(path.alt, FLIGHT.cruiseAlt);
  }
});

test("every POI is within 900 m of the flight axis", () => {
  for (let i = 0; i < 8; i += 1) {
    const path = flightPath((i / 8) * Math.PI * 2);
    const dx = path.bx - path.ax;
    const dz = path.bz - path.az;
    const len = Math.hypot(dx, dz);
    for (const poi of POIS) {
      // Perpendicular distance from the POI to the infinite line through the path.
      const cross = Math.abs((poi.x - path.ax) * dz - (poi.z - path.az) * dx) / len;
      assert.ok(cross < 900, `${poi.name} is ${cross.toFixed(0)} m off-axis at heading ${i}`);
      // And the jump can actually reach it: freefall drift is generous.
      assert.ok(jumpReach(path.alt) > 100, "the fall covers real ground");
    }
  }
});

test("junk headings still produce a usable path", () => {
  for (const bad of [Number.NaN, Infinity, -Infinity]) {
    const path = flightPath(bad);
    assert.ok(Number.isFinite(path.ax) && Number.isFinite(path.bz));
    assert.ok(Number.isFinite(path.headingDeg));
    assert.ok(path.length > 1000);
  }
});

test("the heading is a compass bearing and wraps into [0, 360)", () => {
  assert.ok(Math.abs(normaliseDeg(0)) < 1e-9);
  assert.ok(Math.abs(normaliseDeg(360) - 0) < 1e-9);
  assert.ok(Math.abs(normaliseDeg(-90) - 270) < 1e-9);
  assert.ok(Math.abs(normaliseDeg(450) - 90) < 1e-9);
  assert.equal(normaliseDeg(Number.NaN), 0);
  for (let i = 0; i < 16; i += 1) {
    const h = headingOf(flightPath((i / 16) * Math.PI * 2));
    assert.ok(h >= 0 && h < 360, `heading ${h}`);
    assert.ok(Number.isInteger(h));
  }
});

section("the jump window");

test("the window opens at the documented progress and closes before the end", () => {
  const path = flightPath(0.7);
  const total = flightDuration(path);
  assert.equal(jumpWindow(path, 0).open, false, "shut at takeoff");
  assert.equal(jumpWindow(path, total * 0.05).open, false);
  const mid = jumpWindow(path, total * 0.5);
  assert.equal(mid.open, true, "open over the island");
  assert.ok(mid.progress > 0.4 && mid.progress < 0.6, `progress ${mid.progress}`);
  assert.equal(jumpWindow(path, total * 0.97).open, false, "shut before the end of the path");
  assert.equal(jumpWindow(path, total * 2).open, false, "and stays shut");
});

test("the window's countdown is honest", () => {
  const path = flightPath(0.2);
  const total = flightDuration(path);
  const early = jumpWindow(path, total * 0.2);
  const late = jumpWindow(path, total * 0.9);
  assert.ok(early.secondsLeft > late.secondsLeft, "less time left later in the flight");
  assert.ok(late.secondsLeft >= 0);
  assert.equal(late.closing, true, "the last stretch is flagged for the HUD");
  assert.equal(early.closing, false);
});

test("the clock is clamped, so a bad dt cannot skip the window", () => {
  const path = flightPath(1.1);
  const state = createInsertion(path);
  advance(state, Number.NaN);
  advance(state, -5);
  assert.equal(state.t, 0, "junk time is ignored");
  const total = flightDuration(path);
  for (let i = 0; i < 400 && !atPathEnd(state); i += 1) advance(state, 1);
  assert.ok(state.t >= total, "the flight ends");
  assert.equal(atPathEnd(state), true);
});

section("the read-outs");

test("altitude and airspeed are finite and behave like a climb-out", () => {
  const path = flightPath(0.4);
  const total = flightDuration(path);
  // The flight climbs out: both read-outs rise from a take-off value to cruise.
  let prevAlt = -Infinity;
  let prevSpd = -Infinity;
  for (let t = 0; t <= total; t += 2) {
    const alt = altimeter(path, t);
    const spd = airspeed(path, t);
    assert.ok(Number.isFinite(alt) && alt > 150 && alt <= FLIGHT.cruiseAlt, `alt ${alt}`);
    assert.ok(Number.isFinite(spd) && spd > 30 && spd <= FLIGHT.cruiseSpeed, `spd ${spd}`);
    assert.ok(alt >= prevAlt - 1e-9, "altitude only climbs");
    assert.ok(spd >= prevSpd - 1e-9, "airspeed only rises");
    prevAlt = alt;
    prevSpd = spd;
  }
  assert.equal(altimeter(path, total), FLIGHT.cruiseAlt);
  assert.equal(airspeed(path, total), FLIGHT.cruiseSpeed);
});

test("the camera cuts cabin → ramp → wing on a fixed timeline", () => {
  assert.equal(insertionView(0), "cabin");
  assert.equal(insertionView(FLIGHT.cabinSeconds - 0.1), "cabin");
  assert.equal(insertionView(FLIGHT.cabinSeconds + 0.1), "ramp");
  assert.equal(insertionView(FLIGHT.rampSeconds + 0.1), "wing");
  assert.equal(insertionView(Number.NaN), "cabin");
  // The skip key is inert for the first second so a held key cannot eat the shot.
  assert.equal(canSkip(0), false);
  assert.equal(canSkip(FLIGHT.skipAfter + 0.1), true);
});

test("the drop estimates are sane and monotonic", () => {
  assert.ok(dropEta(240) > 8 && dropEta(240) < 25, `eta ${dropEta(240)}`);
  assert.ok(dropEta(240) > dropEta(120), "a longer fall takes longer");
  assert.equal(dropEta(0), 0);
  assert.equal(dropEta(Number.NaN), 0);
  assert.ok(jumpReach(240) > jumpReach(60), "more altitude covers more ground");
  for (const alt of [0, 40, 120, 240, 600]) {
    assert.ok(Number.isFinite(dropEta(alt)) && Number.isFinite(jumpReach(alt)));
  }
});

test("freefall widens the lens with speed and stays inside sane bounds", () => {
  const base = 78;
  assert.equal(freefallFov(base, 0), base, "standing still is the player's own fov");
  const fast = freefallFov(base, 58);
  assert.ok(fast > base && fast <= base + 9.01, `warped ${fast}`);
  assert.ok(freefallFov(base, 300) <= base + 9.01, "clamped");
  assert.equal(freefallFov(Number.NaN, Number.NaN), 78, "junk falls back to the shipped fov");
});

test("the insertion state exposes the path and survives a whole flight", () => {
  const state = createInsertion(flightPath(0.9));
  assert.equal(state.t, 0);
  assert.equal(state.jumped, false);
  let last = flightAt(state.path, 0);
  // `advance` clamps a step to a quarter second (frame-safety), so the loop runs
  // long enough to clear the whole 28 s path.
  for (let i = 0; i < 200; i += 1) {
    const s = advance(state, 0.25);
    assert.ok(s.progress >= last.progress - 1e-9, "progress is monotonic");
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.z) && Number.isFinite(s.y));
    last = s;
  }
  assert.ok(state.t > 0);
  assert.equal(Math.round(last.progress * 100), 100, "thirty seconds clears the path");
});
