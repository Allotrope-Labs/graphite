const {MAGIC,BLOCK,DIRECTORY,COUNT,LIMITS,check,join,equal,digest,sha,hex,utf8,text,parseJSON,read,sourceOf,compress,inflate}=require('./primitives');

async function openContainer(input,{signal,limits={},fingerprint=false}={}) {
  const source=sourceOf(input), budget={...LIMITS,...limits};
  check(Number.isSafeInteger(source.size)&&source.size>0,'Empty or invalid file');
  check(source.size<=budget.file,'File size','LIMIT');
  const h=await read(source,0,Math.min(64,source.size),signal);
  if(!equal(h.subarray(0,8),MAGIC)) {
    const data=await read(source,0,source.size,signal),raw=text(data,true);
    check(/^[\t\r\n ]*[\[{]/.test(raw),'Unknown file format');
    const hash=fingerprint&&globalThis.crypto?.subtle?await sha(data):null;
    signal?.throwIfAborted();
    return {format:'json',raw,budget,fingerprint:hash};
  }
  check(h.length===64,'Truncated header');
  const v=new DataView(h.buffer,h.byteOffset,64), n=v.getUint32(16,true);
  const major=v.getUint16(8,true),minor=v.getUint16(10,true),legacy=major===1;
  check((legacy?minor<=1:major===2&&minor===0)&&!v.getUint32(12,true)&&!v.getUint32(20,true),'GRPH version or flags','UNSUPPORTED');
  check(n>0&&n<=DIRECTORY&&v.getBigUint64(24,true)===BigInt(source.size),'Invalid file length');
  const dir=await read(source,64,n,signal);
  check(equal(h.subarray(32),await digest(join([h.subarray(0,32),dir]))),'Directory checksum','HASH');
  const index=parseJSON(text(dir));
  check(legacy?index?.schema===6+minor&&Object.keys(index).length===2:
    [6,7].includes(index?.schema)&&['exact','compact'].includes(index.profile)&&Object.keys(index).length===3,'Unsupported document schema','UNSUPPORTED');
  check(Array.isArray(index.blocks)&&index.blocks.length&&index.blocks.length<=COUNT,'Block count','LIMIT');
  let at=0,decoded=0,metadata=0,points=0;
  const entries=new Map(),meta=[];
  for(const row of index.blocks){
    check(Array.isArray(row)&&row.length===(legacy?7:9),'Invalid directory row');
    const [id,type,mode,offset,size,length,hash,transform=0,count=type==='ink'?length/33:0]=row;
    check([id,offset,size,length].every(Number.isSafeInteger)&&id>0&&id<=0xffffffff&&!entries.has(id),'Invalid block id or integer');
    const geometry=type==='ink'||!legacy&&['extra','training'].includes(type);
    check((geometry||type==='meta'||type==='samples')&&['raw','gzip'].includes(mode),'Unknown block type or codec','UNSUPPORTED',{id});
    check(offset===at&&size>0&&size<=BLOCK&&length>0&&length<=BLOCK&&(mode!=='raw'||size===length)&&typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash),'Invalid block entry','INVALID',{id});
    if(geometry){
      check(Number.isInteger(count)&&count>0&&count<=4096&&(transform===0?length===33*count:transform===1&&length>=22+Math.ceil(count/8)),'Invalid point block');
      points+=count;
    }else check(transform===0&&count===0,'Unexpected point transform');
    if(type==='meta'){
      check(meta.length===entries.size,'Non-contiguous metadata');meta.push(id);metadata+=length;
    }
    entries.set(id,{id,type,mode,offset:64+n+offset,size,length,hash,transform,count});at+=size;decoded+=length;
  }
  check(meta.length>0&&64+n+at===source.size,'Incomplete block directory');
  check(metadata<=budget.metadata,'Metadata budget','LIMIT');
  async function block(id,abort=signal){
    const entry=entries.get(id);check(entry,'Missing block');
    const data=await read(source,entry.offset,entry.size,abort);
    check(await sha(data)===entry.hash,'Block checksum','HASH',entry);
    abort?.throwIfAborted();
    return entry.mode==='raw'?data:inflate(data,entry.length);
  }
  const parts=[];
  for(const id of meta)parts.push(await block(id));
  const tree=parseJSON(text(join(parts)));
  check(tree?.version===index.schema,'GRPH metadata version','UNSUPPORTED');
  return {format:'grph',major,minor,profile:index.profile??'exact',entries,block,tree,budget,decoded,points,metadata,fingerprint:hex(h.subarray(32))};
}

// The cache holds only compressed bytes from the last successful encoding.
// Compare decoded digests even if an object was mutated without a new identity.
class BlockWriter {
  constructor({previous,signal,raw=false,limits={},profile='exact'}={}){
    check(['exact','compact'].includes(profile),'Unknown storage profile','UNSUPPORTED');
    this.profile=profile;this.aux={extra:[],training:[]};this.points=0;
    this.previous=previous;this.signal=signal;this.raw=raw;this.budget={...LIMITS,...limits};
    this.blocks=new Map();this.next=previous?.next||1;this.reused=0;this.encoded=0;
    this.assignments=new Map();this.lists=[];this.meta=[];
  }
  allocate(){check(this.next<=0xffffffff,'Block id exhausted','LIMIT');return this.next++;}
  async candidate(plain,transform=0){
    const data=this.raw?plain:await compress(plain);
    this.signal?.throwIfAborted();
    return {data,mode:data===plain?'raw':'gzip',length:plain.length,transform};
  }
  async geometry(points,plain){
    const {encodeColumns}=require('./columns');
    const [legacy,columns]=await Promise.all([this.candidate(plain),this.candidate(encodeColumns(points),1)]);
    return columns.data.length<legacy.data.length?columns:legacy;
  }
  async add(id,type,plain,points,candidate={}){
    this.signal?.throwIfAborted();
    check(plain.length&&plain.length<=BLOCK&&!this.blocks.has(id)&&this.blocks.size<COUNT,'Block size/count','LIMIT');
    const key=candidate.key??await sha(plain),old=this.previous?.blocks.get(id);
    if(old?.key===key&&old.type===type&&this.previous.raw===this.raw&&await sha(old.data)===old.hash){
      this.blocks.set(id,old);this.reused++;return old;
    }
    const exact=points?await this.geometry(points,plain):await this.candidate(plain);
    const {alternative}=candidate;
    const compact=alternative&&await this.geometry(alternative,require('./points').encodePoints(alternative));
    // Allow for the longer profile name and decoded-size digits in the row.
    const cost=b=>b.data.length+b.mode.length+String(b.length).length+String(b.data.length).length;
    const changed=!!compact&&compact.data.length<exact.data.length&&cost(compact)+2<cost(exact);
    const best=changed?compact:exact;
    const block={...best,type,key,changed,hash:!candidate.key&&best.data===plain?key:await sha(best.data),count:points?.length??(type==='ink'?plain.length/33:0)};
    this.blocks.set(id,block);
    if(type==='ink')this.encoded++;
    return block;
  }
  async finish(metadata,schema=6){
    check(metadata.length<=this.budget.metadata,'Metadata size','LIMIT');
    for(let i=0;i<metadata.length;i+=BLOCK){
      const id=this.previous?.meta[this.meta.length]??this.allocate();this.meta.push(id);
      await this.add(id,'meta',metadata.slice(i,i+BLOCK));
    }
    const rows=[],payload=[];let at=0,decoded=0;
    const order=[...this.meta,...Array.from(this.blocks.keys()).filter(id=>this.blocks.get(id).type!=='meta')];
    for(const id of order){
      const {type,data,mode,length,hash,transform,count}=this.blocks.get(id);
      rows.push([id,type,mode,at,data.length,length,hash,transform,count]);payload.push(data);at+=data.length;decoded+=length;
    }
    const index=utf8(JSON.stringify({schema,profile:this.profile,blocks:rows})),size=64+index.length+at;
    check(index.length<=DIRECTORY&&size<=this.budget.file&&decoded<=this.budget.decoded,'Container size','LIMIT');
    const header=new Uint8Array(64),v=new DataView(header.buffer);header.set(MAGIC);
    v.setUint16(8,2,true);v.setUint32(16,index.length,true);v.setBigUint64(24,BigInt(size),true);
    header.set(await digest(join([header.subarray(0,32),index])),32);
    this.signal?.throwIfAborted();
    const {blocks,next,assignments,lists,meta,reused,encoded,aux,profile,raw}=this;
    return {bytes:join([header,index,...payload]),profile,cache:{blocks,next,assignments,lists,meta,aux,profile,raw},stats:{reused,encoded,blocks:blocks.size,decoded}};
  }
}
module.exports={openContainer,BlockWriter};
