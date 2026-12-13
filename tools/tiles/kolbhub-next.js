/* The actual next scheduled dinner. It does not invent a dinner on blank days. */
Tile("kolbhub-next", {
  title:"Next dinner", cat:"Lists & food", cls:"m-kh-next", every:60, size:[10, 7, 8, 5],
  desc:"The next approved dinner when today's meal is not planned.",
  settings:{src:{type:"source", kind:"recipes", label:"Meals source", default:""}},
  css:`.m-kh-next{cursor:pointer}.m-kh-next .kh-next-wrap{height:calc(100% - 32px);display:flex;flex-direction:column;justify-content:center;gap:8px}.m-kh-next .kh-next-date{font-size:19px;color:var(--accent)}.m-kh-next .kh-next-name{font-size:clamp(27px,3.2vw,44px);font-weight:600;line-height:1.1}.m-kh-next .kh-next-meta{font-size:17px;color:var(--dim)}.m-kh-next .kh-next-hint{font-size:16px;color:var(--dim)}`,
  render(el){
    const source = this.s.src || "", data = tileData(this, khMealUrl("/meal-plan", source, {view:"today"}), 60), dinner = data && data.next_dinner;
    let html = '<h3><span>' + esc(this.name) + '</span></h3>';
    if (dinner){
      const date = dinner.date && /^\d{4}-\d{2}-\d{2}$/.test(dinner.date) ? new Date(dinner.date + "T12:00:00").toLocaleDateString([], {weekday:"long", month:"short", day:"numeric"}) : "Upcoming";
      html += '<div class="kh-next-wrap" data-kh-next="1"><div class="kh-next-date">' + esc(date) + '</div><div class="kh-next-name" data-keep>' + esc(dinner.name) + '</div><div class="kh-next-meta">' + esc(khMealMeta(dinner)) + '</div><div class="kh-next-hint">Tap for recipe</div></div>';
    } else html += '<div class="empty">' + esc(khMealStatus(data) || (data && data.dinner ? "Dinner is planned for today." : "No upcoming dinner is planned.")) + '</div>';
    el.innerHTML = html; el._khNext = dinner; el._khSource = source;
    if (!el._khNextTap){ el._khNextTap = true; el.addEventListener("click", event => { if (event.target.closest("[data-kh-next]") && el._khNext) khMealOpen(el._khSource, el._khNext); }); }
  }
});
