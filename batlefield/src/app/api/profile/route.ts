import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { profiles } from "@/db/schema";
import { eq, desc } from "drizzle-orm";
import { matches } from "@/db/schema";

export async function GET(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get("id");
    if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
    const rows = await db.select().from(profiles).where(eq(profiles.id, id)).limit(1);
    if (rows.length === 0) return NextResponse.json({ profile: null, history: [] });
    const history = await db
      .select()
      .from(matches)
      .where(eq(matches.profileId, id))
      .orderBy(desc(matches.createdAt))
      .limit(8);
    return NextResponse.json({ profile: rows[0], history });
  } catch (err) {
    return NextResponse.json({ profile: null, history: [], offline: true }, { status: 200 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { id, callsign, settings } = body as {
      id: string;
      callsign?: string;
      settings?: Record<string, unknown>;
    };
    if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
    const existing = await db.select().from(profiles).where(eq(profiles.id, id)).limit(1);
    if (existing.length === 0) {
      await db.insert(profiles).values({
        id,
        callsign: (callsign || "OPERATOR").slice(0, 16),
        settings: settings ?? null,
      });
    } else {
      await db
        .update(profiles)
        .set({
          ...(callsign ? { callsign: callsign.slice(0, 16) } : {}),
          ...(settings ? { settings } : {}),
          updatedAt: new Date(),
        })
        .where(eq(profiles.id, id));
    }
    const rows = await db.select().from(profiles).where(eq(profiles.id, id)).limit(1);
    return NextResponse.json({ profile: rows[0] });
  } catch (err) {
    return NextResponse.json({ ok: false, offline: true }, { status: 200 });
  }
}
