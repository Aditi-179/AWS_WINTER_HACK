import assert from "node:assert/strict";
import { chromium } from "../.checks/node_modules/playwright-core/index.mjs";

const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL ?? "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
page.setDefaultTimeout(30000);
if (process.env.TEST_API_PORT) {
  await page.route("**/127.0.0.1:8000/**", route => {
    const url = new URL(route.request().url());
    url.port = process.env.TEST_API_PORT;
    return route.continue({ url: url.href });
  });
}
const button = name => page.getByRole("button", { name, exact: true }).last();
const click = name => button(name).click();
const summary = page.locator(".plan-summary");
const tables = page.getByRole("button", { name: /^T\d+, / });
async function preview() {
  await button("Allow swap").or(button("Approve Plan")).first().waitFor();
  if (await button("Allow swap").isVisible()) await click("Allow swap");
  await button("Approve Plan").waitFor();
  await click("2D View");
}
async function save(version) {
  await click("Confirm & Save");
  await page.getByText("Version " + version + " saved in this browser.").waitFor();
}
try {
  await page.goto((process.env.TEST_URL ?? "http://localhost:3000") + "/events");
  await click("Create Event");
  await page.locator("[name=name]").fill("Reserve tables");
  await click("Create Event");
  await page.locator("[name=count]").fill("20");
  await click("Create seating draft");
  await page.locator(".hall-fields input").last().fill("5");
  const rows = Array.from({ length: 80 }, (_, i) =>
    `G${i + 1},Guest ${i + 1},F${Math.floor(i / 5)},true,T${1 + Math.floor(i / 5)}`);
  await page.locator("[type=file]").setInputFiles({
    name: "roster.csv", mimeType: "text/csv",
    buffer: Buffer.from(["guest_id,name,family_id,is_pinned,current_table_id", ...rows].join("\n")),
  });
  await click("Confirm import to draft");
  await click("Check Feasibility");
  await click("Generate Seating");
  await preview();
  assert.match(await summary.innerText(), /16\/20 tables in use/);
  assert.equal(await tables.count(), 16);
  assert.equal(await page.getByRole("button", { name: /^T(17|18|19|20),/ }).count(), 0);
  await page.getByText("Plan details & changes", { exact: true }).click();
  await page.getByText("T17, T18, T19, T20", { exact: true }).waitFor();
  await page.getByText("Plan details & changes", { exact: true }).click();
  const request = page.waitForRequest("**/seating/export");
  const download = page.waitForEvent("download");
  await click("Download guest list");
  assert.equal((await request).postDataJSON().tables.length, 16);
  assert.equal(await (await download).failure(), null);
  await click("3D View");
  const choices = page.getByLabel("Fly to table").locator("option[value^=T]");
  await choices.first().waitFor({ state: "attached" });
  assert.equal(await choices.count(), 16);
  await click("Approve Plan");
  await save(1);
  await page.reload();
  await page.getByText(/16 of 20 tables in use/).waitFor();
  await click("Simulation");
  await click("Late family");
  const total = page.getByLabel("Total guests", { exact: true });
  await page.getByLabel("Wheelchair users", { exact: true }).fill("0");
  await page.getByLabel("Older guests", { exact: true }).fill("0");
  await total.fill("21");
  await page.getByText(/Over the hall limit/).waitFor();
  await click("Run simulation");
  await page.getByText("The hall needs more seats.", { exact: true }).waitFor();
  await total.fill("1");
  await page.getByText(/More tables needed/).waitFor();
  await click("Run simulation");
  await preview();
  assert.equal(await tables.count(), 17);
  assert.match(await summary.innerText(), /17\/20 tables in use/);
  await click("Show approved");
  await click("2D View");
  assert.equal(await tables.count(), 16);
  await click("Show proposed");
  await click("Approve Plan");
  await page.getByRole("dialog").getByText(/Set up T(17|18|19|20)/).waitFor();
  await save(2);
  await page.getByText(/17 of 20 tables in use/).waitFor();
  await click("Families & relationships");
  await page.getByLabel("Action", { exact: true }).selectOption("cancel");
  const guest = page.getByRole("combobox", { name: "Guest", exact: true });
  const arrival = await guest.locator("option").filter({ hasText: "Verma" }).getAttribute("value");
  await guest.selectOption(arrival);
  await page.locator("dialog[open] form button[type=submit]").click();
  await preview();
  assert.equal(await tables.count(), 16);
  await click("Approve Plan");
  await page.getByRole("dialog").getByText(/Clear T(17|18|19|20)/).waitFor();
  await save(3);
  await page.getByText(/16 of 20 tables in use/).waitFor();
  console.log("Verified reserve tables, export, limit, arrival, comparison and cancellation");
} catch (e) {
  console.error((await page.locator("body").innerText()).slice(0, 1350));
  throw e;
} finally {
  await browser.close();
}
