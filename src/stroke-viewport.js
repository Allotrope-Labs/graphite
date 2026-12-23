const {StrokeSpatialIndex}=require('../engine/stroke-selection');
const {inkPaintedBounds}=require('./ink-outline');
const {NodeViewport}=require('./node-viewport');
const {validViewport}=require('./render-frames');
const modes=new Set(['full','nodes','strokes-shadow','strokes','auto']);
const touches=(a,b,p=0)=>a.minX<=b.maxX+p&&a.maxX>=b.minX-p&&a.minY<=b.maxY+p&&a.maxY>=b.minY-p;
const same=(a,b)=>a===b||!!a&&!!b&&a.length===b.length&&a.every((x,i)=>x===b[i]);
const distance=(box,b)=>Math.max(0,box.minX-b.maxX,b.minX-box.maxX,box.minY-b.maxY,b.minY-box.maxY);

// Treat the forecast as a hint. Forecast work can use only the time left by
// visible ink. Estimate the next slice from measured mounting costs, rather
// than assuming that one pressure outline costs one short pen stroke.
class WindowBudget {
  constructor(){this.msPerUnit=.024;this.expiry=new Map();}
  begin(view,time){
    this.covered=!!view.inkTiles?.hydrating;
    this.moving=!!(view.wheelScroll||view.panState||view.zoomPreview||view.panInertia||view.strokeLinks?.navigation?.motion);
    if(this.time!==time){
      this.time=time;
      // Rebuild the destination window after a fling while it is covered.
      // Use the idle budget here, not the smaller speculative scrolling slice.
      this.remaining=Math.min(2,view.renderFrames.period*(this.covered ? .26 : .12))/this.msPerUnit;
      this.removals=this.covered ? 40 : 96;
    }
    this.units=0;this.deferred=false;this.missing=false;this.wake=Infinity;
  }
  measure(ms){
    if(this.units>=8)this.msPerUnit=.8*this.msPerUnit+.2*Math.max(.008,Math.min(.1,ms/this.units));
  }
  select(active,previous,box,forecast,keep,time){
    const pending=[];
    for(const r of active){
      if(previous.has(r))continue;
      const cost=Math.min(64,1+r.weight/8000);
      if(!this.covered&&touches(box,r.box)){this.remaining-=cost;this.units+=cost;}
      else {active.delete(r);pending.push({r,cost,d:distance(box,r.box)});}
    }
    pending.sort((a,b)=>a.d-b.d);
    for(const {r,cost,d} of pending){
      if(this.remaining<=0){this.deferred=true;this.missing=d===0;break;}
      this.remaining-=cost;this.units+=cost;active.add(r);
    }
    // Keep the most recently visible ink mounted through a quick reversal.
    // The active set precedes older retained entries in insertion order. Use
    // both limits: a short pressure stroke can cost more than a line of text.
    const warm=this.moving&&!this.covered;
    const maxRetained=warm?768:512, lifetime=warm?1400:500;
    let retained=0,weight=0;
    for(const r of previous){
      if(active.has(r)||touches(box,r.box,keep)||forecast&&touches(forecast,r.box,keep)){
        this.expiry.delete(r);active.add(r);continue;
      }
      // Cap time retention independently of the visible population. Do not
      // keep a new copy of every expensive path visited during a long scroll.
      // Do not retain distant selection pins or ink left behind by a jump.
      const near=!warm||distance(box,r.box)<=2*Math.max(box.maxX-box.minX,box.maxY-box.minY);
      const until=Math.min(this.expiry.get(r)??Infinity,time+(near?lifetime:200));
      if(until>time&&retained<maxRetained&&weight+r.weight<=4000000){
        retained++;weight+=r.weight;this.expiry.set(r,until);
        this.wake=Math.min(this.wake,until);active.add(r);
      }else if(this.removals>0){
        this.removals--;this.expiry.delete(r);
      }else{
        this.deferred=true;active.add(r);
      }
    }
  }
}

// Bound resident SVG by estimated path volume as well as object count. A
// pressure point emits multiple disk sweeps, ordinary ink just a few coordinates.
// Small, separate drawings often have only one or two paths per group. Let
// these use spare path slots without increasing the total SVG element budget.
const residentLimit = {initialNodes:128, nodes:256, paths:1280, points:80000, characters:4000000};
function pathWeight(stroke){
  return stroke.points.length*(stroke.inkDynamics||stroke.ink?.penType==='handwriting'?400:44);
}
// Outside sketch mode a sketch uses the same opaque geometry and color as
// ordinary ink. The mode and its fade are checked by the tile presenter.
const specialInk=s=>!!(s.comment||s.callout||s.icon||s.iconPaths||s.paths);

// Include display rounding, anti-aliasing at minimum zoom and isolated move
// segments without changing the exact painted bounds used by other tools.
function paintBox(stroke,width){
  const b=inkPaintedBounds(stroke,width),p=4.012;
  const box={minX:b.minX-p,minY:b.minY-p,maxX:b.maxX+p,maxY:b.maxY+p};
  if(!validViewport(box))throw Error('Invalid ink bounds');
  return box;
}

class StrokeViewport {
  constructor(document,widthFor,defer=false){
    this.document=document;this.records=new Map();this.points=0;this.previous=new Set();this.pins=new Map();
    this.index=new StrokeSpatialIndex([],128,r=>r.box);
    this.characters=0;this.special=0;
    if(!defer)require('../engine/cooperative').drain(this.populate(widthFor));
  }
  *populate(widthFor){
    for(const node of this.document.nodes)for(const [rank,stroke] of node.strokes.entries()){
      this.add(node,stroke,rank,widthFor);
      if(this.records.size%32===0)yield;
    }
    return this;
  }
  add(node,stroke,rank,widthFor,append=false){
    const width=widthFor(stroke);
    const record={node,stroke,rank,width,box:paintBox(stroke,width),weight:pathWeight(stroke),count:stroke.points.length,
      special:specialInk(stroke)};
    if(record.special)this.special++;
    this.invalidate?.(record.box,append?record:null);
    this.characters+=record.weight;
    this.records.set(stroke.id,record);this.index.add(record);this.points+=stroke.points.length;
    this.lastPlan=null;
    return record;
  }
  remove(id){
    const record=this.records.get(id);
    if(!record)return;
    if(record.special)this.special--;
    this.invalidate?.(record.box,null,record.stroke);
    this.index.remove(record);this.records.delete(id);this.previous.delete(record);
    this.budget?.expiry.delete(record);
    this.characters-=record.weight;
    this.points-=record.count;this.lastPlan=null;
  }
  relocate(strokes,widthFor){
    for(const stroke of strokes){
      const r=this.records.get(stroke.id);if(!r)continue;
      const old=r.box;r.stroke=stroke;r.width=widthFor(stroke);r.box=paintBox(stroke,r.width);this.index.relocate(r,old);
      const special=specialInk(stroke);
      if(special!==r.special){this.special+=special?1:-1;r.special=special;}
      this.lastPlan=null;
      this.invalidate?.(old,null,stroke);this.invalidate?.(r.box);
      this.points+=stroke.points.length-r.count;r.count=stroke.points.length;
      this.characters-=r.weight;r.weight=pathWeight(stroke);this.characters+=r.weight;
    }
  }
  pin(reason,ids){
    const token=Symbol(reason);this.pins.set(token,new Set(ids));return ()=>this.pins.delete(token);
  }
  fits(){
    const nodes=this.document.nodes.length;
    const pathSlots=residentLimit.paths-Math.max(0,nodes-residentLimit.initialNodes);
    return nodes<=residentLimit.nodes && this.records.size<=pathSlots &&
      this.points<=residentLimit.points && this.characters<=residentLimit.characters;
  }
  query(view,box,extra,mode,now=performance.now(),budget=null,warming=false){
    if(!validViewport(box)||!(view.zoom>0))return this.lastPlan;
    const zoom=view.zoom,margin=160/zoom,keep=256/zoom;
    const active=new Set(this.index.query(box,margin));
    let points=0,weight=0;
    for(const r of active){points+=r.count;weight+=r.weight;}
    this.load={paths:active.size,points,weight};
    const fraction=points/Math.max(1,this.points);
    const busy=view.zoomPreview||view.panInertia||view.panState||view.navigationBusy||view.drawing||view.toolHost?.busy;
    if(mode==='auto'){
      // Decide on the initial window. Do not promote a sparse document to a
      // full mount synchronously when the camera enters its dense region.
      const initialFraction=this.document.nodes.length<=residentLimit.initialNodes ? .30 : .70;
      if(!this.camera && this.resident===undefined && fraction>=initialFraction && this.fits() && !view.viewportDiagnostics){
        this.resident=true;
        return this.lastPlan={fine:false};
      }
      if(fraction<.70)this.fine=true;
      if(!busy&&!warming&&fraction>.85){this.idleSince??=now;if(now-this.idleSince>=300)this.fine=false;}
      else this.idleSince=null;
    }else this.fine=true;
    const last=this.camera;
    // Programmatic scroll and its native scroll event can report the same
    // coordinates. Keep the forecast alive instead of removing and remounting
    // the leading strip on every duplicate callback.
    const duplicate=last&&box.minX===last.minX&&box.minY===last.minY&&box.maxX===last.maxX&&box.maxY===last.maxY;
    let forecast=null;
    if(duplicate&&now>=last.time&&now-last.time<120&&!view.zoomPreview){
      forecast=last.forecast;
    }else if(!duplicate&&last&&now-last.time>0&&now-last.time<120&&!view.zoomPreview){
      const advance=(d,span,prev)=>{
        const target=Math.min(span,Math.abs(d)*100/(now-last.time));
        if(mode!=='auto')return Math.sign(d)*target;
        // A reversal takes effect immediately. Limit how quickly a single
        // short sample can grow the strip; damp changes in the same direction.
        const prior=Math.sign(prev)===Math.sign(d)?Math.abs(prev):0;
        const smoothed=prior ? .55*prior+.45*target : target;
        return Math.sign(d)*Math.min(span,prior+span*.16,smoothed);
      };
      const dx=advance(box.minX-last.minX,box.maxX-box.minX,(last.forecast?.minX??last.minX)-last.minX);
      const dy=advance(box.minY-last.minY,box.maxY-box.minY,(last.forecast?.minY??last.minY)-last.minY);
      if(dx||dy)forecast={minX:box.minX+dx,maxX:box.maxX+dx,minY:box.minY+dy,maxY:box.maxY+dy};
    }
    if(!duplicate)this.camera={...box,time:now,forecast};
    if(forecast)for(const r of this.index.query(forecast,margin))active.add(r);
    const retain=extra.length||view.drawing||view.toolHost?.busy||view.colorFeedback?.active;
    if(budget&&!retain&&this.fine)budget.select(active,this.previous,box,forecast,keep,budget.time);
    else {
      this.budget?.expiry.clear();
      for(const r of this.previous)if(warming||retain||view.zoomPreview||touches(box,r.box,keep)||forecast&&touches(forecast,r.box,keep))active.add(r);
    }
    const add=id=>{const r=this.records.get(id);if(r)active.add(r);};
    for(const ids of this.pins.values())for(const id of ids)add(id);
    for(const id of view.erasePreviewIds||[])add(id);
    for(const id of view.tagSelectionIds||[])add(id);
    for(const s of this.document.content.resolve(view.engine.editingInkIds))add(s.id);
    const whole=new Set([...extra,...view.toolHost?.selectedIds||[]]);
    for(const id of whole)for(const s of this.document.nodeIndex.get(id)?.strokes||[])add(s.id);
    for(const card of view.flashcards?.cards||[])if(touches(box,card.box,margin)||view.flashcards.transitions.has(card.id)||view.flashcards.isOpen(card.id)){
      add(card.owner.id);for(const r of this.index.query(card.box,16))active.add(r);
    }
    if(warming){
      // Only a bounded, idle page is eligible. Keep the current window and
      // fill a few more slots in document order without moving the camera.
      let remaining=16;
      for(const r of this.records.values())if(!active.has(r)){
        active.add(r);
        remaining-=1+r.weight/8000;
        if(remaining<=0)break;
      }
      if(active.size===this.records.size){
        this.resident=true;this.previous=active;this.budget?.expiry.clear();
        return this.lastPlan={fine:false};
      }
    }
    const groups=new Map();
    for(const r of active){if(!groups.has(r.node))groups.set(r.node,[]);groups.get(r.node).push(r);}
    for(const [node,records] of groups)groups.set(node,records.sort((a,b)=>a.rank-b.rank).map(r=>r.stroke));
    this.previous=active;
    if(mode==='strokes-shadow'||view.viewportDiagnostics){
      const missed=[];let visible=0;
      for(const r of this.records.values())if(touches(box,r.box)){visible++;if(!active.has(r))missed.push(r.stroke.id);}
      const log=view.viewportLog??=[];log.push({visible,missed,candidates:active.size,fraction,zoom,ms:performance.now()-now});
      if(log.length>120)log.shift();
    }
    return this.lastPlan={groups,fine:this.fine&&mode!=='strokes-shadow'};
  }
}

class ViewportScheduler {
  static wantsInk(view,d){
    const mode=view.viewportMode||view.preferences?.viewportMode||'auto';
    if(mode!=='auto')return mode==='strokes'||mode==='strokes-shadow';
    let count=0,points=0;
    for(const n of d.nodes)for(const s of n.strokes)if(++count>=512||(points+=s.points.length)>=32768)return true;
    return false;
  }
  static async prepare(view,d,work,widthFor){
    const {cooperate}=require('../engine/cooperative');
    const ink=this.wantsInk(view,d);
    if(!ink&&d.nodes.length<=256)return;
    const nodes=await cooperate(new NodeViewport(d,true).populate(),work);
    if(ink)nodes.ink=await cooperate(new StrokeViewport(d,null,true).populate(widthFor),work);
    return nodes;
  }
  constructor(view,prepared){
    const d=view.engine.document,mode=view.viewportMode||view.preferences?.viewportMode||'auto';
    this.mode=modes.has(mode)?mode:'auto';this.document=d;
    if(!view.flashcards?.viewport||this.mode==='full')return;
    if((d.liveFields && this.mode==='auto') || ViewportScheduler.wantsInk(view,d))
      this.ink=prepared?.document===d&&prepared.ink||new StrokeViewport(d,s=>view.strokeWidth(s));
    if(this.ink||this.mode==='nodes'||d.nodes.length>256)this.nodes=prepared?.document===d?prepared:new NodeViewport(d);
  }
  resident(){
    if(!this.ink?.resident)return false;
    if(this.ink.fits())return true;
    this.ink.resident=false;
    return false;
  }
  cancelWindowWork(){
    this.cancelWarmup();
    this.cancelWake();
  }
  cancelWake(){
    if(this.wakeTimer!=null)clearTimeout(this.wakeTimer);
    this.wakeTimer=null;this.wakeAt=null;
  }
  cancelWarmup(){
    if(this.idle!=null)this.idleWindow.cancelIdleCallback(this.idle);
    this.idle=this.idleWindow=null;
  }
  warmWhenIdle(view){
    const ink=this.ink,win=view.renderFrames?.win;
    // This mounts the normal SVG paths, including comments and callouts. Only
    // the bitmap presenter needs to exclude unsupported types of ink.
    if(this.idle!=null||!win?.requestIdleCallback||this.mode!=='auto'||view.viewportDiagnostics||view.navigationBusy||
       !ink?.fine||ink.resident||!ink.fits()||view.inkTiles?.showing)return;
    this.idleWindow=win;
    this.idle=win.requestIdleCallback(deadline=>{
      this.idle=this.idleWindow=null;
      if(view.closing||!view.ready||view.viewportScheduler!==this||view.engine.document!==this.document||
         win!==view.renderFrames?.win||view.svg.ownerDocument.hidden||!view.scrollEl.clientWidth||!view.scrollEl.clientHeight||
         view.navigationBusy||view.drawing||view.toolHost?.busy||view.toolHost?.livePreview||view.colorFeedback?.active||
         view.widthSession||view.inkTiles?.showing||view.viewportDiagnostics||ink.resident||!ink.fits())return;
      if(deadline.timeRemaining()<2)return this.warmWhenIdle(view);
      this.warming=true;
      try{view.syncNodeWindow(view.cameraLayout()?.box||view.flashcards.viewport());}
      finally{this.warming=false;}
    });
  }
  continueWindow(view,budget){
    // requestViewport during the viewport phase just sets its pending bit;
    // the renderer checks it again after painting, on the next frame.
    if(budget.deferred){view.flashcards.requestViewport();return;}
    if(this.wakeAt===budget.wake)return;
    this.cancelWake();
    if(!Number.isFinite(budget.wake))return;
    this.wakeAt=budget.wake;
    this.wakeTimer=setTimeout(()=>{
      this.wakeTimer=this.wakeAt=null;
      if(view.viewportScheduler===this&&!view.closing)view.flashcards?.requestViewport();
    }, Math.max(1,budget.wake-budget.time));
  }
  plan(view,box,extra,cameraOnly=false){
    this.currentBudget=null;
    const window=this.motionWindow;
    this.motionWindow=null;
    const all=this.document.nodes;
    if(!this.nodes)return {nodes:all,groups:null};
    // A display:none pane has no destination. Keep its last window on a
    // camera notification; on a model replacement retire stale DOM instead.
    // Neither case should fall through to the full-document fallback.
    if(!validViewport(box)){
      this.cancelWindowWork();
      view.cameraStamp=undefined;
      if(cameraOnly)return null;
      if(this.ink){
        this.ink.previous.clear();this.ink.budget?.expiry.clear();this.ink.resident=undefined;
        this.ink.camera=this.ink.lastPlan=null;
      }
      return {nodes:[],groups:null};
    }
    // A pinned selection can cause syncNodeWindow to reorder its working set.
    if(this.resident())return {nodes:all.slice(),groups:null};
    const stamp=view.cameraStamp??view.cameraTime?.()??performance.now();
    view.cameraStamp=undefined;
    if(!this.warming&&cameraOnly&&this.ink&&this.mode==='auto'&&view.renderFrames&&(this.ink.previous.size||view.inkTiles?.hydrating)&&!view.viewportDiagnostics){
      this.currentBudget=this.ink.budget??=new WindowBudget();
      // The last complete stroke window includes 160 screen pixels of overscan.
      // Small wheel/zoom steps can reuse it without sorting and regrouping the
      // same paths. Edits invalidate lastPlan, and eviction deadlines still run.
      const ink=this.ink,time=view.renderFrames.time??stamp;
      const moving=(view.wheelScroll||view.zoomPreview||view.panState||view.strokeLinks?.navigation?.motion)&&!view.inkTiles?.hydrating&&
        !view.drawing&&!view.toolHost?.busy&&!view.toolHost?.transformPreview&&!view.toolHost?.selectedIds?.length&&!view.colorFeedback?.active&&
        !view.erasePreviewIds?.size&&!view.tagSelectionIds?.size&&!view.engine.editingInkIds?.length&&
        !ink.pins.size&&!view.vdbVisible&&!view.flashcards?.transitions?.size&&!view.flashcards?.revealed?.size;
      if(moving&&window&&ink.lastPlan===window.plan&&time<ink.budget.wake&&
          Math.max(Math.abs(box.minX-window.box.minX),Math.abs(box.minY-window.box.minY),
            Math.abs(box.maxX-window.box.maxX),Math.abs(box.maxY-window.box.maxY))<window.padding){
        this.motionWindow=window;return null;
      }
      this.currentBudget.begin(view,time);
      if(moving)this.motionWindow={box:{...box},padding:64/view.zoom};
    }
    const plan=this.ink?.query(view,box,extra,this.mode,stamp,this.currentBudget,this.warming);
    if(plan?.fine){
      if(this.warming)this.cancelWake();
      this.warmWhenIdle(view);
    }
    else if(this.warming)this.cancelWindowWork();
    if(this.motionWindow){
      if(plan.fine&&!this.currentBudget.deferred)this.motionWindow.plan=plan;
      else this.motionWindow=null;
    }
    if(this.currentBudget)this.continueWindow(view,this.currentBudget);
    if(!plan?.fine&&this.mode!=='nodes'&&all.length<=256)return {nodes:all.slice(),groups:null};
    const nodes=this.nodes.query(view,box,extra);
    if(!plan?.fine)return {nodes,groups:null};
    const owners=new Set(nodes);
    for(const n of plan.groups.keys())if(!owners.has(n))nodes.push(n);
    if(nodes.length>owners.size)nodes.sort((a,b)=>this.nodes.order.get(a)-this.nodes.order.get(b));
    return {nodes,groups:plan.groups};
  }
}
module.exports={StrokeViewport,ViewportScheduler,same,paintBox};
