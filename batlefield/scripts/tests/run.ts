// ============================================================
// `npm test` — every head-less suite, one exit code (task 3.2)
// ============================================================
//
// Importing a suite registers it with the harness; `report()` waits for the
// async checks, prints the per-suite tally and returns the totals. The process
// exits non-zero if a single check failed, which is what CI (and the Phase 3
// gate list) reads.
//
// Run with:   npm test
// Single suite:  npx tsx scripts/tests/run.ts spatial
// Related:    npm run test:soak   (5 full match lifecycles, task 3.4)
//             npm run bench       (60-bot tick + spatial queries, task 3.3)
//             npm run test:e2e    (Playwright, needs a browser — skips cleanly)

import { report } from "./harness";

// ---- shared domain (`src/lib/*`) ----
import "./suites/placement.test";
import "./suites/progression.test";
import "./suites/contracts.test";
import "./suites/settings.test";
import "./suites/settings-api.test";
import "./suites/loadouts.test";
import "./suites/inventory.test";
import "./suites/death-recap.test";
import "./suites/level-crossing.test";
import "./suites/ranks.test";
import "./suites/weather.test";
import "./suites/netcode.test";
import "./suites/validation.test";
import "./suites/keybinds.test";
import "./suites/grenades.test";
import "./suites/smoke-los.test";
import "./suites/project.test";
import "./suites/feedback.test";
import "./suites/insertion.test";
import "./suites/economy.test";
import "./suites/stations.test";
import "./suites/contracts2.test";
import "./suites/zone-final.test";
import "./suites/gasmask.test";
import "./suites/accessibility.test";
import "./suites/career.test";
import "./suites/budget.test";
import "./suites/gate.test";

// ---- simulation (`src/game/*`) ----
import "./suites/utils.test";
import "./suites/spatial.test";
import "./suites/zone.test";
import "./suites/weapons.test";
import "./suites/loot.test";
import "./suites/audio.test";
import "./suites/acoustics.test";
import "./suites/world-visual.test";
import "./suites/structures.test";
import "./suites/lighting.test";
import "./suites/weapons-viewmodel.test";
import "./suites/soldier-rig.test";
import "./suites/vehicles.test";
import "./suites/vehicles2.test";
import "./suites/boats.test";
import "./suites/vfx-pooling.test";

// ---- Phase 5A: feel, optics, the frame budget ----
import "./suites/feel.test";
import "./suites/optics.test";
import "./suites/perf.test";

// ---- Phase 5B: locomotion ----
import "./suites/locomotion.test";

// ---- Phase 5G: landmarks and the living world ----
import "./suites/landmarks.test";
import "./suites/ambient.test";

// ---- Phase 5I: the tactical AI ----
import "./suites/ai-cover.test";
import "./suites/ai-perception.test";
import "./suites/ai-tactics.test";
import "./suites/squad.test";

// ---- Phase 5H: interiors, wetness and the information layer ----
import "./suites/interiors.test";
import "./suites/wetness.test";
import "./suites/pings.test";

// Optional filter: `npx tsx scripts/tests/run.ts spatial` runs one suite by name.
const filter = process.argv[2]?.toLowerCase();

async function main(): Promise<void> {
  const result = await report();
  if (filter) {
    // A filtered run still executes everything (registration happens at import
    // time); it only changes the exit code to "did that suite pass".
    const suites = result.failures.map((f) => f.suite.toLowerCase());
    const failedHere = suites.includes(filter);
    console.log(`\n[filter] ${filter}: ${failedHere ? "FAILED" : "no failures reported in this suite"}`);
    process.exitCode = failedHere ? 1 : 0;
    return;
  }
  process.exitCode = result.failed > 0 ? 1 : 0;
}

void main();
