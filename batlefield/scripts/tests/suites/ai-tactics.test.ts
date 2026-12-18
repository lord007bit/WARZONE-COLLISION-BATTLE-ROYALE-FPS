// ============================================================
// AI TACTICS — peek, strafe, suppress, nade safety, retreat, third party (5I)
// ============================================================

import assert from "node:assert/strict";
import {
  TACTICS,
  createTactics,
  difficultyScale,
  holdingTactic,
  nadeSafe,
  planTactic,
  stepTactics,
  type TacticInput,
  type TacticState,
} from "../../../src/game/ai/tactics";
import { mulberry32 } from "../../../src/game/utils";
import { suite, section, test } from "../harness";

suite("ai-tactics");

function input(over: Partial<TacticInput> = {}): TacticInput {
  const seed = 7;
  return {
    dt: 1 / 60,
    rand: mulberry32(seed),
    difficulty: 2,
    hpFrac: 1,
    armor: 100,
    armorBroke: false,
    hasTarget: true,
    visible: true,
    distance: 35,
    pinned: false,
    inCover: true,
    coverAhead: true,
    heardAge: 99,
    heardDistance: 999,
    engaged: true,
    ...over,
  };
}

section("windows and cooldowns");

test("peeks and strafes honour their windows and their cooldowns", () => {
  const state = createTactics(2);
  const seen = new Set<string>();
  let peeks = 0;
  let strafes = 0;
  const rand = mulberry32(1234);
  for (let i = 0; i < 600; i += 1) {
    const decision = planTactic(state, input({ rand }));
    seen.add(decision.kind);
    if (decision.kind === "peek") {
      peeks += 1;
      assert.ok(decision.strafe !== 0, "a peek has to lean somewhere");
      assert.equal(decision.fire, true);
    }
    if (decision.kind === "strafe") {
      strafes += 1;
      assert.ok(state.t >= TACTICS.strafeMin - 1e-6 && state.t <= TACTICS.strafeMax + 1e-6);
    }
    stepTactics(state, 1 / 60, false);
  }
  assert.ok(peeks > 0 && strafes > 0, `no peeks/strafes in 10 s (${peeks}/${strafes})`);
  // Peek windows stay inside the brief's 0.6–1.1 s band.
  const probe = createTactics(2);
  const rand2 = mulberry32(5);
  for (let i = 0; i < 200; i += 1) {
    const d = planTactic(probe, input({ rand: rand2 }));
    if (d.kind === "peek") assert.ok(probe.t <= TACTICS.peekMax + 1e-6);
    stepTactics(probe, 1 / 60, false);
  }
  assert.ok(seen.size >= 2);
});

test("suppression is a burst, in its band, then a pause", () => {
  const state = createTactics(2);
  const rand = mulberry32(99);
  let burst = false;
  for (let i = 0; i < 400; i += 1) {
    const d = planTactic(state, input({ rand, pinned: true, distance: 40 }));
    if (d.kind === "suppress") {
      burst = true;
      assert.equal(d.fire, true);
      assert.ok(state.t <= TACTICS.suppressSeconds + 1e-6);
      // …and the cooldown gates the next one.
      stepTactics(state, 1 / 60, false);
      const again = planTactic(state, input({ rand, pinned: true, distance: 40 }));
      assert.notEqual(again.kind, "suppress", "suppression re-fired through its cooldown");
      burst = true;
      break;
    }
    stepTactics(state, 1 / 60, false);
  }
  assert.equal(burst, true, "a pinned bot never suppressed");
  // Out of band (10 m), suppression is not the answer.
  const close = createTactics(2);
  for (let i = 0; i < 50; i += 1) stepTactics(close, 1 / 60, false);
  const pointBlank = planTactic(close, input({ rand: mulberry32(3), pinned: true, distance: 10 }));
  assert.notEqual(pointBlank.kind, "suppress");
});

section("blast safety");

test("a bot never grenades itself or a friend", () => {
  const self = { x: 0, z: 0 };
  assert.equal(nadeSafe(self, { x: 60, z: 0 }, []), true);
  // Inside the blast: refused.
  assert.equal(nadeSafe(self, { x: 3, z: 0 }, []), false);
  // Just outside the radius but inside the margin: still refused.
  assert.equal(nadeSafe(self, { x: TACTICS.nadeRadius + 1, z: 0 }, []), false);
  // An ally in the blast: refused.
  assert.equal(nadeSafe(self, { x: 60, z: 0 }, [{ x: 61, z: 1 }]), false);
  // An ally far away: allowed.
  assert.equal(nadeSafe(self, { x: 60, z: 0 }, [{ x: 0, z: 30 }]), true);

  // The decisions that come out of the planner are safe by construction.
  const state = createTactics(2);
  const rand = mulberry32(4242);
  let thrown = 0;
  for (let i = 0; i < 3000; i += 1) {
    state.blockedFor = TACTICS.nadeBlockedFor + 0.5;
    state.nades = 3;
    const d = planTactic(state, input({ rand, visible: false, distance: 45 }));
    if (d.throwNade) thrown += 1;
    stepTactics(state, 1 / 60, true);
  }
  assert.ok(thrown > 0, "no grenade was ever considered");
});

section("survival and third party");

test("cracked bots break contact instead of trading", () => {
  const state = createTactics(2);
  const hurt = planTactic(state, input({ hpFrac: 0.3, rand: mulberry32(1) }));
  assert.equal(hurt.kind, "retreat");
  assert.equal(hurt.advance, -1);
  assert.equal(hurt.fire, false, "a retreating bot must stop shooting");
  assert.ok(hurt.speed > 1);
  // Plates: the retreat lasts the plate time, and the cooldown gates it.
  assert.ok(state.t <= TACTICS.plateSeconds + 1e-6);
  const again = planTactic(state, input({ hpFrac: 0.3, rand: mulberry32(1) }));
  assert.notEqual(again.kind, "retreat", "retreat re-triggered through its cooldown");
  // Healthy bots do not retreat.
  const healthy = planTactic(createTactics(2), input({ rand: mulberry32(1) }));
  assert.notEqual(healthy.kind, "retreat");
  // A broken plate is enough on its own.
  const broke = planTactic(createTactics(2), input({ armorBroke: true, armor: 0, rand: mulberry32(1) }));
  assert.equal(broke.kind, "retreat");
});

test("an unengaged bot takes a heard fight, a busy one does not", () => {
  const state = createTactics(2);
  const d = planTactic(state, input({ rand: mulberry32(8), hasTarget: false, visible: false, engaged: false, heardAge: 0.6, heardDistance: 120 }));
  assert.equal(d.kind, "thirdParty");
  assert.equal(d.advance, 1);
  const busy = planTactic(createTactics(2), input({ rand: mulberry32(8), engaged: true, heardAge: 0.6, heardDistance: 120 }));
  assert.notEqual(busy.kind, "thirdParty");
  // Too far away to matter.
  const far = planTactic(createTactics(2), input({ rand: mulberry32(8), hasTarget: false, visible: false, engaged: false, heardAge: 0.6, heardDistance: 400 }));
  assert.notEqual(far.kind, "thirdParty");
  // Stale noise is not an invitation.
  const stale = planTactic(createTactics(2), input({ rand: mulberry32(8), hasTarget: false, visible: false, engaged: false, heardAge: 30, heardDistance: 100 }));
  assert.notEqual(stale.kind, "thirdParty");
});

section("difficulty");

test("veterans are sharper than recruits, and neither is NaN", () => {
  const recruit = difficultyScale(0);
  const regular = difficultyScale(1);
  const veteran = difficultyScale(2);
  assert.ok(recruit.aggression < regular.aggression && regular.aggression < veteran.aggression);
  assert.ok(recruit.flank < veteran.flank);
  assert.ok(recruit.nade <= veteran.nade);
  assert.ok(recruit.cooldown > veteran.cooldown, "recruits must recover more slowly");

  // Over a long sample, veteran bots peek and flank more often than recruits.
  const count = (difficulty: 0 | 1 | 2): { peek: number; flank: number } => {
    let peek = 0;
    let flank = 0;
    for (let seed = 0; seed < 40; seed += 1) {
      const state: TacticState = createTactics(difficulty);
      const rand = mulberry32(seed * 31 + 5);
      for (let i = 0; i < 200; i += 1) {
        const d = planTactic(state, input({ rand, difficulty, hasTarget: i % 2 === 0, visible: i % 2 === 0 }));
        if (d.kind === "peek") peek += 1;
        if (d.kind === "flank") flank += 1;
        stepTactics(state, 1 / 60, false);
      }
    }
    return { peek, flank };
  };
  const easy = count(0);
  const hard = count(2);
  assert.ok(hard.peek > easy.peek, `veterans peeked ${hard.peek}, recruits ${easy.peek}`);
  assert.ok(hard.flank >= easy.flank);

  // Every decision is well formed, for every difficulty, with junk distances.
  for (const difficulty of [0, 1, 2] as const) {
    const state = createTactics(difficulty);
    const rand = mulberry32(77);
    for (const distance of [0, 1e-6, 5, 300, Number.NaN]) {
      const d = planTactic(state, input({ rand, difficulty, distance }));
      assert.ok(["hold", "peek", "strafe", "suppress", "nade", "retreat", "flank", "thirdParty"].includes(d.kind));
      assert.ok(Number.isFinite(d.speed) && d.speed >= 0);
    }
  }
  assert.equal(holdingTactic(createTactics(2)), false);
});
