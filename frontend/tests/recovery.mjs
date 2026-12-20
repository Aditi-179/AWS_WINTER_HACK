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
  await click("Find alternatives");
  const choices = page.getByRole("button", { name: /Preview releasing pins for/ });
  await choices.first().waitFor();
  assert.equal(await choices.count(), 2);
  await choices.filter({hasText: "Dev"}).click();
  await page.getByRole("button", { name: /Allow swap|2D View/ }).first().waitFor();
  if (await page.getByRole("button", { name: "Allow swap" }).isVisible()) await click("Allow swap");
  await click("2D View");
  await page.getByText(/warmth requests met for older guests/).waitFor();
  await click("Approve Plan");
  await page.getByText("This version removes the table pins for B.").waitFor();
  await click("Confirm & Save");
  await page.getByText("Version 1 saved in this browser.").waitFor();
  await page.reload();
  await page.locator(".paper").first().click();
  await click("View Approved Plan");
  await click("2D View");
  await page.getByText("Plan details & changes").click();
  await page.getByText(/Released pins for B/).waitFor();
  console.log("Verified recovery, approval and reload passed");
} catch (error) {
  console.error((await browser.contexts()[0].pages()[0].locator("body").innerText()).slice(0, 1000));
  throw error;
} finally {
  await browser.close();
}
