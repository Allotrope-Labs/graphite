const {widgetDocument}=require('./tutorial-asset');
const {RULE,founderStrokes}=require('../content/founders');
const baseline=require('../../resources/data/founders.json');
const {StrokeSpatialIndex,visualInk}=require('../../engine/stroke-selection');
const {prepareStrokePath}=require('../ink-outline');
const {effectiveStrokeColor}=require('../../engine/ink-style');
const {colorCSS,sameColor}=require('../../engine/color-values');
const {validViewport}=require('../render-frames');
const {equalTree}=require('../../engine/storage/primitives');

const TITLE='stroke_mxyk3f8f_8zx_fkpbtq';
function origin(doc){
  if(!widgetDocument(doc))return null;
  const rule=doc.content.find(RULE)?.bbox;
  return rule&&rule.minX<=12&&rule.maxX>=560&&rule.maxY-rule.minY<=1?rule.maxY:null;
}
const near=(a,b)=>Math.abs(a-b)<.002;
function matches(s,original,dy,width){
  if(!s||!near(width,original.width)||!sameColor(effectiveStrokeColor(s),original.ink.color)||
    (s.ink?.penType||'standard')!==original.ink.penType||!equalTree(s.inkDynamics??null,original.inkDynamics??null))return false;
  const points=visualInk(s).points;
  return points.length===original.points.length&&points.every((p,i)=>{
    const q=original.points[i];return near(p.x,q.x)&&near(p.y,q.y+dy)&&!!p.move===!!q.move;
  });
}
const shift=(box,dy)=>({...box,minY:box.minY+dy,maxY:box.maxY+dy});

// Compute once per revision, not on every pen lift. The conservative hull
// doesn't construct pressure outlines until a stroke enters the camera window.
const projections=new WeakMap();
function projection(base,remote){
  if(projections.has(remote))return projections.get(remote);
  const originals=new Map(base.map(s=>[s.id,s])),replaced=new Set();
  const next=new Map(remote.map(s=>[s.id,s]));
  for(const s of base){
    const replacement=next.get(s.id);
    if(!replacement||!matches(replacement,s,0,replacement.width))replaced.add(s.id);
  }
  const rows=[];
  for(const s of remote){
    if(originals.has(s.id)&&!replaced.has(s.id))continue;
    const b=s.bbox,cy=(b.minY+b.maxY)/2,side=cy<160?0:(b.minX+b.maxX)/2<270?1:2;
    let row=rows.find(r=>r.side===side&&(!side||Math.abs(r.cy-cy)<21));
    if(!row){row={side,cy,strokes:[],box:{...b}};rows.push(row);}
    const pad=s.width/2+1;
    const box={minX:b.minX-pad,minY:b.minY-pad,maxX:b.maxX+pad,maxY:b.maxY+pad};
    row.strokes.push({s,box});
    for(const k of ['X','Y']){
      row.box['min'+k]=Math.min(row.box['min'+k],box['min'+k]);
      row.box['max'+k]=Math.max(row.box['max'+k],box['max'+k]);
    }
  }
  const result={originals,replaced,rows};projections.set(remote,result);return result;
}

// Match the original ink, not node ownership (a split can change field IDs).
// The template stays editable. Only superseded, untouched paths are masked.
function layout(doc,base,remote,widthFor){
  const y=origin(doc);
  if(y==null)return null;
  const {originals,replaced,rows}=projection(base,remote),untouched=new Set(),hidden=new Set();
  const anchors=[];
  for(const s of base){
    const local=doc.content.find(s.id);
    if(!local)continue;
    const dy=local.bbox.minY-s.bbox.minY;
    if(!matches(local,s,dy,widthFor(local)))continue;
    untouched.add(s.id);
    if(replaced.has(s.id))hidden.add(s.id);
    if(s.id===TITLE||s.bbox.minY>160)anchors.push({id:s.id,top:s.id===TITLE?0:s.bbox.minY,dy});
  }
  anchors.sort((a,b)=>a.top-b.top);
  const items=[];
  for(const row of rows){
    const anchor=anchors.findLast(a=>a.top<=row.cy+10),dy=anchor?.dy??y;
    if(row.box.minY+dy<=y)continue;
    const occupied=doc.content.query(shift(row.box,dy),3).some(s=>s.id!==RULE&&!untouched.has(s.id));
    if(occupied)continue;
    for(const {s,box} of row.strokes){
      if(originals.has(s.id)&&!untouched.has(s.id))continue;
      items.push({s,anchor:anchor?.id??RULE,dy,box:shift(box,dy)});
    }
  }
  return {hidden,items,index:new StrokeSpatialIndex(items,128,r=>r.box)};
}

class FoundersLayer {
  constructor(view,resource){this.view=view;this.resource=resource;this.paths=new Map();this.masked=new Map();}
  sync(doc){
    if(origin(doc)==null||this.view.setupScreen||this.view.tutorialOffer)return this.clear();
    if(this.doc!==doc){
      this.clear();this.doc=doc;
      this.off=this.resource.subscribe(feed=>{
        this.feed=feed;
        // The bundled revision is already ink in the sheet.
        if(feed.grph===baseline.grph){this.reset();return;}
        this.ready=Promise.all([founderStrokes(baseline),founderStrokes(feed)]).then(([base,remote])=>{
          if(this.doc!==doc||this.feed!==feed)return;
          this.base=base;this.remote=remote;this.rebuild();
        }).catch(error=>console.warn('Graphite: founders layer',error.message));
      });
    }else if(this.remote)this.rebuild();
  }
  rebuild(){
    const next=layout(this.doc,this.base,this.remote,s=>this.view.strokeWidth(s));
    if(!next)return this.clear();
    const previous=this.plan;
    if(previous&&next&&previous.hidden.size===next.hidden.size&&[...next.hidden].every(id=>previous.hidden.has(id))&&
      next.items.length===previous.items.length&&next.items.every(({s,dy,anchor},i)=>{
        const old=previous.items[i];return old.s===s&&old.dy===dy&&old.anchor===anchor;
      }))return this.mask();
    this.plan=next;
    this.mask();
    if(next?.hidden.size||previous?.hidden.size)this.view.inkTiles?.invalidate();
    this.paint(this.view.flashcards?.viewport?.()||this.box);
  }
  mask(){
    for(const [id,path] of this.masked)if(!this.plan?.hidden.has(id)||this.view.strokePaths.get(id)!==path){
      path.classList.remove('graphite-founders-replaced');this.masked.delete(id);
    }
    for(const id of this.plan?.hidden||[]){
      const path=this.view.strokePaths.get(id);
      if(path&&!this.masked.has(id)){path.classList.add('graphite-founders-replaced');this.masked.set(id,path);}
    }
  }
  preview(session){
    this.moving=session?.transform.dy?new Set(session.selection.strokeIds):null;
    this.delta=session?.transform.dy||0;
    if(this.plan)this.paint(this.box);
  }
  paint(box){
    if(!this.plan)return;
    if(!validViewport(box))return;
    this.box=box;
    const margin=160/this.view.zoom,index=this.plan.index;
    let visible=index.query(box,margin);
    if(this.moving)visible=visible.filter(r=>!this.moving.has(r.anchor)).concat(
      index.query(shift(box,-this.delta),margin).filter(r=>this.moving.has(r.anchor)));
    const keep=new Set(visible.map(r=>r.s));
    for(const [s,path] of this.paths)if(!keep.has(s)){path.remove();this.paths.delete(s);}
    if(!visible.length)return;
    const parent=this.view.zoomGroup,svg=tag=>parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg',tag);
    if(!this.group){
      this.group=svg('g');this.group.setAttribute('class','graphite-founders');
      this.group.setAttribute('pointer-events','none');parent.prepend(this.group);
    }
    for(const {s,dy,anchor} of visible){
      let path=this.paths.get(s);
      if(!path){
        const prepared=prepareStrokePath(s,s.width);
        path=svg('path');path.setAttribute('class','graphite-stroke'+(prepared.outline?' graphite-ink-outline':'')+(s.ink.color?' graphite-own-color':''));
        path.setAttribute('d',prepared.d);path.style.setProperty('--graphite-stroke-width',String(s.width));
        if(s.ink.color)path.style.setProperty('--graphite-stroke-color',colorCSS(s.ink.color));
        this.paths.set(s,path);this.group.appendChild(path);
      }
      const transform=`translate(0 ${dy+(this.moving?.has(anchor)?this.delta:0)})`;
      if(path.getAttribute('transform')!==transform)path.setAttribute('transform',transform);
    }
  }
  reset(){
    const hadMask=this.plan?.hidden.size;
    this.plan=this.base=this.remote=this.moving=null;this.mask();
    if(hadMask)this.view.inkTiles?.invalidate();
    this.group?.remove();this.group=null;this.paths.clear();
  }
  clear(){this.off?.();this.off=this.doc=this.feed=this.box=null;this.reset();}
}
module.exports={FoundersLayer,layout,origin};
