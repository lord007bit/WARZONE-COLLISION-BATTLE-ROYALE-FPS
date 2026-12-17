// ============================================================
// LOGIC VERIFICATION — head-less proof of the Phase 1 rules
// ============================================================
//
// Run with `npm run verify:logic` (tsx, no browser, no database).
//
// Everything here imports the *shipping* modules — the same code the engine,
// the API routes and the client run — so these assertions cannot drift away
// from the product. Each block maps to a Phase 1 task:
//
//   placement  → task 1.1  (off-by-one, "#1 on defeat", per-mode team counts)
//   xp         → tasks 1.8/1.10 (one curve, bounded level-ups, no overflow)
//   career     → tasks 1.2/1.4  (deaths only on death, aggregates, offline == online)
//   contracts  → task 1.9  (timed + POI-bound recon, no noop placeholder)
//   settings   → tasks 1.3/1.10 (hydration hygiene and strict API validation)
//   loadouts   → task 2.2  (kits, attachment compatibility, camos, deploy stats)
//   inventory  → task 2.1  (attach/detach/move/drop invariants)
//   death      → task 2.5  (recap merging, elimination distance)
//   levelup    → task 2.6  (the end screen's level crossing is real)
//   ranks      → task 2.4  (rank ladder + leaderboard row formatting)
//   weather    → task 2.7  (deterministic schedule, blend bounds, locked preset)
//   netcode    → task 2.3  (peer interpolation, event cursor, room maths)

import assert from "node:assert/strict";

import {
  computePlacement,
  finalPlacement,
  squadSizeForMode,
  teamCountForMode,
} from "../src/game/placement";
import {
  CONTRACT_DEFS,
  advanceContract,
  atReconTarget,
  rollContracts,
  tickContracts,
} from "../src/game/contracts";
import {
  MAX_LEVEL,
  MAX_XP_GAIN,
  accuracyPercent,
  applyXp,
  clampInt,
  placementXp,
  rollUpCareer,
  sanitizeCareer,
  xpForLevel,
  type CareerProfile,
} from "../src/lib/progression";
import { DEFAULT_SETTINGS, type WeaponInstance } from "../src/game/types";
import { parseSettingsPatch, sanitizeSettings } from "../src/lib/settings";
import {
  ATTACHMENTS,
  WEAPONS,
  camosUnlockedAt,
  attachmentFits,
} from "../src/game/weaponsData";
import {
  DEFAULT_LOADOUTS,
  LOADOUT_SLOT_COUNT,
  activeLoadout,
  camoUnlocked,
  camosUnlockedBetween,
  cloneLoadouts,
  loadoutsEqual,
  parseLoadouts,
  sanitizeLoadouts,
  startingReserve,
  toWeaponInstances,
  toggleAttachment,
  weaponStats,
  withWeapon,
  type Loadouts,
} from "../src/lib/loadouts";
import {
  CARRY_LIMITS,
  attachToWeapon,
  canMount,
  clearWeaponSlot,
  detachFromWeapon,
  moveAttachment,
  snapshotInventory,
  stowAttachment,
  swapWeaponSlots,
  takeLoose,
  type InventoryHolder,
} from "../src/game/inventory";
import {
  eliminationDistance,
  recapEntries,
  recordRecap,
  type DamageRecap,
} from "../src/game/deathRecap";
import { RANKS, rankInfo, rankTitle } from "../src/lib/progression";
import {
  formatLeaderboardRow,
  leaderboardHeadline,
  leaderboardState,
  type LeaderboardEntry,
} from "../src/lib/leaderboard";
import {
  WEATHER_SEQUENCE,
  WEATHER_TRANSITION_SEC,
  blendWeather,
  buildWeatherTimeline,
  isDynamicWeather,
  mixHex,
  normalizeWeatherSetting,
  weatherAt,
  weatherParams,
  weatherParamsAt,
} from "../src/game/weather";
import {
  MATCH_COMBATANTS,
  botBackfill,
  callsignTag,
  dedupeEvents,
  humanCount,
  interpolatePosition,
  isRoomCode,
  lerpYaw,
  normalizeRoomCode,
  parseRoom,
  parseRoomList,
  parseSync,
  peerAlpha,
  peerTeleported,
  roomReadiness,
  sanitizeLocalState,
  type NetEventWire,
  type RoomWire,
} from "../src/lib/netcode";

let passed = 0;
const failures: string[] = [];

function test(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures.push(name);
    const message = error instanceof Error ? error.message : String(error);
    console.log(`  FAIL ${name}`);
    console.log(`       ${message.split("\n")[0]}`);
  }
}

function section(title: string): void {
  console.log(`\n${title}`);
}

const emptyCareer = (): CareerProfile => sanitizeCareer(null);

/* ------------------------------------------------------------------ 1.1 */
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
section("contracts (task 1.9)");

const poi = { name: "VERDANSK HEIGHTS", x: 300, z: -350 };

test("every contract definition is implemented (no stubs)", () => {
  const ids = CONTRACT_DEFS.map((d) => d.id).sort();
  assert.deepEqual(ids, ["bounty", "recon", "scavenger", "supply", "survivor"]);
  assert.ok(
    CONTRACT_DEFS.some((d) => d.unit === "time"),
    "at least one timed contract must exist",
  );
  for (const def of CONTRACT_DEFS) {
    assert.ok(def.target > 0, `${def.id} needs a positive target`);
    assert.ok(def.describe(poi).length > 0, `${def.id} needs a description`);
  }
});

test("rolling produces distinct contracts bound to the given POI", () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 40; seed++) {
    let state = seed;
    const rng = () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state / 2147483648;
    };
    const rolled = rollContracts(rng, poi);
    assert.equal(rolled.length, 2, "two contracts per match");
    assert.equal(new Set(rolled.map((c) => c.id)).size, 2, "contracts must be distinct");
    for (const c of rolled) {
      seen.add(c.id);
      if (c.id === "recon") {
        assert.ok(
          c.desc.includes(poi.name),
          `recon must describe its POI, got "${c.desc}"`,
        );
      }
    }
  }
  assert.ok(seen.size >= 3, "rolling must offer variety, saw " + [...seen].join(","));
});

test("count contracts complete exactly on target and never overshoot", () => {
  let contracts = rollContracts(() => 0, poi, 5); // deterministic: all definitions
  contracts = contracts.map((c) =>
    c.id === "bounty" ? { ...c, progress: 0, done: false } : c,
  );

  let step = advanceContract(contracts, "bounty", 1);
  assert.equal(step.completed.length, 0);
  step = advanceContract(step.contracts, "bounty", 1);
  assert.equal(step.completed.length, 0);
  step = advanceContract(step.contracts, "bounty", 1);
  assert.equal(step.completed.length, 1, "third kill completes BOUNTY");
  const bounty = step.contracts.find((c) => c.id === "bounty");
  assert.equal(bounty?.progress, 3);
  assert.equal(bounty?.done, true);

  const repeated = advanceContract(step.contracts, "bounty", 5);
  assert.equal(repeated.completed.length, 0, "a completed contract cannot re-complete");
  assert.equal(repeated.contracts.find((c) => c.id === "bounty")?.progress, 3);
});

test("the timed contract advances with match time and completes at 3:00", () => {
  const contracts = rollContracts(() => 0, poi, 5);
  const survivor = contracts.find((c) => c.id === "survivor");
  assert.ok(survivor, "survivor must be rolled");
  assert.equal(survivor.unit, "time");
  assert.equal(survivor.target, 180);

  let step = tickContracts(contracts, 179.9);
  const afterOneFrame = step.contracts.find((c) => c.id === "survivor");
  assert.equal(afterOneFrame?.done, false, "not complete before 3:00");
  assert.equal(step.completed.length, 0);

  step = tickContracts(step.contracts, 0.1);
  const finished = step.contracts.find((c) => c.id === "survivor");
  assert.equal(finished?.done, true, "complete at 3:00");
  assert.equal(finished?.progress, 180);
  assert.equal(step.completed.length, 1);

  // Count contracts are not affected by ticking.
  const bountyBefore = step.contracts.find((c) => c.id === "bounty")?.progress;
  const ticked = tickContracts(step.contracts, 10);
  assert.equal(ticked.contracts.find((c) => c.id === "bounty")?.progress, bountyBefore);
});

test("recon completes at the bound POI and not at the old hard-coded spot", () => {
  assert.equal(atReconTarget(poi.x, poi.z, poi), true);
  assert.equal(atReconTarget(poi.x + 24, poi.z, poi), true);
  assert.equal(atReconTarget(poi.x + 26, poi.z, poi), false);
  // (300, -350) is Verdansk Heights in the current map; the point of the test
  // is that the radius is evaluated against the *rolled* POI, not a constant.
  const other = { name: "DOWNTOWN", x: -250, z: -150 };
  assert.equal(atReconTarget(poi.x, poi.z, other), false);
  assert.equal(atReconTarget(other.x, other.z, other), true);
});

/* ------------------------------------------------------------ 1.3 / 1.10 */
section("settings (tasks 1.3, 1.10)");

test("sanitizeSettings clamps, drops unknown keys and repairs junk", () => {
  const cleaned = sanitizeSettings({
    sensitivity: 99,
    fov: 10,
    quality: "ultra",
    weather: "rain",
    invertY: "yes",
    hack: 1,
  });
  assert.equal(cleaned.sensitivity, 3, "sensitivity clamps to 3");
  assert.equal(cleaned.fov, 60, "fov clamps to 60");
  assert.equal(cleaned.quality, DEFAULT_SETTINGS.quality, "unknown quality falls back");
  assert.equal(cleaned.weather, "rain");
  assert.equal(cleaned.invertY, false, "non-boolean falls back");
  assert.equal("hack" in cleaned, false, "unknown keys are dropped");
  assert.deepEqual(sanitizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings("nonsense"), DEFAULT_SETTINGS);
});

test("NaN never survives sanitisation", () => {
  const cleaned = sanitizeSettings({ sensitivity: Number.NaN, volumeMaster: Number.POSITIVE_INFINITY });
  assert.equal(cleaned.sensitivity, DEFAULT_SETTINGS.sensitivity);
  assert.equal(cleaned.volumeMaster, DEFAULT_SETTINGS.volumeMaster);
});

test("the API validator rejects non-finite, out-of-range and wrong-typed values", () => {
  assert.equal(parseSettingsPatch({ sensitivity: Number.NaN }).ok, false);
  assert.equal(parseSettingsPatch({ sensitivity: 99 }).ok, false);
  assert.equal(parseSettingsPatch({ sensitivity: -1 }).ok, false);
  assert.equal(parseSettingsPatch({ quality: "ultra" }).ok, false);
  assert.equal(parseSettingsPatch({ invertY: "true" }).ok, false);
  assert.equal(parseSettingsPatch("nope").ok, false);
  assert.equal(parseSettingsPatch(null).ok, false);
});

test("the API validator accepts valid patches and ignores unknown keys", () => {
  const ok = parseSettingsPatch({ sensitivity: 1.5, weather: "fog", futureKey: 1 });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.sensitivity, 1.5);
    assert.equal(ok.value.weather, "fog");
    assert.equal("futureKey" in ok.value, false);
  }
  assert.equal(parseSettingsPatch({}).ok, true, "an empty patch is valid");
});

test("clampInt handles every non-finite input", () => {
  assert.equal(clampInt(Number.NaN, 0, 10), 0);
  assert.equal(clampInt(Number.POSITIVE_INFINITY, 0, 10), 0);
  assert.equal(clampInt(-3, 0, 10), 0);
  assert.equal(clampInt(42, 0, 10), 10);
  assert.equal(clampInt(7.9, 0, 10), 7);
});


/* ---------------------------------------------------------------- task 2.2 */

test("default loadouts are complete, valid and deployable", () => {
  assert.equal(DEFAULT_LOADOUTS.loadouts.length, LOADOUT_SLOT_COUNT);
  const parsed = parseLoadouts(DEFAULT_LOADOUTS);
  assert.equal(parsed.ok, true, parsed.ok ? "" : JSON.stringify(parsed.fields));

  for (const lo of DEFAULT_LOADOUTS.loadouts) {
    for (const slot of ["primary", "secondary"] as const) {
      const w = lo[slot];
      const def = WEAPONS[w.defId];
      assert.ok(def, `unknown weapon ${w.defId}`);
      for (const [mount, id] of Object.entries(w.attachments)) {
        const attachment = ATTACHMENTS[id as string];
        assert.ok(attachment, `unknown attachment ${id}`);
        assert.equal(attachment.slot, mount);
        assert.equal(attachmentFits(def.cls, attachment.id), true, `${id} on ${def.cls}`);
      }
    }
  }
});

test("attachment stat deltas match the effects the engine applies", () => {
  const bare = weaponStats("m4", {});
  const compensated = weaponStats("m4", { muzzle: "compensator" });
  const gripped = weaponStats("m4", { under: "grip" });
  const lasered = weaponStats("m4", { under: "laser" });
  const extended = weaponStats("m4", { mag: "extmag" });
  const scoped = weaponStats("m4", { optic: "scope4x" });

  assert.ok(compensated.recoilV < bare.recoilV, "compensator reduces vertical recoil");
  assert.equal(compensated.recoilH, bare.recoilH, "and leaves horizontal recoil alone");
  assert.ok(gripped.recoilH < bare.recoilH, "grip reduces horizontal recoil");
  assert.ok(lasered.spreadHip < bare.spreadHip, "laser reduces hip spread");
  assert.equal(extended.magSize, Math.round(bare.magSize * 1.5), "extmag is +50% capacity");
  assert.ok(scoped.adsZoom > bare.adsZoom, "scope raises ADS zoom");
  // Damage only comes from rarity, never from a muzzle device.
  assert.equal(weaponStats("m4", { muzzle: "suppressor" }).damage, bare.damage);
  assert.equal(weaponStats("m4", { muzzle: "suppressor" }).suppressed, true);
});

test("the strict parser rejects incompatible and unknown loadout data", () => {
  const bad = cloneLoadouts(DEFAULT_LOADOUTS);
  // A 4x optic cannot be mounted on a shotgun.
  bad.loadouts[0].primary = { defId: "m870", attachments: { optic: "scope4x" }, camo: "carbon" };
  const res = parseLoadouts(bad);
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.ok(res.fields.some((f) => f.field.includes("primary.attachments.optic")));
  }

  const unknownWeapon = cloneLoadouts(DEFAULT_LOADOUTS);
  unknownWeapon.loadouts[1].secondary = { defId: "railgun", attachments: {}, camo: "carbon" };
  assert.equal(parseLoadouts(unknownWeapon).ok, false);

  const unknownCamo = cloneLoadouts(DEFAULT_LOADOUTS) as unknown as {
    loadouts: { primary: { camo: string } }[];
    activeIndex: number;
  };
  unknownCamo.loadouts[0].primary.camo = "neon";
  assert.equal(parseLoadouts(unknownCamo).ok, false);

  const wrongCount = cloneLoadouts(DEFAULT_LOADOUTS);
  wrongCount.loadouts.pop();
  assert.equal(parseLoadouts(wrongCount).ok, false);

  const badIndex = cloneLoadouts(DEFAULT_LOADOUTS);
  badIndex.activeIndex = LOADOUT_SLOT_COUNT;
  assert.equal(parseLoadouts(badIndex).ok, false);

  const wrongSlot = cloneLoadouts(DEFAULT_LOADOUTS);
  // `extmag` in the muzzle slot is a mismatch, not a mount.
  wrongSlot.loadouts[0].primary.attachments = { muzzle: "extmag" };
  assert.equal(parseLoadouts(wrongSlot).ok, false);
});

test("the lenient sanitiser always yields a playable set of kits", () => {
  for (const junk of [null, 42, "nope", [], {}, { loadouts: "no" }]) {
    const clean = sanitizeLoadouts(junk);
    assert.equal(clean.loadouts.length, LOADOUT_SLOT_COUNT);
    assert.ok(clean.activeIndex >= 0 && clean.activeIndex < LOADOUT_SLOT_COUNT);
    for (const lo of clean.loadouts) assert.ok(WEAPONS[lo.primary.defId] && WEAPONS[lo.secondary.defId]);
  }
  // An incompatible mod is dropped instead of bricking the kit.
  const dirty = sanitizeLoadouts({
    activeIndex: 99,
    loadouts: DEFAULT_LOADOUTS.loadouts.map((lo, i) =>
      i === 0
        ? { ...lo, primary: { defId: "p9", attachments: { optic: "scope4x" }, camo: "carbon" } }
        : lo,
    ),
  });
  assert.equal(dirty.loadouts[0].primary.attachments.optic, undefined);
  assert.equal(dirty.activeIndex, LOADOUT_SLOT_COUNT - 1);
});

test("finishes unlock by level and locked finishes never leak into a match", () => {
  assert.equal(camoUnlocked("carbon", 1), true);
  assert.equal(camoUnlocked("gold", 1), false);
  assert.equal(camoUnlocked("gold", 6), true);
  assert.equal(camosUnlockedAt(1).some((c) => c.id === "gold"), false);
  assert.ok(camosUnlockedBetween(1, 6).some((c) => c.id === "gold"));

  const loadout = { ...DEFAULT_LOADOUTS.loadouts[0], primary: { ...DEFAULT_LOADOUTS.loadouts[0].primary, camo: "gold" as const } };
  assert.equal(toWeaponInstances(loadout, 1).primary.camo, "carbon", "locked finish falls back");
  assert.equal(toWeaponInstances(loadout, 6).primary.camo, "gold", "unlocked finish applies");
});

test("deploy kit hands over full mags and a modest reserve", () => {
  const kit = toWeaponInstances(DEFAULT_LOADOUTS.loadouts[0], 5);
  assert.equal(kit.primary.magAmmo, weaponStats(kit.primary.defId, kit.primary.attachments).magSize);
  const reserve = startingReserve(kit);
  assert.ok(reserve[WEAPONS[kit.primary.defId].caliber] > 0, "primary reserve exists");
  assert.ok(reserve["9mm"] > 0, "sidearm reserve exists");
  // Loot must still matter: the reserve is a few magazines, not a stockpile.
  const mag = weaponStats(kit.primary.defId, kit.primary.attachments).magSize;
  assert.ok(reserve[WEAPONS[kit.primary.defId].caliber] <= mag * 3);
});

test("switching a weapon prunes mods that no longer fit", () => {
  const configured = toggleAttachment(
    { defId: "svd", attachments: { optic: "scope4x" }, camo: "woodland" },
    "optic",
    "scope4x",
  );
  const asPistol = withWeapon(configured, "p9");
  assert.equal(asPistol.defId, "p9");
  assert.equal(asPistol.attachments.optic, undefined, "scope dropped on a sidearm");
  // Toggling the same mod twice clears it.
  const on = toggleAttachment({ defId: "m4", attachments: {}, camo: "carbon" }, "muzzle", "suppressor");
  assert.equal(on.attachments.muzzle, "suppressor");
  const off = toggleAttachment(on, "muzzle", "suppressor");
  assert.equal(off.attachments.muzzle, undefined);
});

test("loadout equality ignores key order but catches every real change", () => {
  const a = cloneLoadouts(DEFAULT_LOADOUTS);
  const b = cloneLoadouts(DEFAULT_LOADOUTS);
  assert.equal(loadoutsEqual(a, b), true);
  b.activeIndex = 2;
  assert.equal(loadoutsEqual(a, b), false);
  const c = cloneLoadouts(DEFAULT_LOADOUTS);
  c.loadouts[0].primary.camo = "desert";
  assert.equal(loadoutsEqual(a, c), false);
});

/* ---------------------------------------------------------------- task 2.1 */

function holderWith(weapons: (WeaponInstance | null)[]): InventoryHolder {
  return {
    weapons,
    slot: 0,
    reserve: { "9mm": 60, "556": 90, "762": 0, "12g": 0, "338": 0 },
    plates: 2,
    bandages: 1,
    medkits: 0,
    grenades: 1,
    looseAttachments: [],
  };
}

test("attaching and detaching a magazine keeps ammo legal", () => {
  const w: WeaponInstance = { defId: "m4", rarity: "common", attachments: {}, magAmmo: 30 };
  const attach = attachToWeapon(w, "extmag");
  assert.equal(attach.ok, true);
  assert.equal(weaponStats(w.defId, {}).magSize, 30);
  assert.equal(weaponStats(w.defId, w.attachments).magSize, 45);
  assert.ok(w.magAmmo <= 45);

  w.magAmmo = 45;
  const removed = detachFromWeapon(w, "mag");
  assert.equal(removed, "extmag");
  assert.equal(w.attachments.mag, undefined);
  assert.ok(w.magAmmo <= 30, "ammo clamped to the smaller magazine");
  assert.equal(detachFromWeapon(w, "mag"), null, "detaching an empty slot is a no-op");
});

test("an incompatible mod is refused without mutating the weapon", () => {
  const w: WeaponInstance = { defId: "m870", rarity: "common", attachments: {}, magAmmo: 6 };
  const out = attachToWeapon(w, "scope4x");
  assert.equal(out.ok, false);
  assert.deepEqual(w.attachments, {});
  assert.equal(canMount("m870", "scope4x"), false);
  assert.equal(canMount("svd", "scope4x"), true);
});

test("moving a mod between weapons is atomic", () => {
  const svd: WeaponInstance = { defId: "svd", rarity: "rare", attachments: { optic: "scope4x" }, magAmmo: 10 };
  const p9: WeaponInstance = { defId: "p9", rarity: "common", attachments: {}, magAmmo: 15 };
  const refused = moveAttachment(svd, "optic", p9);
  assert.equal(refused.ok, false);
  assert.equal(svd.attachments.optic, "scope4x", "source untouched after a refusal");

  const m4: WeaponInstance = { defId: "m4", rarity: "common", attachments: { under: "grip" }, magAmmo: 30 };
  const moved = moveAttachment(svd, "optic", m4);
  assert.equal(moved.ok, true);
  assert.equal(svd.attachments.optic, undefined);
  assert.equal(m4.attachments.optic, "scope4x");
  // A move never duplicates: the mod exists exactly once.
  const mounted = [svd, m4].flatMap((w) => Object.values(w.attachments));
  assert.equal(mounted.filter((id) => id === "scope4x").length, 1);
});

test("clearing a slot drops the weapon and falls back to a carried one", () => {
  const holder = holderWith([
    { defId: "m4", rarity: "common", attachments: {}, magAmmo: 30 },
    { defId: "vector", rarity: "rare", attachments: {}, magAmmo: 32 },
    { defId: "p9", rarity: "common", attachments: {}, magAmmo: 15 },
  ]);
  const dropped = clearWeaponSlot(holder, 0);
  assert.ok(dropped);
  assert.equal(dropped?.defId, "m4");
  assert.equal(holder.weapons[0], null);
  assert.equal(holder.slot, 1, "active slot follows the next carried weapon");
  assert.equal(clearWeaponSlot(holder, 0), null, "an empty slot yields nothing");
  assert.equal(clearWeaponSlot(holder, 9), null, "out-of-range is a no-op");
});

test("swapping slots keeps the active weapon under the cursor", () => {
  const a: WeaponInstance = { defId: "m4", rarity: "common", attachments: {}, magAmmo: 30 };
  const b: WeaponInstance = { defId: "awm", rarity: "epic", attachments: {}, magAmmo: 5 };
  const holder = holderWith([a, b, null]);
  holder.slot = 0;
  assert.equal(swapWeaponSlots(holder, 0, 1), true);
  assert.equal(holder.weapons[0], b);
  assert.equal(holder.weapons[1], a);
  assert.equal(holder.slot, 1, "still holding the same weapon");
  assert.equal(swapWeaponSlots(holder, 0, 2), false, "cannot swap with an empty slot");
});

test("stowing a mod fills a free slot, then the backpack, then refuses", () => {
  const holder = holderWith([{ defId: "m4", rarity: "common", attachments: {}, magAmmo: 30 }]);
  assert.equal(stowAttachment(holder, "reflex"), "+REFLEX SIGHT");
  assert.equal(holder.weapons[0]?.attachments.optic, "reflex");

  // The optic slot is taken, so the next optic goes to the backpack.
  stowAttachment(holder, "holo2x");
  assert.deepEqual(holder.looseAttachments, ["holo2x"]);

  for (let i = 0; i < CARRY_LIMITS.loose; i++) stowAttachment(holder, "grip");
  assert.equal(holder.looseAttachments.length, CARRY_LIMITS.loose);
  assert.equal(stowAttachment(holder, "laser"), null, "full backpack reports failure");
  assert.equal(stowAttachment(holder, "not-a-mod"), null);
});

test("taking a loose mod removes exactly one entry", () => {
  const holder = holderWith([{ defId: "m4", rarity: "common", attachments: {}, magAmmo: 30 }]);
  holder.looseAttachments = ["reflex", "grip", "laser"];
  assert.equal(takeLoose(holder, 1), "grip");
  assert.deepEqual(holder.looseAttachments, ["reflex", "laser"]);
  assert.equal(takeLoose(holder, 5), null);
});

test("the backpack snapshot reports only what is carried", () => {
  const holder = holderWith([
    { defId: "m4", rarity: "rare", attachments: { optic: "reflex" }, magAmmo: 30, camo: "desert" },
    null,
    { defId: "p9", rarity: "common", attachments: {}, magAmmo: 15 },
  ]);
  holder.looseAttachments = ["grip"];
  const snap = snapshotInventory(holder, { canHeal: true, canPlate: false });
  assert.equal(snap.weapons.length, 2, "empty slots are not listed");
  assert.equal(snap.weapons[0].attachments.length, 1);
  assert.equal(snap.weapons[0].camo, "desert");
  assert.equal(snap.weapons[0].reserve, 90);
  assert.equal(snap.loose.length, 1);
  assert.equal(snap.loose[0].slot, "under");
  assert.equal(snap.ammo.some((a) => a.caliber === "556" && a.count === 90), true);
  assert.equal(snap.ammo.some((a) => a.caliber === "762"), false, "empty calibres hidden");
  assert.equal(snap.limits.loose, CARRY_LIMITS.loose);
  assert.equal(snap.canPlate, false);
});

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

section("dynamic weather (task 2.7)");

test("the scheduler is deterministic for a seed and varies between seeds", () => {
  const a = buildWeatherTimeline("dynamic", 4242);
  const b = buildWeatherTimeline("dynamic", 4242);
  assert.deepEqual(a, b, "same seed → same schedule");
  assert.equal(a.segments.length, WEATHER_SEQUENCE.length);
  assert.ok(a.cycleSec > 0);
  // Same sequence order — only the rotation and the lengths may differ.
  const order = a.segments.map((s) => s.kind).join(">");
  const kinds = new Set(a.segments.map((s) => s.kind));
  assert.equal(kinds.size, WEATHER_SEQUENCE.length, "every condition appears once per cycle");
  assert.ok(order.length > 0);
  const other = buildWeatherTimeline("dynamic", 999);
  assert.notEqual(JSON.stringify(a.segments), JSON.stringify(other.segments), "different seed → different schedule");
  // Segments are contiguous and forward-only.
  for (let i = 1; i < a.segments.length; i++) {
    assert.equal(a.segments[i].start, a.segments[i - 1].end);
    assert.ok(a.segments[i].end > a.segments[i].start);
  }
});

test("a locked preset never blends or drifts", () => {
  for (const kind of ["clear", "rain", "dusk", "fog"] as const) {
    const timeline = buildWeatherTimeline(kind, 77);
    assert.equal(timeline.dynamic, false);
    for (const t of [0, 30, 300, 1200]) {
      const sample = weatherAt(timeline, t);
      assert.equal(sample.from, kind);
      assert.equal(sample.to, kind);
      assert.equal(sample.kind, kind);
      assert.equal(sample.mix, 0);
      assert.equal(sample.transitioning, false);
    }
  }
  // Legacy `random` (the pre-2B value) behaves as dynamic, and nothing else.
  assert.equal(isDynamicWeather("random"), true);
  assert.equal(isDynamicWeather("dynamic"), true);
  assert.equal(isDynamicWeather("rain"), false);
  assert.equal(normalizeWeatherSetting("nonsense"), "dynamic");
  assert.equal(normalizeWeatherSetting(null), "dynamic");
  assert.equal(normalizeWeatherSetting("fog"), "fog");
});

test("blend factors stay inside 0..1 and every output is finite", () => {
  const timeline = buildWeatherTimeline("dynamic", 2026);
  for (let t = 0; t <= 1400; t += 7) {
    const sample = weatherAt(timeline, t);
    assert.ok(sample.mix >= 0 && sample.mix <= 1, `mix bounded at t=${t}`);
    const { params } = weatherParamsAt(timeline, t);
    for (const [key, value] of Object.entries(params)) {
      assert.ok(Number.isFinite(value), `${key} finite at t=${t}`);
    }
    assert.ok(params.rainLevel >= 0 && params.rainLevel <= 1);
    assert.ok(params.cloud >= 0 && params.cloud <= 1);
    assert.ok(params.fogDensity >= 0);
    assert.ok(params.exposure > 0);
  }
  // Junk time never produces NaN.
  const junk = weatherAt(timeline, Number.NaN);
  assert.ok(Number.isFinite(junk.mix));
  assert.ok(junk.mix >= 0 && junk.mix <= 1);
});

test("transitions interpolate between two real conditions", () => {
  const timeline = buildWeatherTimeline("dynamic", 7);
  const transition = timeline.segments[0].end - WEATHER_TRANSITION_SEC / 2;
  const mid = weatherAt(timeline, transition);
  assert.ok(mid.mix > 0 && mid.mix < 1, "mid-transition samples blend");
  assert.notEqual(mid.from, mid.to);
  assert.equal(mid.transitioning, true);
  // The blend is a true interpolation: endpoints reproduce the presets.
  const a = weatherParams("clear");
  const b = weatherParams("rain");
  assert.deepEqual(blendWeather(a, b, 0), a);
  assert.deepEqual(blendWeather(a, b, 1), b);
  const half = blendWeather(a, b, 0.5);
  assert.ok(half.rainLevel > 0 && half.rainLevel < 1);
  assert.ok(half.fogDensity > Math.min(a.fogDensity, b.fogDensity));
  // Out-of-range alphas clamp instead of extrapolating.
  assert.deepEqual(blendWeather(a, b, -5), a);
  assert.deepEqual(blendWeather(a, b, 9), b);
  assert.equal(mixHex(0x000000, 0xffffff, 0.5), 0x808080);
  assert.equal(mixHex(0x102030, 0x102030, Number.NaN), 0x102030);
});

/* ---------------------------------------------------------------- task 2.3 */

section("online netcode (task 2.3)");

const event = (seq: number, from = "a", type: NetEventWire["type"] = "shot"): NetEventWire => ({
  seq, from, type, data: {}, t: seq,
});

test("the event cursor drops duplicates, gaps and replays", () => {
  const batch = [event(3), event(2), event(2), event(5), event(1), event(4)];
  const first = dedupeEvents(batch, 0);
  assert.deepEqual(first.events.map((e) => e.seq), [1, 2, 3, 4, 5]);
  assert.equal(first.cursor, 5);

  // Replaying the same batch yields nothing and never moves the cursor back.
  const again = dedupeEvents(batch, first.cursor);
  assert.equal(again.events.length, 0);
  assert.equal(again.cursor, 5);

  // A batch that starts above the cursor is still accepted (ring-buffer gaps).
  const gap = dedupeEvents([event(9), event(11)], 5);
  assert.deepEqual(gap.events.map((e) => e.seq), [9, 11]);
  assert.equal(gap.cursor, 11);

  // Batches are capped, oldest first, so nothing is silently skipped.
  const many = Array.from({ length: 30 }, (_, i) => event(i + 1));
  const capped = dedupeEvents(many, 0, 12);
  assert.equal(capped.events.length, 12);
  assert.equal(capped.cursor, 12);

  // Non-finite input cannot corrupt the cursor.
  const junk = dedupeEvents([event(Number.NaN)], Number.NaN);
  assert.equal(junk.events.length, 0);
  assert.equal(junk.cursor, 0);
});

test("peer interpolation is frame-rate independent and bounded", () => {
  const from = { x: 0, y: 0, z: 0 };
  const to = { x: 10, y: 2, z: -10 };
  // alpha 0 and 1 are exact endpoints.
  assert.deepEqual(interpolatePosition(from, to, 0), from);
  assert.deepEqual(interpolatePosition(from, to, 1), to);
  const half = interpolatePosition(from, to, 0.5);
  assert.equal(half.x, 5);

  // One second of 60 fps and one second of 15 fps settle to the same place.
  let slow = { ...from };
  const fast = { ...from };
  const slowStep = peerAlpha(1 / 15, 10);
  for (let i = 0; i < 15; i++) slow = interpolatePosition(slow, to, slowStep);
  let fastPos = { ...from };
  const fastStep = peerAlpha(1 / 60, 10);
  for (let i = 0; i < 60; i++) fastPos = interpolatePosition(fastPos, to, fastStep);
  assert.ok(Math.abs(slow.x - fastPos.x) < 0.05, "same distance travelled at 15 and 60 fps");

  // Alpha is always inside 0..1, even for absurd dt or rate.
  for (const dt of [-1, 0, 1e-6, 0.016, 10, Number.NaN]) {
    const a = peerAlpha(dt, 12);
    assert.ok(a >= 0 && a <= 1, `alpha bounded for dt=${dt}`);
  }
  // A huge jump is a teleport: the renderer snaps instead of dragging.
  assert.equal(peerTeleported({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 5 }), false);
  assert.equal(peerTeleported({ x: 0, y: 0, z: 0 }, { x: 400, y: 0, z: 0 }), true);
});

test("yaw interpolation takes the shortest arc across the wrap point", () => {
  const near = lerpYaw(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
  assert.ok(Math.abs(Math.abs(near) - Math.PI) < 0.11, "crosses ±π the short way");
  assert.equal(lerpYaw(0.4, 0.4, 0.5), 0.4);
  assert.ok(Number.isFinite(lerpYaw(Number.NaN, 1, 0.5)));
  // Never returns an angle outside the input's neighbourhood.
  const step = lerpYaw(0, 1, 0.25);
  assert.ok(step > 0 && step < 1);
});

test("room payloads parse strictly and junk is rejected", () => {
  const room = parseRoom({
    id: "ABC23", code: "ABC23", name: "TEST", mode: "duo", weather: "dynamic",
    botDifficulty: "mixed", fillBots: true, seed: 1234, status: "lobby",
    maxPlayers: 16, startedAt: null, nextSeq: 4,
    players: [
      { id: "p1", callsign: "alpha", level: 3, team: 0, ready: true, isHost: true, hp: 100, armor: 50, x: 1, y: 2, z: 3, yaw: 0.5 },
      { nonsense: true },
    ],
  });
  assert.ok(room);
  assert.equal(room!.players.length, 1, "the malformed player is dropped");
  assert.equal(room!.players[0].callsign, "ALPHA");
  assert.equal(room!.players[0].hp, 100);
  assert.equal(room!.mode, "duo");

  assert.equal(parseRoom(null), null);
  assert.equal(parseRoom({ code: "" }), null);
  assert.equal(parseRoom("nope"), null);

  const sync = parseSync({ players: [], events: [{ seq: 1, from: "x", type: "shot", data: {}, t: 1 }, { seq: 2, type: "bogus" }], seq: 2, status: "in_match" });
  assert.ok(sync);
  assert.equal(sync!.events.length, 1, "unknown event types are rejected");

  const list = parseRoomList({ rooms: [{ code: "AAA22", playerCount: 1 }, null, { code: "" }] });
  assert.equal(list.length, 1);

  assert.equal(isRoomCode("ABC23"), true);
  assert.equal(isRoomCode("abc23"), false, "codes are canonical upper case");
  assert.equal(isRoomCode("ABC1O"), false, "I/O/0/1 are not in the room alphabet");
  assert.equal(normalizeRoomCode(" ab c23 "), "ABC23");
});

test("room maths and local state sanitising stay honest", () => {
  assert.equal(botBackfill(2), MATCH_COMBATANTS - 2);
  assert.equal(botBackfill(0), MATCH_COMBATANTS);
  assert.equal(botBackfill(Number.NaN), MATCH_COMBATANTS);
  assert.equal(humanCount(null), 0);
  assert.equal(callsignTag("nightowl", true), "[HUMAN] NIGHTOWL");
  assert.equal(callsignTag("bot-17", false), "BOT-17");

  const lobby: RoomWire = {
    id: "X", code: "X1", name: "n", mode: "squad", weather: "dynamic", botDifficulty: "mixed",
    fillBots: true, seed: 1, status: "lobby", maxPlayers: 16, startedAt: null, nextSeq: 1,
    players: [
      { id: "a", callsign: "A", level: 1, team: 0, ready: true, isHost: true, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, hp: 100, armor: 0, alive: true, downed: false, crouched: false, chute: "off", weaponId: "p9", inVehicle: false, kills: 0 },
      { id: "b", callsign: "B", level: 1, team: 1, ready: false, isHost: false, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, hp: 100, armor: 0, alive: true, downed: false, crouched: false, chute: "off", weaponId: "p9", inVehicle: false, kills: 0 },
    ],
  };
  const readiness = roomReadiness(lobby);
  assert.equal(readiness.humans, 2);
  assert.equal(readiness.ready, 1);
  assert.equal(readiness.canStart, false, "a match cannot start while someone is not ready");
  assert.equal(roomReadiness(null).canStart, false);

  const state = sanitizeLocalState({ x: 1, y: 2, z: 3, hp: 5000, armor: -20, weaponId: "m4", kills: 2.7, junk: 1 });
  assert.ok(state);
  assert.equal(state!.hp, 1000, "hp is clamped");
  assert.equal(state!.armor, 0, "armor is clamped");
  assert.equal(state!.kills, 2, "kills are integers");
  assert.equal(sanitizeLocalState("nope"), null);
  assert.equal(sanitizeLocalState({ x: Number.NaN })!.x, 0, "NaN becomes 0, never null on the wire");
});

/* ---------------------------------------------------------------- summary */
console.log("");
if (failures.length > 0) {
  console.error(`${failures.length} check(s) failed, ${passed} passed`);
  for (const name of failures) console.error(`  - ${name}`);
  process.exit(1);
}
console.log(`All ${passed} logic checks passed.`);
