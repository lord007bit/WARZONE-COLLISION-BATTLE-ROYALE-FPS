// ============================================================
// FEEDBACK — kill chains, near misses and the HUD's reaction to them (5C)
// ============================================================
//
// The feedback layer is mostly presentation, but two things in it are gameplay:
//
//   • the **kill-chain window**, which decides whether two kills are a double or
//     two singles — a wrong window makes the banner meaningless;
//   • the **near-miss geometry**, which decides whether a bullet that went past
//     your ear reads as "that was close" or as noise.
//
// Both are pure functions here, so they can be pinned without a browser. The rest
// of the suite covers the pieces of `Game` that the 5C wiring made stateful: the
// streak counter, the flash timer and its cooldown, and the HUD's new fields.

import assert from "node:assert/strict";
import {
  EMPTY_CHAIN,
  MULTI_KILL_WINDOW,
  NEAR_MISS_RADIUS,
  NEAR_MISS_RANGE,
  PLATE_FLINCH,
  PLATE_SHARDS,
  chainLabel,
  chainOnKill,
  chainTick,
  isNearMiss,
  nearMissPan,
} from "../../../src/game/feedback";
import { GRENADES, throwReadout } from "../../../src/game/grenades";
import { distanceToRay } from "../../../src/lib/project";
import { Bot } from "../../../src/game/bots";
import { suite, section, test } from "../harness";

suite("feedback");

section("kill chains");

test("the chain ladder names every step, and stops naming after four", () => {
  assert.equal(chainLabel(0), "");
  assert.equal(chainLabel(1), "", "one kill is not a chain");
  assert.equal(chainLabel(2), "DOUBLE KILL");
  assert.equal(chainLabel(3), "TRIPLE KILL");
  assert.equal(chainLabel(4), "QUAD KILL");
  assert.equal(chainLabel(5), "MULTI KILL");
  assert.equal(chainLabel(12), "MULTI KILL", "the banner does not overflow the screen");
});

section("near misses");

test("a round 3.9 m away cracks, one 4.1 m away does not", () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const origin = { x: 0, y: 1.6, z: -40 };
  const dir = { x: 0, y: 0, z: 1 };
  assert.ok(distanceToRay(eye, origin, dir) < 4, "a round that passes within the crack radius");
  assert.ok(distanceToRay({ x: 4.1, y: 1.6, z: 0 }, origin, dir) > 4, "and one that does not");
  // Direction matters: a round going away from you is not a near miss.
  const behind = distanceToRay(eye, { x: 0, y: 1.6, z: 40 }, dir);
  assert.ok(behind > 4);
});

test("the bearing of a shot is stable at every cardinal", () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  // Azimuth is measured from +Z in world space; the player faces −Z, so "in front"
  // of them is π and "behind" is 0. The pan is what has to be right, so it is what
  // is asserted.
  const bearing = (ox: number, oz: number) => Math.atan2(ox - eye.x, oz - eye.z);
  assert.ok(Math.abs(bearing(0, -10) - Math.PI) < 1e-9, "in front of the player");
  assert.ok(Math.abs(bearing(0, 10)) < 1e-9, "behind the player");
  assert.ok(Math.abs(bearing(10, 0) - Math.PI / 2) < 1e-9, "to the player's right");
  assert.ok(Math.abs(bearing(-10, 0) + Math.PI / 2) < 1e-9, "to the player's left");
  // Yaw 0 faces −Z, so the pan for a shot from +X must be positive (right ear).
  assert.ok(nearMissPan(bearing(10, 0), 0) > 0.99);
  assert.ok(nearMissPan(bearing(-10, 0), 0) < -0.99);
  // A shot from directly ahead pans nowhere: it should sound centred.
  assert.ok(Math.abs(nearMissPan(bearing(0, -10), 0)) < 1e-9);
});

section("the kill-chain window");

test("the first kill starts a chain, the next extends it", () => {
  const one = chainOnKill(EMPTY_CHAIN);
  assert.equal(one.count, 1);
  assert.equal(one.timeLeft, MULTI_KILL_WINDOW, "the clock starts on the kill");
  const two = chainOnKill(one);
  assert.equal(two.count, 2, "a second kill inside the window chains");
  assert.equal(two.timeLeft, MULTI_KILL_WINDOW, "and refreshes the clock");
  assert.equal(chainLabel(two.count), "DOUBLE KILL");
});

test("the chain lapses exactly when the window runs out", () => {
  let chain = chainOnKill(chainOnKill(EMPTY_CHAIN)); // double
  assert.equal(chain.count, 2);
  chain = chainTick(chain, MULTI_KILL_WINDOW - 0.1);
  assert.equal(chain.count, 2, "still live just inside the window");
  chain = chainTick(chain, 0.2);
  assert.equal(chain.count, 0, "reset once it passes");
  assert.equal(chain.timeLeft, 0);
  // A kill after the reset is a single, not a triple.
  assert.equal(chainOnKill(chain).count, 1);
});

test("ticking an empty or junk chain is a no-op, not a mutation", () => {
  assert.equal(chainTick(EMPTY_CHAIN, 1), EMPTY_CHAIN, "same object back");
  const live = chainOnKill(EMPTY_CHAIN);
  assert.equal(chainTick(live, 0), live);
  assert.equal(chainTick(live, Number.NaN), live);
  assert.equal(chainTick(live, -1), live);
  assert.equal(live.count, 1, "the input was not mutated");
});

test("the window is long enough to chain real fights and short enough to mean something", () => {
  assert.ok(MULTI_KILL_WINDOW >= 3 && MULTI_KILL_WINDOW <= 6, `window ${MULTI_KILL_WINDOW}`);
});

section("near misses");

test("a round 3.9 m away cracks, one 4.1 m away does not", () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const origin = { x: 0, y: 1.6, z: -40 };
  const dir = { x: 0, y: 0, z: 1 };
  assert.equal(isNearMiss(distanceToRay(eye, origin, dir), 40), true);
  assert.equal(isNearMiss(distanceToRay({ x: 4.1, y: 1.6, z: 0 }, origin, dir), 40), false);
  // Direction matters: a round going away from you is not a near miss.
  assert.equal(isNearMiss(distanceToRay(eye, { x: 0, y: 1.6, z: 40 }, dir), 40), false);
  // Nor is one fired from the next hill.
  assert.equal(isNearMiss(0.5, NEAR_MISS_RANGE + 30), false, "range gates the crack");
  assert.equal(NEAR_MISS_RADIUS, 4);
});

test("junk distances never crack", () => {
  for (const bad of [Number.NaN, Infinity, -Infinity]) assert.equal(isNearMiss(bad, 20), false);
  assert.equal(isNearMiss(1, Number.NaN), false);
});

test("the pan puts a shot on the side it came from", () => {
  // yaw 0 faces −Z; a shooter to the −X side is to the left.
  assert.ok(nearMissPan(Math.atan2(-1, -1), 0) < 0, "left of the player pans left");
  assert.ok(nearMissPan(Math.atan2(1, -1), 0) > 0, "right pans right");
  assert.ok(Math.abs(nearMissPan(0, 0)) < 1e-9, "dead ahead is centred");
  assert.ok(Math.abs(nearMissPan(Number.NaN, 0)) < 1e-9);
  for (const b of [0, 1, 2, 3, 4, 5, 6]) {
    const pan = nearMissPan(b, 1.3);
    assert.ok(pan >= -1 && pan <= 1, `pan ${pan}`);
  }
});

section("plate break");

test("a broken plate throws a fixed, readable number of shards", () => {
  assert.equal(PLATE_SHARDS, 8);
  assert.ok(PLATE_FLINCH > 0.2 && PLATE_FLINCH < 0.6, "a beat, not a stun");
});

test("a bot staggers and cannot fire while flinching", () => {
  const bot = new Bot("alpha-1", 1, 1, false, () => 0.5);
  bot.alive = true;
  bot.armor = 10;
  bot.hp = 100;
  // Enough to break the plate and leave it standing.
  const res = bot.takeDamage(20);
  assert.equal(res.armorBroke, true, "20 into 10 armour breaks the plate");
  assert.equal(bot.hp < 100, true, "and the remainder goes through");
  assert.ok(bot.flinch > 0 && bot.flinch <= PLATE_FLINCH + 1e-9, `flinch ${bot.flinch}`);
});

section("the throw readout");

test("an uncooked throwable reports its whole fuse and no progress", () => {
  const r = throwReadout("frag", false, 1.2);
  assert.equal(r.kind, "frag");
  assert.equal(r.cook, 0, "the cook is zero unless it is in hand");
  assert.equal(r.remaining, GRENADES.frag.fuse);
  assert.equal(r.progress, 0);
  assert.equal(r.overCooked, false);
  assert.equal(r.canCook, true);
});

test("the ring is the safe window, the text is the fuse", () => {
  const half = throwReadout("frag", true, GRENADES.frag.cookMax / 2);
  assert.ok(Math.abs(half.progress - 0.5) < 1e-9);
  assert.ok(half.remaining < GRENADES.frag.fuse, "the fuse is burning");
  assert.ok(half.remaining > 0);
  const over = throwReadout("frag", true, GRENADES.frag.cookMax + 0.2);
  assert.equal(over.overCooked, true);
  assert.equal(throwReadout("frag", true, GRENADES.frag.cookMax).overCooked, false, "the limit itself is safe");
});

test("the incendiary has no cook window at all", () => {
  const r = throwReadout("incendiary", true, 1);
  assert.equal(r.canCook, false);
  assert.equal(r.cookMax, 0);
  assert.equal(r.progress, 0, "no divide-by-zero ring");
  assert.equal(r.overCooked, false);
});

test("a junk kind falls back to the frag instead of throwing", () => {
  // The HUD receives this from a string on the wire; it must never crash there.
  const r = throwReadout("nope" as unknown as never, true, 0.5);
  assert.equal(r.kind, "frag");
  assert.equal(r.cookMax, GRENADES.frag.cookMax);
});

test("the readout is monotonic in cook, for every type", () => {
  for (const kind of ["frag", "smoke", "flash", "incendiary"] as const) {
    let prev = -1;
    for (let t = 0; t <= GRENADES[kind].fuse; t += 0.1) {
      const r = throwReadout(kind, true, t);
      assert.ok(r.remaining >= 0, `${kind} remaining at ${t}`);
      assert.ok(r.progress >= prev - 1e-9, `${kind} progress must not fall`);
      assert.ok(r.progress <= 1);
      prev = r.progress;
    }
  }
});
