import { chromium } from "playwright";

const URL = process.env.SMOKE_URL || "http://localhost:3000";
const errors = [];
const logs = [];

const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--disable-dev-shm-usage",
  ],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on("pageerror", (e) => errors.push("PAGEERROR: " + e.message));
page.on("console", (m) => {
  if (m.type() === "error") errors.push("CONSOLE: " + m.text());
  else logs.push(m.type() + ": " + m.text());
});

const shot = (name) => page.screenshot({ path: `/tmp/shot-${name}.png` });

try {
  await page.goto(URL, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(6500); // world build + menu orbit
  await shot("01-lobby");

  // deploy squad
  const deployBtn = page.locator("text=DEPLOY");
  await deployBtn.click();
  await page.waitForTimeout(2500);
  await shot("02-infil");

  // jump
  await page.keyboard.press("Space");
  await page.waitForTimeout(2500);
  await shot("03-freefall");

  // wait for chute + landing (auto deploy at 120m)
  await page.waitForTimeout(9000);
  await shot("04-chute");
  await page.waitForTimeout(14000);
  await shot("05-landed");

  // move + look + shoot a bit
  await page.mouse.move(800, 450);
  await page.mouse.down();
  await page.waitForTimeout(300);
  await page.mouse.up();
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(2500);
  await page.keyboard.up("KeyW");
  await shot("06-combat");

  // open map
  await page.keyboard.press("KeyM");
  await page.waitForTimeout(900);
  await shot("07-map");
  await page.keyboard.press("KeyM");

  // wait into zone shrink for a while
  await page.waitForTimeout(12000);
  await shot("08-midgame");

  // report game phase from HUD text
  const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 2000));
  console.log("=== BODY TEXT (truncated) ===");
  console.log(bodyText);
} catch (e) {
  errors.push("SCRIPT: " + e.message);
}

console.log("\n=== ERRORS (" + errors.length + ") ===");
for (const e of errors.slice(0, 30)) console.log(e);
console.log("\n=== LOGS (last 10) ===");
for (const l of logs.slice(-10)) console.log(l);

await browser.close();
process.exit(errors.length > 0 ? 1 : 0);
