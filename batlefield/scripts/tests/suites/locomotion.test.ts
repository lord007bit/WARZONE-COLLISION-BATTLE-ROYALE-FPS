// ============================================================
// LOCOMOTION — tac sprint, slide, mantle, landing weight (Phase 5B)
// ============================================================
//
// Movement is where a browser shooter feels cheap: a slide with no friction
// curve, a mantle that teleports, a 40 m fall that costs nothing. These checks
// pin the model and then drive the real controller into a wall to prove the
// integration is not aspirational:
//
//   • the speed ladder is ordered and every gear has one source of truth;
//   • tac sprint engages after a sprint, drains, disengages with hysteresis and
//     never engages from a standstill;
//   • a slide needs speed, decays monotonically, ends on its own and can be
//     cancelled into ADS only after the cancel window;
//   • a mantle covers exactly the 0.56–1.35 m band, is short for a vault and
//     long for a chest-high wall, and ends standing on top;
//   • landing weight is banded, monotonic and harmless below 8.5 m/s;
//   • `Player` actually slides, actually mantles a 1.2 m wall and actually
//     takes fall damage from a 30 m drop.

import assert from "node:assert/strict";
import {
  LANDING,
  MANTLE,
  MOVE,
  SLIDE,
  TAC_SPRINT,
  baseSpeed,
  landingImpact,
  mantlePoint,
  moveModeLabel,
  planMantle,
  slideCanCancel,
  slideEyeHeight,
  slideSpeed,
  staminaArc,
  startSlide,
  stepTacSprint,
  type StaminaState,
} from "../../../src/game/locomotion";
import { Player, type PlayerHooks, type PlayerWorld, type StartingKit } from "../../../src/game/player";
import { terrainHeight } from "../../../src/game/world";
import { suite, section, test } from "../harness";

suite("locomotion");

const flat = (amount = 1, engaged = false): StaminaState => ({ amount, engaged });

section("the speed ladder");

test("every gear is ordered and faster than the one below it", () => {
  assert.ok(MOVE.crouch < MOVE.walk, "crouch is slower than a walk");
  assert.ok(MOVE.walk < MOVE.sprint, "a walk is slower than a sprint");
  assert.ok(MOVE.sprint < MOVE.tacSprint, "tac sprint is the top gear");
  assert.ok(MOVE.downed < MOVE.crouch, "a downed player crawls");
  assert.ok(MOVE.adsMult > 0.4 && MOVE.adsMult < 0.7, "aiming costs speed, not all of it");
  assert.ok(MOVE.eyeCrouch < MOVE.eyeStand, "crouching lowers the eye");
  assert.ok(MOVE.eyeSlide < MOVE.eyeCrouch, "sliding is lower still");
  assert.ok(MOVE.stepUp < MANTLE.minHeight, "the step-up is below the mantle band");
});

test("baseSpeed reports the ladder and an exhausted sprint still beats a walk", () => {
  assert.equal(baseSpeed("walk", flat()), MOVE.walk);
  assert.equal(baseSpeed("sprint", flat()), MOVE.sprint);
  assert.equal(baseSpeed("tac-sprint", flat(0.4, true)), MOVE.tacSprint);
  assert.equal(baseSpeed("crouch", flat()), MOVE.crouch);
  assert.equal(baseSpeed("downed", flat()), MOVE.downed);
  assert.equal(baseSpeed("air", flat()), MOVE.walk, "airborne keeps the walking target");
  const spent = baseSpeed("sprint", flat(0.05));
  assert.ok(spent > MOVE.walk && spent < MOVE.sprint, `exhausted sprint ${spent}`);
});

section("tactical sprint");

test("the second gear needs a continuous sprint, not a keypress", () => {
  const s = flat(1, false);
  stepTacSprint(s, 0.1, true, 0.1);
  assert.equal(s.engaged, false, "a tenth of a second is not a sprint");
  stepTacSprint(s, 0.1, true, TAC_SPRINT.engageAfter - 0.01);
  assert.equal(s.engaged, false, "still short of the gate");
  stepTacSprint(s, 0.1, true, TAC_SPRINT.engageAfter + 0.05);
  assert.equal(s.engaged, true, "engages once the gate is passed");

  // Not sprinting: never engages, however long the timer says otherwise.
  const idle = flat(1, false);
  stepTacSprint(idle, 1, false, 99);
  assert.equal(idle.engaged, false);
  assert.equal(idle.amount, 1, "and the budget refills");
});

test("tac sprint drains, disengages with hysteresis and refills", () => {
  const s = flat(1, true);
  stepTacSprint(s, TAC_SPRINT.duration / 2, true, 10);
  assert.ok(Math.abs(s.amount - 0.5) < 1e-9, "half the budget spent");
  assert.equal(s.engaged, true, "still engaged at half");

  stepTacSprint(s, TAC_SPRINT.duration, true, 10);
  assert.equal(s.amount, 0, "the budget can be spent to nothing");
  assert.equal(s.engaged, false, "an empty budget disengages");

  // Just above the disengage threshold the gear stays off: hysteresis, not a
  // flicker at exactly zero.
  const low = flat(TAC_SPRINT.disengageAt, true);
  stepTacSprint(low, 0.01, true, 10);
  assert.equal(low.engaged, false);

  stepTacSprint(s, TAC_SPRINT.regen / 2, false, 0);
  assert.ok(Math.abs(s.amount - 0.5) < 1e-9, "the refill is linear");
  stepTacSprint(s, TAC_SPRINT.regen, false, 0);
  assert.equal(s.amount, 1, "and caps at full");
});

test("the HUD arc hides itself when there is nothing to say", () => {
  const full = staminaArc(flat(1, false));
  assert.equal(full.visible, false, "a full, idle bar costs no pixels");
  const engaged = staminaArc(flat(0.5, true));
  assert.equal(engaged.visible, true);
  assert.equal(engaged.sweep, 0.5);
  assert.equal(engaged.tone, "ok");
  assert.equal(staminaArc(flat(0.1, true)).tone, "low");
  assert.equal(staminaArc(flat(0, false)).tone, "empty");
  assert.equal(staminaArc(flat(2, false)).sweep, 1, "the arc never overfills");
  assert.equal(staminaArc(flat(-1, true)).sweep, 0, "and never underflows");
});

section("slide");

test("a slide needs speed and starts in the direction of travel", () => {
  assert.equal(startSlide(SLIDE.minEntrySpeed - 0.1, 1, 0), null, "too slow to slide");
  const s = startSlide(8, 3, 4);
  assert.ok(s);
  if (!s) return;
  assert.ok(Math.abs(Math.hypot(s.dirX, s.dirZ) - 1) < 1e-9, "the direction is normalised");
  assert.ok(Math.abs(s.dirX - 0.6) < 1e-9 && Math.abs(s.dirZ - 0.8) < 1e-9);
  assert.equal(s.duration, SLIDE.duration);

  const still = startSlide(8, 0, 0);
  assert.ok(still, "a slide with no velocity still goes somewhere");
  if (still) assert.ok(Math.abs(Math.hypot(still.dirX, still.dirZ) - 1) < 1e-9);
});

test("slide speed decays monotonically to the exit speed", () => {
  let previous = Infinity;
  for (let t = 0; t <= SLIDE.duration + 0.1; t += SLIDE.duration / 20) {
    const v = slideSpeed(t);
    assert.ok(v <= previous + 1e-9, `slide speed must not rise (t=${t.toFixed(3)})`);
    assert.ok(v >= SLIDE.exitSpeed - 1e-9, "and never drops below the exit speed");
    previous = v;
  }
  assert.ok(Math.abs(slideSpeed(0) - SLIDE.entrySpeed) < 1e-9, "starts at the entry speed");
  assert.ok(Math.abs(slideSpeed(SLIDE.duration) - SLIDE.exitSpeed) < 0.25, "ends near the exit speed");
  // Longer than the duration: clamped, not extrapolated into reverse.
  assert.ok(slideSpeed(SLIDE.duration * 3) >= SLIDE.exitSpeed - 1e-9);
});

test("the slide drops the eye height and the cancel window opens late", () => {
  assert.ok(Math.abs(slideEyeHeight(0) - MOVE.eyeStand) < 1e-9, "starts at standing height");
  assert.ok(Math.abs(slideEyeHeight(SLIDE.duration) - MOVE.eyeSlide) < 1e-9, "ends at slide height");
  assert.equal(slideCanCancel(0), false, "you cannot cancel a slide the instant it starts");
  assert.equal(slideCanCancel(SLIDE.duration * 0.5), false, "nor halfway through");
  assert.equal(slideCanCancel(SLIDE.duration - SLIDE.standAt + 0.001), true, "the last fifth stands up");
  assert.ok(SLIDE.adsCancelAfter >= 0.1, "there is a real commit window before an ADS cancel");
});

section("mantle");

test("the mantle band is exactly the gap above the step-up", () => {
  assert.equal(planMantle(0, 0, 0, MANTLE.minHeight - 0.01, 1, 0), null, "a step is not a mantle");
  assert.ok(planMantle(0, 0, 0, MANTLE.minHeight + 0.01, 1, 0), "just above the step-up is");
  assert.ok(planMantle(0, 0, 0, MANTLE.maxHeight, 1, 0), "1.35 m is the top of the band");
  assert.equal(planMantle(0, 0, 0, MANTLE.maxHeight + 0.01, 1, 0), null, "a wall is not a ledge");
});

test("a vault is short, a chest-high mantle is long, and both land on top", () => {
  const vault = planMantle(0, 0, 0, MANTLE.minHeight + 0.05, 0, 1);
  const chest = planMantle(0, 0, 0, MANTLE.maxHeight, 0, 1);
  assert.ok(vault && chest);
  if (!vault || !chest) return;
  assert.ok(vault.duration < chest.duration, "a low vault takes less time");
  assert.ok(vault.duration >= MANTLE.lowDuration - 1e-9);
  assert.ok(chest.duration >= MANTLE.highDuration - 1e-9);

  const end = mantlePoint({ ...chest, t: chest.duration });
  assert.equal(end.done, true);
  assert.ok(Math.abs(end.y - (chest.fromY + MANTLE.maxHeight + 0.02)) < 1e-6, "ends on top of the ledge");
  assert.ok(end.z > chest.fromZ, "and past the edge, not inside it");

  // Mid-motion the player is above the straight line: that is the pull-up arc.
  const mid = mantlePoint({ ...chest, t: chest.duration / 2 });
  assert.ok(mid.y > (chest.fromY + chest.toY) / 2, "the arc lifts the body over the lip");
  assert.ok(mid.dip > 0, "and the camera dips into the effort");
});

test("the mantle motion never stalls or jumps", () => {
  const plan = planMantle(2, 1, -3, 1.1, 1, 0);
  assert.ok(plan);
  if (!plan) return;
  let lastX = plan.fromX;
  let lastY = plan.fromY;
  for (let i = 1; i <= 30; i += 1) {
    const p = mantlePoint({ ...plan, t: (plan.duration * i) / 30 });
    assert.ok(p.x >= lastX - 1e-9, "horizontal progress is monotonic");
    assert.ok(p.y >= lastY - 1e-6, "vertical progress never falls back");
    lastX = p.x;
    lastY = p.y;
    assert.ok(Number.isFinite(p.dip));
  }
});

section("landing weight");

test("a soft landing costs nothing at all", () => {
  for (const v of [0, 1, 3.9]) {
    const land = landingImpact(v);
    assert.equal(land.damage, 0, `${v} m/s must not hurt`);
    assert.equal(land.dip, 0, "and must not dip the camera");
    assert.equal(land.audible, false);
    assert.equal(land.band, "soft");
  }
});

test("weight, dip, dust and damage all rise with impact", () => {
  const firm = landingImpact(6);
  const heavy = landingImpact(11);
  const crushing = landingImpact(24);
  assert.equal(firm.band, "firm");
  assert.equal(heavy.band, "heavy");
  assert.equal(crushing.band, "crushing");
  assert.ok(firm.audible && heavy.audible && crushing.audible, "every audible landing gets a sound");
  assert.equal(firm.damage, 0);
  assert.equal(heavy.damage, 0, "8.5–13 m/s is a hard landing, not an injury");
  assert.ok(crushing.damage > 0);
  assert.ok(heavy.dip > firm.dip, "heavier lands dip further");
  assert.ok(heavy.dust > firm.dust, "and throw more dust");
  assert.ok(heavy.slow > 0, "a heavy landing costs a moment of speed");
  assert.equal(firm.slow, 0, "a firm one does not");

  // Damage is linear above the threshold, and lethal falls are lethal.
  assert.equal(crushing.damage, Math.floor((24 - LANDING.damageAbove) * LANDING.damagePerSpeed));
  assert.ok(landingImpact(45).damage > 100, "a 45 m/s impact is fatal to a full-health player");
});

test("junk impact values are treated as no impact", () => {
  for (const v of [Number.NaN, -5, Number.NEGATIVE_INFINITY]) {
    const land = landingImpact(v);
    assert.equal(land.damage, 0);
    assert.equal(land.dip, 0);
  }
});

test("mode labels only exist for the loud modes", () => {
  assert.equal(moveModeLabel("walk"), null);
  assert.equal(moveModeLabel("crouch"), null);
  assert.equal(moveModeLabel("tac-sprint"), "TAC SPRINT");
  assert.equal(moveModeLabel("slide"), "SLIDE");
  assert.equal(moveModeLabel("mantle"), "MANTLE");
});

section("Player integration");

const moveWorld: PlayerWorld = {
  colliders: [],
  collidersNear: () => [],
  groundHeight: () => 0,
};

/**
 * The ground under the spawn point.
 *
 * The controller resolves terrain itself, and the island is ~2.7 m high at the
 * origin — so a test that builds a 1.2 m wall from y = 0 is building a wall the
 * player is already standing on top of. Every fixture below is anchored here.
 */
const BASE = terrainHeight(0, 0);

/**
 * A world with one solid wall whose near face sits at z = -1.2, `top` metres
 * above the spawn ground.
 *
 * `yaw = 0` faces −Z in this controller (`wishZ = -cos(yaw) * fwd`), so the wall
 * goes on the negative side; a test that puts it at +Z walks the player away
 * from the thing it means to climb.
 */
function wallWorld(top: number): PlayerWorld {
  return wallWorldAt(BASE, top);
}

function wallWorldAt(base: number, top: number): PlayerWorld {
  const wall = {
    min: { x: -20, y: base, z: -3.0 },
    max: { x: 20, y: base + top, z: -1.2 },
  } as unknown as PlayerWorld["colliders"][number];
  return {
    colliders: [wall],
    collidersNear: () => [0],
    groundHeight: () => base,
  };
}

function kit(): StartingKit {
  return {
    weapons: [{ defId: "m4", rarity: "common", attachments: {}, magAmmo: 30 }, null, null],
    slot: 0,
    reserve: { "9mm": 0, "556": 90, "762": 0, "12g": 0, "338": 0 },
    plates: 0, bandages: 0, medkits: 0, grenades: 0,
  };
}

interface Harness {
  hooks: PlayerHooks;
  damage: number[];
  dust: number[];
  slides: number;
  mantles: number;
}

function harness(): Harness {
  const state: Harness = {
    damage: [],
    dust: [],
    slides: 0,
    mantles: 0,
    hooks: {
      fire: () => {},
      throwGrenade: () => {},
      reloadSound: () => {},
      equipSound: () => {},
      footstep: () => {},
      healSound: () => {},
      landDamage: (d) => state.damage.push(d),
      interactPressed: () => {},
      toggleFire: () => {},
      landDust: (_x, _y, _z, s) => state.dust.push(s),
      slideSound: () => { state.slides += 1; },
      mantleSound: () => { state.mantles += 1; },
    },
  };
  return state;
}

const input = (keys: string[], justPressed: string[] = []) => ({
  keys: new Set(keys),
  lmb: false,
  rmb: false,
  lookDX: 0,
  lookDY: 0,
  wheel: 0,
  justPressed: new Set(justPressed),
});

function spawn(world: PlayerWorld = moveWorld): Player {
  const p = new Player(7);
  p.reset(kit());
  p.pos.set(0, world.groundHeight(0, 0, 0, 0), 0);
  p.grounded = true;
  return p;
}

test("holding sprint engages the second gear and drains the bar", () => {
  const h = harness();
  const p = spawn();
  // Face -Z so W is "forward" for the controller.
  for (let i = 0; i < 40; i += 1) p.update(0.05, input(["KeyW", "ShiftLeft"]), moveWorld, h.hooks, true);
  assert.equal(p.stamina.engaged, true, "2 s of sprint is past the gate");
  assert.ok(p.stamina.amount < 0.8, "and the bar is being spent");
  assert.equal(p.moveMode, "tac-sprint");
  assert.ok(Math.hypot(p.vel.x, p.vel.z) > MOVE.sprint, "faster than a normal sprint");
});

test("a slide starts from tac sprint, drops the eye and ends on its own", () => {
  const h = harness();
  const p = spawn();
  for (let i = 0; i < 30; i += 1) p.update(0.05, input(["KeyW", "ShiftLeft"]), moveWorld, h.hooks, true);
  assert.ok(Math.hypot(p.vel.x, p.vel.z) > SLIDE.minEntrySpeed);

  p.update(0.05, input(["KeyW", "ShiftLeft", "KeyC"], ["KeyC"]), moveWorld, h.hooks, true);
  assert.equal(p.sliding, true, "crouch while sprinting starts a slide");
  assert.equal(h.slides, 1, "and it makes a sound");
  assert.equal(p.moveMode, "slide");
  assert.equal(p.stamina.engaged, false, "sliding cancels the second gear");

  const speedAtStart = Math.hypot(p.vel.x, p.vel.z);
  for (let i = 0; i < 4; i += 1) p.update(0.05, input(["KeyW", "KeyC"]), moveWorld, h.hooks, true);
  assert.ok(Math.hypot(p.vel.x, p.vel.z) < speedAtStart, "the slide is decaying");
  assert.ok(p.eyeH < MOVE.eyeCrouch + 0.1, "the camera is down in the slide");

  for (let i = 0; i < 20; i += 1) p.update(0.05, input(["KeyW"]), moveWorld, h.hooks, true);
  assert.equal(p.sliding, false, "the slide ends without input");
  assert.equal(p.moveMode === "slide", false);
});

test("aiming cancels a slide into a shot", () => {
  const h = harness();
  const world = moveWorld;
  const p = spawn(world);
  for (let i = 0; i < 30; i += 1) p.update(0.05, input(["KeyW", "ShiftLeft"]), world, h.hooks, true);
  p.update(0.05, input(["KeyW", "KeyC"], ["KeyC"]), world, h.hooks, true);
  assert.equal(p.sliding, true);
  // Inside the commit window, aiming must not cancel yet.
  p.update(0.02, { ...input(["KeyW", "KeyC"]), rmb: true }, world, h.hooks, true);
  assert.equal(p.sliding, true, "the first 120 ms of a slide are committed");
  for (let i = 0; i < 12 && p.sliding; i += 1) {
    p.update(0.03, { ...input(["KeyW", "KeyC"]), rmb: true }, world, h.hooks, true);
  }
  assert.equal(p.sliding, false, "aiming after the window slide-cancels");
  for (let i = 0; i < 12; i += 1) p.update(0.05, { ...input([]), rmb: true }, world, h.hooks, true);
  assert.ok(p.adsAmt > 0.8, "and the sight comes up out of the cancel");
});

test("a slide cannot start from a walk", () => {
  const h = harness();
  const p = spawn();
  for (let i = 0; i < 10; i += 1) p.update(0.05, input(["KeyW"]), moveWorld, h.hooks, true);
  p.update(0.05, input(["KeyW", "KeyC"], ["KeyC"]), moveWorld, h.hooks, true);
  assert.equal(p.sliding, false, "a walk-speed crouch is just a crouch");
  assert.equal(p.crouched, true);
});

test("a ledge in the mantle band is climbed and the player ends on top", () => {
  const h = harness();
  const world = wallWorld(1.2);
  const p = spawn(world);
  for (let i = 0; i < 6; i += 1) p.update(0.05, input(["KeyW"]), world, h.hooks, true);
  // push into the wall until the mantle triggers
  for (let i = 0; i < 20 && !p.mantling; i += 1) p.update(0.05, input(["KeyW"]), world, h.hooks, true);
  assert.equal(p.mantling, true, "a 1.2 m wall is mantled");
  assert.equal(h.mantles, 1, "the grab is audible");
  for (let i = 0; i < 40 && p.mantling; i += 1) p.update(0.05, input(["KeyW"]), world, h.hooks, true);
  assert.equal(p.mantling, false, "the mantle finished");
  assert.ok(Math.abs(p.pos.y - (BASE + 1.22)) < 0.06, `standing on top (y=${p.pos.y.toFixed(3)})`);
  assert.ok(p.pos.z < -1.2, "and past the edge, not stuck in the wall");
});

test("a wall above the band is not mantled", () => {
  const h = harness();
  const world = wallWorld(2.6);
  const p = spawn(world);
  for (let i = 0; i < 30; i += 1) p.update(0.05, input(["KeyW"]), world, h.hooks, true);
  assert.equal(p.mantling, false, "a 2.6 m wall is a wall");
  assert.ok(p.pos.z > -1.2, "and the player is stopped at it");
});

test("a long fall hurts and a short hop does not", () => {
  const h = harness();
  const p = spawn();
  // 30 m drop onto terrain: the ground here is ~2.7 m up, so measure from there.
  p.pos.set(0, BASE + 30, 0);
  p.grounded = false;
  for (let i = 0; i < 200 && !p.grounded; i += 1) p.update(0.02, input([]), moveWorld, h.hooks, true);
  assert.equal(p.grounded, true, "the fall landed");
  assert.equal(h.damage.length, 1, "and it hurt once");
  assert.ok(h.damage[0] > 40, `fall damage ${h.damage[0]} is serious`);
  assert.ok(h.dust.length >= 1, "a big fall throws dust");
  assert.equal(p.lastLanding, "crushing");

  const h2 = harness();
  const p2 = spawn();
  p2.pos.set(0, BASE + 3, 0);
  p2.grounded = false;
  for (let i = 0; i < 200 && !p2.grounded; i += 1) p2.update(0.02, input([]), moveWorld, h2.hooks, true);
  assert.equal(h2.damage.length, 0, "a 3 m drop is free");
  // ~11 m/s: a heavy landing (dip, dust, a moment of slow) but no injury.
  assert.equal(p2.lastLanding, "heavy");
  assert.ok(h2.dust.length >= 1, "and it still throws dust");
});

test("a new match resets stamina, slide and mantle state", () => {
  const h = harness();
  const p = spawn();
  for (let i = 0; i < 30; i += 1) p.update(0.05, input(["KeyW", "ShiftLeft"]), moveWorld, h.hooks, true);
  p.reset(kit());
  assert.equal(p.stamina.amount, 1);
  assert.equal(p.stamina.engaged, false);
  assert.equal(p.sliding, false);
  assert.equal(p.mantling, false);
  assert.equal(p.lastLanding, "");
});
