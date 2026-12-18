import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { matches, profiles } from "@/db/schema";
import { DEFAULT_SETTINGS, type SettingsData } from "@/game/types";
import type { CareerProfile } from "@/lib/progression";
import {
  applySettingsPatch,
  parseSettingsPatch,
  sanitizeSettings,
} from "@/lib/settings";
import {
  DEFAULT_LOADOUTS,
  parseLoadouts,
  sanitizeLoadouts,
  type Loadouts,
} from "@/lib/loadouts";
import {
  CALLSIGN_PATTERN,
  ID_PATTERN,
  MAX_CALLSIGN_LENGTH,
  MAX_ID_LENGTH,
  MIN_CALLSIGN_LENGTH,
  PayloadReader,
} from "@/lib/validation";
import type {
  MatchHistoryWire,
  ProfileGetResponse,
  ProfilePostResponse,
  ProfileWire,
} from "@/lib/profile";
import { parseCareerMeta, toCareerJson, type CareerMeta } from "@/lib/career-meta";
import type { FieldIssue } from "@/lib/validation";

/** Number of recent matches returned alongside the profile. */
const HISTORY_LIMIT = 8;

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

/**
 * `jsonb` again: rebuild the envelope explicitly so the stored blob is exactly
 * `{ loadouts, activeIndex }` and carries no extra keys from the client.
 */
function toLoadoutJson(state: Loadouts): Record<string, unknown> {
  return {
    activeIndex: state.activeIndex,
    loadouts: state.loadouts.map((lo) => ({
      id: lo.id,
      name: lo.name,
      primary: { defId: lo.primary.defId, camo: lo.primary.camo, attachments: { ...lo.primary.attachments } },
      secondary: { defId: lo.secondary.defId, camo: lo.secondary.camo, attachments: { ...lo.secondary.attachments } },
    })),
  };
}

/**
 * `jsonb` is typed as `Record<string, unknown>`; spreading a `SettingsData`
 * interface (which has no index signature) produces a plain object literal that
 * satisfies it without a cast.
 */
function toJson(settings: SettingsData): Record<string, unknown> {
  return { ...settings };
}

function toHistory(row: typeof matches.$inferSelect): MatchHistoryWire {
  return {
    id: row.id,
    mode: row.mode,
    placement: row.placement,
    totalTeams: row.totalTeams,
    kills: row.kills,
    damage: row.damage,
    headshots: row.headshots,
    contracts: row.contracts,
    revives: row.revives,
    accuracy: row.accuracy,
    died: row.died,
    won: row.won,
    durationSec: row.durationSec,
    xpGained: row.xpGained,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Validates a profile id from either the query string or the body. */
function readId(reader: PayloadReader, field: string, value: string | null): string | null {
  if (value === null) {
    reader.add(field, "is required");
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    reader.add(field, "is required");
    return null;
  }
  if (trimmed.length > MAX_ID_LENGTH) {
    reader.add(field, `must be at most ${MAX_ID_LENGTH} characters`);
    return null;
  }
  if (!ID_PATTERN.test(trimmed)) {
    reader.add(field, "contains unsupported characters");
    return null;
  }
  return trimmed;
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
  const reader = new PayloadReader({});
  const id = readId(reader, "id", req.nextUrl.searchParams.get("id"));

  if (id === null || !reader.valid) {
    const body: ProfileGetResponse = {
      profile: null,
      history: [],
      error: "invalid profile id",
      fields: reader.issues,
    };
    return NextResponse.json(body, { status: 400 });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json({ profile: null, history: [], offline: true });
  }

  try {
    const db = getDb();
    const rows = await db.select().from(profiles).where(eq(profiles.id, id)).limit(1);
    if (rows.length === 0) return NextResponse.json({ profile: null, history: [] });

    const historyRows = await db
      .select()
      .from(matches)
      .where(eq(matches.profileId, id))
      .orderBy(desc(matches.createdAt))
      .limit(HISTORY_LIMIT);

    return NextResponse.json({
      profile: toWire(rows[0]),
      history: historyRows.map(toHistory),
    });
  } catch {
    return NextResponse.json({ profile: null, history: [], offline: true }, { status: 200 });
  }
}

/**
 * POST /api/profile
 *
 * Creates the profile on first call and updates callsign/settings afterwards.
 * Anonymous by design (the id is a client-generated UUID).
 *
 * Validation (Phase 1): the id is length- and charset-checked, the callsign is
 * trimmed/uppercased and must be 3–16 characters of `A–Z 0–9 _ -` + spaces, and
 * `settings` must be a strictly valid patch (see `parseSettingsPatch`) or the
 * call answers 400. Stored settings are always the full, merged object, so the
 * column never holds a partial config that the client would have to repair.
 */
export async function POST(req: NextRequest) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const reader = new PayloadReader(payload);
  const id = readId(reader, "id", reader.rawString("id"));

  const callsignRaw = reader.has("callsign")
    ? reader.str("callsign", {
        maxLength: MAX_CALLSIGN_LENGTH,
        minLength: MIN_CALLSIGN_LENGTH,
        pattern: CALLSIGN_PATTERN,
        patternMessage: "may only contain letters, digits, spaces, _ and -",
      })
    : null;

  const settingsRaw = reader.object("settings");
  let settingsPatch: ReturnType<typeof parseSettingsPatch> | null = null;
  if (settingsRaw !== null) {
    settingsPatch = parseSettingsPatch(settingsRaw);
    if (!settingsPatch.ok) reader.add("settings", settingsPatch.error);
  }

  // 5L: medals, dailies, perks and the calling card travel as one blob. Every
  // field is checked (unknown perk, a claim that is not on that day's board, a
  // calling card the medals do not unlock) and a bad one is a 400, never a
  // silent reset of a player's progression.
  const careerRaw = reader.object("career");
  let careerPatch: CareerMeta | null = null;
  if (careerRaw !== null) {
    const parsed = parseCareerMeta(careerRaw);
    if (parsed.ok) careerPatch = parsed.value;
    else for (const issue of parsed.fields) reader.add(issue.field, issue.message);
  }

  // Loadouts are validated as a whole kit: unknown weapons, mods that do not fit
  // the weapon class, unknown finishes and a bad active index are all reported.
  const loadoutsRaw = reader.object("loadouts");
  let loadoutsPatch: Loadouts | null = null;
  if (loadoutsRaw !== null) {
    const parsed = parseLoadouts(loadoutsRaw);
    if (parsed.ok) loadoutsPatch = parsed.value;
    else for (const issue of parsed.fields) reader.add(issue.field, issue.message);
  }

  if (id === null || !reader.valid) {
    const body: ProfilePostResponse = {
      ok: false,
      error: "invalid profile payload",
      fields: reader.issues,
    };
    return NextResponse.json(body, { status: 400 });
  }

  const callsign = callsignRaw === null ? null : callsignRaw.toUpperCase();

  if (!isDatabaseConfigured()) {
    return NextResponse.json({ ok: false, offline: true }, { status: 200 });
  }

  try {
    const db = getDb();
    const existing = await db.select().from(profiles).where(eq(profiles.id, id)).limit(1);

    if (existing.length === 0) {
      const initialSettings =
        settingsPatch !== null && settingsPatch.ok
          ? applySettingsPatch(DEFAULT_SETTINGS, settingsPatch.value)
          : DEFAULT_SETTINGS;
      await db.insert(profiles).values({
        id,
        callsign: callsign ?? "OPERATOR",
        settings: toJson(initialSettings),
        loadouts: toLoadoutJson(loadoutsPatch ?? sanitizeLoadouts(DEFAULT_LOADOUTS)),
        career: careerPatch !== null ? toCareerJson(careerPatch) : undefined,
      });
    } else {
      const current = existing[0];
      const mergedSettings =
        settingsPatch !== null && settingsPatch.ok
          ? applySettingsPatch(sanitizeSettings(current.settings), settingsPatch.value)
          : undefined;
      await db
        .update(profiles)
        .set({
          ...(callsign !== null ? { callsign } : {}),
          ...(mergedSettings !== undefined ? { settings: toJson(mergedSettings) } : {}),
          ...(loadoutsPatch !== null ? { loadouts: toLoadoutJson(loadoutsPatch) } : {}),
          ...(careerPatch !== null ? { career: toCareerJson(careerPatch) } : {}),
          updatedAt: new Date(),
        })
        .where(eq(profiles.id, id));
    }

    const rows = await db.select().from(profiles).where(eq(profiles.id, id)).limit(1);
    if (rows.length === 0) return NextResponse.json({ ok: false, offline: true });
    return NextResponse.json({ ok: true, profile: toWire(rows[0]) });
  } catch {
    return NextResponse.json({ ok: false, offline: true }, { status: 200 });
  }
}
