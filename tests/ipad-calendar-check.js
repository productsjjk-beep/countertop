/* iPad month and week panes use requested ranges, preserve navigation and keep
   dense day cells readable. Run with: node tests/ipad-calendar-check.js */
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { runSuite, makeDataDir, startServer, until } = require("./pw-helper");

async function main(){
  await runSuite("ipad-calendar", async ({openContext, watchErrors, onCleanup}) => {
    const data = makeDataDir("ipad-calendar", {setup(dir, cfg){
      const main = cfg.modules.pages.settings.items.find(page => page.id === "main");
      cfg.modules.tiles.settings.items = [
        {id:"ipad_month", type:"ipad-month", settings:{cals:["family"], meals:"meals-test", weather:true}},
        {id:"ipad_week", type:"ipad-week", settings:{cals:["family"], meals:"meals-test", style:"Day columns", weather:true}}
      ];
      main.slots = [{id:"month", mod:"ipad_month", x:0, y:0, w:30, h:20}, {id:"week", mod:"ipad_week", x:31, y:0, w:17, h:20}];
      const sources = JSON.parse(fs.readFileSync(path.join(dir, "sources.json"), "utf8"));
      sources.recipes = [{id:"meals-test", name:"Meals", service:"KolbHub Meals"}];
      fs.writeFileSync(path.join(dir, "sources.json"), JSON.stringify(sources));
    }});
    onCleanup(() => fs.rmSync(data, {recursive:true, force:true}));
    const server = await startServer(data); onCleanup(() => server.stop());
    const context = await openContext({base:server.base, viewport:{width:1366,height:1024}, hasTouch:true, label:"ipad-calendar"});
    const events = [
      {summary:"All day", start:"2026-11-25", end:"2026-11-26", allDay:true, cal:"family", color:"#7cb7ff"},
      {summary:"Spans days", start:"2026-11-24", end:"2026-11-27", allDay:true, cal:"family", color:"#f4a259"},
      {summary:"One", start:"2026-11-25T09:00:00", end:"2026-11-25T09:30:00", allDay:false, cal:"family", color:"#7cb7ff", description:"A detail", location:"A place"},
      {summary:"Two", start:"2026-11-25T10:00:00", end:"2026-11-25T10:30:00", allDay:false, cal:"family", color:"#7cb7ff"},
      {summary:"Three", start:"2026-11-25T11:00:00", end:"2026-11-25T11:30:00", allDay:false, cal:"family", color:"#7cb7ff"},
      {summary:"Four", start:"2026-11-25T12:00:00", end:"2026-11-25T12:30:00", allDay:false, cal:"family", color:"#7cb7ff"}
    ];
    await context.route(server.base + "/events*", route => route.fulfill({json:{events}}));
    const mealRanges = [], fixtureDinner = {recipe_id:"r1", recipe_version_id:"v1", name:"Dinner", servings:4};
    await context.route(server.base + "/meal-plan*", route => {
      const q = new URL(route.request().url()).searchParams, start = q.get("start"), days = Number(q.get("days"));
      const end = new Date(Date.parse(start) + days * 86400000).toISOString().slice(0, 10);
      mealRanges.push([start, days]);
      const dates = ["2026-11-25", "2026-12-03"].filter(date => start <= date && date < end);
      return days <= 31 ? route.fulfill({json:{days:dates.map(date => ({date, dinner:fixtureDinner}))}}) : route.fulfill({status:400, json:{error:"Range too long"}});
    });
    await context.route(server.base + "/meal-recipe*", route => route.fulfill({json:{recipe:{id:"r1", recipe_version_id:"v1", name:"Dinner", servings:4, ingredients:[], instructions:["Step"]}}}));
    const page = await context.newPage(), errors = []; watchErrors(page, errors);
    await page.addInitScript(() => {
      if (!localStorage.getItem("countertop.ipad-calendar.ipad_month.month")) localStorage.setItem("countertop.ipad-calendar.ipad_month.month", JSON.stringify({month:"2026-11-01", selected:"2026-11-25"}));
      if (!localStorage.getItem("countertop.ipad-calendar.ipad_week.week")) localStorage.setItem("countertop.ipad-calendar.ipad_week.week", JSON.stringify({start:"2026-11-23"}));
    });
    await page.goto(server.base + "/dash/content", {waitUntil:"load"});
    await until(() => page.locator(".m-ipcal-month .ipcal-day").count().then(count => count === 42), "six-row month grid");
    assert.equal(await page.locator(".m-ipcal-week .ipcal-week-day").count(), 7, "week has seven wall days");
    assert.ok(await page.locator(".m-ipcal-month .ipcal-more").count(), "dense day gives an overflow count");
    await page.locator(".m-ipcal-month [data-ipcal-day='2026-12-03']").getByText("🍽 Dinner").waitFor();
    assert.ok(mealRanges.some(([, days]) => days === 31) && mealRanges.some(([, days]) => days === 11));
    await page.locator(".m-ipcal-month [data-ipcal-day='2026-11-25']").click();
    await until(() => page.locator(".m-ipcal-month .ipcal-detail-row").count().then(count => count >= 4), "selected day details");
    assert.match(await page.locator(".m-ipcal-month .ipcal-day-detail").innerText(), /A place/, "event location is shown in details");
    await page.locator(".m-ipcal-month [data-ipcal-detail='next']").click();
    assert.match(await page.locator(".m-ipcal-month .ipcal-day-detail h4").innerText(), /26/, "day detail moves to the next wall date");
    await page.locator(".m-ipcal-month [data-ipcal-detail='prev']").click();
    await page.locator(".m-ipcal-month [data-ipcal-meal]").click();
    await until(() => page.locator("#kolbhub-cooking .khc-overview").count().then(Boolean), "approved dinner recipe snapshot");
    await page.locator("#kolbhub-cooking [data-khc='exit']").click();
    await page.locator(".m-ipcal-month [data-ipcal-detail='back']").click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("countertop.ipad-calendar.ipad_month.month")).selected), "2026-11-25", "selected wall date persists");
    await page.locator(".m-ipcal-month [data-ipcal-nav='next']").click();
    assert.notEqual(await page.locator(".m-ipcal-month .ipcal-bar b").innerText(), "November 2026", "month navigation changes the viewed month");
    await page.reload({waitUntil:"load"});
    assert.notEqual(await page.locator(".m-ipcal-month .ipcal-bar b").innerText(), "November 2026", "month navigation survives reload");
    await page.locator(".m-ipcal-week [data-ipcal-week-nav='next']").click();
    const before = await page.locator(".m-ipcal-week .ipcal-bar b").innerText();
    await page.reload({waitUntil:"load"});
    assert.equal(await page.locator(".m-ipcal-week .ipcal-bar b").innerText(), before, "week navigation survives reload");
    assert.deepEqual(errors, []);
    await context.close();
    console.log("✓ iPad calendars render six-week month, details, overflow and persisted navigation");
  });
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
