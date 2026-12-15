const processJob=require("./background-processor").createBackgroundProcessor();
let parts, tagDecoder, tagText = '';
function receive(message, reply) {
  // Large closed files use a dedicated, short-lived instance of this bundle.
  // The renderer transfers only byte blocks and receives the small index entry.
  if (message.operation === 'indexTags') {
    tagDecoder ||= new TextDecoder('utf-8', {fatal:true, ignoreBOM:true});
    if (message.chunk) {
      tagText += tagDecoder.decode(message.chunk, {stream:true});
    } else {
      const raw = tagText + tagDecoder.decode();
      tagText = ''; tagDecoder = null;
      reply({projection:raw.startsWith('\ufeff') ? null : require('./tag-projection').tagProjection(raw)});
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
  self.onmessage=event=>receive(event.data,result=>self.postMessage(result));
} else {
  const {parentPort}=require("worker_threads");
  parentPort.on("message",message=>receive(message,result=>parentPort.postMessage(result)));
}
