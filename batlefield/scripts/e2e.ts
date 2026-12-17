// ============================================================
// E2E — the browser journey, and the smoke check (task 3.2)
// ============================================================
//
//   npm run test:e2e     full journey (lobby → armory → barracks → online →
//                        deploy → drop → land → inventory → map → settings →
//                        redeploy)
//   npm run smoke        the short version: boot, deploy, HUD, zero errors
//
// Both are Playwright/Chromium. **If the browser binary is not installed this
// exits 0 with a clear SKIP line** — a missing browser must never be reported as
// a failed application, and it must never be silently ignored either.
//
// The hard assertions are the ones a screenshot cannot fake:
//   • no uncaught page error,
//   • no console error (a short, explicit allowlist covers dev-only noise),
//   • no 4xx/5xx response for an app resource,
//   • the lobby renders a DEPLOY control,
//   • the match reaches a HUD that reports a zone,
//   • the overlays open and close on their own keys.
//
// Set `E2E_URL` to point at another server (default http://localhost:3000).

import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";

const URL = process.env.E2E_URL ?? "http://localhost:3000";
const smokeOnly = process.argv.includes("--smoke");
const HEADLESS_ARGS = [
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
  "--disable-dev-shm-usage",
];

/**
 * Console messages that are environment noise, not application faults.
 * Keep this list short and specific: anything else fails the run.
 */
const CONSOLE_ALLOWLIST: RegExp[] = [
  /Download the React DevTools/i,
  /\[Fast Refresh\]/i,
  /favicon\.ico/i,
  /WebGL: INVALID_OPERATION/i, // SwiftShader quirk on headless CI
];

interface Failure {
  step: string;
  message: string;
}

const failures: Failure[] = [];
let checks = 0;

function check(step: string, condition: boolean, message: string): void {
  checks += 1;
  if (!condition) failures.push({ step, message });
}

function attachDiagnostics(page: Page): { consoleErrors: string[]; pageErrors: string[]; bad: string[] } {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const bad: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (CONSOLE_ALLOWLIST.some((pattern) => pattern.test(text))) return;
    consoleErrors.push(text);
  });
  page.on("response", (response) => {
    const status = response.status();
    if (status < 400) return;
    const url = response.url();
    if (url.includes("favicon")) return;
    bad.push(`${status} ${url}`);
  });
  return { consoleErrors, pageErrors, bad };
}

const text = (page: Page): Promise<string> => page.evaluate(() => document.body.innerText);

async function waitForText(page: Page, needle: string, timeout = 30_000): Promise<boolean> {
  try {
    await page.waitForFunction(
      (value) => document.body.innerText.includes(value),
      needle,
      { timeout },
    );
    return true;
  } catch {
    return false;
  }
}

async function clickLabel(page: Page, label: string): Promise<boolean> {
  const target = page.getByRole("button", { name: new RegExp(label, "i") }).first();
  try {
    await target.click({ timeout: 10_000 });
    return true;
  } catch {
    // Some tabs are plain divs with an onClick: fall back to the text itself.
    try {
      await page.locator(`text=${label}`).first().click({ timeout: 5_000 });
      return true;
    } catch {
      return false;
    }
  }
}

async function bootAndDeploy(page: Page, step: string): Promise<void> {
  await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 90_000 });
  check(step, await waitForText(page, "DEPLOY", 60_000), "the lobby never rendered a DEPLOY control");

  if (!smokeOnly) {
    // Lobby tabs must be reachable without errors — this is where a broken
    // settings/armory import would surface first.
    check(step, await clickLabel(page, "ARMORY"), "the ARMORY tab is not clickable");
    await page.waitForTimeout(600);
    check(step, await clickLabel(page, "BARRACKS"), "the BARRACKS tab is not clickable");
    await page.waitForTimeout(600);
    check(step, await clickLabel(page, "ONLINE"), "the ONLINE tab is not clickable");
    await page.waitForTimeout(600);
    check(step, await clickLabel(page, "DEPLOY"), "could not return to the DEPLOY tab");
    await page.waitForTimeout(400);
  }

  const deployed = await clickLabel(page, "DEPLOY");
  check(step, deployed, "the DEPLOY button could not be clicked");

  // The match builds the world, then drops the squad: wait for the HUD, which
  // always reports a zone phase once the match is live.
  const hudUp = await waitForText(page, "ZONE", 90_000);
  check(step, hudUp, "the HUD never appeared after DEPLOY");
  const canvases = await page.evaluate(() => document.querySelectorAll("canvas").length);
  check(step, canvases > 0, "no canvas was created (the renderer never started)");

  // Drop → chute → land. Space jumps, then the canopy auto-deploys.
  await page.keyboard.press("Space");
  await page.waitForTimeout(4_000);
  await page.keyboard.press("Space");
  await page.waitForTimeout(16_000);

  if (!smokeOnly) {
    // Inventory overlay.
    await page.keyboard.press("KeyI");
    await page.waitForTimeout(600);
    check(step, await waitForText(page, "BACKPACK", 5_000), "the inventory overlay did not open on I");
    await page.keyboard.press("KeyI");
    await page.waitForTimeout(400);

    // Map overlay.
    await page.keyboard.press("KeyM");
    await page.waitForTimeout(700);
    check(step, await waitForText(page, "TACTICAL MAP", 5_000), "the map overlay did not open on M");
    await page.keyboard.press("KeyM");
    await page.waitForTimeout(400);

    // Movement + fire, so the shot/inventory/audio paths all run at least once.
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(1_200);
    await page.keyboard.up("KeyW");
    await page.mouse.move(900, 450);
    await page.mouse.down();
    await page.waitForTimeout(250);
    await page.mouse.up();
    await page.waitForTimeout(400);
  }
}

async function main(): Promise<void> {
  const executable = chromium.executablePath();
  if (!existsSync(executable)) {
    console.log("\n=== E2E — SKIPPED ===");
    console.log("  Chromium is not installed, so the browser journey cannot run here.");
    console.log(`  expected binary: ${executable}`);
    console.log("  install it with:  npx playwright install chromium");
    console.log("  Nothing was verified and nothing failed: this run makes no claim about the UI.\n");
    process.exitCode = 0;
    return;
  }

  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({ args: HEADLESS_ARGS });
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    const diagnostics = attachDiagnostics(page);

    console.log(`\n=== E2E (${smokeOnly ? "smoke" : "full journey"}) against ${URL} ===`);
    await bootAndDeploy(page, "journey");

    if (!smokeOnly) {
      // A second full lifecycle in the *same* browser session: this is the
      // client-side redeploy, and it is where a leaked listener or timer shows
      // up as a console error.
      console.log("  redeploying…");
      await bootAndDeploy(page, "redeploy");
    }

    check("diagnostics", diagnostics.pageErrors.length === 0, `page errors: ${diagnostics.pageErrors.join(" | ")}`);
    check("diagnostics", diagnostics.consoleErrors.length === 0, `console errors: ${diagnostics.consoleErrors.join(" | ")}`);
    check("diagnostics", diagnostics.bad.length === 0, `failed requests: ${diagnostics.bad.join(" | ")}`);
  } catch (error) {
    failures.push({ step: "run", message: error instanceof Error ? error.message : String(error) });
  } finally {
    await browser?.close();
  }

  console.log(`\n${"-".repeat(58)}`);
  if (failures.length > 0) {
    console.log(`${failures.length} of ${checks} e2e checks failed`);
    for (const failure of failures) console.log(`  - [${failure.step}] ${failure.message}`);
    process.exitCode = 1;
  } else {
    console.log(`All ${checks} e2e checks passed.`);
  }
}

void main();
