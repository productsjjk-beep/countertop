// Sports presentation stays safe with missing points, TBD games and external logo URLs.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const tiles = {};
const world = vm.createContext({
  Tile: (name, def) => { tiles[name] = def; }, URL, Set,
  esc: value => String(value == null ? "" : value),
  fmtTime: () => "7:00 PM",
});
for (const filename of ["sports-scoreboard.js", "sports-upcoming.js"]){
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "tools", "tiles", filename), "utf8"), world, {filename});
}

assert.ok(tiles["sports-scoreboard"] && tiles["sports-upcoming"], "both sports tiles are registered");
assert.ok(tiles["sports-scoreboard"].feeds.includes("team") && tiles["sports-upcoming"].feeds.includes("team"), "sports tiles use the dashboard's registered team feed");
assert.equal(world.khSportsScore({us:null, them:undefined}), "—–—", "a missing score is never fabricated");
assert.equal(world.khSportsTime({status:"Time TBD"}), "Time TBD", "a TBD game gets no invented time");
assert.equal(world.khSportsLogo("https://example.invalid/logo.png", "Team"), "", "only ESPN logos are rendered");
assert.match(world.khSportsLogo("https://a.espncdn.com/i/teamlogos/nfl/500/ari.png", "Team"), /img/, "ESPN logo is rendered");
console.log("✓ sports tiles handle missing scores, TBD games and safe ESPN logos");
