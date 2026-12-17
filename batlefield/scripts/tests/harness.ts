// ============================================================
// TEST HARNESS — the head-less runner shared by every suite (task 3.2)
// ============================================================
//
// `npm test` imports every suite (each registers itself with `suite()`),
// awaits whatever async checks were queued, and prints one summary.
//
//   suite("math")           starts a named suite (one per module under test)
//   section("AABB")         a printable sub-heading inside it
//   test("name", () => …)   a single assertion block; throws = failure
//
// Nothing here touches a browser, a database or a network. The suites import
// the *shipping* modules, so an assertion cannot drift away from the product.

export interface TestFailure {
  suite: string;
  name: string;
  message: string;
}

interface PendingTest {
  promise: Promise<void>;
  suite: string;
  name: string;
}

export class Suite {
  readonly name: string;
  passed = 0;
  failed = 0;
  readonly failures: TestFailure[] = [];
  private started = false;

  constructor(name: string) {
    this.name = name;
  }

  private header(): void {
    if (this.started) return;
    this.started = true;
    console.log(`\n━━ ${this.name.toUpperCase()} ` + "━".repeat(Math.max(0, 52 - this.name.length)));
  }

  section(title: string): void {
    this.header();
    console.log(`\n  ${title}`);
  }

  private recordFailure(name: string, error: unknown): void {
    this.failed += 1;
    const message = error instanceof Error ? error.message : String(error);
    this.failures.push({ suite: this.name, name, message });
    console.log(`  FAIL ${name}`);
    if (process.env.DEBUG_TESTS === "1") console.log(`       ${message.split("\n").slice(0, 4).join("\n       ")}`);
    else console.log(`       ${message.split("\n")[0]}`);
  }

  /** Runs a check. A thrown assertion (or a rejection) is a failure. */
  test(name: string, fn: () => void | Promise<void>): void {
    this.header();
    let result: void | Promise<void>;
    try {
      result = fn();
    } catch (error) {
      // A synchronous assertion must be reported, not thrown out of the suite:
      // one broken check may never hide the rest of the run.
      this.recordFailure(name, error);
      return;
    }
    if (result instanceof Promise) {
      pending.push({
        promise: result.then(
          () => {
            this.passed += 1;
            console.log(`  ok   ${name}`);
          },
          (error: unknown) => this.recordFailure(name, error),
        ),
        suite: this.name,
        name,
      });
      return;
    }
    this.passed += 1;
    console.log(`  ok   ${name}`);
  }
}

const registered: Suite[] = [];
const pending: PendingTest[] = [];
let active: Suite | null = null;

/** Starts a suite and makes it the destination for `section`/`test`. */
export function suite(name: string): Suite {
  const created = new Suite(name);
  registered.push(created);
  active = created;
  return created;
}

/** Printable sub-heading inside the active suite. */
export function section(title: string): void {
  active?.section(title);
}

/** Registers one check with the active suite. */
export function test(name: string, fn: () => void | Promise<void>): void {
  if (!active) throw new Error(`test("${name}") was called before suite(...)`);
  active.test(name, fn);
}

export interface RunReport {
  suites: number;
  passed: number;
  failed: number;
  failures: TestFailure[];
}

/**
 * Waits for every async check and prints the summary.
 * Returns the totals so the CLI wrapper can set the exit code.
 */
export async function report(): Promise<RunReport> {
  // Async checks may queue more checks, so drain until the queue is empty.
  while (pending.length > 0) {
    const batch = pending.splice(0, pending.length);
    await Promise.all(batch.map((p) => p.promise));
  }

  const passed = registered.reduce((sum, s) => sum + s.passed, 0);
  const failed = registered.reduce((sum, s) => sum + s.failed, 0);
  const failures = registered.flatMap((s) => s.failures);

  console.log("\n" + "─".repeat(58));
  for (const s of registered) {
    const mark = s.failed === 0 ? "ok  " : "FAIL";
    console.log(`${mark} ${s.name.padEnd(34)} ${String(s.passed).padStart(3)} passed  ${s.failed} failed`);
  }
  console.log("─".repeat(58));
  const total = passed + failed;
  if (failed > 0) {
    console.log(`${failed} of ${total} checks failed (${registered.length} suites)`);
    for (const f of failures) console.log(`  - [${f.suite}] ${f.name}: ${f.message.split("\n")[0]}`);
  } else {
    console.log(`All ${passed} checks passed across ${registered.length} suites.`);
  }
  return { suites: registered.length, passed, failed, failures };
}
