/* Shared calendar helpers for the larger iPad panes. They keep navigation in
   browser storage so each display remembers where it was looking. */
let ipcalZone = "America/Phoenix";
function ipcalWallKey(date){
  return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
}
function ipcalKey(value){
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = value instanceof Date ? value : new Date(value);
  try{
    const bits = new Intl.DateTimeFormat("en-US", {timeZone:ipcalZone, year:"numeric", month:"2-digit", day:"2-digit"}).formatToParts(date);
    const get = kind => bits.find(bit => bit.type === kind).value;
    return get("year") + "-" + get("month") + "-" + get("day");
  }catch(e){
    return ipcalWallKey(date);
  }
}
function ipcalDate(key){ const p = String(key || "").split("-").map(Number); return new Date(p[0] || 1970, (p[1] || 1) - 1, p[2] || 1, 12); }
function ipcalAdd(key, days){ const d = ipcalDate(key); d.setDate(d.getDate() + days); return ipcalWallKey(d); }
function ipcalMonth(key, months){ const d = ipcalDate(key); d.setDate(1); d.setMonth(d.getMonth() + months); return ipcalWallKey(d); }
function ipcalMonday(key){ const d = ipcalDate(key); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return ipcalWallKey(d); }
function ipcalState(tile, view){
  const key = "countertop.ipad-calendar." + tile.id + "." + view;
  try{ return JSON.parse(localStorage.getItem(key) || "null") || {}; }catch(e){ return {}; }
}
function ipcalSave(tile, view, value){
  try{ localStorage.setItem("countertop.ipad-calendar." + tile.id + "." + view, JSON.stringify(value)); }catch(e){}
}
function ipcalFetch(tile, url, maxAge){
  const cache = tile._ipcalFetch = tile._ipcalFetch || new Map();
  const item = cache.get(url) || {data:null, at:0};
  cache.delete(url);
  cache.set(url, item);
  for (const [key, entry] of cache){
    if (cache.size <= 12) break;
    if (key !== url && !entry.inflight) cache.delete(key);
  }
  /* URL includes the wall-date range. Keep one request per range alive while
     redraws happen, rather than spawning one request for every render pass. */
  if (!item.inflight && Date.now() - item.at > maxAge * 1000){
    item.inflight = getJSON(url).then(data => { item.data = data; }, () => {
      if (!item.data) item.data = {events:[], unavailable:true};
    }).finally(() => { item.inflight = null; item.at = Date.now(); if (MODULES[tile.id] === tile) render(tile.id); });
  }
  return item.data;
}
function ipcalActive(el){
  const slot = el.closest && el.closest(".slot");
  return !!(el.getClientRects().length && (!slot || typeof slotShowing !== "function" || slotShowing(slot)));
}
function ipcalQuery(path, params){
  const q = new URLSearchParams(); Object.keys(params || {}).forEach(key => { const value = params[key]; if (value != null && value !== "" && (!Array.isArray(value) || value.length)) q.set(key, Array.isArray(value) ? value.join(",") : value); });
  return path + "?" + q;
}
function ipcalEvents(tile, el, start, end, cals){
  if (!ipcalActive(el)) return {events:[]};
  const data = ipcalFetch(tile, ipcalQuery("/events", {month:1, start, end, cal:cals || [], includeMeals:0}), 300);
  if (!data) return {events:[]};
  return {events:data.events || [], error:data.error || (data.errors || [])[0] || (data.unavailable ? tile.t("Calendar temporarily unavailable") : "")};
}
function ipcalMealsSource(selected){
  const source = (SOURCES.recipes || []).find(row => row.service === "KolbHub Meals");
  return selected || (source ? source.id : "");
}
function ipcalMeals(tile, el, start, days, source){
  if (!source || !ipcalActive(el)) return {};
  const rows = [];
  for (let offset = 0; offset < days; offset += 31){
    const data = ipcalFetch(tile, ipcalQuery("/meal-plan", {src:source, start:ipcalAdd(start, offset), days:Math.min(31, days - offset)}), 60);
    if (data && Array.isArray(data.days)) rows.push(...data.days);
  }
  return {days:rows};
}
function ipcalEventKey(value){
  if (!value) return "";
  // Calendar timestamps are already expressed in the server's household time.
  return String(value).slice(0, 10);
}
function ipcalEventOn(event, key){
  const first = ipcalEventKey(event.start), rawLast = event.end ? ipcalEventKey(event.end) : first;
  const last = event.allDay && event.end && rawLast > first ? ipcalAdd(rawLast, -1) : rawLast;
  return first <= key && key <= last;
}
function ipcalEventsOn(events, key){ return (events || []).filter(event => ipcalEventOn(event, key)); }
function ipcalMealMap(plan){ const out = {}; (plan && plan.days || []).forEach(day => { if (day && day.date && day.dinner) out[day.date] = Object.assign({date:day.date}, day.dinner); }); return out; }
function ipcalWeather(key){
  const wxData = STATE.wx; if (!wxData || !wxData.daily || !Array.isArray(wxData.daily.time)) return "";
  const index = wxData.daily.time.indexOf(key); if (index < 0) return "";
  return wx(wxData.daily.weather_code[index], false).g + " " + Math.round(wxData.daily.temperature_2m_max[index]) + "°";
}
function ipcalSportOn(key, teams){
  return teamMatchesOn(ipcalDate(key), teams || [], ipcalKey, key);
}
function ipcalSportTime(value){
  const date = new Date(value);
  return isNaN(date) ? "" : date.toLocaleTimeString([], {timeZone:ipcalZone, hour:"numeric", minute:"2-digit", hour12:!LOOK.h24});
}
function ipcalTitle(key, options){ return ipcalDate(key).toLocaleDateString([], options); }
function ipcalWallTime(value){
  const match = String(value || "").match(/T(\d{2}):(\d{2})/);
  if (!match) return "";
  /* Event values from the service are Arizona wall times, not instants. Build
     a local formatting date from their clock fields so an off-zone browser
     cannot move a 9:00 AM appointment to another day or hour. */
  const sample = new Date(2000, 0, 1, Number(match[1]), Number(match[2]));
  return sample.toLocaleTimeString([], {hour:"numeric", minute:"2-digit"});
}
function ipcalOpenMeal(source, dinner){ if (source && dinner && !EDIT.on && !PREVIEW && window.kolbhubCookingOpen) window.kolbhubCookingOpen(source, dinner); }
function ipcalLocation(event){ return event && (event.location || event.where || event.venue) ? String(event.location || event.where || event.venue) : ""; }
function ipcalEventSuffix(event){
  if (!event.end) return "";
  const start = ipcalEventKey(event.start);
  let end = ipcalEventKey(event.end);
  if (event.allDay && end > start) end = ipcalAdd(end, -1);
  if (start === end){
    const time = !event.allDay && ipcalWallTime(event.end);
    return time ? " – " + time : "";
  }
  return " · " + ipcalTitle(start, {month:"short", day:"numeric"}) + "–" + ipcalTitle(end, {month:"short", day:"numeric"});
}
