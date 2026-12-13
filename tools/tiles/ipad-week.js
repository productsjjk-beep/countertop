/* Large iPad week pane. Grid and agenda modes share the same persisted week. */
Tile("ipad-week", {
  api:1, title:"iPad week", cat:"Calendar", cls:"m-ipcal m-ipcal-week", card:false, noFit:true, every:60, feeds:["wx", "team"], size:[34, 20, 20, 12],
  desc:"A touch-friendly week of selected calendar events, approved dinners and teams. Choose day columns or an agenda list.",
  settings:{
    cals:{type:"source", kind:"calendars", multi:true, label:"Calendars", default:[]},
    meals:{type:"source", kind:"recipes", label:"Meals source", default:""},
    teams:{type:"source", kind:"teams", multi:true, label:"Teams", default:[]},
    style:{type:"choice", label:"Week display", choices:["Day columns", "Agenda"], default:"Day columns"},
    weather:{type:"bool", label:"Show compact weather", default:true}
  },
  render(el){
    const saved = ipcalState(this, "week"), current = ipcalMonday(ipcalKey(new Date())), start = /^\d{4}-\d{2}-\d{2}$/.test(saved.start || "") ? saved.start : current, end = ipcalAdd(start, 6);
    const eventData = ipcalEvents(this, el, start, end, this.s.cals || []), plan = ipcalMeals(this, el, start, 7, ipcalMealsSource(this.s.meals)), meals = ipcalMealMap(plan), agenda = this.s.style === "Agenda";
    let days = "";
    for (let index = 0; index < 7; index++){
      const key = ipcalAdd(start, index), events = ipcalEventsOn(eventData.events, key), dinner = meals[key], sports = ipcalSportOn(key, this.s.teams), today = key === ipcalKey(new Date());
      const rows = events.map(event => '<div class="ipcal-detail-row"><time>' + esc(event.allDay ? this.t("All day") : ipcalWallTime(event.start)) + esc(ipcalEventSuffix(event)) + '</time><b>' + esc(event.summary) + '</b>' + (ipcalLocation(event) ? '<div class="ipcal-location">⌖ ' + esc(ipcalLocation(event)) + '</div>' : "") + (agenda && event.description ? '<div>' + esc(event.description) + '</div>' : "") + '</div>');
      if (dinner) rows.push('<div class="ipcal-detail-row meal"><time>🍽 ' + this.t("Dinner") + '</time><button type="button" data-ipcal-week-meal="' + index + '">' + esc(dinner.name) + ' ›</button></div>');
      sports.forEach(item => rows.push('<div class="ipcal-detail-row"><time>🏟 ' + esc(item.g.live ? this.t("Live") : item.g.done ? this.t("Final") : ipcalSportTime(item.g.date)) + '</time><b>' + esc(item.team) + (item.g.home ? " vs " : " @ ") + esc(item.g.opp) + '</b></div>'));
      if (!rows.length) rows.push('<div class="ipcal-empty">' + this.t("Nothing planned") + '</div>');
      days += '<section class="ipcal-week-day' + (today ? " today" : "") + '"><h4>' + esc(ipcalTitle(key, {weekday:"long"})) + '<span>' + esc(ipcalTitle(key, {month:"short", day:"numeric"})) + (this.s.weather === false ? "" : " · " + esc(ipcalWeather(key))) + '</span></h4>' + rows.join("") + '</section>';
    }
    el.innerHTML = '<div class="ipcal-bar"><button type="button" data-ipcal-week-nav="prev" aria-label="' + esc(this.t("Previous week")) + '">‹</button><b data-keep>' + esc(ipcalTitle(start, {month:"short", day:"numeric"})) + " – " + esc(ipcalTitle(end, {month:"short", day:"numeric", year:"numeric"})) + '</b><button type="button" data-ipcal-week-nav="today">' + esc(this.t("Today")) + '</button><button type="button" data-ipcal-week-nav="next" aria-label="' + esc(this.t("Next week")) + '">›</button></div><div class="ipcal-week' + (agenda ? " agenda" : "") + '">' + days + '</div>' + (eventData.error ? '<div class="ipcal-error">' + esc(eventData.error) + '</div>' : "");
    el._ipcalWeek = {start, meals};
  },
  tap(event, el){
    const nav = event.target.closest("[data-ipcal-week-nav]"), meal = event.target.closest("[data-ipcal-week-meal]");
    if (meal){ const dinner = el._ipcalWeek.meals[ipcalAdd(el._ipcalWeek.start, Number(meal.dataset.ipcalWeekMeal))]; return ipcalOpenMeal(ipcalMealsSource(this.s.meals), dinner); }
    if (!nav) return;
    const start = nav.dataset.ipcalWeekNav === "today" ? ipcalMonday(ipcalKey(new Date())) : ipcalAdd(el._ipcalWeek.start, nav.dataset.ipcalWeekNav === "next" ? 7 : -7);
    ipcalSave(this, "week", {start}); this.render(el);
  }
});
