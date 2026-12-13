const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {chromium, webkit} = require("playwright");
const {makeDataDir, startServer} = require("./pw-helper");

async function main(){
  const engine = process.env.COUNTERTOP_TEST_WEBKIT ? webkit : chromium;
  const origin = "https://ha.example";
  const data = makeDataDir("ipad-media", {setup(directory, config){
    config.schema = 5;
    config.modules.ipad = {on:true, settings:{night:false}};
    const file = path.join(directory, "sources.json"), sources = JSON.parse(fs.readFileSync(file, "utf8"));
    sources.albums = [{id:"fixture-album", name:"Fixture album", kind:"Immich"}];
    sources.homeassistant = [{id:"fixture-ha", name:"Fixture Home", embedUrl:origin + "/dashboard/home"}];
    sources.doorbells = [{id:"fixture-camera", name:"Fixture doorbell", entity:"camera.fixture"}];
    fs.writeFileSync(file, JSON.stringify(sources));
  }});
  const server = await startServer(data, {TZ:"America/Phoenix", COUNTERTOP_TRUSTED_HA_EMBED_ORIGINS:origin});
  let browser;
  try {
    browser = await engine.launch();
    const context = await browser.newContext({viewport:{width:1024,height:768}, hasTouch:true});
    const mockImage = fs.readFileSync(path.join(__dirname, "../tools/webapp/icon-180.png"));
    const first = "/photos/item/fixture-album/1111111111111111", second = "/photos/item/fixture-album/2222222222222222";
    await context.route("https://**/*", route => route.request().url().startsWith(origin) ?
      route.fulfill({contentType:"text/html", body:"<!doctype html><button>Fixture light</button>"}) : route.fulfill({json:{}}));
    await context.route(server.base + "/photos?*", route => route.fulfill({json:{photos:[
      {url:first, caption:"First picture", date:"2026-12-01"}, {url:second, caption:"Second picture"}
    ]}}));
    const imageReply = route => route.fulfill({contentType:"image/png", body:mockImage});
    await context.route(server.base + "/photos/item/**", imageReply);
    await context.route(server.base + "/camera/image?*", imageReply);
    await context.route(server.base + "/meal-recipe?*", route => route.fulfill({json:{recipe:{
      id:"fixture-recipe", name:"Fixture dinner", ingredients:[], instructions:["First step", "Second step"]
    }}}));
    let camera = null;
    await context.route(server.base + "/camera/active", route => route.fulfill({json:{active:camera}}));
    await context.route(server.base + "/camera/dismiss", route => { camera = null; return route.fulfill({json:{active:null}}); });
    const page = await context.newPage(), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.clock.install({time:new Date("2026-12-13T19:00:00Z")});
    await page.goto(server.base + "/ipad");
    await page.waitForFunction(() => window.dashReady);
    const nav = page.getByRole("navigation", {name:"Dashboard pages"});
    const press = name => nav.getByRole("button", {name, exact:true}).tap();
    const image = page.locator(".ipad-photo-image");
    const loaded = expected => page.waitForFunction(src => {
      const img = document.querySelector(".ipad-photo-image");
      return img && img.getAttribute("src") === src && img.complete && img.naturalWidth > 0;
    }, expected);
    await press("Photos");
    await loaded(first);
    assert.equal(await image.evaluate(img => getComputedStyle(img).objectFit), "contain");
    await page.getByRole("button", {name:"Next photo"}).tap();
    await loaded(second);
    await page.getByRole("button", {name:"Previous photo"}).tap();
    await loaded(first);
    await page.getByRole("button", {name:"Pause slideshow"}).tap();
    await page.clock.fastForward(50000);
    await loaded(first);

    await press("Home");
    assert.equal(await image.getAttribute("src"), null);
    const frame = page.frameLocator("iframe[data-ipad-home]");
    await frame.getByRole("button", {name:"Fixture light"}).waitFor();
    assert.equal(await page.getByRole("link", {name:"Open Home Assistant"}).getAttribute("href"), origin + "/dashboard/home");
    await press("Photos");
    assert.equal(await page.locator("iframe[data-ipad-home]").getAttribute("src"), null);
    await loaded(first);
    await page.getByRole("button", {name:"Resume slideshow"}).tap();
    await page.clock.fastForward(46000);
    await loaded(second);

    await press("Week");
    const expiresAt = await page.evaluate(() => Date.now() + 20000);
    camera = {id:"fixture-camera", name:"Fixture doorbell", expiresAt, night:false, interruptCooking:false};
    await page.clock.fastForward(3000);
    const overlay = page.getByRole("dialog").filter({hasText:"Fixture doorbell"});
    await overlay.waitFor();
    await overlay.getByRole("button", {name:"Dismiss camera"}).tap();
    await overlay.waitFor({state:"hidden"});
    assert.equal(await nav.locator('[aria-current="page"]').getAttribute("aria-label"), "Week");

    await press("Meals");
    await page.evaluate(() => window.kolbhubCookingStart("", {recipe_id:"fixture-recipe"}));
    await page.locator('[data-khc="next"]').tap();
    const cookingExpiry = await page.evaluate(() => Date.now() + 20000);
    camera = {id:"fixture-camera", name:"Fixture doorbell", expiresAt:cookingExpiry, night:false, interruptCooking:false};
    await page.clock.fastForward(3000);
    await overlay.waitFor({state:"hidden"});
    camera.interruptCooking = true;
    await page.clock.fastForward(3000);
    await overlay.waitFor();
    await overlay.getByRole("button", {name:"Dismiss camera"}).tap();
    await overlay.waitFor({state:"hidden"});
    assert.equal(await page.evaluate(() => window.kolbhubCookingState().step), 1);
    assert.deepEqual(errors, []);
    console.log(`✓ ${engine.name()}: iPad photo navigation, pause, resume, frame unloading, and doorbell page and cooking restoration`);
  } finally {
    if (browser) await browser.close();
    server.stop();
    fs.rmSync(data, {recursive:true, force:true});
  }
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
