import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { profiles, matches } from "@/db/schema";
import { eq, sql } from "drizzle-orm";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { profileId, mode, placement, kills, damage, won, durationSec, xpGained } =
      body as {
        profileId: string;
        mode: string;
        placement: number;
        kills: number;
        damage: number;
        won: boolean;
        durationSec: number;
        xpGained: number;
      };
    if (!profileId) return NextResponse.json({ error: "profileId required" }, { status: 400 });

    await db.insert(matches).values({
      profileId,
      mode: mode || "solo",
      placement: placement ?? 60,
      kills: kills ?? 0,
      damage: damage ?? 0,
      won: !!won,
      durationSec: durationSec ?? 0,
    });

    // XP / level rollup
    const rows = await db.select().from(profiles).where(eq(profiles.id, profileId)).limit(1);
    if (rows.length > 0) {
      const p = rows[0];
      let xp = p.xp + (xpGained ?? 0);
      let level = p.level;
      const xpForLevel = (lvl: number) => 800 + (lvl - 1) * 350;
      while (xp >= xpForLevel(level)) {
        xp -= xpForLevel(level);
        level += 1;
      }
      await db
        .update(profiles)
        .set({
          xp,
          level,
          kills: p.kills + (kills ?? 0),
          deaths: p.deaths + 1,
          wins: p.wins + (won ? 1 : 0),
          topFives: p.topFives + (placement <= 5 ? 1 : 0),
          matchesPlayed: p.matchesPlayed + 1,
          damageDealt: p.damageDealt + (damage ?? 0),
          bestPlacement: p.bestPlacement === null ? placement : Math.min(p.bestPlacement, placement),
          updatedAt: new Date(),
        })
        .where(eq(profiles.id, profileId));
      const updated = await db.select().from(profiles).where(eq(profiles.id, profileId)).limit(1);
      return NextResponse.json({ ok: true, profile: updated[0] });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ ok: false, offline: true }, { status: 200 });
  }
}
