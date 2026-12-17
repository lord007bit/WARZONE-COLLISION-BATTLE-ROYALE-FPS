import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { matches, profiles } from "@/db/schema";

interface MatchPostBody {
  profileId: string;
  mode: string;
  placement: number;
  kills: number;
  damage: number;
  won: boolean;
  durationSec: number;
  xpGained: number;
}

/** XP required to advance out of the given level. */
const xpForLevel = (level: number): number => 800 + (level - 1) * 350;

/**
 * POST /api/matches
 *
 * Records a finished match and rolls its result into the profile aggregates
 * (XP, level, kills, wins, top-fives, damage, best placement).
 *
 * Offline behaviour matches the rest of the API: without a database the call
 * answers `200 { ok: false, offline: true }` so the client can keep progress
 * locally instead of surfacing a network error.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as MatchPostBody;
    const { profileId, mode, placement, kills, damage, won, durationSec, xpGained } = body;
    if (!profileId) return NextResponse.json({ error: "profileId required" }, { status: 400 });

    if (!isDatabaseConfigured()) {
      return NextResponse.json({ ok: false, offline: true }, { status: 200 });
    }

    const db = getDb();

    await db.insert(matches).values({
      profileId,
      mode: mode || "solo",
      placement: placement ?? 60,
      kills: kills ?? 0,
      damage: damage ?? 0,
      won: !!won,
      durationSec: durationSec ?? 0,
    });

    const rows = await db.select().from(profiles).where(eq(profiles.id, profileId)).limit(1);
    if (rows.length === 0) return NextResponse.json({ ok: true });

    const profile = rows[0];
    let xp = profile.xp + (xpGained ?? 0);
    let level = profile.level;
    while (xp >= xpForLevel(level)) {
      xp -= xpForLevel(level);
      level += 1;
    }

    await db
      .update(profiles)
      .set({
        xp,
        level,
        kills: profile.kills + (kills ?? 0),
        deaths: profile.deaths + 1,
        wins: profile.wins + (won ? 1 : 0),
        topFives: profile.topFives + (placement <= 5 ? 1 : 0),
        matchesPlayed: profile.matchesPlayed + 1,
        damageDealt: profile.damageDealt + (damage ?? 0),
        bestPlacement:
          profile.bestPlacement === null ? placement : Math.min(profile.bestPlacement, placement),
        updatedAt: new Date(),
      })
      .where(eq(profiles.id, profileId));

    const updated = await db.select().from(profiles).where(eq(profiles.id, profileId)).limit(1);
    return NextResponse.json({ ok: true, profile: updated[0] });
  } catch {
    return NextResponse.json({ ok: false, offline: true }, { status: 200 });
  }
}
