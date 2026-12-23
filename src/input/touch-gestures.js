const {PalmRejection}=require('./palm-rejection');
const {velocity,WINDOW_MS,DECAY_MS}=require('./navigation-velocity');
const TAP_SPREAD=100, TAP_DURATION=220, DRIFT=8, MOVE=6;

class TouchGestures {
  constructor(view,clock) {
    this.view=view;
    this.clock=clock;
    this.palm=new PalmRejection(view);
    this.contacts=new Map();
    this.frame=null;
    this.render=()=>this.draw();
  }
  get busy() { return !!(this.contacts.size || this.camera); }
  // Rejected fingers still need their up/cancel, but own no gesture.
  get active() { return !!(this.group || this.camera); }
  get navigating() { return !!this.camera; }
  owns(id) { return this.contacts.has(id); }
  penUp() { this.palm.penUp(this.clock.performance.now()); }
  cancelTap() {
    const v=this.view;
    if (v.strokeLinks) { v.strokeLinks.contact=null;v.strokeLinks.clearPending(); }
    v.markdownEmbeds?.cancelTap();
  }
  interrupt() {
    if (this.group) {
      this.cancelTap();
      for (const contact of this.group.fingers) contact.ignore='interrupted';
      this.group=null;
    }
    this.stopCamera();
  }
  release(id) {
    const svg=this.view.svg;
    this.contacts.delete(id);
    if (svg.hasPointerCapture?.(id)) svg.releasePointerCapture(id);
  }
  reset() {
    this.interrupt();
    for (const id of this.contacts.keys()) this.release(id);
    this.palm.until=-Infinity;
  }
  pointer(e) {
    const id=e.pointerId, v=this.view, now=this.clock.performance.now();
    if (e.type==='pointerdown') {
      if (this.contacts.has(id)) return 'duplicate-down';
      const ignore=this.palm.reject(e,now);
      const p={x:e.clientX,y:e.clientY,x0:e.clientX,y0:e.clientY,at:e.timeStamp,raw:-Infinity,ignore};
      this.contacts.set(id,p);
      try { v.svg.setPointerCapture(id); } catch { this.interrupt();this.release(id);return 'capture-failed'; }
      if (ignore) { if (this.group) this.interrupt();return ignore; }
      if (this.camera?.coast) this.stopCamera();
      if (!this.group) {
        v.stopSmoothNavigation();v.stopPanInertia();
        this.group={fingers:[p],started:now,tap:true,remaining:1,document:v.engine.document,revision:v.engine.history.revision};
        if (!v.sketchMode) {
          v.markdownEmbeds?.beginTap(e);
          if (!v.markdownEmbeds?.tapContact) v.strokeLinks?.begin(e);
        }
      } else {
        this.cancelTap();
        const g=this.group;
        g.fingers.push(p);g.remaining++;
        if (g.released!=null || g.fingers.length>3 || this.camera) { this.interrupt();return 'extra-contact'; }
        if (now-g.started>TAP_SPREAD) g.tap=false;
        if (g.fingers.length===2) {
          const a=g.fingers[0];
          g.x=(a.x+p.x)/2;g.y=(a.y+p.y)/2;g.distance=Math.hypot(a.x-p.x,a.y-p.y);
          g.zoom=v.zoom;g.paired=now;
        }
      }
      return;
    }
    const p=this.contacts.get(id);
    if (!p) return 'unowned';
    if (e.type==='lostpointercapture' && v.svg.hasPointerCapture?.(id)) return 'capture-transfer';
    if (e.type==='pointercancel'||e.type==='lostpointercapture') {
      if (!p.ignore) this.interrupt();
      this.release(id);return 'cancelled';
    }
    if (p.ignore) { if (e.type==='pointerup') this.release(id);return p.ignore; }
    const g=this.group, count=g.fingers.length;
    if (e.type!=='pointerup' && (e.timeStamp<p.at || e.type==='pointermove' && e.timeStamp<=p.raw)) return 'stale-copy';
    p.at=e.timeStamp;
    if (e.type==='pointerrawupdate') p.raw=p.at;
    if (g.tap && Math.hypot(e.clientX-p.x0,e.clientY-p.y0)>DRIFT) {g.tap=false;this.cancelTap();}
    p.x=e.clientX;p.y=e.clientY;
    if (count===2 && g.released==null) this.movePair(g,now);
    if (e.type!=='pointerup') {
      if (count===1 && g.tap) { v.strokeLinks?.moveContact(e);v.markdownEmbeds?.moveTap(e); }
      return;
    }
    this.release(id);
    g.released??=now;
    if (--g.remaining) {
      if (this.camera) this.finishMotion(now);
      return;
    }
    this.group=null;
    if (!g.tap) return;
    if (g.document!==v.engine.document || g.revision!==v.engine.history.revision) { this.cancelTap();return; }
    if (count===1) {
      if (!v.markdownEmbeds?.finishTap(e)) v.strokeLinks?.finishContact(e);
    } else if (now-g.started<=TAP_DURATION && now-g.released<=TAP_SPREAD) {
      if (count===2 && v.input.undo) v.undo();
      if (count===3 && v.input.redo) v.redo();
    }
  }
  movePair(g,now) {
    const [a,b]=g.fingers,v=this.view;
    const x=(a.x+b.x)/2,y=(a.y+b.y)/2,d=Math.hypot(a.x-b.x,a.y-b.y);
    const pan=Math.hypot(x-g.x,y-g.y)>=MOVE,pinch=Math.abs(d-g.distance)>=MOVE;
    if (pan || pinch) g.tap=false;
    if (!this.camera) {
      if (!(v.input.pan && pan || v.input.pinch && pinch && g.distance>0)) return;
      v.pauseNavigationWork();v.zoomButtonStep=null;
      this.camera={origin:g, samples:[{x:g.x,y:g.y,z:Math.log(g.zoom),t:g.paired}]};
    }
    const c=this.camera;
    c.x=v.input.pan?x:g.x;c.y=v.input.pan?y:g.y;
    c.z=Math.log(v.input.pinch && g.distance>0?Math.min(4,Math.max(.25,g.zoom*d/g.distance)):g.zoom);
    c.changed=now;
    if (this.frame==null) this.frame=this.clock.requestAnimationFrame(this.render);
  }
  sample(c) {
    const samples=c.samples;
    if (samples.at(-1).t===c.changed && samples.length>1) samples.pop();
    samples.push({x:c.x,y:c.y,z:c.z,t:c.changed});
    while (samples.length>2 && samples[1].t<c.changed-WINDOW_MS) samples.shift();
  }
  draw() {
    this.frame=null;
    const c=this.camera,v=this.view;
    if (!c) return;
    if (!v.ready || v.closing || v.inputBlocked() || v.app && !require('../active-view').isActive(v)) { this.reset();return; }
    if (!v.zoomPreview) v.beginZoomPreview({x:c.origin.x,y:c.origin.y},false);
    const screen=v.zoomPreview.screen;
    let distance=0;
    if (c.coast) {
      const decay=Math.exp(-(this.clock.performance.now()-c.start)/DECAY_MS);
      distance=DECAY_MS*(1-decay);
      if (decay*c.speed>.01 && v.canAnimateNavigation()) this.frame=this.clock.requestAnimationFrame(this.render);
    } else this.sample(c);
    screen.x=c.x+(c.vx||0)*distance;screen.y=c.y+(c.vy||0)*distance;
    v.previewZoom(Math.exp(c.z+(c.vz||0)*distance));
    if (c.coast && this.frame==null) this.stopCamera();
  }
  finishMotion(now) {
    const c=this.camera,v=this.view;
    if (this.frame!=null) { this.clock.cancelAnimationFrame(this.frame);this.draw(); }
    if (!this.camera) return;
    const speed=v.input.inertia && v.canAnimateNavigation() && velocity(c.samples,now);
    if (!speed) {this.stopCamera();return;}
    const scale=Math.max(1,Math.hypot(speed.vx,speed.vy)/4);
    c.vx=speed.vx/scale;c.vy=speed.vy/scale;c.vz=Math.max(-.01,Math.min(.01,speed.vz));
    // Paired fingers arrive in separate events. Do not turn a transient
    // half-pair sample into a second, unintended inertia axis.
    if (Math.abs(c.z-Math.log(c.origin.zoom))<1e-6) c.vz=0;
    if (Math.hypot(c.x-c.origin.x,c.y-c.origin.y)<.01) c.vx=c.vy=0;
    c.speed=Math.hypot(c.vx,c.vy,c.vz*300)*DECAY_MS;
    if (c.speed<.01) {this.stopCamera();return;}
    c.coast=true;c.start=now;this.frame=this.clock.requestAnimationFrame(this.render);
  }
  stopCamera() {
    if (!this.camera) return;
    if (this.frame!=null) this.clock.cancelAnimationFrame(this.frame);
    this.camera=null;this.frame=null;
    this.view.commitZoomPreview();this.view.resumeNavigationWork();
  }
}
module.exports={TouchGestures};
