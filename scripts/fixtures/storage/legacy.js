// Synthetic old files exercise the actual legacy ink reader without keeping
// a second production writer or depending on any drawing in the vault.
const {MAGIC,utf8,join,sha,digest,stringify}=require('../../../engine/storage/primitives');
const {encodePoints}=require('../../../engine/storage/points');
async function legacyFile(doc){
  const tree=structuredClone(doc),s=tree.wetStrokes[0],ink=encodePoints(s.points);
  s.points={$points:[[2,0,s.points.length]]};
  const meta=utf8(stringify(tree));
  const dir=utf8(JSON.stringify({schema:tree.version,blocks:[
    [1,'meta','raw',0,meta.length,meta.length,await sha(meta)],
    [2,'ink','raw',meta.length,ink.length,ink.length,await sha(ink)]
  ]}));
  const h=new Uint8Array(32),v=new DataView(h.buffer);
  h.set(MAGIC);h[8]=1;h[10]=tree.version-6;v.setUint32(16,dir.length,true);
  v.setBigUint64(24,BigInt(64+dir.length+meta.length+ink.length),true);
  return join([h,await digest(join([h,dir])),dir,meta,ink]);
}
module.exports={legacyFile};
