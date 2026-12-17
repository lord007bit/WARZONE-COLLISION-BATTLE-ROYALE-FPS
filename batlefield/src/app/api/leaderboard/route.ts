import { NextResponse } from "next/server";
import { asc, desc } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { profiles } from "@/db/schema";
import {
  LEADERBOARD_LIMIT,
  type LeaderboardEntry,
  type LeaderboardResponse,
} from "@/lib/leaderboard";

export const dynamic = "force-dynamic";

const killDeathRatio = (kills: number, deaths: number): number =>
  deaths > 0 ? Number((kills / deaths).toFixed(2)) : kills;

/**
 * GET /api/leaderboard
 *
 * Top `LEADERBOARD_LIMIT` operators ranked by level, XP, wins and kills, with a
 * stable id tiebreaker so pagination-free results stay deterministic.
 *
 * Offline behaviour: when DATABASE_URL is absent — or PostgreSQL is unreachable
 * — the endpoint answers `200 { entries: [], offline: true }`. The game is
 * playable without a database, so a missing database is a state, not an error,
 * and must never break the client.
 */
export async function GET() {
  const generatedAt = new Date().toISOString();

  if (!isDatabaseConfigured()) {
    return NextResponse.json<LeaderboardResponse>({
      entries: [],
      offline: true,
      generatedAt,
    });
  }

  try {
    const rows = await getDb()
      .select({
        id: profiles.id,
        callsign: profiles.callsign,
        level: profiles.level,
        xp: profiles.xp,
        wins: profiles.wins,
        kills: profiles.kills,
        deaths: profiles.deaths,
        matchesPlayed: profiles.matchesPlayed,
        bestPlacement: profiles.bestPlacement,
      })
      .from(profiles)
      .orderBy(
        desc(profiles.level),
        desc(profiles.xp),
        desc(profiles.wins),
        desc(profiles.kills),
        asc(profiles.id),
      )
      .limit(LEADERBOARD_LIMIT);

    const entries: LeaderboardEntry[] = rows.map((row, index) => ({
      rank: index + 1,
      id: row.id,
      callsign: row.callsign,
      level: row.level,
      xp: row.xp,
      wins: row.wins,
      kills: row.kills,
      deaths: row.deaths,
      kd: killDeathRatio(row.kills, row.deaths),
      matchesPlayed: row.matchesPlayed,
      bestPlacement: row.bestPlacement,
    }));

    return NextResponse.json<LeaderboardResponse>({
      entries,
      offline: false,
      generatedAt,
    });
  } catch {
    return NextResponse.json<LeaderboardResponse>({
      entries: [],
      offline: true,
      generatedAt,
    });
  }
}
