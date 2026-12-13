/* Large, touch-first month pane for iPad and other wide touch displays. */
Tile("ipad-month", {
  api:1, title:"iPad month", cat:"Calendar", cls:"m-ipcal m-ipcal-month", card:false, noFit:true, every:60, feeds:["wx", "team"], size:[34, 28, 20, 16],
  desc:"A six-row month calendar with touch navigation, day details, meals and selected sports. Best on a large tablet page.",
  settings:{
    cals:{type:"source", kind:"calendars", multi:true, label:"Calendars", default:[]},
    meals:{type:"source", kind:"recipes", label:"Meals source", default:"", help:"An approved dinner is shown separately from calendar events."},
    teams:{type:"source", kind:"teams", multi:true, label:"Teams", default:[]},
    weekStart:{type:"choice", label:"Week starts on", choices:["Monday", "Sunday"], default:"Monday"},
    weather:{type:"bool", label:"Show compact weather", default:true},
    details:{type:"bool", label:"Show selected-day details", default:true}
  },
  render(el){
    const saved = ipcalState(this, "month"), today = ipcalKey(new Date()), currentMonth = today.slice(0, 7) + "-01";
    const month = /^\d{4}-\d{2}-01$/.test(saved.month || "") ? saved.month : currentMonth;
    const first = ipcalDate(month), monday = this.s.weekStart !== "Sunday", shift = (first.getDay() - (monday ? 1 : 0) + 7) % 7;
    const start = ipcalAdd(month, -shift), end = ipcalAdd(start, 41);
    const eventData = ipcalEvents(this, el, start, end, this.s.cals || []), mealPlan = ipcalMeals(this, el, start, 42, ipcalMealsSource(this.s.meals)), meals = ipcalMealMap(mealPlan);
    const selected = /^\d{4}-\d{2}-\d{2}$/.test(saved.selected || "") && saved.selected >= start && saved.selected <= end ? saved.selected : today >= start && today <= end ? today : month;
    const showingDetail = !!saved.detail;
    const max = Math.max(1, Math.min(4, Math.floor(((el.clientHeight || 680) / 6 - 34) / 18)));
    const weekday = Array.from({length:7}, (_, index) => ipcalDate(ipcalAdd("2024-01-01", (monday ? index : index + 6) % 7)).toLocaleDateString([], {weekday:"short"}));
    let grid = weekday.map(name => '<div class="ipcal-dow">' + esc(name) + '</div>').join("");
    for (let index = 0; index < 42; index++){
      const key = ipcalAdd(start, index), date = ipcalDate(key), inMonth = key.slice(0, 7) === month.slice(0, 7), events = ipcalEventsOn(eventData.events, key), dinner = meals[key], sports = ipcalSportOn(key, this.s.teams), items = [];
      events.forEach(event => items.push({kind:"event", event, label:(event.allDay ? "" : ipcalWallTime(event.start) + " ") + event.summary}));
      if (dinner) items.push({kind:"meal", dinner, label:"🍽 " + dinner.name});
      sports.forEach(item => items.push({kind:"sport", label:"🏟 " + teamShort(item.team) + (item.g.home ? " vs " : " @ ") + item.g.opp}));
      const shown = items.slice(0, max), more = items.length - shown.length;
      const classes = ["ipcal-day", inMonth ? "" : "out", key === today ? "today" : "", key === selected ? "selected" : ""].filter(Boolean).join(" ");
      grid += '<button type="button" class="' + classes + '" data-ipcal-day="' + key + '" aria-label="' + esc(this.t("Open details for") + " " + ipcalTitle(key, {weekday:"long", month:"long", day:"numeric"})) + '"><span class="ipcal-date"><span>' + date.getDate() + '</span></span>' +
        shown.map(item => '<span class="ipcal-chip ' + item.kind + (item.event && item.event.allDay ? " allday" : "") + '"' + (item.event && item.event.color ? ' style="--ec:' + esc(item.event.color) + '"' : "") + '>' + esc(item.label) + '</span>').join("") + (more ? '<span class="ipcal-more">+' + more + ' more</span>' : "") + '</button>';
    }
    const selectedEvents = ipcalEventsOn(eventData.events, selected), selectedDinner = meals[selected], selectedSports = ipcalSportOn(selected, this.s.teams);
    const weather = this.s.weather === false ? "" : '<span class="ipcal-current-weather" aria-label="' + esc(this.t("Current weather")) + '">' + esc(ipcalWeather(today)) + '</span>';
    const detail = this.s.details === false || !showingDetail ? "" : '<section class="ipcal-day-detail" aria-label="' + esc(this.t("Day details")) + '"><div class="ipcal-detail-bar"><button type="button" data-ipcal-detail="back">‹ ' + esc(this.t("Calendar")) + '</button><button type="button" data-ipcal-detail="prev" aria-label="' + esc(this.t("Previous day")) + '">‹</button><h4>' + esc(ipcalTitle(selected, {weekday:"long", month:"long", day:"numeric"})) + '</h4><button type="button" data-ipcal-detail="next" aria-label="' + esc(this.t("Next day")) + '">›</button><button type="button" data-ipcal-detail="close" aria-label="' + esc(this.t("Close day details")) + '">×</button></div><div class="ipcal-detail-body">' + ipcalMonthDetails(selectedEvents, selectedDinner, selectedSports, ipcalMealsSource(this.s.meals), this.t.bind(this)) + '</div></section>';
    el.innerHTML = '<div class="ipcal-bar"><button type="button" data-ipcal-nav="prev" aria-label="' + esc(this.t("Previous month")) + '">‹</button><b data-keep>' + esc(ipcalTitle(month, {month:"long", year:"numeric"})) + '</b>' + weather + '<button type="button" data-ipcal-nav="today">' + esc(this.t("Today")) + '</button><button type="button" data-ipcal-nav="next" aria-label="' + esc(this.t("Next month")) + '">›</button></div>' +
      (showingDetail && this.s.details !== false ? detail : '<div class="ipcal-month-grid">' + grid + '</div>') + (eventData.error ? '<div class="ipcal-error">' + esc(eventData.error) + '</div>' : "");
    el._ipcal = {month, selected, detail:showingDetail}; el._ipcalMeals = meals;
  },
  tap(event, el){
    const nav = event.target.closest("[data-ipcal-nav]"), day = event.target.closest("[data-ipcal-day]"), meal = event.target.closest("[data-ipcal-meal]"), detail = event.target.closest("[data-ipcal-detail]");
    const state = Object.assign({}, ipcalState(this, "month"));
    if (meal){ const dinner = el._ipcalMeals && el._ipcalMeals[meal.dataset.ipcalMeal]; return ipcalOpenMeal(ipcalMealsSource(this.s.meals), dinner); }
    if (detail){
      if (detail.dataset.ipcalDetail === "back" || detail.dataset.ipcalDetail === "close") state.detail = false;
      else { state.selected = ipcalAdd(el._ipcal.selected, detail.dataset.ipcalDetail === "next" ? 1 : -1); state.month = state.selected.slice(0, 7) + "-01"; state.detail = true; }
    }
    if (day){ state.selected = day.dataset.ipcalDay; state.detail = true; if (state.selected.slice(0, 7) !== el._ipcal.month.slice(0, 7)) state.month = state.selected.slice(0, 7) + "-01"; }
    if (nav){ state.month = nav.dataset.ipcalNav === "today" ? ipcalKey(new Date()).slice(0, 7) + "-01" : ipcalMonth(el._ipcal.month, nav.dataset.ipcalNav === "next" ? 1 : -1).slice(0, 7) + "-01"; state.selected = state.month; state.detail = false; }
    if (!nav && !day && !detail) return;
    ipcalSave(this, "month", state); this.render(el);
  }
});
function ipcalMonthDetails(events, dinner, sports, source, t){
  const rows = [];
  events.forEach(event => rows.push('<div class="ipcal-detail-row"><time>' + esc(event.allDay ? t("All day") : ipcalWallTime(event.start)) + esc(ipcalEventSuffix(event)) + '</time><b>' + esc(event.summary) + '</b>' + (ipcalLocation(event) ? '<div class="ipcal-location">⌖ ' + esc(ipcalLocation(event)) + '</div>' : "") + (event.description ? '<div>' + esc(event.description) + '</div>' : "") + '</div>'));
  if (dinner) rows.push('<div class="ipcal-detail-row meal"><time>🍽 ' + t("Dinner") + '</time><button type="button" data-ipcal-meal="' + esc(ipcalKey(dinner.date || "")) + '">' + esc(dinner.name) + ' ›</button></div>');
  sports.forEach(item => rows.push('<div class="ipcal-detail-row"><time>🏟 ' + esc(item.g.live ? t("Live") : item.g.done ? t("Final") : ipcalSportTime(item.g.date)) + '</time><b>' + esc(item.team) + (item.g.home ? " vs " : " @ ") + esc(item.g.opp) + '</b></div>'));
  if (!rows.length) rows.push('<div class="ipcal-empty">' + t("Nothing planned") + '</div>');
  return rows.join("");
}
