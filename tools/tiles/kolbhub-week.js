/* A complete week of approved dinners. Empty days are deliberate, not errors. */
Tile("kolbhub-week", {
  title:"Weekly meal plan", cat:"Lists & food", cls:"m-kh-week", every:60, size:[18, 10, 10, 7],
  desc:"The approved dinners in this week's KolbHub Meals plan. Unplanned days remain visible so the schedule is clear.",
  settings:{src:{type:"source", kind:"recipes", label:"Meals source", default:""}, days:{type:"int", label:"Days to show", default:7, min:1, max:14}, week:{type:"int", label:"Weeks from this week", default:0, min:-52, max:52, help:"0 is the current week. Use 1 for next week or −1 for last week."}},
  css:`.m-kh-week .kh-week-list{display:grid;gap:7px}.m-kh-week .kh-day{display:grid;grid-template-columns:86px 1fr auto;align-items:center;gap:10px;padding:7px 9px;border-radius:9px;background:var(--inset)}.m-kh-week .kh-day.today{box-shadow:inset 3px 0 var(--accent);background:color-mix(in srgb,var(--accent) 16%,var(--inset))}.m-kh-week .kh-day.empty{color:var(--faint)}.m-kh-week .kh-date{font-size:16px;color:var(--dim)}.m-kh-week .kh-day b{font-size:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.m-kh-week .kh-day button{border:0;background:transparent;color:var(--accent);font:inherit;font-size:16px;padding:4px;cursor:pointer}.m-kh-week .kh-note{font-size:14px;color:var(--warn,#ffcf75);margin-top:5px}`,
  render(el){
    const source = this.s.src || "", count = Math.max(1, Math.min(14, Number(this.s.days) || 7)), offset = Math.max(-52, Math.min(52, Number(this.s.week) || 0));
    const monday = new Date(); monday.setHours(12,0,0,0); monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7 + offset * 7);
    const start = offset ? monday.getFullYear() + "-" + String(monday.getMonth() + 1).padStart(2, "0") + "-" + String(monday.getDate()).padStart(2, "0") : "";
    const data = tileData(this, khMealUrl("/meal-plan", source, Object.assign({days:count}, start ? {start} : {})), 60), rows = data && Array.isArray(data.days) ? data.days : [];
    let html = '<h3><span>' + esc(this.name) + '</span></h3>';
    if (!rows.length) html += '<div class="empty">' + esc(khMealStatus(data) || "No approved dinners are scheduled this week.") + '</div>';
    else html += '<div class="kh-week-list">' + rows.map((row, index) => {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(row.date || "") ? new Date(row.date + "T12:00:00") : null, today = day && day.toDateString() === new Date().toDateString(), dinner = row.dinner;
      const label = day ? (today ? "Today" : day.toLocaleDateString([], {weekday:"short", month:"short", day:"numeric"})) : "Day " + (index + 1);
      if (!dinner) return '<div class="kh-day empty' + (today ? " today" : "") + '"><span class="kh-date">' + esc(label) + '</span><span>Nothing planned</span></div>';
      return '<div class="kh-day' + (today ? " today" : "") + '"><span class="kh-date">' + esc(label) + '</span><b' + (today ? " data-keep" : "") + '>' + esc(dinner.name) + '</b><button type="button" data-kh-week="' + index + '">Recipe ›</button></div>';
    }).join("") + '</div>' + (data.stale ? '<div class="kh-note">Showing the last approved plan</div>' : "");
    el.innerHTML = html; el._khWeek = rows; el._khSource = source;
    if (!el._khWeekTap){ el._khWeekTap = true; el.addEventListener("click", event => { const button = event.target.closest("[data-kh-week]"); const row = button && el._khWeek[Number(button.dataset.khWeek)]; if (row && row.dinner) khMealOpen(el._khSource, row.dinner); }); }
  }
});
