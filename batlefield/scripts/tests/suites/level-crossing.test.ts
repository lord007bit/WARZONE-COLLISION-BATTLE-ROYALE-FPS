// ============================================================
// LEVEL CROSSING — the end screen's level-up is real (task 2.6)
// ============================================================
//
// Ported from the Phase 1/2 `verify-logic.ts` monolith; only the file
// boundary changed, so every assertion below is the one that already
// guarded this module. 2 checks.

import assert from "node:assert/strict";
import { rollUpCareer, sanitizeCareer, xpForLevel, type CareerProfile } from "../../../src/lib/progression";
import { DEFAULT_LOADOUTS, activeLoadout, sanitizeLoadouts, type Loadouts } from "../../../src/lib/loadouts";
import { suite, section, test } from "../harness";

suite("level-crossing");

/* ---------------------------------------------------------------- task 2.6 */

test("a match that crosses the threshold reports a level-up", () => {
  const threshold = xpForLevel(1);
  const justUnder: CareerProfile = { ...sanitizeCareer(null), level: 1, xp: threshold - 10 };
  const crossing = rollUpCareer(justUnder, {
    placement: 1,
    totalTeams: 60,
    kills: 3,
    damage: 400,
    won: true,
    died: false,
    headshots: 1,
    contracts: 1,
    revives: 0,
    accuracy: 50,
    durationSec: 300,
    xpGained: 200,
  });
  assert.equal(crossing.leveledUp, true);
  assert.equal(crossing.career.level, 2);
  assert.ok(crossing.career.xp < xpForLevel(2), "xp rolls into the new level");
  assert.equal(crossing.career.deaths, 0, "a win never counts as a death");

  const notYet = rollUpCareer(sanitizeCareer(null), {
    ...{
      placement: 20,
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
      xpGained: 40,
    },
  });
  assert.equal(notYet.leveledUp, false);
  assert.equal(notYet.career.level, 1);
});

test("the active kit is always indexable", () => {
  const state: Loadouts = sanitizeLoadouts({ activeIndex: 3, loadouts: DEFAULT_LOADOUTS.loadouts });
  assert.equal(activeLoadout(state).id, state.loadouts[3].id);
  const broken: Loadouts = { loadouts: [], activeIndex: 0 };
  assert.ok(activeLoadout(broken));
});
