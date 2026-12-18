// ============================================================
// CAREER META — the 5L blob that rides alongside a profile
// ============================================================
//
// Medals, daily challenges, perks and the calling card are all "small state
// about a player", and all four have the same three requirements:
//
//   * they must be **additive**: a database that predates 5L keeps working, so
//     the whole thing is one nullable `jsonb` column with a default;
//   * they must be **strict at the door**: the route validates the blob with
//     `parseCareerMeta` and answers 400 rather than storing garbage;
//   * they must be **hydratable**: a legacy row (no column), a partial blob and
//     a hand-edited one all resolve to a usable value via `sanitizeCareerMeta`.
//
// Pure module: no storage API, no clock. `GameApp` owns the localStorage
// fallback; this module only decides what the value means.

import { CHALLENGES, DAILY_COUNT, dayKey, emptyChallengeState, dailyChallengeIds, callingCardById, DEFAULT_CALLING_CARD, pickCallingCard, type ChallengeState } from "./medals";
import { DEFAULT_PERKS, PERK_BY_ID, parsePerks } from "./perks";

/** How many medals and claims a blob may carry before it is suspicious. */
export const CAREER_LIMITS = {
  medals: 64,
  claimedPerDay: DAILY_COUNT,
  progressKeys: 24,
  callingCardLength: 32,
  dayLength: 10,
  /** Unbanked reward XP (medal + daily claims), capped so a bad blob cannot pay out a fortune. */
  pendingXp: 100_000,
} as const;

export interface CareerMeta {
  /** Medal ids earned, in the order they were first earned. */
  medals: string[];
  /** Today's daily board state (see `ChallengeState`). */
  challenges: ChallengeState;
  /** Equipped perks, at most one per tier. */
  perks: string[];
  /** Chosen calling card id. */
  callingCard: string;
  /**
   * Reward XP that has been shown to the player but not yet banked by the
   * server. Medals and daily claims pay here, the next `POST /api/matches`
   * folds it into `xpGained` and zeroes it — one XP path, no lost rewards, and
   * no way to bank the same medal twice.
   */
  pendingXp: number;
}

/** What a player who has just installed the game has. */
export function defaultCareerMeta(now = Date.now()): CareerMeta {
  return {
    medals: [],
    challenges: emptyChallengeState(dayKey(now)),
    perks: [...DEFAULT_PERKS],
    callingCard: DEFAULT_CALLING_CARD,
    pendingXp: 0,
  };
}

export interface CareerParse {
  ok: boolean;
  value: CareerMeta;
  /** Field-level problems, in the shape the API already returns. */
  fields: { field: string; message: string }[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Strict reader for the API.
 *
 * Absent keys are defaulted (a 5L client writing only a calling card must not
 * have to send medals); present-but-wrong is a field error, which the route
 * turns into a 400. `now` decides which day an empty challenge state belongs
 * to, so the server and the client agree on the board.
 */
export function parseCareerMeta(input: unknown, now = Date.now()): CareerParse {
  const fallback = defaultCareerMeta(now);
  const fields: { field: string; message: string }[] = [];
  if (input === undefined || input === null) return { ok: true, value: fallback, fields };
  if (!isRecord(input)) {
    fields.push({ field: "career", message: "must be an object" });
    return { ok: false, value: fallback, fields };
  }

  // ---- medals: strings, capped, deduplicated ----
  let medals: string[] = [...fallback.medals];
  if (input.medals !== undefined) {
    if (!Array.isArray(input.medals)) {
      fields.push({ field: "career.medals", message: "must be an array" });
    } else if (input.medals.length > CAREER_LIMITS.medals) {
      fields.push({ field: "career.medals", message: `at most ${CAREER_LIMITS.medals} entries` });
    } else {
      const clean: string[] = [];
      for (const raw of input.medals) {
        if (typeof raw !== "string") {
          fields.push({ field: "career.medals", message: "every medal must be a string" });
          break;
        }
        if (!clean.includes(raw)) clean.push(raw);
      }
      medals = clean;
    }
  }

  // ---- perks: the perk table has the final word ----
  let perks: string[] = [...fallback.perks];
  if (input.perks !== undefined) {
    // The perk table has the final word: unknown ids, duplicates and two perks
    // from one tier are all 400s, not a silent trim.
    const parsedPerks = parsePerks(input.perks);
    if (parsedPerks.ok) perks = parsedPerks.value;
    else fields.push({ field: "career.perks", message: parsedPerks.error ?? "invalid perks" });
  }

  // ---- challenges: one day, its own board, claims that are actually done ----
  let challenges: ChallengeState = fallback.challenges;
  if (input.challenges !== undefined) {
    if (!isRecord(input.challenges)) {
      fields.push({ field: "career.challenges", message: "must be an object" });
    } else {
      const raw = input.challenges;
      const day = typeof raw.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.day) ? raw.day : null;
      if (day === null) fields.push({ field: "career.challenges.day", message: "must be YYYY-MM-DD" });
      const claimedRaw = raw.claimed;
      let claimed: string[] = [];
      if (claimedRaw !== undefined) {
        if (!Array.isArray(claimedRaw)) {
          fields.push({ field: "career.challenges.claimed", message: "must be an array" });
        } else if (claimedRaw.length > CAREER_LIMITS.claimedPerDay) {
          fields.push({ field: "career.challenges.claimed", message: `at most ${CAREER_LIMITS.claimedPerDay} claims a day` });
        } else {
          const board = new Set(day ? dailyChallengeIds(day) : []);
          for (const raw2 of claimedRaw) {
            if (typeof raw2 !== "string") {
              fields.push({ field: "career.challenges.claimed", message: "every claim must be a string" });
              break;
            }
            if (!board.has(raw2)) {
              fields.push({ field: "career.challenges.claimed", message: `"${raw2}" is not on that day's board` });
              break;
            }
            claimed.push(raw2);
          }
        }
      }
      const progress: Record<string, number> = {};
      if (raw.progress !== undefined) {
        if (!isRecord(raw.progress)) {
          fields.push({ field: "career.challenges.progress", message: "must be an object" });
        } else {
          const keys = Object.keys(raw.progress);
          if (keys.length > CAREER_LIMITS.progressKeys) {
            fields.push({ field: "career.challenges.progress", message: "too many entries" });
          } else {
            for (const key of keys) {
              const value = raw.progress[key];
              if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
                fields.push({ field: "career.challenges.progress", message: `bad progress for "${key}"` });
                break;
              }
              // Only known challenge ids, capped at their target, are stored.
              const def = CHALLENGES.find((c) => c.id === key);
              if (!def) {
                fields.push({ field: "career.challenges.progress", message: `unknown challenge "${key}"` });
                break;
              }
              progress[key] = Math.min(def.target, value);
            }
          }
        }
      }
      if (day !== null) challenges = { day, claimed, progress };
    }
  }

  // ---- calling card: clamped to something the medals actually unlocked ----
  let callingCard = fallback.callingCard;
  if (input.callingCard !== undefined) {
    if (typeof input.callingCard !== "string" || input.callingCard.length > CAREER_LIMITS.callingCardLength) {
      fields.push({ field: "career.callingCard", message: "must be a short string" });
    } else {
      callingCard = pickCallingCard(input.callingCard, medals);
    }
  }

  // ---- pending XP: a non-negative integer, capped ----
  let pendingXp = fallback.pendingXp;
  if (input.pendingXp !== undefined) {
    const raw = input.pendingXp;
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || !Number.isInteger(raw)) {
      fields.push({ field: "career.pendingXp", message: "must be a whole number of XP" });
    } else {
      pendingXp = Math.min(CAREER_LIMITS.pendingXp, raw);
    }
  }

  return { ok: fields.length === 0, value: { medals, challenges, perks, callingCard, pendingXp }, fields };
}

/**
 * Lenient repair for anything already stored: a legacy row (`null`), a partial
 * blob, a blob from a future version with extra keys. Never throws, always
 * returns usable state, and rolls the daily board over when the day changed.
 */
export function sanitizeCareerMeta(input: unknown, now = Date.now()): CareerMeta {
  const parsed = parseCareerMeta(input, now);
  const value = parsed.value;
  const today = dayKey(now);
  const challenges = value.challenges.day === today ? value.challenges : emptyChallengeState(today);
  return {
    medals: value.medals.length > 0 ? value.medals : defaultCareerMeta(now).medals,
    challenges,
    perks: value.perks.length > 0 ? value.perks : defaultCareerMeta(now).perks,
    callingCard: callingCardById(value.callingCard).id,
    pendingXp: Math.min(CAREER_LIMITS.pendingXp, Math.max(0, Math.round(value.pendingXp))),
  };
}

/** The exact envelope written to `profiles.career` (no extra keys, ever). */
export function toCareerJson(meta: CareerMeta): Record<string, unknown> {
  return {
    medals: [...meta.medals],
    challenges: {
      day: meta.challenges.day,
      claimed: [...meta.challenges.claimed],
      progress: { ...meta.challenges.progress },
    },
    perks: [...meta.perks],
    callingCard: meta.callingCard,
    pendingXp: meta.pendingXp,
  };
}

/**
 * True when two blobs are the same state (used to skip pointless POSTs).
 *
 * Compares *canonically*, because `jsonb` does not preserve key order: a blob
 * that survives a database round trip comes back with its object keys sorted,
 * and a `JSON.stringify` comparison would call that a change and re-POST it
 * forever.
 */
export function sameCareerMeta(a: CareerMeta, b: CareerMeta): boolean {
  return canonical(toCareerJson(a)) === canonical(toCareerJson(b));
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** The localStorage key the offline fallback uses. */
export const CAREER_STORAGE_KEY = "warzone.career.v1";

/** A readable label for the equipped perks (lobby + career panel). */
export function perkSummary(perks: readonly string[]): string {
  if (perks.length === 0) return "NO PERKS";
  return perks.map((id) => PERK_BY_ID[id]?.name ?? id).join(" · ");
}
