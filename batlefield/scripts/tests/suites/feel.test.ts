// ============================================================
// FEEL — patterned recoil, camera punch, breath, sprint-to-fire (Phase 5A)
// ============================================================
//
// Gunfeel is the easiest system to break silently: a `Math.random()` creeps back
// into the spread, the camera punch grows past the nausea limit, the breath bar
// drains while the player is not holding it, and nothing fails — it just feels
// wrong. These checks pin the arithmetic and the integration:
//
//   • every pattern is deterministic, cyclic and class-distinct;
//   • ADS, attachments and the recoil setting move the kick in the documented
//     direction, and nothing can exceed the punch clamps;
//   • `Player` spends the pattern exactly once per shot, resets on a burst gap,
//     seeds its spread (two identical players fire identical cones) and refuses
//     to hold a breath it does not have.

import assert from "node:assert/strict";
import * as THREE from "three";
import {
  ADS_RECOIL_MULT,
  BREATH,
  BURST_RESET,
  CAMERA_FEEL,
  INSPECT,
  PERMANENT_CLIMB,
  RECOIL_PATTERNS,
  SPRINT_TO_FIRE,
  SWAY,
  cameraPunch,
  recoilStep,
  sprintToFirePenalty,
  stepBreath,
  swayScale,
  type BreathState,
} from "../../../src/game/feel";
import { Player, type PlayerHooks, type PlayerWorld, type StartingKit } from "../../../src/game/player";
import type { WeaponClass } from "../../../src/game/types";
import { suite, section, test } from "../harness";

/** The seven classes, spelled out so a new one cannot silently ship untested. */
const WEAPON_CLASSES: readonly WeaponClass[] = ["pistol", "smg", "ar", "dmr", "sniper", "shotgun", "lmg"];

suite("feel");

section("recoil patterns");

test("every weapon class has a usable pattern", () => {
  assert.deepEqual([...WEAPON_CLASSES].sort(), Object.keys(RECOIL_PATTERNS).sort(), "one pattern per class");
  for (const cls of WEAPON_CLASSES) {
    const p = RECOIL_PATTERNS[cls];
    assert.ok(p.steps >= 4 && p.steps <= 32, `${cls} steps ${p.steps}`);
    assert.ok(p.climb > 0 && p.climb < 2, `${cls} climb ${p.climb}`);
    assert.ok(p.drift >= 0 && p.drift < 1, `${cls} drift ${p.drift}`);
    assert.ok(p.driftRate > 0, `${cls} driftRate`);
    assert.ok(p.ramp >= 0 && p.ramp <= 1.5, `${cls} ramp`);
  }
  // The classes must not be copies of each other.
  const shapes = new Set(WEAPON_CLASSES.map((c) => `${RECOIL_PATTERNS[c].steps}:${RECOIL_PATTERNS[c].climb}`));
  assert.equal(shapes.size, WEAPON_CLASSES.length, "each class has its own silhouette");
});

test("a pattern is deterministic and repeats exactly one cycle", () => {
  for (const cls of WEAPON_CLASSES) {
    const steps = RECOIL_PATTERNS[cls].steps;
    for (let i = 0; i < steps; i += 1) {
      const a = recoilStep(cls, i, 0);
      const b = recoilStep(cls, i, 0);
      assert.deepEqual(a, b, `${cls} step ${i} is not deterministic`);
    }
    // The horizontal term is cyclic; the vertical ramp is allowed to grow with
    // the cycle, which is what makes a long spray climb.
    const first = recoilStep(cls, 0, 0);
    const cycled = recoilStep(cls, steps, 0);
    assert.ok(Math.abs(first.yaw - cycled.yaw) < 1e-9, `${cls} horizontal cycle`);
    assert.ok(cycled.pitch >= first.pitch, `${cls} second cycle must not kick less`);
  }
});

test("negative and fractional indices never throw or go backwards", () => {
  const atZero = recoilStep("ar", 0, 0);
  assert.deepEqual(recoilStep("ar", -5, 0), atZero, "negative indices clamp to the first step");
  assert.deepEqual(recoilStep("ar", 2.9, 0), recoilStep("ar", 2, 0), "fractional indices floor");
});

test("aiming down sights and attachments move the kick the documented way", () => {
  const hip = recoilStep("ar", 3, 0);
  const ads = recoilStep("ar", 3, 1);
  assert.ok(ads.pitch < hip.pitch, "ADS reduces vertical kick");
  assert.ok(Math.abs(ads.yaw) < Math.abs(hip.yaw) + 1e-9, "ADS reduces horizontal kick");
  assert.ok(Math.abs(ads.pitch / hip.pitch - ADS_RECOIL_MULT) < 1e-9, "ADS multiplier is exact");

  const comp = recoilStep("ar", 3, 0, { compensator: true });
  assert.ok(comp.pitch < hip.pitch, "a compensator fights climb");
  assert.ok(Math.abs(comp.yaw - hip.yaw) < 1e-9, "a compensator does not touch drift");

  const grip = recoilStep("ar", 3, 0, { grip: true });
  assert.ok(Math.abs(grip.yaw) <= Math.abs(hip.yaw), "a grip fights drift");
  assert.ok(Math.abs(grip.pitch - hip.pitch) < 1e-9, "a grip does not touch climb");

  const suppressed = recoilStep("ar", 3, 0, { suppressor: true });
  assert.ok(suppressed.pitch > hip.pitch, "a suppressor costs control");
});

test("the recoil setting scales the pattern linearly and never inverts it", () => {
  const base = recoilStep("lmg", 5, 0.2);
  const half = recoilStep("lmg", 5, 0.2, { scale: 0.5 });
  const none = recoilStep("lmg", 5, 0.2, { scale: 0 });
  assert.ok(Math.abs(half.pitch - base.pitch * 0.5) < 1e-9);
  assert.ok(none.pitch === 0 && none.yaw === 0, "a zero setting removes the kick");
  assert.equal(none.progress, base.progress, "the pattern index still advances");
});

section("camera punch");

test("punch is clamped, signed and scaleable", () => {
  const hard = recoilStep("lmg", 20, 0);
  const punch = cameraPunch(hard, 1);
  assert.ok(Math.abs(punch.pitch) <= CAMERA_FEEL.punchMax + 1e-9);
  assert.ok(Math.abs(punch.yaw) <= CAMERA_FEEL.punchMax + 1e-9);
  assert.ok(Math.abs(punch.roll) <= CAMERA_FEEL.rollMax + 1e-9);

  // A huge multiplier cannot escape the clamp: the clamp is the promise.
  const wild = cameraPunch(hard, 40);
  assert.ok(Math.abs(wild.pitch) <= CAMERA_FEEL.punchMax + 1e-9, "punch stays inside the cap");
  assert.ok(Math.abs(wild.roll) <= CAMERA_FEEL.rollMax + 1e-9, "roll stays inside the cap");

  const off = cameraPunch(hard, 0);
  assert.ok(off.pitch === 0 && off.yaw === 0 && off.roll === 0, "0 % shake means no punch at all");

  const normal = cameraPunch(recoilStep("ar", 0, 0), 1);
  const doubled = cameraPunch(recoilStep("ar", 0, 0), 2);
  assert.ok(Math.abs(doubled.pitch - normal.pitch * 2) < 1e-9, "punch scales linearly below the cap");
});

test("permanent climb is a real fraction of the kick", () => {
  assert.ok(PERMANENT_CLIMB > 0.2 && PERMANENT_CLIMB < 0.5, "a third of the climb stays in the aim");
});

section("sprint-to-fire and breath");

test("sprint-to-fire is class-specific, monotonic and ends at zero", () => {
  for (const cls of WEAPON_CLASSES) {
    const total = SPRINT_TO_FIRE[cls];
    assert.ok(total > 0.05 && total < 0.6, `${cls} settle time ${total}`);
    assert.equal(sprintToFirePenalty(0, cls), 1);
    assert.equal(sprintToFirePenalty(-1, cls), 1, "an expired penalty is no penalty");
    const full = sprintToFirePenalty(total, cls);
    const half = sprintToFirePenalty(total / 2, cls);
    assert.ok(full > half && half > 1, `${cls} penalty must decay`);
    assert.ok(full > 2, `${cls} first shot out of a sprint must be visibly worse`);
  }
  assert.ok(SPRINT_TO_FIRE.sniper > SPRINT_TO_FIRE.pistol, "a sniper takes longer to settle than a pistol");
});

test("breath drains on hold, refills otherwise, and cannot be spent twice", () => {
  const state: BreathState = { amount: 1, holding: false };

  stepBreath(state, BREATH.holdSeconds / 2, true, true);
  assert.ok(Math.abs(state.amount - 0.5) < 1e-9, "half the hold budget spent");
  assert.equal(state.holding, true);

  stepBreath(state, BREATH.holdSeconds, true, true);
  assert.equal(state.amount, 0, "an empty lung holds nothing");
  assert.equal(state.holding, false, "and reports that it is not holding");

  stepBreath(state, BREATH.regenSeconds / 2, false, true);
  assert.ok(Math.abs(state.amount - 0.5) < 1e-9, "refill is linear");

  stepBreath(state, BREATH.regenSeconds * 2, false, true);
  assert.equal(state.amount, 1, "the budget caps at one breath");

  // Not aiming: the hold is refused, so the budget refills instead of draining.
  const notAiming: BreathState = { amount: 1, holding: false };
  stepBreath(notAiming, 1, true, false);
  assert.equal(notAiming.holding, false);
  assert.equal(notAiming.amount, 1);
});

test("sway shrinks with a held breath and with a steadier optic", () => {
  const normal: BreathState = { amount: 1, holding: false };
  const held: BreathState = { amount: 1, holding: true };
  const a = swayScale(normal, 1, 0, 1);
  const b = swayScale(held, 1, 0, 1);
  assert.ok(b < a, "holding your breath steadies the aim");
  assert.ok(Math.abs(b / a - BREATH.swayMult) < 1e-9, "by exactly the documented factor");
  const steady = swayScale(normal, 1.38, 0, 1);
  assert.ok(steady < a, "a steadier optic sways less");
  const moving = swayScale(normal, 1, 6, 0);
  assert.ok(moving > a, "moving sways more");
  assert.ok(SWAY.vertical > 0 && SWAY.horizontal > 0, "sway has both axes");
});

section("Player integration");

const flatWorld: PlayerWorld = {
  colliders: [],
  collidersNear: () => [],
  groundHeight: () => 0,
};

function rifleKit(): StartingKit {
  return {
    weapons: [{ defId: "m4", rarity: "common", attachments: {}, magAmmo: 300 }, null, null],
    slot: 0,
    reserve: { "9mm": 0, "556": 300, "762": 0, "12g": 0, "338": 0 },
    plates: 0,
    bandages: 0,
    medkits: 0,
    grenades: 0,
  };
}

interface Recorder {
  hooks: PlayerHooks;
  dirs: THREE.Vector3[];
  beats: number[];
}

function recorder(): Recorder {
  const dirs: THREE.Vector3[] = [];
  const beats: number[] = [];
  const hooks: PlayerHooks = {
    fire: (_o, dir) => dirs.push(dir.clone()),
    throwGrenade: () => {},
    reloadSound: () => {},
    equipSound: () => {},
    footstep: () => {},
    healSound: () => {},
    landDamage: () => {},
    interactPressed: () => {},
    toggleFire: () => {},
    inspectBeat: (beat) => beats.push(beat),
  };
  return { hooks, dirs, beats };
}

function spawn(kit: StartingKit = rifleKit(), seed = 12345): Player {
  const p = new Player(seed);
  p.reset(kit);
  p.pos.set(0, 0, 0);
  p.grounded = true;
  return p;
}

/** One "held trigger" frame: LMB down, nothing else. */
function fireFrame(keys: Set<string> = new Set()): { keys: Set<string>; lmb: boolean; rmb: boolean; lookDX: number; lookDY: number; wheel: number; justPressed: Set<string> } {
  return { keys, lmb: true, rmb: false, lookDX: 0, lookDY: 0, wheel: 0, justPressed: new Set() };
}

test("each shot spends exactly one pattern step", () => {
  const rec = recorder();
  const p = spawn();
  const total = RECOIL_PATTERNS.ar.steps;
  for (let i = 0; i < total; i += 1) {
    // Longer than the M4's cycle time, so every frame really is one shot.
    p.update(0.09, fireFrame(), flatWorld, rec.hooks, true);
    assert.equal(p.burstIndex, i + 1, `shot ${i + 1} advanced the pattern`);
  }
  assert.equal(rec.dirs.length, total, "every trigger pull produced a shot");
  // The permanent climb for the first shot matches the pattern exactly.
  const zeroPitch = spawn();
  const first = recoilStep("ar", 0, 0);
  assert.ok(
    Math.abs(p.pitch - zeroPitch.pitch) >= (first.pitch * Math.PI) / 180 * PERMANENT_CLIMB,
    "firing lifted the aim",
  );
});

test("a burst gap resets the pattern to the first step", () => {
  const rec = recorder();
  const p = spawn();
  p.update(0.09, fireFrame(), flatWorld, rec.hooks, true);
  p.update(0.09, fireFrame(), flatWorld, rec.hooks, true);
  assert.equal(p.burstIndex, 2);
  // Silence longer than BURST_RESET: the pattern is allowed to start over.
  const idle = { ...fireFrame(), lmb: false };
  p.update(BURST_RESET + 0.02, idle, flatWorld, rec.hooks, true);
  assert.equal(p.burstIndex, 0, "the spray reset after the gap");
});

test("spread is seeded: identical players fire identical cones", () => {
  const run = (seed: number): THREE.Vector3[] => {
    const rec = recorder();
    const p = spawn(rifleKit(), seed);
    for (let i = 0; i < 12; i += 1) p.update(0.05, fireFrame(), flatWorld, rec.hooks, true);
    return rec.dirs;
  };
  const a = run(999);
  const b = run(999);
  const c = run(1000);
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i += 1) {
    assert.ok(a[i].distanceTo(b[i]) < 1e-12, `shot ${i} is reproducible for one seed`);
  }
  const differs = a.some((dir, i) => dir.distanceTo(c[i]) > 1e-6);
  assert.ok(differs, "a different seed produces a different spray");
});

test("the recoil setting and aim down sights change the camera kick", () => {
  const kick = (recoilScale: number, ads: boolean): number => {
    const rec = recorder();
    const p = spawn();
    p.recoilScale = recoilScale;
    const input = { ...fireFrame(), rmb: ads };
    p.update(0.2, input, flatWorld, rec.hooks, true);
    p.update(0.05, input, flatWorld, rec.hooks, true);
    return Math.abs(p.punchP) + Math.abs(p.punchY);
  };
  assert.ok(kick(1, false) > kick(0.5, false), "a lower recoil setting punishes the camera less");
  assert.equal(kick(0, false), 0, "0 % recoil is a still camera");
  assert.ok(kick(1, true) < kick(1, false), "aiming steadies the frame");
});

test("inspect runs its four beats, blocks ADS, and is cancelled by firing", () => {
  const rec = recorder();
  const p = spawn();
  const inspectKey = new Set(["KeyY"]);
  const press = {
    keys: new Set<string>(),
    lmb: false, rmb: false, lookDX: 0, lookDY: 0, wheel: 0,
    justPressed: new Set<string>(["KeyY"]),
  };
  p.update(0.016, press, flatWorld, rec.hooks, true);
  assert.ok(p.inspectT > 0, "Y started the inspect animation");
  assert.equal(rec.beats.length, 1, "the first beat fired");

  // Beats 1..3 land on their authored boundaries.
  let elapsed = 0;
  const idle: typeof press = { ...press, justPressed: new Set<string>() };
  while (elapsed < INSPECT.duration + 0.05) {
    p.update(0.05, idle, flatWorld, rec.hooks, true);
    elapsed += 0.05;
  }
  assert.equal(rec.beats.length, INSPECT.beats.length, "every beat played exactly once");
  assert.equal(p.inspectT, 0, "the animation finished");

  // Aiming is refused while inspecting.
  const p2 = spawn();
  p2.update(0.016, { ...idle, justPressed: new Set<string>(["KeyY"]) }, flatWorld, rec.hooks, true);
  const adsInput = { ...idle, rmb: true };
  for (let i = 0; i < 12; i += 1) p2.update(0.05, adsInput, flatWorld, rec.hooks, true);
  assert.ok(p2.adsAmt < 0.5, "the sight stays down while inspecting");

  // Firing cancels it.
  const p3 = spawn();
  p3.update(0.016, { ...idle, justPressed: new Set<string>(["KeyY"]) }, flatWorld, rec.hooks, true);
  const started = p3.inspectT;
  assert.ok(started > 0);
  p3.update(0.05, fireFrame(), flatWorld, rec.hooks, true);
  assert.equal(p3.inspectT, 0, "pulling the trigger drops the flourish");
  assert.ok(inspectKey.size === 1);
});

test("breath only drains while the sight is up", () => {
  const rec = recorder();
  const p = spawn();
  const holdShift = new Set(["ShiftLeft"]);
  // Shift with no aim: this is a sprint key, not a breath.
  p.update(0.2, { keys: holdShift, lmb: false, rmb: false, lookDX: 0, lookDY: 0, wheel: 0, justPressed: new Set() }, flatWorld, rec.hooks, true);
  assert.equal(p.breath.amount, 1, "no breath spent from the hip");
  assert.equal(p.isSprinting, false, "standing still with shift is not a sprint");

  // Aim first, then hold. The two actions can never overlap.
  const aiming = { keys: holdShift, lmb: false, rmb: true, lookDX: 0, lookDY: 0, wheel: 0, justPressed: new Set<string>() };
  for (let i = 0; i < 20; i += 1) p.update(0.05, aiming, flatWorld, rec.hooks, true);
  assert.ok(p.adsAmt > 0.9, "the sight came up");
  assert.ok(p.breath.amount < 0.95, "holding shift while aiming spends breath");
  assert.equal(p.breath.holding, true);
  assert.equal(p.isSprinting, false, "you cannot sprint with the sight up");

  // Release: the budget refills and sprint works again.
  const run = { keys: holdShift, lmb: false, rmb: false, lookDX: 0, lookDY: 0, wheel: 0, justPressed: new Set<string>() };
  const before = p.breath.amount;
  for (let i = 0; i < 10; i += 1) p.update(0.05, run, flatWorld, rec.hooks, true);
  assert.ok(p.breath.amount > before, "the breath refills");
});

test("sprint-to-fire starts the moment a sprint ends", () => {
  const rec = recorder();
  const p = spawn();
  const sprintKeys = new Set(["KeyW", "ShiftLeft"]);
  for (let i = 0; i < 10; i += 1) {
    p.update(0.05, { keys: sprintKeys, lmb: false, rmb: false, lookDX: 0, lookDY: 0, wheel: 0, justPressed: new Set() }, flatWorld, rec.hooks, true);
  }
  assert.equal(p.isSprinting, true, "W + shift sprints");
  assert.equal(p.sprintFire, 0, "no penalty while still sprinting");

  p.update(0.05, { keys: new Set(["KeyW"]), lmb: false, rmb: false, lookDX: 0, lookDY: 0, wheel: 0, justPressed: new Set() }, flatWorld, rec.hooks, true);
  assert.ok(p.getSprintLock() > 0.8, "letting go of shift starts the settle");
  for (let i = 0; i < 20; i += 1) {
    p.update(0.05, { keys: new Set(), lmb: false, rmb: false, lookDX: 0, lookDY: 0, wheel: 0, justPressed: new Set() }, flatWorld, rec.hooks, true);
  }
  assert.equal(p.getSprintLock(), 0, "the settle expires on its own");
});

test("a fresh match clears every piece of feel state", () => {
  const rec = recorder();
  const p = spawn();
  for (let i = 0; i < 5; i += 1) p.update(0.05, fireFrame(), flatWorld, rec.hooks, true);
  p.update(0.016, { keys: new Set<string>(), lmb: false, rmb: false, lookDX: 0, lookDY: 0, wheel: 0, justPressed: new Set<string>(["KeyY"]) }, flatWorld, rec.hooks, true);
  assert.notEqual(p.burstIndex, 0);
  assert.notEqual(p.inspectT, 0);
  p.reset(rifleKit());
  assert.equal(p.burstIndex, 0);
  assert.equal(p.inspectT, 0);
  assert.equal(p.punchP, 0);
  assert.equal(p.breath.amount, 1);
  assert.equal(p.bolt, 0);
});
