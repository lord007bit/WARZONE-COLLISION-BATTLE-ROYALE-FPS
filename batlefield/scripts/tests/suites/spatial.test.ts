// ============================================================
// SPATIAL — the uniform hash grid behind every proximity query (task 3.3)
// ============================================================
//
// The grid replaced O(n) scans in loot pickup, bot targeting, explosion damage
// and map culling. The only thing that matters is that it returns *exactly*
// what the linear scan it replaced returned — so most checks below compare the
// two implementations over randomised input instead of pinning an order.

import assert from "node:assert/strict";
import { SpatialHash, linearQueryRadius, DEFAULT_CELL_SIZE } from "../../../src/game/spatial";
import { mulberry32 } from "../../../src/game/utils";
import { suite, section, test } from "../harness";

suite("spatial");

interface Point {
  id: number;
  x: number;
  z: number;
}

const posOf = (p: Point) => p;

function randomPoints(count: number, spread: number, seed = 1234): Point[] {
  const rng = mulberry32(seed);
  return Array.from({ length: count }, (_, id) => ({
    id,
    x: (rng() - 0.5) * spread,
    z: (rng() - 0.5) * spread,
  }));
}

function ids(items: readonly Point[]): number[] {
  return items.map((p) => p.id).sort((a, b) => a - b);
}

function build(items: readonly Point[], cellSize?: number): SpatialHash<Point> {
  const grid = new SpatialHash<Point>(posOf, cellSize);
  grid.rebuild(items);
  return grid;
}

section("bookkeeping");

test("an empty grid answers nothing", () => {
  const grid = new SpatialHash<Point>(posOf);
  assert.equal(grid.size, 0);
  assert.deepEqual(grid.queryRadius(0, 0, 10), []);
  assert.deepEqual(grid.queryAABB(-5, -5, 5, 5), []);
  assert.equal(grid.nearest(0, 0, 10), null);
  assert.deepEqual(grid.stats(), { cells: 0, entries: 0, maxBucket: 0 });
});

test("insert, re-insert and remove keep size and stats honest", () => {
  const grid = new SpatialHash<Point>(posOf, 10);
  const a: Point = { id: 1, x: 0, z: 0 };
  const b: Point = { id: 2, x: 1, z: 1 };
  grid.insert(a);
  grid.insert(b);
  assert.equal(grid.size, 2);
  assert.equal(grid.stats().entries, 2);
  assert.equal(grid.stats().cells, 1, "both points share one cell");

  grid.insert(a); // same object, same place: must not duplicate
  assert.equal(grid.size, 2);
  assert.equal(grid.queryRadius(0, 0, 20).length, 2);

  assert.equal(grid.remove(a), true);
  assert.equal(grid.remove(a), false, "a second remove reports false");
  assert.equal(grid.size, 1);
  assert.deepEqual(ids(grid.queryRadius(0, 0, 20)), [2]);
});

test("cells are dropped when they empty, so stats cannot leak", () => {
  const grid = new SpatialHash<Point>(posOf, 10);
  grid.rebuild(randomPoints(200, 400));
  const before = grid.stats();
  assert.ok(before.cells > 10, `expected many cells, got ${before.cells}`);

  grid.clear();
  assert.deepEqual(grid.stats(), { cells: 0, entries: 0, maxBucket: 0 });
  assert.deepEqual(grid.queryRadius(0, 0, 1000), []);
});

section("parity with a linear scan");

test("queryRadius matches linearQueryRadius over 200 random queries", () => {
  const points = randomPoints(600, 900);
  const grid = build(points, 12);
  const rng = mulberry32(555);
  for (let i = 0; i < 200; i++) {
    const x = (rng() - 0.5) * 1000;
    const z = (rng() - 0.5) * 1000;
    const radius = rng() * 120 + 0.5;
    const expected = ids(linearQueryRadius(points, posOf, x, z, radius));
    const actual = ids(grid.queryRadius(x, z, radius));
    assert.deepEqual(actual, expected, `radius query ${i} disagreed`);
  }
});

test("queryAABB matches a brute-force rectangle test", () => {
  const points = randomPoints(400, 700);
  const grid = build(points, 16);
  const rng = mulberry32(99);
  for (let i = 0; i < 80; i++) {
    const minX = (rng() - 0.5) * 600;
    const minZ = (rng() - 0.5) * 600;
    const maxX = minX + rng() * 100;
    const maxZ = minZ + rng() * 100;
    const expected = points
      .filter((p) => p.x >= minX && p.x <= maxX && p.z >= minZ && p.z <= maxZ)
      .map((p) => p.id)
      .sort((a, b) => a - b);
    assert.deepEqual(ids(grid.queryAABB(minX, minZ, maxX, maxZ)), expected, `box query ${i}`);
  }
});

test("nearest matches a brute-force minimum, including the filter", () => {
  const points = randomPoints(300, 500);
  const grid = build(points);
  const rng = mulberry32(31337);
  const evenOnly = (p: Point) => p.id % 2 === 0;
  for (let i = 0; i < 120; i++) {
    const x = (rng() - 0.5) * 400;
    const z = (rng() - 0.5) * 400;
    const radius = rng() * 80 + 1;
    const brute = linearQueryRadius(points, posOf, x, z, radius).reduce<Point | null>((best, p) => {
      if (!best) return p;
      const d = (candidate: Point) => Math.hypot(candidate.x - x, candidate.z - z);
      return d(p) < d(best) ? p : best;
    }, null);
    const found = grid.nearest(x, z, radius);
    assert.equal(found?.id ?? null, brute?.id ?? null, `nearest ${i} disagreed`);

    const bruteEven = linearQueryRadius(points.filter(evenOnly), posOf, x, z, radius)
      .reduce<Point | null>((best, p) => {
        if (!best) return p;
        const d = (candidate: Point) => Math.hypot(candidate.x - x, candidate.z - z);
        return d(p) < d(best) ? p : best;
      }, null);
    assert.equal(grid.nearest(x, z, radius, evenOnly)?.id ?? null, bruteEven?.id ?? null, `filtered nearest ${i}`);
  }
});

section("edge cases the engine actually hits");

test("negative coordinates do not collide in the cell key", () => {
  const grid = new SpatialHash<Point>(posOf, 10);
  const quadrant: Point[] = [
    { id: 1, x: -5, z: -5 },
    { id: 2, x: 5, z: 5 },
    { id: 3, x: -5, z: 5 },
    { id: 4, x: 5, z: -5 },
  ];
  grid.rebuild(quadrant);
  for (const p of quadrant) {
    assert.deepEqual(ids(grid.queryRadius(p.x, p.z, 0.1)), [p.id], `point ${p.id} lost its cell`);
  }
});

test("an item that moves cells is re-bucketed and never duplicated", () => {
  const grid = new SpatialHash<Point>(posOf, 10);
  const p: Point = { id: 1, x: 0, z: 0 };
  grid.insert(p);
  p.x = 0.5; // same cell
  grid.update(p);
  assert.equal(grid.queryRadius(0, 0, 100).length, 1);
  p.x = 250; // far cell
  grid.update(p);
  assert.deepEqual(grid.queryRadius(0, 0, 50), [], "old cell must be cleaned");
  assert.deepEqual(ids(grid.queryRadius(250, 0, 5)), [1]);
  assert.equal(grid.size, 1);
});

test("a query spanning many cells returns each item once", () => {
  const points = randomPoints(250, 120, 77); // dense cluster, many per cell
  const grid = build(points, 4);
  const wide = grid.queryRadius(0, 0, 200);
  assert.equal(wide.length, points.length, "every point is inside the radius");
  assert.equal(new Set(wide.map((p) => p.id)).size, points.length, "no duplicates");
});

test("invalid arguments are refused instead of corrupting the grid", () => {
  const grid = build(randomPoints(20, 100));
  const out: Point[] = [{ id: -1, x: 0, z: 0 }];
  assert.deepEqual(grid.queryRadius(NaN, 0, 10, out), [], "NaN x yields empty");
  assert.equal(grid.nearest(0, 0, -5), null, "negative radius yields null");
  assert.equal(grid.nearest(Infinity, 0, 10), null, "Infinity yields null");
  assert.deepEqual(grid.queryAABB(NaN, 0, 1, 1, out), []);
  assert.equal(out.length, 0, "the out array is reset even when refused");
});

test("out arrays are reused, not reallocated", () => {
  const grid = build(randomPoints(100, 300));
  const scratch: Point[] = [];
  const first = grid.queryRadius(0, 0, 40, scratch);
  assert.equal(first, scratch, "queryRadius returns the caller's array");
  first.length = 999; // simulate a caller messing with it
  const second = grid.queryRadius(0, 0, 40, scratch);
  assert.equal(second, scratch);
  assert.ok(second.length < 999, "the next query resets the length");
});

test("a NaN or zero cell size falls back to the default", () => {
  const points = randomPoints(50, 100);
  for (const size of [0, -4, NaN, Infinity]) {
    const grid = build(points, size);
    assert.deepEqual(
      ids(grid.queryRadius(0, 0, 60)),
      ids(linearQueryRadius(points, posOf, 0, 0, 60)),
      `cell size ${String(size)} broke the query`,
    );
  }
  assert.ok(DEFAULT_CELL_SIZE > 0);
});

test("rebuild replaces the contents wholesale", () => {
  const grid = new SpatialHash<Point>(posOf, 8);
  grid.rebuild(randomPoints(40, 100, 1));
  const fresh = randomPoints(10, 100, 2).map((p) => ({ ...p, id: p.id + 1000 }));
  grid.rebuild(fresh);
  assert.equal(grid.size, 10);
  assert.deepEqual(ids(grid.queryRadius(0, 0, 500)), ids(fresh));
});
