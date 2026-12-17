// ============================================================
// CONTRACTS 2.0 — six types, stage chains and the threat meter (Phase 5E)
// ============================================================
//
// The prototype had two contracts and a single bar. 5E makes them a system, which
// introduces the classic objectives bugs: a chain that completes on the wrong
// stage, a timer that keeps counting after the player dies, a threat meter that
// reads backwards. Each of those is a pure-function property here:
//
//   • **six types**, two per match, never duplicated, always with a description;
//   • **chains advance stage by stage** and complete exactly once;
//   • **time contracts** freeze (not reset) when their condition is false;
//   • **threat** is monotonic in the wrong direction on purpose: nearer is worse.

import assert from "node:assert/strict";
import {
  CONTRACTS_PER_MATCH,
  CONTRACT_DEFS,
  CONTRACT_IDS,
  MOST_WANTED_SECONDS,
  RECON_RADIUS_M,
  SCAVENGER_PER_STAGE,
  SCAVENGER_STAGES,
  SURVIVOR_SECONDS,
  THREAT_CRITICAL_M,
  THREAT_SAFE_M,
  advanceContract,
  atReconTarget,
  contractDef,
  formatContractTime,
  hasThreatMeter,
  isContractId,
  rollContracts,
  stageLabel,
  threatLevel,
  tickContracts,
} from "../../../src/game/contracts";
import type { ContractState } from "../../../src/game/types";
import { mulberry32 } from "../../../src/game/utils";
import { suite, section, test } from "../harness";

const POI = { name: "DOWNTOWN", x: -250, z: -150 };

suite("contracts2");

section("the catalogue");

test("six contract types, two offered", () => {
  assert.equal(CONTRACT_IDS.length, 6);
  assert.deepEqual([...CONTRACT_IDS].sort(), [
    "bounty",
    "mostWanted",
    "recon",
    "scavenger",
    "supply",
    "survivor",
  ]);
  assert.equal(CONTRACTS_PER_MATCH, 2);
  assert.equal(CONTRACT_IDS.length, 6);
  for (const id of CONTRACT_IDS) {
    const def = contractDef(id);
    assert.equal(def.id, id);
    assert.ok(def.target > 0);
    assert.ok(def.describe(POI).length > 5);
  }
  // Unknown ids are a programming error, not a runtime input.
  assert.throws(() => contractDef("nope" as never), /Unknown contract/);
});

test("id guard accepts only real contracts", () => {
  for (const id of CONTRACT_IDS) assert.equal(isContractId(id), true);
  assert.equal(isContractId("bounties"), false);
  assert.equal(isContractId(1), false);
  assert.equal(isContractId(undefined), false);
});

test("the plan's timings", () => {
  assert.equal(MOST_WANTED_SECONDS, 120);
  assert.equal(SURVIVOR_SECONDS, 180);
  assert.equal(SCAVENGER_STAGES, 3);
  assert.equal(SCAVENGER_PER_STAGE, 2);
  assert.equal(RECON_RADIUS_M, 25);
});

test("only the hunt contracts carry a threat meter", () => {
  assert.equal(hasThreatMeter("bounty"), true);
  assert.equal(hasThreatMeter("mostWanted"), true);
  for (const id of ["scavenger", "recon", "supply", "survivor"] as const) {
    assert.equal(hasThreatMeter(id), false);
  }
});

section("rolling");

test("a roll offers two distinct, well-formed contracts", () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const rolled = rollContracts(mulberry32(seed), POI);
    assert.equal(rolled.length, 2);
    assert.notEqual(rolled[0].id, rolled[1].id);
    for (const c of rolled) {
      assert.equal(c.done, false);
      assert.equal(c.progress, 0);
      assert.ok(c.target > 0);
      assert.ok(c.name.length > 2);
      assert.ok(c.desc.length > 4);
    }
  }
});

test("the recon contract names the POI it was rolled with", () => {
  let found = false;
  for (let seed = 1; seed <= 40 && !found; seed += 1) {
    for (const c of rollContracts(mulberry32(seed), POI, 6)) {
      if (c.id === "recon") {
        assert.match(c.desc, /DOWNTOWN/);
        found = true;
      }
    }
  }
  assert.ok(found, "recon should appear in a six-contract roll");
});

test("rolling more than exists is clamped", () => {
  assert.equal(rollContracts(mulberry32(1), POI, 99).length, 6);
  assert.equal(rollContracts(mulberry32(1), POI, 0).length, 1, "at least one is offered");
});

section("count contracts");

test("a single-bar contract completes exactly at its target", () => {
  const contracts: ContractState[] = [
    { id: "bounty", name: "BOUNTY", desc: "", progress: 0, target: 3, done: false, rewardClaimed: false },
  ];
  let state = contracts;
  let done = 0;
  for (let i = 0; i < 2; i += 1) {
    const step = advanceContract(state, "bounty");
    state = step.contracts;
    done += step.completed.length;
    assert.equal(state[0].done, false);
  }
  const third = advanceContract(state, "bounty");
  assert.equal(third.completed.length, 1);
  assert.equal(third.contracts[0].done, true);
  assert.equal(third.contracts[0].progress, 3, "progress clamps at target");
  // A completed contract never completes twice.
  const again = advanceContract(third.contracts, "bounty");
  assert.equal(again.completed.length, 0);
  assert.equal(done, 0);
});

test("advancing an absent contract is a no-op, and inputs are not mutated", () => {
  const contracts: ContractState[] = [
    { id: "bounty", name: "BOUNTY", desc: "", progress: 1, target: 3, done: false, rewardClaimed: false },
  ];
  const step = advanceContract(contracts, "survivor");
  assert.equal(step.completed.length, 0);
  assert.deepEqual(step.contracts, contracts);
  const inc = advanceContract(contracts, "bounty");
  assert.equal(contracts[0].progress, 1, "the input array is untouched");
  assert.equal(inc.contracts[0].progress, 2);
  // Junk amounts are ignored rather than reversing progress.
  for (const bad of [0, -3, Number.NaN]) {
    assert.equal(advanceContract(contracts, "bounty", bad).contracts[0].progress, 1);
  }
});

test("the scavenger chain advances one stage at a time and completes once", () => {
  let state: ContractState[] = [
    {
      id: "scavenger",
      name: "SCAVENGER",
      desc: "",
      progress: 0,
      target: SCAVENGER_PER_STAGE,
      done: false,
      rewardClaimed: false,
      stage: 1,
      stages: SCAVENGER_STAGES,
    },
  ];
  let completions = 0;
  const snapshots: string[] = [];
  for (let i = 0; i < SCAVENGER_PER_STAGE * SCAVENGER_STAGES; i += 1) {
    const step = advanceContract(state, "scavenger");
    state = step.contracts;
    completions += step.completed.length;
    snapshots.push(`${state[0].stage}:${state[0].progress}:${state[0].done}`);
  }
  assert.equal(state[0].done, true);
  assert.equal(state[0].stage, SCAVENGER_STAGES);
  assert.equal(completions, 1, "six items complete the contract exactly once");
  // Two items finish a stage: the bar resets and the stage advances, so progress
  // never reads 5/2 and the last stage still needs its own pair.
  assert.equal(snapshots[1], "2:0:false");
  assert.equal(snapshots[3], "3:0:false");
  assert.equal(snapshots[5], "3:2:true");
});

test("a chain fed a large amount does not skip its completion", () => {
  let state: ContractState[] = [
    {
      id: "scavenger",
      name: "SCAVENGER",
      desc: "",
      progress: 0,
      target: 2,
      done: false,
      rewardClaimed: false,
      stage: 1,
      stages: 3,
    },
  ];
  const step = advanceContract(state, "scavenger", 6);
  state = step.contracts;
  assert.equal(state[0].done, true);
  assert.equal(step.completed.length, 1);
});

section("time contracts");

test("a timer contract completes when its time is up", () => {
  const contracts: ContractState[] = [
    { id: "survivor", name: "SURVIVOR", desc: "", progress: 0, target: 10, done: false, rewardClaimed: false, unit: "time" },
  ];
  let state = contracts;
  for (let i = 0; i < 9; i += 1) {
    const step = tickContracts(state, 1);
    state = step.contracts;
    assert.equal(state[0].done, false);
  }
  const final = tickContracts(state, 1);
  assert.equal(final.completed.length, 1);
  assert.equal(final.contracts[0].done, true);
  assert.equal(final.contracts[0].progress, 10);
  // Time never runs backwards once complete.
  assert.equal(tickContracts(final.contracts, 5).contracts[0].progress, 10);
});

test("MOST WANTED freezes while the player is not the target", () => {
  const contracts: ContractState[] = [
    { id: "mostWanted", name: "MOST WANTED", desc: "", progress: 0, target: 30, done: false, rewardClaimed: false, unit: "time" },
  ];
  const paused = tickContracts(contracts, 5, { wanted: false });
  assert.equal(paused.contracts[0].progress, 0, "not counting while unmarked");
  const running = tickContracts(contracts, 5, { wanted: true });
  assert.equal(running.contracts[0].progress, 5);
  // A frozen bar is not a reset: progress survives, it does not decay.
  const resumed = tickContracts(paused.contracts, 2, { wanted: true });
  assert.equal(resumed.contracts[0].progress, 2);
});

test("count contracts ignore the time tick", () => {
  const contracts: ContractState[] = [
    { id: "bounty", name: "BOUNTY", desc: "", progress: 0, target: 3, done: false, rewardClaimed: false },
  ];
  assert.equal(tickContracts(contracts, 9).contracts[0].progress, 0);
  for (const bad of [0, -1, Number.NaN]) {
    assert.equal(tickContracts(contracts, bad).contracts[0].progress, 0);
  }
});

section("recon");

test("recon target is a radius, not a point", () => {
  assert.equal(atReconTarget(POI.x, POI.z, POI), true);
  assert.equal(atReconTarget(POI.x + RECON_RADIUS_M, POI.z, POI), true, "the edge counts");
  assert.equal(atReconTarget(POI.x + RECON_RADIUS_M + 1, POI.z, POI), false);
  assert.equal(atReconTarget(Number.NaN, POI.z, POI), false);
  assert.equal(atReconTarget(POI.x, POI.z, POI, 0.5), true);
});

section("threat");

test("threat rises as the hostile closes, and is bounded", () => {
  assert.equal(threatLevel(THREAT_SAFE_M), 0);
  assert.equal(threatLevel(THREAT_SAFE_M + 500), 0);
  assert.equal(threatLevel(THREAT_CRITICAL_M), 1);
  assert.equal(threatLevel(0), 1);
  const far = threatLevel(THREAT_SAFE_M - 1);
  const mid = threatLevel((THREAT_SAFE_M + THREAT_CRITICAL_M) / 2);
  const close = threatLevel(THREAT_CRITICAL_M + 1);
  assert.ok(far < mid && mid < close, `${far} < ${mid} < ${close}`);
  for (const d of [0, 10, 55, 120, 219, 400]) {
    const v = threatLevel(d);
    assert.ok(v >= 0 && v <= 1, `threatLevel(${d}) = ${v}`);
    assert.equal(Math.round(v * 100) / 100, v, "threat is rounded to 2 dp");
  }
  assert.equal(threatLevel(Number.NaN), 0);
});

section("display");

test("stage labels and clocks", () => {
  const chained: ContractState = {
    id: "scavenger",
    name: "SCAVENGER",
    desc: "",
    progress: 1,
    target: 2,
    done: false,
    rewardClaimed: false,
    stage: 2,
    stages: 3,
  };
  assert.equal(stageLabel(chained), "STAGE 2/3");
  assert.equal(stageLabel({ ...chained, stages: undefined }), "");
  assert.equal(formatContractTime(0), "0:00");
  assert.equal(formatContractTime(65), "1:05");
  assert.equal(formatContractTime(180), "3:00");
  assert.equal(formatContractTime(-4), "0:00");
  assert.equal(formatContractTime(Number.NaN), "0:00");
});
