const { packState } = require("./background-state");

function createWorker(filename) {
  // Electron renderer builds may disable Node worker_threads. Chromium workers
  // run the same standalone engine, including on three-file community installs.
  if (typeof window !== "undefined" && typeof window.Worker === "function") {
    const source = typeof GRAPHITE_ENGINE_WORKER_SOURCE === "string" ? GRAPHITE_ENGINE_WORKER_SOURCE
      : require("fs").readFileSync(filename,"utf8");
    const url = URL.createObjectURL(new Blob([source],{type:"text/javascript"}));
    const worker = new window.Worker(url);
    const release = () => URL.revokeObjectURL(url);
    worker.addEventListener("message",release,{once:true});
    worker.addEventListener("error",release,{once:true});
    return {
      on(type,listener) {
        if(type==="message")worker.addEventListener(type,event=>listener(event.data));
        else if(type==="error")worker.addEventListener(type,event=>listener(new Error(event.message||"Graphite Web Worker failed")));
      },
      postMessage:(...args)=>worker.postMessage(...args),
      terminate(){release();worker.terminate();}
    };
  }
  return new (require("worker_threads").Worker)(filename);
}

class BackgroundEngine {
  constructor(workerPath) {
    this.workerPath = workerPath;
    this.worker = null;
    this.pending = null;
    this.running = null;
    this.nextId = 0;
    this.versions = { points: new WeakMap(), next: 0 };
    this.sentOptions = null;
    this.cancelSignal = null;
  }

  async run(operation, options, state) {
    this.cancel();
    if (!this.worker) {
      const worker = createWorker(this.workerPath);
      this.worker = worker;
      this.sentOptions = null;
      this.versions.sent = new Map();
      worker.on("message", (result) => {
        if (this.worker !== worker || this.running !== result.id) return;
        this.running = null;
        this.cancelSignal = null;
        if (this.pending?.id === result.id) {
          const pending = this.pending;
          this.pending = null;
          if (result.error) {
            // The caller may already have advanced transport versions. Restart
            // rather than reuse an engine which stopped midway through a job.
            this.worker = null;
            worker.terminate();
            pending.reject(new Error(result.error));
          }
          else {
            result.timings={...result.timings,packMs:pending.packMs,roundTripMs:performance.now()-pending.dispatchedAt,totalMs:performance.now()-pending.startedAt};
            pending.resolve(result.cancelled?null:result);
          }
        }
        this.dispatch();
      });
      worker.on("error", (error) => {
        if (this.worker !== worker) return;
        this.worker = null;
        this.running = null;
        const pending = this.pending;
        this.pending = null;
        pending?.reject(error);
      });
      worker.on("exit", (code) => {
        if (this.worker !== worker) return;
        this.worker = null;
        this.running = null;
        const pending = this.pending;
        this.pending = null;
        pending?.reject(new Error(`Graphite background worker exited (${code})`));
      });
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending = { id, operation, options, state, resolve, reject, startedAt:performance.now() };
      this.dispatch();
    });
  }

  dispatch() {
    if (!this.worker || this.running !== null || !this.pending) return;
    const { id, operation, options, state, reject } = this.pending;
    try {
      const packAt=performance.now(),packed = packState(state, this.versions);
      this.pending.packMs=performance.now()-packAt;
      const keys = Object.keys(options);
      const unchanged = this.sentOptions && keys.length === Object.keys(this.sentOptions).length &&
        keys.every((key) => this.sentOptions[key] === options[key]);
      // Keep the compiler and immutable template snapshot warm across contacts.
      // While an obsolete job finishes, retain only the latest request; do not
      // pack or queue a document for every intervening preview timer.
      this.cancelSignal=new Int32Array(new SharedArrayBuffer(4));
      this.pending.dispatchedAt=performance.now();
      this.worker.postMessage({ id, operation, options: unchanged ? undefined : options, packed, cancellation:this.cancelSignal.buffer }, [packed.samples.buffer]);
      this.running = id;
      if (!unchanged) this.sentOptions = { ...options };
    } catch (error) {
      this.worker?.terminate();
      this.worker = null;
      this.running = null;
      this.cancelSignal = null;
      this.pending = null;
      reject(error);
    }
  }

  cancel() {
    if(this.cancelSignal)Atomics.store(this.cancelSignal,0,1);
    if (!this.pending) return;
    this.pending.resolve(null);
    this.pending = null;
  }

  close() {
    const worker = this.worker;
    this.worker = null;
    this.running = null;
    if (this.pending) this.pending.resolve(null);
    this.pending = null;
    if (worker) worker.terminate();
  }
}

module.exports = { BackgroundEngine };
