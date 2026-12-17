// ============================================================
// DEATH RECAP — hit merging and elimination distance (task 2.5)
// ============================================================
//
// Ported from the Phase 1/2 `verify-logic.ts` monolith; only the file
// boundary changed, so every assertion below is the one that already
// guarded this module. 2 checks.

import assert from "node:assert/strict";
import { eliminationDistance, recapEntries, recordRecap, type DamageRecap } from "../../../src/game/deathRecap";
import { suite, section, test } from "../harness";

suite("death-recap");

/* ---------------------------------------------------------------- task 2.5 */

test("the damage recap merges repeats and keeps the most recent hits", () => {
  const recap: DamageRecap[] = [];
  recordRecap(recap, "VIPER-42", 30, 10);
  recordRecap(recap, "VIPER-42", 20, 10.4); // merged
  assert.equal(recap.length, 1);
  assert.equal(recap[0].amount, 50);

  recordRecap(recap, "GHOST-11", 40, 12); // different source
  assert.equal(recap.length, 2);
  for (let i = 0; i < 8; i++) recordRecap(recap, `BOT-${i}`, 5, 20 + i);
  assert.equal(recap.length, 5, "capped at five lines");
  assert.equal(recap[recap.length - 1].source, "BOT-7");

  recordRecap(recap, "ZERO", 0, 99);
  recordRecap(recap, "ZERO", Number.NaN, 99);
  assert.equal(recap[recap.length - 1].source, "BOT-7", "non-positive damage is ignored");
  const payload = recapEntries(recap);
  assert.equal(Object.keys(payload[0]).includes("t"), false, "timestamps never reach the UI payload");
  assert.equal(payload.length, recap.length);
});

test("elimination distance is rounded, bounded and honest about no shooter", () => {
  assert.equal(eliminationDistance({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 0 }), 5);
  assert.equal(eliminationDistance({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 12.6 }), 13);
  assert.equal(eliminationDistance(null, { x: 1, y: 1, z: 1 }), 0, "environmental deaths have no range");
  assert.equal(eliminationDistance({ x: 0, y: 0, z: 0 }, null), 0);
  assert.equal(eliminationDistance({ x: 0, y: 0, z: 0 }, { x: 5000, y: 0, z: 0 }), 999);
});
