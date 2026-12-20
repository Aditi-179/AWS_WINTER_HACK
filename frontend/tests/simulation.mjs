import assert from "node:assert/strict";
import { chromium } from "../.checks/node_modules/playwright-core/index.mjs";

const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL ?? "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
if (process.env.TEST_API_PORT) {
  await page.route("**/127.0.0.1:*/**", route => {
    const url = new URL(route.request().url());
    url.port = process.env.TEST_API_PORT;
    return route.continue({ url: url.href });
  });
}
page.setDefaultTimeout(25000);
const button = name => page.getByRole("button", { name, exact: true }).last();
const click = name => button(name).click();
async function review() {
  await button("Allow swap").or(button("Approve Plan")).first().waitFor();
  if (await button("Allow swap").isVisible()) await click("Allow swap");
  await page.getByText("Rules verified", { exact: true }).waitFor();
  console.log(await page.locator(".verification-strip").innerText());
}
async function save(version) {
  await click("Approve Plan");
  await click("Confirm & Save");
  await page.getByText("Version " + version + " saved in this browser.").waitFor();
}
try {
  await page.goto((process.env.TEST_URL ?? "http://localhost:3000") + "/events");
  await click("Create Event");
  await page.locator("[name=name]").fill("Winter wedding");
  await click("Create Event");
  await click("Simulation");
  await click("Set up seating");
  await click("Create seating draft");
  await page.locator("[type=file]").setInputFiles("../Baithak-Demo/Average.csv");
  await click("Confirm import to draft");
  await click("Check Feasibility");
  await click("Generate Seating");
  await review();
  await save(1);
  await click("Simulation");
  await click("Heater failure");
  assert.equal(await page.getByLabel("Heater H1").inputValue(), "0");
  await page.screenshot({ path: ".checks/weather.png", fullPage: true });
  await page.getByRole("button", { name: /^T1,/ }).click();
  await page.getByText("Why this seat?").first().click();
  assert.ok(await page.locator(".seat-evidence[open] p").count());
  await page.locator(".seat-evidence[open] select").selectOption("T2");
  await page.locator(".seat-evidence[open] [role=status]").waitFor();
  await click("Close table inspector");
  await click("3D View");
  await page.getByLabel("Fly to table").selectOption("T1");
  await page.getByText("Why this seat?").first().waitFor();
  await click("Close table inspector");
  await click("2D View");
  await click("Run simulation");
  await review();
  console.log(await page.locator(".scenario-result").innerText());
  await click("Show approved");
  assert.ok(await button("Approve Plan").isDisabled());
  await click("Show proposed");
  await click("Deny / Discard");
  await click("Simulation");
  assert.equal(await page.getByLabel("Heater H1").inputValue(), "100");
  await click("Open door");
  const exposed = Number((await page.locator(".scenario-impact p b").first().innerText()).split("→")[1]);
  await page.setViewportSize({ width: 390, height: 850 });
  await page.screenshot({ path: ".checks/weather-mobile.png", fullPage: true });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await click("Run simulation");
  await review();
  console.log(await page.locator(".scenario-result").innerText());
  const remaining = Number((await page.locator(".scenario-result span").first().innerText()).split("→")[1]);
  assert.ok(remaining < exposed, "Weather repair should reduce draught exposure in the demo");
  await save(2);
  await page.reload();
  await page.locator(".paper").first().click();
  await click("Simulation");
  assert.equal(await page.getByLabel("Door D1").inputValue(), "200");
  await click("Late family");
  await page.getByLabel("Wheelchair users", { exact: true }).fill("6");
  assert.ok(await button("Run simulation").isDisabled());
  await page.getByLabel("Wheelchair users", { exact: true }).fill("1");
  await page.getByLabel("Family name", { exact: true }).fill("Kumar");
  await click("Run simulation");
  await review();
  assert.match(await page.locator(".scenario-result").innerText(), /Kumar/);
  assert.match(await page.locator(".plan-summary").innerText(), /405/);
  await click("Deny / Discard");
} catch (error) {
  console.error((await page.locator("body").innerText()).slice(0, 700));
  throw error;
} finally {
  await browser.close();
}
