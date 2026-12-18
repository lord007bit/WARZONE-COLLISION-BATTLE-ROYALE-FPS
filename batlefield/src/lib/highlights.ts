// ============================================================
// HIGHLIGHTS — "best moment" and "next unlock" (task 5L)
// ============================================================
//
// The end screen already reports what happened. These two helpers answer the
// questions a player actually asks afterwards: *what was the best thing I did*
// and *what do I get next*. Both are pure functions of a finished match and the
// career blob, so the answers are the same offline and online, and a test can
// pin them.

import { MEDALS, nextMedal, dayKey, dailyBoard, type MedalDef } from "./medals";
import type { CareerMeta } from "./career-meta";

/** The subset of the end screen payload the highlight rules read. */
export interface HighlightInput {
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
}

export interface Highlight {
  /** Short, uppercase, headline-sized. */
  title: string;
  /** One line of evidence — always a number from this match. */
  detail: string;
}

/**
 * The best moment of a match, in priority order.
 *
 * Ordered so the most *unusual* achievement wins: a win beats a kill streak,
 * because wins are rarer. Every branch is backed by a stat the player can see
 * elsewhere on the same screen.
 */
export function bestMoment(stats: HighlightInput): Highlight {
  if (stats.won) {
    return { title: "LAST SQUAD STANDING", detail: `#1 of ${stats.totalTeams} — the island is yours` };
  }
  if (stats.placement <= 3) {
    return { title: "PODIUM FINISH", detail: `#${stats.placement} of ${stats.totalTeams} teams` };
  }
  if (stats.kills >= 8) {
    return { title: "ONE-MAN ARMY", detail: `${stats.kills} eliminations in one operation` };
  }
  if (stats.headshots >= 3 && stats.kills > 0 && stats.headshots / stats.kills >= 0.5) {
    return {
      title: "HEADSHOT CLINIC",
      detail: `${stats.headshots} headshots from ${stats.kills} eliminations`,
    };
  }
  if (stats.contracts >= 3) {
    return { title: "CONTRACT SWEEP", detail: `${stats.contracts} contracts completed` };
  }
  if (stats.revives >= 2) {
    return { title: "NO ONE LEFT BEHIND", detail: `${stats.revives} squadmates revived` };
  }
  if (stats.damage >= 1200) {
    return { title: "DAMAGE SPIKE", detail: `${Math.round(stats.damage)} damage dealt` };
  }
  if (stats.kills >= 3) {
    return { title: "CLEAN SWEEP", detail: `${stats.kills} eliminations` };
  }
  if (stats.accuracy >= 60) {
    return { title: "DISCIPLINED FIRE", detail: `${Math.round(stats.accuracy)}% hit rate` };
  }
  if (stats.durationSec >= 600) {
    return { title: "LONG HAUL", detail: `${Math.floor(stats.durationSec / 60)} minutes on the island` };
  }
  if (stats.kills > 0) {
    return { title: "FIRST CONTACT", detail: `${stats.kills} elimination${stats.kills === 1 ? "" : "s"}` };
  }
  return { title: "SURVIVAL", detail: stats.died ? "You made the drop" : "You extracted without a kill" };
}

/** What the player is closest to earning next, in whatever axis is nearest. */
export interface NextUnlock {
  kind: "medal" | "daily";
  title: string;
  /** How much is left, in the axis's own units. */
  remaining: number;
  /** Human-readable requirement / progress line. */
  detail: string;
  /** 0..1 towards the requirement. */
  fraction: number;
}

/**
 * Nearest unlock: the next unearned medal that this match came close to, or the
 * closest incomplete daily order. `null` when everything is already earned.
 */
export function nextUnlock(career: CareerMeta, match: HighlightInput, now = Date.now()): NextUnlock | null {
  const board = dailyBoard(career.challenges, dayKey(now));
  const dailyCandidates = board
    .filter((entry) => !entry.claimed)
    .map((entry) => ({
      kind: "daily" as const,
      title: entry.def.name,
      remaining: entry.def.target - entry.progress,
      fraction: Math.min(1, entry.progress / entry.def.target),
      detail: `${Math.round(entry.progress)}/${entry.def.target} · ${entry.complete ? "ready to claim" : entry.def.metric}`,
    }))
    .sort((a, b) => a.remaining - b.remaining);

  const medal = nextMedal(career.medals);
  const medalCandidate: NextUnlock | null = medal
    ? {
        kind: "medal",
        title: medal.name,
        // Medals are predicates, so "remaining" is a flat 1 until it lands.
        remaining: 1,
        fraction: 0,
        detail: medal.desc,
      }
    : null;

  // A ready-to-claim daily always wins: it is one click away.
  const ready = dailyCandidates.find((entry) => entry.remaining <= 0);
  if (ready) return ready;
  if (dailyCandidates.length > 0) return dailyCandidates[0];
  if (medalCandidate) return medalCandidate;
  void match;
  return null;
}

/** Medal defs for a list of ids, in table order (for the end-screen strip). */
export function medalDefs(ids: readonly string[]): MedalDef[] {
  const wanted = new Set(ids);
  return MEDALS.filter((medal) => wanted.has(medal.id));
}
