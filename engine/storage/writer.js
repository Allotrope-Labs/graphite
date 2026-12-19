const {BlockWriter}=require('./container');
const {check,BLOCK,utf8,stringify,parseJSON,equalTree,PARTIAL}=require('./primitives');
const {packable,encodePoints}=require('./points');
const {validate,readDocument}=require('./reader');
const {packAuxiliary}=require('./auxiliary');

function split(items,emit){
  if(!items.length)return;
  if(items.length<=32 && items.reduce((total,s)=>total+s.n,0)<=2048)return emit(items);
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(const {x,y} of items){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
  const axis=right-left>=bottom-top?'x':'y',m=items.length>>1;
  items.sort((a,b)=>a[axis]-b[axis]||a.order-b.order);
  split(items.slice(0,m),emit);split(items.slice(m),emit);
}

// Copy just the descriptors that receive references. A document snapshot is
// immutable for this operation. Cache ownership follows placement and stroke ID.
function partition(tree,writer){
  let order=0;
  const pending=new Map(), buckets=new Map(), groups=[],claimed=new Set();
  // Compact accepts coordinates by the size of the entire compressed block.
  // Its partition must depend only on the snapshot, never on edit history.
  // Reuse an old block ID after splitting, not as a hint for the split itself.
  const canonical=writer.profile==='compact';
  function group(items,id){
    if(canonical&&writer.previous){
      const prior=writer.previous.assignments.get(items[0].key)?.id;
      if(prior&&!claimed.has(prior)){id=prior;claimed.add(id);}
    }
    id??=writer.allocate();
    const points=[];
    for(const {s,out,start,n,key} of items){
      writer.assignments.set(key,{id,order:points.length,exclusive:s.points.length>2048});
      out.points.$points.push([id,points.length,n]);
      for(let i=0;i<n;i++)points.push(s.points[start+i]);
    }
    groups.push({id,points,items});
  }
  function area(data,where){
    function list(input,node){
      const small=node && input.length<8 && input.reduce((t,s)=>t+s.points.length,0)<=1024;
      const owner=node?(small?'tiny':'field:'+node.id):'wet';
      const bucket=JSON.stringify([where,owner]);
      return input.map(s=>{
        if(!s.points.every(packable))return s;
        const out={...s,points:{$points:[]}};
        writer.points+=s.points.length;check(writer.points<=writer.budget.points,'Too many points','LIMIT');
        for(let start=0;start<s.points.length;start+=2048){
          const n=Math.min(2048,s.points.length-start),key=JSON.stringify([where,node?.id??null,s.id,start]);
          const old=canonical?undefined:writer.previous?.assignments.get(key);
          let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
          for(let i=start;i<start+n;i++){
            const {x,y}=s.points[i];left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
          }
          const item={s,out,start,n,key,finished:!!node&&where===null,x:(left+right)/2,y:(top+bottom)/2,order:old?.order??order++};
          if(s.points.length>2048){group([item],old?.exclusive?old.id:undefined);continue;}
          const target=old?pending:buckets,k=old?.id??bucket;
          if(!target.has(k))target.set(k,[]);target.get(k).push(item);
        }
        return out;
      });
    }
    return {...data,wetStrokes:list(data.wetStrokes),nodes:data.nodes.map(n=>({...n,strokes:list(n.strokes,n)}))};
  }
  const meta=area(tree,null);
  if(tree.contentReserves)meta.contentReserves=tree.contentReserves.map(r=>area(r,r.id));
  for(const [id,items] of pending){
    items.sort((a,b)=>a.order-b.order);
    let first=true;split(items,part=>{group(part,first?id:undefined);first=false;});
  }
  for(const items of buckets.values())split(items,part=>group(part));
  return {meta,groups};
}

async function writeSamples(meta,writer){
  const profile=meta.recognitionProfile,list=profile?.symbols?.samples;
  if(!Array.isArray(list)||!list.length)return;
  const batches=[];let batch=[],length=2;
  for(const item of list){
    const size=utf8(stringify(item)).length;
    if(size+2>BLOCK)return;
    if(batch.length>=32 || length+size+1>BLOCK){batches.push(batch);batch=[];length=2;}
    length+=size+(batch.length?1:0);batch.push(item);
  }
  batches.push(batch);
  for(const values of batches){
    const id=writer.previous?.lists[writer.lists.length]??writer.allocate();writer.lists.push(id);
    await writer.add(id,'samples',utf8(stringify(values)));
  }
  meta.recognitionProfile={...profile,symbols:{...profile.symbols,samples:{$lists:writer.lists}}};
}

async function encodeDocument(input,options={}){
  options.signal?.throwIfAborted();
  const tree=typeof input==='string'?parseJSON(input.replace(/^\uFEFF/,'')):input;
  check(!tree?.[PARTIAL],'Partial document','PARTIAL');
  check([6,7].includes(tree?.version),'Only v6 and v7 can be packed','UNSUPPORTED');validate(tree,true);
  const writer=new BlockWriter(options),{meta,groups}=partition(tree,writer);
  const approved=new Map(),compact=writer.profile==='compact'&&!options.preserveGeometry;
  let widths;
  if(compact&&tree.strokeWidthModifiers?.length){
    const {StrokeWidthModifiers,normalizeStrokeWidthModifiers}=require('../stroke-width-modifiers');
    widths=new StrokeWidthModifiers({document:{strokeWidthModifiers:normalizeStrokeWidthModifiers(tree.strokeWidthModifiers)}});
  }
  for(const {id,points,items} of groups){
    options.signal?.throwIfAborted();
    const plain=encodePoints(points);
    const candidate=compact?await require('./compact').compactGroup(writer,id,items,points,plain,tree.canvas.cellSize,widths):{};
    const block=await writer.add(id,'ink',plain,points,candidate);
    if(block.changed)for(const [stroke,next] of candidate.edits)approved.set(stroke,next);
  }
  await packAuxiliary(meta,writer,'extra');
  await packAuxiliary(meta,writer,'training');
  await writeSamples(meta,writer);
  const result=await writer.finish(utf8(stringify(meta)),tree.version);
  result.schema=tree.version;result.stats.compacted=approved.size;
  if(options.verify){
    const restored=await readDocument(result.bytes,options);
    const expected=approved.size?{...tree,nodes:tree.nodes.map(node=>({...node,
      strokes:node.strokes.map(s=>approved.has(s)?{...s,points:approved.get(s)}:s)}))}:tree;
    check(equalTree(restored,expected),'Round trip mismatch');
    if(approved.size)check(equalTree(require('../tag-projection').tagProjection(restored),require('../tag-projection').tagProjection(tree)),'Projection mismatch');
  }
  return result;
}
module.exports={encodeDocument};
