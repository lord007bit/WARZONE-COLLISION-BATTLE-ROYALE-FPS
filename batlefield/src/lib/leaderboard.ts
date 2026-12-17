/**
 * Wire format of `GET /api/leaderboard`.
 *
 * Dependency-free on purpose: the route handler and any future leaderboard UI
 * can both import these types without pulling server-only modules (pg,
 * drizzle) into the client bundle.
 */

/** Number of ranked operators returned by the endpoint. */
export const LEADERBOARD_LIMIT = 20;

export interface LeaderboardEntry {
  rank: number;
  id: string;
  callsign: string;
  level: number;
  xp: number;
  wins: number;
  kills: number;
  deaths: number;
  /** Kill/death ratio, rounded to 2 decimals (kills when deaths === 0). */
  kd: number;
  matchesPlayed: number;
  bestPlacement: number | null;
}

export interface LeaderboardResponse {
  entries: LeaderboardEntry[];
  /**
   * True when the database is not configured or unreachable. The client shows
   * a local/career-only state instead of treating this as an error.
   */
  offline: boolean;
  generatedAt: string;
}
