// ============================================================
// PROGRESSION — XP curve, career rollups, level crossings
// ============================================================
//
// Ported from the Phase 1/2 `verify-logic.ts` monolith; only the file
// boundary changed, so every assertion below is the one that already
// guarded this module. 14 checks.

import assert from "node:assert/strict";
import type { CareerProfile } from "../../../src/lib/progression";
import { MAX_LEVEL, MAX_XP_GAIN, accuracyPercent, applyXp, placementXp, rollUpCareer, sanitizeCareer, xpForLevel } from "../../../src/lib/progression";
import { suite, section, test } from "../harness";

suite("progression");

/** A blank career, the shape every rollup assertion starts from. */
const emptyCareer = (): CareerProfile => sanitizeCareer(null);

section("xp curve (task 1.8, overflow guard in 1.10)");

test("curve is 800 + 350 per level", () => {
  assert.equal(xpForLevel(1), 800);
  assert.equal(xpForLevel(2), 1150);
  assert.equal(xpForLevel(3), 1500);
  assert.equal(xpForLevel(0), 800, "levels below 1 clamp to 1");
  assert.equal(xpForLevel(Number.NaN), 800, "NaN clamps to level 1");
  assert.equal(xpForLevel(5000), xpForLevel(MAX_LEVEL), "levels cap at MAX_LEVEL");
});

test("a single level-up consumes exactly one threshold", () => {
  const justBelow = applyXp({ level: 1, xp: 0 }, 799);
  assert.deepEqual(
    { level: justBelow.level, xp: justBelow.xp, leveledUp: justBelow.leveledUp },
    { level: 1, xp: 799, leveledUp: false },
  );
  const exact = applyXp({ level: 1, xp: 0 }, 800);
  assert.deepEqual(
    { level: exact.level, xp: exact.xp, leveledUp: exact.leveledUp },
    { level: 2, xp: 0, leveledUp: true },
  );
});

test("multiple level-ups in one grant roll over correctly", () => {
  // 800 (→2) + 1150 (→3) + 1500 (→4) = 3450 to reach level 4 with 0 xp.
  const result = applyXp({ level: 1, xp: 0 }, 3450);
  assert.equal(result.level, 4);
  assert.equal(result.xp, 0);
  assert.equal(result.levelsGained, 3);
});

test("an absurd grant cannot hang or overflow the level loop", () => {
  const started = Date.now();
  const result = applyXp({ level: 1, xp: 0 }, 1e12);
  assert.ok(Date.now() - started < 1000, "level-up loop must terminate immediately");
  assert.ok(result.level <= MAX_LEVEL, "level must stay capped");
  assert.ok(result.xp >= 0 && result.xp < xpForLevel(result.level), "xp stays inside the band");
  assert.ok(result.levelsGained <= MAX_LEVEL);
});

test("MAX_LEVEL is terminal and the bar stays visibly full", () => {
  const result = applyXp({ level: MAX_LEVEL, xp: 0 }, MAX_XP_GAIN);
  assert.equal(result.level, MAX_LEVEL);
  assert.ok(result.xp <= xpForLevel(MAX_LEVEL) - 1);
  assert.equal(result.leveledUp, false);
});

test("negative / NaN / Infinity grants are neutralised", () => {
  for (const bad of [-500, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const result = applyXp({ level: 3, xp: 100 }, bad);
    assert.equal(result.level, 3, `grant ${bad} must not change the level`);
    assert.equal(result.xp, 100, `grant ${bad} must not change xp`);
  }
});

test("placement xp bands", () => {
  assert.equal(placementXp(1, true), 600);
  assert.equal(placementXp(5, false), 250);
  assert.equal(placementXp(10, false), 120);
  assert.equal(placementXp(11, false), 40);
  assert.equal(placementXp(60, false), 40);
});

/* ------------------------------------------------------------ 1.2 / 1.4 */
section("career rollup (tasks 1.2, 1.4)");

test("a win does not count as a death", () => {
  const before = emptyCareer();
  const after = rollUpCareer(before, {
    placement: 1,
    totalTeams: 60,
    kills: 4,
    damage: 900,
    won: true,
    died: false,
    headshots: 2,
    contracts: 1,
    revives: 0,
    accuracy: 40,
    durationSec: 600,
    xpGained: 1200,
  }).career;
  assert.equal(after.deaths, 0, "deaths must stay 0 on a win");
  assert.equal(after.wins, 1);
  assert.equal(after.topFives, 1);
  assert.equal(after.matchesPlayed, 1);
  assert.equal(after.kills, 4);
  assert.equal(after.headshots, 2);
  assert.equal(after.contracts, 1);
  assert.equal(after.bestPlacement, 1);
});

test("a real death increments deaths, a loss without death does not", () => {
  const died = rollUpCareer(emptyCareer(), {
    placement: 5,
    totalTeams: 60,
    kills: 1,
    damage: 120,
    won: false,
    died: true,
    headshots: 0,
    contracts: 0,
    revives: 0,
    accuracy: 25,
    durationSec: 300,
    xpGained: 300,
  }).career;
  assert.equal(died.deaths, 1);
  assert.equal(died.wins, 0);

  const survivedButLost = rollUpCareer(emptyCareer(), {
    placement: 2,
    totalTeams: 60,
    kills: 2,
    damage: 300,
    won: false,
    died: false,
    headshots: 1,
    contracts: 0,
    revives: 1,
    accuracy: 50,
    durationSec: 400,
    xpGained: 500,
  }).career;
  assert.equal(survivedButLost.deaths, 0, "surviving a loss is not a death");
  assert.equal(survivedButLost.topFives, 1);
  assert.equal(survivedButLost.revives, 1);
});

test("best placement only improves", () => {
  let career = emptyCareer();
  for (const placement of [30, 12, 7, 7, 40]) {
    career = rollUpCareer(career, {
      placement,
      totalTeams: 60,
      kills: 0,
      damage: 0,
      won: false,
      died: true,
      headshots: 0,
      contracts: 0,
      revives: 0,
      accuracy: 0,
      durationSec: 60,
      xpGained: 10,
    }).career;
  }
  assert.equal(career.bestPlacement, 7);
});

test("headshots are clamped to kills and attributes are bounded", () => {
  const career = rollUpCareer(emptyCareer(), {
    placement: 3,
    totalTeams: 60,
    kills: 2,
    damage: 5_000_000,
    won: false,
    died: true,
    headshots: 99,
    contracts: 500,
    revives: 500,
    accuracy: 250,
    durationSec: 99_999,
    xpGained: 10,
  }).career;
  assert.equal(career.headshots, 2, "headshots cannot exceed kills");
  assert.ok(career.damageDealt <= 100_000, "damage is capped");
  assert.ok(career.contracts <= 20, "contracts are capped");
  assert.ok(career.revives <= 20, "revives are capped");
});

test("the same match produces identical results online and offline", () => {
  // Both the route and the client call `rollUpCareer`; this pins the contract.
  const base = sanitizeCareer({ level: 4, xp: 200, kills: 10, deaths: 3, wins: 1 });
  const outcome = {
    placement: 2,
    totalTeams: 60,
    kills: 3,
    damage: 650,
    won: false,
    died: true,
    headshots: 1,
    contracts: 1,
    revives: 2,
    accuracy: 33,
    durationSec: 480,
    xpGained: 900,
  } as const;
  const once = rollUpCareer(base, outcome).career;
  const twice = rollUpCareer(base, outcome).career;
  assert.deepEqual(once, twice);
});

test("rolling up is additive across matches", () => {
  let career = emptyCareer();
  for (let i = 0; i < 10; i++) {
    career = rollUpCareer(career, {
      placement: (i % 5) + 1,
      totalTeams: 60,
      kills: 1,
      damage: 100,
      won: i === 0,
      died: i !== 0,
      headshots: 0,
      contracts: 0,
      revives: 0,
      accuracy: 10,
      durationSec: 120,
      xpGained: 100,
    }).career;
  }
  assert.equal(career.matchesPlayed, 10);
  assert.equal(career.kills, 10);
  assert.equal(career.deaths, 9);
  assert.equal(career.wins, 1);
  assert.equal(career.topFives, 10);
  assert.equal(career.damageDealt, 1000);
});

test("accuracy is a percentage that cannot divide by zero", () => {
  assert.equal(accuracyPercent(0, 0), 0);
  assert.equal(accuracyPercent(37, 100), 37);
  assert.equal(accuracyPercent(8, 8), 100);
  assert.equal(accuracyPercent(5, 0), 0);
  assert.equal(accuracyPercent(Number.NaN, 10), 0);
  assert.equal(accuracyPercent(200, 100), 100);
});

/* ------------------------------------------------------------------ 1.9 */
