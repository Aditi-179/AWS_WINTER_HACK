import assert from "node:assert/strict";
import { chromium } from "../.checks/node_modules/playwright-core/index.mjs";

const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL ?? "chrome",
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(20000);
  const click = name => page.getByRole("button", { name, exact: true }).last().click();
  await page.goto((process.env.TEST_URL ?? "http://localhost:3000") + "/events");
  await click("Create Event");
  await page.locator("[name=name]").fill("Winter reception");
  await click("Create Event");
  await click("Create seating draft");
  await page.locator("[type=file]").setInputFiles({
    name: "pins.csv",
    mimeType: "text/csv",
    buffer: Buffer.from([
      "guest_id,name,family_id,is_pinned,current_table_id,avoid_guest_ids,is_elderly,prefers_warmth",
      "A,Asha,F1,true,T1,B,true,true",
      "B,Dev,F2,true,T1,,false,false",
    ].join("\n")),
  });
  await click("Confirm import to draft");
  await click("Check Feasibility");
  const choices = page.getByRole("button", { name: /Preview moving .* from T1 to T\d+/ });
  await choices.first().waitFor();
  assert.equal(await choices.count(), 2);
  const choice = choices.filter({hasText: "Dev"});
  const destination = (await choice.innerText()).match(/from T1 to (T\d+)/)[1];
  const retry = page.waitForRequest(r => r.url().endsWith("/seating/solve") && r.method() === "POST");
  await choice.click();
  assert.deepEqual((await retry).postDataJSON().structured_delta.pin_guests, [{guest_id: "B", table_id: destination}]);
  await page.getByRole("button", { name: /Allow swap|2D View/ }).first().waitFor();
  if (await page.getByRole("button", { name: "Allow swap" }).isVisible()) await click("Allow swap");
  await click("2D View");
  await page.getByText(/warmth requests met for older guests/).waitFor();
  await click("Approve Plan");
  await click("Confirm & Save");
  await page.getByText("Version 1 saved in this browser.").waitFor();
  await page.reload();
  await click("View Approved Plan");
  await click("2D View");
  await page.getByText("Plan details & changes").click();
  console.log("Verified recovery, approval and reload passed");
} catch (error) {
  console.error((await browser.contexts()[0].pages()[0].locator("body").innerText()).slice(0, 1000));
  throw error;
} finally {
  await browser.close();
}
