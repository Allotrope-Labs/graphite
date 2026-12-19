const {test,expect}=require('bun:test');
const {documentFixture,compactFixture}=require('./fixtures/storage/document');
const {legacyFile}=require('./fixtures/storage/legacy');
const {encodeDocument}=require('../engine/storage/writer');
const {openDocument,readDocument,readProjection,exportJSON}=require('../engine/storage/reader');
const {encodePoints}=require('../engine/storage/points');
const {sha,utf8,stringify,parseJSON,digest,join,equalTree}=require('../engine/storage/primitives');
const {tagProjection}=require('../engine/tag-projection');
const {BlockWriter}=require('../engine/storage/container');
const {resolve}=require('path');
require('./storage-cases');
require('./stroke-viewport.test');
require('./storage-lifecycle.test');
require('./storage-migration.test');

function python(cmd,input,ok=true){
  const r=Bun.spawnSync(['python','-B',resolve(__dirname,'../tools/graphite.py'),cmd,'-',...(['export','pack'].includes(cmd)?['--stdout']:[])],{stdin:input,timeout:15000});
  if(ok&&r.exitCode)throw Error(r.stderr.toString());
  if(!ok)expect(r.exitCode).toBeGreaterThan(0);
  return r.stdout;
}
test('GRPH 2.0 survives Python and JS conversion, including reserved ink, and rejects mismatched revisions',async()=>{
  const doc=documentFixture(5);doc.version=7;
  doc.webLinks=[{id:'g',sourceStrokeIds:[doc.wetStrokes[0].id,doc.contentReserves[0].wetStrokes[0].id],
    targets:[{id:'site',kind:'web',alias:'Статья',url:'https://example.org/A%2Fb?x=Y#Top'}]}];
  for(const data of [(await encodeDocument(doc,{verify:true})).bytes,python('pack',utf8(stringify(doc)))]){
    expect([data[8],data[10]]).toEqual([2,0]);expect(await readDocument(data)).toEqual(doc);
    expect(JSON.parse(python('export',data).toString())).toEqual(doc);
    expect(JSON.parse(python('verify',data).toString())).toMatchObject({format:'GRPH 2.0',profile:'exact',schema:7,checked:'all'});
    const bad=Uint8Array.from(data),end=64+new DataView(bad.buffer).getUint32(16,true);
    bad[10]=1;bad.set(await digest(join([bad.subarray(0,32),bad.subarray(64,end)])),32);
    await expect(readDocument(bad)).rejects.toThrow('UNSUPPORTED');python('verify',bad,false);
  }
  const wrong=await new BlockWriter().finish(utf8(stringify(doc)),6);
  await expect(readDocument(wrong.bytes)).rejects.toThrow('UNSUPPORTED');python('verify',wrong.bytes,false);
});
test('offline reader exports old revisions, compact columns and auxiliary layouts with signed zero',async()=>{
  for(const version of [6,7]){
    const doc={...documentFixture(8),version},data=await legacyFile(doc);
    expect(JSON.parse(python('verify',data).toString()).format).toBe(`GRPH 1.${version-6}`);
    expect(equalTree(JSON.parse(python('export',data).toString()),doc)).toBe(true);
  }
  const tree=compactFixture(),s=tree.nodes[0].strokes[0];
  s.symbol={paths:[[{x:-0,y:Number.MIN_VALUE}]],originalStrokes:[{points:s.points},{points:s.points}]};
  s.arrow={shaft:{$aux:[123]},head:[{x:1,y:2}]};
  tree.nodes[0].symbol=structuredClone(s.symbol);
  tree.nodes[0].topology={parts:[{descriptor:{arrow:structuredClone(s.arrow)}}]};
  const values=Array.from({length:512},(_,i)=>[i*.125,Math.sin(i),i%3?.5:-0,i%2?-i-.25:i+.125]);
  tree.recognitionProfile.symbols.samples=[{strokes:[values,values]}];
  const compact=await encodeDocument(tree,{profile:'compact',verify:true});
  expect(JSON.parse(python('verify',compact.bytes).toString()).profile).toBe('compact');
  expect(equalTree(JSON.parse(python('export',compact.bytes).toString()),await readDocument(compact.bytes))).toBe(true);
  expect(equalTree(tree,await readDocument(python('pack',utf8(stringify(tree)))))).toBe(true);
});
test('wire vector, signs, extensions and Python interoperability in both directions',async()=>{
  const p=encodePoints([{x:1,y:-2,pressure:.5,t:0},{x:1.25,y:-1.5,pressure:1,t:16,move:true}]);
  expect(await sha(p)).toBe('0ccf576addfbd42a63c0eb99a6bc92564041c8110cadf8a020ab46e0125182a6');
  const doc=documentFixture();doc.wetStrokes[0].points[3].x=-0;doc.extension.zero=-0;
  const raw=stringify(doc);
  for(const data of [(await encodeDocument(doc,{verify:true})).bytes,(await encodeDocument(doc,{raw:true})).bytes,python('pack',utf8(raw))]){
    expect(await readDocument(data)).toEqual(doc);
    expect(JSON.parse(await exportJSON(data,{pretty:true}))).toEqual(doc);
    expect(JSON.parse(python('export',data).toString())).toEqual(doc);
    expect(JSON.parse(python('verify',data).toString()).checked).toBe('all');
    expect(await readProjection(data)).toEqual(tagProjection(doc));
  }
  expect(stringify(doc)).toBe(raw);
});
test('range reader verifies only requested blocks, handles split UTF-8 and never invents missing points',async()=>{
  const doc=documentFixture();doc.note='a'.repeat(262144-utf8(JSON.stringify(doc).split('Чернила')[0]).length-1)+'🌍';
  const {bytes}=await encodeDocument(doc);
  let read=0;const source={size:bytes.length,read:(i,n)=>{read+=n;return bytes.subarray(i,i+n);}};
  const opened=await openDocument(source,{limits:{points:100}});
  expect(opened.tree.note).toBe(doc.note);expect(read).toBeLessThan(bytes.length);
  const subset=await opened.materialize({select:s=>s.id==='field'});
  expect(subset.nodes[0].strokes).toEqual([doc.nodes[0].strokes[0]]);expect(subset.wetStrokes).toHaveLength(0);
  expect(read).toBeLessThan(bytes.length);await expect(opened.materialize()).rejects.toThrow('LIMIT');
  const control=new AbortController();control.abort();await expect(openDocument(bytes,{signal:control.signal})).rejects.toThrow();
});
test('incremental moves, growth across block limit, deletion and undo preserve exact trees',async()=>{
  const doc=documentFixture(60);let result=await encodeDocument(doc);
  const run=async()=>{result=await encodeDocument(doc,{previous:result.cache,verify:true});return result.stats.encoded;};
  doc.note='x';expect(await run()).toBe(0);
  const field=doc.nodes[0].strokes;field[0].points[1].x++;
  expect(await run()).toBe(1);
  const old=field[0].points;field[0].points=documentFixture().wetStrokes[0].points;
  expect(await run()).toBeGreaterThan(1);field[0].points=old;await run();
  field.shift();await run();expect(await run()).toBe(0);
});
test('refuse truncation, changed hashes, non-contiguous blocks, future schemas and ambiguous input',async()=>{
  const {bytes}=await encodeDocument(documentFixture(15));
  const invalid=[bytes.slice(0,16),bytes.slice(0,-1)];
  for(const i of [0,8,12,20,32,64,bytes.length-1]){const copy=bytes.slice();copy[i]^=1;invalid.push(copy);}
  const copy=bytes.slice(),end=64+new DataView(copy.buffer).getUint32(16,true);
  const dir=JSON.parse(new TextDecoder().decode(copy.slice(64,end)));dir.blocks[0][3]=1;
  copy.set(utf8(JSON.stringify(dir)),64);copy.set(await digest(join([copy.subarray(0,32),copy.subarray(64,end)])),32);invalid.push(copy);
  for(const data of invalid){await expect(readDocument(data)).rejects.toThrow();python('verify',data,false);}
  for(const str of ['{"a":1,"\\u0061":2}','[1e400]','[-1e-900]','[9007199254740993]','['.repeat(129)+']'.repeat(129)])expect(()=>parseJSON(str)).toThrow();
  await expect(readDocument('{"format":"graphite","version":7}')).rejects.toThrow();
  await expect(readDocument('')).rejects.toThrow();expect(await readDocument('\ufeff[]')).toEqual([]);
});
test('well hashed invalid point references and flags still fail both decoders',async()=>{
  for(const span of [[[1,0,2]],[[1,0,1],[1,0,1]],[[1,0,1]]]){
    const doc=documentFixture(1);doc.wetStrokes[0].points={$points:span};
    const writer=new BlockWriter({raw:true}),data=new Uint8Array(33);data[32]=2;
    await writer.add(writer.allocate(),'ink',data);const result=await writer.finish(utf8(JSON.stringify(doc)));
    await expect(readDocument(result.bytes)).rejects.toThrow();python('verify',result.bytes,false);
  }
});
