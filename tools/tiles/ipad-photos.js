/* Tablet-friendly native photo frame. It only uses album entries already prepared by Countertop,
   including the server-proxied Immich previews, so no photo credentials reach the browser. */
function ipadPhotosClear(el){
  if (!el) return;
  clearInterval(el._ipadPhotosTimer); clearTimeout(el._ipadPhotosRetry);
  el._ipadPhotosTimer = el._ipadPhotosRetry = 0;
  if (el._ipadPhotosLoader) el._ipadPhotosLoader.src = "";
  el._ipadPhotosLoader = null;
  el._ipadPhotosLive = false;
  const image = el.querySelector(".ipad-photo-image");
  if (image) image.removeAttribute("src");
}

function ipadPhotosShow(tile, el, advance){
  const data = el._ipadPhotosData, photos = data && data.photos || [];
  if (!el._ipadPhotosLive || !photos.length) return;
  if (advance || el._ipadPhotosIndex == null) el._ipadPhotosIndex = (Number(el._ipadPhotosIndex || 0) + (advance ? 1 : 0)) % photos.length;
  const photo = photos[el._ipadPhotosIndex], image = el.querySelector(".ipad-photo-image");
  if (!photo || !image) return;
  if (el._ipadPhotosLoader) el._ipadPhotosLoader.src = "";
  const loader = el._ipadPhotosLoader = new Image();
  loader.onload = () => {
    if (!el._ipadPhotosLive || el._ipadPhotosLoader !== loader) return;
    image.src = photo.url;
    image.alt = photo.caption || data.album || tile.name || "Photo";
    image.classList.toggle("ipad-photo-fit", tile.s.fit === "Fit");
    const caption = el.querySelector(".ipad-photo-caption");
    if (caption){
      caption.textContent = tile.s.captions === false ? "" : photo.caption || data.album || "";
      caption.hidden = !caption.textContent;
    }
  };
  loader.onerror = () => {
    if (el._ipadPhotosLive && el._ipadPhotosLoader === loader) el._ipadPhotosRetry = setTimeout(() => ipadPhotosShow(tile, el, true), 1000);
  };
  loader.src = photo.url;
}

function ipadPhotosClock(el){
  const clock = el.querySelector(".ipad-photo-clock");
  if (clock && !clock.hidden) clock.textContent = new Date().toLocaleTimeString([], {hour:"numeric", minute:"2-digit"});
}

function ipadPhotosStart(tile, el){
  const data = el._ipadPhotosData;
  if (!data || !(data.photos || []).length) return;
  ipadPhotosClear(el); el._ipadPhotosLive = true;
  ipadPhotosShow(tile, el, false); ipadPhotosClock(el);
  const seconds = Math.max(10, Math.min(3600, Number(tile.s.interval || 45)));
  let next = Date.now() + seconds * 1000;
  el._ipadPhotosTimer = setInterval(() => {
    if (!el._ipadPhotosLive) return;
    ipadPhotosClock(el);
    if (Date.now() >= next){ next = Date.now() + seconds * 1000; ipadPhotosShow(tile, el, true); }
  }, 1000);
}

Tile("ipad-photos", {
  api:1, title:"Photos", cat:"Photos & video", cls:"m-ipad-photos", size:[24, 18, 12, 9], feeds:["photos"], noFit:true,
  desc:"A full-size native photo frame for an iPad or tablet, using your approved photo album.",
  settings:{
    album:{type:"source", kind:"albums", label:"Album", default:""},
    interval:{type:"int", label:"Seconds per photo", default:45, min:10, max:3600},
    fit:{type:"choice", label:"Photo fit", choices:["Fill", "Fit"], default:"Fill"},
    captions:{type:"bool", label:"Show captions", default:true},
    clock:{type:"bool", label:"Show clock", default:false}
  },
  render(el){
    const album = this.s.album || "", data = (this.feed("albums") || {})[album];
    const photos = data && data.photos || [];
    ipadPhotosClear(el); el._ipadPhotosData = data || null; el._ipadPhotosIndex = -1;
    if (!photos.length){
      const message = !(SOURCES.albums || []).length ? this.t("Add a photo album in Setup") : data && data.error || this.t("Loading photos…");
      el.innerHTML = '<h3>' + this.esc(this.name) + '</h3><div class="ipad-photo-empty">' + this.esc(message) + '</div>';
      return;
    }
    el.innerHTML = '<div class="ipad-photo-stage"><img class="ipad-photo-image" alt=""><div class="ipad-photo-caption" hidden></div><time class="ipad-photo-clock"' +
      (this.s.clock ? '' : ' hidden') + '></time></div>';
    if (el._ipadPhotosWanted) ipadPhotosStart(this, el);
  },
  show(el){ el._ipadPhotosWanted = true; ipadPhotosStart(this, el); },
  hide(el){ el._ipadPhotosWanted = false; ipadPhotosClear(el); }
});
