const {singleButton}=require('./input-profile');
const {PointerState,buttonsOf}=require('./pointer-state');
const {SingleButtonPen}=require('./single-button-pen');
const {BARREL}=require('./button-sources');

class InputRouter {
  constructor(view,clock) {
    this.view=view;
    this.pen=new PointerState();
    this.single=new SingleButtonPen(view,clock);
    this.reset();
  }
  reset() {
    this.single.cancel();this.pen.reset();this.suppressed=null;this.tipId=null;this.chord=null;
    this.mouseCopy=this.buttonId=null;this.buttonAt=this.barrelAt=-Infinity;this.buttonMask=0;
    this.view.lowerSources.reset();this.view.touch?.reset();this.view.hardwareEraser?.cancel();
  }
  cancelSingle() {
    if (this.pen.buttons & 2) this.suppressed=this.pen.id;
    this.endTip(this.single.contact);
    this.single.cancel();this.view.lowerSources.reset();
  }
  leave(e) {
    if (e.pointerType!=='pen' || e.relatedTarget!==null) return;
    const v=this.view,id=e.pointerId;
    // A pen leaving hover range may never deliver the native button's up
    // edge. An already released single click still owns its double-click wait.
    if (id===this.single.id && this.single.state!=='wait') {
      this.cancelSingle();this.pen.reset();this.suppressed=null;
    }
    if (id===v.upperButton.penId || id===v.upperButton.press?.contact) {
      this.endTip(id);v.upperButton.reset();
    }
  }
  endTip(id) {
    if (id!=null && this.tipId===id) {
      this.tipId=null;
      this.view.touch.penUp();
    }
  }
  consume(event,reason) {
    if (event.cancelable) event.preventDefault();
    event.stopImmediatePropagation?.();
    this.view.inputDiagnostics?.record(event,reason?'ignored':'handled',reason);
    return true;
  }
  canvas(event) {
    const v=this.view,t=event.target;
    if (v.markdownEmbeds?.reading || v.foldEditor?.session) return false;
    if (t===v.svg) return true;
    return (t===v.scrollEl || v.svg.contains(t) || t===v.canvasLayer || t===v.surfaceEl || t===v.marginEl) &&
      !t?.closest?.('[data-graphite-ui],input,textarea,select,button,[role=button],[contenteditable=true]');
  }
  pointer(e) {
    const v=this.view, id=e.pointerId, type=e.type;
    if (!v.ready || !require('../active-view').isActive(v)) return false;
    if (e.pointerType==='touch') {
      if (!v.touch.owns(id) && (type!=='pointerdown' || !this.canvas(e))) return false;
      if (type==='pointerout') return false;
      const reason=v.touch.pointer(e);
      return this.consume(e,reason);
    }
    if (type==='pointerdown' && v.touch.active && this.canvas(e)) v.touch.interrupt();
    if (e.pointerType!=='pen' || e.isPrimary===false) {
      if (v.hardwareEraser.active && this.canvas(e)) return this.consume(e,'eraser-owner');
      if (e.pointerType==='mouse' && (e.button===2 || e.buttons&2 || this.mouseCopy===id)) {
        if (type==='pointerdown') this.mouseCopy=null;
        if (this.mouseCopy===id || (this.single.busy || v.pieMenu?.isOpen || v.drawing || v.nativeBarrel?.down || v.lowerKeyHeld ||
            e.timeStamp>=this.barrelAt && e.timeStamp-this.barrelAt<=80 && Math.hypot(e.clientX-this.barrelX,e.clientY-this.barrelY)<=4) && this.canvas(e)) {
          this.mouseCopy=e.buttons&2?id:null;
          return this.consume(e,'compatibility-mouse');
        }
      }
      if (type==='pointerdown' && this.single.busy) {this.single.cancel();this.pen.reset();v.lowerSources.reset();}
      return false;
    }
    // The ink handler consumes the coalesced packet. A previous button mask
    // or Surface chord still needs its release edge, even with only tip left.
    if (v.drawing && id===v.activePointerId && e.buttons===1 && e.button===-1 &&
        (type==='pointermove' || type==='pointerrawupdate') && !this.buttonMask && this.chord==null && !v.hardwareEraser.active) return false;
    const cancel=type==='pointercancel'||type==='lostpointercapture';
    const mask=buttonsOf(e);
    if (type==='lostpointercapture' && v.svg.hasPointerCapture(id)) return this.consume(e,'capture-transfer');
    // Don't let an older move recreate a side-button press after its raw up.
    // A regular move carrying ink still belongs to the coalesced ink path.
    if (!cancel && (mask & 38 || e.button===2 || e.button===1 || e.button===5 || this.buttonId===id)) {
      if (this.buttonId===id && e.timeStamp<this.buttonAt && (mask & 38 || v.nativeBarrel?.down || v.upperButton.penId===id))
        return this.consume(e,'stale-copy');
      if (this.buttonId!==id) this.buttonMask=0;
      if ((mask & 6) && v.touch.active && this.canvas(e)) v.touch.interrupt();
      if (mask & 38 || e.button===2 || e.button===1 || e.button===5 || this.buttonMask) {
        if (mask & 2 || this.buttonMask & 2) {this.barrelAt=e.timeStamp;this.barrelX=e.clientX;this.barrelY=e.clientY;}
        this.buttonId=id;this.buttonAt=e.timeStamp;this.buttonMask=mask & 38;
      }
    }
    if (v.hardwareEraser.active || (mask & 32) || e.button===5) {
      if (v.hardwareEraser.active || this.canvas(e)) {
        if (!v.hardwareEraser.active) {
          if (v.drawing || v.panState) return false;
          if (cancel || type==='pointerup' || !(mask & 32)) return false;
          if (this.single.busy) this.cancelSingle();
          v.upperButton.reset();v.touch?.interrupt();
        }
        const reason=v.hardwareEraser.pointer(e);
        return this.consume(e,reason);
      }
      return false;
    }
    if (type==='pointerdown' && (mask & 1) && this.canvas(e)) {
      this.tipId=id;
      if (this.single.state==='wait') this.single.cancel();
    }
    if (type==='pointerup'||cancel) this.endTip(id);
    if (v.pieMenu?.isOpen || v.pieMenu?.sectionButton?.isHeld) return false;
    if (!singleButton(v.input) || v.upperButton.press) return false;
    const button=this.single;
    if (cancel) {
      if (type==='lostpointercapture' && id===button.id && (button.state==='wait' || button.state==='edit' && button.contact==null))
        return this.consume(e,'expected-release');
      if (id===button.id || id===this.pen.id || id===this.chord) {
        button.cancel();this.pen.reset();v.lowerSources.reset();this.suppressed=null;this.chord=null;
      }
      return false;
    }
    if (v.drawing && v.activePointerId===id && (mask & 3)===3) this.chord=id;
    if (this.chord===id) {
      if (!this.pen.update(e,true)) return this.consume(e,'stale-copy');
      if (!(mask & 1)) {
        this.chord=null;this.endTip(id);this.pen.reset();
        if (mask & 2) this.suppressed=id;
        if (type==='pointerup') return false;
        v.onPointerEnd({type:'pointerup',button:0,buttons:0,pointerId:id,pointerType:'pen',target:e.target,
          isPrimary:true,pressure:0,timeStamp:e.timeStamp,clientX:e.clientX,clientY:e.clientY,preventDefault(){},stopPropagation(){}});
        return this.consume(e);
      }
      return false;
    }
    if (v.drawing || v.panState || v.lowerKeyHeld) return false;
    if (!(mask & 2) && !(this.pen.buttons & 2) && !button.busy && this.suppressed==null) return false;
    if (!this.canvas(e) && id!==button.id && id!==this.suppressed) return false;
    if (this.pen.id!==id && this.pen.id!=null && button.state!=='wait') {
      button.cancel();v.lowerSources.reset();this.suppressed=null;
    }
    // Raw updates carry button edges, but ToolHost draws the coalesced path
    // from pointermove, which can have the very same timestamp as raw.
    if (!this.pen.update(e,button.contact===id)) return this.consume(e,'stale-copy');
    if (this.suppressed===id) {
      if (!(mask & 2)) this.suppressed=null;
      if (type==='pointerdown' && mask===1) return false;
      return this.consume(e,'mapped-copy');
    }
    if (this.pen.pressed & 2) {
      if (!v.lowerSources.press(BARREL)) { this.suppressed=id;return this.consume(e,'mapped-copy'); }
      button.down(e);
    }
    if (button.state==='edit' && ((mask & 1)||button.contact!=null)) {
      if (this.pen.pressed & 1) {this.tipId=id;v.touch.interrupt();}
      if (this.pen.released & 1) this.endTip(id);
      button.tip(e,!!(mask & 1));
    }
    else if ((mask & 1) && button.busy) {
      // A confirmed tip before the hold threshold starts immediately. A chord
      // may add a tip on move rather than sending another pointerdown.
      button.cancel();v.lowerSources.reset();
      if (!(mask & 2) && type==='pointerdown') return false;
      this.tipId=this.chord=id;v.touch?.interrupt();
      v.onPointerDown({type:'pointerdown',pointerId:id,isPrimary:true,pointerType:'pen',target:e.target,
        button:0,buttons:1,timeStamp:e.timeStamp,clientX:e.clientX,clientY:e.clientY,pressure:e.pressure,
        preventDefault(){},stopPropagation(){}});
      return this.consume(e);
    }
    if (this.pen.released & 2) {
      v.lowerSources.finish();button.up(e);return this.consume(e);
    }
    return (mask & 2) ? this.consume(e) : false;
  }
}
module.exports={InputRouter};
