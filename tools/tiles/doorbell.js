Tile("doorbell", {
  api:1, title:"Home Assistant camera", cat:"Home", size:[10, 6, 6, 4],
  desc:"Open an approved Home Assistant camera and return to the same dashboard when you're done.",
  settings:{camera:{type:"source", kind:"doorbells", label:"Camera", default:"", share:false}},
  render(el){
    const sources = this.sources("doorbells"), source = sources.find(s => s.id === this.s.camera) || (!this.s.camera && sources[0]);
    el.innerHTML = '<h3>' + this.esc(this.name) + '</h3>' + (source ?
      '<button type="button" style="min-height:44px;font:inherit" data-camera="' + this.esc(source.id) + '">' + this.esc(source.name) + '</button>' :
      '<div class="empty">' + this.esc(this.t("Choose a camera in Setup")) + '</div>');
  },
  tap(event){
    const button = event.target.closest("[data-camera]");
    if (button) window.CountertopCamera.open(button.dataset.camera);
  }
});
