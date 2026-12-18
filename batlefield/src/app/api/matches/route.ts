import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { matches, profiles } from "@/db/schema";
import type { SquadMode } from "@/game/types";
import { teamCountForMode } from "@/game/placement";
import {
  MATCH_LIMITS,
  MAX_XP_GAIN,
  rollUpCareer,
  type CareerProfile,
  type MatchOutcome,
} from "@/lib/progression";
import {
  ID_PATTERN,
  MAX_ID_LENGTH,
  PayloadReader,
} from "@/lib/validation";
import type { ProfileWire } from "@/lib/profile";
import type { MatchPostResponse } from "@/lib/matches";

/** Mode strings the client may send. */
const MODES: readonly SquadMode[] = ["solo", "duo", "squad"];

function isMode(value: string): value is SquadMode {
  return (MODES as readonly string[]).includes(value);
}

/** Maps a `profiles` row onto the shared career shape (and back). */
function careerOf(row: typeof profiles.$inferSelect): CareerProfile {
  return {
    level: row.level,
    xp: row.xp,
    kills: row.kills,
    deaths: row.deaths,
    wins: row.wins,
    topFives: row.topFives,
    matchesPlayed: row.matchesPlayed,
    damageDealt: row.damageDealt,
    bestPlacement: row.bestPlacement,
    headshots: row.headshots,
    contracts: row.contracts,
    revives: row.revives,
  };
}

function toWire(row: typeof profiles.$inferSelect): ProfileWire {
  return {
    ...careerOf(row),
    id: row.id,
    callsign: row.callsign,
    settings: row.settings ?? null,
    loadouts: row.loadouts ?? null,
    career: row.career ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

interface ParsedMatch {
  profileId: string;
  clientMatchId: string;
  mode: SquadMode;
  outcome: MatchOutcome;
}

/**
 * Reads and validates the body. Returns `null` after recording issues on the
 * reader (the caller answers 400 with the field list).
 */
function parseBody(reader: PayloadReader): ParsedMatch | null {
  const profileId = reader.str("profileId", {
    maxLength: MAX_ID_LENGTH,
    pattern: ID_PATTERN,
    patternMessage: "must be a profile id",
  });
  const clientMatchId = reader.str("clientMatchId", {
    maxLength: MAX_ID_LENGTH,
    pattern: ID_PATTERN,
    patternMessage: "must be an opaque match id",
  });
  const modeRaw = reader.str("mode", { maxLength: 8 });
  if (modeRaw !== null && !isMode(modeRaw)) {
    reader.add("mode", `must be one of ${MODES.join(", ")}`);
  }
  const mode: SquadMode = modeRaw !== null && isMode(modeRaw) ? modeRaw : "solo";
  const totalTeams = reader.intOr(
    "totalTeams",
    { min: 1, max: MATCH_LIMITS.teams },
    teamCountForMode(mode),
  );

  const placement = reader.int("placement", { min: 1, max: MATCH_LIMITS.teams });
  const kills = reader.intOr("kills", { min: 0, max: MATCH_LIMITS.kills }, 0);
  const damage = reader.intOr("damage", { min: 0, max: MATCH_LIMITS.damage }, 0);
  const headshots = reader.intOr("headshots", { min: 0, max: MATCH_LIMITS.kills }, 0);
  const contracts = reader.intOr("contracts", { min: 0, max: MATCH_LIMITS.contracts }, 0);
  const revives = reader.intOr("revives", { min: 0, max: MATCH_LIMITS.revives }, 0);
  const accuracy = reader.intOr("accuracy", { min: 0, max: 100 }, 0);
  const durationSec = reader.intOr("durationSec", { min: 0, max: MATCH_LIMITS.durationSec }, 0);
  const xpGained = reader.intOr("xpGained", { min: 0, max: MAX_XP_GAIN }, 0);
  const won = reader.bool("won", { fallback: false, required: true });
  const died = reader.bool("died", { fallback: false, required: true });

  // ---- cross-field rules ----
  if (placement !== null && placement > totalTeams) {
    reader.add("placement", `must be at most totalTeams (${totalTeams})`);
  }
  if (headshots > kills) reader.add("headshots", "must not exceed kills");
  if (won && placement !== null && placement !== 1) {
    reader.add("placement", "a won match must be placement 1");
  }
  if (won && died) reader.add("died", "a won match cannot also be a death");

  if (
    profileId === null ||
    clientMatchId === null ||
    placement === null ||
    !reader.valid
  ) {
    return null;
  }

  return {
    profileId,
    clientMatchId,
    mode,
    outcome: {
      placement,
      totalTeams,
      kills,
      damage,
      won,
      died,
      headshots,
      contracts,
      revives,
      accuracy,
      durationSec,
      xpGained,
    },
  };
}

/**
 * POST /api/matches
 *
 * Records a finished match and rolls its result into the profile aggregates.
 *
 * Contract:
 *  - `clientMatchId` is an idempotency key: a retry of a match that was already
 *    stored answers `200 { ok: true, duplicate: true }` and does not touch the
 *    aggregates, so a flaky network cannot inflate a career.
 *  - `deaths` advances only when `died === true` — winning is not a death.
 *  - XP, levels and every aggregate come from `rollUpCareer`, the same function
 *    the client runs offline, so both paths produce identical numbers.
 *  - Without a database the call answers `200 { ok: false, offline: true }` and
 *    the client keeps (and queues) the result locally.
 */
export async function POST(req: NextRequest) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const reader = new PayloadReader(payload);
  const parsed = parseBody(reader);
  if (!parsed) {
    const body: MatchPostResponse = {
      ok: false,
      error: "invalid match payload",
      fields: reader.issues,
    };
    return NextResponse.json(body, { status: 400 });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json({ ok: false, offline: true }, { status: 200 });
  }

  try {
    const db = getDb();

    // The profile must exist before the match row (FK); a first-time client may
    // post a match before its profile write lands.
    await db.insert(profiles).values({ id: parsed.profileId }).onConflictDoNothing();

    const inserted = await db
      .insert(matches)
      .values({
        clientMatchId: parsed.clientMatchId,
        profileId: parsed.profileId,
        mode: parsed.mode,
        placement: parsed.outcome.placement,
        totalTeams: parsed.outcome.totalTeams,
        kills: parsed.outcome.kills,
        damage: parsed.outcome.damage,
        headshots: parsed.outcome.headshots,
        contracts: parsed.outcome.contracts,
        revives: parsed.outcome.revives,
        accuracy: parsed.outcome.accuracy,
        died: parsed.outcome.died,
        won: parsed.outcome.won,
        durationSec: parsed.outcome.durationSec,
        xpGained: parsed.outcome.xpGained,
      })
      .onConflictDoNothing({ target: matches.clientMatchId })
      .returning({ id: matches.id });

    const rows = await db
      .select()
      .from(profiles)
      .where(eq(profiles.id, parsed.profileId))
      .limit(1);
    if (rows.length === 0) {
      // Should be unreachable: the profile was just ensured above.
      return NextResponse.json({ ok: false, offline: true }, { status: 200 });
    }

    if (inserted.length === 0) {
      const body: MatchPostResponse = {
        ok: true,
        duplicate: true,
        profile: toWire(rows[0]),
      };
      return NextResponse.json(body);
    }

    const rollup = rollUpCareer(careerOf(rows[0]), parsed.outcome);
    await db
      .update(profiles)
      .set({ ...rollup.career, updatedAt: new Date() })
      .where(eq(profiles.id, parsed.profileId));

    const updated = await db
      .select()
      .from(profiles)
      .where(eq(profiles.id, parsed.profileId))
      .limit(1);
    const body: MatchPostResponse = {
      ok: true,
      profile: updated.length > 0 ? toWire(updated[0]) : undefined,
      leveledUp: rollup.leveledUp,
    };
    return NextResponse.json(body);
  } catch {
    // Unreachable database, dropped connection, constraint race: all recoverable
    // by the client, which applies the match locally and queues it for retry.
    return NextResponse.json({ ok: false, offline: true }, { status: 200 });
  }
}
