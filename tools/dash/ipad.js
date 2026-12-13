/* Classic iPad uses the same grid, tiles, and editor as the other presets. */
const ipadDisplay = (() => {
  const idleMinutes = {"15 minutes":15, "30 minutes":30, "1 hour":60, "2 hours":120, "4 hours":240};
  const peekSeconds = {"30 seconds":30, "1 minute":60, "5 minutes":300, "15 minutes":900};
  const icons = {month:"▦", week:"☷", meals:"♨", sports:"◉", home:"⌂", photos:"▧", page:"◇"};
  const stateKey = "countertop.ipad-display.v1";
  let state = {home:"month", page:"", last:0}, zone = "America/Phoenix", nav, clock, lastSave = 0, lastReport = 0;
  let swipeStart = null, ignoreClickUntil = 0, lastClock = "", started = false;
  const protectedDisplay = () => EDIT.on || !!(window.countertopCookingActive && window.countertopCookingActive()) ||
    !!(window.CountertopCamera && window.CountertopCamera.isOpen());
  const section = () => document.querySelector('#pages > .page[aria-hidden="false"]');
  const current = () => pages()[PAGE] || "main";

  function pages(){
    const items = cpages().filter(p => p.on !== false && (p.profile === "ipad" || p.profile === "both"));
    return items.length ? items.map(pgKey) : ["main"];
  }

  function calendar(kind){
    return pages().find(key => (gridOf(key) || {}).homeView === kind);
  }

  function homePage(){
    const setting = S("ipad").home;
    const kind = setting === "Always Week" ? "week" : setting === "Always Month" ? "month" : state.home;
    return calendar(kind) || calendar("month") || calendar("week") || pages()[0];
  }

  function duration(){
    const opts = S("ipad");
    if (opts.home === "Never return" || opts.idle === "Never") return Infinity;
    return (idleMinutes[opts.idle] || 120) * 60e3;
  }

  function save(force){
    if (PREVIEW) return;
    const now = Date.now();
    if (force || !lastSave || now - lastSave > 10e3){
      store.set(stateKey, state);
      lastSave = now;
    }
  }

  function activity(event){
    if (PREVIEW || (event && !event.isTrusted)) return;
    state.last = Date.now();
    save(false);
  }

  function go(key, manual){
    const at = pages().indexOf(key);
    if (at < 0) return;
    if (manual){
      activity();
      const kind = (gridOf(key) || {}).homeView;
      if (kind === "month" || kind === "week") state.home = kind;
      if (S("ipad").contextPages) dashboardContext.manual(key, idleMinutes[S("ipad").override] || 120);
    }
    if (PAGE !== at) showPage(at);
    if (manual) save(true);
  }

  function paint(){
    const selected = current();
    const display = NIGHT.mode !== "night";
    document.querySelectorAll("#pages > .page").forEach(el => {
      const key = el.id === "p1" ? "main" : "c:" + el.dataset.page;
      const active = display && key === selected;
      el.setAttribute("aria-hidden", String(!active));
      if ("inert" in el) el.inert = !active && !EDIT.on;
    });
    if (!nav) return;
    nav.hidden = S("ipad").navigation === false || !display || EDIT.on;
    nav.querySelectorAll("button").forEach(button => {
      if (button.dataset.page === selected) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  }

  function changed(){
    if (!started) return;
    state.page = current();
    paint();
    save(true);
  }

  function rebuildNav(){
    if (!nav) return;
    nav.textContent = "";
    for (const key of pages()){
      const cfg = gridOf(key) || {};
      const b = document.createElement("button"); b.type = "button"; b.dataset.page = key;
      const title = document.createElement("span"), glyph = document.createElement("span");
      title.textContent = tr(cfg.navLabel || cfg.name || "Home");
      glyph.textContent = icons[cfg.navIcon] || icons.page;
      glyph.setAttribute("aria-hidden", "true"); glyph.className = "ipad-icon";
      b.setAttribute("aria-label", title.textContent);
      b.append(glyph, title); b.addEventListener("click", () => go(key, true)); nav.append(b);
    }
    paint();
  }

  function measure(){
    const viewport = window.visualViewport;
    const height = viewport && viewport.scale === 1 ? viewport.height : innerHeight;
    document.documentElement.style.setProperty("--ipad-height", Math.round(height) + "px");
  }

  function formatDate(date, options){
    try { return new Intl.DateTimeFormat(I18N.locale, Object.assign({timeZone:zone}, options)).format(date); }
    catch(e){ return date.toLocaleString(I18N.locale, options); }
  }

  function hour(date){
    try {
      const time = new Intl.DateTimeFormat("en-GB", {timeZone:zone, hour:"numeric", hourCycle:"h23"});
      return Number(time.formatToParts(date).find(part => part.type === "hour").value) % 24;
    }catch(e){ return date.getHours(); }
  }

  function nightAt(h, start, end){
    return start !== end && (start > end ? h >= start || h < end : h >= start && h < end);
  }

  function quietHours(date = new Date()){
    const opts = S("ipad");
    return opts.night !== false && nightAt(hour(date), +opts.nightStart, +opts.nightEnd);
  }

  function nightTick(date){
    const opts = S("ipad"), now = date.getTime();
    const scheduled = !PREVIEW && quietHours(date);
    const before = NIGHT.mode;
    const daytime = !scheduled || now < NIGHT.peekUntil || protectedDisplay();
    NIGHT.mode = daytime ? "day" : "night";
    if (before !== NIGHT.mode){
      document.documentElement.classList.toggle("ipad-night", !daytime);
      clock.hidden = daytime;
      if (daytime) go(homePage(), false);
      paint(); render();
    }
    if (daytime) return;
    const value = formatDate(date, {hour:"numeric", minute:"2-digit", hour12:!S("general").h24});
    if (lastClock !== value){
      lastClock = value;
      clock.firstChild.textContent = value;
      clock.lastChild.textContent = opts.nightDate ? formatDate(date, {weekday:"long", month:"long", day:"numeric"}) : "";
    }
  }

  function tick(date){
    if (!started) return;
    nightTick(date);
    const page = section();
    const heldEmbed = S("ipad").iframeHold && page && page.querySelector("iframe[data-ipad-home]");
    const atHome = current() === calendar("month") || current() === calendar("week");
    if (!PREVIEW && NIGHT.mode === "day" && !atHome && !protectedDisplay() && !heldEmbed && date.getTime() - state.last >= duration()) go(homePage(), false);
    if (PREVIEW || document.hidden || Date.now() - lastReport < 60e3) return;
    lastReport = Date.now();
    fetch("/report", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({task:"ipad-status", ok:true, result:{
      profile:"classic-ipad", page:current(), home:state.home, lastInteraction:state.last, idleMinutes:Number.isFinite(duration()) ? duration()/60e3 : null,
      width:innerWidth, height:innerHeight, standalone:matchMedia("(display-mode: standalone)").matches || navigator.standalone === true,
      secure:window.isSecureContext === true, wakeLock:!!navigator.wakeLock, browser:navigator.userAgent}})}).catch(() => {});
  }

  function start(timezone){
    if (started) return;
    started = true;
    zone = timezone || zone;
    if (!PREVIEW){
      const stored = store.get(stateKey, {});
      if (stored && typeof stored === "object") state = Object.assign(state, stored);
    }
    if (!Number.isFinite(state.last) || state.last <= 0) state.last = Date.now();
    const opts = S("ipad"), root = document.documentElement;
    root.classList.toggle("ipad-compact", opts.compact === true);
    root.classList.toggle("ipad-icons", opts.navStyle === "Icons only");
    root.classList.toggle("ipad-no-nav", opts.navigation === false);
    root.classList.toggle("ipad-motion", opts.motion === true && !opts.reducedMotion);
    root.style.setProperty("--ipad-clock-light", String(Math.max(5, Math.min(70, +opts.nightDim || 20))) + "%");
    measure(); addEventListener("resize", measure);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", measure);
    nav = document.createElement("nav"); nav.id = "ipad-nav"; nav.setAttribute("aria-label", tr("Dashboard pages"));
    document.body.append(nav);
    clock = document.createElement("button"); clock.id = "ipad-night-clock"; clock.type = "button"; clock.hidden = true;
    clock.setAttribute("aria-label", tr("Wake the dashboard")); clock.append(document.createElement("span"), document.createElement("small"));
    clock.onclick = () => { NIGHT.peekUntil = Date.now() + (peekSeconds[opts.nightPeek] || 300) * 1000; activity(); tick(new Date()); };
    document.body.append(clock);
    if (!PREVIEW){
      const resume = state.page && pages().includes(state.page) && Date.now() - state.last < duration();
      go(resume ? state.page : homePage(), false);
    }
    rebuildNav();
    for (const event of ["pointerdown", "touchstart", "keydown", "wheel"]){
      document.addEventListener(event, activity, {capture:true, passive:true});
    }
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { tick(new Date()); render(); } });
    document.addEventListener("touchstart", event => {
      swipeStart = null;
      if (!S("ipad").swipe || PREVIEW || protectedDisplay() || NIGHT.mode === "night" || event.touches.length !== 1 ||
          event.target.closest("#ipad-nav,input,select,textarea,label,iframe,a,[contenteditable],[role=slider],[data-no-swipe]")) return;
      const t = event.touches[0]; if (t.clientX > 30 && t.clientX < innerWidth - 30) swipeStart = [t.clientX, t.clientY, Date.now()];
    }, {passive:true});
    document.addEventListener("touchend", event => {
      const origin = swipeStart; swipeStart = null;
      if (!origin || !event.changedTouches.length || protectedDisplay() || Date.now() - origin[2] > 900) return;
      if (window.getSelection && String(window.getSelection()).length) return;
      const t = event.changedTouches[0], dx = t.clientX - origin[0], dy = t.clientY - origin[1];
      const at = PAGE + (dx < 0 ? 1 : -1);
      if (Math.abs(dx) >= 65 && Math.abs(dx) > Math.abs(dy) * 1.6 && pages()[at]){
        ignoreClickUntil = Date.now() + 350;
        go(pages()[at], true);
      }
    }, {passive:true});
    document.addEventListener("touchcancel", () => { swipeStart = null; }, {passive:true});
    document.addEventListener("click", event => { if (Date.now() < ignoreClickUntil) { event.preventDefault(); event.stopImmediatePropagation(); } }, true);
    if (opts.contextPages) dashboardContext.start();
    tick(new Date());
  }

  return {start, changed, rebuildNav, pages, tick, nightAt, quietHours, paint};
})();
