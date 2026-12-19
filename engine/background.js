const { packStateSteps, transferSteps } = require("./background-state");
const { cooperate, Cancelled, yieldToHost } = require('./cooperative');

function createWorker(filename) {
  // Electron renderer builds may disable Node worker_threads. Chromium workers
  // run the same standalone engine, including on three-file community installs.
  if (typeof window !== "undefined" && typeof window.Worker === "function") {
    const source = typeof GRAPHITE_ENGINE_WORKER_SOURCE === "string" ? GRAPHITE_ENGINE_WORKER_SOURCE
      : require("fs").readFileSync(filename,"utf8");
    const url = URL.createObjectURL(new Blob([source],{type:"text/javascript"}));
    const release = () => URL.revokeObjectURL(url);
    let worker;
    try { worker = new window.Worker(url); }
    catch (error) { release(); throw error; }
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
    this.stats={requested:0,displaced:0,cancelledPacking:0,cancelledProcessing:0,discarded:0,delivered:0};
  }

  async run(operation, options, state, valid = () => true) {
    this.stats.requested++;
    this.cancel();
    if (!this.worker) {
      const worker = createWorker(this.workerPath);
      this.worker = worker;
      this.sentOptions = null;
      // Older standalone bundles require the full order on every insertion.
      this.versions = {points:new WeakMap(),next:0,sent:new Map(),appendOrder:false};
      worker.on("message", (result) => {
        if (this.worker !== worker || this.running !== result.id) return;
        this.running = null;
        this.cancelSignal = null;
        if(result.diagnostics?.appendOrder)this.versions.appendOrder=true;
        if(result.cancelled)this.stats.cancelledProcessing++;
        else if(this.pending?.id!==result.id)this.stats.discarded++;
        if (result.error && this.pending?.id !== result.id) {
          // A failed obsolete request can leave the transport out of sync.
          this.worker = null;
          worker.terminate();
          const pending = this.pending;
          this.pending = null;
          if (pending) this.run(pending.operation,pending.options,pending.state,pending.valid).then(pending.resolve,pending.reject);
          return;
        }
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
            if(!result.cancelled)this.stats.delivered++;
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
      this.pending = { id, operation, options, state, resolve, reject, valid, startedAt:performance.now() };
      this.dispatch();
    });
  }

  async dispatch() {
    if (!this.worker || this.running !== null || !this.pending) return;
    const job = this.pending, worker = this.worker;
    const { id, operation, options, state, reject } = job;
    this.running = id;
    const cancelled = () => worker !== this.worker || job !== this.pending || !job.valid();
    const schedule = {cancelled,budgetMs:2,yieldTask:yieldToHost};
    try {
      // Advance transport versions only once the whole request is enqueued.
      const packAt=performance.now(), versions={...this.versions};
      // Creating the Blob and starting Chromium's worker already consumes a
      // slice on first use. Let a resumed pen cancel before packing the page.
      if (!versions.page) await yieldToHost();
      const packed = await cooperate(packStateSteps(state,versions,true),schedule);
      const keys = Object.keys(options);
      const unchanged = this.sentOptions && keys.length === Object.keys(this.sentOptions).length &&
        keys.every((key) => this.sentOptions[key] === options[key]);
      const request = {id,operation,options:unchanged ? undefined : options,packed};
      await cooperate(transferSteps(request,(key,items)=>worker.postMessage({id,key,items})),schedule);
      if (cancelled()) throw new Cancelled();
      job.packMs=performance.now()-packAt;
      // Keep the compiler and immutable template snapshot warm across contacts.
      // While an obsolete job finishes, retain only the latest request; do not
      // pack or queue a document for every intervening preview timer.
      this.cancelSignal=typeof SharedArrayBuffer === 'function' ? new Int32Array(new SharedArrayBuffer(4)) : null;
      job.dispatchedAt=performance.now();
      worker.postMessage({...request,cancellation:this.cancelSignal?.buffer}, [packed.samples.buffer]);
      versions.commit?.();
      this.versions=versions;
      if (!unchanged) this.sentOptions = { ...options };
    } catch (error) {
      if (this.worker !== worker) return;
      if (error instanceof Cancelled) {
        this.stats.cancelledPacking++;
        worker.postMessage({id,discard:true});
        this.running=null;
        if (job === this.pending) { this.pending = null; job.resolve(null); }
        this.dispatch();
        return;
      }
      this.worker?.terminate();
      this.worker = null;
      this.running = null;
      this.cancelSignal = null;
      if (this.pending && this.pending !== job) this.pending.reject(error);
      this.pending = null;
      reject(error);
    }
  }

  cancel() {
    if(this.cancelSignal)Atomics.store(this.cancelSignal,0,1);
    if (!this.pending) return;
    if(this.pending.id!==this.running)this.stats.displaced++;
    this.pending.resolve(null);
    this.pending = null;
  }

  close() {
    const worker = this.worker;
    this.worker = null;
    this.running = null;
    if (this.pending) this.pending.resolve(null);
    this.pending = null;
    this.versions = {points:new WeakMap(),next:0};
    this.sentOptions = this.cancelSignal = null;
    if (worker) worker.terminate();
  }
}

module.exports = { BackgroundEngine, createWorker };
