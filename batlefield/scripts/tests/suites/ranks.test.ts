// ============================================================
// RANKS + LEADERBOARD — ladder and row formatting (task 2.4)
// ============================================================
//
// Ported from the Phase 1/2 `verify-logic.ts` monolith; only the file
// boundary changed, so every assertion below is the one that already
// guarded this module. 4 checks.

import assert from "node:assert/strict";
import { RANKS, rankInfo, rankTitle } from "../../../src/lib/progression";
import { formatLeaderboardRow, leaderboardHeadline, leaderboardState, type LeaderboardEntry } from "../../../src/lib/leaderboard";
import { suite, section, test } from "../harness";

suite("ranks");

/* ---------------------------------------------------------------- task 2.4 */

section("ranks + leaderboard formatting (task 2.4)");

test("rank titles are monotonic and cover the whole level range", () => {
  assert.equal(rankTitle(1), "RECRUIT");
  assert.equal(rankTitle(2), "RECRUIT");
  assert.equal(rankTitle(3), "PRIVATE");
  assert.equal(rankTitle(10), "CORPORAL");
  assert.equal(rankTitle(19), "STAFF SERGEANT");
  assert.equal(rankTitle(50), "COLONEL");
  assert.equal(rankTitle(100), "LEGEND");
  // Every level maps to a title, and rank never decreases as level rises.
  let previous = 0;
  for (let level = 1; level <= 100; level++) {
    const info = rankInfo(level);
    assert.ok(info.title.length > 0, `level ${level} has a title`);
    const index = RANKS.findIndex((r) => r.title === info.title);
    assert.ok(index >= previous, `rank cannot go backwards at level ${level}`);
    previous = index;
  }
  // Out-of-range input is clamped, never undefined.
  assert.equal(rankTitle(0), rankTitle(1));
  assert.equal(rankTitle(Number.NaN), rankTitle(1));
  assert.equal(rankTitle(1000), "LEGEND");
});

test("rank progress names the next rung and stops at the top", () => {
  const low = rankInfo(4);
  assert.equal(low.title, "PRIVATE");
  assert.equal(low.nextTitle, "SPECIALIST");
  assert.equal(low.nextLevel, 6);
  assert.equal(low.levelsToNext, 2);
  const top = rankInfo(100);
  assert.equal(top.nextTitle, null);
  assert.equal(top.levelsToNext, 0);
});

test("leaderboard rows format finite labels and flag the viewer", () => {
  const entry: LeaderboardEntry = {
    rank: 3, id: "op-1", callsign: "NIGHTOWL", level: 12, xp: 1450,
    wins: 4, kills: 31, deaths: 9, kd: 3.44, matchesPlayed: 12, bestPlacement: 1,
  };
  const row = formatLeaderboardRow(entry, "op-1");
  assert.equal(row.rankLabel, "#3");
  assert.equal(row.levelLabel, "LVL 12");
  assert.equal(row.xpLabel, "1450 XP");
  assert.equal(row.winsLabel, "4W");
  assert.equal(row.kdLabel, "3.44");
  assert.equal(row.isViewer, true);
  assert.equal(formatLeaderboardRow(entry, "someone-else").isViewer, false);

  // Corrupt rows still render: no NaN, no undefined, no empty callsign.
  const junk = formatLeaderboardRow({
    rank: Number.NaN, id: "", callsign: "", level: Number.NaN, xp: Number.NaN,
    wins: Number.NaN, kills: Number.NaN, deaths: Number.NaN, kd: Number.NaN,
    matchesPlayed: 0, bestPlacement: null,
  }, null);
  assert.equal(junk.callsign, "OPERATOR");
  assert.equal(junk.rankLabel, "#1");
  assert.equal(junk.kdLabel, "0.00");
  assert.ok(!Number.isNaN(Number.parseFloat(junk.xpLabel)));
});

test("the leaderboard panel tells the truth about its state", () => {
  assert.equal(leaderboardState(null), "offline");
  assert.equal(leaderboardState({ entries: [], offline: true, generatedAt: "" }), "offline");
  assert.equal(leaderboardState({ entries: [], offline: false, generatedAt: "" }), "empty");
  const live = {
    entries: [{
      rank: 1, id: "me", callsign: "ME", level: 3, xp: 900, wins: 2, kills: 9,
      deaths: 3, kd: 3, matchesPlayed: 4, bestPlacement: 1,
    }],
    offline: false,
    generatedAt: "",
  };
  assert.equal(leaderboardState(live), "live");
  assert.match(leaderboardHeadline(live, "me"), /RANK #1/);
  assert.match(leaderboardHeadline({ entries: [], offline: true, generatedAt: "" }, null), /OFFLINE/);
});

/* ---------------------------------------------------------------- task 2.7 */
