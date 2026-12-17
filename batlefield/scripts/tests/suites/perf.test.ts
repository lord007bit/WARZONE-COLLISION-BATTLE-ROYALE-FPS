// ============================================================
// PERF — the frame budget, measured (Phase 5A)
// ============================================================
//
// The draw-call and triangle ceilings used to live in prose. This suite pins
// them: `PERF_BUDGETS` is what the F1 overlay shows in red and what the later
// phases spend, so a change to it has to be deliberate.
//
// The monitor is also load-bearing in a subtler way: the overlay now feeds it a
// frame time every frame, so a sign error there would blank the graph. Everything
// is checked against plain numbers, with no `three` and no DOM.

import assert from "node:assert/strict";
import {
  PERF_BUDGETS,
  PERF_CEILING,
  PerfMonitor,
  budgetState,
  checkBudget,
  type PerfSnapshot,
} from "../../../src/game/perf";
import { suite, section, test } from "../harness";

suite("perf");

section("budgets");

test("the tightened Phase 5A budgets are the ones the build ships", () => {
  assert.ok(PERF_BUDGETS.high.draws <= 900, "high: 900 draw calls");
  assert.ok(PERF_BUDGETS.high.triangles <= 2_200_000, "high: 2.2 M triangles");
  assert.ok(PERF_BUDGETS.medium.draws <= 550, "medium: 550 draw calls");
  assert.ok(PERF_BUDGETS.low.draws < PERF_BUDGETS.medium.draws, "low is cheaper than medium");
  assert.ok(PERF_BUDGETS.medium.draws < PERF_BUDGETS.high.draws);
  assert.ok(PERF_BUDGETS.medium.triangles < PERF_BUDGETS.high.triangles);
  for (const key of ["low", "medium", "high"] as const) {
    assert.equal(PERF_BUDGETS[key].frameMs, 16.7, `${key} targets 60 FPS`);
  }
});

test("the hard ceiling is above every budget", () => {
  assert.ok(PERF_CEILING.draws > PERF_BUDGETS.high.draws);
  assert.ok(PERF_CEILING.triangles > PERF_BUDGETS.high.triangles);
  assert.ok(PERF_CEILING.frameMs >= PERF_BUDGETS.high.frameMs);
});

section("the monitor");

test("frame time drives fps, mean and peak", () => {
  const m = new PerfMonitor();
  for (let i = 0; i < 10; i += 1) m.frame(1 / 60);
  const snap = m.snapshot();
  assert.ok(Math.abs(snap.frameMs - 16.6667) < 0.01, `mean ${snap.frameMs}`);
  assert.ok(Math.abs(snap.fps - 60) < 0.05, `fps ${snap.fps}`);
  assert.equal(m.framesRendered, 10);

  m.frame(1 / 12); // a hitch
  assert.ok(m.peakFrameMs() > 80, "the hitch is the peak");
});

test("invalid frame times are ignored instead of poisoning the average", () => {
  const m = new PerfMonitor();
  m.frame(1 / 60);
  for (const bad of [0, -1, NaN, Infinity]) m.frame(bad);
  assert.equal(m.framesRendered, 1, "only the real frame counted");
  assert.ok(Math.abs(m.meanFrameMs() - 16.6667) < 0.01);
});

test("the history window is bounded", () => {
  const m = new PerfMonitor();
  for (let i = 0; i < 500; i += 1) m.frame(1 / 60);
  const snap = m.snapshot();
  assert.ok(snap.history.length <= 120, `history keeps ${snap.history.length} frames`);
  assert.equal(snap.history.length, 120);
});

test("counters are copied structurally from renderer.info", () => {
  const m = new PerfMonitor();
  m.countersFrom({ render: { calls: 812, triangles: 1_900_000 }, memory: { geometries: 240, textures: 96 }, programs: [{}, {}, {}] });
  const snap = m.snapshot();
  assert.equal(snap.draws, 812);
  assert.equal(snap.triangles, 1_900_000);
  assert.equal(snap.geometries, 240);
  assert.equal(snap.textures, 96);
  assert.equal(snap.programs, 3);

  // A renderer that reports nothing must not produce NaN on screen.
  m.countersFrom({});
  const empty = m.snapshot();
  assert.equal(empty.draws, 0);
  assert.equal(empty.programs, 0);
});

test("heap is reported in megabytes only when it is known", () => {
  const m = new PerfMonitor();
  assert.equal(m.snapshot().heapMb, 0, "no heap, no number");
  assert.ok(Math.abs(m.snapshot(64 * 1024 * 1024).heapMb - 64) < 1e-9);
});

test("reset clears the window and the counters", () => {
  const m = new PerfMonitor();
  m.frame(1 / 60);
  m.countersFrom({ render: { calls: 100, triangles: 1000 } });
  m.reset();
  const snap = m.snapshot();
  assert.equal(snap.fps, 0);
  assert.equal(snap.draws, 0);
  assert.equal(snap.history.length, 0);
  assert.equal(m.framesRendered, 0);
});

section("verdicts");

const snapshot = (over: Partial<PerfSnapshot> = {}): PerfSnapshot => ({
  fps: 60,
  frameMs: 16,
  peakMs: 18,
  cpuMs: 4,
  draws: 400,
  triangles: 1_000_000,
  geometries: 100,
  textures: 40,
  programs: 4,
  heapMb: 300,
  history: [16, 17],
  ...over,
});

test("a frame inside the budget passes", () => {
  for (const key of ["low", "medium", "high"] as const) {
    const verdict = checkBudget(snapshot({ draws: 100, triangles: 100_000 }), PERF_BUDGETS[key]);
    assert.equal(verdict.ok, true, `${key} accepts a light frame`);
    assert.deepEqual(verdict.failures, []);
  }
});

test("every exceeded ceiling is reported by name", () => {
  const over = snapshot({ draws: 1200, triangles: 3_000_000, frameMs: 40 });
  const verdict = checkBudget(over, PERF_BUDGETS.high);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.failures.length, 3);
  assert.ok(verdict.failures.some((f) => f.includes("draw calls")));
  assert.ok(verdict.failures.some((f) => f.includes("triangles")));
  assert.ok(verdict.failures.some((f) => f.includes("frame")));

  // The overlay colours exactly the rows the verdict complains about.
  const state = budgetState(over, PERF_BUDGETS.high);
  assert.deepEqual(state, { draws: true, tris: true, frame: true });
  const fine = budgetState(snapshot({ draws: 100, triangles: 1000 }), PERF_BUDGETS.high);
  assert.deepEqual(fine, { draws: false, tris: false, frame: false });
});

test("the frame check accepts a tolerance for a noisy machine", () => {
  const borderline = snapshot({ frameMs: 19 });
  assert.equal(checkBudget(borderline, PERF_BUDGETS.high).ok, false, "19 ms is over 16.7 ms");
  assert.equal(checkBudget(borderline, PERF_BUDGETS.high, 4).ok, true, "+4 ms of tolerance accepts it");
});
