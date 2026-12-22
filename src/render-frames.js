// A camera write can request a viewport update for this very frame; a second
// camera step waits until the next one. Each pane follows its own window.
class RenderFrames {
  constructor(win) {
    this.win=win;
    this.queues={input:new Set(), camera:new Set(), viewport:new Set(), visible:new Set(), background:new Set()};
    this.handle=null;this.time=null;this.period=1000/60;
  }
  request(phase,run) {
    const queue=this.queues[phase],job={queue,run};
    queue.add(job);this.schedule();return job;
  }
  cancel(job) {
    job?.queue.delete(job);
    if(this.handle!==null&&!this.pending()){
      this.win.cancelAnimationFrame(this.handle);this.handle=null;
    }
  }
  pending(){return Object.values(this.queues).some(queue=>queue.size);}
  schedule(){
    if(this.time===null&&this.handle===null&&this.pending())
      this.handle=this.win.requestAnimationFrame(time=>this.flush(time));
  }
  flush(time){
    this.handle=null;
    const dt=time-this.last;
    if(dt>0&&dt<120)this.slow=dt>1.45*this.period;
    if(dt>=4&&dt<=18)this.period+=.2*(dt-this.period);
    this.time=this.last=time;
    const start=performance.now();
    try {
      for(const [phase,queue] of Object.entries(this.queues)){
        if(!queue.size)continue;
        // Optional work yields on busy frames without starving the worker.
        if(phase==='background'&&performance.now()-start>this.period*.32&&time-this.lastSlice<80)continue;
        if(phase==='background')this.lastSlice=time;
        for(const job of [...queue])if(queue.delete(job))job.run(time);
      }
    } finally {
      this.time=null;this.schedule();
    }
  }
  rebind(win){
    if(this.handle!==null)this.win.cancelAnimationFrame(this.handle);
    this.handle=null;this.win=win;this.last=this.lastSlice=undefined;this.slow=false;this.schedule();
  }
  dispose(){
    for(const queue of Object.values(this.queues))queue.clear();
    if(this.handle!==null)this.win.cancelAnimationFrame(this.handle);
    this.handle=null;
  }
}

// Only the rounded scroll offsets change during panning. Capture the pane
// and the unscrolled paper origin before mutating the SVG, once per resize.
function readCamera(view){
  const el=view.scrollEl,width=el.clientWidth,height=el.clientHeight;
  const rawX=el.scrollLeft,rawY=el.scrollTop;
  const left=rawX-view.cameraOffset.x,top=rawY-view.cameraOffset.y;
  const maxLeft=view.maxCameraLeft(width),maxTop=Math.max(0,(el.scrollHeight??Infinity)-height);
  const state={left,top,rawX,rawY,width,height,maxLeft,maxTop};
  if(view.renderFrames&&!view.zoomPreview&&!view.panInertia?.animation){
    const scroll=el.getBoundingClientRect(),svg=view.svg.getBoundingClientRect();
    state.scroll=scroll;state.originX=svg.left+left;state.originY=svg.top+top;
    view.cameraState=state;
  }
  return state;
}

function validViewport(box){
  return box && box.maxX>box.minX && box.maxY>box.minY &&
    Number.isFinite(box.minX) && Number.isFinite(box.minY) && Number.isFinite(box.maxX) && Number.isFinite(box.maxY);
}

function cameraLayout(view){
  const state=view.cameraState,preview=view.zoomPreview;
  if(view.panInertia?.animation||(!preview&&!state?.scroll))return null;
  const scroll=preview?preview.scroll:state.scroll;
  if(!scroll)return null;
  const left=preview?preview.left+preview.x:state.originX-state.left;
  const top=preview?preview.top+preview.y:state.originY-state.top;
  const {zoom,canvasOrigin:o}=view;
  return {scroll,left,top,box:{minX:o.x+(scroll.left-left)/zoom,minY:o.y+(scroll.top-top)/zoom,
    maxX:o.x+((scroll.right??scroll.left+view.scrollEl.clientWidth)-left)/zoom,
    maxY:o.y+((scroll.bottom??scroll.top+view.scrollEl.clientHeight)-top)/zoom}};
}

module.exports={RenderFrames,readCamera,cameraLayout,validViewport};
