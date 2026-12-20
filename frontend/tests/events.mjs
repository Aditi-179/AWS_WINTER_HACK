import { chromium } from "../.checks/node_modules/playwright-core/index.mjs";
import fs from "node:fs";
(async () => {
  const b = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--enable-unsafe-swiftshader"],
  });
  const context = await b.newContext({
    viewport: { width: 1366, height: 850 },
  });
  if (process.env.TEST_API_PORT) {
    await context.route("**/127.0.0.1:8000/**", (route) =>
      route.continue({
        url: route
          .request()
          .url()
          .replace(":8000", ":" + process.env.TEST_API_PORT),
      }),
    );
  }
  const p = await context.newPage();
  context.setDefaultTimeout(30000);
  const click = (name) =>
    p.getByRole("button", { name, exact: true }).last().click();
  const snap = async (name) => {
    await p.addStyleTag({ content: "nextjs-portal{display:none}" });
    fs.mkdirSync("../docs/screens", { recursive: true });
    await p.screenshot({
      path: "../docs/screens/" + name + ".png",
      fullPage: true,
    });
  };
  try {
    await p.goto("http://localhost:3000", { timeout: 60000 });
    await p.getByRole("link", {name: "Get started", exact: true}).click();
    await click("Create Event");
    await p.locator("[name=name]").fill("Asha & Ravi");
    await p.locator("[name=venue]").fill("Rose Garden");
    await click("Create Event");
    await click("Create seating draft");
    const csv =
      "guest_id,name,family_id,needs_wheelchair,spouse_ids,guardian_ids,caregiver_ids,side,branch\nG001,Asha Rao,F01,false,G002,,,bride,maternal\nG002,Ravi Rao,F01,false,G001,,,bride,maternal\nG003,Tara Rao,F01,false,,G001,,bride,maternal\nG004,Leela Rao,F01,true,,,G002,bride,maternal";
    async function upload(data) {
      await p.locator("[type=file]").setInputFiles({
        name: "list.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(data),
      });
      await p.getByText("Import review").waitFor();
    }
    await upload(csv.replace(",,G001,", ",,G999,"));
    await click("Confirm import to draft");
    await click("Check Feasibility");
    await snap("feasibility");
    await upload(csv);
    await snap("import");
    await click("Confirm import to draft");
    await click("Check Feasibility");
    await click("Generate Seating");
    await click("Allow swap");
    await click("2D View");
    await snap("simulation");
    await click("Approve Plan");
    await snap("approval");
    await click("Back to Simulation");
    await click("Approve Plan");
    await click("Confirm & Save");
    await p.getByText("Version 1 saved in this browser.").waitFor();
    await p.reload();
    await p.getByText("Approved v1").waitFor();
    await snap("events");
    await p.locator(".paper").first().click();
    await click("Use previous");
    await click("Check Feasibility");
    await click("Generate Seating");
    await click("Deny / Discard");
    await p.getByText(/Proposal discarded/).waitFor();

    const stored = async () =>
      p.evaluate(async () => {
        const db = await new Promise((resolve) => {
          const r = indexedDB.open("baithak-events");
          r.onsuccess = () => resolve(r.result);
        });
        const r = db.transaction("plans").objectStore("plans").getAll();
        return new Promise((resolve) => {
          r.onsuccess = () => resolve(r.result);
        });
      });
    const [plan] = await stored();
    const seats = plan.guests.map((g) => g.current_table_id);
    if (
      seats[0] !== seats[2] ||
      seats[1] !== seats[3] ||
      plan.guests.reduce((a, g) => a + g.seat_units, 0) !== 5
    )
      throw Error("Bad seating");
    const other = await p.context().newPage();
    await other.goto("http://localhost:3000/events");
    await other.locator(".paper").click();
    await other
      .getByRole("button", { name: "Use previous", exact: true })
      .click();
    await click("Use previous");
    await click("Check Feasibility");
    await click("Generate Seating");
    await click("Approve Plan");
    await p.evaluate(() => {
      const original = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function () {
        IDBObjectStore.prototype.add = original;
        throw Error("Quota failure");
      };
    });
    await click("Confirm & Save");
    await click("Retry Save");
    await p.getByText("Version 2 saved in this browser.").waitFor();

    for (const name of [
      "Check Feasibility",
      "Generate Seating",
      "Approve Plan",
      "Confirm & Save",
    ])
      await other.getByRole("button", { name, exact: true }).click();
    await other.getByText(/newer plan was approved/).waitFor();
    if ((await stored()).length !== 2) throw Error("Stale overwrite");
    await other.close();
    await p.evaluate(async (plan) => {
      localStorage.setItem(
        "baithak_v1_event_state",
        JSON.stringify({ ...plan, event_id: "legacy", version: 7 }),
      );
      const req = indexedDB.open("baithak-events");
      await new Promise((resolve) => {
        req.onsuccess = () => {
          let t = req.result.transaction("meta", "readwrite");
          t.objectStore("meta").delete("legacy");
          t.oncomplete = () => resolve();
        };
      });
    }, plan);
    await p.reload();
    await p.getByText("Approved v7").waitFor();
    await p.reload();
    await p.getByText("Approved v7").waitFor();
    if ((await stored()).length !== 3) throw Error("Repeated migration");
    await p.getByText("Approved v7").click();
    await click("Use previous");
    await click("Check Feasibility");
    await p.route(
      "**/seating/solve",
      (route) =>
        route.fulfill({
          status: 503,
          headers: { "Access-Control-Allow-Origin": "*" },
          json: { detail: "Search timed out" },
        }),
      { times: 1 },
    );
    await click("Generate Seating");
    await p.getByText(/Search timed out/).waitFor();
    await click("Try again");
    await click("Show approved");
    await click("Show proposed");
    await click("Approve Plan");
    await click("Confirm & Save");
    await p.getByText("Version 8 saved in this browser.").waitFor();
    const after = await stored();
    if (
      after.length !== 4 ||
      after.filter((x) => x.event_id === plan.event_id).length !== 2
    )
      throw Error("Event isolation");
    await click("My Events");
    await p.getByText("Approved v8").waitFor();
    await click("Create Event");
    await p.locator("[name=name]").fill("Chair swaps");
    await click("Create Event");
    await p.locator("input[name=count]").fill("22");
    await click("Create seating draft");
    const roster = (n) =>
      "guest_id,name,family_id,needs_wheelchair\n" +
      Array.from(
        { length: 20 },
        (_, i) => `G${i},Guest ${i},F${Math.floor(i / 4)},${i < n}`,
      ).join("\n");
    async function generate(n) {
      await upload(roster(n));
      await click("Confirm import to draft");
      await click("Check Feasibility");
      await click("Generate Seating");
    }
    await generate(2);
    await p.getByText(/Replace 3 unused wheelchair spaces/).waitFor();
    await p.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await p.getByText(/Swap cancelled/).waitFor();
    await generate(7);
    await p.getByText(/Remove 4 regular chairs/).waitFor();
    await click("Allow swap");
    await click("Approve Plan");
    await click("Confirm & Save");
    await p.getByText("Version 1 saved in this browser.").waitFor();
    const expanded = (await stored()).find(
      (x) => x.event_id !== plan.event_id && x.event_id !== "legacy",
    );
    if (expanded.tables.reduce((sum, t) => sum + t.max_wheelchairs, 0) !== 7)
      throw Error("Missing swaps");
    await click("Use previous");
    await generate(2);
    await p.getByText(/Replace 5 unused wheelchair spaces/).waitFor();
    await click("Allow swap");
    await click("Deny / Discard");
    await click("My Events");
    await p.getByText("Approved v8").waitFor();
    await p.setViewportSize({ width: 390, height: 844 });
    if (await p.evaluate(() => document.documentElement.scrollWidth > 390))
      throw Error("Mobile overflow");
    console.log("PASS");
  } catch (e) {
    console.error(e.message.slice(0, 400));
    process.exitCode = 1;
  } finally {
    await b.close();
  }
})();
