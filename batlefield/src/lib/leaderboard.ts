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

/* ------------------------------ formatting ----------------------------- */

/**
 * What the leaderboard table renders for one row.
 *
 * Formatting lives here (not in the component) so the numbers are verified by
 * the head-less script and both the barracks panel and any future scoreboard
 * print identical labels.
 */
export interface LeaderboardRowView {
  rank: number;
  rankLabel: string;
  callsign: string;
  level: number;
  levelLabel: string;
  xpLabel: string;
  winsLabel: string;
  kdLabel: string;
  isViewer: boolean;
}

function finite(value: number, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Formats one ranked row; `viewerId` highlights the local operator. */
export function formatLeaderboardRow(
  entry: LeaderboardEntry,
  viewerId: string | null,
): LeaderboardRowView {
  const rank = Math.max(1, Math.trunc(finite(entry.rank, 1)));
  const level = Math.max(0, Math.trunc(finite(entry.level)));
  const kills = Math.max(0, Math.trunc(finite(entry.kills)));
  const deaths = Math.max(0, Math.trunc(finite(entry.deaths)));
  const kd = finite(entry.kd, deaths > 0 ? kills / deaths : kills);
  return {
    rank,
    rankLabel: `#${rank}`,
    callsign: typeof entry.callsign === "string" && entry.callsign.length > 0 ? entry.callsign : "OPERATOR",
    level,
    levelLabel: `LVL ${level}`,
    xpLabel: `${Math.max(0, Math.trunc(finite(entry.xp)))} XP`,
    winsLabel: `${Math.max(0, Math.trunc(finite(entry.wins)))}W`,
    kdLabel: kd.toFixed(2),
    isViewer: viewerId !== null && entry.id === viewerId,
  };
}

/** Why the leaderboard panel currently shows what it shows. */
export type LeaderboardState = "live" | "empty" | "offline";

export function leaderboardState(response: LeaderboardResponse | null): LeaderboardState {
  if (!response || response.offline) return "offline";
  return response.entries.length === 0 ? "empty" : "live";
}

/** Headline shown above the table; never claims a live board when offline. */
export function leaderboardHeadline(response: LeaderboardResponse | null, viewerId: string | null): string {
  const state = leaderboardState(response);
  if (state === "offline") return "LEADERBOARD OFFLINE — CAREER DATA STAYS LOCAL";
  if (state === "empty") return "NO RANKED OPERATORS YET";
  const rows = response!.entries;
  const mine = viewerId ? rows.find((e) => e.id === viewerId) : undefined;
  return mine
    ? `RANK #${mine.rank} OF ${rows.length} · ${mine.wins} WINS · K/D ${formatLeaderboardRow(mine, viewerId).kdLabel}`
    : `TOP ${rows.length} OPERATORS · COMPLETE A MATCH TO RANK`;
}
