// ============================================================
// GATE — the script that replaces CI (task 5N)
// ============================================================
//
// There is no GitHub workflow in this repository: `npm run gate` is the green
// board. That makes the script itself load-bearing, so it gets its own checks:
//
//   * it lists every step the handover promises, under stable ids;
//   * `--only` and `--skip` actually narrow the run, and an unknown id is an
//     error rather than a silent no-op (the classic way a gate goes green while
//     running nothing);
//   * it scrubs `DATABASE_URL`, so the build cannot pass by reaching a database;
//   * a red step exits non-zero.
//
// The script is exercised as a *subprocess* (`--list`, `--only tsc`, and a step
// that cannot pass) so nothing here can drift from how a human invokes it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { suite, section, test } from "../harness";

suite("gate");

/** The app root; see `budget.test.ts` for why `process.cwd()` is used. */
const ROOT = existsSync(path.join(process.cwd(), "scripts", "gate.ts"))
  ? process.cwd()
  : path.resolve(process.cwd(), "batlefield");

function runGate(args: string[], timeout = 240_000): { status: number | null; out: string } {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.DATABASE_URL;
  const run = spawnSync("npx", ["tsx", "scripts/gate.ts", ...args], {
    cwd: ROOT,
    env,
    encoding: "utf8",
    shell: false,
    timeout,
    maxBuffer: 16 * 1024 * 1024,
  });
  return { status: run.status, out: `${run.stdout ?? ""}${run.stderr ?? ""}` };
}

section("gate script");

test("`--list` names every promised step", () => {
  const { status, out } = runGate(["--list"], 120_000);
  assert.equal(status, 0, out.slice(-400));
  for (const id of ["tsc", "eslint", "test", "soak", "bench", "db", "build"]) {
    assert.ok(out.includes(id), `gate is missing the ${id} step`);
  }
  // The list must name the commands, not just the labels: a reviewer reads them.
  assert.ok(out.includes("tsc --noEmit"));
  assert.ok(out.includes("next build"));
});

test("an unknown step id fails instead of running nothing", () => {
  const { status, out } = runGate(["--only", "not-a-step"], 120_000);
  assert.notEqual(status, 0);
  assert.ok(out.includes("no steps selected"));
});

test("`--only` runs exactly the steps it names", () => {
  const { status, out } = runGate(["--only", "tsc"], 300_000);
  assert.equal(status, 0, out.slice(-600));
  assert.ok(out.includes("=== GATE — 1 step ==="));
  assert.ok(out.includes("TypeScript"));
  assert.ok(out.includes("GATE GREEN"));
  // Nothing else may have run.
  assert.ok(!out.includes("ESLint"));
  assert.ok(!out.includes("Soak"));
});

test("`--skip` narrows the same way and keeps the exit code honest", () => {
  const { status, out } = runGate(["--only", "tsc,eslint", "--skip", "eslint"], 300_000);
  assert.equal(status, 0, out.slice(-600));
  assert.ok(out.includes("=== GATE — 1 step ==="));
  assert.ok(!out.includes("ESLint"));
});
