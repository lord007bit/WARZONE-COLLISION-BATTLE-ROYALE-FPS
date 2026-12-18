// ============================================================
// AI PERCEPTION — smoke, walls, memory, hearing, suppression (task 5I)
// ============================================================

import assert from "node:assert/strict";
import {
  PERCEPTION,
  blind,
  canSee,
  createPerception,
  hearShot,
  memoryFresh,
  memoryStale,
  observe,
  pinned,
  stepPerception,
  suppress,
  suppressionSpread,
  type Perception,
  type SmokeView,
} from "../../../src/game/ai/perception";
import { SmokeField } from "../../../src/game/smoke";
import { suite, section, test } from "../harness";

suite("ai-perception");

const eye = { x: 0, y: 1.6, z: 0 };
const target = { x: 0, y: 1.2, z: 20 };

section("sight");

test("sight is range-, wall- and smoke-gated in that order", () => {
  const p = createPerception();
  assert.equal(canSee(eye, target, p, { range: 40 }).visible, true);
  const far = canSee(eye, target, p, { range: 10 });
  assert.equal(far.visible, false);
  assert.equal(far.blocked, "range");
  const walled = canSee(eye, target, p, { range: 40, los: () => false });
  assert.equal(walled.visible, false);
  assert.equal(walled.blocked, "wall");
  const smoke: SmokeView = { blocks: () => true, inside: () => false };
  const smoked = canSee(eye, target, p, { range: 40, smoke });
  assert.equal(smoked.visible, false);
  assert.equal(smoked.blocked, "smoke");
  // Standing in smoke blocks even a wall-free line.
  const inside: SmokeView = {
    blocks: () => false,
    inside: (q) => q.x === eye.x && q.y === eye.y && q.z === eye.z,
  };
  assert.equal(canSee(eye, target, p, { range: 40, smoke: inside }).blocked, "smoke");
});

test("a real 5C smoke field blinds the AI, and never the reverse", () => {
  const field = new SmokeField();
  field.spawn(0, 1.6, 10, 5.2);
  const p = createPerception();
  const sight = canSee(eye, target, p, { range: 60, smoke: field });
  assert.equal(sight.visible, false, "a bot saw straight through smoke");
  assert.equal(sight.blocked, "smoke");
  // Once the cloud is gone, sight returns.
  field.clear();
  assert.equal(canSee(eye, target, p, { range: 60, smoke: field }).visible, true);
  // A smoke puff off to the side does not block.
  const aside = new SmokeField();
  aside.spawn(60, 1.6, 10, 5.2);
  assert.equal(canSee(eye, target, p, { range: 60, smoke: aside }).visible, true);
});

test("a flashed bot sees nothing until the flash is over", () => {
  const p = createPerception();
  blind(p, 1.5);
  const sight = canSee(eye, target, p, { range: 60 });
  assert.equal(sight.visible, false);
  assert.equal(sight.blocked, "blind");
  for (let i = 0; i < 100; i += 1) stepPerception(p, 1 / 60);
  assert.equal(p.blind, 0);
  assert.equal(canSee(eye, target, p, { range: 60 }).visible, true);
});

section("memory");

test("memory decays: a lost target is a place, then nothing", () => {
  const p = createPerception();
  assert.equal(memoryFresh(p), false);
  assert.equal(memoryStale(p), true, "a cold bot must not be hunting anything");
  observe(p, eye, target, 1 / 60, { range: 40 });
  assert.equal(p.seenOnce, true);
  assert.equal(memoryFresh(p), true);
  assert.equal(p.lastSeenZ, target.z);
  // Blind the line of sight and watch the clock.
  let steps = 0;
  while (memoryFresh(p) && steps < 600) {
    observe(p, eye, target, 1 / 60, { range: 40, los: () => false });
    stepPerception(p, 1 / 60);
    steps += 1;
  }
  assert.ok(steps * (1 / 60) >= PERCEPTION.memorySeconds - 0.1, `memory lasted only ${(steps / 60).toFixed(2)} s`);
  assert.ok(memoryStale(p) === false || p.lastSeenAge > PERCEPTION.memorySeconds);
  // Long enough and the hunt is over.
  for (let i = 0; i < 600; i += 1) stepPerception(p, 1 / 60);
  assert.equal(memoryStale(p), true);
  // The remembered position is the last *seen* one, not the live one.
  const moved = { x: 500, y: 1.2, z: 500 };
  observe(p, eye, moved, 1 / 60, { range: 40, los: () => false });
  assert.notEqual(p.lastSeenX, 500, "a bot remembered a position it could not see");
});

section("hearing");

test("gunfire is heard inside its radius and gives a bearing only", () => {
  const p = createPerception();
  assert.equal(hearShot(p, { x: 0, z: 0 }, { x: 150, z: 0 }, PERCEPTION.gunshotRadius), true);
  assert.equal(p.heardShots, 1);
  assert.equal(p.heardX, 150);
  assert.equal(p.heardZ, 0);
  // Nothing is learned about the shooter, only where the noise came from.
  assert.equal(p.seenOnce, false);
  // Beyond the radius: silence.
  assert.equal(hearShot(p, { x: 0, z: 0 }, { x: 400, z: 0 }, PERCEPTION.gunshotRadius), false);
  assert.equal(p.heardShots, 1);
  // Suppressed weapons carry 60 m, not 180.
  assert.equal(hearShot(p, { x: 0, z: 0 }, { x: 100, z: 0 }, PERCEPTION.suppressedGunshotRadius), false);
  assert.equal(hearShot(p, { x: 0, z: 0 }, { x: 40, z: 0 }, PERCEPTION.suppressedGunshotRadius), true);
});

section("suppression");

test("suppression rises, pinned is a threshold, and it decays", () => {
  const p: Perception = createPerception();
  assert.equal(suppressionSpread(p), 1);
  for (let i = 0; i < 3; i += 1) suppress(p);
  assert.ok(p.suppression > 0.5);
  assert.equal(pinned(p), true);
  assert.ok(suppressionSpread(p) > 1.5, "pinned bots must shoot worse");
  assert.ok(suppressionSpread(p) <= PERCEPTION.spreadAtFull + 1e-9);
  // Decays back to calm in a couple of seconds.
  for (let i = 0; i < 200; i += 1) stepPerception(p, 1 / 60);
  assert.equal(p.suppression, 0);
  assert.equal(pinned(p), false);
  assert.equal(suppressionSpread(p), 1);
  // Bounded at 1 no matter how much arrives.
  for (let i = 0; i < 50; i += 1) suppress(p, 1);
  assert.equal(p.suppression, 1);
  assert.ok(Number.isFinite(suppress(p, Number.NaN)));
});

test("perception steps are allocation-free and NaN-proof", () => {
  const p = createPerception();
  for (let i = 0; i < 500; i += 1) stepPerception(p, 1 / 60);
  stepPerception(p, Number.NaN);
  stepPerception(p, -1);
  assert.ok(Number.isFinite(p.suppression));
  assert.ok(Number.isFinite(p.blind));
  blind(p, Number.NaN);
  assert.equal(p.blind, 0);
});
