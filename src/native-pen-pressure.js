const MAX_PACKET_AGE_MS = 250;
const STARTUP_TIMEOUT_MS = 5000;

// Shared by canvas views and the settings pad. Keep the helper warm while a Pie
// surface exists, but only subscribe to its readings for an actual pen contact.
class NativePenPressureSource {
  constructor(options = {}) {
    this.platform = options.platform ?? (typeof process === "undefined" ? "" : process.platform);
    this.spawn = options.spawn || ((...args) => require("child_process").spawn(...args));
    this.launch = options.launch || (() => require("./pen-pressure-helper").getPenPressureHelperLaunch());
    this.now = options.now || Date.now;
    // Window timers require their global receiver; storing them directly would
    // call them with this source as `this` and fail in Obsidian's renderer.
    this.setTimeout = options.setTimeout || ((...args) => globalThis.setTimeout(...args));
    this.clearTimeout = options.clearTimeout || ((...args) => globalThis.clearTimeout(...args));
    this.hostWindow = options.hostWindow === undefined ? globalThis : options.hostWindow;
    this.hostProcess = options.hostProcess === undefined ? (typeof process === "undefined" ? null : process) : options.hostProcess;
    // Let the opening canvas/settings finish its synchronous construction. The
    // compiler itself runs in a child process and is never awaited by the UI.
    this.scheduleStart = options.scheduleStart || (callback => {
      if (this.hostWindow?.requestIdleCallback && this.hostWindow?.cancelIdleCallback) {
        const id = this.hostWindow.requestIdleCallback(callback, { timeout: 1000 });
        return () => this.hostWindow.cancelIdleCallback(id);
      }
      const id = this.setTimeout(callback, 0);
      return () => this.clearTimeout(id);
    });
    this.pendingStart = null;
    this.shutdownHandlers = [];
    this.startupTimer = null;
    this.listeners = new Set();
    this.reportListeners = new Set();
    this.sequences = new Map();
    this.statusListeners = new Set();
    this.users = 0;
    this.windows = new Map();
    this.pauseTimer = null;
    this.child = null;
    this.closed = false;
    this.status = "idle";
    this.lastError = null;
    this.deviceCount = null;
    this.receivedPressure = false;
  }

  focused() {
    for (const win of this.windows.keys()) {
      if (!win?.closed && win?.document?.hasFocus?.() !== false) return true;
    }
    return false;
  }

  syncFocus() {
    if (this.pauseTimer !== null) this.clearTimeout(this.pauseTimer);
    this.pauseTimer = null;
    if (this.closed || !this.users) return;
    if (this.focused()) { this.queueStart(); return; }
    // Ignore samples immediately, but tolerate a handoff to another popout.
    if (this.child || this.pendingStart) this.pauseTimer = this.setTimeout(() => {
      this.pauseTimer = null;
      if (!this.focused() && this.status !== 'unavailable') this.stop();
    }, 150);
  }

  retain(win = this.hostWindow) {
    if (this.closed) return () => {};
    this.users++;
    let entry = this.windows.get(win);
    if (!entry) {
      const sync = () => this.syncFocus();
      entry = { count: 0, remove: () => {
        win?.removeEventListener?.('focus', sync);
        win?.removeEventListener?.('blur', sync);
      } };
      this.windows.set(win, entry);
      if (win?.document?.hasFocus) {
        win.addEventListener('focus', sync);
        win.addEventListener('blur', sync);
      }
    }
    entry.count++;
    this.syncFocus();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (this.closed) return;
      if (!--entry.count) { entry.remove(); this.windows.delete(win); }
      if (--this.users === 0) this.stop(); else this.syncFocus();
    };
  }

  subscribe(listener) {
    if (this.closed) return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeReports(listener) {
    if (this.closed) return () => {};
    this.reportListeners.add(listener);
    return () => this.reportListeners.delete(listener);
  }

  subscribeStatus(listener) {
    if (this.closed) return () => {};
    this.statusListeners.add(listener);
    listener(this.getDiagnostics());
    return () => this.statusListeners.delete(listener);
  }

  getDiagnostics() {
    return { status: this.status, error: this.lastError, devices: this.deviceCount,
      receivedPressure: this.receivedPressure };
  }

  notifyStatus() {
    const diagnostics = this.getDiagnostics();
    for (const listener of [...this.statusListeners]) {
      try { listener(diagnostics); } catch {}
    }
  }

  queueStart() {
    if (this.closed || this.child || this.pendingStart || this.status === "unavailable" || this.platform !== "win32") return;
    const task = { cancel: null };
    this.pendingStart = task;
    this.status = "queued";
    this.lastError = null;
    try {
      this.bindShutdown();
      this.notifyStatus();
      if (this.pendingStart !== task) return;
      task.cancel = this.scheduleStart(() => {
        if (this.pendingStart !== task) return;
        this.pendingStart = null;
        if (this.focused()) this.start(); else this.stop();
      });
    } catch (error) {
      this.stop("unavailable", error?.message || String(error));
    }
  }

  start() {
    if (this.closed || !this.users || this.child || this.status === "unavailable" || this.platform !== "win32") return;
    try {
      const launch = this.launch();
      if (!launch) { this.stop("unavailable", "Helper launch command is unavailable"); return; }
      if (this.closed || !this.users) return;
      const child = this.spawn(launch.file, launch.args || [], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      this.child = child;
      this.status = "starting";
      this.lastError = null;
      this.deviceCount = null;
      this.receivedPressure = false;
      let stderr = "";
      let buffer = "";
      const failed = error => {
        if (this.child !== child) return;
        const detail = stderr.trim().slice(-1000);
        this.stop("unavailable", [error?.message, detail, this.lastError].filter(Boolean).join("\n") || "Helper process or stream closed unexpectedly");
      };
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", chunk => {
        if (this.child !== child) return;
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf("\n")) >= 0) {
          if (end > 65536) { failed(new Error("Helper response exceeds the JSON line limit")); return; }
          const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
          let packet;
          try { packet = JSON.parse(line); } catch {
            if (!this.lastError) this.lastError = `Unexpected helper output: ${line.slice(0, 240)}`;
            continue;
          }
          this.receive(packet);
          if (this.child !== child) return;
        }
        if (buffer.length > 65536) failed(new Error("Helper response exceeds the JSON line limit"));
      });
      child.stderr.on("data", chunk => {
        if (this.child === child) stderr = (stderr + chunk).slice(-2000);
      });
      child.stdin.on("error", failed);
      child.stdin.on("close", () => failed(new Error("Helper stdin closed")));
      child.stdout.on("error", failed);
      child.stdout.on("end", () => failed(new Error("Helper stdout closed")));
      child.stdout.on("close", () => failed(new Error("Helper stdout closed")));
      child.stderr.on("error", failed);
      child.on("error", failed);
      child.on("exit", (code, signal) => failed(new Error(`Helper exited (code ${code ?? "unknown"}${signal ? `, signal ${signal}` : ""})`)));
      child.on("close", (code, signal) => failed(new Error(`Helper closed (code ${code ?? "unknown"}${signal ? `, signal ${signal}` : ""})`)));
      this.startupTimer = this.setTimeout(() => {
        if (this.child === child && this.status === "starting") failed(new Error("Timed out waiting for the helper ready message (5 seconds)"));
      }, STARTUP_TIMEOUT_MS);
      this.bindShutdown();
      this.notifyStatus();
      if (this.child === child && launch.input) child.stdin.write(launch.input);
    } catch (error) {
      this.stop("unavailable", error?.message || String(error));
    }
  }

  receive(packet) {
    if (packet?.type === "ready") {
      this.cancelStartup();
      this.status = "ready";
      this.lastError = null;
      this.deviceCount = Number.isFinite(packet.devices) ? packet.devices : null;
      this.notifyStatus();
      return;
    }
    if (packet?.type === "reset") {
      this.sequences.clear();this.receivedPressure=false;
      if (Number.isInteger(packet.devices)) this.deviceCount=packet.devices;
      this.notifyStatus();this.emit(null, "reset"); return;
    }
    if (this.users && !this.focused()) return;
    if ((packet?.type !== "pressure" && packet?.type !== 'buttons') || typeof packet.device !== "string" || !packet.device ||
        !Number.isFinite(packet.time)) return;
    const age = this.now() - packet.time;
    if (age < -50 || age > MAX_PACKET_AGE_MS) return;
    if (packet.type==='pressure' && (!Number.isFinite(packet.pressure) || !Number.isFinite(packet.min) ||
        !Number.isFinite(packet.max) || packet.min<0 || packet.max<=packet.min)) return;
    if (packet.sequence!=null) {
      if (!Number.isSafeInteger(packet.sequence) || packet.sequence <= (this.sequences.get(packet.device)??0)) return;
      this.sequences.set(packet.device,packet.sequence);
    }
    if (this.reportListeners.size) {
      const raw={device:packet.device,time:packet.time};
      for (const key of ['report','link','capabilities','sequence','pressure','min','max']) raw[key]=Number.isFinite(packet[key])?packet[key]:null;
      for (const key of ['inRange','tip','barrel1','barrel2','inverted','eraser']) raw[key]=typeof packet[key]==='boolean'?packet[key]:null;
      for (const listener of this.reportListeners) { try {listener(raw);} catch {} }
    }
    if (packet.type==='buttons') return;
    if (!this.receivedPressure) {
      this.receivedPressure = true;
      this.notifyStatus();
    }
    this.emit({ pressure: Math.min(1, Math.max(0, (packet.pressure - packet.min) / (packet.max - packet.min))),
      device: packet.report==null?packet.device:`${packet.device}:${packet.report}:${packet.link}`, time: packet.time, tip: packet.tip,
      barrel: packet.barrel === true || packet.barrel1===true || packet.barrel2===true, eraser: packet.eraser === true || packet.inverted===true });
  }

  emit(sample, reason) {
    if (!sample) for (const listener of this.reportListeners) {
      try { listener(null,reason); } catch {}
    }
    for (const listener of [...this.listeners]) {
      try { listener(sample, reason); } catch {}
    }
  }

  bindShutdown() {
    if (this.shutdownHandlers.length) return;
    const close = () => this.close();
    for (const event of ["pagehide", "unload"]) {
      if (this.hostWindow?.addEventListener) {
        this.hostWindow.addEventListener(event, close);
        this.shutdownHandlers.push(() => this.hostWindow.removeEventListener(event, close));
      }
    }
    if (this.hostProcess?.once) {
      this.hostProcess.once("exit", close);
      this.shutdownHandlers.push(() => this.hostProcess.removeListener("exit", close));
    }
  }

  unbindShutdown() {
    for (const remove of this.shutdownHandlers.splice(0)) {
      try { remove(); } catch {}
    }
  }

  cancelStartup() {
    if (this.startupTimer !== null) this.clearTimeout(this.startupTimer);
    this.startupTimer = null;
  }

  stop(status = "idle", error = null) {
    if (this.pauseTimer !== null) this.clearTimeout(this.pauseTimer);
    this.pauseTimer = null;
    this.receivedPressure = false;
    this.sequences.clear();
    const task = this.pendingStart;
    this.pendingStart = null;
    try { task?.cancel?.(); } catch {}
    const child = this.child;
    this.child = null;
    // Release the OS resources before any UI/listener callback can fail or
    // re-enter this source. The child's job also terminates its compiler tree.
    if (child) {
      try { child.stdin.end(); } catch {}
      try { child.kill(); } catch {}
      try { child.stdin.destroy(); } catch {}
      try { child.stdout.destroy(); } catch {}
      try { child.stderr.destroy(); } catch {}
    }
    this.cancelStartup();
    this.unbindShutdown();
    this.status = status;
    this.lastError = status === "unavailable" ? error : null;
    this.notifyStatus();
    this.emit(null, status === "unavailable" ? "unavailable" : "reset");
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.users = 0;
    for (const entry of this.windows.values()) entry.remove();
    this.windows.clear();
    try { this.stop(); }
    finally {
      this.listeners.clear();
      this.reportListeners.clear();
      this.statusListeners.clear();
    }
  }
}

function createPenPressureSource(platform, options = {}) {
  // Use host identity, not UI mode or user-agent sniffing. In particular, mobile
  // WebViews must never load Node APIs even if their UI resembles a desktop.
  if (!platform?.isDesktopApp || !platform.isWin || platform.isMobileApp || platform.isIosApp || platform.isAndroidApp) return null;
  return new NativePenPressureSource({ ...options, platform: "win32" });
}

module.exports = { NativePenPressureSource, createPenPressureSource };
