/* Run with Playwright. Set COUNTERTOP_TEST_WEBKIT=1 to exercise the same profile in WebKit. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium, webkit } = require("playwright");
const { makeDataDir, startServer, touchSession } = require("./pw-helper");

async function main(){
  const engine = process.env.COUNTERTOP_TEST_WEBKIT ? webkit : chromium;
  const data = makeDataDir("ipad", {setup(_directory, config){
    config.schema = 5;
    config.modules.ipad = {on:true, settings:{night:true, nightStart:22, nightEnd:6, idle:"2 hours"}};
  }});
  const server = await startServer(data, {TZ:"America/Phoenix"});
  let browser;
  try {
    browser = await engine.launch();
    const context = await browser.newContext({viewport:{width:1024,height:768}, hasTouch:true, timezoneId:"Asia/Tokyo"});
    const dinner = {name:"Fixture Dinner", recipe_id:"fixture", recipe_version_id:"one", servings:4};
    const events = [{summary:"Household event", start:"2026-12-13T13:30:00", end:"2026-12-13T14:00:00", location:"Library", color:"#8cbbd2", cal:"family"}];
    await context.route(server.base + "/events?*", route => route.fulfill({json:{events, timezone:"America/Phoenix"}}));
    await context.route(server.base + "/meal-plan?*", route => route.fulfill({json:{date:"2026-12-13", dinner, days:[{date:"2026-12-13", dinner}]}}));
    await context.route(server.base + "/meal-recipe?*", route => route.fulfill({json:{recipe:{id:"fixture", recipe_version_id:"one", name:"Fixture Dinner", servings:4, ingredients:[], instructions:["One step", "Another step"]}}}));
    await context.route(server.base + "/team?*", route => route.fulfill({json:{team:"Example team", upcoming:[{date:"2026-12-15T19:00:00Z", home:true, opp:"Opponent", rank:{team:12, opponent:15}}]}}));
    await context.route("https://**/*", route => route.fulfill({json:{}}));
    const page = await context.newPage(), unused = [], errors = [];
    page.on("request", r => { if (/\/(?:keep\.js|media\.mp3)$/.test(r.url())) unused.push(r.url()); });
    page.on("pageerror", error => errors.push(error.message));
    await page.clock.install({time:new Date("2026-12-13T19:00:00Z")});
    await page.goto(server.base + "/ipad");
    await page.waitForFunction(() => window.dashReady);
    assert.equal(await page.locator('link[rel="manifest"]').getAttribute("href"), "/ipad.webmanifest");
    const manifest = await (await context.request.get(server.base + "/ipad.webmanifest")).json();
    assert.equal(manifest.start_url, "/ipad");
    assert.equal(manifest.display, "standalone");
    assert.equal((await context.request.get(server.base + manifest.icons[0].src)).headers()["content-type"], "image/png");

    const active = () => page.locator('#ipad-nav button[aria-current="page"]').getAttribute("aria-label");
    assert.equal(await active(), "Month");
    await page.locator('[data-ipcal-day="2026-12-13"]').getByText("1:30 PM Household event").waitFor();
    await page.locator('[data-ipcal-day="2026-12-15"]').getByText(/vs Opponent/).waitFor();
    assert.deepEqual(await page.locator("#ipad-nav button").evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label"))),
      ["Month", "Week", "Meals", "Sports", "Home", "Photos"]);
    if (engine === chromium){
      const touch = await touchSession(context, page);
      await touch.swipe(840, 350, -580, 0);
      await page.waitForFunction(() => document.querySelector('#ipad-nav button[aria-current="page"]').getAttribute("aria-label") === "Week");
      await touch.swipe(470, 330, -40, 195);
      assert.equal(await active(), "Week");
    } else await page.getByRole("navigation", {name:"Dashboard pages"}).getByRole("button", {name:"Week", exact:true}).tap();

    const nav = page.getByRole("navigation", {name:"Dashboard pages"});
    await nav.getByRole("button", {name:"Meals", exact:true}).tap();
    await page.getByText("Tonight's dinner", {exact:false}).waitFor();
    await nav.getByRole("button", {name:"Sports", exact:true}).tap();
    assert.equal(await active(), "Sports");
    await page.clock.fastForward(2 * 60 * 60 * 1000 + 2000);
    assert.equal(await active(), "Week");
    await page.reload();
    await page.waitForFunction(() => window.dashReady);
    assert.equal(await active(), "Week");
    const fit = async () => page.evaluate(() => {
      const nav = document.getElementById("ipad-nav").getBoundingClientRect();
      return nav.bottom <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth + 1 && nav.height >= 44;
    });
    assert.equal(await fit(), true);
    await page.setViewportSize({width:1024, height:640});
    assert.equal(await fit(), true);

    await page.clock.setSystemTime(new Date("2026-12-14T05:30:00Z")); // 10:30 PM in Arizona
    await page.clock.fastForward(1500);
    assert.equal(await page.locator("#ipad-night-clock").isVisible(), true);
    await page.getByRole("button", {name:"Wake the dashboard"}).tap();
    assert.equal(await active(), "Week");
    await page.clock.fastForward(5 * 60 * 1000 + 1500);
    assert.equal(await page.locator("#ipad-night-clock").isVisible(), true);
    await page.clock.setSystemTime(new Date("2026-12-14T13:30:00Z")); // 6:30 AM in Arizona
    await page.clock.fastForward(1500);
    assert.equal(await active(), "Week");
    await nav.getByRole("button", {name:"Meals", exact:true}).tap();
    await page.evaluate(recipe => window.kolbhubCookingStart("", recipe), {recipe_id:"fixture", recipe_version_id:"one"});
    await page.locator(".khc-step").waitFor();
    await page.locator('[data-khc="next"]').tap();
    await page.clock.fastForward(2 * 60 * 60 * 1000 + 2000);
    assert.equal(await active(), "Meals");
    assert.equal(await page.evaluate(() => window.kolbhubCookingState().step), 1);
    await page.locator('[data-khc="pause"]').tap();
    await page.reload();
    await page.waitForFunction(() => window.dashReady);
    await page.evaluate(() => window.kolbhubCookingResume());
    await page.locator(".khc-step").waitFor();
    assert.equal(await page.evaluate(() => window.kolbhubCookingState().step), 1);
    await page.locator('[data-khc="close"]').tap();
    assert.deepEqual(unused, []);
    assert.deepEqual(errors, []);
    if (process.env.COUNTERTOP_IPAD_SCREENSHOT){
      await nav.getByRole("button", {name:"Month", exact:true}).tap();
      await page.screenshot({path:process.env.COUNTERTOP_IPAD_SCREENSHOT});
    }
    const desktop = await browser.newContext({viewport:{width:1440,height:900}});
    await desktop.route("https://**/*", route => route.fulfill({json:{}}));
    const controls = await desktop.newPage();
    await controls.goto(server.base + "/control");
    await controls.waitForFunction(() => typeof pvReady === "function" && pvReady());
    await controls.evaluate(() => act("edit", "ipad-month"));
    await controls.waitForFunction(() => {
      const frame = document.getElementById("pvf");
      const root = frame && frame.contentDocument && frame.contentDocument.documentElement;
      return root && root.classList.contains("ipad-profile") && frame.contentWindow.dashEditing && frame.contentWindow.dashEditing();
    });
    const previewSize = await controls.locator("#pvf").evaluate(frame => [frame.clientWidth, frame.clientHeight]);
    assert.deepEqual(previewSize, [1024,768]);
    console.log(`✓ ${engine.name()}: iPad launch assets, navigation, calendar home, inactivity, night clock, cooking state, and layout editor`);
  } finally {
    if (browser) await browser.close();
    server.stop(); fs.rmSync(data, {recursive:true, force:true});
  }
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
