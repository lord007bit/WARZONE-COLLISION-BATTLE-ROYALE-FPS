// ============================================================
// PLACEMENT — final ranking and per-mode team counts (task 1.1)
// ============================================================
//
// Ported from the Phase 1/2 `verify-logic.ts` monolith; only the file
// boundary changed, so every assertion below is the one that already
// guarded this module. 7 checks.

import assert from "node:assert/strict";
import { computePlacement, finalPlacement, squadSizeForMode, teamCountForMode } from "../../../src/game/placement";
import { suite, section, test } from "../harness";

suite("placement");

section("placement (task 1.1)");

test("win places #1", () => {
  assert.equal(finalPlacement(true, 0, 60), 1);
  assert.equal(computePlacement(0, 60), 1);
});

test("dying with 4 teams still alive places #5", () => {
  assert.equal(finalPlacement(false, 4, 60), 5);
});

test("dying in the final 2 places #2", () => {
  assert.equal(finalPlacement(false, 1, 60), 2);
  assert.equal(finalPlacement(false, 1, 15), 2);
});

test("dying as the last player alive (mutual wipe) is never #1", () => {
  assert.equal(finalPlacement(false, 0, 60), 2);
});

test("placement is clamped to the lobby size", () => {
  assert.equal(computePlacement(59, 60), 60);
  assert.equal(computePlacement(999, 60), 60);
  assert.equal(computePlacement(-5, 60), 1);
});

test("team counts per mode are 60 / 30 / 15", () => {
  assert.equal(teamCountForMode("solo"), 60);
  assert.equal(teamCountForMode("duo"), 30);
  assert.equal(teamCountForMode("squad"), 15);
  assert.equal(squadSizeForMode("solo"), 1);
  assert.equal(squadSizeForMode("duo"), 2);
  assert.equal(squadSizeForMode("squad"), 4);
});

test("placement is monotonic in surviving teams", () => {
  for (let enemies = 0; enemies < 60; enemies++) {
    assert.ok(
      finalPlacement(false, enemies + 1, 60) >= finalPlacement(false, enemies, 60),
      `placement must not improve as more teams survive (${enemies})`,
    );
  }
});

/* ------------------------------------------------------------ 1.8 / 1.10 */
