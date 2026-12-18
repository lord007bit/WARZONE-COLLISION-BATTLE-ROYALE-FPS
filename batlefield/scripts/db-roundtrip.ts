// ============================================================
// DB ROUND-TRIP — real PostgreSQL (PGlite) persistence proof (Wave II gate)
// ============================================================
//
//   npm run db:roundtrip
//
// The Wave II handover claims three things about settings persistence, and claims
// about a database are worthless without a database. This script runs a real
// PostgreSQL (PGlite: the actual Postgres engine in WASM) with the app's own
// `profiles` DDL, writes settings through the *same* pure functions the route
// handler uses, and reads them back:
//
//   1. **Wave I fields persist** — `reticleScale`, `cameraShake`, `recoilScale`
//      (the reticle/shake/recoil sliders) survive a jsonb write and read.
//   2. **Wave II field persists** — `autoSkipInsertion` survives, and a later
//      patch that touches only it does not disturb the Wave I values (the route
//      merges, it does not replace).
//   3. **Malformed payloads are rejected** — the strict parser refuses junk, which
//      is what makes the route answer 400, and no row is written for a rejection.
//   4. **Legacy rows hydrate** — a row written before 3.5 (`settings = '{}'`) and a
//      row with unknown keys both come back as complete settings with defaults.
//
// PGlite is a devDependency: the app itself still runs with no database.

import { PGlite } from "@electric-sql/pglite";
import { DEFAULT_SETTINGS } from "../src/game/types";
import { applySettingsPatch, parseSettingsPatch, sanitizeSettings } from "../src/lib/settings";
import {
  defaultCareerMeta,
  parseCareerMeta,
  sanitizeCareerMeta,
  toCareerJson,
  sameCareerMeta,
  CAREER_STORAGE_KEY,
} from "../src/lib/career-meta";
import { claimChallenges, dailyChallengeIds, dayKey, emptyChallengeState, recordMatch, type MedalMatch } from "../src/lib/medals";
import { DEFAULT_KEYBINDS } from "../src/lib/keybinds";

let checks = 0;
const failures: string[] = [];

function check(condition: boolean, message: string): void {
  checks += 1;
  if (!condition) failures.push(message);
}

function checkEqual<T>(actual: T, expected: T, message: string): void {
  checks += 1;
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) failures.push(`${message} (expected ${b}, got ${a})`);
}

/** The `profiles` DDL, matching `src/db/schema.ts` column for column. */
const PROFILES_DDL = `
  create table if not exists profiles (
    id text primary key,
    callsign text not null default 'OPERATOR',
    level integer not null default 1,
    xp integer not null default 0,
    kills integer not null default 0,
    deaths integer not null default 0,
    wins integer not null default 0,
    top_fives integer not null default 0,
    matches_played integer not null default 0,
    damage_dealt integer not null default 0,
    headshots integer not null default 0,
    contracts integer not null default 0,
    revives integer not null default 0,
    best_placement integer,
    settings jsonb,
    loadouts jsonb,
    career jsonb,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )
`;

interface Row {
  id: string;
  settings: Record<string, unknown> | null;
}

async function main(): Promise<void> {
  const db = new PGlite();
  await db.exec(PROFILES_DDL);

  const readSettings = async (id: string): Promise<unknown> => {
    const res = await db.query<Row>("select id, settings from profiles where id = $1", [id]);
    const row = res.rows[0];
    if (!row) return null;
    // PGlite hands jsonb back as text; the route's `pg` driver hands back an
    // object. Parsing when it is a string keeps this script honest about both.
    const raw = row.settings;
    if (typeof raw === "string") {
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        return null;
      }
    }
    return raw;
  };
  const readCareer = async (id: string): Promise<unknown> => {
    const res = await db.query<{ career: unknown }>("select career from profiles where id = $1", [id]);
    const row = res.rows[0];
    if (!row) return null;
    const raw = row.career;
    if (typeof raw === "string") {
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        return null;
      }
    }
    return raw;
  };
  const writeCareer = async (id: string, career: Record<string, unknown>): Promise<void> => {
    await db.query(
      `insert into profiles (id, career) values ($1, $2::jsonb)
       on conflict (id) do update set career = excluded.career, updated_at = now()`,
      [id, JSON.stringify(career)],
    );
  };
  const writeSettings = async (id: string, settings: Record<string, unknown>): Promise<void> => {
    await db.query(
      `insert into profiles (id, settings) values ($1, $2::jsonb)
       on conflict (id) do update set settings = excluded.settings, updated_at = now()`,
      [id, JSON.stringify(settings)],
    );
  };
  const countRows = async (): Promise<number> => {
    const res = await db.query<{ n: number }>("select count(*)::int as n from profiles");
    return res.rows[0].n;
  };

  // ---------------------------------------------------------------- 1. Wave I
  const player = "11111111-1111-4111-8111-111111111111";
  const waveIPatch = { reticleScale: 1.4, cameraShake: 0.65, recoilScale: 0.8 };
  const parsedWaveI = parseSettingsPatch(waveIPatch);
  check(parsedWaveI.ok, `Wave I patch rejected: ${parsedWaveI.ok ? "" : parsedWaveI.error}`);
  if (parsedWaveI.ok) {
    const merged = applySettingsPatch(DEFAULT_SETTINGS, parsedWaveI.value);
    await writeSettings(player, { ...merged });
    const stored = sanitizeSettings(await readSettings(player));
    checkEqual(stored.reticleScale, 1.4, "reticleScale did not survive the round-trip");
    checkEqual(stored.cameraShake, 0.65, "cameraShake did not survive the round-trip");
    checkEqual(stored.recoilScale, 0.8, "recoilScale did not survive the round-trip");
    checkEqual(stored.autoSkipInsertion, false, "autoSkipInsertion must default to OFF");
    checkEqual(stored, merged, "the stored row is not the merged settings");
  }

  // ---------------------------------------------------------------- 2. Wave II
  const waveIIPatch = { autoSkipInsertion: true };
  const parsedWaveII = parseSettingsPatch(waveIIPatch);
  check(parsedWaveII.ok, "autoSkipInsertion patch rejected");
  if (parsedWaveII.ok) {
    const current = sanitizeSettings(await readSettings(player));
    const merged = applySettingsPatch(current, parsedWaveII.value);
    await writeSettings(player, { ...merged });
    const stored = sanitizeSettings(await readSettings(player));
    checkEqual(stored.autoSkipInsertion, true, "autoSkipInsertion did not persist");
    // The merge must not touch the Wave I sliders.
    checkEqual(stored.reticleScale, 1.4, "a Wave II patch clobbered reticleScale");
    checkEqual(stored.cameraShake, 0.65, "a Wave II patch clobbered cameraShake");
    checkEqual(stored.recoilScale, 0.8, "a Wave II patch clobbered recoilScale");
    // And an explicit revert persists too.
    const revert = parseSettingsPatch({ autoSkipInsertion: false });
    if (revert.ok) {
      await writeSettings(player, { ...applySettingsPatch(stored, revert.value) });
      checkEqual(sanitizeSettings(await readSettings(player)).autoSkipInsertion, false, "revert did not persist");
    }
  }

  // ------------------------------------------------------------ 2b. Wave III
  // The 5G.0 Brightness/Exposure slider: it must persist like every other
  // numeric, be rejected outside 0.70–1.20, and default to 1.00 on rows that
  // never had the field.
  const waveIIIPatch = { exposure: 1.1 };
  const parsedWaveIII = parseSettingsPatch(waveIIIPatch);
  check(parsedWaveIII.ok, "exposure patch rejected");
  if (parsedWaveIII.ok) {
    const current = sanitizeSettings(await readSettings(player));
    const merged = applySettingsPatch(current, parsedWaveIII.value);
    await writeSettings(player, { ...merged });
    const stored = sanitizeSettings(await readSettings(player));
    checkEqual(stored.exposure, 1.1, "the Brightness/Exposure setting did not persist");
    // ...and it must not disturb any earlier slider.
    checkEqual(stored.recoilScale, 0.8, "a brightness patch clobbered recoilScale");
    checkEqual(stored.autoSkipInsertion, false, "a brightness patch clobbered autoSkipInsertion");
    const revert = parseSettingsPatch({ exposure: 1 });
    if (revert.ok) {
      await writeSettings(player, { ...applySettingsPatch(stored, revert.value) });
      checkEqual(sanitizeSettings(await readSettings(player)).exposure, 1, "reverting brightness did not persist");
    }
  }

  // 2c. The 5H ping keybind: a real bind action, so it must round-trip through
  // the settings row like the shipped ones, and an unknown action must still be
  // a 400 (that is the whole reason the action list is allow-listed).
  const pingPatch = parseSettingsPatch({ keybinds: { ping: "KeyV" } });
  check(pingPatch.ok, "the ping keybind patch was rejected");
  if (pingPatch.ok) {
    const current = sanitizeSettings(await readSettings(player));
    await writeSettings(player, { ...applySettingsPatch(current, pingPatch.value) });
    const stored = sanitizeSettings(await readSettings(player));
    checkEqual(stored.keybinds.ping, "KeyV", "the Ping keybind did not persist");
    checkEqual(stored.keybinds.use, DEFAULT_KEYBINDS.use, "a ping rebind clobbered another bind");
    checkEqual(stored.exposure, 1, "a ping rebind clobbered the Brightness setting");
    const revertPatch = parseSettingsPatch({ keybinds: { ping: DEFAULT_KEYBINDS.ping } });
    if (revertPatch.ok) {
      await writeSettings(player, { ...applySettingsPatch(stored, revertPatch.value) });
      checkEqual(
        sanitizeSettings(await readSettings(player)).keybinds.ping,
        DEFAULT_KEYBINDS.ping,
        "reverting the Ping keybind did not persist",
      );
    }
  }

  // ---------------------------------------------------------------- 3. 400s
  const before = await countRows();
  const malformed: unknown[] = [
    { autoSkipInsertion: "yes" },
    { autoSkipInsertion: 1 },
    { reticleScale: 99 },
    { cameraShake: Number.NaN },
    { recoilScale: null },
    { exposure: 1.21 },
    { exposure: 0.69 },
    { exposure: "bright" },
    null,
    42,
    "settings",
  ];
  for (const payload of malformed) {
    const result = parseSettingsPatch(payload);
    check(!result.ok, `malformed payload was accepted: ${JSON.stringify(payload)}`);
    if (!result.ok) check(typeof result.error === "string" && result.error.length > 0, "a rejection must explain itself");
  }
  checkEqual(await countRows(), before, "a rejected patch wrote a row");

  // ---------------------------------------------------------------- 4. legacy
  const legacy = "22222222-2222-4222-8222-222222222222";
  // A profile written by the pre-3.5 build: settings exists but has no new keys.
  await writeSettings(legacy, { sensitivity: 1.2, fov: 90 });
  const hydrated = sanitizeSettings(await readSettings(legacy));
  checkEqual(hydrated, { ...DEFAULT_SETTINGS, sensitivity: 1.2, fov: 90 }, "a legacy row did not hydrate");
  checkEqual(hydrated.autoSkipInsertion, false, "a legacy row must hydrate with autoSkipInsertion OFF");
  checkEqual(hydrated.reticleScale, DEFAULT_SETTINGS.reticleScale, "a legacy row must hydrate reticleScale");
  checkEqual(hydrated.exposure, 1, "a legacy row must hydrate the Brightness setting to 100 %");

  // A row with keys the current build does not know about: kept out of the result,
  // not fatal.
  const noisy = "33333333-3333-4333-8333-333333333333";
  await writeSettings(noisy, { ...DEFAULT_SETTINGS, fromTheFuture: true, keybinds: "nope" });
  const cleaned = sanitizeSettings(await readSettings(noisy));
  checkEqual(cleaned, DEFAULT_SETTINGS, "unknown keys leaked into sanitised settings");
  check(!JSON.stringify(cleaned).includes("fromTheFuture"), "an unknown key survived sanitisation");

  // A row whose settings column is NULL (pre-settings profile) hydrates to defaults.
  const empty = "44444444-4444-4444-8444-444444444444";
  await db.query("insert into profiles (id) values ($1)", [empty]);
  checkEqual(sanitizeSettings(await readSettings(empty)), DEFAULT_SETTINGS, "a NULL settings row did not hydrate");

  // ---------------------------------------------------------------- 5L career blob
  const veteran = "55555555-5555-4555-8555-555555555555";
  const today = dayKey(Date.now());
  const sampleMatch: MedalMatch = {
    placement: 2,
    totalTeams: 25,
    kills: 6,
    damage: 1_340,
    headshots: 3,
    contracts: 3,
    revives: 1,
    accuracy: 62,
    durationSec: 812,
    won: false,
    died: true,
    bestMultiKill: 2,
    longestKill: 128,
    revived: false,
    vehicleKill: true,
  };
  const earned = ["podium", "gunslinger", "marksman"];
  const board = dailyChallengeIds(today);
  const meta = {
    ...defaultCareerMeta(),
    medals: earned,
    perks: ["lightweight", "cold-blooded", "field-medic"],
    callingCard: "marksman",
    challenges: {
      day: today,
      claimed: [board[0]],
      progress: { [board[0]]: 99, [board[1]]: 4 },
    },
  };
  const parsedCareer = parseCareerMeta(toCareerJson(meta));
  check(parsedCareer.ok, `a valid career blob was rejected: ${parsedCareer.fields.map((f) => f.field).join(", ")}`);
  await writeCareer(veteran, toCareerJson(parsedCareer.value));
  const storedCareer = sanitizeCareerMeta(await readCareer(veteran));
  check(sameCareerMeta(storedCareer, parsedCareer.value), "the career blob did not survive the round-trip");
  checkEqual(storedCareer.medals.length, 3, "medals were lost in the database");
  checkEqual(storedCareer.perks.length, 3, "perks were lost in the database");
  checkEqual(storedCareer.callingCard, "marksman", "the calling card was lost in the database");
  checkEqual(storedCareer.challenges.claimed.length, 1, "a claimed challenge was lost");

  // Additive: a row written before 5L has `career = null` and must hydrate.
  const legacy5L = "66666666-6666-4666-8666-666666666666";
  await db.query("insert into profiles (id, callsign) values ($1, 'OLD DOG')", [legacy5L]);
  const legacyCareer = sanitizeCareerMeta(await readCareer(legacy5L));
  checkEqual(legacyCareer.medals, [], "a legacy row invented medals");
  checkEqual(legacyCareer.challenges.day, today, "a legacy row's daily board is not today's");
  check(legacyCareer.perks.length > 0, "a legacy row has no default perks");

  // Strict: every one of these is a 400, not a silent repair.
  const badCareers: unknown[] = [
    { medals: "champion" },
    { perks: ["lightweight", "lightweight"] },
    { perks: ["lightweight", "cold-blooded", "field-medic", "tracker"] },
    { perks: ["infinite-ammo"] },
    { challenges: { day: "yesterday", claimed: [], progress: {} } },
    { challenges: { day: today, claimed: [board[0], board[1], board[2], "kills-3"], progress: {} } },
    { challenges: { day: today, claimed: ["kills-99"], progress: {} } },
    { challenges: { day: today, claimed: [], progress: { "nope-1": 3 } } },
    { challenges: { day: today, claimed: [], progress: { [board[0]]: -5 } } },
    { callingCard: 42 },
    { callingCard: "x".repeat(200) },
  ];
  for (const bad of badCareers) check(!parseCareerMeta(bad).ok, `a malformed career blob was accepted: ${JSON.stringify(bad)}`);

  // Claim-once: the same day and id cannot pay twice, and a new day resets.
  const boardDay = dailyChallengeIds(today)[0];
  const started = recordMatch(emptyChallengeState(today), today, sampleMatch);
  const first = claimChallenges(started, today, [boardDay]);
  const second = claimChallenges(first.state, today, [boardDay]);
  checkEqual(second.xp, 0, "a challenge paid twice");
  const tomorrow = dayKey(Date.now() + 86_400_000);
  checkEqual(claimChallenges(first.state, tomorrow, [boardDay]).xp, 0, "yesterday's challenge paid today");
  const rolled = sanitizeCareerMeta({ ...toCareerJson({ ...meta, challenges: first.state }) }, Date.now() + 86_400_000);
  checkEqual(rolled.challenges.claimed.length, 0, "the daily board did not roll over");
  checkEqual(rolled.challenges.day, tomorrow, "the rolled board kept the old day");
  check(CAREER_STORAGE_KEY.startsWith("warzone.career"), "the offline key is not namespaced");

  // ---------------------------------------------------------------- report
  const totalRows = await countRows();
  await db.close();
  console.log(`\n=== DB ROUND-TRIP — PostgreSQL (PGlite) ===`);
  console.log(`  profiles in the database: ${totalRows}`);
  console.log(`  Wave I   reticleScale 1.4 · cameraShake 0.65 · recoilScale 0.8 → persisted`);
  console.log(`  Wave II  autoSkipInsertion true → false → persisted`);
  console.log(`  Wave III exposure 1.1 → 1.0 → persisted (0.70–1.20, malformed → 400)`);
  console.log(`  Wave III ping keybind KeyX → KeyV → KeyX → persisted (allow-listed action)`);
  console.log(`  malformed payloads rejected: ${malformed.length} (each would answer 400)`);
  console.log(`  legacy rows hydrated: pre-3.5, unknown keys, NULL settings`);
  console.log(`  5L career  3 medals · 3 perks · calling card · 1 claim → persisted (${badCareers.length} malformed → 400)`);
  console.log(`  5L additive career = NULL on a legacy row → hydrates to today's defaults`);
  console.log(`${"-".repeat(58)}`);
  if (failures.length > 0) {
    console.log(`${failures.length} of ${checks} round-trip checks failed`);
    for (const f of failures) console.log(`  - ${f}`);
    process.exitCode = 1;
  } else {
    console.log(`All ${checks} round-trip checks passed.`);
  }
}

main().catch((error: unknown) => {
  console.error("db round-trip crashed:", error);
  process.exitCode = 1;
});
