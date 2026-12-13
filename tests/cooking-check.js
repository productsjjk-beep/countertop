/* Focused checks for browser-only cooking helpers. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const local = new Map();
const context = {
  console, URLSearchParams, JSON, Number, String, Array, Object, Math, RegExp,
  localStorage:{getItem:k => local.get(k) || null, setItem:(k, v) => local.set(k, v), removeItem:k => local.delete(k)},
  window:{}, document:{documentElement:{classList:{contains:() => false}}, getElementById:() => null}, setTimeout:() => 0, clearTimeout:() => {},
  PREVIEW:false, SOLO:false, EDIT:{on:false}
};
vm.createContext(context);
vm.runInContext(fs.readFileSync("tools/dash/cooking.js", "utf8"), context, {filename:"cooking.js"});

assert.equal(vm.runInContext('cookingNumber("1 1/2")', context), 1.5);
assert.equal(vm.runInContext('cookingNumber("1/2")', context), 0.5);
assert.equal(vm.runInContext('cookingNumber("½")', context), 0.5);
assert.equal(vm.runInContext('cookingNumber("to taste")', context), null);
assert.equal(vm.runInContext('cookingFraction(2.25)', context), "2 1/4");
vm.runInContext('KOLBHUB_COOKING = {recipe:{servings:4}}', context);
assert.equal(vm.runInContext('cookingAmount({quantity:"1 1/2"}, 6)', context), "2 1/4");
assert.equal(vm.runInContext('cookingAmount({quantity:"1/2"}, 6)', context), "3/4");
assert.equal(vm.runInContext('cookingAmount({quantity:"to taste"}, 6)', context), "to taste");
assert.equal(vm.runInContext('cookingConversion("6", "tsp")', context), "≈ 2 tbsp");
assert.equal(vm.runInContext('cookingConversion("1", "g")', context), "");
assert.equal(vm.runInContext('cookingConversion("1", "oz")', context), "");
assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext('cookingSteps({instructions:["Keep this exact.",{instruction:"Cook carefully.",timer_minutes:10}]})', context))), [
  {text:"Keep this exact."}, {text:"Cook carefully.", minutes:10}
]);
assert.match(vm.runInContext('cookingTimerHint({minutes:10})', context), /Alexa/);
context.document.documentElement.classList.contains = name => name === "ipad-profile";
assert.match(vm.runInContext('cookingTimerHint({minutes:10})', context), /Siri or HomePod/);
vm.runInContext('KOLBHUB_COOKING = {recipe:{id:"recipe-1"}, step:2, checked:{a:true}, paused:false}; cookingPause()', context);
assert.equal(vm.runInContext('cookingLoad().paused', context), true, "pausing retains the session but marks it so reload does not reopen it");
assert.equal(vm.runInContext('typeof window.countertopCookingActive', context), "function");
console.log("✓ cooking quantities, conversions, steps, timer wording and paused session hook");
