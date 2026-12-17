// ============================================================
// CONTRACTS — six contract types, stage chains and threat maths (5E)
// ============================================================
//
// Phase 5E turned the two-contract prototype into a proper objective system, and
// this module is where the rules live because contracts are the one part of the
// match that must survive being reasoned about:
//
//   • **six types**, two offered per match: BOUNTY (kills), MOST WANTED (you are
//     the target, survive), SCAVENGER (a three-stage chain), RECON (reach a POI),
//     SUPPLY (open a drop) and SURVIVOR (a timer);
//   • **stages** for the chain contracts, so "collect 6" becomes three readable
//     beats instead of one long bar;
//   • **threat distance** for the bounty-style contracts — a live number the HUD
//     turns into a proximity meter (closer = brighter = worse for you);
//   • **no three.js and no DOM**, so the whole progression is provable head-lessly.
//
// `Game` owns the rewards, the announcements and the world interaction; it only
// asks this module what a step means.

import type { ContractState } from "./types";

export type ContractId =
  | "bounty"
  | "mostWanted"
  | "scavenger"
  | "recon"
  | "supply"
  | "survivor";

/** A point of interest the `recon` contract can be bound to. */
export interface ContractPoi {
  name: string;
  x: number;
  z: number;
}

export type ContractUnit = "count" | "time";

export interface ContractDef {
  id: ContractId;
  name: string;
  unit: ContractUnit;
  /** Progress needed per stage (or in total when the contract has no stages). */
  target: number;
  /** Stages in the chain; `undefined`/1 means a single bar. */
  stages?: number;
  describe: (poi: ContractPoi) => string;
}

/** How far from the bound POI counts as "reached". */
export const RECON_RADIUS_M = 25;

/** Contracts offered per match. */
export const CONTRACTS_PER_MATCH = 2;

export const SURVIVOR_SECONDS = 180;

/** MOST WANTED: how long you must stay alive once marked. */
export const MOST_WANTED_SECONDS = 120;

/** SCAVENGER: items per stage, and how many stages. */
export const SCAVENGER_PER_STAGE = 2;
export const SCAVENGER_STAGES = 3;

/** Threat meter bands: metres at which the read-out is "safe" and "critical". */
export const THREAT_SAFE_M = 220;
export const THREAT_CRITICAL_M = 35;

export const CONTRACT_DEFS: readonly ContractDef[] = [
  {
    id: "bounty",
    name: "BOUNTY",
    unit: "count",
    target: 3,
    describe: () => "Eliminate 3 hostiles",
  },
  {
    id: "mostWanted",
    name: "MOST WANTED",
    unit: "time",
    target: MOST_WANTED_SECONDS,
    describe: () => "Survive 2:00 as the marked target",
  },
  {
    id: "scavenger",
    name: "SCAVENGER",
    unit: "count",
    target: SCAVENGER_PER_STAGE,
    stages: SCAVENGER_STAGES,
    describe: () => `Collect ${SCAVENGER_PER_STAGE} items × ${SCAVENGER_STAGES} stages`,
  },
  {
    id: "recon",
    name: "RECON",
    unit: "count",
    target: 1,
    // Bound to a real POI at roll time instead of a hard-coded coordinate.
    describe: (poi) => `Reach ${poi.name}`,
  },
  {
    id: "supply",
    name: "HIGH VALUE",
    unit: "count",
    target: 1,
    describe: () => "Secure a supply drop",
  },
  {
    id: "survivor",
    name: "SURVIVOR",
    unit: "time",
    target: SURVIVOR_SECONDS,
    describe: () => "Stay alive for 3:00",
  },
];

export const CONTRACT_IDS: readonly ContractId[] = CONTRACT_DEFS.map((d) => d.id);

export function contractDef(id: ContractId): ContractDef {
  const def = CONTRACT_DEFS.find((d) => d.id === id);
  if (!def) throw new Error(`Unknown contract: ${id}`);
  return def;
}

export function isContractId(value: unknown): value is ContractId {
  return typeof value === "string" && CONTRACT_DEFS.some((d) => d.id === value);
}

export interface ContractStep {
  contracts: ContractState[];
  /** Contracts that crossed their target on this step, in completion order. */
  completed: ContractState[];
}

/**
 * Rolls `count` distinct contracts for a match.
 *
 * `rng` is injected (the engine passes its seeded generator) so a match's
 * contracts are reproducible; the recon contract is bound to `poi`.
 */
export function rollContracts(
  rng: () => number,
  poi: ContractPoi,
  count: number = CONTRACTS_PER_MATCH,
): ContractState[] {
  const pool: ContractState[] = CONTRACT_DEFS.map((def) => ({
    id: def.id,
    name: def.name,
    desc: def.describe(poi),
    progress: 0,
    target: def.target,
    done: false,
    rewardClaimed: false,
    unit: def.unit,
    stage: def.stages ? 1 : undefined,
    stages: def.stages,
  }));

  // Fisher-Yates with the injected rng: deterministic and unbiased.
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, Math.max(1, Math.min(count, pool.length)));
}

/** True when the given world position is inside the recon contract's POI. */
export function atReconTarget(
  x: number,
  z: number,
  poi: ContractPoi,
  radius: number = RECON_RADIUS_M,
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  return Math.hypot(x - poi.x, z - poi.z) <= radius;
}

/**
 * Advances count-based contracts by `amount`. Returns new objects; the input
 * array is never mutated, so React state and the engine can share it safely.
 *
 * Stage chains advance one stage at a time and reset the bar; only the final
 * stage sets `done`, so a three-stage scavenger run completes exactly once.
 */
export function advanceContract(
  contracts: readonly ContractState[],
  id: ContractId,
  amount = 1,
): ContractStep {
  if (!Number.isFinite(amount) || amount <= 0) return { contracts: [...contracts], completed: [] };
  const completed: ContractState[] = [];
  const next = contracts.map((c) => {
    if (c.id !== id || c.done) return c;
    const target = c.target > 0 ? c.target : 1;
    const total = c.progress + amount;
    const stages = c.stages ?? 1;
    if (stages > 1) {
      let stage = c.stage ?? 1;
      let progress = total;
      while (progress >= target && stage < stages) {
        progress -= target;
        stage += 1;
      }
      const done = stage >= stages && progress >= target;
      const updated: ContractState = {
        ...c,
        stage,
        progress: done ? target : progress,
        done,
      };
      if (done) completed.push(updated);
      return updated;
    }
    const done = total >= target;
    const updated: ContractState = { ...c, progress: done ? target : total, done };
    if (done) completed.push(updated);
    return updated;
  });
  return { contracts: next, completed };
}

/**
 * Ticks time-based contracts (SURVIVOR, MOST WANTED).
 *
 * MOST WANTED only counts while the player is actually the marked target, so the
 * caller gates it with `wanted`. Passing `wanted: false` freezes the bar rather
 * than resetting it: losing the tag is a pause, not a punishment.
 */
export function tickContracts(
  contracts: readonly ContractState[],
  dt: number,
  opts: { wanted?: boolean } = {},
): ContractStep {
  if (!Number.isFinite(dt) || dt <= 0) return { contracts: [...contracts], completed: [] };
  const completed: ContractState[] = [];
  const next = contracts.map((c) => {
    if (c.done || c.unit !== "time") return c;
    if (c.id === "mostWanted" && opts.wanted === false) return c;
    const progress = c.progress + dt;
    const done = progress >= c.target;
    const updated: ContractState = {
      ...c,
      progress: done ? c.target : Math.round(progress * 10) / 10,
      done,
    };
    if (done) completed.push(updated);
    return updated;
  });
  return { contracts: next, completed };
}

/**
 * The Bounty threat meter: 0 (far away, comfortable) to 1 (they are on top of
 * you). Reversed on purpose — a *nearer* hostile is a *higher* threat number.
 */
export function threatLevel(distanceM: number): number {
  if (!Number.isFinite(distanceM)) return 0;
  const d = Math.max(0, distanceM);
  if (d >= THREAT_SAFE_M) return 0;
  if (d <= THREAT_CRITICAL_M) return 1;
  return Math.round((1 - (d - THREAT_CRITICAL_M) / (THREAT_SAFE_M - THREAT_CRITICAL_M)) * 100) / 100;
}

/** True when a contract is a bounty-style hunt (drives the threat meter). */
export function hasThreatMeter(id: ContractId): boolean {
  return id === "bounty" || id === "mostWanted";
}

/** Convenience for the HUD: seconds as `m:ss`. */
export function formatContractTime(seconds: number): string {
  const s = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) : 0;
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

/** The stage label for a chain contract, e.g. `STAGE 2/3`. */
export function stageLabel(c: ContractState): string {
  const stages = c.stages ?? 1;
  if (stages <= 1) return "";
  return `STAGE ${c.stage ?? 1}/${stages}`;
}
