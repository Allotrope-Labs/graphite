const {check,utf8,text,checkJSONTokens,sha,compress,inflate,equal,equalTree,join,MAGIC}=require('./primitives');
const {readDocument}=require('./reader');
const {encodeDocument}=require('./writer');
const {tagProjection}=require('../tag-projection');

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
async function codecJob({task,input,format},previous,signal){
  if(task==='probe')return probe();
  if(task==='scanJSON'){
    // The editor parses these same bytes in slices and checks the schema.
    // Only return the fingerprint across the worker boundary.
    checkJSONTokens(text(input,true));
    return {hash:await sha(input)};
  }
  check(task==='encode'||task==='convert','Unknown codec operation');
  const tree=await readDocument(input,{signal});
  let result;
  if(format==='grph'){
    check(typeof CompressionStream==='function'&&typeof DecompressionStream==='function','Требуется поддержка gzip','UNSUPPORTED');
    result=await encodeDocument(tree,{signal,previous,verify:task!=='convert'});
  }else{
    check(format==='json','Unknown output format');
    // Return a transferred UTF-8 snapshot verbatim after full validation.
    // Conversion from a container still needs a fresh JSON representation.
    const raw=task==='encode' && input instanceof Uint8Array && !equal(input.subarray(0,8),MAGIC);
    result={bytes:raw?input:utf8(task==='encode'&&typeof input==='string'?input:require('./primitives').stringify(tree))};
  }
  const projection=tagProjection(tree);
  if(task==='convert'){
    const restored=await readDocument(result.bytes,{signal});
    check(equalTree(restored,tree)&&equalTree(projection,tagProjection(restored)),'Расхождение после преобразования');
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
