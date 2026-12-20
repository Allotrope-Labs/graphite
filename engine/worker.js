const processJob=require("./background-processor").createBackgroundProcessor();
let parts, tagDecoder, tagText = '',prefix=new Uint8Array(),binaryChunks,storage;
function receive(message, reply) {
  if(message.operation==='storage'){
    require('./i18n').setLanguage(message.language);
    storage??=require('./storage/jobs').codecHandler();
    void storage(message,reply);return;
  }
  // Large closed files use a dedicated, short-lived instance of this bundle.
  // The renderer transfers only byte blocks and receives the small index entry.
  if (message.operation === 'indexTags') {
    const {join,equal,MAGIC}=require('./storage/primitives');
    if (message.chunk) {
      if(binaryChunks){binaryChunks.push(message.chunk);return;}
      if(!tagDecoder){
        prefix=prefix.length?join([prefix,message.chunk]):message.chunk;
        if(prefix.length<8)return;
        if(equal(prefix.subarray(0,8),MAGIC)){binaryChunks=[prefix];prefix=new Uint8Array();return;}
        tagDecoder=new TextDecoder('utf-8',{fatal:true});
        tagText=tagDecoder.decode(prefix,{stream:true});prefix=new Uint8Array();
      }else tagText+=tagDecoder.decode(message.chunk,{stream:true});
    } else {
      if(binaryChunks){
        const input=join(binaryChunks);binaryChunks=null;
        require('./storage/reader').readProjection(input).then(projection=>reply({projection}),()=>reply({projection:null}));return;
      }
      const raw=tagText+(tagDecoder||new TextDecoder('utf-8',{fatal:true})).decode(prefix);prefix=new Uint8Array();
      tagText = ''; tagDecoder = null;
      reply({projection:require('./tag-projection').tagProjection(require('./storage/primitives').parseJSON(raw))});
    }
    return;
  }
  if (parts?.id !== message.id || message.discard) parts = null;
  if (message.discard) return;
  if (message.items) {
    parts ||= { id:message.id, lists:{} };
    (parts.lists[message.key] ||= []).push(...message.items);
    return;
  }
  if (parts) require('./background-state').restoreLists(message,parts.lists);
  parts = null;
  processJob(message).then(reply);
}
if (typeof self !== "undefined" && typeof self.postMessage === "function") {
  self.onmessage=event=>receive(event.data,(result,transfer)=>self.postMessage(result,transfer));
} else {
  const {parentPort}=require("worker_threads");
  parentPort.on("message",message=>receive(message,(result,transfer)=>parentPort.postMessage(result,transfer)));
}
