/* Temporary Home Assistant camera overlay. It sits over the current page so an active
   cooking session or manually selected dashboard never needs a navigation round trip. */
window.CountertopCamera = (function(){
  let poll = 0, imageTick = 0, active = null, root = null, imageAt = 0;
  const pollEvery = 2500, imageEvery = 5000;
  const configured = () => !PREVIEW && !SOLO && Array.isArray(SOURCES.doorbells) && SOURCES.doorbells.length;
  const editing = () => typeof window.dashEditing === "function" && window.dashEditing();
  const cooking = () => !!(window.countertopCookingActive && window.countertopCookingActive());
  const night = () => IPAD_PROFILE ? ipadDisplay.quietHours() : dashboardContext.night();
  const allowed = a => !!a && !editing() && (!cooking() || !!a.interruptCooking) && (!night() || !!a.night);
  const same = (a, b) => a && b && a.id === b.id && a.expiresAt === b.expiresAt;

  function shell(){
    if (root) return root;
    root = document.createElement("section");
    root.id = "ct-camera";
    root.hidden = true;
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.innerHTML = '<div class="ct-camera-card"><header><div><span class="ct-camera-eyebrow">Camera</span><h2></h2></div><button type="button" aria-label="Dismiss camera">Dismiss</button></header><div class="ct-camera-picture"><img alt=""><div class="ct-camera-unavailable" hidden>Camera is unavailable</div></div></div>';
    root.querySelector("button").addEventListener("click", dismiss);
    root.querySelector("img").addEventListener("error", () => { const no = root && root.querySelector(".ct-camera-unavailable"); if (no) no.hidden = false; });
    document.body.appendChild(root);
    return root;
  }

  function hide(){
    if (root && !root.hidden){
      root.hidden = true;
      root.querySelector("img").removeAttribute("src");
      imageAt = 0;
    }
  }

  function imageURL(a){
    return "/camera/image?id=" + encodeURIComponent(a.id) + "&t=" + Math.floor(Date.now() / imageEvery);
  }

  function paint(force){
    if (IPAD_PROFILE && document.hidden){ hide(); return; }
    if (!active || active.expiresAt <= Date.now() || !allowed(active)){ hide(); return; }
    const el = shell(), title = el.querySelector("h2"), img = el.querySelector("img"), no = el.querySelector(".ct-camera-unavailable");
    title.textContent = active.name || "Camera";
    img.alt = (active.name || "Camera") + " snapshot";
    if (force || Date.now() - imageAt >= imageEvery){
      imageAt = Date.now(); no.hidden = true; img.src = imageURL(active);
    }
    el.hidden = false;
  }

  function setActive(next){
    const changed = !same(active, next);
    active = next || null;
    if (!active){ hide(); return; }
    paint(changed);
  }

  async function check(){
    if (IPAD_PROFILE && document.hidden){ hide(); return; }
    if (!configured()){ stop(); return; }
    try{
      const view = await getJSON("/camera/active");
      setActive(view && view.active);
    }catch(e){
      // A brief network outage must leave the current overlay alone until it expires locally.
      if (active && active.expiresAt <= Date.now()) setActive(null);
    }
  }

  function start(){
    if (!configured()){ stop(); return; }
    if (!poll){ poll = setInterval(check, pollEvery); imageTick = setInterval(() => paint(false), 1000); }
    check();
  }

  function stop(){
    if (poll) clearInterval(poll); if (imageTick) clearInterval(imageTick);
    poll = imageTick = 0; active = null; hide();
  }

  async function open(id){
    if (!configured() || !id) return;
    try{
      const response = await fetch("/camera/open", {method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({id:String(id)})});
      if (!response.ok) return;
      const view = await response.json();
      setActive(view && view.active); start();
    }catch(e){}
  }

  async function dismiss(){
    const id = active && active.id;
    setActive(null);
    try{ await fetch("/camera/dismiss", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({id:id || ""})}); }catch(e){}
  }

  window.addEventListener("countertop:camera", event => {
    const detail = event.detail;
    open(typeof detail === "string" ? detail : detail && detail.id);
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && poll) check(); });
  return {start, stop, open, dismiss, isOpen:() => !!root && !root.hidden};
})();
