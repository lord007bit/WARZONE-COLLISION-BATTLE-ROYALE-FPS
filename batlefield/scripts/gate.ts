// ============================================================
// GATE — the one-command green board (task 5N)
// ============================================================
//
// There is no CI workflow in this repository on purpose: the gate is a script,
// so the exact same seven checks run on a laptop, in a container and in this
// sandbox, and the table it prints is the receipt a reviewer reads.
//
//   npm run gate
//   npm run gate -- --only test,soak     (a subset, for a quick loop)
//   npm run gate -- --list               (what it would run)
//
// Rules the script keeps:
//   * every step runs with `DATABASE_URL` scrubbed, so the build cannot silently
//     depend on a live database — PGlite is what the round-trip uses;
//   * a failing step does not abort the run: the table is printed in full so one
//     glance shows *everything* that is red, not just the first thing;
//   * the exit code is non-zero if any step failed, which is what `npm run gate`
//     in a handover script reads.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

interface Step {
  id: string;
  label: string;
  /** Command, run through the shell so `npm run x` works verbatim. */
  command: string;
  /** What a PASS means, in the table. */
  detail: string;
  /** Lines of output to keep for the failure report. */
  tail?: number;
}

interface Result {
  step: Step;
  ok: boolean;
  ms: number;
  output: string;
}

const STEPS: readonly Step[] = [
  {
    id: "tsc",
    label: "TypeScript",
    command: "npx tsc --noEmit",
    detail: "zero errors, strict, no `any`",
  },
  {
    id: "eslint",
    label: "ESLint",
    command: "npx eslint .",
    detail: "zero errors, zero warnings",
  },
  {
    id: "test",
    label: "Unit suites",
    command: "npm test",
    detail: "every head-less check",
  },
  {
    id: "soak",
    label: "Soak",
    command: "npm run test:soak",
    detail: "5 lifecycles, 0 leaks / NaN",
  },
  {
    id: "bench",
    label: "Bench",
    command: "npm run bench",
    detail: "every budget under its limit",
  },
  {
    id: "db",
    label: "DB round-trip",
    command: "npm run db:roundtrip",
    detail: "PGlite: schema, 400s, hydration",
  },
  {
    id: "build",
    label: "Production build",
    command: "npx next build",
    detail: "compiles and prerenders",
  },
];

const argv = process.argv.slice(2);

function argValue(name: string): string | null {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : null;
}

if (argv.includes("--list")) {
  console.log("gate steps:");
  for (const step of STEPS) console.log(`  ${step.id.padEnd(8)} ${step.command}   — ${step.detail}`);
  process.exit(0);
}

const only = argValue("--only");
const skip = argValue("--skip");
const onlyIds = only ? only.split(",").map((s) => s.trim()) : null;
const skipIds = skip ? skip.split(",").map((s) => s.trim()) : null;

const selected = STEPS.filter(
  (step) => (!onlyIds || onlyIds.includes(step.id)) && (!skipIds || !skipIds.includes(step.id)),
);

if (selected.length === 0) {
  console.error(`gate: no steps selected (known ids: ${STEPS.map((s) => s.id).join(", ")})`);
  process.exit(2);
}

/** `DATABASE_URL` scrubbed once, so no step can quietly depend on it. */
const env: NodeJS.ProcessEnv = { ...process.env };
delete env.DATABASE_URL;

// `npm run gate` and `npx tsx scripts/gate.ts` both start in the app root, which
// is the directory holding `package.json`. Falling back to the script's own
// parent keeps a direct `node` invocation working too.
const root = existsSync(path.join(process.cwd(), "package.json"))
  ? process.cwd()
  : path.resolve(import.meta.dirname ?? ".", "..");
if (!existsSync(path.join(root, "package.json"))) {
  console.error(`gate: cannot find package.json at ${root}`);
  process.exit(2);
}

function tail(text: string, lines: number): string {
  const all = text.split("\n").filter((line) => line.trim().length > 0);
  return all.slice(-lines).join("\n");
}

console.log(`\n=== GATE — ${selected.length} step${selected.length === 1 ? "" : "s"} ===`);
console.log(`  cwd  ${root}`);
console.log(`  env  DATABASE_URL scrubbed\n`);

const results: Result[] = [];
for (const step of selected) {
  process.stdout.write(`  ${step.label.padEnd(20)} `);
  const start = Date.now();
  const run = spawnSync(step.command, {
    cwd: root,
    env,
    shell: true,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  const ms = Date.now() - start;
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  const ok = run.status === 0;
  results.push({ step, ok, ms, output });
  console.log(`${ok ? "PASS" : "FAIL"}  ${(ms / 1000).toFixed(1)} s`);
}

const failed = results.filter((r) => !r.ok);

console.log(`\n${"-".repeat(78)}`);
const labelWidth = Math.max(...results.map((r) => r.step.label.length), 5);
console.log(`  ${"STEP".padEnd(labelWidth)}  RESULT   TIME      DETAIL`);
for (const r of results) {
  console.log(
    `  ${r.step.label.padEnd(labelWidth)}  ${(r.ok ? "PASS" : "FAIL").padEnd(6)}  ${`${(r.ms / 1000).toFixed(1)} s`.padEnd(8)}  ${r.step.detail}`,
  );
}
console.log(`${"-".repeat(78)}`);

if (failed.length > 0) {
  for (const r of failed) {
    console.log(`\n--- ${r.step.label} (${r.step.command}) ---`);
    console.log(tail(r.output, r.step.tail ?? 30));
  }
  console.log(`\nGATE FAILED — ${failed.length} of ${results.length} step(s) red: ${failed.map((r) => r.step.id).join(", ")}`);
  process.exitCode = 1;
} else {
  const total = results.reduce((sum, r) => sum + r.ms, 0);
  console.log(`\nGATE GREEN — ${results.length} of ${results.length} steps passed in ${(total / 1000).toFixed(1)} s.`);
}
