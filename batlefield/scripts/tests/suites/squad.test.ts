// ============================================================
// SQUADS — roles, phase rotation, revive urgency, callouts (task 5I)
// ============================================================

import assert from "node:assert/strict";
import {
  SQUAD,
  assignRoles,
  calloutFor,
  phaseAt,
  reviveUrgency,
  roleLabel,
  rotationSpread,
  rotationTarget,
  sharedTarget,
  squadCallout,
  type SquadMember,
} from "../../../src/game/ai/squads";
import { mulberry32 } from "../../../src/game/utils";
import { suite, section, test } from "../harness";

suite("squad");

const member = (id: number, x: number, z: number, over: Partial<SquadMember> = {}): SquadMember => ({
  id,
  name: `BOT${id}`,
  x,
  z,
  role: "support",
  alive: true,
  downed: false,
  hp: 100,
  ...over,
});

section("roles");

test("roles are assigned deterministically, and re-assigning is stable", () => {
  const squad = [member(1, 0, 0), member(2, 30, 0), member(3, -25, 12), member(4, 4, 3)];
  assignRoles(squad);
  const first = squad.map((m) => m.role);
  assignRoles(squad);
  assert.deepEqual(squad.map((m) => m.role), first, "roles churned between ticks");
  // The member nearest the centroid takes point, the farthest takes flank.
  assert.equal(squad[3].role, "point", "the closest member should be point");
  assert.equal(squad[2].role, "flank", "the farthest member should be flank");
  assert.equal(first.filter((r) => r === "support").length, 2);
  // Downed members keep their role but are never chosen.
  const withDown = [member(1, 0, 0, { downed: true }), member(2, 2, 0), member(3, 40, 0)];
  assignRoles(withDown);
  assert.equal(withDown[0].role, "support", "a downed member was assigned a job");
  assert.equal(withDown[1].role, "point");
  // A lone survivor still resolves.
  const solo = [member(9, 5, 5)];
  assignRoles(solo);
  assert.ok(["point", "support", "flank"].includes(solo[0].role));
  for (const role of ["point", "support", "flank"] as const) assert.ok(roleLabel(role).length > 0);
});

section("rotation");

test("the three phases pull the squad inward, and targets stay on the ring", () => {
  assert.equal(phaseAt(10, 400), "early");
  assert.equal(phaseAt(200, 260), "mid");
  assert.equal(phaseAt(200, 80), "late");
  assert.ok(rotationSpread("early") > rotationSpread("mid"));
  assert.ok(rotationSpread("mid") > rotationSpread("late"));

  const zone = { x: 40, z: -30, r: 200 };
  const out = { x: 0, z: 0 };
  for (const phase of ["early", "mid", "late"] as const) {
    const rand = mulberry32(11);
    for (let i = 0; i < 50; i += 1) {
      rotationTarget(phase, zone, i, rand, out);
      const d = Math.hypot(out.x - zone.x, out.z - zone.z);
      assert.ok(Number.isFinite(out.x) && Number.isFinite(out.z));
      assert.ok(d <= zone.r * rotationSpread(phase) + 1e-6, `${phase}: target ${d} outside its ring`);
    }
  }
  // Degenerate zones do not produce NaN.
  rotationTarget("mid", { x: 0, z: 0, r: 0 }, 0, mulberry32(1), out);
  assert.equal(out.x, 0);
});

section("revive urgency");

test("urgency rises with bleedout and distance, and falls with help", () => {
  const desperate = reviveUrgency(2, 1, 10);
  const relaxed = reviveUrgency(30, 3, 80);
  assert.ok(desperate > relaxed, `urgency did not fall (${desperate} vs ${relaxed})`);
  assert.ok(desperate > 0.7, `a 2 s bleedout 10 m away only scored ${desperate.toFixed(2)}`);
  assert.ok(relaxed >= 0 && relaxed < 0.4);
  // Monotonic in bleedout.
  let last = 0;
  for (const bleed of [12, 9, 6, 3, 0]) {
    const value = reviveUrgency(bleed, 1, 10);
    assert.ok(value >= last - 1e-9, "urgency fell as the clock ran out");
    last = value;
  }
  assert.ok(reviveUrgency(Number.NaN, 1, 10) >= 0);
  assert.ok(reviveUrgency(1, 0, 0) <= 1);
});

section("shared information");

test("callouts are always labelled AI and dedupe on their key", () => {
  const m = member(3, 10, 10);
  const callout = squadCallout(m, "enemy", 40, 40, "MAIN STREET");
  assert.equal(callout.isAi, true, "a bot callout must never claim to be human");
  assert.equal(callout.name, m.name);
  assert.equal(callout.label, "MAIN STREET");
  assert.equal(callout.kind, "enemy");
  const again = squadCallout(m, "enemy", 40.2, 39.8, "MAIN STREET");
  assert.equal(again.key, callout.key, "the same callout should dedupe");
  const other = squadCallout(m, "loot", 40, 40, "MAIN STREET");
  assert.notEqual(other.key, callout.key);
  assert.equal(calloutFor("engage"), "enemy");
  assert.equal(calloutFor("loot"), "loot");
  assert.equal(calloutFor("revive"), "location");
  assert.equal(calloutFor("rotate"), "moving");
  assert.ok(SQUAD.calloutSeconds > 0);
});

test("a squad shares the enemy most of it can see", () => {
  const squad = [member(1, 0, 0), member(2, 10, 0), member(3, 20, 0)];
  const enemies = [
    { x: 100, z: 0, id: "far" },
    { x: 5, z: 40, id: "seen-by-two" },
  ];
  const seenByAll = sharedTarget(squad, enemies, () => true);
  assert.ok(seenByAll !== null);
  // Votes decide: only member 1 and 2 can see #2, only member 1 can see #1 is
  // wrong way round — build an explicit vote map instead.
  const votes = sharedTarget(squad, enemies, (_m, e) => e.id === "seen-by-two" ? _m.id !== 3 : false);
  assert.equal(votes, enemies[1], "the target visible to more members should win");
  // Nobody sees anything: no shared target.
  assert.equal(sharedTarget(squad, enemies, () => false), null);
  // Out of range members do not vote.
  assert.equal(sharedTarget(squad, enemies, () => true, 1), null);
  // Downed members do not vote.
  const downed = [member(1, 0, 0, { downed: true })];
  assert.equal(sharedTarget(downed, [{ x: 1, z: 1 }], () => true), null);
});
