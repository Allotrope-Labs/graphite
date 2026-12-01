const processJob=require("./background-processor").createBackgroundProcessor();
if (typeof self !== "undefined" && typeof self.postMessage === "function") {
  self.onmessage=async event=>self.postMessage(await processJob(event.data));
} else {
  const {parentPort}=require("worker_threads");
  parentPort.on("message",async message=>parentPort.postMessage(await processJob(message)));
}
