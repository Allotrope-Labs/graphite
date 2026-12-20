const {buttonsOf,PointerState}=require('./pointer-state');

class HardwareEraser {
  constructor(view,clock) {
    this.view=view;this.clock=clock;this.pen=new PointerState();
    this.preview=()=>{
      this.frame=null;
      if (this.active) this.view.paintEraseTargets(this.targets());
    };
  }
  get active() { return !!this.contact; }
  targets() {
    const c=this.contact;
    return this.view.engine.previewEraseTargets(c.points,c.state,c.sketch);
  }
  begin(e) {
    const v=this.view;
    if (!v.input.eraser || !v.ready || v.engine.document.captureInk || v.widthSession || v.flashcards?.busy ||
        v.panState || v.lowerKeyHeld || v.drawing || v.toolHost?.busy || v.colorPicker?.session) return false;
    v.stopSmoothNavigation();v.stopPanInertia();v.flushPendingHighlight();
    v.inkTiles?.hide();
    v.pieMenu?.cancel();v.strokeLinks?.dismissForPan();v.markdownEmbeds?.cancelTap();
    v.clearRecentPanInk();v.resetLowerTaps();v.alternativeMenu?.close();
    try { v.svg.setPointerCapture(e.pointerId); } catch { return false; }
    this.contact={id:e.pointerId,document:v.engine.document,revision:v.engine.history.revision,sketch:v.sketchMode,
      rect:v.svg.getBoundingClientRect(),points:[],state:{eraseMode:'hardware',active:true}};
    v.pauseRecognition();
    return true;
  }
  append(sample) {
    const c=this.contact,last=c.points.at(-1);
    if (!Number.isFinite(sample.clientX) || !Number.isFinite(sample.clientY) || sample.timeStamp<last?.t) return;
    const p=this.view.getPoint(sample,c.rect);
    if (!last || p.x!==last.x || p.y!==last.y) c.points.push(p);
  }
  pointer(e) {
    const v=this.view,id=e.pointerId,down=!!(buttonsOf(e)&32);
    if (this.active && id!==this.contact.id) return 'other-eraser';
    if (e.type==='pointercancel'||e.type==='lostpointercapture') {
      if (e.type!=='lostpointercapture' || !v.svg.hasPointerCapture(id)) this.cancel();
      return 'cancelled';
    }
    if (e.type==='pointerdown') this.blocked=null;
    if (this.blocked===id) { if (!down) this.blocked=null;return 'cancelled'; }
    if (!this.pen.update(e)) return 'stale-copy';
    if (!this.active && (!down || !this.begin(e))) {this.blocked=id;return 'eraser-unavailable';}
    const c=this.contact;
    if (v.engine.document!==c.document || v.engine.history.revision!==c.revision || v.engine.document.captureInk) {
      this.cancel();return 'document-changed';
    }
    const samples=e.getCoalescedEvents?.();
    if (samples) for (const sample of samples) this.append(sample);
    this.append(e);
    if (down && e.type!=='pointerup') {
      if (this.frame==null) this.frame=this.clock.requestAnimationFrame(this.preview);
      return;
    }
    try {
      const targets=this.targets();
      if (!targets.strokeIds.length && !targets.highlightIds.length) return;
      v.engine.applyEraseTargets(targets);
      v.toolHost?.updateBBox();v.syncStrokeChange();v.markDirty();v.updateHint();
    } finally { this.finish(); }
  }
  cancel() {
    if (this.active) { this.blocked=this.contact.id;this.finish(); }
  }
  finish() {
    const v=this.view,id=this.contact.id;
    this.contact=null;this.pen.reset();
    if (this.frame!=null) this.clock.cancelAnimationFrame(this.frame);
    this.frame=null;v.clearErasePreview();
    if (v.svg.hasPointerCapture(id)) v.svg.releasePointerCapture(id);
    v.touch.penUp();v.resumeRecognition();v.applyIdleHardware();
  }
}
module.exports={HardwareEraser};
