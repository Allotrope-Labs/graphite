const { tr } = require("../i18n");
const {check,bytes,utf8,text,checkJSONTokens,sha,compress,inflate,equal,equalTree,join,MAGIC}=require('./primitives');
const {readDocument,openDocument}=require('./reader');
const {encodeDocument}=require('./writer');
const {tagProjection}=require('../tag-projection');

// Plan from one immutable input. Return estimates and a receipt, not three
// large byte arrays. The publisher checks both the source and target again.
async function compare(input,format,signal){
  input=typeof input==='string'?utf8(input):bytes(input);
  const opened=await openDocument(input,{signal}),tree=await opened.materialize();
  const from=opened.profile==='compact'?'compact':opened.format;
  const json=from==='json'?input:utf8(require('./primitives').stringify(tree));
  const sizes={json:json.length};let chosen=format==='json'?json:null,compacted=0;
  if([6,7].includes(tree.version)&&typeof CompressionStream==='function'&&typeof DecompressionStream==='function'){
    for(const mode of ['grph','compact']){
      const result=await encodeDocument(tree,{profile:mode==='compact'?'compact':'exact',signal,verify:true});
      sizes[mode]=result.bytes.length;
      if(mode===format){chosen=result.bytes;compacted=result.stats.compacted;}
    }
  }
  check(chosen,tr("Невозможно записать выбранный формат", "Graphite can’t save in the selected format."),'UNSUPPORTED');
  const skip=from===format&&(from==='json'||opened.major===2&&chosen.length>=input.length);
  return {from,sizes,compacted,skip,targetBytes:skip?input.length:chosen.length,after:await sha(skip?input:chosen)};
}

// This module also runs in the standalone worker, with no host or vault access.
async function probe(){
  const input=new Uint8Array(1024),data=await compress(input);
  check(data!==input&&equal(input,await inflate(data,input.length)),'gzip unavailable','UNSUPPORTED');
  const corrupt=data.slice();corrupt[corrupt.length-8]^=1;
  for(const bad of [corrupt,join([data,data]),data.slice(0,-1)]){
    let rejected=false;
    try{await inflate(bad,input.length);}catch{rejected=true;}
    check(rejected,'Invalid gzip accepted','UNSUPPORTED');
  }
  return {bytes:input,hash:await sha(input)};
}
async function codecJob({task,input,format,profile,preserveGeometry},previous,signal){
  if(task==='probe')return probe();
  if(task==='compare')return compare(input,format,signal);
  if(task==='scanJSON'){
    // The editor parses these same bytes in slices and checks the schema.
    // Only return the fingerprint across the worker boundary.
    checkJSONTokens(text(input,true));
    return {hash:await sha(input)};
  }
  check(task==='encode'||task==='convert','Unknown codec operation');
  const tree=await readDocument(input,{signal});
  let result;
  if(format==='grph'||format==='compact'){
    check(typeof CompressionStream==='function'&&typeof DecompressionStream==='function',tr("Требуется поддержка gzip", "This operation requires gzip support."),'UNSUPPORTED');
    result=await encodeDocument(tree,{signal,previous,verify:true,profile:format==='compact'?'compact':profile,preserveGeometry});
  }else{
    check(format==='json','Unknown output format');
    // Return a transferred UTF-8 snapshot verbatim after full validation.
    // Conversion from a container still needs a fresh JSON representation.
    const raw=task==='encode' && input instanceof Uint8Array && !equal(input.subarray(0,8),MAGIC);
    result={bytes:raw?input:utf8(task==='encode'&&typeof input==='string'?input:require('./primitives').stringify(tree))};
  }
  const projection=tagProjection(tree);
  if(task==='convert'&&format==='json'){
    const restored=await readDocument(result.bytes,{signal});
    check(equalTree(restored,tree)&&equalTree(projection,tagProjection(restored)),tr("Расхождение после преобразования", "The converted file didn’t match the original."));
  }
  return {...result,projection,schema:tree.version};
}

// A session sends the token of its last *confirmed* image. Aborted or failed
// candidates can evict old entries, but cannot become the base of a new save.
function codecHandler(){
  const blocks=new Map();let held=0;
  return async (message,reply)=>{
    const {id,version,revision,session}=message,stamp={id,version,revision,session};
    try{
      check(version===1,'Storage protocol mismatch','UNSUPPORTED');
      const last=blocks.get(message.previous);
      const result=await codecJob(message,last?.session===session?last?.cache:undefined);
      const {cache,...value}=result;
      if(cache){
        const size=value.bytes.length+cache.assignments.size*192;
        if(size<=32*1024*1024){
          blocks.set(id,{session,cache,size});held+=size;value.token=id;
          while(held>64*1024*1024||blocks.size>4){const key=blocks.keys().next().value;held-=blocks.get(key).size;blocks.delete(key);}
        }
      }
      reply({...stamp,value},value.bytes?[value.bytes.buffer]:[]);
    }catch(error){reply({...stamp,error:{code:error.code||'INVALID',message:error.message}});}
  };
}
module.exports={codecJob,codecHandler,probe};
