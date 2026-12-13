/* KolbHub Meals cooking session. The browser owns the short-lived session so
   recipe preparation never writes back to Meals or a grocery list. */
const KOLBHUB_COOKING_KEY = "countertop.kolbhub-cooking.v1";
let KOLBHUB_COOKING = null, KOLBHUB_PENDING_RECIPE = null;

function cookingClone(value){
  try{ return JSON.parse(JSON.stringify(value)); }catch(e){ return null; }
}
function cookingLoad(){
  if (KOLBHUB_COOKING) return KOLBHUB_COOKING;
  try{
    const value = JSON.parse(localStorage.getItem(KOLBHUB_COOKING_KEY) || "null");
    if (value && value.recipe && value.recipe.id) KOLBHUB_COOKING = value;
  }catch(e){}
  return KOLBHUB_COOKING;
}
function cookingSave(){
  try{ localStorage.setItem(KOLBHUB_COOKING_KEY, JSON.stringify(KOLBHUB_COOKING)); }catch(e){}
}
function cookingClear(){
  KOLBHUB_COOKING = null;
  try{ localStorage.removeItem(KOLBHUB_COOKING_KEY); }catch(e){}
}
function cookingSteps(recipe){
  const raw = Array.isArray(recipe && recipe.instructions) ? recipe.instructions : (recipe && recipe.instructions ? [recipe.instructions] : []);
  return raw.map(step => {
    if (typeof step === "string") return {text:step};
    if (!step || typeof step !== "object") return {text:""};
    const minutes = Number(step.timer_minutes != null ? step.timer_minutes : step.duration_minutes);
    return {text:String(step.text || step.instruction || step.step || ""), minutes:Number.isFinite(minutes) && minutes > 0 ? minutes : 0};
  }).filter(step => step.text.trim());
}
function cookingNumber(value){
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const text = String(value == null ? "" : value).replace(/\u00bc/g, " 1/4").replace(/\u00bd/g, " 1/2").replace(/\u00be/g, " 3/4").trim();
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
  const fraction = text.match(/^(?:(\d+(?:\.\d+)?)\s+)?(\d+)\/(\d+)$/);
  if (!fraction || !Number(fraction[3])) return null;
  return Number(fraction[1] || 0) + Number(fraction[2]) / Number(fraction[3]);
}
function cookingFraction(value){
  const rounded = Math.round(value * 16) / 16;
  const whole = Math.floor(rounded), remainder = Math.round((rounded - whole) * 16);
  const known = {1:"1/16", 2:"1/8", 3:"3/16", 4:"1/4", 5:"5/16", 6:"3/8", 7:"7/16", 8:"1/2", 9:"9/16", 10:"5/8", 11:"11/16", 12:"3/4", 13:"13/16", 14:"7/8", 15:"15/16"};
  if (!remainder) return String(whole);
  return (whole ? whole + " " : "") + known[remainder];
}
function cookingAmount(ingredient, servings){
  const source = ingredient || {}, original = cookingNumber(source.quantity);
  const base = Number(KOLBHUB_COOKING && KOLBHUB_COOKING.recipe && KOLBHUB_COOKING.recipe.servings);
  if (original == null || !Number.isFinite(base) || base <= 0 || !Number.isFinite(servings) || servings <= 0) return String(source.quantity || "").trim();
  return cookingFraction(original * servings / base);
}
function cookingConversion(amount, unit){
  const number = cookingNumber(amount), key = String(unit || "").toLowerCase().replace(/\.$/, "").trim();
  if (number == null) return "";
  const one = (value, label) => "≈ " + cookingFraction(value) + " " + label;
  if (/^(tsp|teaspoon)s?$/.test(key) && number >= 3) return one(number / 3, "tbsp");
  if (/^(tbsp|tablespoon)s?$/.test(key)) return one(number * 3, "tsp");
  if (/^(cup|cups|c)$/.test(key)) return one(number * 8, "fl oz");
  if (/^(fl\s*oz|fluid ounce|fluid ounces)$/.test(key)) return one(number / 8, "cups");
  if (/^(g|gram|grams)$/.test(key) && number >= 1000) return one(number / 1000, "kg");
  if (/^(kg|kilogram|kilograms)$/.test(key)) return one(number * 1000, "g");
  if (/^(oz|ounce|ounces)$/.test(key) && number >= 16) return one(number / 16, "lb");
  if (/^(lb|lbs|pound|pounds)$/.test(key)) return one(number * 16, "oz");
  return "";
}
function cookingLine(ingredient, servings, conversions){
  const amount = cookingAmount(ingredient, servings), unit = String((ingredient || {}).unit || "").trim();
  const note = String((ingredient || {}).note || "").trim();
  const primary = [amount, unit, (ingredient || {}).name || ""].filter(Boolean).join(" ");
  const secondary = conversions ? cookingConversion(amount, unit) : "";
  return {primary:primary || "Ingredient", secondary, note};
}
function cookingState(){ return cookingLoad(); }
function cookingOpen(source, dinner, start){
  if (!dinner || !dinner.recipe_id) return;
  const existing = cookingLoad();
  if (existing && existing.recipe && existing.recipe.id === dinner.recipe_id && String(existing.recipe.recipe_version_id || "") === String(dinner.recipe_version_id || "")){
    existing.paused = false;
    if (start) existing.view = "cook";
    cookingRender(); return;
  }
  if (existing && document.getElementById("kolbhub-cooking")){
    KOLBHUB_PENDING_RECIPE = {source:source || "", dinner};
    return cookingOverlay('<div class="khc-loading"><b>Leave this cooking session?</b><span>Your current recipe, checklist and step stay here until you choose another recipe.</span><div class="khc-actions"><button type="button" data-khc="keep">Keep cooking</button><button type="button" class="khc-primary" data-khc="switch">Open new recipe</button></div></div>');
  }
  cookingFetch(source, dinner, start);
}
function cookingFetch(source, dinner, start){
  cookingShowLoading();
  const query = new URLSearchParams({src:source || "", id:dinner.recipe_id});
  if (dinner.recipe_version_id) query.set("version", dinner.recipe_version_id);
  getJSON("/meal-recipe?" + query).then(result => {
    if (!result || !result.recipe) throw new Error((result && result.error) || "Recipe unavailable");
    KOLBHUB_COOKING = {source:source || "", recipe:cookingClone(result.recipe), step:0, checked:{}, servings:Number(dinner.servings) || Number(result.recipe.servings) || 0, view:start ? "cook" : "overview", conversions:false, paused:false};
    cookingSave(); cookingRender();
  }).catch(error => cookingShowError(String(error.message || error)));
}
function cookingShowLoading(){
  cookingOverlay('<div class="khc-loading" role="status">Loading recipe…</div>');
}
function cookingShowError(error){
  cookingOverlay('<div class="khc-loading"><b>Couldn\'t open this recipe</b><span>' + esc(error || "Try again in a moment.") + '</span><button type="button" data-khc="close">Close</button></div>');
}
function cookingOverlay(html){
  let overlay = document.getElementById("kolbhub-cooking");
  if (!overlay){ overlay = document.createElement("section"); overlay.id = "kolbhub-cooking"; overlay.className = "khc"; overlay.setAttribute("role", "dialog"); overlay.setAttribute("aria-modal", "true"); document.body.appendChild(overlay); }
  overlay.innerHTML = html;
  overlay.querySelectorAll("button").forEach(button => button.addEventListener("click", cookingClick));
}
function cookingRender(){
  const state = cookingLoad();
  if (!state || !state.recipe) return cookingClose(false);
  const recipe = state.recipe, steps = cookingSteps(recipe), ingredients = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
  state.step = Math.max(0, Math.min(steps.length - 1, Number(state.step) || 0));
  const title = esc(recipe.name || "Recipe"), times = [recipe.prep_minutes ? "Prep " + recipe.prep_minutes + " min" : "", recipe.cook_minutes ? "Cook " + recipe.cook_minutes + " min" : "", recipe.total_minutes ? "Total " + recipe.total_minutes + " min" : ""].filter(Boolean);
  const methods = Array.isArray(recipe.methods) ? recipe.methods.filter(Boolean).join(" · ") : String(recipe.methods || "");
  let body = '<header class="khc-head"><div><span class="khc-kicker">' + (state.view === "cook" ? "Cooking" : "KolbHub Meals") + '</span><h1>' + title + '</h1></div><div class="khc-head-actions"><button type="button" class="khc-pause" data-khc="pause">Pause</button><button type="button" class="khc-icon" data-khc="close" aria-label="Close cooking">×</button></div></header>';
  if (state.view === "cook") body += cookingStepView(state, steps, ingredients);
  else if (state.view === "ingredients") body += cookingIngredientsView(state, ingredients, true);
  else body += cookingOverview(state, ingredients, times, methods);
  cookingOverlay(body); cookingSave();
}
function cookingOverview(state, ingredients, times, methods){
  const recipe = state.recipe, image = recipe.image_url ? '<div class="khc-image" style="background-image:url(&quot;' + esc(recipe.image_url) + '&quot;)"></div>' : '<div class="khc-image khc-no-image" aria-hidden="true">🍽</div>';
  const description = recipe.description ? '<p class="khc-description">' + esc(recipe.description) + '</p>' : "";
  const meta = [state.servings ? state.servings + " servings" : "", ...times, methods].filter(Boolean).map(x => '<span>' + esc(x) + '</span>').join("");
  return '<main class="khc-overview">' + image + '<div class="khc-summary"><div class="khc-meta">' + meta + '</div>' + description +
    cookingServingControl(state) + '<div class="khc-actions"><button type="button" class="khc-primary" data-khc="start">Start cooking</button><button type="button" data-khc="ingredients">Ingredients</button><button type="button" class="khc-quiet" data-khc="exit">Exit cooking</button></div></div></main>' +
    (ingredients.length ? '<section class="khc-preview"><h2>Ingredients</h2>' + cookingIngredientsRows(state, ingredients, false) + '</section>' : "");
}
function cookingServingControl(state){
  const original = Number(state.recipe.servings);
  if (!Number.isFinite(original) || original < 1) return "";
  return '<div class="khc-servings"><span>Serving size</span><button type="button" data-khc="servings" data-by="-1" aria-label="One fewer serving">−</button><b>' + state.servings + '</b><button type="button" data-khc="servings" data-by="1" aria-label="One more serving">+</button><small>Amounts adjust where the recipe uses a clear number.</small></div>';
}
function cookingIngredientsRows(state, ingredients, checklist){
  return '<div class="khc-ingredients' + (checklist ? " khc-checklist" : "") + '">' + ingredients.map((ingredient, index) => {
    const line = cookingLine(ingredient, state.servings, state.conversions), key = String(ingredient.ingredient_id || index), checked = !!state.checked[key];
    return '<button type="button" class="khc-ingredient' + (checked ? " checked" : "") + '" data-khc="check" data-ingredient="' + esc(key) + '"' + (checklist ? "" : ' tabindex="-1"') + '><i aria-hidden="true">' + (checked ? "✓" : "") + '</i><span><b>' + esc(line.primary) + '</b>' + (line.secondary ? '<em>' + esc(line.secondary) + '</em>' : "") + (line.note ? '<small>' + esc(line.note) + '</small>' : "") + '</span></button>';
  }).join("") + '</div>';
}
function cookingIngredientsView(state, ingredients, checklist){
  const all = ingredients.length && ingredients.every((ingredient, index) => state.checked[String(ingredient.ingredient_id || index)]);
  return '<main class="khc-work"><div class="khc-work-top"><div><span class="khc-kicker">Get ready</span><h2>Ingredients</h2></div><div class="khc-toggle"><button type="button" data-khc="convert">' + (state.conversions ? "Hide conversions" : "Show conversions") + '</button><button type="button" data-khc="reset"' + (Object.keys(state.checked || {}).length ? "" : " disabled") + '>Reset checklist</button></div></div>' +
    cookingServingControl(state) + cookingIngredientsRows(state, ingredients, checklist) + '<div class="khc-actions"><button type="button" data-khc="overview">Back to recipe</button><button type="button" class="khc-primary" data-khc="start">' + (all ? "Start cooking" : "Cook anyway") + '</button></div></main>';
}
function cookingStepView(state, steps, ingredients){
  if (!steps.length) return '<main class="khc-work"><p class="khc-empty">This recipe has no cooking steps yet.</p><div class="khc-actions"><button type="button" data-khc="overview">Back to recipe</button></div></main>';
  const step = steps[state.step], percent = Math.round((state.step + 1) / steps.length * 100), hint = cookingTimerHint(step), long = step.text.length > 260 ? " long" : "";
  return '<main class="khc-step"><div class="khc-step-top"><button type="button" data-khc="ingredients">Ingredients</button><span>Step ' + (state.step + 1) + ' of ' + steps.length + '</span><button type="button" data-khc="overview">Recipe</button></div><div class="khc-progress"><i style="width:' + percent + '%"></i></div><p class="khc-instruction' + long + '" aria-live="polite">' + esc(step.text) + '</p>' + hint +
    '<div class="khc-step-actions"><button type="button" data-khc="previous"' + (state.step ? "" : " disabled") + '>‹ Previous</button><button type="button" class="khc-primary" data-khc="next">' + (state.step + 1 === steps.length ? "Finish cooking" : "Next ›") + '</button></div></main>';
}
function cookingTimerHint(step){
  if (!step || !step.minutes) return "";
  const ipad = !!(document.documentElement && document.documentElement.classList && document.documentElement.classList.contains("ipad-profile"));
  const assistant = ipad ? "Siri or HomePod" : "Alexa";
  return '<p class="khc-alexa">Say “' + assistant + ', set a timer for ' + step.minutes + ' minutes.”</p>';
}
function cookingClick(event){
  const button = event.currentTarget, action = button.dataset.khc, state = cookingLoad();
  if (action === "close") return cookingClose(true);
  if (action === "pause") return cookingPause();
  if (action === "exit") return cookingClose(true);
  if (action === "keep"){ KOLBHUB_PENDING_RECIPE = null; return cookingRender(); }
  if (action === "switch"){
    const next = KOLBHUB_PENDING_RECIPE; KOLBHUB_PENDING_RECIPE = null;
    if (next) cookingFetch(next.source, next.dinner);
    return;
  }
  if (!state) return;
  if (action === "start"){ state.view = "cook"; }
  else if (action === "overview"){ state.view = "overview"; }
  else if (action === "ingredients"){ state.view = "ingredients"; }
  else if (action === "next"){ const count = cookingSteps(state.recipe).length; if (state.step + 1 >= count) return cookingClose(true); state.step++; }
  else if (action === "previous"){ state.step = Math.max(0, state.step - 1); }
  else if (action === "servings"){ state.servings = Math.max(1, Math.min(99, (Number(state.servings) || 1) + Number(button.dataset.by || 0))); }
  else if (action === "check"){ const key = button.dataset.ingredient; state.checked[key] = !state.checked[key]; }
  else if (action === "reset"){ state.checked = {}; }
  else if (action === "convert"){ state.conversions = !state.conversions; }
  cookingRender();
}
function cookingClose(clear){
  const overlay = document.getElementById("kolbhub-cooking"); if (overlay) overlay.remove();
  if (clear) cookingClear();
}
function cookingPause(){
  const state = cookingLoad();
  if (!state) return cookingClose(false);
  state.paused = true;
  cookingSave();
  cookingClose(false);
}
function cookingResume(){
  const state = cookingLoad();
  if (!state) return;
  state.paused = false;
  cookingRender();
}
window.kolbhubCookingOpen = cookingOpen;
window.kolbhubCookingStart = (source, dinner) => cookingOpen(source, dinner, true);
window.kolbhubCookingResume = cookingResume;
window.kolbhubCookingState = cookingState;
window.countertopCookingActive = () => !!document.getElementById("kolbhub-cooking") && !!cookingLoad();
function cookingRestore(){
  const state = cookingLoad();
  if (!state || state.paused || PREVIEW || SOLO || EDIT.on) return;
  if (!window.dashReady) return setTimeout(cookingRestore, 200);
  cookingRender();
}
setTimeout(cookingRestore, 250);
