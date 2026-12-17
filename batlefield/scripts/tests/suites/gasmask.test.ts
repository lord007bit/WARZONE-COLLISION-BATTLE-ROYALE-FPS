// ============================================================
// GAS MASK & SELF-REVIVE — the two late-game saves (Phase 5F)
// ============================================================
//
// Both systems are about *when* they act, so the checks are about transitions:
//
//   • the mask goes on in gas and off outside it, once each, and a dry filter
//     comes off rather than silently protecting nobody;
//   • 100 durability at 0.85/s is ~118 s of filtering — long enough for one late
//     rotation, short enough that camping is not free;
//   • the self-revive channel is 12 s, interruption costs progress *and* adds
//     1.6 s to the next attempt, and the kit is spent exactly once;
//   • the screen grade is a pure function, so the pipeline's uniforms can be
//     asserted without a GL context.

import assert from "node:assert/strict";
import {
  MASK,
  createMask,
  gasGrade,
  gasNeedsMask,
  maskBar,
  maskMoveScale,
  maskSecondsLeft,
  maskSwayScale,
  stepMask,
  wantsMask,
} from "../../../src/game/gasmask";
import {
  SELF_REVIVE,
  beginSelfRevive,
  cancelSelfRevive,
  canSelfRevive,
  channelTarget,
  createSelfRevive,
  grantSelfReviveKit,
  reviveSecondsLeft,
  stepSelfRevive,
} from "../../../src/game/revive";
import { suite, section, test } from "../harness";

suite("gasmask");

section("the mask's numbers");

test("the plan's durability and drain", () => {
  assert.equal(MASK.maxDurability, 100);
  assert.equal(MASK.drainPerSecond, 0.85);
  assert.equal(MASK.activeFromPhase, 5);
  assert.equal(MASK.moveScale, 0.92);
  assert.equal(MASK.swayScale, 1.15);
  assert.ok(MASK.gasDamageScale < 0.2, "a working filter should stop almost everything");
});

test("the gas only needs a filter from the fifth phase", () => {
  assert.equal(gasNeedsMask(1), false);
  assert.equal(gasNeedsMask(4), false);
  assert.equal(gasNeedsMask(5), true);
  assert.equal(gasNeedsMask(6), true);
  assert.equal(gasNeedsMask(99), true);
  // Junk clamps to the safe end rather than turning the mask on.
  assert.equal(gasNeedsMask(Number.NaN), false);
  assert.equal(gasNeedsMask(0), false);
});

test("a fresh mask is owned but not worn", () => {
  const none = createMask();
  assert.equal(none.owned, false);
  assert.equal(none.durability, 0);
  assert.equal(none.on, false);
  const owned = createMask(true);
  assert.equal(owned.owned, true);
  assert.equal(owned.durability, 100);
  assert.equal(owned.on, false, "the mask goes on when it is needed, not at spawn");
});

section("auto equip");

test("gas puts the mask on, clean air takes it off, once each", () => {
  let state = createMask(true);
  const putOn = stepMask(state, 1 / 60, { inGas: true, phase: 5 });
  assert.equal(putOn.putOn, true);
  assert.equal(putOn.state.on, true);
  assert.equal(putOn.damageScale, MASK.gasDamageScale);
  state = putOn.state;

  const staying = stepMask(state, 1 / 60, { inGas: true, phase: 5 });
  assert.equal(staying.putOn, false, "the mask must not re-equip every frame");
  assert.equal(staying.putOff, false);

  const off = stepMask(staying.state, 1 / 60, { inGas: false, phase: 5 });
  assert.equal(off.putOff, true);
  assert.equal(off.state.on, false);
  assert.equal(off.damageScale, 1, "no protection once it is off");
});

test("early circles do not trigger the mask", () => {
  const state = createMask(true);
  const step = stepMask(state, 1 / 60, { inGas: true, phase: 3 });
  assert.equal(step.putOn, false);
  assert.equal(step.state.durability, 100);
  assert.equal(wantsMask(true, 3, state), false);
  assert.equal(wantsMask(true, 5, state), true);
  assert.equal(wantsMask(false, 5, state), false);
});

test("the filter drains at exactly the plan's rate", () => {
  let state = createMask(true);
  // Ten seconds in the gas.
  for (let i = 0; i < 600; i += 1) state = stepMask(state, 1 / 60, { inGas: true, phase: 5 }).state;
  assert.ok(Math.abs(state.durability - (100 - 8.5)) < 0.2, `durability ${state.durability}`);
  assert.ok(Math.abs(maskSecondsLeft(state) - 107.6) < 1.2);
});

test("a dry filter comes off and reports the break", () => {
  let state = createMask(true);
  let broke = false;
  for (let i = 0; i < 60 * 200 && !broke; i += 1) {
    const step = stepMask(state, 1 / 30, { inGas: true, phase: 6 });
    state = step.state;
    if (step.broke) broke = true;
  }
  assert.equal(broke, true, "the filter must eventually run dry");
  assert.equal(state.on, false);
  assert.equal(state.durability, 0);
  assert.equal(state.owned, false, "a spent mask is no longer carried");
  // And a spent mask grants no protection.
  const after = stepMask(state, 1 / 60, { inGas: true, phase: 6 });
  assert.equal(after.damageScale, 1);
});

test("an unowned mask never equips", () => {
  const state = createMask(false);
  for (let i = 0; i < 100; i += 1) {
    const step = stepMask(state, 1 / 60, { inGas: true, phase: 6 });
    assert.equal(step.putOn, false);
    assert.equal(step.damageScale, 1);
  }
});

test("junk frames do not drain the filter", () => {
  const state = createMask(true);
  for (const dt of [0, -1, Number.NaN]) {
    const step = stepMask(state, dt, { inGas: true, phase: 5 });
    assert.equal(step.state.durability, 100, `dt ${dt} drained the filter`);
  }
  // A long stall is clamped to 0.5 s so a tab-switch cannot empty the mask.
  let worn = stepMask(state, 1 / 60, { inGas: true, phase: 5 }).state;
  worn = stepMask(worn, 30, { inGas: true, phase: 5 }).state;
  assert.ok(worn.durability >= 100 - MASK.drainPerSecond * 0.5 - 0.02);
});

section("the cost of wearing it");

test("movement and sway trade-offs", () => {
  const off = createMask(true);
  const on = { ...off, on: true };
  assert.equal(maskMoveScale(off), 1);
  assert.equal(maskMoveScale(on), 0.92);
  assert.equal(maskSwayScale(off), 1);
  assert.equal(maskSwayScale(on), 1.15);
});

test("the HUD bar hides itself when there is no mask to show", () => {
  assert.deepEqual(maskBar(createMask()), { visible: false, fraction: 0, tone: "empty", active: false });
  const full = maskBar(createMask(true));
  assert.equal(full.visible, true);
  assert.equal(full.fraction, 1);
  assert.equal(full.tone, "ok");
  const low = maskBar({ ...createMask(true), durability: 12 });
  assert.equal(low.tone, "low");
  const dead = maskBar({ ...createMask(true), durability: 0 });
  assert.equal(dead.tone, "empty");
  // The bar is clamped even if a caller hands it junk durability.
  assert.equal(maskBar({ ...createMask(true), durability: 400 }).fraction, 1);
  assert.equal(maskBar({ ...createMask(true), durability: -20 }).fraction, 0);
});

section("self-revive");

test("the channel is 12 s and needs a kit and a body on the floor", () => {
  assert.equal(SELF_REVIVE.channelSeconds, 12);
  const none = createSelfRevive(0);
  assert.equal(canSelfRevive(none, true, false), false);
  const one = createSelfRevive(1);
  assert.equal(canSelfRevive(one, true, false), true);
  assert.equal(canSelfRevive(one, false, false), false, "a standing player cannot self-revive");
  assert.equal(canSelfRevive(one, true, true), false, "a dead player cannot self-revive");
  assert.equal(beginSelfRevive(none, true, false), none, "no kit → no channel");
});

test("eleven seconds is not enough, twelve is", () => {
  let state = beginSelfRevive(createSelfRevive(1), true, false);
  assert.equal(state.active, true);
  // 11.9 s of channel: still down.
  for (let i = 0; i < 119; i += 1) {
    const step = stepSelfRevive(state, 0.1, { downed: true, dead: false });
    state = step.state;
    assert.equal(step.revived, false);
  }
  assert.ok(reviveSecondsLeft(state) > 0 && reviveSecondsLeft(state) <= 0.2, `left ${reviveSecondsLeft(state)}`);
  const final = stepSelfRevive(state, 0.1, { downed: true, dead: false });
  assert.equal(final.revived, true);
  assert.equal(final.state.kits, 0, "the kit is spent exactly once");
  assert.equal(final.state.active, false);
  // A second call cannot revive again.
  const again = stepSelfRevive(final.state, 1, { downed: true, dead: false });
  assert.equal(again.revived, false);
});

test("interruption costs the progress and adds 1.6 s to the next try", () => {
  let state = beginSelfRevive(createSelfRevive(1), true, false);
  for (let i = 0; i < 70; i += 1) state = stepSelfRevive(state, 0.1, { downed: true, dead: false }).state;
  assert.ok(state.progress > 6);
  const hit = stepSelfRevive(state, 0.1, { downed: true, dead: false, interrupted: true });
  assert.equal(hit.revived, false);
  assert.equal(hit.state.active, false);
  assert.equal(hit.state.progress, 0);
  assert.equal(hit.state.penalty, 1.6);
  assert.equal(hit.state.kits, 1, "an interruption does not burn the kit");
  assert.equal(channelTarget(hit.state), 13.6);
  // The penalty does not stack on a second interruption.
  const again = beginSelfRevive(hit.state, true, false);
  const hit2 = stepSelfRevive(again, 0.1, { downed: true, dead: false, interrupted: true });
  assert.equal(hit2.state.penalty, 1.6);
});

test("standing up cancels cleanly and keeps the kit", () => {
  let state = beginSelfRevive(createSelfRevive(1), true, false);
  state = stepSelfRevive(state, 3, { downed: true, dead: false }).state;
  const stood = stepSelfRevive(state, 0.1, { downed: false, dead: false });
  assert.equal(stood.state.active, false);
  assert.equal(stood.state.kits, 1);
  assert.equal(stood.state.progress, 0);
  const cancelled = cancelSelfRevive(beginSelfRevive(state, true, false));
  assert.equal(cancelled.active, false);
  // Cancelling an inactive channel is a no-op, not a new object.
  assert.equal(cancelSelfRevive(cancelled), cancelled);
});

test("buying a kit is the only way past the first one", () => {
  let state = createSelfRevive(1);
  assert.equal(state.kits, 1);
  state = grantSelfReviveKit(createSelfRevive(0));
  assert.equal(state.kits, 1);
  state = beginSelfRevive(state, true, false);
  const done = stepSelfRevive(state, 12, { downed: true, dead: false });
  assert.equal(done.revived, true);
  assert.equal(done.state.kits, 0);
  assert.equal(reviveSecondsLeft(done.state), 12, "a fresh channel needs the full 12 s");
});

test("the ring fraction is monotone and bounded", () => {
  let state = beginSelfRevive(createSelfRevive(1), true, false);
  let last = 0;
  for (let i = 0; i < 119; i += 1) {
    const step = stepSelfRevive(state, 0.1, { downed: true, dead: false });
    state = step.state;
    assert.ok(step.fraction >= last - 1e-9, "the ring must not go backwards");
    assert.ok(step.fraction >= 0 && step.fraction <= 1);
    last = step.fraction;
  }
  assert.equal(reviveSecondsLeft(state) > 0, true);
});

section("the gas grade");

test("the grade is bounded; a NaN cannot black out the screen", () => {
  const clear = gasGrade(0, 0.3);
  const heavy = gasGrade(1, 0.3);
  assert.equal(clear.strength, 0.3);
  assert.equal(heavy.strength, 0.55);
  assert.ok(heavy.tint.r > clear.tint.r, "the tint must get redder");
  assert.ok(heavy.tint.b < clear.tint.b);
  assert.deepEqual(gasGrade(Number.NaN), gasGrade(0));
  assert.deepEqual(gasGrade(-5), gasGrade(0));
  assert.deepEqual(gasGrade(5), gasGrade(1));
  for (const amount of [0, 0.25, 0.5, 0.75, 1]) {
    const g = gasGrade(amount);
    for (const v of [g.tint.r, g.tint.g, g.tint.b, g.strength]) {
      assert.ok(Number.isFinite(v) && v >= 0, `grade ${amount} produced ${v}`);
    }
  }
});
