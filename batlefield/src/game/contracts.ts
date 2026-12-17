// ============================================================
// CONTRACTS — definitions, rolling and progression (pure)
// ============================================================
//
// The live engine used to carry two stubs: `updateContractsPassive()` was a
// no-op ("future timed contracts") and the recon contract tested a hard-coded
// coordinate at `y > 40`, which the map could not always satisfy.
//
// This module owns the definitions and the maths; `Game` owns the rewards and
// the announcements. There is no three.js or DOM import here, so
// `scripts/verify-logic.ts` can prove the progression head-lessly.

import type { ContractState } from "./types";

export type ContractId = "bounty" | "scavenger" | "recon" | "supply" | "survivor";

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
  /** Progress needed to complete the contract (kills, items, seconds…). */
  target: number;
  describe: (poi: ContractPoi) => string;
}

/** How far from the bound POI counts as "reached". */
export const RECON_RADIUS_M = 25;

/** Contracts offered per match. */
export const CONTRACTS_PER_MATCH = 2;

export const SURVIVOR_SECONDS = 180;

export const CONTRACT_DEFS: readonly ContractDef[] = [
  {
    id: "bounty",
    name: "BOUNTY",
    unit: "count",
    target: 3,
    describe: () => "Eliminate 3 hostiles",
  },
  {
    id: "scavenger",
    name: "SCAVENGER",
    unit: "count",
    target: 6,
    describe: () => "Collect 6 supply items",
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

export function contractDef(id: ContractId): ContractDef {
  const def = CONTRACT_DEFS.find((d) => d.id === id);
  if (!def) throw new Error(`Unknown contract: ${id}`);
  return def;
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
  const pool = CONTRACT_DEFS.map((def) => ({
    id: def.id,
    name: def.name,
    desc: def.describe(poi),
    progress: 0,
    target: def.target,
    done: false,
    rewardClaimed: false,
    unit: def.unit,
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
    const progress = c.progress + amount;
    const done = progress >= c.target;
    const updated: ContractState = { ...c, progress: done ? c.target : progress, done };
    if (done) completed.push(updated);
    return updated;
  });
  return { contracts: next, completed };
}

/**
 * Ticks time-based contracts (SURVIVOR). `dt` is seconds of match time; it is
 * ignored for contracts that are already complete or count-based.
 */
export function tickContracts(contracts: readonly ContractState[], dt: number): ContractStep {
  if (!Number.isFinite(dt) || dt <= 0) return { contracts: [...contracts], completed: [] };
  const completed: ContractState[] = [];
  const next = contracts.map((c) => {
    if (c.done || c.unit !== "time") return c;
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

/** Convenience for the HUD: seconds as `m:ss`. */
export function formatContractTime(seconds: number): string {
  const s = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) : 0;
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}
