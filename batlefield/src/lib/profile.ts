/**
 * Wire format of `GET/POST /api/profile`.
 *
 * Dependency-free on purpose (apart from the shared progression types) so the
 * client can import it without pulling `pg`/drizzle into the browser bundle.
 */

import type { CareerProfile } from "./progression";
import { MAX_CALLSIGN_LENGTH, type FieldIssue } from "./validation";

/** A `profiles` row as serialised by the route handler. */
export interface ProfileWire extends CareerProfile {
  id: string;
  callsign: string;
  /** Stored settings blob; sanitised by the client before use. */
  settings: Record<string, unknown> | null;
  /** Stored `{ loadouts, activeIndex }` blob; sanitised before use. */
  loadouts: Record<string, unknown> | null;
  /**
   * Stored `{ medals, challenges, perks, callingCard }` blob (5L).
   *
   * `null` for a pre-5L row — the client hydrates it with
   * `sanitizeCareerMeta(null)`, which is what makes the column additive.
   */
  career: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

/** A `matches` row as serialised by the route handler. */
export interface MatchHistoryWire {
  id: string;
  mode: string;
  placement: number;
  totalTeams: number;
  kills: number;
  damage: number;
  headshots: number;
  contracts: number;
  revives: number;
  accuracy: number;
  died: boolean;
  won: boolean;
  durationSec: number;
  xpGained: number;
  createdAt: string;
}

export interface ProfileGetResponse {
  profile: ProfileWire | null;
  history: MatchHistoryWire[];
  /** True when the database is unavailable; the client keeps progress locally. */
  offline?: boolean;
  error?: string;
  fields?: FieldIssue[];
}

export interface ProfilePostResponse {
  profile?: ProfileWire;
  ok?: boolean;
  offline?: boolean;
  error?: string;
  fields?: FieldIssue[];
}

/** Trims and upper-cases a callsign, then caps it at the column limit. */
export function normalizeCallsign(raw: string): string {
  return raw.trim().toUpperCase().slice(0, MAX_CALLSIGN_LENGTH);
}
