// ============================================================
// MATCH QUEUE — durable offline storage for unsynced match results
// ============================================================
//
// When a match finishes while the API is unreachable (or the database is
// offline), the result is applied locally *and* parked here. The queue is the
// only reason a player can play offline and still see the result on the
// leaderboard later.
//
// Correctness rules:
//  - the payload keeps its original `clientMatchId`, so replaying the queue can
//    never double-count a match (the API dedupes on that key);
//  - the queue is bounded, oldest entries dropped first, so a corrupt client
//    cannot fill localStorage;
//  - every read is validated: a hand-edited or half-written entry is discarded
//    instead of being replayed into the API.

import type { MatchSubmission } from "./matches";

export const MATCH_QUEUE_KEY = "wc_match_queue";

/** Upper bound on stored matches (≈ 50 matches of JSON). */
export const MAX_QUEUED_MATCHES = 50;

export interface QueuedMatch {
  clientMatchId: string;
  payload: MatchSubmission;
  queuedAt: number;
  /** Number of delivery attempts so far; useful for diagnostics. */
  attempts: number;
}

function isSubmission(value: unknown): value is MatchSubmission {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<MatchSubmission>;
  return (
    typeof candidate.profileId === "string" &&
    typeof candidate.clientMatchId === "string" &&
    typeof candidate.placement === "number" &&
    typeof candidate.kills === "number" &&
    typeof candidate.won === "boolean"
  );
}

function isQueuedMatch(value: unknown): value is QueuedMatch {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<QueuedMatch>;
  return (
    typeof candidate.clientMatchId === "string" &&
    typeof candidate.queuedAt === "number" &&
    typeof candidate.attempts === "number" &&
    isSubmission(candidate.payload)
  );
}

/** Reads the queue, discarding anything malformed. Never throws. */
export function readQueue(storage: Storage): QueuedMatch[] {
  try {
    const raw = storage.getItem(MATCH_QUEUE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isQueuedMatch);
  } catch {
    return [];
  }
}

/** Writes the queue, trimming to the newest `MAX_QUEUED_MATCHES`. Never throws. */
export function writeQueue(storage: Storage, queue: readonly QueuedMatch[]): void {
  try {
    const trimmed = queue.slice(-MAX_QUEUED_MATCHES);
    storage.setItem(MATCH_QUEUE_KEY, JSON.stringify(trimmed));
  } catch {
    // Quota exceeded or storage disabled: the match was still applied locally.
  }
}

/** Adds one finished match and returns the new queue. */
export function enqueueMatch(storage: Storage, payload: MatchSubmission): QueuedMatch[] {
  const queue = readQueue(storage);
  // Same key twice would be a duplicate; keep the first copy.
  if (queue.some((entry) => entry.clientMatchId === payload.clientMatchId)) return queue;
  const next = [
    ...queue,
    { clientMatchId: payload.clientMatchId, payload, queuedAt: Date.now(), attempts: 0 },
  ];
  writeQueue(storage, next);
  return next.slice(-MAX_QUEUED_MATCHES);
}

/** Removes delivered (or permanently rejected) entries and returns the queue. */
export function removeMatches(storage: Storage, clientMatchIds: readonly string[]): QueuedMatch[] {
  if (clientMatchIds.length === 0) return readQueue(storage);
  const drop = new Set(clientMatchIds);
  const next = readQueue(storage).filter((entry) => !drop.has(entry.clientMatchId));
  writeQueue(storage, next);
  return next;
}

/** Records a failed attempt (kept for diagnostics, does not drop the entry). */
export function recordAttempt(storage: Storage, attempts: ReadonlyMap<string, number>): QueuedMatch[] {
  if (attempts.size === 0) return readQueue(storage);
  const next = readQueue(storage).map((entry) => {
    const count = attempts.get(entry.clientMatchId);
    return count === undefined ? entry : { ...entry, attempts: entry.attempts + count };
  });
  writeQueue(storage, next);
  return next;
}
