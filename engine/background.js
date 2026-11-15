const { packState } = require("./background-state");

class BackgroundEngine {
  constructor(workerPath) {
    this.workerPath = workerPath;
    this.worker = null;
    this.pending = null;
    this.nextId = 0;
    this.versions = { points: new WeakMap(), next: 0 };
    this.sentOptions = null;
  }

  async run(operation, options, state) {
    this.cancel();
    if (!this.worker) {
      const { Worker } = require("worker_threads");
      const worker = new Worker(this.workerPath);
      this.worker = worker;
      this.sentOptions = null;
      worker.on("message", (result) => {
        if (this.worker !== worker || this.pending?.id !== result.id) return;
        const pending = this.pending;
        this.pending = null;
        if (result.error) pending.reject(new Error(result.error));
        else pending.resolve(result);
      });
      worker.on("error", (error) => {
        if (this.worker !== worker) return;
        this.worker = null;
        const pending = this.pending;
        this.pending = null;
        pending?.reject(error);
      });
      worker.on("exit", (code) => {
        if (this.worker !== worker) return;
        this.worker = null;
        const pending = this.pending;
        this.pending = null;
        pending?.reject(new Error(`Graphite background worker exited (${code})`));
      });
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending = { id, resolve, reject };
      try {
        const packed = packState(state, this.versions);
        const keys = Object.keys(options);
        const unchanged = this.sentOptions && keys.length === Object.keys(this.sentOptions).length &&
          keys.every((key) => this.sentOptions[key] === options[key]);
        // Templates are immutable settings snapshots. Transfer them only once
        // per worker/configuration, rather than cloning thousands of examples
        // at every pen pause.
        this.worker.postMessage({ id, operation, options: unchanged ? undefined : options, packed }, [packed.samples.buffer]);
        if (!unchanged) this.sentOptions = { ...options };
      } catch (error) {
        this.pending = null;
        reject(error);
      }
    });
  }

  cancel() {
    if (!this.pending) return;
    this.pending.resolve(null);
    this.pending = null;
    this.close();
  }

  close() {
    const worker = this.worker;
    this.worker = null;
    if (this.pending) this.pending.resolve(null);
    this.pending = null;
    if (worker) worker.terminate();
  }
}

module.exports = { BackgroundEngine };
