const { intersectionGroups, StrokeSpatialIndex } = require("../../engine/stroke-selection");
const { strokeIdentityIds } = require("../../engine/stroke-identity");
const { boxesWithinDistance, unionBBox } = require("../../engine/geometry");
const { selectableInk } = require("../comments/visibility");
const PULSE_MS=940, PEAK=.13;

class StrokeLinkNavigation {
  constructor(view,svg) {this.view=view;this.svg=svg;this.frame=null;this.motion=null;this.highlight=null;this.highlightFrame=null;this.hideTimer=null;}
  window() {return this.view.svg.ownerDocument.defaultView;}
  viewport() {
    const v=this.view,el=v.scrollEl;
    // During the approach, don't force layout just after the camera write.
    // Use the client area (excluding scrollbars) for the visibility test.
    const camera=this.motion&&v.cameraLayout(),state=v.cameraState;
    if(camera&&state?.scroll){
      const {minX,minY}=camera.box;
      return {minX,minY,maxX:minX+state.width/v.zoom,maxY:minY+state.height/v.zoom};
    }
    const rect=v.svg.getBoundingClientRect(),scroll=el.getBoundingClientRect();
    const minX=v.canvasOrigin.x+(scroll.left+(el.clientLeft||0)-rect.left)/v.zoom;
    const minY=v.canvasOrigin.y+(scroll.top+(el.clientTop||0)-rect.top)/v.zoom;
    return {minX,minY,maxX:minX+el.clientWidth/v.zoom,maxY:minY+el.clientHeight/v.zoom};
  }
  visible(box,padding=0) {
    const viewport=this.viewport();
    return box.minX>=viewport.minX+padding&&box.maxX<=viewport.maxX-padding&&
      box.minY>=viewport.minY+padding&&box.maxY<=viewport.maxY-padding;
  }
  focusBox(targets,link) {
    const v=this.view;
    if(targets.length===1)return v.engine.widths.bounds(targets);
    // Links store logical IDs in selection order, but targets resolve in document order.
    const byId=new Map(),boxes=targets.map(stroke=>{
      const box=v.engine.widths.bounds([stroke]);
      for(const id of strokeIdentityIds(stroke))if(!byId.has(id))byId.set(id,box);
      return box;
    });
    const primary=byId.get(link.primaryTargetStrokeId)||byId.get(link.targetStrokeIds.find(id=>byId.has(id)))||boxes[0];
    // A word space can span several grid cells. Follow neighbouring letters from
    // the primary target, keeping it in frame even for a line wider than the pane.
    const width=v.scrollEl.clientWidth/v.zoom,height=v.scrollEl.clientHeight/v.zoom;
    const gap=Math.min(5*v.engine.document.canvas.cellSize,width/3,height/3);
    const index=new StrokeSpatialIndex(boxes,gap,box=>box),nearby=new Set([primary]);
    let frame=primary;
    for(const box of nearby)for(const next of index.query(box,gap)) {
      if(nearby.has(next)||!boxesWithinDistance(box,next,gap))continue;
      const combined=unionBBox(frame,next);
      if(combined.maxX-combined.minX>width||combined.maxY-combined.minY>height)continue;
      nearby.add(next);frame=combined;
    }
    return frame;
  }
  cameraPath(box) {
    this.reserve(box);
    const v=this.view,scroll=v.scrollEl,viewport=this.viewport();
    const start={x:scroll.scrollLeft-v.cameraOffset.x,y:scroll.scrollTop-v.cameraOffset.y};
    // A delta from the visible page accounts for A4 padding and auto margins.
    const dx=(box.minX+box.maxX-viewport.minX-viewport.maxX)*v.zoom/2;
    const dy=(box.minY+box.maxY-viewport.minY-viewport.maxY)*v.zoom/2;
    const target={x:Math.max(0,Math.min(v.maxCameraLeft(),start.x+dx)),
      y:Math.max(0,Math.min(scroll.scrollHeight-scroll.clientHeight,start.y+dy))};
    return {start,target};
  }
  navigate(id) {
    this.clear();
    const v=this.view,link=v.engine.links.get(id),targets=selectableInk(v,v.engine.links.targets(link));
    if(!link||!targets.length||!v.ready)return false;
    v.stopSmoothNavigation();v.stopPanInertia();v.strokeLinks?.hideHover();
    const box=this.focusBox(targets,link);
    if(this.visible(box)){this.showHighlight(targets);return true;}
    v.pauseNavigationWork();
    const {start,target}=this.cameraPath(box);
    // The highlight uses model bounds. Pinning the destination would mount a
    // second SVG window synchronously and block tile coverage along the route.
    if(v.motionQuery?.matches||v.smoothScroll===false){v.setCameraScroll(target.x,target.y);this.showHighlight(targets);v.resumeNavigationWork();return true;}
    const origin={...v.canvasOrigin},zoom=v.zoom;
    const win=this.window(),duration=Math.min(650,Math.max(300,250+Math.hypot(target.x-start.x,target.y-start.y)*.12));
    const motion=this.motion={id,started:win.performance.now(),duration,start,target,targets,box,highlighted:false,document:v.engine.document};
    const step=time=>{
      this.frame=null;
      if(this.motion!==motion||!v.ready||v.engine.document!==motion.document||!v.engine.links.get(id)||
        (v.app&&!require('../active-view').isActive(v))) {this.cancel();return;}
      const elapsed=Math.max(0,(Number.isFinite(time)?time:win.performance.now())-motion.started),p=Math.min(1,elapsed/duration);
      const ease=p*p*p*(p*(p*6-15)+10);
      // A scroll event can grow the canvas between frames. Keep the path fixed
      // in world space when maybeGrow shifts the origin under it.
      v.setCameraScroll(start.x+(target.x-start.x)*ease+(origin.x-v.canvasOrigin.x)*zoom,
        start.y+(target.y-start.y)*ease+(origin.y-v.canvasOrigin.y)*zoom);
      if(!motion.highlighted&&(elapsed>=duration-225&&this.visible(box)||p===1)) {
        motion.highlighted=true;this.showHighlight(targets);
      }
      if(p===1){this.motion=null;v.resumeNavigationWork();}
      else this.frame=v.requestRenderFrame('camera',step);
    };
    this.frame=v.requestRenderFrame('camera',step);return true;
  }
  reserve(box) {
    const v=this.view,zoom=v.zoom,scroll=v.scrollEl;
    const halfWidth=scroll.clientWidth/(2*zoom),halfHeight=scroll.clientHeight/(2*zoom);
    const width=v.surfaceWidth,height=v.surfaceHeight;
    let left=scroll.scrollLeft-v.cameraOffset.x,top=scroll.scrollTop-v.cameraOffset.y;
    if(v.engine.document.canvas.mode==="free-dots") {
      const growX=Math.max(0,Math.ceil((v.canvasOrigin.x+200+halfWidth-box.minX)/1200))*1200;
      const growY=Math.max(0,Math.ceil((v.canvasOrigin.y+200+halfHeight-box.minY)/1200))*1200;
      v.canvasOrigin.x-=growX;v.canvasOrigin.y-=growY;v.surfaceWidth+=growX;v.surfaceHeight+=growY;
      left+=growX*zoom;top+=growY*zoom;
      v.surfaceWidth=Math.max(v.surfaceWidth,box.maxX-v.canvasOrigin.x+halfWidth+600);
    }
    v.surfaceHeight=Math.max(v.surfaceHeight,box.maxY-v.canvasOrigin.y+halfHeight+600);
    if(width!==v.surfaceWidth||height!==v.surfaceHeight){v.updateCanvasViewport();v.setCameraScroll(left,top);}
  }
  showHighlight(strokes) {
    this.clearHighlight();
    strokes = selectableInk(this.view, strokes); if (!strokes.length) return;
    const v=this.view,layer=this.svg("g",{class:"graphite-link-highlight","aria-hidden":"true","pointer-events":"none"});
    const pad=4/v.zoom;
    for(const group of intersectionGroups(strokes)){const box=v.engine.widths.bounds(group.strokes);layer.appendChild(this.svg("rect",{
      x:box.minX-pad,y:box.minY-pad,width:Math.max(.1,box.maxX-box.minX)+2*pad,height:Math.max(.1,box.maxY-box.minY)+2*pad,
      rx:3/v.zoom}));}
    // This layer must precede both compiled and wet ink, never cover the paths.
    v.nodeGroup.parentNode.insertBefore(layer,v.inkTiles?.foreign||v.nodeGroup);this.highlight=layer;
    const win=this.window();
    if(v.motionQuery?.matches) {
      this.hideTimer=win.setTimeout(()=>this.clearHighlight(),500);
      return;
    }
    // A composited opacity animation beneath the ink forces Chromium to
    // layerize the paths above it on each camera move. Paint just the group
    // on the frame clock, preserving the blend of overlapping rectangles.
    const started=win.performance.now(),end=started+PULSE_MS;
    layer.classList.add('is-pulsing');
    const pulse=time=>{
      if(this.highlight!==layer)return;
      this.highlightFrame=null;
      if(time>=end||v.motionQuery?.matches){this.clearHighlight();return;}
      const p=Math.max(0,(time-started)/PULSE_MS);
      layer.style.opacity=String(p<PEAK?p/PEAK:(1-p)/(1-PEAK));
      this.highlightFrame=win.requestAnimationFrame(pulse);
    };
    this.highlightFrame=win.requestAnimationFrame(pulse);
  }
  clearHighlight() {
    if(this.highlightFrame!==null)this.window().cancelAnimationFrame(this.highlightFrame);
    this.highlightFrame=null;
    if(this.hideTimer!==null)this.window().clearTimeout(this.hideTimer);this.hideTimer=null;
    this.highlight?.parentNode?.removeChild(this.highlight);this.highlight=null;
  }
  cancel() {
    if(this.frame!==null)this.view.cancelRenderFrame(this.frame);this.frame=null;
    const active=this.motion;this.motion=null;
    this.clearHighlight();
    if(active)this.view.resumeNavigationWork();
  }
  clear() {this.cancel();this.clearHighlight();}
}

module.exports={StrokeLinkNavigation};
