// ============================================================
// PROGRESSION — the single source of truth for XP and career rollups
// ============================================================
//
// Before this module existed the curve `800 + (level - 1) * 350` lived in three
// places (`GameApp.tsx`, `api/matches/route.ts` and, implicitly, the end-screen
// placement bands) and the career rollup existed twice with subtly different
// rules. Any drift between those copies silently corrupted player level and
// win/death totals, so everything numeric about progression now lives here and
// is imported by the client, the API route and the verification script.
//
// Rules this module guarantees:
//  - no `NaN`/`Infinity`/negative value can leave any exported function;
//  - the level-up loop is bounded (it can never spin forever, however large the
//    payload), and `MAX_LEVEL` is terminal;
//  - `deaths` advances only when the player actually died (`died === true`), so
//    winning a match no longer counts as a death;
//  - aggregate maths is purely functional and platform independent.

import type { MatchEndStats } from "../game/types";

/* ------------------------------- curve -------------------------------- */

/** Highest reachable level. XP stops accumulating at the cap (no rollover). */
export const MAX_LEVEL = 100;

/** XP required to advance from `level` to `level + 1`. */
const BASE_XP = 800;
const XP_STEP = 350;

/** Hard cap on XP attributable to a single match (anti-abuse + overflow guard). */
export const MAX_XP_GAIN = 50_000;

/** Matches placing at or above this value count toward `topFives`. */
export const TOP_FIVE_PLACEMENT = 5;

/** Per-match input caps, shared by the API validators and the rollup. */
export const MATCH_LIMITS = {
  kills: 100,
  damage: 100_000,
  contracts: 20,
  revives: 20,
  durationSec: 7_200,
  teams: 100,
} as const;

/** XP awarded purely for where the player finished. */
export function placementXp(placement: number, won: boolean): number {
  if (won) return 600;
  const place = clampInt(placement, 1, 999);
  if (place <= 5) return 250;
  if (place <= 10) return 120;
  return 40;
}

/** XP required to advance out of `level`. Always a positive finite integer. */
export function xpForLevel(level: number): number {
  const l = clampInt(level, 1, MAX_LEVEL);
  return BASE_XP + (l - 1) * XP_STEP;
}

export interface LevelState {
  level: number;
  xp: number;
}

export interface XpResult extends LevelState {
  leveledUp: boolean;
  levelsGained: number;
}

/**
 * Applies `gained` XP to a level/xp pair and rolls the level up while the
 * threshold is met. Bounded by `MAX_LEVEL`, so even `applyXp(state, 1e12)`
 * terminates immediately.
 */
export function applyXp(state: LevelState, gained: number): XpResult {
  let level = clampInt(state.level, 1, MAX_LEVEL);
  let xp = clampInt(state.xp, 0, Number.MAX_SAFE_INTEGER);
  const gain = clampInt(gained, 0, MAX_XP_GAIN);

  xp += gain;
  let levelsGained = 0;
  while (level < MAX_LEVEL && xp >= xpForLevel(level) && levelsGained < MAX_LEVEL) {
    xp -= xpForLevel(level);
    level += 1;
    levelsGained += 1;
  }
  if (level >= MAX_LEVEL) {
    // Terminal level: keep the bar visibly full instead of overflowing.
    level = MAX_LEVEL;
    xp = Math.min(xp, xpForLevel(MAX_LEVEL) - 1);
  }

  return { level, xp, leveledUp: levelsGained > 0, levelsGained };
}

/* -------------------------------- ranks ------------------------------- */

/**
 * Career rank ladder.
 *
 * One table, one function: the lobby, the barracks screen, the leaderboard and
 * the verification script all read the rank title from here, so a title can
 * never disagree with the level that produced it. Every entry is a *minimum*
 * level; the last entry covers everything up to `MAX_LEVEL`.
 */
export const RANKS: readonly { minLevel: number; title: string }[] = [
  { minLevel: 1, title: "RECRUIT" },
  { minLevel: 3, title: "PRIVATE" },
  { minLevel: 6, title: "SPECIALIST" },
  { minLevel: 10, title: "CORPORAL" },
  { minLevel: 14, title: "SERGEANT" },
  { minLevel: 19, title: "STAFF SERGEANT" },
  { minLevel: 25, title: "LIEUTENANT" },
  { minLevel: 32, title: "CAPTAIN" },
  { minLevel: 40, title: "MAJOR" },
  { minLevel: 50, title: "COLONEL" },
  { minLevel: 60, title: "COMMANDER" },
  { minLevel: 75, title: "WARLORD" },
  { minLevel: 90, title: "LEGEND" },
];

export interface RankInfo {
  title: string;
  /** Level at which the current rank was earned. */
  minLevel: number;
  /** Next rank's title, or `null` at the top of the ladder. */
  nextTitle: string | null;
  /** Level required for the next rank, or `null` at the top of the ladder. */
  nextLevel: number | null;
  /** Whole levels still needed for the next rank (0 when there is none). */
  levelsToNext: number;
}

/**
 * Rank for a level. Non-finite or out-of-range input is clamped to the ladder,
 * so a corrupted profile row can never produce `undefined` in the UI.
 */
export function rankTitle(level: number): string {
  return rankInfo(level).title;
}

/** Full rank read-out for a level, including the next rung for the progress bar. */
export function rankInfo(level: number): RankInfo {
  const lvl = clampInt(level, 1, MAX_LEVEL);
  let index = 0;
  for (let i = 0; i < RANKS.length; i++) {
    if (lvl >= RANKS[i].minLevel) index = i;
  }
  const current = RANKS[index];
  const next = RANKS[index + 1] ?? null;
  return {
    title: current.title,
    minLevel: current.minLevel,
    nextTitle: next ? next.title : null,
    nextLevel: next ? next.minLevel : null,
    levelsToNext: next ? Math.max(0, next.minLevel - lvl) : 0,
  };
}

/* ------------------------------ career -------------------------------- */

/**
 * The career aggregate columns. Field names match the `profiles` table so a
 * database row can be mapped to `CareerProfile` (and back) without a translation
 * table; the client keeps the same shape in state.
 */
export interface CareerProfile {
  level: number;
  xp: number;
  kills: number;
  deaths: number;
  wins: number;
  topFives: number;
  matchesPlayed: number;
  damageDealt: number;
  bestPlacement: number | null;
  headshots: number;
  contracts: number;
  revives: number;
}

/** Everything one finished match contributes to the career. */
export interface MatchOutcome {
  placement: number;
  totalTeams: number;
  kills: number;
  damage: number;
  won: boolean;
  died: boolean;
  headshots: number;
  contracts: number;
  revives: number;
  /** Hit rate in percent (0–100). */
  accuracy: number;
  durationSec: number;
  xpGained: number;
}

export interface CareerRollup {
  career: CareerProfile;
  leveledUp: boolean;
  levelsGained: number;
}

/** Career with every field forced to a sane, finite value. */
export function sanitizeCareer(input: Partial<CareerProfile> | null | undefined): CareerProfile {
  const src = input ?? {};
  const best = typeof src.bestPlacement === "number" && Number.isFinite(src.bestPlacement)
    ? clampInt(src.bestPlacement, 1, MATCH_LIMITS.teams)
    : null;
  return {
    level: clampInt(src.level ?? 1, 1, MAX_LEVEL),
    xp: clampInt(src.xp ?? 0, 0, Number.MAX_SAFE_INTEGER),
    kills: clampInt(src.kills ?? 0, 0, Number.MAX_SAFE_INTEGER),
    deaths: clampInt(src.deaths ?? 0, 0, Number.MAX_SAFE_INTEGER),
    wins: clampInt(src.wins ?? 0, 0, Number.MAX_SAFE_INTEGER),
    topFives: clampInt(src.topFives ?? 0, 0, Number.MAX_SAFE_INTEGER),
    matchesPlayed: clampInt(src.matchesPlayed ?? 0, 0, Number.MAX_SAFE_INTEGER),
    damageDealt: clampInt(src.damageDealt ?? 0, 0, Number.MAX_SAFE_INTEGER),
    bestPlacement: best,
    headshots: clampInt(src.headshots ?? 0, 0, Number.MAX_SAFE_INTEGER),
    contracts: clampInt(src.contracts ?? 0, 0, Number.MAX_SAFE_INTEGER),
    revives: clampInt(src.revives ?? 0, 0, Number.MAX_SAFE_INTEGER),
  };
}

/**
 * Rolls one match into a career. The exact same function runs on the server
 * (authoritative) and in the browser (offline mode), which is what makes an
 * offline match and an online match produce identical numbers.
 */
export function rollUpCareer(
  career: CareerProfile,
  outcome: MatchOutcome,
): CareerRollup {
  const base = sanitizeCareer(career);
  const totalTeams = clampInt(outcome.totalTeams, 1, MATCH_LIMITS.teams);
  const placement = clampInt(outcome.placement, 1, totalTeams);
  // A win is by definition first place; never let payloads rank a win lower.
  const won = outcome.won && placement === 1;
  const xp = applyXp({ level: base.level, xp: base.xp }, outcome.xpGained);
  const kills = clampInt(outcome.kills, 0, MATCH_LIMITS.kills);

  const next: CareerProfile = {
    level: xp.level,
    xp: xp.xp,
    kills: base.kills + kills,
    // The bug this fixes: `deaths` used to advance on every match.
    deaths: base.deaths + (outcome.died ? 1 : 0),
    wins: base.wins + (won ? 1 : 0),
    topFives: base.topFives + (placement <= TOP_FIVE_PLACEMENT ? 1 : 0),
    matchesPlayed: base.matchesPlayed + 1,
    damageDealt: base.damageDealt + clampInt(outcome.damage, 0, MATCH_LIMITS.damage),
    bestPlacement:
      base.bestPlacement === null ? placement : Math.min(base.bestPlacement, placement),
    headshots: base.headshots + Math.min(clampInt(outcome.headshots, 0, MATCH_LIMITS.kills), kills),
    contracts: base.contracts + clampInt(outcome.contracts, 0, MATCH_LIMITS.contracts),
    revives: base.revives + clampInt(outcome.revives, 0, MATCH_LIMITS.revives),
  };

  return { career: next, leveledUp: xp.leveledUp, levelsGained: xp.levelsGained };
}

/** Bridges the engine's end-of-match payload to the shared outcome shape. */
export function toMatchOutcome(stats: MatchEndStats): MatchOutcome {
  return {
    placement: stats.placement,
    totalTeams: stats.totalTeams,
    kills: stats.kills,
    damage: stats.damage,
    won: stats.won,
    died: stats.died,
    headshots: stats.headshots,
    contracts: stats.contracts,
    revives: stats.revives,
    accuracy: stats.accuracy,
    durationSec: stats.durationSec,
    xpGained: stats.totalXp,
  };
}

/** Hit rate in whole percent, clamped to 0–100 and safe with zero shots. */
export function accuracyPercent(hits: number, shots: number): number {
  const h = clampInt(hits, 0, Number.MAX_SAFE_INTEGER);
  const s = clampInt(shots, 0, Number.MAX_SAFE_INTEGER);
  if (s === 0) return 0;
  return clampInt(Math.round((h / s) * 100), 0, 100);
}

/* ------------------------------ helpers ------------------------------- */

/** Coerces to an integer inside `[min, max]`; non-finite input becomes `min`. */
export function clampInt(value: number, min: number, max: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : min;
  if (n < min) return min;
  if (n > max) return max;
  return n;
}
