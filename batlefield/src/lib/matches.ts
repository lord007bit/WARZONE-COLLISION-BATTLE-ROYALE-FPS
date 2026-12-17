/**
 * Wire format of `POST /api/matches` plus the one function that builds it.
 *
 * The engine never talks to the network directly: it emits `MatchEndStats`,
 * `GameApp` maps that to a `MatchSubmission` here, and the route validates the
 * same shape from the other side. Keeping the builder in a shared module means
 * the offline queue stores exactly the payload the API expects.
 */

import type { MatchEndStats, SquadMode } from "../game/types";
import { toMatchOutcome, type MatchOutcome } from "./progression";
import type { ProfileWire } from "./profile";
import type { FieldIssue } from "./validation";

export interface MatchSubmission extends MatchOutcome {
  profileId: string;
  /**
   * Client-generated idempotency key. Retries of the same match (offline queue,
   * flaky network) must reuse it so `POST /api/matches` cannot double-count.
   */
  clientMatchId: string;
  mode: SquadMode;
}

export interface MatchPostResponse {
  ok: boolean;
  /** Database unavailable — the client applies the match locally and queues it. */
  offline?: boolean;
  /** This `clientMatchId` was already recorded; aggregates were not touched. */
  duplicate?: boolean;
  profile?: ProfileWire;
  leveledUp?: boolean;
  error?: string;
  fields?: FieldIssue[];
}

/** Maps an engine result to the exact payload `POST /api/matches` accepts. */
export function buildMatchSubmission(
  profileId: string,
  mode: SquadMode,
  stats: MatchEndStats,
  clientMatchId: string,
): MatchSubmission {
  return {
    ...toMatchOutcome(stats),
    profileId,
    clientMatchId,
    mode,
  };
}
