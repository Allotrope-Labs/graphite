// Shared wire primitives. No Obsidian or renderer dependencies.
const MAGIC = Uint8Array.of(71,82,80,72,13,10,26,10);
const BLOCK = 262144, DIRECTORY = 16*1024*1024, COUNT = 100000;
const LIMITS = {file:512*1024*1024, metadata:96*1024*1024, decoded:256*1024*1024, points:3000000};
const PARTIAL=Symbol('Graphite read-only subset');
const representable=n=>Number.isFinite(n)&&Math.abs(n)<2**53;
function equalTree(a,b){
  if(Object.is(a,b))return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&equalTree(a[k],b[k]));
}
class StorageError extends Error {
  constructor(code, message, context={}) { super(`Graphite [${code}] ${message}`); this.code=code; Object.assign(this,context); }
}
function check(ok, message, code='INVALID', context) { if (!ok) throw new StorageError(code,message,context); }
function bytes(b) { return ArrayBuffer.isView(b) ? new Uint8Array(b.buffer,b.byteOffset,b.byteLength) : new Uint8Array(b); }
function exact(b) { b=bytes(b);return b.byteOffset===0 && b.buffer.byteLength===b.length ? b.buffer : b.slice().buffer; }
function join(list) {
  const result=new Uint8Array(list.reduce((n,b)=>n+b.length,0));
  let pos=0;for(const b of list){result.set(b,pos);pos+=b.length;}return result;
}
function equal(a,b) { if(a.length!==b.length)return false;for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;return true; }
function hex(data) { return Array.from(data,x=>x.toString(16).padStart(2,'0')).join(''); }
async function digest(data) {
  check(globalThis.crypto?.subtle,'SHA-256 unavailable','UNSUPPORTED');
  return new Uint8Array(await crypto.subtle.digest('SHA-256',bytes(data)));
}
const sha = async data=>hex(await digest(data));
const utf8 = text=>new TextEncoder().encode(text);
function text(data, allowBOM=false) {
  try {return new TextDecoder('utf-8',{fatal:true,ignoreBOM:!allowBOM}).decode(data);}
  catch {throw new StorageError('INVALID','Invalid UTF-8');}
}
// These checks need the original spelling of keys and numbers. Callers must
// also parse the complete JSON grammar before accepting a document.
function checkJSONTokens(source) {
  const stack=[];
  for(let i=0;i<source.length;i++){
    const c=source.charCodeAt(i);
    if(c===34){
      const start=i;let escaped=false;
      while(++i<source.length && source.charCodeAt(i)!==34)if(source.charCodeAt(i)===92){escaped=true;i++;}
      let j=i+1;while(source.charCodeAt(j)<=32)j++;
      if(source[j]===':'){
        const keys=stack.at(-1), key=escaped?JSON.parse(source.slice(start,i+1)):source.slice(start+1,i);
        if(!keys||keys.has(key))throw new StorageError('INVALID',`Duplicate or misplaced key at ${start}`);
        keys.add(key);
      }
    } else if(c===123||c===91){
      check(stack.length<128,'JSON depth','LIMIT');stack.push(c===123?new Set():null);
    } else if(c===125||c===93)stack.pop();
    else if(c===45||c>=48&&c<=57){
      const start=i;let exponent=false;
      while(i+1<source.length){const n=source.charCodeAt(i+1);if(n===69||n===101)exponent=true;else if(!(n===45||n===43||n===46||n>=48&&n<=57))break;i++;}
      if(i-start>=14 || exponent){
        const token=source.slice(start,i+1), value=Number(token);
        if(!representable(value)||value===0&&/[1-9]/.test(token.split(/[eE]/)[0]))
          throw new StorageError('NUMBER',`Unrepresentable number at ${start}`);
      }
    }
  }
}
function parseJSON(source) {
  checkJSONTokens(source);
  try{return JSON.parse(source);}catch{throw new StorageError('INVALID','Invalid JSON');}
}
function stringify(value,pretty=false) {
  check(!value?.[PARTIAL],'Partial document','PARTIAL');
  // JSON.stringify quietly emits null for non-finite values and 0 for -0.
  let negative=false;
  const result=JSON.stringify(value,(_,v)=>{
    if(typeof v==='number'){
      check(Number.isFinite(v)&&(!Number.isInteger(v)||Number.isSafeInteger(v)),'Invalid number','NUMBER');
      if(Object.is(v,-0))negative=true;
    }
    return v;
  },pretty?2:undefined);
  if(!negative)return result;
  let marker='@graphite-negative-zero';while(result.includes(marker))marker+='!';
  return JSON.stringify(value,(_,v)=>Object.is(v,-0)?marker:v,pretty?2:undefined).replaceAll(JSON.stringify(marker),'-0');
}
function sourceOf(data) {
  if(typeof data?.read==='function')return data;
  const b=typeof data==='string'?utf8(data):bytes(data);
  return {size:b.length,read:(offset,n)=>b.subarray(offset,offset+n)};
}
async function read(source,offset,n,signal){
  signal?.throwIfAborted();check(Number.isSafeInteger(offset)&&offset>=0&&n>=0&&offset+n<=source.size,'Read outside file');
  const data=bytes(await source.read(offset,n,signal));signal?.throwIfAborted();
  check(data.length===n,'Short read','IO',{offset});return data;
}
async function transform(data,stream,limit) {
  const reader=new Blob([data]).stream().pipeThrough(stream).getReader(), chunks=[];
  let length=0;
  try {
    for(;;){const {value,done}=await reader.read();if(done)break;
      length+=value.length;
      if(length>limit){await reader.cancel();throw new StorageError('LIMIT','Block exceeds declared length');}
      chunks.push(value);
    }
    return join(chunks);
  } finally { reader.releaseLock(); }
}
async function compress(data){
  if(typeof CompressionStream!=='function')return data;
  const zipped=await transform(data,new CompressionStream('gzip'),BLOCK*2);
  return zipped.length<data.length?zipped:data;
}
function memberEnd(data){
  // Bun and some Node versions accept concatenated gzip members and zero
  // padding. Check the exact compressed length on those runtimes as well.
  const flags=data[3];let p=10;
  if(flags&4)p+=2+data[p]+256*data[p+1];
  for(const bit of [8,16])if(flags&bit){while(p<data.length && data[p]!==0)p++;p++;}
  if(flags&2)p+=2;
  check(p+8<data.length,'Truncated gzip header');
  const {engine}=require('node:zlib').inflateRawSync(data.subarray(p),{info:true,maxOutputLength:BLOCK});
  return p+engine.bytesWritten+8;
}
async function inflate(data,n){
  check(data.length>=18&&new DataView(data.buffer,data.byteOffset,data.length).getUint32(data.length-4,true)===n,'Invalid gzip length');
  check(typeof DecompressionStream==='function','gzip unavailable','UNSUPPORTED');
  if(typeof window==='undefined' && globalThis.process?.versions?.node)check(memberEnd(data)===data.length,'Trailing gzip data');
  const out=await transform(data,new DecompressionStream('gzip'),n);
  check(out.length===n,'Incorrect decoded length');return out;
}
module.exports={MAGIC,BLOCK,DIRECTORY,COUNT,LIMITS,PARTIAL,representable,equalTree,StorageError,check,bytes,exact,join,equal,hex,digest,sha,utf8,text,checkJSONTokens,parseJSON,stringify,sourceOf,read,compress,inflate};
