// ============================================================
// CONTRACTS — timed objectives and POI-bound recon (task 1.9)
// ============================================================
//
// Ported from the Phase 1/2 `verify-logic.ts` monolith; only the file
// boundary changed, so every assertion below is the one that already
// guarded this module. 5 checks.

import assert from "node:assert/strict";
import { CONTRACT_DEFS, advanceContract, atReconTarget, rollContracts, tickContracts } from "../../../src/game/contracts";
import { suite, section, test } from "../harness";

suite("contracts");

section("contracts (task 1.9)");

const poi = { name: "VERDANSK HEIGHTS", x: 300, z: -350 };

test("every contract definition is implemented (no stubs)", () => {
  const ids = CONTRACT_DEFS.map((d) => d.id).sort();
  // Phase 5E added MOST WANTED: six types now, and the catalogue is asserted as a
  // whole so a seventh cannot appear without this test being updated on purpose.
  assert.deepEqual(ids, ["bounty", "mostWanted", "recon", "scavenger", "supply", "survivor"]);
  assert.ok(
    CONTRACT_DEFS.some((d) => d.unit === "time"),
    "at least one timed contract must exist",
  );
  for (const def of CONTRACT_DEFS) {
    assert.ok(def.target > 0, `${def.id} needs a positive target`);
    assert.ok(def.describe(poi).length > 0, `${def.id} needs a description`);
  }
});

test("rolling produces distinct contracts bound to the given POI", () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 40; seed++) {
    let state = seed;
    const rng = () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state / 2147483648;
    };
    const rolled = rollContracts(rng, poi);
    assert.equal(rolled.length, 2, "two contracts per match");
    assert.equal(new Set(rolled.map((c) => c.id)).size, 2, "contracts must be distinct");
    for (const c of rolled) {
      seen.add(c.id);
      if (c.id === "recon") {
        assert.ok(
          c.desc.includes(poi.name),
          `recon must describe its POI, got "${c.desc}"`,
        );
      }
    }
  }
  assert.ok(seen.size >= 3, "rolling must offer variety, saw " + [...seen].join(","));
});

test("count contracts complete exactly on target and never overshoot", () => {
  let contracts = rollContracts(() => 0, poi, 6); // deterministic: all definitions
  contracts = contracts.map((c) =>
    c.id === "bounty" ? { ...c, progress: 0, done: false } : c,
  );

  let step = advanceContract(contracts, "bounty", 1);
  assert.equal(step.completed.length, 0);
  step = advanceContract(step.contracts, "bounty", 1);
  assert.equal(step.completed.length, 0);
  step = advanceContract(step.contracts, "bounty", 1);
  assert.equal(step.completed.length, 1, "third kill completes BOUNTY");
  const bounty = step.contracts.find((c) => c.id === "bounty");
  assert.equal(bounty?.progress, 3);
  assert.equal(bounty?.done, true);

  const repeated = advanceContract(step.contracts, "bounty", 5);
  assert.equal(repeated.completed.length, 0, "a completed contract cannot re-complete");
  assert.equal(repeated.contracts.find((c) => c.id === "bounty")?.progress, 3);
});

test("the timed contract advances with match time and completes at 3:00", () => {
  const contracts = rollContracts(() => 0, poi, 6);
  const survivor = contracts.find((c) => c.id === "survivor");
  assert.ok(survivor, "survivor must be rolled");
  assert.equal(survivor.unit, "time");
  assert.equal(survivor.target, 180);

  let step = tickContracts(contracts, 179.9);
  const afterOneFrame = step.contracts.find((c) => c.id === "survivor");
  assert.equal(afterOneFrame?.done, false, "not complete before 3:00");
  // 5E added MOST WANTED, which also runs on a clock (2:00) — so the assertion is
  // about the survivor contract, not about "nothing completed at all".
  assert.equal(step.completed.some((c) => c.id === "survivor"), false);

  step = tickContracts(step.contracts, 0.1);
  const finished = step.contracts.find((c) => c.id === "survivor");
  assert.equal(finished?.done, true, "complete at 3:00");
  assert.equal(finished?.progress, 180);
  assert.equal(step.completed.filter((c) => c.id === "survivor").length, 1);

  // Count contracts are not affected by ticking.
  const bountyBefore = step.contracts.find((c) => c.id === "bounty")?.progress;
  const ticked = tickContracts(step.contracts, 10);
  assert.equal(ticked.contracts.find((c) => c.id === "bounty")?.progress, bountyBefore);
});

test("recon completes at the bound POI and not at the old hard-coded spot", () => {
  assert.equal(atReconTarget(poi.x, poi.z, poi), true);
  assert.equal(atReconTarget(poi.x + 24, poi.z, poi), true);
  assert.equal(atReconTarget(poi.x + 26, poi.z, poi), false);
  // (300, -350) is Verdansk Heights in the current map; the point of the test
  // is that the radius is evaluated against the *rolled* POI, not a constant.
  const other = { name: "DOWNTOWN", x: -250, z: -150 };
  assert.equal(atReconTarget(poi.x, poi.z, other), false);
  assert.equal(atReconTarget(other.x, other.z, other), true);
});

/* ------------------------------------------------------------ 1.3 / 1.10 */
