const {test,expect}=require('bun:test');
const {documentFixture}=require('./fixtures/storage/document');
const {encodeDocument}=require('../engine/storage/writer');
const {openDocument,readDocument}=require('../engine/storage/reader');
const {inflate,join,stringify,equalTree}=require('../engine/storage/primitives');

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
