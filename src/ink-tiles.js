const {assignedStrokeColor,effectiveStrokeColor} = require('../engine/ink-style');
const {resolveColor} = require('./colors/theme-palette');

const SIZE=512, PAD=2, RGBA=(SIZE+2*PAD)**2*4;
const levels=[.25,.5,1,2,4];
const overlaps=(a,b)=>a.minX<=b.maxX&&a.maxX>=b.minX&&a.minY<=b.maxY&&a.maxY>=b.minY;

function tilesFor(box,scale,limit,phaseX=0,phaseY=0,exact=false) {
  if(!(scale>0&&Number.isFinite(scale)))return [];
  const step=SIZE/scale, pad=PAD/scale;
  const x0=Math.floor((box.minX*scale-phaseX)/SIZE), y0=Math.floor((box.minY*scale-phaseY)/SIZE);
  const x1=Math.ceil((box.maxX*scale-phaseX)/SIZE), y1=Math.ceil((box.maxY*scale-phaseY)/SIZE);
  if (![x0,y0,x1,y1].every(Number.isSafeInteger) || x1<=x0 || y1<=y0 || (x1-x0)*(y1-y0)>limit) return [];
  const tiles=[];
  // Even at integral zoom and phase zero, motion contours must never satisfy
  // the request for canonical geometry at rest.
  const prefix=`${exact?'exact:':''}${scale}:`, suffix=phaseX||phaseY?`:${phaseX}:${phaseY}`:'';
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
    const left=x*SIZE+phaseX,top=y*SIZE+phaseY;
    tiles.push({key:`${prefix}${x}:${y}${suffix}`,x,y,scale,left,top,exact,box:{minX:left/scale-pad,minY:top/scale-pad,
      maxX:left/scale+step+pad,maxY:top/scale+step+pad}});
  }
  return tiles;
}

// The next row can enter before the trailing row has finished rendering.
// Work from the leading edge inward and give just the adjacent strip the
// visible packing budget; draw() still requires only the actual viewport.
function leadingStrip(visible,extra,dx,dy){
  const vertical=Math.abs(dy)>Math.abs(dx),axis=vertical?'y':'x',across=vertical?'x':'y';
  const direction=Math.sign(vertical?dy:dx);
  const first=visible[0],last=visible[visible.length-1];
  const edge=(direction>0?last:first)[axis]+direction;
  const front=extra.filter(t=>t[axis]===edge&&t[across]>=first[across]&&t[across]<=last[across]);
  return front.concat(visible).sort((a,b)=>direction*(b[axis]-a[axis]));
}

class TileCache {
  constructor(limit){this.limit=limit;this.bytes=0;this.items=new Map();}
  remove(k){
    const entry=this.items.get(k);
    if(!entry)return;
    this.items.delete(k);this.bytes-=entry.bytes;entry.bitmap?.close();
  }
  put(tile,bitmap){
    this.remove(tile.key);
    const bytes=bitmap ? bitmap.width*bitmap.height*4 : 0;
    this.items.set(tile.key,{tile,bitmap,bytes});this.bytes+=bytes;
    while(this.bytes>this.limit||this.items.size>256)this.remove(this.items.keys().next().value);
  }
  touch(k){
    const entry=this.items.get(k);
    if(entry){this.items.delete(k);this.items.set(k,entry);}
    return entry;
  }
  invalidate(box){
    for(const [k,{tile}] of this.items)if(!box||overlaps(tile.box,box))this.remove(k);
  }
}

// Pack only coordinates used by the canonical path builder. In particular,
// don't structured-clone recognition history or symbol source graphs. Yield
// inside long strokes too, and never transfer the model's point storage.
function* pack(records,base,view,tokenFor,linkColor){
  const items=[];
  let count=0;
  for(const r of records)if(!r.stroke.symbol&&!r.stroke.arrow)count+=r.count;
  const samples=new Float64Array(count*4);
  let n=0;
  for(const r of records){
    const s=r.stroke, value=effectiveStrokeColor(s), d=s.inkDynamics;
    const linked=view.linkVisualIds?.has(s.id)&&!assignedStrokeColor(s);
    const color=linked ? linkColor : value ? resolveColor(view.contentEl,value) : base;
    const stroke={primitive:s.primitive,ink:s.ink,ellipse:!!s.ellipse,wave:!!s.wave};
    const start=n;
    if(s.symbol)stroke.symbol={paths:s.symbol.paths,value:s.symbol.value};
    else if(s.arrow)stroke.arrow=s.arrow;
    else {
      const pressure=d?.factors?.length===s.points.length;
      if(pressure)stroke.inkDynamics={version:d.version,profile:d.profile,source:d.source};
      for(let i=0;i<s.points.length;i++){
        const p=s.points[i];
        samples[n++]=p.x;samples[n++]=p.y;samples[n++]=p.move?1:0;samples[n++]=pressure?d.factors[i]:1;
        if(n%4096===0)yield;
      }
    }
    items.push({stroke,start,end:n,width:r.width,color,token:tokenFor(r)});
    if(items.length%32===0)yield;
  }
  return {items,samples};
}

// Only the compiled ink is replaced. Closed cards keep their opaque SVG
// guards and frame copies above it, including before their canvas is ready.
function guarded(view){
  const cards=view.flashcards?.cards,count=view.engine.document.flashcards?.length||0;
  if(count!==(cards?.length||0))return false;
  if(!count)return true;
  const {renderer,ownerIds}=view.flashcards;
  if(count>32||!view.zoomGroup||renderer?.layer?.parentNode!==view.zoomGroup)return false;
  return cards.every(card=>{
    const guard=renderer.guards.get(card.id);
    return !card.transform&&ownerIds?.has(card.owner.id)&&guard?.owner===card.owner&&
      guard.group.parentNode===renderer.layer&&guard.polygon.parentNode===guard.group&&
      !guard.polygon.classList.contains('graphite-card-uncovered');
  });
}

function supported(view,ink){
  const d=view.engine.document;
  // Only replace compiled ink when the other visible layers can stay in place.
  return ink && !ink.special && !view.viewportDiagnostics && !view.sketchMode && !view.vdbVisible &&
    !(view.sketchFadeUntil>performance.now()) &&
    !view.toolHost?.mode && !view.toolHost?.busy && !view.toolHost?.livePreview && !view.toolHost?.selectedIds?.length &&
    !view.colorFeedback?.active && !view.ellipseMotion?.active?.size && !view.colorPicker?.session && !view.widthSession && !view.reservePanel?.session &&
    !view.hardwareEraser?.active && !view.erasePreviewIds?.size && !view.engine.editingInkIds?.length &&
    !view.flashcards?.transitions?.size && !view.flashcards?.revealed?.size && !d.markdownEmbeds?.length && !d.highlights?.length &&
    !view.tagVisualIds?.size && !view.tagSelectionIds?.size && !ink.pins.size && guarded(view) &&
    !view.pendingHighlight && !view.activeHighlight && !view.calloutLayer && !view.nodeGroup.hasAttribute('mask') &&
    !view.nodeGroup.hasAttribute('clip-path') && !view.nodeViewport.pinned.some(n=>n.renderMode==='text');
}

class InkTiles {
  constructor(view,source){
    this.view=view;this.source=source;this.win=view.svg.ownerDocument.defaultView;
    const memory=this.win.navigator?.deviceMemory || 4;
    this.cache=new TileCache((memory<=4?64:96)*1024*1024);
    this.capacity=Math.floor(this.cache.limit/RGBA);
    this.serial=0;this.spent=0;this.nextToken=0;this.tokens=new WeakMap();this.queue=new Map();this.inflight=new Map();
  }
  bind(ink,theme){
    if(this.disabled)return;
    const previous=this.ink;
    if(previous&&ink&&previous.document===ink.document&&theme===this.theme&&this.cache.items.size){
      // Full render after erasure, editing or history: retain only tiles for
      // which the same geometry and style inputs occur in the same order.
      this.suspend();previous.invalidate=null;
      for(const [k,{tile}] of this.cache.items){
        const records=this.records(ink,tile);
        if(!tile.tokens||records.length!==tile.tokens.length||records.some((r,i)=>this.token(r)!==tile.tokens[i]))this.cache.remove(k);
      }
    }else this.reset();
    this.theme=theme;this.ink=ink;
    if(ink)ink.invalidate=(box,append,changed)=>this.invalidate(box,append,changed);
  }
  records(ink,tile){
    const records=ink.index.query(tile.box),order=this.view.nodeViewport.order;
    const hidden=this.view.foundersLayer?.plan?.hidden;
    const owners=this.view.flashcards?.ownerIds;
    const visible=hidden?.size||owners?.size?records.filter(r=>!hidden?.has(r.stroke.id)&&!owners?.has(r.stroke.id)):records;
    return visible.sort((a,b)=>order.get(a.node)-order.get(b.node)||a.rank-b.rank);
  }
  token(r){
    const s=r.stroke,old=this.tokens.get(s);
    if(old&&old.box===r.box)return old.id;
    const fields=[s.points,s.points.length,s.ink,s.ink?.penType,s.inkDynamics,s.inkDynamics?.factors,s.primitive,s.arrow,s.symbol,s.ellipse,s.wave,
      s.color,s.ink?.color,r.width,r.box.minX,r.box.minY,r.box.maxX,r.box.maxY];
    const id=old&&fields.every((x,i)=>old.fields[i]===x)?old.id:++this.nextToken;
    this.tokens.set(s,{id,fields,box:r.box});return id;
  }
  // Keep an accepted pen contact over the old bitmap until its replacement
  // includes this stroke. Never move it above a later overlapping owner.
  stage(record){
    const v=this.view,{stroke,node,box}=record;
    if(!this.showing||v.zoomPreview||!supported(v,this.ink)||stroke.primitive==='ellipse'||
       this.overlay?.childElementCount>=32||!this.covers(v.cameraLayout()?.box||v.flashcards.viewport()))return false;
    const order=v.nodeViewport.order;
    if(this.ink.index.query(box).some(other=>order.get(other.node)>order.get(node)))return false;
    if(!this.overlay){
      this.overlay=v.svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg','g');
      this.overlay.setAttribute('pointer-events','none');v.inkPaints.bind(this.overlay);
      v.zoomGroup.insertBefore(this.overlay,v.wetGroup);
    }
    this.overlay.appendChild(v.createStrokePath(stroke,true));
    this.exact=false;this.target=null;
    this.afterMotion();return true;
  }
  invalidateTheme(theme){
    this.theme=theme;
    // The worker and path tokens are still valid. Only the packed colors
    // and completed bitmaps belong to the old palette.
    this.discardTiles();
  }
  suspend(){
    // A hidden pane needs neither a replacement SVG window nor a speculative
    // strip. Keep completed tiles and the worker available for the next pan.
    this.hide(false);
    this.preparing=null;this.queue.clear();this.lastBox=null;
    for(const job of this.inflight.values())job.cancelled=true;
    if(this.frame)this.view.renderFrames.cancel(this.frame);
    this.frame=null;
  }
  invalidate(box,append,changed){
    // Relocation can edit interior samples in place, leaving both their
    // array identity and the painted bounds unchanged. Retire Path2D too.
    if(changed)this.tokens.delete(changed);
    if(!box)this.tokens=new WeakMap();
    this.discardTiles(box,append);
  }
  discardTiles(box,append){
    if(!append||!this.stage(append))this.hide();
    this.cache.invalidate(box);
    if(!box)this.base=this.linkColor=null;
    if(this.preparing&&(!box||overlaps(this.preparing.tile.box,box)))this.preparing=null;
    for(const job of this.inflight.values())if(!box||overlaps(job.tile.box,box))job.cancelled=true;
    this.queue.clear();
  }
  reset(restore=true){
    this.releaseZoom();
    this.hide(restore);
    if(this.ink)this.ink.invalidate=null;
    this.ink=null;this.invalidate();this.lastBox=null;this.activeLevel=null;this.dense=false;
    if(this.frame)this.view.renderFrames.cancel(this.frame);
    this.frame=null;this.spent=0;
    for(const job of this.inflight.values())this.win.clearTimeout(job.timer);
    this.inflight.clear();
    this.worker?.terminate();this.worker=null;
    if(this.canvas){this.canvas.parentNode?.remove();this.canvas.width=this.canvas.height=1;this.canvas=this.ctx=this.foreign=null;}
  }
  fail(){this.disabled=true;this.reset();}
  cancelSettle(){
    if(this.timer!=null)this.win.clearTimeout(this.timer);
    this.timer=null;
    if(this.settleFrame)this.view.renderFrames.cancel(this.settleFrame);
    this.settleFrame=null;
  }
  hide(restore=true){
    this.cancelSettle();this.target=null;this.exact=false;this.waiting=false;
    this.overlay?.remove();this.overlay=null;
    if(!this.showing)return;
    const v=this.view,canvas=this.canvas;
    this.showing=false;this.drawnBox=null;
    // An interrupted pan, tool, missing tile or Worker failure must
    // restore the *current* vector window before the bitmap disappears.
    if(this.deferred){
      this.deferred=false;
      if(restore&&!v.closing&&this.ink===v.viewportScheduler?.ink&&this.ink?.document===v.engine.document){
        const box=v.cameraLayout()?.box||v.flashcards?.viewport();
        if(box)v.syncNodeWindow(box);
      }
    }
    v.nodeGroup.classList.remove('is-rasterized');
    canvas.classList.remove('is-visible');
  }
  afterMotion(){
    this.cancelSettle();
    if(!this.view.zoomPreview)this.timer=this.win.setTimeout(()=>{this.timer=null;this.settle();},70);
  }
  settle(){
    this.settleFrame=this.view.renderFrames.request('background',()=>{
      this.settleFrame=null;
      const v=this.view;
      if(!this.showing||!this.ink||v.closing)return;
      if(!supported(v,this.ink)){this.hide();return;}
      if(v.drawing){this.afterMotion();return;}
      // A one-way fling can end several screens from the last SVG window.
      // Use the same mount/removal budget as prefetch while tiles cover it.
      const box=this.drawnBox;
      if(this.deferred){
        this.hydrating=true;
        try{v.syncNodeWindow(box);}finally{this.hydrating=false;}
        if(!this.showing)return;
        this.deferred=!!v.viewportScheduler?.currentBudget?.missing;
      }
      // Revealing thousands of pressure outlines at once can still block
      // Chromium paint long after the DOM work finished. Rasterize directly
      // at the final physical scale and pixel phase, with no resampling.
      if(!this.target&&!this.exact&&this.ink.load?.weight>=12000000){
        const scale=v.zoom*this.dpr,x=box.minX*scale,y=box.minY*scale;
        const tiles=tilesFor(box,scale,Math.floor(this.capacity*.8),x-Math.floor(x),y-Math.floor(y),true);
        if(tiles.length){
          this.target=tiles;
          // Don't discard the leading strip when a short pause is followed by
          // another scroll. This keeps the next tile boundary covered.
          const ahead=[...this.inflight.values(),this.preparing].filter(job=>job&&!job.cancelled).map(job=>job.tile);
          this.request(tiles,ahead.concat([...this.queue.values()]));
        }
      }
      if(this.target){
        if(this.target.every(t=>this.cache.items.has(t.key))){
          try{this.draw(box,this.target,v.zoom*this.dpr,this.dpr,true);}catch{this.fail();return;}
        }else this.schedule();
      }
      if(this.deferred||this.target)this.settle();
      else if(!this.exact)this.hide();
    });
  }
  start(){
    const w=this.win, url=w.URL.createObjectURL(new w.Blob([this.source],{type:'application/javascript'}));
    try{this.worker=new w.Worker(url);}finally{w.URL.revokeObjectURL(url);}
    const worker=this.worker;
    worker.onerror=worker.onmessageerror=()=>{if(this.worker===worker)this.fail();};
    worker.onmessage=({data})=>{
      if(worker!==this.worker){data.bitmap?.close();return;}
      const job=this.inflight.get(data.id);this.inflight.delete(data.id);
      if(job)this.win.clearTimeout(job.timer);
      if(!job||job.cancelled||job.ink!==this.ink||this.ink?.document!==this.view.engine.document){
        data.bitmap?.close();
      }else if(!data.bitmap){this.fail();return;}
      else {
        this.cache.put(job.tile,data.bitmap);
        if(this.view.zoomPreview)this.view.flashcards?.requestViewport();
      }
      // A worker reply can arrive just after rAF. Feed the next visible tile
      // without waiting a full refresh, sharing the same packing allowance
      // with the frame callback. Speculative jobs still wait for background.
      const next=this.preparing?.tile||this.queue.values().next().value;
      if(next?.visible&&!this.view.drawing&&this.sliceLeft()>0){
        if(this.frame)this.view.renderFrames.cancel(this.frame);
        this.frame=null;
        try{this.prepare();}catch{this.fail();}
      }else this.schedule();
    };
  }
  sliceLeft(){
    const frames=this.view.renderFrames;
    if(this.sliceTime!==frames.last){this.sliceTime=frames.last;this.spent=0;}
    return Math.min(1.6,frames.period*.14)-this.spent;
  }
  schedule(){
    if(this.disabled||this.frame||this.inflight.size>=2||(!this.preparing&&!this.queue.size))return;
    // A visible miss keeps the expensive SVG window moving. Give just its
    // packing slice priority over speculative work, never over input/camera.
    const tile=this.preparing?.tile||this.queue.values().next().value;
    this.frame=this.view.renderFrames.request(tile.visible?'visible':'background',()=>{
      this.frame=null;
      try {this.prepare();}catch{this.fail();}
    });
  }
  prepare(){
    const v=this.view,ink=this.ink;
    if(!ink||v.closing||v.drawing||v.svg.ownerDocument.hidden||ink!==v.viewportScheduler?.ink)return;
    const start=performance.now(),end=start+this.sliceLeft();
    if(!this.worker)this.start();
    this.base ||= this.win.getComputedStyle(v.inkPaints.defs.querySelector('stop')).stopColor;
    if(v.linkVisualIds?.size)this.linkColor ||= this.win.getComputedStyle(v.inkPaints.linkStop).stopColor;
    while(this.inflight.size<2 && (this.preparing||this.queue.size) && performance.now()<end){
      if(!this.preparing){
        const tile=this.queue.values().next().value;
        this.queue.delete(tile.key);
        if(this.cache.items.has(tile.key))continue;
        const records=this.records(ink,tile);
        tile.tokens=records.map(r=>this.token(r));
        if(!records.length){this.cache.put(tile,null);continue;}
        const iter=pack(records,this.base,v,r=>this.token(r),this.linkColor);
        this.preparing={tile,iter};
      }
      const {tile,iter}=this.preparing, result=iter.next();
      if(!result.done)continue;
      const id=++this.serial;
      this.preparing=null;
      const timer=this.win.setTimeout(()=>{if(this.inflight.has(id))this.fail();},10000);
      this.inflight.set(id,{tile,ink,timer});
      const {left,top,scale,exact}=tile;
      this.worker.postMessage({id,tile:{left,top,scale,exact},size:SIZE,pad:PAD,...result.value},[result.value.samples.buffer]);
    }
    this.spent+=performance.now()-start;
    this.schedule();
  }
  // Reprioritise outstanding work instead of growing a FIFO on long flings.
  request(visible,extra){
    const wanted=new Map();
    for(const tile of visible){tile.visible=true;wanted.set(tile.key,tile);}
    for(const tile of extra){
      if(wanted.size>=this.capacity)break;
      if(!wanted.has(tile.key)){tile.visible=false;wanted.set(tile.key,tile);}
    }
    if(this.preparing&&!wanted.has(this.preparing.tile.key))this.preparing=null;
    if(this.preparing){
      this.preparing.tile.visible=wanted.get(this.preparing.tile.key).visible;
      wanted.delete(this.preparing.tile.key);
    }
    for(const job of this.inflight.values()){
      if(!wanted.has(job.tile.key))job.cancelled=true;
      if(!job.cancelled)wanted.delete(job.tile.key);
    }
    this.queue.clear();
    for(const [k,tile] of wanted)if(!this.cache.touch(k))this.queue.set(k,tile);
    this.schedule();
  }
  update(box,moving){
    if(this.disabled)return;
    try{this.plan(box,moving);}catch{this.fail();}
  }
  // Before the first complete LOD, let the compositor scale the existing
  // surface. Its viewport remains unclipped inside the pane so zoom-out can
  // expose freshly mounted neighbours. A4 has its own moving paper clip.
  compositeZoom(x,y,matrix){
    const v=this.view,p=v.zoomPreview;
    if(this.showing||this.disabled||!p||p.paper||!this.dense||v.drawing||!supported(v,this.ink)){
      this.releaseZoom();return false;
    }
    const style=v.svg.style;
    if(!this.composite){
      this.composite={x,y,zoom:v.zoom};
      v.zoomGroup.setAttribute('transform',matrix);
      v.svg.classList.add('is-zoom-source');
    }
    const base=this.composite,k=v.zoom/base.zoom;
    base.matrix=matrix;
    style.transform=`matrix(${k},0,0,${k},${x-k*base.x},${y-k*base.y})`;
    return true;
  }
  releaseZoom(){
    if(!this.composite)return;
    const v=this.view;
    v.svg.classList.remove('is-zoom-source');v.svg.style.transform='';
    v.zoomGroup.setAttribute('transform',this.composite.matrix);
    this.composite=null;
  }
  covers(box){
    if(!this.showing||!box||!this.drawnBox||this.dpr!==(this.win.devicePixelRatio||1))return false;
    const b=this.drawnBox;
    return b.minX===box.minX&&b.minY===box.minY&&b.maxX===box.maxX&&b.maxY===box.maxY;
  }
  viewport(box,moving,changed){
    if(!this.ink||this.disabled)return false;
    if(changed||!supported(this.view,this.ink)){this.releaseZoom();this.hide();return false;}
    const last=this.lastBox;
    const moved=last&&(box.minX!==last.minX||box.minY!==last.minY);
    // The camera already requested its leading strip. A second pass for the
    // same position would replace the forecast with a zero-velocity request.
    const waiting=this.waiting&&box&&last&&!moved&&box.maxX===last.maxX&&box.maxY===last.maxY&&
      this.dpr===(this.win.devicePixelRatio||1)&&(this.queue.size||this.preparing||this.inflight.size);
    if(waiting&&!this.view.zoomPreview&&!this.view.drawing){
      // A stationary frame can be the scheduler's only chance to finish a
      // partial SVG window or retire its old paths. Tile replies don't retry it.
      const budget=this.view.viewportScheduler.currentBudget;
      if(budget?.deferred||budget?.expiry.size)return false;
      // Keep a complete SVG window stable until it really needs new ink.
      return this.ink.index.query(box).every(r=>this.view.strokePaths.has(r.stroke.id));
    }
    if(!this.covers(box))this.update(box,moving&&moved);
    if(!this.covers(box))return false;
    // The underlay is complete. Keep the exact vector window for a quick
    // reversal rather than rebuilding hundreds of hidden paths every frame.
    return this.deferred||!!this.target||!!this.overlay;
  }
  plan(box,moving){
    const v=this.view,ink=this.ink;
    this.waiting=false;
    if(!box || !ink || ink!==v.viewportScheduler?.ink || v.panInertia?.animation || !supported(v,ink)){
      this.hide();return;
    }
    const {paths=0,weight=0,points=0}=ink.load||{};
    const virtual=!ink.resident&&ink.fine&&ink.records.size>=512;
    const cost=Math.max(paths/(virtual?240:780),weight/3200000,points/48000);
    // On a long notebook a pause in a gap (or on blank trailing paper) says
    // nothing about the next row. Keep prefetching both ways across the gap.
    const notebook=virtual&&v.engine.document.canvas?.mode==='a4-grid'&&!ink.fits();
    this.dense=notebook||cost>=(this.dense ? .62 : 1);
    const last=this.lastBox;
    this.lastBox=box;
    const zoom=v.zoom,dpr=this.win.devicePixelRatio||1, preview=v.zoomPreview;
    if(this.dpr!==dpr){this.invalidate();this.dpr=dpr;}
    if(v.drawing&&this.covers(box))return;
    if(!this.dense&&!this.showing&&!(preview&&cost>.4))return;
    const width=box.maxX-box.minX,height=box.maxY-box.minY;
    const dx=last?box.minX-last.minX:0,dy=last?box.minY-last.minY:0;
    const speed=Math.hypot(dx,dy)*zoom;
    // At high refresh rates a smooth wheel gesture can travel less than four
    // pixels every frame, even when it crosses several screens uninterrupted.
    const wanted=preview || moving && (this.showing||v.strokeLinks?.navigation?.motion||notebook&&v.wheelScroll||weight>=5000000||speed>(virtual?4:22)||v.renderFrames.slow);
    const preferred=levels.slice().sort((a,b)=>Math.abs(Math.log2(zoom/a))-Math.abs(Math.log2(zoom/b)));
    // Prefer at least one source pixel per screen pixel. Back off on large
    // displays so that a complete working set and its leading edge fit.
    let level=levels.find(z=>z>=zoom)||4,visible;
    for(;level>=.25;level/=2){
      visible=tilesFor(box,level*dpr,Math.floor(this.capacity*.7));
      if(visible.length)break;
    }
    if(!visible.length){this.hide();return;}
    const look=Math.min(12,100/v.renderFrames.period);
    const fx=preview?0:dx*look,fy=preview?0:dy*look;
    const pad=preview?.baseZoom<zoom ? .04 : .15;
    const ahead={minX:box.minX-width*pad+Math.max(-width,Math.min(0,fx)),minY:box.minY-height*pad+Math.max(-height,Math.min(0,fy)),
      maxX:box.maxX+width*pad+Math.min(width,Math.max(0,fx)),maxY:box.maxY+height*pad+Math.min(height,Math.max(0,fy))};
    let extra=tilesFor(ahead,level*dpr,this.capacity*2);
    // On a narrow notebook most horizontal tiles are empty. Spend the spare
    // background slots on rows above and below the viewport before the first
    // scroll, without displacing any visible or leading-edge requests.
    if(virtual&&!moving&&!preview&&v.engine.document.canvas?.mode==='a4-grid'){
      const strip={minX:0,maxX:v.surfaceWidth,minY:Math.max(0,box.minY-height),maxY:box.maxY+height};
      if(strip.maxX>0)extra=extra.concat(tilesFor(strip,level*dpr,this.capacity*2));
    }
    const urgent=speed&&!preview?leadingStrip(visible,extra,dx,dy):visible;
    this.request(urgent.length<=this.capacity?urgent:visible,extra);
    if(!wanted||v.drawing){this.hide();return;}
    // Swap only complete frames. Switching individual tiles between scales
    // would double-paint translucent strokes at the seams.
    for(const z of new Set([level,this.activeLevel,...preferred])){
      if(!z||zoom/z>2.5||z/zoom>3)continue;
      const tiles=z===level ? visible : tilesFor(box,z*dpr,this.capacity);
      if(!tiles.length||!tiles.every(t=>this.cache.items.has(t.key)))continue;
      this.draw(box,tiles,zoom*dpr,dpr);this.activeLevel=z;return;
    }
    this.hide();this.waiting=true;
  }
  draw(box,tiles,scale,dpr,exact=false){
    const v=this.view,p=v.zoomPreview;
    this.releaseZoom();
    // Tutorial widgets and the destination pulse belong below compiled ink.
    // Use its SVG stack slot throughout the trip, including before the pulse.
    const navigation=v.strokeLinks?.navigation;
    const inStack=!!(v.fundingWidget||v.foundersLayer||navigation?.motion||navigation?.highlight);
    if(this.canvas&&!!this.foreign!==inStack){
      this.canvas.parentNode?.remove();this.canvas.width=this.canvas.height=1;
      this.canvas=this.ctx=this.foreign=null;this.showing=false;
    }
    if(!this.canvas){
      this.canvas=v.svg.ownerDocument.createElement('canvas');
      this.canvas.className='graphite-ink-preview';this.canvas.setAttribute('aria-hidden','true');
      this.ctx=this.canvas.getContext('2d');
      this.canvas.addEventListener('contextlost',e=>{if(this.canvas===e.target)this.fail();});
      if(inStack){
        const foreign=this.foreign=v.svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg','foreignObject');
        foreign.setAttribute('pointer-events','none');foreign.setAttribute('aria-hidden','true');
        foreign.appendChild(this.canvas);v.zoomGroup.insertBefore(foreign,v.nodeGroup);
      }else{
        const clip=v.svg.ownerDocument.createElement('div');
        clip.className='graphite-ink-viewport';clip.appendChild(this.canvas);
        v.canvasLayer.insertBefore(clip,v.svg);
      }
    }
    const canvas=this.canvas,ctx=this.ctx;
    // Avoid reallocating a full GPU surface for 1876.0000000000002 px.
    const w=Math.ceil((box.maxX-box.minX)*scale-1e-5),h=Math.ceil((box.maxY-box.minY)*scale-1e-5);
    if(canvas.width!==w||canvas.height!==h){
      canvas.width=w;canvas.height=h;canvas.style.width=`${w/dpr}px`;canvas.style.height=`${h/dpr}px`;
    }
    if(ctx.isContextLost?.())throw Error('Lost preview context');
    ctx.clearRect(0,0,w,h);
    if(this.foreign){
      this.foreign.setAttribute('width',w/dpr);this.foreign.setAttribute('height',h/dpr);
      this.foreign.setAttribute('transform',`translate(${box.minX} ${box.minY}) scale(${1/v.zoom})`);
    }else{
      const left=p?0:(box.minX-v.canvasOrigin.x)*v.zoom,top=p?0:(box.minY-v.canvasOrigin.y)*v.zoom;
      canvas.style.transform=`translate3d(${left}px,${top}px,0)`;
      canvas.style.clipPath=p?v.svg.style.clipPath:'';
    }
    const ratio=scale/tiles[0].scale;
    const ox=box.minX*scale,oy=box.minY*scale;
    for(const tile of tiles){
      const {bitmap}=this.cache.touch(tile.key);
      if(!bitmap)continue;
      const x=tile.left*ratio-ox,y=tile.top*ratio-oy;
      // Both neighbours share an integer edge. Sample through the gutter
      // rather than antialiasing two adjacent translucent rectangles.
      const l=Math.round(x),t=Math.round(y),dw=Math.round(x+SIZE*ratio)-l,dh=Math.round(y+SIZE*ratio)-t;
      ctx.drawImage(bitmap,PAD+(l-x)/ratio,PAD+(t-y)/ratio,dw/ratio,dh/ratio,l,t,dw,dh);
    }
    if(!this.showing){
      v.nodeGroup.classList.add('is-rasterized');
      canvas.classList.add('is-visible');this.showing=true;
    }
    this.overlay?.remove();this.overlay=null;
    this.drawnBox=box;this.exact=exact;this.target=null;
    if(exact)this.activeLevel=v.zoom;
    else {this.deferred=true;this.afterMotion();}
  }
}

function createInkTiles(view){
  const w=view.svg.ownerDocument.defaultView;
  if(!w?.Worker||!w.OffscreenCanvas||!w.ImageBitmap||typeof GRAPHITE_TILE_WORKER_SOURCE!=='string')return null;
  return new InkTiles(view,GRAPHITE_TILE_WORKER_SOURCE);
}

module.exports={createInkTiles,InkTiles,TileCache,tilesFor,pack};
