// ============================================================
// CAREER — medals, dailies, perks, blob, charts, range (task 5L)
// ============================================================
//
// The five new 5L modules all decide things that must not depend on the clock,
// the network or a random number, so every check below can be exact:
//
//   medals      18 awards, four rarities, paid once ever
//   dailies     24 challenges, 3 a day, deterministic per UTC day, claim-once
//   perks       12 perks, 3 tiers, ±8 % caps, strict parse
//   career-meta strict at the door, lenient at hydration, canonical compare
//   charts      pure series maths over 0..N matches
//   range       the armory readout equals the engine's ballistics
//   highlights  best moment + next unlock

import assert from "node:assert/strict";
import {
  CALLING_CARDS,
  CHALLENGES,
  DAILY_COUNT,
  MEDALS,
  MEDAL_BY_ID,
  MEDAL_XP,
  MULTI_KILL_WINDOW,
  callingCardById,
  challengeProgress,
  claimChallenges,
  dailyBoard,
  dailyChallengeIds,
  dailyChallenges,
  dayKey,
  earnedMedals,
  emptyChallengeState,
  medalCompletion,
  medalEarned,
  medalXp,
  newlyEarned,
  nextMedal,
  pickCallingCard,
  recordMatch,
  unlockedCallingCards,
  type MedalMatch,
} from "../../../src/lib/medals";
import {
  DEFAULT_PERKS,
  PERK_CAPS,
  PERKS,
  PERK_BY_ID,
  isPerkId,
  parsePerks,
  perkEffects,
  perkStatRows,
  perksByTier,
  sanitizePerks,
} from "../../../src/lib/perks";
import {
  CAREER_LIMITS,
  defaultCareerMeta,
  parseCareerMeta,
  sameCareerMeta,
  sanitizeCareerMeta,
  toCareerJson,
  perkSummary,
} from "../../../src/lib/career-meta";
import { accuracySeries, allSeries, kdSeries, placementSeries, summarize } from "../../../src/lib/career-charts";
import { DUMMY_HP, damageAtDistance, rangeShot, ttkCurve } from "../../../src/lib/range";
import { bestMoment, medalDefs, nextUnlock } from "../../../src/lib/highlights";
import { WEAPONS, rarityDmgMult } from "../../../src/game/weaponsData";
import { weaponStats } from "../../../src/lib/loadouts";
import { clamp, lerp } from "../../../src/game/utils";
import { suite, section, test } from "../harness";

suite("career");

/** The match every predicate is exercised against. */
const MATCH: MedalMatch = {
  placement: 1,
  totalTeams: 15,
  kills: 12,
  damage: 1880,
  headshots: 6,
  contracts: 4,
  revives: 3,
  accuracy: 70,
  durationSec: 800,
  won: true,
  died: false,
  bestMultiKill: 4,
  longestKill: 130,
  revived: false,
  vehicleKill: true,
};

section("medals");

test("18 medals, four rarities, XP 150..1200 by rarity", () => {
  assert.equal(MEDALS.length, 18);
  assert.equal(new Set(MEDALS.map((m) => m.id)).size, 18);
  const rarities = new Set(MEDALS.map((m) => m.rarity));
  assert.equal(rarities.size, 4);
  assert.deepEqual(MEDAL_XP, { common: 150, rare: 350, epic: 650, legendary: 1200 });
  for (const medal of MEDALS) {
    assert.equal(medal.xp, MEDAL_XP[medal.rarity], `${medal.id} pays its rarity`);
    assert.ok(medal.name.length > 0 && medal.desc.length > 0);
    assert.ok(medal.xp >= 150 && medal.xp <= 1200);
  }
  // Every rarity is represented, and the union of payouts is the four levels.
  assert.deepEqual([...new Set(MEDALS.map((m) => m.xp))].sort((a, b) => a - b), [150, 350, 650, 1200]);
});

test("every medal is earned by the reference match and pays once", () => {
  const all = earnedMedals(MATCH);
  assert.equal(all.length, 18, "the reference match is a flawless run");
  assert.deepEqual(all, MEDALS.map((m) => m.id), "table order");
  for (const id of all) assert.equal(medalEarned(id, MATCH), true, id);
  // A second evaluation of the same match pays nothing.
  assert.deepEqual(newlyEarned(MATCH, all), []);
  // Holding a subset only yields the rest.
  const first = newlyEarned(MATCH, all.slice(0, 5));
  assert.equal(first.length, 13);
  assert.deepEqual(first.map((m) => m.id), all.slice(5).map((id) => MEDAL_BY_ID[id].id));
});

test("a losing, quiet match earns nothing", () => {
  const quiet: MedalMatch = {
    ...MATCH,
    placement: 12,
    kills: 0,
    damage: 120,
    headshots: 0,
    contracts: 0,
    revives: 0,
    accuracy: 12,
    durationSec: 200,
    won: false,
    died: true,
    bestMultiKill: 0,
    longestKill: 0,
    revived: false,
    vehicleKill: false,
  };
  assert.deepEqual(earnedMedals(quiet), []);
  assert.equal(MULTI_KILL_WINDOW, 4);
});

test("multikill medals need the window, not just the count", () => {
  const base: MedalMatch = { ...MATCH, placement: 4, won: false, died: true, kills: 4, headshots: 0, contracts: 0, revives: 0, damage: 400, accuracy: 30, durationSec: 300, longestKill: 0, vehicleKill: false, revived: false };
  const outside = earnedMedals({ ...base, bestMultiKill: 1 });
  const inside = earnedMedals({ ...base, bestMultiKill: 2 });
  assert.ok(!outside.includes("double-kill"));
  assert.ok(inside.includes("double-kill"));
  assert.ok(!inside.includes("triple-kill"));
});

test("medal XP, next medal and completion are consistent", () => {
  const all = earnedMedals(MATCH);
  const xp = medalXp(all);
  assert.equal(xp, all.reduce((sum, id) => sum + MEDAL_BY_ID[id].xp, 0));
  assert.equal(medalXp([]), 0);
  assert.equal(medalXp(["not-a-medal"]), 0);

  const none = medalCompletion([]);
  assert.deepEqual(none, { earned: 0, total: 18, fraction: 0 });
  const full = medalCompletion(all);
  assert.equal(full.fraction, 1);
  assert.equal(nextMedal(all), null);
  const next = nextMedal(all.slice(1));
  assert.ok(next && next.id === all[0], "the earliest unearned medal is the next one");
});

section("dailies");

test("24 challenges, 3 a day, identical everywhere for the same UTC day", () => {
  assert.equal(CHALLENGES.length, 24);
  assert.equal(DAILY_COUNT, 3);
  const day = "2026-12-17";
  const a = dailyChallengeIds(day);
  const b = dailyChallengeIds(day);
  assert.deepEqual(a, b, "no randomness: the board is a function of the day");
  assert.equal(a.length, 3);
  assert.equal(new Set(a).size, 3);
  // Another day draws a different board (deterministic, but not constant).
  const other = dailyChallengeIds("2027-01-05");
  assert.notDeepEqual(a, other);
  assert.deepEqual(dailyChallenges(day).map((c) => c.id), a);
});

test("dayKey is UTC and stable", () => {
  assert.equal(dayKey(Date.UTC(2026, 11, 17, 23, 59, 59)), "2026-12-17");
  assert.equal(dayKey(Date.UTC(2026, 11, 18, 0, 0, 0)), "2026-12-18");
});

test("challenge progress is a max over the day, capped at the target", () => {
  const day = dayKey(Date.UTC(2026, 11, 17, 12, 0, 0));
  const board = dailyChallengeIds(day);
  let state = emptyChallengeState(day);
  const killer: MedalMatch = { ...MATCH, kills: 4 };
  state = recordMatch(state, day, killer);
  // A weaker follow-up must not lower the best.
  state = recordMatch(state, day, { ...MATCH, kills: 1 });
  const kills = board.map((id) => CHALLENGES.find((c) => c.id === id)!).filter((c) => c.metric === "kills");
  for (const def of kills) {
    assert.ok((state.progress[def.id] ?? 0) <= def.target);
    assert.equal(state.progress[def.id], Math.min(def.target, 4));
  }
  // Only board challenges are recorded.
  const offBoard = CHALLENGES.find((c) => !board.includes(c.id))!;
  assert.equal(state.progress[offBoard.id], undefined);
  assert.equal(challengeProgress(offBoard.id, killer) >= 0, true);
});

test("claims pay once, only for finished work on today's board", () => {
  const day = dayKey(Date.UTC(2026, 11, 17, 12, 0, 0));
  let state = emptyChallengeState(day);
  state = recordMatch(state, day, MATCH);
  const done = dailyBoard(state, day).filter((e) => e.complete).map((e) => e.def.id);
  assert.ok(done.length > 0);

  const first = claimChallenges(state, day, done);
  assert.deepEqual(first.claimed, done);
  assert.ok(first.xp > 0);
  const expected = done.reduce((sum, id) => sum + CHALLENGES.find((c) => c.id === id)!.xp, 0);
  assert.equal(first.xp, expected);

  // Replay: nothing paid, state untouched.
  const replay = claimChallenges(first.state, day, done);
  assert.equal(replay.xp, 0);
  assert.deepEqual(replay.claimed, []);
  assert.deepEqual(replay.state.claimed, first.state.claimed);

  // A different day refuses yesterday's board.
  const tomorrow = "2026-12-18";
  assert.equal(claimChallenges(first.state, tomorrow, done).xp, 0);
  // An unfinished challenge is refused too.
  const fresh = emptyChallengeState(day);
  assert.equal(claimChallenges(fresh, day, [done[0]]).xp, 0);
  // So is an id that is not on today's board at all.
  const off = CHALLENGES.find((c) => !done.includes(c.id) && !dailyChallengeIds(day).includes(c.id))!;
  assert.equal(claimChallenges(first.state, day, [off.id]).xp, 0);
});

section("calling cards");

test("8 cards, unlocked by medals, and the equipped card is always owned", () => {
  assert.equal(CALLING_CARDS.length, 8);
  const none = unlockedCallingCards([]);
  assert.ok(none.length >= 1, "the default card is free");
  assert.equal(none[0].id, callingCardById("recruit").id);
  const all = unlockedCallingCards(MEDALS.map((m) => m.id));
  assert.equal(all.length, CALLING_CARDS.length);

  // A locked card falls back to the default instead of being equipped.
  assert.equal(pickCallingCard("champion", []), "recruit");
  assert.equal(pickCallingCard("champion", ["champion"]), "champion");
  assert.equal(pickCallingCard(42, []), "recruit");
  // Garbage resolves to the default card, never a crash.
  assert.equal(callingCardById(null).id, "recruit");
});

section("perks");

test("12 perks over 3 tiers, at most one per tier", () => {
  assert.equal(PERKS.length, 12);
  assert.equal(new Set(PERKS.map((p) => p.id)).size, 12);
  for (const tier of [1, 2, 3] as const) assert.equal(perksByTier(tier).length, 4, `tier ${tier}`);
  const picks = parsePerks(["lightweight", "cold-blooded", "quickdraw"]);
  assert.equal(picks.ok, true);
  // Two tier-1 perks are refused.
  assert.equal(parsePerks(["lightweight", "scavenger"]).ok, false);
  assert.equal(parsePerks(["lightweight", "lightweight"]).ok, false);
  assert.equal(parsePerks(["nope"]).ok, false);
  assert.equal(parsePerks("lightweight").ok, false);
  assert.equal(parsePerks([]).ok, true);
  // Five ids is more than three tiers can hold.
  assert.equal(parsePerks(["lightweight", "cold-blooded", "quickdraw", "lightweight"]).ok, false);
});

test("no perk takes an axis past the 8 % cap", () => {
  for (const perk of PERKS) {
    for (const [axis, value] of Object.entries(perk.effect)) {
      if (typeof value !== "number") continue;
      const cap = (PERK_CAPS as Record<string, { min: number; max: number }>)[axis];
      assert.ok(cap, `${perk.id} touches un-capped axis ${axis}`);
      assert.ok(
        value >= cap.min && value <= cap.max,
        `${perk.id}.${axis} = ${value} outside ${cap.min}..${cap.max}`,
      );
    }
  }
  // Stacking all three tiers still lands inside the caps.
  const stacked = perkEffects(["lightweight", "cold-blooded", "quickdraw"]);
  assert.ok(stacked.moveSpeed <= PERK_CAPS.moveSpeed.max);
  assert.ok(stacked.reloadTime >= PERK_CAPS.reloadTime.min);
  assert.ok(stacked.recoil >= PERK_CAPS.recoil.min);
  // The named numbers from the brief.
  const light = perkEffects(["lightweight"]);
  assert.ok(Math.abs(light.moveSpeed - 1.06) < 1e-9, "Lightweight is +6 % speed");
  const hands = perkEffects(["quick-hands"]);
  assert.ok(Math.abs(hands.reloadTime - 0.82) < 1e-9, "Quick Hands is −18 % reload");
  assert.ok(perkEffects(["iron-lungs"]).breathBonus >= 2);
});

test("perk effects and stat rows are sane for no perks and for all tiers", () => {
  const none = perkEffects([]);
  assert.equal(none.moveSpeed, 1);
  assert.equal(none.reloadTime, 1);
  assert.equal(none.breathBonus, 0);
  assert.equal(none.ammoBonus, 0);
  const rows = perkStatRows(["lightweight", "cold-blooded", "quickdraw"]);
  assert.equal(rows.length, 12);
  for (const row of rows) {
    if (row.percent !== null) assert.ok(Number.isFinite(row.percent));
    if (row.note !== undefined) assert.ok(row.note.length > 0);
  }
  assert.ok(DEFAULT_PERKS.every((id) => isPerkId(id)));
  assert.equal(sanitizePerks(["nope", "lightweight"]).length >= 1, true);
  assert.equal(perkSummary([]), "NO PERKS");
  assert.ok(perkSummary(["lightweight"]).includes(PERK_BY_ID.lightweight.name));
});

section("career blob");

test("defaults are valid and round-trip through JSON", () => {
  const now = Date.UTC(2026, 11, 17, 9, 0, 0);
  const meta = defaultCareerMeta(now);
  assert.deepEqual(meta.medals, []);
  assert.equal(meta.challenges.day, "2026-12-17");
  assert.equal(meta.pendingXp, 0);
  const json = toCareerJson(meta);
  const parsed = parseCareerMeta(json, now);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.fields));
  assert.equal(sameCareerMeta(parsed.value, meta), true);
});

test("the strict reader refuses malformed blobs with a field error", () => {
  const now = Date.UTC(2026, 11, 17, 9, 0, 0);
  const today = dayKey(now);
  const board = dailyChallengeIds(today);
  const bad: unknown[] = [
    "nope",
    42,
    [],
    { medals: "champion" },
    { medals: [7] },
    { medals: Array.from({ length: CAREER_LIMITS.medals + 1 }, () => "champion") },
    { perks: ["lightweight", "scavenger"] },
    { perks: ["ghost"] },
    { perks: "lightweight" },
    { challenges: 5 },
    { challenges: { day: "17-12-2026" } },
    { challenges: { day: today, claimed: ["kills-3"] } },
    { challenges: { day: today, progress: { "kills-3": -3 } } },
    { challenges: { day: today, progress: { "not-a-challenge": 3 } } },
    { challenges: { day: today, claimed: "kills-3" } },
    { callingCard: 12 },
    { pendingXp: -1 },
    { pendingXp: 1.5 },
    { pendingXp: "100" },
  ];
  for (const value of bad) {
    const parsed = parseCareerMeta(value, now);
    assert.equal(parsed.ok, false, `should refuse ${JSON.stringify(value)}`);
    assert.ok(parsed.fields.length > 0);
    // Even refused, a usable value comes back.
    assert.equal(parsed.value.challenges.day.length, 10);
  }
  // `claimed` must be on the day's board, so a plausible id off-board fails.
  const off = CHALLENGES.find((c) => !board.includes(c.id))!.id;
  assert.equal(parseCareerMeta({ challenges: { day: today, claimed: [off] } }, now).ok, false);
  // A claim that is on the board is fine.
  assert.equal(parseCareerMeta({ challenges: { day: today, claimed: [board[0]] } }, now).ok, true);
});

test("absent keys are defaulted, not errors", () => {
  const now = Date.UTC(2026, 11, 17, 9, 0, 0);
  for (const value of [{}, { medals: [] }, null, undefined]) {
    const parsed = parseCareerMeta(value, now);
    assert.equal(parsed.ok, true, JSON.stringify(value));
  }
  const onlyCard = parseCareerMeta({ callingCard: "recruit" }, now);
  assert.equal(onlyCard.ok, true);
  assert.ok(onlyCard.value.perks.length > 0, "perks default rather than empty");
});

test("hydration is lenient and rolls the daily board over", () => {
  const yesterday = Date.UTC(2026, 11, 16, 9, 0, 0);
  const today = Date.UTC(2026, 11, 17, 9, 0, 0);
  const stale = { ...toCareerJson(defaultCareerMeta(yesterday)), medals: ["champion"] };
  const hydrated = sanitizeCareerMeta(stale, today);
  assert.equal(hydrated.challenges.day, dayKey(today));
  assert.deepEqual(hydrated.medals, ["champion"]);
  assert.equal(hydrated.pendingXp, 0);

  // Legacy `NULL` (pre-5L rows) hydrates to today's defaults.
  const legacy = sanitizeCareerMeta(null, today);
  assert.deepEqual(legacy, defaultCareerMeta(today));

  // Junk fields are repaired, never thrown.
  const junk = sanitizeCareerMeta({ medals: "x", perks: 5, callingCard: "champion", pendingXp: 1e12 }, today);
  assert.equal(junk.callingCard, "recruit");
  assert.ok(junk.pendingXp <= CAREER_LIMITS.pendingXp);
  assert.ok(junk.perks.length > 0);
});

test("sameCareerMeta ignores key order (jsonb sorts keys)", () => {
  const now = Date.UTC(2026, 11, 17, 9, 0, 0);
  const a = defaultCareerMeta(now);
  const reordered = JSON.parse(JSON.stringify(toCareerJson(a))) as Record<string, unknown>;
  const sortedProg: Record<string, number> = {};
  const day = dailyChallengeIds(a.challenges.day);
  a.challenges.progress[day[0]] = 2;
  a.challenges.progress[day[1]] = 1;
  (reordered.challenges as { progress: Record<string, number> }).progress = { [day[1]]: 1, [day[0]]: 2 };
  assert.equal(sameCareerMeta(a, parseCareerMeta(reordered, now).value), true);
  sortedProg[day[0]] = 3;
  assert.equal(sameCareerMeta(a, { ...a, challenges: { ...a.challenges, progress: sortedProg } }), false);
});

section("charts");

/**
 * Newest first, exactly like `GET /api/matches` hands history to the panel; the
 * chart module reverses it so the graph reads left-to-right through time.
 */
const HISTORY = [
  { placement: 1, totalTeams: 15, kills: 8, damage: 1500, headshots: 4, accuracy: 61, won: true, died: false, durationSec: 900, createdAt: "2026-12-16T10:00:00.000Z" },
  { placement: 4, totalTeams: 15, kills: 5, damage: 900, headshots: 2, accuracy: 45, won: false, died: false, durationSec: 600, createdAt: "2026-12-15T10:00:00.000Z" },
  { placement: 9, totalTeams: 15, kills: 2, damage: 320, headshots: 1, accuracy: 30, won: false, died: true, durationSec: 300, createdAt: "2026-12-14T10:00:00.000Z" },
];

test("series handle 0, 1 and N matches without NaN", () => {
  for (const history of [[], HISTORY.slice(0, 1), HISTORY]) {
    for (const series of allSeries(history)) {
      assert.equal(series.count, history.length);
      for (const point of series.points) {
        assert.ok(Number.isFinite(point.value) && Number.isFinite(point.x) && Number.isFinite(point.y));
        assert.ok(point.x >= 0 && point.x <= 100 && point.y >= 0 && point.y <= 100);
      }
      if (history.length === 0) assert.equal(series.path, "");
      if (history.length === 1) assert.equal(series.points[0].x, 50);
      assert.ok(!series.path.includes("NaN"));
    }
  }
});

test("placement is normalised by field size and inverted so a win is the top", () => {
  const series = placementSeries(HISTORY);
  assert.equal(series.points.length, 3);
  // Chronological: oldest first, so the win is the last point and the highest.
  const last = series.points.at(-1)!;
  const first = series.points[0];
  assert.ok(last.value > first.value);
  assert.ok(last.y < first.y, "SVG y grows downwards");
  assert.ok(Math.abs(last.raw - 100 * (1 - 1 / 15)) < 1e-9, "1st of 15 is near the top");
});

test("K/D and accuracy series track the history", () => {
  const kd = kdSeries(HISTORY);
  // 2 kills / 1 death, then 7/2, then 15/2 (the win adds no death).
  assert.ok(Math.abs(kd.points[0].raw - 2) < 1e-9);
  assert.ok(Math.abs(kd.points[1].raw - 3.5) < 1e-9);
  assert.ok(Math.abs(kd.points[2].raw - 7.5) < 1e-9);
  const acc = accuracySeries(HISTORY);
  assert.deepEqual(acc.points.map((p) => p.raw), [30, 45, 61]);
  const summary = summarize(HISTORY);
  assert.equal(summary.matches, 3);
  assert.equal(summary.wins, 1);
  assert.equal(summary.kills, 15);
  assert.equal(summary.deaths, 2);
  assert.equal(summary.bestPlacement, 1);
  assert.equal(summarize([]).kd, 0);
  assert.equal(summarize([]).bestPlacement, null);
});

section("firing range");

test("range damage equals the engine's ballistics at every distance", () => {
  for (const defId of Object.keys(WEAPONS)) {
    const def = WEAPONS[defId];
    for (const distance of [5, 12, 25, 50, 75, 100, 150, 200]) {
      const expected =
        def.damage *
        rarityDmgMult("common", def) *
        lerp(1, def.minDmgMult, clamp((distance - def.range[0]) / Math.max(1e-6, def.range[1] - def.range[0]), 0, 1));
      assert.ok(Math.abs(damageAtDistance(defId, distance) - expected) < 1e-6, `${defId} @ ${distance} m`);
      const shot = rangeShot({ defId, distance, headshot: false });
      assert.ok(Math.abs(shot.damage - expected) < 0.006, `${defId} shot readout @ ${distance} m`);
      assert.ok(Number.isFinite(shot.ttk) && shot.ttk >= 0);
      assert.ok(shot.shotsToKill >= 1);
      assert.ok(shot.falloff >= def.minDmgMult - 1e-6 && shot.falloff <= 1 + 1e-6);
    }
  }
});

test("headshots, plates and TTK follow the stats table", () => {
  const body = rangeShot({ defId: "m4", distance: 30, headshot: false });
  const head = rangeShot({ defId: "m4", distance: 30, headshot: true });
  assert.ok(Math.abs(head.damage / body.damage - WEAPONS.m4.headMult) < 1e-6);
  assert.ok(head.shotsToKill <= body.shotsToKill);

  const plated = rangeShot({ defId: "m4", distance: 30, headshot: false, plated: true });
  assert.equal(plated.effectiveHp, DUMMY_HP + 50);
  assert.ok(plated.shotsToKill >= body.shotsToKill);

  const stats = weaponStats("m4", {});
  assert.ok(Math.abs(body.shotsPerSecond - stats.rpm / 60) < 0.01);
  assert.ok(Math.abs(body.ttk - (body.shotsToKill - 1) / (stats.rpm / 60)) < 1e-3);

  // A shotgun's burst is per trigger pull, not per pellet.
  const boom = rangeShot({ defId: "saiga", distance: 10, headshot: false });
  if (WEAPONS.saiga) {
    assert.equal(boom.pellets, Math.max(1, WEAPONS.saiga.pellets));
    assert.ok(boom.burst >= boom.damage);
  }
  // Out-of-range distances clamp instead of extrapolating.
  assert.equal(rangeShot({ defId: "m4", distance: -50, headshot: false }).shotsToKill, rangeShot({ defId: "m4", distance: 5, headshot: false }).shotsToKill);
  assert.equal(ttkCurve("m4", false).length >= 5, true);
  assert.equal(ttkCurve("m4", false).every((p) => Number.isFinite(p.ttk)), true);
});

section("highlights");

test("best moment picks the rarest achievement and cites a real number", () => {
  assert.equal(bestMoment(MATCH).title, "LAST SQUAD STANDING");
  assert.equal(bestMoment({ ...MATCH, won: false, placement: 2 }).title, "PODIUM FINISH");
  assert.equal(bestMoment({ ...MATCH, won: false, placement: 9, kills: 9 }).title, "ONE-MAN ARMY");
  assert.equal(
    bestMoment({ ...MATCH, won: false, placement: 9, kills: 4, headshots: 3, contracts: 0 }).title,
    "HEADSHOT CLINIC",
  );
  assert.equal(bestMoment({ ...MATCH, won: false, placement: 9, kills: 1, headshots: 0, contracts: 4 }).title, "CONTRACT SWEEP");
  const nothing = bestMoment({ won: false, placement: 20, kills: 0, damage: 0, headshots: 0, contracts: 0, revives: 0, accuracy: 0, durationSec: 60, died: true, totalTeams: 25 });
  assert.ok(nothing.title.length > 0 && nothing.detail.length > 0);
});

test("next unlock prefers a claimable daily, then the nearest one", () => {
  const now = Date.UTC(2026, 11, 17, 9, 0, 0);
  const day = dayKey(now);
  const base = defaultCareerMeta(now);
  let state = recordMatch(base.challenges, day, MATCH);
  const career = { ...base, challenges: state };
  const board = dailyBoard(state, day);
  const complete = board.filter((entry) => entry.complete && !entry.claimed);
  const unlock = nextUnlock(career, MATCH, now);
  assert.ok(unlock, "there is always something to chase");
  assert.equal(unlock.kind, "daily");
  if (complete.length > 0) assert.ok(unlock.remaining <= 0, "a claimable order comes first");
  else assert.ok(unlock.remaining > 0);

  // Nothing recorded: a daily with the smallest remaining wins.
  const fresh = nextUnlock({ ...base, challenges: emptyChallengeState(day), medals: MEDALS.map((m) => m.id) }, MATCH, now);
  assert.ok(fresh);
  assert.equal(fresh.kind, "daily");

  state = claimChallenges(state, day, dailyBoard(state, day).map((e) => e.def.id)).state;
  const claimedCareer = { ...base, challenges: state };
  // Every order on the board is paid, so the chase falls back to the next medal.
  const after = nextUnlock(claimedCareer, MATCH, now);
  assert.ok(after);
  assert.equal(after.kind, "medal");
  assert.equal(after.title, nextMedal([])?.name);

  // No dailies left and every medal held: nothing to chase.
  const everything = { ...base, medals: MEDALS.map((m) => m.id), challenges: { day, claimed: dailyChallengeIds(day).slice(0, DAILY_COUNT), progress: {} } };
  assert.equal(nextUnlock(everything, MATCH, now), null);

  assert.equal(medalDefs(["champion", "podium"]).length, 2);
  assert.equal(medalDefs(["nope"]).length, 0);
});
