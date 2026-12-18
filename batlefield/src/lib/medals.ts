// ============================================================
// MEDALS, DAILY CHALLENGES AND CALLING CARDS (task 5L)
// ============================================================
//
// Progression has to survive three awkward facts:
//
//   1. a match is *one* object of statistics, and a medal is a claim about
//      that object — so medals are predicates over `MedalMatch`, not flags the
//      engine sets while playing;
//   2. a player can finish a match twice (crash, reload, retry) and must not be
//      paid twice — so `award()` takes the medals already held and returns
//      only the new ones, and the caller persists the union;
//   3. dailies must be the *same* three challenges for everyone on a given day
//      and must not be double-claimable offline — so the day's set is a pure
//      function of the date string, and `claim()` needs both the day and the
//      already-claimed list.
//
// Everything here is pure: no React, no DOM, no storage, no clock of its own
// (the caller passes `now`). `medals.test.ts` pins all of it.

import { mulberry32 } from "@/game/utils";

/** A finished match, reduced to what a medal can be about. */
export interface MedalMatch {
  placement: number;
  totalTeams: number;
  kills: number;
  damage: number;
  headshots: number;
  contracts: number;
  revives: number;
  accuracy: number;
  durationSec: number;
  won: boolean;
  died: boolean;
  /** Highest number of kills inside `MULTI_KILL_WINDOW` seconds. */
  bestMultiKill: number;
  /** Metres of the longest elimination. */
  longestKill: number;
  /** True when the player was revived at least once. */
  revived: boolean;
  /** True when the player finished a match with a vehicle kill. */
  vehicleKill: boolean;
}

export const MULTI_KILL_WINDOW = 4;

export type MedalRarity = "common" | "rare" | "epic" | "legendary";

export interface MedalDef {
  id: string;
  name: string;
  /** One line shown on the toast and in the career grid. */
  desc: string;
  rarity: MedalRarity;
  /** XP paid once, the first time it is earned. */
  xp: number;
  earned: (m: MedalMatch) => boolean;
}

export const MEDAL_XP: Record<MedalRarity, number> = {
  common: 150,
  rare: 350,
  epic: 650,
  legendary: 1_200,
};

const medal = (
  id: string,
  name: string,
  desc: string,
  rarity: MedalRarity,
  earned: (m: MedalMatch) => boolean,
): MedalDef => ({ id, name, desc, rarity, xp: MEDAL_XP[rarity], earned });

/**
 * The eighteen medals.
 *
 * Deliberately spread across three kinds of play — a win, a fight and a story —
 * so a player who is bad at aiming can still finish a session with something
 * new. Every threshold is a number a match report can already prove.
 */
export const MEDALS: readonly MedalDef[] = [
  medal("champion", "CHAMPION", "Win a match", "legendary", (m) => m.won),
  medal("top-five", "FINAL FIVE", "Place in the top five", "common", (m) => m.placement <= 5),
  medal("podium", "PODIUM", "Place in the top three", "rare", (m) => m.placement <= 3),
  medal("solo-survivor", "LAST BREATH", "Win without being revived", "epic", (m) => m.won && !m.revived),
  medal("double-kill", "DOUBLE DOWN", "Two kills inside four seconds", "common", (m) => m.bestMultiKill >= 2),
  medal("triple-kill", "TRIPLE THREAT", "Three kills inside four seconds", "rare", (m) => m.bestMultiKill >= 3),
  medal("quad-kill", "CLEAN SWEEP", "Four kills inside four seconds", "legendary", (m) => m.bestMultiKill >= 4),
  medal("sharpshooter", "SHARPSHOOTER", "A headshot elimination", "common", (m) => m.headshots >= 1),
  medal("headhunter", "HEADHUNTER", "Five headshot eliminations", "epic", (m) => m.headshots >= 5),
  medal("gunslinger", "GUNSLINGER", "Five eliminations", "rare", (m) => m.kills >= 5),
  medal("one-man-army", "ONE MAN ARMY", "Ten eliminations", "legendary", (m) => m.kills >= 10),
  medal("marksman", "MARKSMAN", "A 120 m elimination", "rare", (m) => m.longestKill >= 120),
  medal("demolition", "DEMOLITION", "Destroy a vehicle with its crew inside", "rare", (m) => m.vehicleKill),
  medal("contractor", "CONTRACTOR", "Finish three contracts in a match", "common", (m) => m.contracts >= 3),
  medal("guardian", "GUARDIAN", "Revive two squadmates", "rare", (m) => m.revives >= 2),
  medal("surgeon", "FIELD SURGEON", "Revive three squadmates", "epic", (m) => m.revives >= 3),
  medal("deadeye", "DEAD EYE", "Finish at 60 % accuracy with a kill", "epic", (m) => m.accuracy >= 60 && m.kills >= 1),
  medal("marathon", "MARATHON", "Survive twelve minutes", "common", (m) => m.durationSec >= 720 && !m.died),
];

export const MEDAL_BY_ID: Record<string, MedalDef> = Object.fromEntries(MEDALS.map((m) => [m.id, m]));

/** True when `match` satisfies this medal (an unknown id is never earned). */
export function medalEarned(id: string, match: MedalMatch): boolean {
  const def = MEDAL_BY_ID[id];
  return def ? def.earned(match) : false;
}

/** Every medal this match earned, in table order (rarity rises down the list). */
export function earnedMedals(match: MedalMatch): string[] {
  return MEDALS.filter((m) => m.earned(match)).map((m) => m.id);
}

/**
 * The medals a match newly earned.
 *
 * "Awarded once per match" is really "awarded once, ever": replaying the same
 * statistics — which a retried POST does — returns an empty list, so XP cannot
 * be farmed by refreshing the end screen.
 */
export function newlyEarned(match: MedalMatch, already: readonly string[]): MedalDef[] {
  const held = new Set(already);
  return earnedMedals(match)
    .filter((id) => !held.has(id))
    .map((id) => MEDAL_BY_ID[id]);
}

/** XP for a list of medal ids (used by the end screen and the rollup). */
export function medalXp(ids: readonly string[]): number {
  return ids.reduce((sum, id) => sum + (MEDAL_BY_ID[id]?.xp ?? 0), 0);
}

/** The next medal worth chasing: the cheapest one not yet held. */
export function nextMedal(held: readonly string[]): MedalDef | null {
  const have = new Set(held);
  const missing = MEDALS.filter((m) => !have.has(m.id));
  if (missing.length === 0) return null;
  return missing.reduce((best, m) => (m.xp < best.xp ? m : best), missing[0]);
}

/** Progress through the medal set, 0..1. */
export function medalCompletion(held: readonly string[]): { earned: number; total: number; fraction: number } {
  const have = new Set(held.filter((id) => id in MEDAL_BY_ID));
  const total = MEDALS.length;
  return { earned: have.size, total, fraction: have.size / total };
}

// ------------------------------------------------------------
// daily challenges
// ------------------------------------------------------------

/** The statistic a challenge measures, all of which a match reports. */
export type ChallengeMetric = "kills" | "headshots" | "damage" | "contracts" | "revives" | "accuracy" | "survive" | "placement";

export interface ChallengeDef {
  id: string;
  name: string;
  metric: ChallengeMetric;
  target: number;
  xp: number;
  /** Read the metric out of a match; matches aggregate, so a top-5 is a 1. */
  read: (m: MedalMatch) => number;
}

const challenge = (
  id: string,
  name: string,
  metric: ChallengeMetric,
  target: number,
  xp: number,
  read: (m: MedalMatch) => number,
): ChallengeDef => ({ id, name, metric, target, xp, read });

/**
 * Twenty-four challenges, two per metric axis.
 *
 * The set is large on purpose: three are drawn per day, so a player sees a
 * different board every few days, and no single challenge type can dominate.
 */
export const CHALLENGES: readonly ChallengeDef[] = [
  challenge("kills-3", "Field Test", "kills", 3, 250, (m) => m.kills),
  challenge("kills-6", "Clean Sweep", "kills", 6, 450, (m) => m.kills),
  challenge("headshots-2", "Two Taps", "headshots", 2, 300, (m) => m.headshots),
  challenge("headshots-4", "Precision Drill", "headshots", 4, 500, (m) => m.headshots),
  challenge("damage-600", "Pressure", "damage", 600, 250, (m) => m.damage),
  challenge("damage-1200", "Heavy Hitter", "damage", 1200, 450, (m) => m.damage),
  challenge("contracts-2", "Paid Work", "contracts", 2, 300, (m) => m.contracts),
  challenge("contracts-4", "Freelancer", "contracts", 4, 500, (m) => m.contracts),
  challenge("revives-1", "No One Left", "revives", 1, 300, (m) => m.revives),
  challenge("revives-2", "Corpsman", "revives", 2, 450, (m) => m.revives),
  challenge("accuracy-45", "Discipline", "accuracy", 45, 300, (m) => m.accuracy),
  challenge("accuracy-65", "Surgical", "accuracy", 65, 500, (m) => m.accuracy),
  challenge("survive-600", "Ten Minutes", "survive", 600, 300, (m) => m.durationSec),
  challenge("survive-900", "Long Haul", "survive", 900, 500, (m) => m.durationSec),
  challenge("placement-5", "Still Standing", "placement", 1, 300, (m) => (m.placement <= 5 ? 1 : 0)),
  challenge("placement-3", "Podium Finish", "placement", 1, 450, (m) => (m.placement <= 3 ? 1 : 0)),
  challenge("kills-10", "Unstoppable", "kills", 10, 700, (m) => m.kills),
  challenge("headshots-6", "Head Hunter", "headshots", 6, 700, (m) => m.headshots),
  challenge("damage-2000", "Bulldozer", "damage", 2000, 700, (m) => m.damage),
  challenge("contracts-5", "Contractor", "contracts", 5, 700, (m) => m.contracts),
  challenge("revives-3", "Angel", "revives", 3, 700, (m) => m.revives),
  challenge("accuracy-80", "Machine", "accuracy", 80, 700, (m) => m.accuracy),
  challenge("survive-1200", "Twenty Minutes", "survive", 1200, 700, (m) => m.durationSec),
  challenge("placement-1", "Victory", "placement", 1, 900, (m) => (m.won ? 1 : 0)),
];

export const CHALLENGE_BY_ID: Record<string, ChallengeDef> = Object.fromEntries(
  CHALLENGES.map((c) => [c.id, c]),
);

/** Challenges drawn per day. */
export const DAILY_COUNT = 3;

/** UTC day key (`YYYY-MM-DD`); the daily board turns over at midnight UTC. */
export function dayKey(now: number): string {
  const t = Number.isFinite(now) ? now : Date.now();
  return new Date(t).toISOString().slice(0, 10);
}

/** FNV-1a: a tiny, stable hash so a day's board is the same everywhere. */
function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * The three challenges for a day.
 *
 * Pure function of the day string: no `Math.random()`, no server call, so an
 * offline client and a connected one show the same board, and a client that
 * reopens the game an hour later shows the same three again.
 */
export function dailyChallengeIds(day: string): string[] {
  const seed = hashString(`warzone:${day}`);
  const rng = mulberry32(seed);
  const pool = CHALLENGES.map((c) => c.id);
  // Fisher–Yates with the seeded stream; take the first three.
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const swap = pool[i];
    pool[i] = pool[j];
    pool[j] = swap;
  }
  return pool.slice(0, DAILY_COUNT);
}

export function dailyChallenges(day: string): ChallengeDef[] {
  return dailyChallengeIds(day).map((id) => CHALLENGE_BY_ID[id]);
}

/** How far a match got towards a challenge, capped at the target. */
export function challengeProgress(id: string, match: MedalMatch): number {
  const def = CHALLENGE_BY_ID[id];
  if (!def) return 0;
  const value = def.read(match);
  return Math.max(0, Math.min(def.target, Number.isFinite(value) ? value : 0));
}

/** True when this match completed the challenge. */
export function challengeComplete(id: string, match: MedalMatch): boolean {
  const def = CHALLENGE_BY_ID[id];
  return def ? def.read(match) >= def.target : false;
}

/** Persistent daily state: which day, what was claimed, and best progress. */
export interface ChallengeState {
  /** `YYYY-MM-DD` the state belongs to. */
  day: string;
  claimed: string[];
  /** Best progress per challenge id for the current day (0..target). */
  progress: Record<string, number>;
}

export function emptyChallengeState(day: string): ChallengeState {
  return { day, claimed: [], progress: {} };
}

/**
 * Folds a finished match into the daily state.
 *
 * A stale day resets the board (that is the turnover), progress is a maximum
 * rather than a sum, and only challenges in *that day's* set are recorded — a
 * match cannot quietly advance a challenge that is not on the board.
 */
export function recordMatch(state: ChallengeState, day: string, match: MedalMatch): ChallengeState {
  const fresh = state.day === day ? state : emptyChallengeState(day);
  const board = new Set(dailyChallengeIds(day));
  const progress: Record<string, number> = { ...fresh.progress };
  for (const id of board) {
    const value = challengeProgress(id, match);
    if (value > (progress[id] ?? 0)) progress[id] = value;
  }
  return { day, claimed: [...fresh.claimed], progress };
}

/** A challenge the player may claim right now, or `null`. */
export function claimable(state: ChallengeState, day: string, id: string): ChallengeDef | null {
  if (state.day !== day) return null;
  if (!dailyChallengeIds(day).includes(id)) return null;
  if (state.claimed.includes(id)) return null;
  const def = CHALLENGE_BY_ID[id];
  if (!def) return null;
  return (state.progress[id] ?? 0) >= def.target ? def : null;
}

export interface ClaimResult {
  state: ChallengeState;
  /** XP paid by this claim (0 when nothing was claimed). */
  xp: number;
  /** Ids actually claimed (empty when the claim was refused). */
  claimed: string[];
}

/**
 * Claims one or more challenges, once.
 *
 * Refusal is the whole point: the same day + the same id can only ever pay
 * once, so a client that replays the request — or a player who refreshes the
 * page offline — cannot farm XP. Unknown ids, wrong-day boards and unfinished
 * challenges are all refused with `xp: 0` and the state unchanged.
 */
export function claimChallenges(state: ChallengeState, day: string, ids: readonly string[]): ClaimResult {
  const claimed: string[] = [];
  let xp = 0;
  let next: ChallengeState = state;
  for (const id of ids) {
    const def = claimable(next, day, id);
    if (!def) continue;
    claimed.push(id);
    xp += def.xp;
    next = { ...next, claimed: [...next.claimed, id] };
  }
  return { state: next, xp, claimed };
}

/** Every challenge on today's board with its state, for the UI. */
export interface DailyBoardEntry {
  def: ChallengeDef;
  progress: number;
  complete: boolean;
  claimed: boolean;
}

export function dailyBoard(state: ChallengeState, day: string): DailyBoardEntry[] {
  const fresh = state.day === day ? state : emptyChallengeState(day);
  return dailyChallenges(day).map((def) => {
    const progress = Math.min(def.target, fresh.progress[def.id] ?? 0);
    return {
      def,
      progress,
      complete: progress >= def.target,
      claimed: fresh.claimed.includes(def.id),
    };
  });
}

// ------------------------------------------------------------
// calling cards
// ------------------------------------------------------------

export interface CallingCardDef {
  id: string;
  name: string;
  /** What unlocks it, in words (shown while it is locked). */
  requirement: string;
  /** Medal that unlocks the card; `null` means it is unlocked from the start. */
  medal: string | null;
}

export const CALLING_CARDS: readonly CallingCardDef[] = [
  { id: "recruit", name: "RECRUIT", requirement: "Ready from the start", medal: null },
  { id: "survivor", name: "SURVIVOR", requirement: "Earn FINAL FIVE", medal: "top-five" },
  { id: "champion", name: "CHAMPION", requirement: "Win a match", medal: "champion" },
  { id: "headhunter", name: "HEADHUNTER", requirement: "Earn HEADHUNTER", medal: "headhunter" },
  { id: "gunslinger", name: "GUNSLINGER", requirement: "Earn GUNSLINGER", medal: "gunslinger" },
  { id: "guardian", name: "GUARDIAN", requirement: "Earn GUARDIAN", medal: "guardian" },
  { id: "marksman", name: "MARKSMAN", requirement: "Earn MARKSMAN", medal: "marksman" },
  { id: "army", name: "ONE MAN ARMY", requirement: "Earn ONE MAN ARMY", medal: "one-man-army" },
];

export const DEFAULT_CALLING_CARD = "recruit";

export function callingCardById(id: unknown): CallingCardDef {
  return CALLING_CARDS.find((c) => c.id === id) ?? CALLING_CARDS[0];
}

/** Cards the given medals unlock (the default is always available). */
export function unlockedCallingCards(heldMedals: readonly string[]): CallingCardDef[] {
  const held = new Set(heldMedals);
  return CALLING_CARDS.filter((c) => c.medal === null || held.has(c.medal));
}

/** A picked card, clamped to one the player actually owns. */
export function pickCallingCard(id: unknown, heldMedals: readonly string[]): string {
  const owned = new Set(unlockedCallingCards(heldMedals).map((c) => c.id));
  return typeof id === "string" && owned.has(id) ? id : DEFAULT_CALLING_CARD;
}
