const {StrokeSpatialIndex}=require('../engine/stroke-selection');
const {inkPaintedBounds}=require('./ink-outline');
const {NodeViewport}=require('./node-viewport');
const modes=new Set(['full','nodes','strokes-shadow','strokes','auto']);
const touches=(a,b,p=0)=>a.minX<=b.maxX+p&&a.maxX>=b.minX-p&&a.minY<=b.maxY+p&&a.maxY>=b.minY-p;
const valid=b=>b&&[b.minX,b.minY,b.maxX,b.maxY].every(Number.isFinite)&&b.maxX>b.minX&&b.maxY>b.minY;
const same=(a,b)=>a===b||!!a&&!!b&&a.length===b.length&&a.every((x,i)=>x===b[i]);

// Bound resident SVG by estimated path volume as well as object count. A
// pressure point emits multiple disk sweeps, ordinary ink just a few coordinates.
const residentLimit = {nodes:128, paths:1280, points:80000, characters:4000000};
function pathWeight(stroke){
  return stroke.points.length*(stroke.inkDynamics?400:44);
}

// Include display rounding, anti-aliasing at minimum zoom and isolated move
// segments without changing the exact painted bounds used by other tools.
function paintBox(stroke,width){
  const b=inkPaintedBounds(stroke,width),p=4.012;
  const box={minX:b.minX-p,minY:b.minY-p,maxX:b.maxX+p,maxY:b.maxY+p};
  if(!valid(box))throw Error('Invalid ink bounds');
  return box;
}

class StrokeViewport {
  constructor(document,widthFor,defer=false){
    this.document=document;this.records=new Map();this.points=0;this.previous=new Set();this.pins=new Map();
    this.index=new StrokeSpatialIndex([],128,r=>r.box);
    this.characters=0;
    if(!defer)require('../engine/cooperative').drain(this.populate(widthFor));
  }
  *populate(widthFor){
    for(const node of this.document.nodes)for(const [rank,stroke] of node.strokes.entries()){
      this.add(node,stroke,rank,widthFor);
      if(this.records.size%32===0)yield;
    }
    return this;
  }
  add(node,stroke,rank,widthFor){
    const record={node,stroke,rank,box:paintBox(stroke,widthFor(stroke)),weight:pathWeight(stroke),count:stroke.points.length};
    this.characters+=record.weight;
    this.records.set(stroke.id,record);this.index.add(record);this.points+=stroke.points.length;
    this.lastPlan=null;
    return record;
  }
  remove(id){
    const record=this.records.get(id);
    if(!record)return;
    this.index.remove(record);this.records.delete(id);this.previous.delete(record);
    this.characters-=record.weight;
    this.points-=record.count;this.lastPlan=null;
  }
  relocate(strokes,widthFor){
    for(const stroke of strokes){
      const r=this.records.get(stroke.id);if(!r)continue;
      const old=r.box;r.stroke=stroke;r.box=paintBox(stroke,widthFor(stroke));this.index.relocate(r,old);
      this.points+=stroke.points.length-r.count;r.count=stroke.points.length;
      this.characters-=r.weight;r.weight=pathWeight(stroke);this.characters+=r.weight;
    }
  }
  pin(reason,ids){
    const token=Symbol(reason);this.pins.set(token,new Set(ids));return ()=>this.pins.delete(token);
  }
  pinWindow(box){return this.pin('destination',this.index.query(box).map(r=>r.stroke.id));}
  fits(){
    return this.document.nodes.length<=residentLimit.nodes && this.records.size<=residentLimit.paths &&
      this.points<=residentLimit.points && this.characters<=residentLimit.characters;
  }
  query(view,box,extra,mode,now=performance.now()){
    if(!valid(box)||!(view.zoom>0))return this.lastPlan;
    const zoom=view.zoom,margin=160/zoom,keep=256/zoom;
    const active=new Set(this.index.query(box,margin));
    const fraction=[...active].reduce((n,r)=>n+r.stroke.points.length,0)/Math.max(1,this.points);
    const busy=view.zoomPreview||view.panInertia||view.panState||view.navigationBusy||view.drawing||view.toolHost?.busy;
    if(mode==='auto'){
      // Decide on the initial window. Do not promote a sparse document to a
      // full mount synchronously when the camera enters its dense region.
      if(!this.camera && this.resident===undefined && this.fits() && fraction>=.30 && !view.viewportDiagnostics){
        this.resident=true;
        return this.lastPlan={fine:false};
      }
      if(fraction<.70)this.fine=true;
      if(!busy&&fraction>.85){this.idleSince??=now;if(now-this.idleSince>=300)this.fine=false;}
      else this.idleSince=null;
    }else this.fine=true;
    const last=this.camera;
    // Programmatic scroll and its native scroll event can report the same
    // coordinates. Keep the forecast alive instead of removing and remounting
    // the leading strip on every duplicate callback.
    const duplicate=last&&box.minX===last.minX&&box.minY===last.minY&&box.maxX===last.maxX&&box.maxY===last.maxY;
    let forecast=null;
    if(duplicate&&now-last.time<120&&!view.zoomPreview){
      forecast=last.forecast;
    }else if(!duplicate&&last&&now-last.time>0&&now-last.time<120&&!view.zoomPreview){
      const advance=(d,span)=>Math.sign(d)*Math.min(span,Math.abs(d)*100/(now-last.time));
      const dx=advance(box.minX-last.minX,box.maxX-box.minX),dy=advance(box.minY-last.minY,box.maxY-box.minY);
      if(dx||dy)forecast={minX:box.minX+dx,maxX:box.maxX+dx,minY:box.minY+dy,maxY:box.maxY+dy};
    }
    if(!duplicate)this.camera={...box,time:now,forecast};
    if(forecast)for(const r of this.index.query(forecast,margin))active.add(r);
    const retain=extra.length||view.zoomPreview||view.drawing||view.toolHost?.busy||view.colorFeedback?.active;
    for(const r of this.previous)if(retain||touches(box,r.box,keep)||forecast&&touches(forecast,r.box,keep))active.add(r);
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
  plan(view,box,extra){
    const all=this.document.nodes;
    if(!this.nodes)return {nodes:all,groups:null};
    // A pinned selection can cause syncNodeWindow to reorder its working set.
    if(this.resident())return {nodes:all.slice(),groups:null};
    const plan=this.ink?.query(view,box,extra,this.mode);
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
