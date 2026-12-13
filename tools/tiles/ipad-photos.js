/* Tablet photo frame using the album entries prepared by Countertop. */
function ipadPhotoClock(el, tile){
  const clock = el.querySelector(".ipad-photo-clock");
  if (clock && tile.s.clock) clock.textContent = new Date().toLocaleTimeString(tile.locale || [], {timeZone:ipcalZone, hour:"numeric", minute:"2-digit"});
}

function ipadPhotoShow(el, tile, offset=0){
  const photos = el._ipadPhotosData && el._ipadPhotosData.photos || [];
  const image = el.querySelector(".ipad-photo-image");
  if (!image || !photos.length) return;
  el._ipadPhotoIndex = ((el._ipadPhotoIndex || 0) + offset + photos.length) % photos.length;
  const photo = photos[el._ipadPhotoIndex];
  const unavailable = el.querySelector(".ipad-photo-unavailable");
  unavailable.hidden = true;
  image.onerror = () => { unavailable.hidden = false; };
  image.src = photo.url;
  image.alt = photo.caption || tile.name;
  const caption = el.querySelector(".ipad-photo-caption");
  const date = photo.date && new Date(photo.date);
  caption.textContent = tile.s.captions === false ? "" : [photo.caption, date && !isNaN(date) ? date.toLocaleDateString(tile.locale || [], {year:"numeric", month:"short", day:"numeric"}) : ""].filter(Boolean).join(" · ");
  caption.hidden = !caption.textContent;
}

function ipadPhotoTimer(el, tile){
  clearInterval(el._ipadPhotoTimer);
  clearInterval(el._ipadClockTimer);
  if (!el._ipadPhotosVisible) return;
  const photos = el._ipadPhotosData && el._ipadPhotosData.photos || [];
  if (!el._ipadPhotoPaused && photos.length > 1){
    const interval = Math.max(10, Math.min(3600, Number(tile.s.interval) || 45)) * 1000;
    el._ipadPhotoTimer = setInterval(() => ipadPhotoShow(el, tile, 1), interval);
  }
  if (tile.s.clock){
    ipadPhotoClock(el, tile);
    el._ipadClockTimer = setInterval(() => ipadPhotoClock(el, tile), 15e3);
  }
}

Tile("ipad-photos", {
  api:1, title:"Photos", cat:"Photos & video", cls:"m-ipad-photos", size:[24, 18, 12, 9], feeds:["photos"], noFit:true, card:false,
  desc:"A full-size native photo frame for an iPad or tablet, using your approved photo album.",
  settings:{
    album:{type:"source", kind:"albums", label:"Album", default:""},
    interval:{type:"int", label:"Seconds per photo", default:45, min:10, max:3600},
    fit:{type:"choice", label:"Photo fit", choices:["Fit", "Fill"], default:"Fit"},
    captions:{type:"bool", label:"Show date and caption", default:true},
    clock:{type:"bool", label:"Show clock", default:false}
  },
  render(el){
    const data = (this.feed("albums") || {})[this.s.album || ""], photos = data && data.photos || [];
    if (el._ipadPhotosData === data && el.firstChild) return;
    const previous = (el._ipadPhotosData && el._ipadPhotosData.photos || [])[el._ipadPhotoIndex || 0];
    el._ipadPhotosData = data;
    el._ipadPhotoIndex = Math.max(0, photos.findIndex(photo => previous && photo.url === previous.url));
    if (!photos.length){
      const message = !(SOURCES.albums || []).length ? this.t("Add a photo album in Setup") : data && data.error || this.t("Loading photos…");
      el.innerHTML = '<div class="ipad-photo-empty">' + this.esc(message) + '</div>';
      ipadPhotoTimer(el, this);
      return;
    }
    el.innerHTML = '<div class="ipad-photo-stage"><img class="ipad-photo-image' + (this.s.fit === "Fill" ? "" : " ipad-photo-fit") + '" alt="" decoding="async"><p class="ipad-photo-unavailable" hidden>' + this.esc(this.t("Photo unavailable")) + '</p><div class="ipad-photo-caption" hidden></div><time class="ipad-photo-clock"' +
      (this.s.clock ? '' : ' hidden') + '></time></div>' + (photos.length > 1 ?
      '<div class="ipad-photo-controls"><button type="button" data-photo-motion="-1">' + this.esc(this.t("Previous photo")) + '</button><button type="button" data-photo-motion="pause">' +
      this.esc(this.t(el._ipadPhotoPaused ? "Resume slideshow" : "Pause slideshow")) + '</button><button type="button" data-photo-motion="1">' + this.esc(this.t("Next photo")) + '</button></div>' : "");
    if (el._ipadPhotosVisible){ ipadPhotoShow(el, this); ipadPhotoTimer(el, this); }
  },
  show(el){
    el._ipadPhotosVisible = true;
    ipadPhotoShow(el, this);
    ipadPhotoTimer(el, this);
  },
  hide(el){
    el._ipadPhotosVisible = false;
    ipadPhotoTimer(el, this);
    const image = el.querySelector(".ipad-photo-image");
    if (image) image.removeAttribute("src");
  },
  tap(event, el){
    const button = event.target.closest("[data-photo-motion]");
    if (!button) return;
    const action = button.dataset.photoMotion;
    if (action === "pause"){
      el._ipadPhotoPaused = !el._ipadPhotoPaused;
      button.textContent = this.t(el._ipadPhotoPaused ? "Resume slideshow" : "Pause slideshow");
    } else ipadPhotoShow(el, this, Number(action));
    ipadPhotoTimer(el, this);
  }
});
