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
 assert.equal(await count.inputValue(),"4");
 await p.getByText(/8 additional tables in reserve/).waitFor();
 const check=button("Check Feasibility"), generate=button("Generate Seating");
 assert.equal(await check.getAttribute("class"),"primary");
 await check.click();
 assert.equal(await generate.getAttribute("class"),"primary");
 await count.fill("100");
 await count.blur();
 assert.ok(await generate.isDisabled());
 await button("Keep 4 tables").click();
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
 // A fresh draft uses the selected table size and the confirmed roster.
 await p.setViewportSize({width:1366,height:850});
 p.once("dialog",dialog=>dialog.accept());
 await button("My Events").click();
 await button("Create Event").click();
 await p.locator("[name=name]").fill("Accessible banquet");
 await button("Create Event").click();
 await button("Create seating draft").click();
 await size.fill("5");
 const requirements = {
   name:"roster.csv",mimeType:"text/csv",
   buffer:Buffer.from("guest_id,name,family_id,needs_wheelchair\n"+
     Array.from({length:45},(_,i)=>`G${i},Guest ${i},F${i},${i<5}`).join("\n")),
 };
 await upload.setInputFiles(requirements);
 await button("Confirm import to draft").waitFor();
 assert.equal(await p.locator('#roster input[type=checkbox]').count(),0);
 assert.equal(await count.inputValue(),"44");
 await button("Cancel import").click();
 assert.equal(await count.inputValue(),"44");
 // Keep existing aisle positions by default when a companion has a table pin.
 await upload.setInputFiles({
   ...csv,buffer:Buffer.from("guest_id,name,family_id,needs_wheelchair,caregiver_ids,is_pinned,current_table_id\nG1,Ria,F1,true,G2,,\nG2,Jay,F1,,,true,T10"),
 });
 await button("Confirm import to draft").click();
 assert.equal(await count.inputValue(),"44");
 await upload.setInputFiles(requirements);
 await button("Confirm import to draft").click();
 await p.getByText("5 wheelchair spaces proposed",{exact:true}).waitFor();
 assert.equal(await count.inputValue(),"10");
 assert.equal(await size.inputValue(),"5");
 await p.getByText("50 seat units",{exact:true}).waitFor();
 const wheelchairInputs=p.locator('#hall input[aria-label$="max_wheelchairs"]');
 const positions=()=>wheelchairInputs.evaluateAll(inputs=>inputs.reduce((n,x)=>n+Number(x.value),0));
 assert.equal(await wheelchairInputs.count(),10);
 assert.equal(await positions(),5);
 await check.click();
 await generate.click();
 await p.getByRole("dialog").getByText(/Confirm step-free access/).waitFor();
 await p.getByRole("dialog").getByRole("button",{name:"Cancel"}).click();
 await button("Restore venue settings").click();
 assert.equal(await positions(),2);
 assert.ok(await generate.isDisabled());
 await p.getByText(/Imported .*roster.csv/).waitFor();
 await count.fill("20");
 await count.blur();
 await p.getByText("100 seat units",{exact:true}).waitFor();
 await upload.setInputFiles("../Baithak-Demo/Best.csv");
 await button("Confirm import to draft").waitFor();
 assert.equal(await p.locator('#roster input[type=checkbox]').count(),0);
 assert.equal(await count.inputValue(),"20");
 await button("Confirm import to draft").click();
 assert.equal(await count.inputValue(),"16");
 await p.getByText("80 seat units",{exact:true}).waitFor();
 await p.getByText(/4 additional tables in reserve/).waitFor();
 await upload.setInputFiles({...csv, name:"extra.csv"});
 await p.getByRole("combobox",{name:"Import mode"}).selectOption("merge");
 await button("Confirm import to draft").click();
 assert.equal(await count.inputValue(),"17");
 await p.getByText(/3 additional tables in reserve/).waitFor();
 console.log("Hall workflow passed")
}finally{await browser.close()}
