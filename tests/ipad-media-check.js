// iPad integration tiles keep credentials out of the browser and own their lifecycle hooks.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const tiles = {};
const world = vm.createContext({
  Tile: (name, def) => { tiles[name] = def; }, URL, Image: function Image(){},
  SOURCES: {}, clearInterval(){}, clearTimeout(){}, setInterval(){ return 1; }, setTimeout(){ return 1; }, Date,
});
for (const filename of ["ipad-home.js", "ipad-photos.js"]){
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "tools", "tiles", filename), "utf8"), world, {filename});
}

assert.equal(world.ipadHomeURL("https://ha.example/lovelace/home"), "https://ha.example/lovelace/home");
for (const value of ["http://ha.example", "https://user:pass@ha.example", "not a url"])
  assert.equal(world.ipadHomeURL(value), "", "only credential-free HTTPS embed URLs are usable");
assert.equal(tiles["ipad-home"].api, 1);
assert.equal(tiles["ipad-home"].settings.connection.share, false, "connection choice stays out of shared layouts");
assert.equal(typeof tiles["ipad-home"].show, "function");
assert.equal(typeof tiles["ipad-home"].hide, "function");
assert.equal(tiles["ipad-photos"].api, 1);
assert.ok(tiles["ipad-photos"].feeds.includes("photos"), "photos come from Countertop's existing photo feed");
assert.equal(typeof tiles["ipad-photos"].show, "function");
assert.equal(typeof tiles["ipad-photos"].hide, "function");
console.log("✓ iPad Home and Photos tiles use strict URLs, native albums and lifecycle hooks");
