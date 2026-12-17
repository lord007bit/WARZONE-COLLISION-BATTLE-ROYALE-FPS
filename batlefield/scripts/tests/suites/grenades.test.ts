// ============================================================
// GRENADES — cooking, arcs, blast and blind curves (Phase 5C)
// ============================================================
//
// The whole point of moving grenades into a pure module is that the numbers can
// be argued with. These checks are the argument:
//
//   • every type is complete, and the four are actually different;
//   • cooking burns the fuse, warns in time, and detonates in hand past the
//     safe window (the risk that makes cooking a decision);
//   • the throw solve is the same integrator the grenade uses, so the preview
//     ring cannot drift from the landing point;
//   • blast damage is monotonic and hits the documented endpoints;
//   • flash blindness is monotonic in distance and angle, and zero behind cover.

import assert from "node:assert/strict";
import {
  FLASH,
  FIRE,
  FRAG_FALLOFF,
  GRENADES,
  GRENADE_KINDS,
  blastDamage,
  cookState,
  fireDamage,
  flashBlind,
  grenadeLabel,
  isGrenadeKind,
  nextGrenade,
  solveThrowArc,
  throwVelocity,
} from "../../../src/game/grenades";
import { suite, section, test } from "../harness";

suite("grenades");

section("the four throwables");

test("every type is complete and they are not the same object", () => {
  assert.deepEqual([...GRENADE_KINDS], ["frag", "smoke", "flash", "incendiary"]);
  const shapes = new Set<string>();
  for (const kind of GRENADE_KINDS) {
    const spec = GRENADES[kind];
    assert.equal(spec.kind, kind);
    assert.ok(spec.label.length > 0);
    assert.ok(spec.fuse > 0.5 && spec.fuse < 6, `${kind} fuse ${spec.fuse}`);
    assert.ok(spec.cookMax >= 0 && spec.cookMax < spec.fuse, `${kind} cook window must be inside the fuse`);
    assert.ok(spec.radius > 1 && spec.radius <= 16, `${kind} radius`);
    assert.ok(spec.throwSpeed > 5 && spec.throwSpeed < 30, `${kind} throw speed`);
    assert.ok(spec.blurb.length > 0);
    shapes.add(`${spec.fuse}:${spec.radius}:${spec.duration}`);
  }
  assert.equal(shapes.size, GRENADE_KINDS.length, "each throwable has its own shape");
  // Only the frag does damage; the rest are tools.
  assert.ok(GRENADES.frag.damageNear > 0);
  for (const kind of ["smoke", "flash", "incendiary"] as const) assert.equal(GRENADES[kind].damageNear, 0);
});

test("labels, cycling and the narrowing guard", () => {
  assert.equal(grenadeLabel("smoke"), "SMOKE");
  assert.equal(nextGrenade("frag"), "smoke");
  assert.equal(nextGrenade("incendiary"), "frag", "the ring wraps");
  assert.equal(nextGrenade("frag", -1), "incendiary", "and cycles backwards");
  for (const kind of GRENADE_KINDS) assert.equal(isGrenadeKind(kind), true);
  for (const junk of ["", "grenade", "FRAG", null, undefined, 5, {}]) assert.equal(isGrenadeKind(junk), false);
});

section("cooking");

test("the fuse burns while cooking, and only while cooking", () => {
  const cold = cookState("frag", 0);
  assert.equal(cold.remaining, GRENADES.frag.fuse, "an uncooked frag keeps its whole fuse");
  assert.equal(cold.progress, 0);
  assert.equal(cold.detonatesInHand, false);

  const half = cookState("frag", 1.25);
  assert.ok(Math.abs(half.remaining - (GRENADES.frag.fuse - 1.25)) < 1e-9);
  assert.ok(Math.abs(half.progress - 0.5) < 1e-9, "progress is the safe cook window, not the fuse");

  const max = cookState("frag", GRENADES.frag.cookMax);
  assert.equal(max.detonatesInHand, false, "exactly at the limit is still a throw");
  assert.equal(max.progress, 1);
});

test("over-cooking detonates in hand, and the warning comes first", () => {
  const over = cookState("frag", GRENADES.frag.cookMax + 0.01);
  assert.equal(over.detonatesInHand, true);
  assert.ok(over.urgent, "the last half second is urgent");
  assert.equal(cookState("frag", 0.2).urgent, false, "a fresh cook is not urgent");
  // Negative and junk input is treated as "just pulled the pin".
  assert.equal(cookState("frag", -3).held, 0);
  assert.equal(cookState("frag", Number.NaN).held, 0);
});

test("a smoke cannot be cooked past its own fuse", () => {
  const spec = GRENADES.smoke;
  const c = cookState("smoke", spec.cookMax + 0.5);
  assert.equal(c.detonatesInHand, true, "smoke is still dangerous to cook");
  assert.ok(c.remaining <= spec.fuse);
  assert.ok(c.remaining >= 0);
});

section("the throw");

test("throwVelocity keeps the aim direction and adds the lift", () => {
  for (const kind of GRENADE_KINDS) {
    const spec = GRENADES[kind];
    const v = throwVelocity(0, 0, -1, kind);
    assert.ok(Math.abs(v.z + spec.throwSpeed) < 1e-9, `${kind} throws along the aim`);
    assert.ok(Math.abs(v.y - spec.throwLift) < 1e-9, `${kind} adds its lift`);
    assert.equal(v.x, 0);

    const angled = throwVelocity(1, 1, 1, kind);
    const len = Math.hypot(angled.x, angled.y - spec.throwLift, angled.z);
    assert.ok(Math.abs(len - spec.throwSpeed) < 1e-6, `${kind} speed is direction-independent`);
  }
  // Zero direction still produces a throw (down-range fallback), not a NaN.
  const zero = throwVelocity(0, 0, 0, "frag");
  assert.ok(Number.isFinite(zero.x) && Number.isFinite(zero.y) && Number.isFinite(zero.z));
  assert.ok(zero.z < 0, "the fallback is straight ahead");
});

test("the arc lands on the ground it was solved against", () => {
  const origin = { x: 0, y: 1.6, z: 0 };
  const vel = throwVelocity(0, 0.35, -1, "frag");
  const solve = solveThrowArc(origin, vel, 0, { steps: 80, dt: 0.04 });
  assert.ok(solve.landing, "a normal throw comes down");
  if (!solve.landing) return;
  assert.equal(solve.overshoots, false);
  assert.ok(Math.abs(solve.landing.y - 0) < 1e-9, "it lands exactly on the ground plane");
  assert.ok(solve.landing.z < 0, "and down-range");
  assert.ok(solve.landing.t > 0.4 && solve.landing.t < 4, `flight time ${solve.landing.t}`);

  // Points are ordered in time and start at the eye.
  assert.equal(solve.points[0].t, 0);
  assert.deepEqual({ x: solve.points[0].x, y: solve.points[0].y, z: solve.points[0].z }, origin);
  for (let i = 1; i < solve.points.length; i += 1) {
    assert.ok(solve.points[i].t > solve.points[i - 1].t);
  }
});

test("a throw off a cliff overshoots instead of inventing a landing", () => {
  const origin = { x: 0, y: 40, z: 0 };
  const vel = throwVelocity(0, 0.9, -1, "frag");
  // Ground far below and a short solve window: the arc runs out of samples.
  const solve = solveThrowArc(origin, vel, 0, { steps: 6, dt: 0.05 });
  assert.equal(solve.landing, null);
  assert.equal(solve.overshoots, true);
  assert.equal(solve.points.length, 7, "the sampled points are still returned");
});

test("the solve is clamped, so a junk call cannot allocate a huge array", () => {
  const solve = solveThrowArc({ x: 0, y: 2, z: 0 }, { x: 0, y: 0, z: -1 }, 0, { steps: 10_000, dt: 0 });
  assert.ok(solve.points.length <= 161, `points ${solve.points.length}`);
  assert.ok(solve.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
});

section("blast, blind and fire");

test("frag damage is monotonic and hits both endpoints", () => {
  assert.equal(blastDamage("frag", 0), GRENADES.frag.damageNear, "point blank is full damage");
  assert.equal(blastDamage("frag", FRAG_FALLOFF.fullRadius), GRENADES.frag.damageNear);
  assert.equal(blastDamage("frag", GRENADES.frag.radius), 0, "outside the radius nothing happens");
  assert.equal(blastDamage("frag", 999), 0);
  let previous = Infinity;
  for (let d = 0; d <= GRENADES.frag.radius; d += 0.25) {
    const dmg = blastDamage("frag", d);
    assert.ok(dmg <= previous + 1e-9, `damage must not rise with distance (d=${d})`);
    previous = dmg;
  }
  assert.ok(blastDamage("frag", 1.5) > blastDamage("frag", 6), "closer hurts more");
  // Non-damaging types never hurt, even at the centre.
  for (const kind of ["smoke", "flash", "incendiary"] as const) assert.equal(blastDamage(kind, 0), 0);
  assert.equal(blastDamage("frag", Number.NaN), 0, "NaN distance is treated as outside");
});

test("flash blindness is monotonic in distance and angle", () => {
  const close = flashBlind(2, 0);
  const far = flashBlind(10, 0);
  assert.ok(close > far, "closer is worse");
  assert.ok(far > 0, "and still blinding at 10 m");
  const onAxis = flashBlind(4, 0);
  const offAxis = flashBlind(4, 70);
  assert.ok(onAxis > offAxis, "looking at it is worse than glancing");
  const away = flashBlind(4, 170);
  assert.ok(away < offAxis, "facing away is the mildest case");
  assert.equal(flashBlind(4, 0, true), 0, "a wall is total cover");
  assert.equal(flashBlind(GRENADES.flash.radius + 1, 0), 0, "outside the radius is nothing");
  for (const d of [0, 1, 5, 9, 13.9]) {
    for (const a of [0, 45, 90, 100, 150, 180, -30]) {
      const b = flashBlind(d, a);
      assert.ok(b >= 0 && b <= FLASH.maxBlind, `${d} m / ${a}° = ${b}`);
    }
  }
  assert.equal(flashBlind(2, 0), FLASH.maxBlind, "point blank on-axis is the full blind");
});

test("incendiary ticks on a fixed cadence and stops at the rim", () => {
  assert.ok(Math.abs(fireDamage(0, FIRE.tick) - FIRE.dps * FIRE.tick) < 1e-9, "one tick of full dps");
  assert.ok(Math.abs(fireDamage(0, FIRE.tick / 2) - FIRE.dps * (FIRE.tick / 2)) < 1e-9, "half a tick is half the damage");
  assert.equal(fireDamage(0, FIRE.tick * 10), FIRE.dps * FIRE.tick, "a stalled frame cannot burn a whole match");
  assert.equal(fireDamage(FIRE.radius + 0.1, FIRE.tick), 0);
  assert.equal(fireDamage(Number.NaN, FIRE.tick), 0);
  assert.ok(fireDamage(FIRE.radius - 0.1, 1) > 0);
});
