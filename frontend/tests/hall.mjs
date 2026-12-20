import { chromium } from "../.checks/node_modules/playwright-core/index.mjs";
import assert from "node:assert/strict";
const browser=await chromium.launch({channel:"chrome"});
try{
 const p=await browser.newPage({viewport:{width:1366,height:800}});
 p.setDefaultTimeout(10000);
 await p.goto("http://localhost:3000/events#hall");
 const button=name=>p.getByRole("button",{name,exact:true}).last();
 await button("Create Event").click();
 await p.locator("[name=name]").fill("Asha & Ravi");
 await button("Create Event").click();
 await button("Create seating draft").click();
 const count=p.locator("#hall [name=count]");
 const size=p.locator(".hall-fields input").last();
 await size.fill("8");
 await count.fill("12");
 await count.press("Tab");
 await p.getByText("96 seat units",{exact:true}).waitFor();
 const upload=p.locator("[type=file]");
 const csv={name:"Sharma family.csv",mimeType:"text/csv",buffer:Buffer.from("guest_id,name,family_id\nG1,Ria,F1\nG2,Jay,F1")};
 await upload.setInputFiles(csv);
 await button("Confirm import to draft").click();
 await p.getByText(/Imported .*Sharma family.csv/).waitFor();
 const check=button("Check Feasibility"), generate=button("Generate Seating");
 assert.equal(await check.getAttribute("class"),"primary");
 await check.click();
 assert.equal(await generate.getAttribute("class"),"primary");
 await count.fill("100");
 await count.blur();
 assert.ok(await generate.isDisabled());
 await button("Keep 12 tables").click();
 await upload.setInputFiles({...csv,name:"bad.csv",buffer:Buffer.from("name\nRia")});
 await button("Cancel import").click();
 await p.route("**/init?layout_only=true*",async route=>{
   await new Promise(resolve=>setTimeout(resolve,500));
   await route.continue();
 });
 await count.fill("20");
 await p.getByText("160 seat units",{exact:true}).waitFor();
 // A single click from the count input should wait for the rebuilt hall.
 await check.click();
 await button("Feasibility checked").waitFor();
 assert.ok(await generate.isEnabled());
 await size.fill("9");
 assert.ok(await generate.isDisabled());
 await p.getByText("180 seat units",{exact:true}).waitFor();
 await p.getByText(/Imported .*Sharma family.csv/).waitFor();
 await p.addStyleTag({content:"nextjs-portal{display:none}"});
 await p.screenshot({path:".checks/hall.png",fullPage:true});
 await p.setViewportSize({width:390,height:844});
 await check.click();
 await p.screenshot({path:".checks/mobile.png",fullPage:true});
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=390));
 assert.ok(await generate.isEnabled());
 console.log("Hall workflow passed")
}finally{await browser.close()}
