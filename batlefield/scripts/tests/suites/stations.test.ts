// ============================================================
// STATIONS — placement, phased sites, cash bundles and their props (Phase 5E)
// ============================================================
//
// Placement is the kind of thing that looks fine on a map and is broken in the
// game: a terminal inside a building, a shop in the sea, a site the closing circle
// makes unreachable. The checks here are geometric and therefore provable:
//
//   • **8 sites**, 6 open from the start and 2 that appear at the third circle;
//   • **on land and inside the island**, all of them;
//   • **spread out** — no two terminals within 100 m, so "the nearest station" is
//     always an unambiguous answer;
//   • **bundles on the ground**, deterministic for a seed, and collectable exactly
//     once.

import assert from "node:assert/strict";
import {
  CASH_TIERS,
  STATION_MAX_RADIUS,
  STATION_RADIUS,
  STATION_SITES,
  activeSites,
  cashTier,
  nearestSite,
  placeCashBundles,
  siteIsOnLand,
} from "../../../src/game/stations";
import { mulberry32 } from "../../../src/game/utils";
import { POIS, terrainHeight } from "../../../src/game/world";
import { suite, section, test } from "../harness";

suite("stations");

section("placement");

test("eight sites: six at the start, two at the third circle", () => {
  assert.equal(STATION_SITES.length, 8);
  assert.equal(activeSites(0).length, 6);
  assert.equal(activeSites(1).length, 6);
  assert.equal(activeSites(2).length, 6);
  assert.equal(activeSites(3).length, 8);
  assert.equal(activeSites(6).length, 8);
  // ids are unique, and every site has a name a HUD can print.
  const ids = new Set(STATION_SITES.map((s) => s.id));
  assert.equal(ids.size, 8);
  for (const s of STATION_SITES) {
    assert.ok(s.name.length > 3 && s.name === s.name.toUpperCase());
    assert.ok(s.spawnPhase === 0 || s.spawnPhase === 3);
  }
});

test("late stations arrive exactly when the zone says they do", () => {
  const late = STATION_SITES.filter((s) => s.spawnPhase === 3);
  assert.equal(late.length, 2);
  for (const s of late) {
    assert.equal(activeSites(2).includes(s), false);
    assert.equal(activeSites(3).includes(s), true);
  }
});

test("every site is on dry land inside the playable radius", () => {
  for (const s of STATION_SITES) {
    assert.ok(siteIsOnLand(s), `${s.id} is underwater (${terrainHeight(s.x, s.z).toFixed(2)} m)`);
    const r = Math.hypot(s.x, s.z);
    assert.ok(r <= STATION_MAX_RADIUS, `${s.id} is ${r.toFixed(0)} m from the island centre`);
    assert.ok(terrainHeight(s.x, s.z) > 0.4);
  }
});

test("no two stations are within 100 m", () => {
  for (let i = 0; i < STATION_SITES.length; i += 1) {
    for (let j = i + 1; j < STATION_SITES.length; j += 1) {
      const a = STATION_SITES[i];
      const b = STATION_SITES[j];
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      assert.ok(d > 100, `${a.id} and ${b.id} are only ${d.toFixed(0)} m apart`);
    }
  }
});

test("every station sits within 60 m of a POI, so it can be found", () => {
  for (const s of STATION_SITES) {
    const near = POIS.some((p) => Math.hypot(p.x - s.x, p.z - s.z) <= 60);
    assert.ok(near, `${s.id} is not near any POI`);
  }
});

section("proximity");

test("nearestSite picks the closest one inside the radius", () => {
  const site = STATION_SITES[0];
  assert.equal(nearestSite(site.x + 1, site.z + 1, STATION_RADIUS)?.id, site.id);
  assert.equal(nearestSite(site.x, site.z, STATION_RADIUS)?.id, site.id);
  // `d < radius` is strict, so a point just outside is not in reach. (A point at
  // exactly the radius is left out of the assertions: float addition of `+3.6`
  // lands within an ulp of the boundary and the test would be about IEEE-754,
  // not about the station.)
  assert.equal(nearestSite(site.x + STATION_RADIUS + 0.5, site.z, STATION_RADIUS), null);
  assert.equal(nearestSite(0, 0, STATION_RADIUS), null, "the island centre is not a shop");
});

test("junk positions never match", () => {
  for (const [x, z, r] of [
    [Number.NaN, 0, 4],
    [0, Number.NaN, 4],
    [STATION_SITES[0].x, STATION_SITES[0].z, 0],
    [STATION_SITES[0].x, STATION_SITES[0].z, -4],
  ]) {
    assert.equal(nearestSite(x, z, r), null, `nearestSite(${x}, ${z}, ${r})`);
  }
});

test("activeSites tolerates junk phases", () => {
  assert.equal(activeSites(Number.NaN).length, 6);
  assert.equal(activeSites(-5).length, 6);
  assert.equal(activeSites(3.9).length, 8);
});

section("cash bundles");

test("bundles are deterministic for a seed and land on the terrain", () => {
  const a = placeCashBundles(mulberry32(99), 34);
  const b = placeCashBundles(mulberry32(99), 34);
  assert.equal(a.length, 34);
  assert.deepEqual(
    a.map((x) => [x.x.toFixed(3), x.z.toFixed(3), x.tier]),
    b.map((x) => [x.x.toFixed(3), x.z.toFixed(3), x.tier]),
  );
  for (const bundle of a) {
    assert.ok(Number.isFinite(bundle.x) && Number.isFinite(bundle.z));
    assert.ok(Math.abs(bundle.y - (terrainHeight(bundle.x, bundle.z) + 0.35)) < 1e-9);
    assert.ok([1, 2, 3].includes(bundle.tier));
    assert.equal(bundle.taken, false);
    const r = Math.hypot(bundle.x, bundle.z);
    assert.ok(r < 700, `bundle ${r.toFixed(0)} m out`);
  }
});

test("tiers are weighted toward the common one", () => {
  const bundles = placeCashBundles(mulberry32(7), 200);
  const t1 = bundles.filter((b) => b.tier === 1).length;
  const t3 = bundles.filter((b) => b.tier === 3).length;
  assert.ok(t1 > t3 * 2, `tier 1 (${t1}) should outnumber tier 3 (${t3})`);
  assert.ok(t3 > 0, "top-tier bundles must exist");
});

test("bundle values mirror the ledger's payouts", () => {
  assert.deepEqual(
    CASH_TIERS.map((t) => t.value),
    [80, 160, 300],
  );
  assert.equal(cashTier(1).value, 80);
  assert.equal(cashTier(3).value, 300);
  // Out-of-range tiers clamp instead of throwing: the tier comes from a rng roll.
  assert.equal(cashTier(0).tier, 1);
  assert.equal(cashTier(9).tier, 3);
  assert.equal(cashTier(Number.NaN).tier, 1);
});

test("a bundle count of zero is legal", () => {
  assert.deepEqual(placeCashBundles(mulberry32(1), 0), []);
});
