// One-button pens reserve hold for Quick Edit. Only the *action*, never ink,
// waits for the possible second press. The Pie owner bypasses this machine.
const HOLD=250, DOUBLE=250;
class SingleButtonPen {
  constructor(view, clock) { this.view=view; this.clock=clock; this.state='idle'; }
  get busy() { return this.state!=='idle'; }
  now() { return this.clock.performance.now(); }
  clearTimer() {
    if (this.timer!=null) this.clock.clearTimeout(this.timer);
    this.timer=null;
  }
  cancel() {
    this.clearTimer();
    const edit=this.state==='edit';
    this.state='idle';this.pending=null;this.contact=null;this.id=null;
    if (edit) this.view.toolHost?.endQuickEdit();
  }
  available() {
    const v=this.view;
    return v.ready && !v.closing && !v.inputBlocked() && require('../active-view').isActive(v) &&
      !v.drawing && !v.panState && !v.pieMenu?.isOpen && !v.engine.document.captureInk && !v.markdownEmbeds?.reading &&
      !v.smoothingPanel?.pinned && !v.upperButton.press && !v.colorPicker?.session && !v.flashcards?.busy && !v.widthSession &&
      !v.tagPicker?.session && !v.filePicker?.session && !v.embedPicker?.session && !v.strokeLinks?.menu && !v.flashcards?.menu;
  }
  snapshot() {
    const v=this.view;
    return {document:v.engine.document,history:v.engine.history.revision,version:v.changeVersion,leaf:v.leaf,
      tool:v.toolHost?.mode,pen:v.penId,sketch:v.sketchMode,suggestion:v.symbolSuggestion?.target?.suggestion,
      shape:v.alternativeMenu?.target?.stroke,menu:v.alternativeMenu?.scope?.invocation};
  }
  valid() {
    if (!this.pending || !this.available()) return false;
    const next=this.snapshot();return Object.keys(next).every(key=>next[key]===this.pending[key]);
  }
  commit() {
    const apply=this.valid() && !this.pending.tool && (this.pending.shape || this.pending.suggestion);
    this.cancel();
    if (apply) this.view.confirmAlternativeAction();
  }
  down(event) {
    if (this.state==='wait' && this.now()-this.upAt>=DOUBLE) this.commit();
    const second=this.state==='wait' && this.valid();
    this.cancel();
    if (!this.available()) return;
    this.id=event.pointerId;this.start=this.now();this.time=event.timeStamp;
    this.state=second?'second':'pressed';this.pending=this.snapshot();
    const hold=()=>{
      const remaining=HOLD-(this.now()-this.start);
      if (remaining>0) {this.timer=this.clock.setTimeout(hold,Math.ceil(remaining));return;}
      this.timer=null;
      if (this.valid() && this.view.preferences?.quickEditEnabled!==false && this.view.toolHost?.beginQuickEdit()) this.state='edit';
      else this.state='consumed';
    };
    this.timer=this.clock.setTimeout(hold,HOLD);
  }
  up(event) {
    if (!this.busy || this.state==='wait') return;
    const elapsed=event.timeStamp-this.time;
    if (this.state==='edit' || this.state==='consumed' || (elapsed>0?elapsed:this.now()-this.start)>=HOLD || !this.valid()) {
      this.cancel();return;
    }
    if (this.state==='second') {
      this.cancel();
      if (this.view.canToggleSketch()) this.view.setSketchMode(!this.view.sketchMode);
      return;
    }
    this.clearTimer();this.state='wait';this.upAt=this.now();this.pending=this.snapshot();
    this.timer=this.clock.setTimeout(()=>this.commit(),DOUBLE);
  }
  tip(event, down) {
    const host=this.view.toolHost;
    if (this.state!=='edit') { this.cancel();return false; }
    if (down && this.contact==null) {
      this.contact=event.pointerId;this.view.flushPendingHighlight();host.pointerDown(event);
    } else if (this.contact===event.pointerId) {
      if (!down) {this.contact=null;host.pointerUp(event);}
      else if (event.type!=='pointerrawupdate') host.pointerMove(event);
    }
    return true;
  }
}
module.exports={SingleButtonPen};
