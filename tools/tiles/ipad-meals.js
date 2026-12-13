/* A roomy, touch-first view of the approved KolbHub Meals plan.  It uses the
   existing read-only Countertop proxy and hands recipes to the existing cooking
   overlay, so it never becomes a second planner or recipe store. */
function ipadMealsDate(value){ return /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? new Date(value + "T12:00:00") : null; }
function ipadMealsLabel(value, today, locale, tr){
  const d = ipadMealsDate(value);
  if (!d) return "";
  return value === today ? tr("Today") : d.toLocaleDateString(locale || [], {weekday:"short", month:"short", day:"numeric"});
}
function ipadMealsMeta(dinner){
  return [dinner && dinner.servings ? dinner.servings + " servings" : "", dinner && dinner.prep_minutes ? "Prep " + dinner.prep_minutes + " min" : "", dinner && dinner.cook_minutes ? "Cook " + dinner.cook_minutes + " min" : "", dinner && dinner.total_minutes ? "Total " + dinner.total_minutes + " min" : ""].filter(Boolean).join(" · ");
}

Tile("ipad-meals", {
  api:1, uses:["fetch"], title:"Meals", cat:"Lists & food", cls:"m-ipad-meals", card:false, every:60, size:[48, 32, 20, 16],
  desc:"A full-page touch view of tonight's approved dinner and the current or selected weekly plan.",
  settings:{src:{type:"source", kind:"recipes", label:"Meals source", default:"", help:"Choose the approved KolbHub Meals source in Setup → Recipes."}},
  css:`.m-ipad-meals{display:flex;flex-direction:column;gap:18px;min-height:0;overflow:auto;padding:clamp(4px,1vw,16px)}.m-ipad-meals button{font:inherit;cursor:pointer}.im-bar{display:flex;align-items:center;gap:12px}.im-bar h3{margin:0;flex:1;font-size:clamp(29px,3.1vw,48px)}.im-bar button,.im-actions button{border:1px solid var(--line);border-radius:12px;background:var(--inset);color:var(--fg);padding:10px 16px;font-size:19px;min-height:48px}.im-bar button:focus-visible,.im-actions button:focus-visible,.im-week button:focus-visible{outline:3px solid var(--accent);outline-offset:2px}.im-today{display:grid;grid-template-columns:minmax(260px,.9fr) minmax(360px,1.1fr);gap:clamp(18px,3vw,42px);border:1px solid var(--line);border-radius:20px;background:var(--inset);overflow:hidden;min-height:260px}.im-photo{min-height:260px;background:#293d4f center/cover no-repeat}.im-photo.empty{display:grid;place-items:center;font-size:92px;background:linear-gradient(145deg,#2b3b4f,#314a3b)}.im-copy{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:14px;padding:clamp(20px,3vw,42px)}.im-kicker{margin:0;color:var(--accent);font-size:18px;font-weight:700;letter-spacing:.1em;text-transform:uppercase}.im-copy h4{margin:0;font-size:clamp(34px,4.6vw,68px);line-height:1.06}.im-copy p{margin:0;font-size:20px;line-height:1.4;color:var(--dim)}.im-meta{font-size:18px;color:var(--dim)}.im-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:4px}.im-actions .primary{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:700}.im-resume{border-color:var(--accent)!important}.im-week-head{display:flex;align-items:center;gap:12px;margin-top:6px}.im-week-head h4{font-size:clamp(25px,2.4vw,37px);margin:0;flex:1}.im-week{display:grid;grid-template-columns:repeat(7,minmax(140px,1fr));gap:10px;overflow:auto;padding-bottom:4px}.im-day{border:1px solid var(--line);border-radius:14px;background:var(--inset);padding:13px;min-width:140px;display:flex;flex-direction:column;gap:8px;text-align:left;color:var(--fg);font:inherit}.im-day.today{border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent)}.im-day.empty{color:var(--dim);cursor:default}.im-date{font-size:16px;color:var(--dim)}.im-day b{font-size:20px;line-height:1.2}.im-day small{font-size:15px;color:var(--dim)}.im-day span:last-child{font-size:15px;color:var(--accent);margin-top:auto}.im-notice{color:var(--warn,#d99b50);font-size:16px}.m-ipad-meals.narrow .im-today{grid-template-columns:1fr}.m-ipad-meals.narrow .im-photo{min-height:180px}.m-ipad-meals.narrow .im-week{grid-template-columns:repeat(2,minmax(0,1fr));overflow:visible}.m-ipad-meals.narrow .im-day{min-width:0}@media (max-width:900px),(orientation:portrait){.m-ipad-meals .im-today{grid-template-columns:1fr}.m-ipad-meals .im-photo{min-height:190px}.m-ipad-meals .im-week{grid-template-columns:repeat(2,minmax(0,1fr));overflow:visible}.m-ipad-meals .im-day{min-width:0}.m-ipad-meals .im-bar h3{font-size:30px}}`,
  render(el){
    const tr = (text, values) => this.t(text, values), esc = value => this.esc(value), source = ipcalMealsSource(this.s.src);
    const offset = Math.max(-52, Math.min(52, Number(el._imOffset) || 0)), today = ipcalKey(new Date());
    const monday = ipcalAdd(ipcalMonday(today), offset * 7);
    const query = new URLSearchParams({src:source, days:offset ? "7" : "31", start:monday});
    const data = this.fetch("/meal-plan?" + query, 60), rows = data && Array.isArray(data.days) ? data.days : [];
    const week = rows.slice(0, 7), tonight = offset === 0 ? rows.find(row => row && row.date === today && row.dinner) : null;
    const upcoming = offset === 0 ? rows.find(row => row && row.date > today && row.dinner) : null;
    const featuredRow = tonight || upcoming, featured = featuredRow && featuredRow.dinner, featuredDate = featuredRow && featuredRow.date;
    const state = typeof window !== "undefined" && window.kolbhubCookingState ? window.kolbhubCookingState() : null;
    const paused = state && state.paused && state.recipe;
    let hero = "";
    if (featured){
      const photo = featured.image_url ? '<div class="im-photo" style="background-image:url(&quot;' + esc(featured.image_url) + '&quot;)"></div>' : '<div class="im-photo empty" aria-hidden="true">🍽</div>';
      const title = tonight ? tr("Tonight's dinner") : tr("Next scheduled dinner");
      hero = '<section class="im-today">' + photo + '<div class="im-copy"><p class="im-kicker">' + esc(title) + (featuredDate ? " · " + esc(ipadMealsLabel(featuredDate, today, this.locale, tr)) : "") + '</p><h4 data-keep>' + esc(featured.name || tr("Dinner")) + '</h4>' + (ipadMealsMeta(featured) ? '<div class="im-meta">' + esc(ipadMealsMeta(featured)) + '</div>' : "") + (featured.description ? '<p>' + esc(featured.description) + '</p>' : "") + '<div class="im-actions"><button type="button" data-im-open="featured">' + esc(tr("View recipe")) + '</button><button type="button" class="primary" data-im-start="featured">' + esc(tr("Start cooking")) + '</button>' + (paused ? '<button type="button" class="im-resume" data-im-resume="1">' + esc(tr("Resume cooking")) + '</button>' : "") + '</div></div></section>';
    } else if (data && !data.error) {
      hero = '<section class="im-today"><div class="im-photo empty" aria-hidden="true">🍽</div><div class="im-copy"><p class="im-kicker">' + esc(tr("Meals")) + '</p><h4>' + esc(tr("No dinner is planned")) + '</h4><p>' + esc(tr("There are no approved dinners in the next few weeks.")) + '</p>' + (paused ? '<div class="im-actions"><button type="button" class="im-resume" data-im-resume="1">' + esc(tr("Resume cooking")) + '</button></div>' : "") + '</div></section>';
    } else hero = '<section class="im-today"><div class="im-copy"><p>' + esc(data && data.error || tr("Loading approved meals…")) + '</p></div></section>';
    const heading = offset ? tr("Week of {date}", {date:ipcalDate(monday).toLocaleDateString(this.locale || [], {month:"long", day:"numeric"})}) : tr("This week");
    const days = week.map((row, index) => {
      const dinner = row && row.dinner, label = ipadMealsLabel(row && row.date, today, this.locale, tr);
      if (!dinner) return '<div class="im-day empty"><span class="im-date">' + esc(label || tr("Day {n}", {n:index + 1})) + '</span><span>' + esc(tr("Nothing planned")) + '</span></div>';
      return '<button type="button" class="im-day' + (row.date === today ? " today" : "") + '" data-im-day="' + index + '"><span class="im-date">' + esc(label) + '</span><b>' + esc(dinner.name || tr("Dinner")) + '</b>' + (ipadMealsMeta(dinner) ? '<small>' + esc(ipadMealsMeta(dinner)) + '</small>' : "") + '<span>' + esc(tr("View recipe")) + ' ›</span></button>';
    }).join("");
    el._imRows = rows; el._imSource = source; el._imFeatured = featured;
    el.innerHTML = '<div class="im-bar"><h3>' + esc(this.name) + '</h3></div>' + hero + '<section><div class="im-week-head"><button type="button" data-im-week="-1" aria-label="' + esc(tr("Previous week")) + '">‹</button><h4>' + esc(heading) + '</h4><button type="button" data-im-week="1" aria-label="' + esc(tr("Next week")) + '">›</button></div><div class="im-week">' + (days || '<div class="empty">' + esc(data && data.error || tr("Loading approved meals…")) + '</div>') + '</div></section>' + (data && data.stale ? '<div class="im-notice">' + esc(tr("Showing the last approved plan")) + '</div>' : "");
    el.classList.toggle("narrow", el.clientWidth < 900);
  },
  tap(event, el){
    const week = event.target.closest("[data-im-week]");
    if (week){ el._imOffset = Math.max(-52, Math.min(52, (Number(el._imOffset) || 0) + Number(week.dataset.imWeek || 0))); return this.render(el); }
    if (event.target.closest("[data-im-resume]")) return typeof window !== "undefined" && window.kolbhubCookingResume && window.kolbhubCookingResume();
    const chosen = event.target.closest("[data-im-day]"), dinner = chosen ? (el._imRows[Number(chosen.dataset.imDay)] || {}).dinner : el._imFeatured;
    if (!dinner) return;
    if (event.target.closest("[data-im-start]") && typeof window !== "undefined" && window.kolbhubCookingStart) window.kolbhubCookingStart(el._imSource, dinner);
    else if ((chosen || event.target.closest("[data-im-open]")) && typeof window !== "undefined" && window.kolbhubCookingOpen) window.kolbhubCookingOpen(el._imSource, dinner);
  }
});
