/* Approved dinner from a configured KolbHub Meals source. */
function khMealUrl(path, source, extra){
  const query = new URLSearchParams(Object.assign({src:source || ""}, extra || {}));
  return path + "?" + query;
}
function khMealStatus(data){
  if (!data) return "Loading approved meals…";
  if (data.error) return data.stale ? "Showing the last approved plan · " + data.error : data.error;
  return "";
}
function khMealMeta(dinner){
  return [dinner && dinner.servings ? dinner.servings + " servings" : "", dinner && dinner.cook_minutes ? dinner.cook_minutes + " min" : ""].filter(Boolean).join(" · ");
}
function khMealOpen(source, dinner){
  if (!EDIT.on && !PREVIEW && window.kolbhubCookingOpen) window.kolbhubCookingOpen(source, dinner);
}

Tile("kolbhub-dinner", {
  title:"Tonight's dinner", cat:"Lists & food", cls:"m-kh-dinner", every:60, size:[12, 10, 8, 6],
  desc:"Tonight's approved dinner from KolbHub Meals. Tap it for the recipe and touch-friendly cooking view.",
  settings:{src:{type:"source", kind:"recipes", label:"Meals source", default:"", help:"Choose a KolbHub Meals recipe source in Setup → Recipes."}},
  css:`.m-kh-dinner{overflow:hidden;cursor:pointer}.m-kh-dinner .kh-meal{height:calc(100% - 32px);display:flex;flex-direction:column;gap:8px}.m-kh-dinner .kh-photo{flex:1;min-height:92px;border-radius:11px;background:#253449 center/cover no-repeat;position:relative}.m-kh-dinner .kh-photo:empty{background:linear-gradient(140deg,#293d4f,#314d3c)}.m-kh-dinner .kh-name{font-size:clamp(24px,2.5vw,38px);font-weight:600;line-height:1.12}.m-kh-dinner .kh-meta{font-size:17px;color:var(--dim)}.m-kh-dinner .kh-desc{font-size:17px;color:var(--dim);line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.m-kh-dinner .kh-stale{font-size:14px;color:var(--warn,#ffcf75)}.m-kh-dinner .kh-open{position:absolute;right:9px;bottom:9px;background:rgba(5,13,18,.76);border-radius:999px;padding:5px 10px;font-size:15px}`,
  render(el){
    const source = this.s.src || "", data = tileData(this, khMealUrl("/meal-plan", source, {view:"today"}), 60), dinner = data && data.dinner;
    let html = '<h3><span>' + esc(this.name) + '</span></h3>';
    if (dinner){
      html += '<div class="kh-meal" data-kh-open="1"><div class="kh-photo"' + (dinner.image_url ? ' style="background-image:url(&quot;' + esc(dinner.image_url) + '&quot;)"' : "") + '><span class="kh-open">Recipe ›</span></div><div class="kh-name" data-keep>' + esc(dinner.name) + '</div><div class="kh-meta">' + esc(khMealMeta(dinner)) + '</div>' + (dinner.description ? '<div class="kh-desc">' + esc(dinner.description) + '</div>' : "") + (data.stale ? '<div class="kh-stale">Showing the last approved plan</div>' : "") + '</div>';
    } else html += '<div class="empty">' + esc(khMealStatus(data) || "No dinner is planned for today.") + '</div>';
    el.innerHTML = html;
    if (!el._khTap){ el._khTap = true; el.addEventListener("click", event => { if (event.target.closest("[data-kh-open]") && el._khDinner) khMealOpen(el._khSource, el._khDinner); }); }
    el._khDinner = dinner; el._khSource = source;
  }
});
