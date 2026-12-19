const {test,expect}=require('bun:test');
const {documentFixture,compactFixture}=require('./fixtures/storage/document');
const {encodeDocument}=require('../engine/storage/writer');
const {openDocument,readDocument}=require('../engine/storage/reader');
const {inflate,join,stringify,equalTree}=require('../engine/storage/primitives');
const {encodeColumns,decodeColumns}=require('../engine/storage/columns');
const {legacyFile}=require('./fixtures/storage/legacy');

test('compact selects smaller blocks, preserves rendered ink and is stable on fresh and cached saves',async()=>{
  const {computeBBox,rasterizeStroke}=require('../engine/geometry');
  const {prepareStrokePath}=require('../src/ink-outline');
  const doc=compactFixture(),stroke=doc.nodes[0].strokes[1],before=structuredClone(doc);
  const exact=await encodeDocument(doc),compact=await encodeDocument(doc,{profile:'compact',verify:true,previous:exact.cache});
  expect(compact.stats.compacted).toBe(1);expect(compact.bytes.length).toBeLessThan(exact.bytes.length);
  expect(equalTree(doc,before)).toBe(true);
  const restored=await readDocument(compact.bytes),next=restored.nodes[0].strokes[1];
  expect(prepareStrokePath(next).d===prepareStrokePath(stroke).d).toBe(true);
  expect(computeBBox(next.points)).toEqual(computeBBox(stroke.points));
  const cells=s=>[...rasterizeStroke(s.points,doc.canvas.cellSize)];expect(cells(next)).toEqual(cells(stroke));
  expect(next.points.length).toBe(stroke.points.length);
  expect(next.points.every((p,i)=>{const q=stroke.points[i];return Object.is(p.pressure,q.pressure)&&Object.is(p.t,q.t)&&
    Math.abs(p.x-q.x)<=.0005&&Math.abs(p.y-q.y)<=.0005;})).toBe(true);
  before.nodes[0].strokes[1].points=next.points;expect(equalTree(before,restored)).toBe(true);
  const again=await encodeDocument(restored,{profile:'compact',verify:true});
  expect(again.stats.compacted).toBe(0);expect(equalTree(await readDocument(again.bytes),restored)).toBe(true);
  const cached=await encodeDocument(doc,{profile:'compact',previous:compact.cache,verify:true});expect(cached.stats.encoded).toBe(0);
  expect(cached.stats.compacted).toBe(1);expect(equalTree(await readDocument(cached.bytes),restored)).toBe(true);
  stroke.recognitionPending=true;
  const pending=await encodeDocument(doc,{profile:'compact',previous:cached.cache,verify:true});
  expect(pending.stats.compacted).toBe(0);expect(equalTree(await readDocument(pending.bytes),doc)).toBe(true);
});

test('compact invalidates visual approvals for width edits, unfinished work and unknown geometry',async()=>{
  const {prepareStrokePath}=require('../src/ink-outline');
  const doc=compactFixture(),stroke=doc.nodes[0].strokes[1];stroke.originIds=['source'];
  const first=await encodeDocument(doc,{profile:'compact',verify:true});expect(first.stats.compacted).toBe(1);
  doc.strokeWidthModifiers=[{id:'wide',strokeIds:['source'],increase:75}];
  const wide=await encodeDocument(doc,{profile:'compact',previous:first.cache,verify:true});
  expect(wide.stats.encoded).toBe(1);
  const saved=(await readDocument(wide.bytes)).nodes[0].strokes[1];
  expect(prepareStrokePath(saved,3.5).d===prepareStrokePath(stroke,3.5).d).toBe(true);
  delete doc.strokeWidthModifiers;
  for(const extra of [{pendingPrimitive:true},{writingPending:true},{iconPaths:[]},{newCurve:{points:[]}},
      {ink:{...stroke.ink,version:2}},{inkDynamics:{...stroke.inkDynamics,profile:'future'}}]){
    const input=structuredClone(doc);Object.assign(input.nodes[0].strokes[1],extra);
    const kept=await encodeDocument(input,{profile:'compact',previous:first.cache,verify:true});
    expect(kept.stats.compacted).toBe(0);expect(equalTree(await readDocument(kept.bytes),input)).toBe(true);
  }
  const plain=await encodeDocument(doc,{profile:'exact',previous:first.cache,verify:true});
  expect(equalTree(await readDocument(plain.bytes),doc)).toBe(true);
});

test('Compact partitions new ink the same way on a warm save and after reopening',async()=>{
  const doc=compactFixture(),options={profile:'compact',verify:true};
  const initial=await encodeDocument(doc,options),s=doc.nodes[0].strokes[1];
  doc.nodes.push({id:'another',strokes:[{...s,id:'added',points:s.points.map(p=>({...p,y:p.y+130}))}]});
  const warm=await encodeDocument(doc,{...options,previous:initial.cache}),fresh=await encodeDocument(doc,options);
  expect(warm.stats.blocks).toBe(fresh.stats.blocks);
  expect(warm.stats.reused).toBeGreaterThan(0);
  const saved=await readDocument(warm.bytes);
  expect(equalTree(saved,await readDocument(fresh.bytes))).toBe(true);
  expect(equalTree(saved,await readDocument((await encodeDocument(saved,options)).bytes))).toBe(true);
});

test('100 Compact saves and reopens preserve the first approved coordinates',async()=>{
  const {nodes,canvas,fieldProfile,format,version}=compactFixture();
  const doc={format,version,fieldProfile,canvas,nodes,wetStrokes:[]},options={profile:'compact',verify:true};
  let result=await encodeDocument(doc,options);
  expect(result.stats.compacted).toBe(1);
  const first=await readDocument(result.bytes);
  for(let i=0;i<100;i++){
    const loaded=await readDocument(result.bytes);
    expect(equalTree(loaded.nodes,first.nodes)).toBe(true);
    result=await encodeDocument({...loaded,note:String(i)},{...options,previous:i%10?result.cache:undefined});
    expect(result.stats.compacted).toBe(0);
    if(i%10)expect(result.stats.encoded).toBe(0);
  }
  expect(equalTree(await readDocument(result.bytes),{...first,note:'99'})).toBe(true);
},15000);

test('both old containers migrate without changing the document schema or numeric signs',async()=>{
  for(const version of [6,7]){
    const doc=documentFixture(15);doc.version=version;doc.wetStrokes[0].points[2].y=-0;
    const old=await openDocument(await legacyFile(doc));
    expect(old.major).toBe(1);expect(old.minor).toBe(version-6);
    const result=await encodeDocument(await old.materialize(),{verify:true});
    const current=await openDocument(result.bytes);
    expect([current.major,current.minor,current.profile,current.tree.version]).toEqual([2,0,'exact',version]);
    expect(equalTree(await current.materialize(),doc)).toBe(true);
  }
});
test('numeric columns are bit-exact, including subnormals, pressure exceptions and non-monotone time',()=>{
  for(const n of [1,7,8,2047,2048,2049,4096]){
    const points=Array.from({length:n},(_,i)=>({x:i%7?Math.cos(i)*1e7:-0,y:i%10?i/4096:Number.MIN_VALUE,
      pressure:i%17?(i%1025)/1024:Math.PI/4,t:i%2?-i-.25:i+.125,...(i%5?{}:{move:true})}));
    const data=encodeColumns(points);
    expect(equalTree(decodeColumns(data,n),points)).toBe(true);
    for(const bad of [data.slice(0,-1),join([data,Uint8Array.of(0)])])expect(()=>decodeColumns(bad,n)).toThrow();
    data[2]=255;expect(()=>decodeColumns(data,n)).toThrow();
  }
});
test('auxiliary geometry has isolated references, literal markers and bounded, lazy expansion',async()=>{
  const tree=documentFixture(10),s=tree.nodes[0].strokes[0],p=tree.wetStrokes[0].points;
  s.primitiveSources=[{points:p},{points:p}];s.symbol={paths:[[{x:-0,y:1},{x:2,y:Number.MIN_VALUE}]]};
  s.arrow={head:{$aux:[2,[1,0,1]]}};s.custom={$aux:[1,[2,0,1]]};
  tree.recognitionProfile.symbols.samples=[{strokes:[p.map(q=>[q.x,q.y,q.pressure,q.t])]}];
  const {bytes}=await encodeDocument(tree,{verify:true}),opened=await openDocument(bytes);
  const entries=[...opened.entries.values()],training=entries.find(b=>b.type==='training');
  expect(entries.find(b=>b.type==='extra').count).toBe(12);
  const full=await opened.materialize();full.nodes[0].strokes[0].primitiveSources[0].points[0].x++;
  expect(full.nodes[0].strokes[0].primitiveSources[1].points).toEqual(p);
  await expect(readDocument(bytes,{limits:{points:opened.points}})).rejects.toThrow('LIMIT');
  bytes[training.offset]^=1;
  expect((await opened.materialize({select:v=>v.id===s.id})).nodes[0].strokes[0]).toEqual(s);
  await expect(opened.materialize()).rejects.toThrow('HASH');
});

test('subsets are isolated from the source and barred from storage in both formats',async()=>{
  const doc=documentFixture(4);
  for(const input of [stringify(doc),(await encodeDocument(doc)).bytes]){
    const file=await openDocument(input),subset=await file.materialize({select:s=>s.id==='inline'});
    expect(subset.wetStrokes.map(s=>s.id)).toEqual(['inline']);
    subset.wetStrokes[0].points[0].x++;subset.strokeTags[0].tags.length=0;
    expect(equalTree(await file.materialize(),doc)).toBe(true);
    expect(()=>stringify(subset)).toThrow('PARTIAL');
    await expect(encodeDocument(subset)).rejects.toThrow('PARTIAL');
  }
  expect(equalTree([-0],[0])).toBe(false);
});
test('gzip requires one member with valid trailer and exact output length',async()=>{
  const data=new Uint8Array(100),good=Bun.gzipSync(data),empty=Bun.gzipSync(new Uint8Array());
  const corrupt=Uint8Array.from(good);corrupt[corrupt.length-8]^=1;
  expect(await inflate(good,100)).toEqual(data);
  for(const b of [corrupt,join([empty,good]),join([good,good]),join([good,new Uint8Array(4)]),good.slice(0,-2)])
    await expect(inflate(b,100)).rejects.toThrow();
});
test('short reads, bad samples, late abort and stale block cache cannot publish corrupt data',async()=>{
  const doc=documentFixture(32),a=await encodeDocument(doc),signal=new AbortController();
  await expect(readDocument({size:100,read:()=>new Uint8Array(63)})).rejects.toThrow('Short read');
  const opened=await openDocument(a.bytes,{signal:signal.signal});signal.abort();
  await expect(opened.materialize()).rejects.toThrow();
  a.cache.blocks.values().next().value.data[0]^=1;
  expect((await encodeDocument(doc,{previous:a.cache,verify:true})).stats.encoded).toBe(1);
  doc.recognitionProfile.symbols.samples={$lists:[1]};
  await expect(encodeDocument(doc)).rejects.toThrow('samples');
});
