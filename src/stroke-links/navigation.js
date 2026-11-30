const { intersectionGroups } = require("../../engine/stroke-selection");
const { resolvesStroke } = require("../../engine/stroke-identity");
const { selectableInk } = require("../comments/visibility");

class StrokeLinkNavigation {
  constructor(view,svg) {this.view=view;this.svg=svg;this.frame=null;this.motion=null;this.highlight=null;this.animations=new Set();this.hideTimer=null;}
  window() {return this.view.svg.ownerDocument.defaultView;}
  viewport() {
    const v=this.view,rect=v.svg.getBoundingClientRect(),scroll=v.scrollEl.getBoundingClientRect();
    return {minX:v.canvasOrigin.x+(scroll.left-rect.left)/v.zoom,minY:v.canvasOrigin.y+(scroll.top-rect.top)/v.zoom,
      maxX:v.canvasOrigin.x+(scroll.right-rect.left)/v.zoom,maxY:v.canvasOrigin.y+(scroll.bottom-rect.top)/v.zoom};
  }
  visible(box,padding=0) {
    const viewport=this.viewport();
    return box.minX>=viewport.minX+padding&&box.maxX<=viewport.maxX-padding&&
      box.minY>=viewport.minY+padding&&box.maxY<=viewport.maxY-padding;
  }
  navigate(id) {
    this.clear();
    const v=this.view,link=v.engine.links.get(id),targets=selectableInk(v,v.engine.links.targets(link));
    if(!link||!targets.length||!v.ready)return false;
    v.stopSmoothNavigation();v.stopPanInertia();v.strokeLinks?.hideHover();
    const groups=intersectionGroups(targets),primary=groups.find(group=>group.strokes.some(stroke=>
      resolvesStroke(stroke,new Set([link.primaryTargetStrokeId]))))||groups[0];
    const box=primary.bbox;
    if(this.visible(box)){this.showHighlight(targets);return true;}
    v.pauseNavigationWork();
    this.reserve(box);
    const zoom=v.zoom,scroll=v.scrollEl;
    const start={x:scroll.scrollLeft-v.cameraOffset.x,y:scroll.scrollTop-v.cameraOffset.y};
    const target={x:Math.max(0,Math.min(v.maxCameraLeft(),((box.minX+box.maxX)/2-v.canvasOrigin.x)*zoom-scroll.clientWidth/2)),
      y:Math.max(0,Math.min(Math.max(0,scroll.scrollHeight-scroll.clientHeight),((box.minY+box.maxY)/2-v.canvasOrigin.y)*zoom-scroll.clientHeight/2))};
    if(v.motionQuery?.matches||v.smoothScroll===false){v.setCameraScroll(target.x,target.y);this.showHighlight(targets);v.resumeNavigationWork();return true;}
    const win=this.window(),duration=Math.min(650,Math.max(300,250+Math.hypot(target.x-start.x,target.y-start.y)*.12));
    const motion=this.motion={id,started:win.performance.now(),duration,start,target,targets,box,highlighted:false,document:v.engine.document};
    const step=time=>{
      this.frame=null;
      if(this.motion!==motion||!v.ready||v.engine.document!==motion.document||!v.engine.links.get(id)||
        (v.app&&v.app.workspace.activeLeaf!==v.leaf)) {this.cancel();return;}
      const elapsed=Math.max(0,(Number.isFinite(time)?time:win.performance.now())-motion.started),p=Math.min(1,elapsed/duration);
      const ease=p*p*p*(p*(p*6-15)+10);
      v.setCameraScroll(start.x+(target.x-start.x)*ease,start.y+(target.y-start.y)*ease);
      if(!motion.highlighted&&(elapsed>=duration-225&&this.visible(box)||p===1)) {
        motion.highlighted=true;this.showHighlight(targets);
      }
      if(p===1){this.motion=null;v.resumeNavigationWork();}
      else this.frame=win.requestAnimationFrame(step);
    };
    this.frame=win.requestAnimationFrame(step);return true;
  }
  reserve(box) {
    const v=this.view,zoom=v.zoom,scroll=v.scrollEl;
    let left=scroll.scrollLeft-v.cameraOffset.x,top=scroll.scrollTop-v.cameraOffset.y;
    if(v.engine.document.canvas.mode==="free-dots") {
      const growX=Math.max(0,Math.ceil((v.canvasOrigin.x+200-box.minX)/1200))*1200;
      const growY=Math.max(0,Math.ceil((v.canvasOrigin.y+200-box.minY)/1200))*1200;
      v.canvasOrigin.x-=growX;v.canvasOrigin.y-=growY;v.surfaceWidth+=growX;v.surfaceHeight+=growY;
      left+=growX*zoom;top+=growY*zoom;
      v.surfaceWidth=Math.max(v.surfaceWidth,box.maxX-v.canvasOrigin.x+scroll.clientWidth/zoom/2+200);
    }
    v.surfaceHeight=Math.max(v.surfaceHeight,box.maxY-v.canvasOrigin.y+scroll.clientHeight/zoom/2+200);
    v.updateCanvasViewport();v.setCameraScroll(left,top);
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
    v.nodeGroup.parentNode.insertBefore(layer,v.nodeGroup);this.highlight=layer;
    if(layer.animate&&!v.motionQuery?.matches) {
      const animation=layer.animate([{opacity:0,offset:0},{opacity:1,offset:.13},{opacity:0,offset:1}],{duration:940,easing:"linear"});
      this.animations.add(animation);
      animation.onfinish=()=>{this.animations.delete(animation);if(this.highlight===layer)this.clearHighlight();};
    } else this.hideTimer=this.window().setTimeout(()=>this.clearHighlight(),v.motionQuery?.matches?500:940);
  }
  clearHighlight() {
    for(const animation of this.animations){animation.onfinish=null;animation.cancel();}this.animations.clear();
    if(this.hideTimer!==null)this.window().clearTimeout(this.hideTimer);this.hideTimer=null;
    this.highlight?.parentNode?.removeChild(this.highlight);this.highlight=null;
  }
  cancel() {
    if(this.frame!==null)this.window().cancelAnimationFrame(this.frame);this.frame=null;
    const active=this.motion;this.motion=null;
    this.clearHighlight();
    if(active)this.view.resumeNavigationWork();
  }
  clear() {this.cancel();this.clearHighlight();}
}

module.exports={StrokeLinkNavigation};
