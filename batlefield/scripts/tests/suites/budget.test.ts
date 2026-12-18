// ============================================================
// BUDGET — the frame and the download, as numbers (task 5N)
// ============================================================
//
// Two kinds of budget, because they fail for different reasons:
//
//   * the **frame** budget (draws / triangles per quality tier) is what keeps
//     the game at 60 on a laptop GPU — asserted here so a later wave cannot
//     spend the headroom by accident;
//   * the **delivery** budget (JS, assets, fonts, audio files) is what keeps the
//     first load quick — measured against the real tree, so a stray 20 MB asset
//     or a reintroduced audio file is a test failure rather than a surprise.
//
// The test also walks `public/` itself, so the "zero audio files" promise is
// checked against the filesystem, not against a constant that could drift.

import assert from "node:assert/strict";
import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { BUNDLE_BUDGET, PERF_BUDGETS, PERF_CEILING, budgetState, type PerfSnapshot } from "../../../src/game/perf";
import { suite, section, test } from "../harness";

suite("budget");

/**
 * The app root, resolved without relying on `import.meta.dirname` (tsx compiles
 * these suites to CJS, where it does not exist). `npm test` runs from the app
 * directory, which is also where `public/` and `.next/` live.
 */
const ROOT = existsSync(path.join(process.cwd(), "public"))
  ? process.cwd()
  : path.resolve(process.cwd(), "batlefield");

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    const full = path.join(dir, name);
    let stats;
    try {
      stats = statSync(full);
    } catch {
      continue;
    }
    if (stats.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const AUDIO_EXTENSIONS = [".mp3", ".ogg", ".wav", ".m4a", ".aac", ".flac", ".opus", ".weba"];

section("frame budgets");

test("each quality tier keeps its Phase 5A envelope", () => {
  assert.deepEqual(PERF_BUDGETS.low, { frameMs: 16.7, draws: 320, triangles: 900_000 });
  assert.deepEqual(PERF_BUDGETS.medium, { frameMs: 16.7, draws: 550, triangles: 1_500_000 });
  assert.deepEqual(PERF_BUDGETS.high, { frameMs: 16.7, draws: 900, triangles: 2_200_000 });
  // Tiers must rise monotonically, or "high" would be a downgrade.
  assert.ok(PERF_BUDGETS.low.draws < PERF_BUDGETS.medium.draws);
  assert.ok(PERF_BUDGETS.medium.draws < PERF_BUDGETS.high.draws);
  assert.ok(PERF_BUDGETS.low.triangles < PERF_BUDGETS.medium.triangles);
  assert.ok(PERF_BUDGETS.medium.triangles < PERF_BUDGETS.high.triangles);
  assert.equal(PERF_BUDGETS.low.frameMs, PERF_BUDGETS.high.frameMs, "all tiers target 60 Hz");
});

test("the ceiling is strictly above every tier", () => {
  for (const tier of ["low", "medium", "high"] as const) {
    assert.ok(PERF_CEILING.draws > PERF_BUDGETS[tier].draws);
    assert.ok(PERF_CEILING.triangles > PERF_BUDGETS[tier].triangles);
    assert.ok(PERF_CEILING.frameMs > PERF_BUDGETS[tier].frameMs);
  }
  assert.equal(PERF_CEILING.draws, 1_100);
  assert.equal(PERF_CEILING.triangles, 2_800_000);
});

test("budgetState flags exactly the rows that are over", () => {
  const budget = PERF_BUDGETS.medium;
  const make = (frames: number[], draws: number, triangles: number): PerfSnapshot =>
    ({
      fps: 60,
      frameMs: frames.reduce((a, b) => a + b, 0) / Math.max(1, frames.length),
      peakMs: Math.max(...frames),
      cpuMs: 1,
      draws,
      triangles,
      geometries: 10,
      textures: 10,
      programs: 3,
      heapMb: 0,
      history: frames,
    }) as PerfSnapshot;

  const good = budgetState(make(Array(30).fill(10), budget.draws - 10, budget.triangles - 1000), budget);
  assert.deepEqual(good, { draws: false, tris: false, frame: false });

  const heavy = budgetState(make(Array(30).fill(22), budget.draws + 1, budget.triangles + 1), budget);
  assert.deepEqual(heavy, { draws: true, tris: true, frame: true });
});

section("delivery budgets");

test("the bundle caps are the documented numbers", () => {
  assert.equal(BUNDLE_BUDGET.audioFiles, 0);
  assert.equal(BUNDLE_BUDGET.webglContexts, 1);
  assert.equal(BUNDLE_BUDGET.publicAssetsMb, 16);
  assert.equal(BUNDLE_BUDGET.fontsKb, 240);
  assert.ok(BUNDLE_BUDGET.firstLoadJsKb <= BUNDLE_BUDGET.totalChunksKb);
});

test("`public/` contains no audio files — only the optional manifest", () => {
  const files = walk(path.join(ROOT, "public"));
  const audio = files.filter((file) => AUDIO_EXTENSIONS.includes(path.extname(file).toLowerCase()));
  assert.deepEqual(audio.map((f) => path.relative(ROOT, f)), [], "the soundscape must stay synthesized");
  const manifest = files.find((file) => file.endsWith(path.join("audio", "manifest.json")));
  assert.ok(manifest, "public/audio/manifest.json is the documented override hook");
});

test("`public/` stays inside the asset and font caps", () => {
  const files = walk(path.join(ROOT, "public"));
  let total = 0;
  let fonts = 0;
  for (const file of files) {
    let size = 0;
    try {
      size = statSync(file).size;
    } catch {
      continue;
    }
    total += size;
    if (path.extname(file).toLowerCase() === ".woff2") fonts += size;
  }
  const mb = total / (1024 * 1024);
  const fontsKb = fonts / 1024;
  assert.ok(mb <= BUNDLE_BUDGET.publicAssetsMb, `public/ is ${mb.toFixed(1)} MB, cap ${BUNDLE_BUDGET.publicAssetsMb} MB`);
  assert.ok(fontsKb <= BUNDLE_BUDGET.fontsKb, `fonts are ${fontsKb.toFixed(0)} KB, cap ${BUNDLE_BUDGET.fontsKb} KB`);
  assert.ok(files.length > 0, "the asset tree is empty — did the check path break?");
});

test("the built JS stays inside the chunk caps (skipped before a build)", () => {
  const chunks = path.join(ROOT, ".next", "static", "chunks");
  const files = walk(chunks).filter((file) => file.endsWith(".js"));
  if (files.length === 0) {
    // `next build` has not run in this checkout; `npm run gate` always has.
    return;
  }
  const totalKb = files.reduce((sum, file) => sum + statSync(file).size, 0) / 1024;
  assert.ok(
    totalKb <= BUNDLE_BUDGET.totalChunksKb,
    `built chunks are ${totalKb.toFixed(0)} KB, cap ${BUNDLE_BUDGET.totalChunksKb} KB`,
  );
});
