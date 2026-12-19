// A rejected contact is quarantined for its whole lifetime. Hover and the
// absence of a usable contact ellipse (e.g. 1x1) are not evidence of a palm.
class PalmRejection {
  constructor(view) { this.view=view; this.until=-Infinity; }
  penUp(now) { this.until=now+125; }
  reject(event,now) {
    const v=this.view;
    if (v.drawing || v.inputRouter.tipId!=null || v.hardwareEraser?.active || v.pieMenu?.isOpen ||
        v.panState || v.lowerKeyHeld || v.upperButton.press || v.singleButton.busy || v.toolHost?.busy ||
        v.alternativeButton.press || v.flashcards?.busy || v.widthSession || v.colorPicker?.session ||
        v.foldEditor?.session || v.smoothingPanel?.pinned || v.engine.document.captureInk) return 'other-owner';
    if (!v.input.palm) return;
    if (now<this.until) return 'after-pen';
    const w=event.width,h=event.height;
    if (w*h>=1600 && Math.max(w,h)>=48 || Math.max(w,h)>=64 && Math.min(w,h)>=10) return 'palm-size';
  }
}
module.exports={PalmRejection};
