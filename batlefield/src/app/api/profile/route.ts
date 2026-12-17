import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { matches, profiles } from "@/db/schema";

/** Number of recent matches returned alongside the profile. */
const HISTORY_LIMIT = 8;

interface ProfilePostBody {
  id: string;
  callsign?: string;
  settings?: Record<string, unknown>;
}

/**
 * GET /api/profile?id=<id>
 *
 * Returns the operator profile plus its recent match history. Without a
 * database (or if it is unreachable) the endpoint answers `200` with
 * `offline: true`; the client then keeps progress in localStorage so the game
 * stays fully playable in offline mode.
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  if (!isDatabaseConfigured()) {
    return NextResponse.json({ profile: null, history: [], offline: true });
  }

  try {
    const db = getDb();
    const rows = await db.select().from(profiles).where(eq(profiles.id, id)).limit(1);
    if (rows.length === 0) return NextResponse.json({ profile: null, history: [] });

    const history = await db
      .select()
      .from(matches)
      .where(eq(matches.profileId, id))
      .orderBy(desc(matches.createdAt))
      .limit(HISTORY_LIMIT);

    return NextResponse.json({ profile: rows[0], history });
  } catch {
    return NextResponse.json({ profile: null, history: [], offline: true }, { status: 200 });
  }
}

/**
 * POST /api/profile
 *
 * Creates the profile on first call and updates callsign/settings afterwards.
 * Anonymous by design (the id is a client-generated UUID); server-side
 * validation of submitted stats is tracked separately.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ProfilePostBody;
    const { id, callsign, settings } = body;
    if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

    if (!isDatabaseConfigured()) {
      return NextResponse.json({ ok: false, offline: true }, { status: 200 });
    }

    const db = getDb();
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
  } catch {
    return NextResponse.json({ ok: false, offline: true }, { status: 200 });
  }
}
