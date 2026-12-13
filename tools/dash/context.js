/* Select existing Countertop pages without replacing the editor or screen shell. */
const dashboardContext = (() => {
  const storageKey = IPAD_PROFILE ? "countertop.ipad.modeHold" : "countertop.modeHold";
  let config = null, hold = null, button, menu, started = false, busy = false, lastReport = "", lastAuto = "";
  let nextPoll = 0, lastSwitch = 0;

  const pageKey = id => id === "main" || id === "night" ? id : "c:" + id;
  const pageLabel = key => key === "main" ? tr("Main") : key === "night" ? tr("Night") : (cpage(key.slice(2)) || {}).name || key;
  const cooking = () => !!(window.countertopCookingActive && window.countertopCookingActive());
  const camera = () => !!(window.CountertopCamera && window.CountertopCamera.isOpen && window.CountertopCamera.isOpen());
  const night = () => NIGHT.mode === "night" || !!(config && config.effective && config.effective.night);

  function saveHold(value){
    hold = value;
    try {
      if (hold) localStorage.setItem(storageKey, JSON.stringify(hold));
      else localStorage.removeItem(storageKey);
    } catch(e){}
  }

  function report(mode, rule){
    const body = JSON.stringify({page:pageList()[PAGE], mode, rule:rule && rule.id});
    if (lastReport === body) return;
    lastReport = body;
    fetch("/context/report", {method:"POST", headers:{"Content-Type":"application/json"}, body}).catch(() => { lastReport = ""; });
  }

  function apply(){
    if (!started || !config || busy) return;
    if (hold && (hold.until && Date.now() >= hold.until || !pageList().includes(hold.page))) saveHold(null);
    const rule = config.effective;
    const paused = hold && !(rule && rule.override);
    button.textContent = paused ? tr("Automatic switching paused") : (rule ? rule.name : tr("Dashboard modes"));
    button.setAttribute("aria-expanded", String(!menu.hidden));
    if (camera()) return report("camera", rule);
    if (cooking()) return report("cooking", rule);
    if (EDIT.on) return;
    if (NIGHT.mode === "night") return report("night", rule);
    const target = paused ? hold.page : (rule ? pageKey(rule.page) : lastAuto ? "main" : "");
    const index = pageList().indexOf(target);
    if (index >= 0 && PAGE !== index){
      if (!paused && lastSwitch && Date.now() - lastSwitch < 15000) return;
      showPage(index);
      lastSwitch = Date.now();
    }
    if (!paused) lastAuto = rule ? rule.id : "";
    report(paused ? "manual" : "automatic", rule);
  }

  async function refresh(){
    if (busy || Date.now() < nextPoll) return;
    busy = true;
    nextPoll = Date.now() + 20e3;
    try { config = await getJSON("/context/status"); }
    catch(e){}
    finally { busy = false; }
    apply();
  }

  function manual(page, minutes=15){
    if (!started || !page) return;
    saveHold({page, until:minutes ? Date.now() + minutes * 60e3 : 0});
    apply();
  }

  function buildMenu(){
    const label = document.createElement("label");
    label.textContent = tr("Dashboard page");
    const select = document.createElement("select");
    pageList().forEach(p => select.append(new Option(pageLabel(p), p)));
    select.value = pageList()[PAGE];
    label.append(select); menu.replaceChildren(label);
    [[tr("Hold for 15 minutes"), 15], [tr("Hold for 30 minutes"), 30],
     [tr("Hold for one hour"), 60], [tr("Hold until resumed"), 0], [tr("Resume automatic switching"), -1]].forEach(([text, minutes]) => {
      const option = document.createElement("button");
      option.type = "button"; option.textContent = text;
      option.onclick = () => {
        menu.hidden = true;
        if (minutes < 0) { saveHold(null); apply(); }
        else manual(select.value, minutes);
        button.focus();
      };
      menu.append(option);
    });
  }

  function start(){
    if (started || PREVIEW || SOLO || STILL || !(SOURCES.contextRules || []).some(r => !r.disabled)) return;
    started = true;
    try { hold = JSON.parse(localStorage.getItem(storageKey) || "null"); } catch(e){}
    const wrapper = document.createElement("div"); wrapper.id = "dashboard-modes";
    button = document.createElement("button"); button.type = "button"; button.textContent = tr("Dashboard modes");
    button.setAttribute("aria-expanded", "false");
    menu = document.createElement("div"); menu.className = "dashboard-mode-menu"; menu.hidden = true;
    button.onclick = () => { if (menu.hidden) buildMenu(); menu.hidden = !menu.hidden; button.setAttribute("aria-expanded", String(!menu.hidden)); };
    wrapper.addEventListener("keydown", event => { if (event.key === "Escape") { menu.hidden = true; button.setAttribute("aria-expanded", "false"); button.focus(); } });
    wrapper.append(button, menu); document.body.append(wrapper);
    refresh();
    setInterval(() => { refresh(); apply(); }, 2500);
  }

  return {start, manual, night};
})();
