/* A deliberately narrow Home Assistant dashboard view for a tablet page.
   The server publishes embedUrl only after it has checked the configured origin. */
function ipadHomeURL(value){
  try{
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:" || url.username || url.password) return "";
    return url.href;
  }catch(e){ return ""; }
}

function ipadHomeSource(tile){
  const id = tile.s.connection || "";
  return (SOURCES.homeassistant || []).find(source => id ? source.id === id : !!source.embedUrl) || null;
}

function ipadHomeRelease(el){
  clearTimeout(el._ipadHomeWait);
  const frame = el && el.querySelector("iframe");
  if (frame) frame.removeAttribute("src");
}

Tile("ipad-home", {
  api:1, title:"Home", cat:"Home", cls:"m-ipad-home", size:[24, 18, 12, 9], noFit:true,
  desc:"A trusted Home Assistant dashboard view with a direct-link fallback for tablets.",
  settings:{
    connection:{type:"source", kind:"homeassistant", label:"Home Assistant connection", default:"", share:false},
    title:{type:"text", label:"Title", default:"Home", share:false},
    showLink:{type:"bool", label:"Show direct link", default:true}
  },
  render(el){
    const source = ipadHomeSource(this), url = ipadHomeURL(source && source.embedUrl);
    const title = this.s.title || source && source.name || this.t("Home");
    if (el._ipadHomeURL === url && el._ipadHomeTitle === title && el.firstChild) return;
    const esc = this.esc.bind(this);
    ipadHomeRelease(el);
    el._ipadHomeURL = url;
    el._ipadHomeTitle = title;
    el.innerHTML = '<h3>' + esc(title) + '</h3><div class="ipad-home-stage">' +
      (url ? '<iframe data-ipad-home title="' + esc(title) + '" referrerpolicy="no-referrer"></iframe><p class="ipad-home-status" role="status" hidden></p>' :
        '<div class="ipad-home-empty">' + esc(this.t("Choose a trusted Home Assistant view in Controls")) + '</div>') +
      '</div>' + (url && this.s.showLink !== false ? '<a class="ipad-home-link" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' +
        esc(this.t("Open Home Assistant")) + '</a>' : '');
  },
  show(el){
    const frame = el.querySelector("iframe"), status = el.querySelector(".ipad-home-status");
    if (!frame || !el._ipadHomeURL) return;
    status.textContent = this.t("Loading Home Assistant…");
    status.hidden = false;
    frame.onload = () => { clearTimeout(el._ipadHomeWait); status.hidden = true; };
    el._ipadHomeWait = setTimeout(() => { status.textContent = this.t("Home Assistant is taking a while. Try the direct link."); }, 12000);
    frame.src = el._ipadHomeURL;
  },
  hide(el){ ipadHomeRelease(el); }
});
