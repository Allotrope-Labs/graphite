// CSS cannot disable Web Animations. Keep one live preference shared by all
// surfaces in a window so system reduced motion and the plugin toggle agree.
class MotionPreference {
  constructor(win,enabled=true){this.enabled=enabled;this.listeners=new Set();this.setWindow(win);}
  get matches(){return !this.enabled||!!this.system?.matches;}
  addEventListener(type,listener){if(type==="change")this.listeners.add(listener);}
  removeEventListener(type,listener){if(type==="change")this.listeners.delete(listener);}
  notify(){for(const listener of this.listeners)listener({matches:this.matches,media:"(prefers-reduced-motion: reduce)"});}
  setEnabled(enabled){const previous=this.matches;this.enabled=enabled;if(previous!==this.matches)this.notify();}
  setWindow(win){const previous=this.matches;this.system?.removeEventListener?.("change",this.change);this.system=win?.matchMedia?.("(prefers-reduced-motion: reduce)");this.change=()=>this.notify();this.system?.addEventListener?.("change",this.change);if(previous!==this.matches)this.notify();}
  destroy(){this.system?.removeEventListener?.("change",this.change);this.listeners.clear();}
}
module.exports={MotionPreference};
