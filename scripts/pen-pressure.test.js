const { test, expect } = require("bun:test");
const { EventEmitter } = require("events");
const { NativePenPressureSource, createPenPressureSource } = require("../src/native-pen-pressure");
const { getPenPressureHelperLaunch } = require("../src/pen-pressure-helper");
const fs = require("fs"), path = require("path"), { tmpdir } = require("os");
const lifetimeSource = fs.readFileSync(path.join(__dirname, "../native/pen-pressure-helper/Lifetime.cs"), "utf8").replace(/\r\n?/g, "\n");

function harness(options = {}) {
  const children = [], calls = [], timers = new Map();
  let now = 10000, timerId = 0;
  const source = new NativePenPressureSource({
    platform: "win32", launch: () => ({ file: "C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe", args: ["-NoProfile"], input: "bundled-helper\n" }), now: () => now,
    scheduleStart: callback => { callback(); return () => {}; },
    setTimeout: (fn, delay) => { timers.set(++timerId, { fn, at: now + delay }); return timerId; },
    clearTimeout: id => timers.delete(id),
    spawn: (...args) => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter(); child.stdout.setEncoding = () => {};
      child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
      child.stdin.write = data => { child.input = (child.input || "") + data; };
      child.stdin.end = () => { child.ended = true; };
      child.kill = () => { child.killed = true; };
      calls.push(args); children.push(child); return child;
    }, ...options
  });
  const send = (packet, child = children.at(-1)) => child.stdout.emit("data", JSON.stringify(packet) + "\n");
  const packet = (partial = {}) => ({ type: "pressure", device: "huion:5:1", pressure: 4096,
    min: 0, max: 8191, time: now, tip: true, barrel: false, eraser: false, ...partial });
  return { source, children, calls, send, packet, timers, advance: ms => {
    now += ms;
    for (const [id, timer] of [...timers]) if (timer.at <= now && timers.delete(id)) timer.fn();
  } };
}

test('native source ignores background reports, follows popouts and resumes after a pause', () => {
  const {source, children, send, packet, advance} = harness();
  let focused=null;
  const session=()=>{
    const win=new EventTarget();win.document={hasFocus:()=>focused===win};return win;
  };
  const a=session(), b=session(), samples=[];
  const releaseA=source.retain(a), releaseB=source.retain(b);
  source.subscribe(s=>{if(s)samples.push(s);});
  expect(children).toHaveLength(0);
  focused=a;a.dispatchEvent(new Event('focus'));send(packet());
  focused=null;a.dispatchEvent(new Event('blur'));send(packet());
  expect(samples).toHaveLength(1);
  focused=b;b.dispatchEvent(new Event('focus'));advance(200);
  expect(children).toHaveLength(1);expect(children[0].killed).toBeFalsy();
  focused=null;b.dispatchEvent(new Event('blur'));advance(151);
  expect(children[0].killed).toBe(true);
  focused=b;b.dispatchEvent(new Event('focus'));expect(children).toHaveLength(2);
  releaseA();releaseB();expect(children[1].killed).toBe(true);
  b.dispatchEvent(new Event('focus'));expect(children).toHaveLength(2);
});

test("native pressure reads fragmented JSON Lines and normalizes the HID logical range", () => {
  const { source, children, calls, send, packet } = harness(), samples = [];
  const release = source.retain(), unsubscribe = source.subscribe(sample => samples.push(sample));
  const diagnostics = [];
  const unsubscribeStatus = source.subscribeStatus(value => diagnostics.push(value));
  expect(calls).toHaveLength(1);
  expect(diagnostics[0]).toMatchObject({ status: "starting", devices: null, receivedPressure: false });
  expect(calls[0][0]).toEndWith("powershell.exe");
  expect(calls[0][2]).toMatchObject({ windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const child = children[0], line = JSON.stringify(packet({ min: 100, max: 1100, pressure: 600 }));
  expect(child.input).toBe("bundled-helper\n");
  child.stdout.emit("data", '{"type":"ready","devices":3}\ninvalid\n' + line.slice(0, 15));
  expect(source.status).toBe("ready"); expect(samples).toEqual([]);
  expect(diagnostics.at(-1)).toMatchObject({ status: "ready", devices: 3, receivedPressure: false });
  child.stdout.emit("data", line.slice(15) + "\r\n");
  expect(samples[0]).toMatchObject({ pressure: .5, device: "huion:5:1", time: 10000, tip: true });
  expect(diagnostics.at(-1).receivedPressure).toBe(true);
  send(packet({ max: 16383, pressure: 16383 })); expect(samples.at(-1).pressure).toBe(1);
  send(packet({ pressure: -1 })); expect(samples.at(-1).pressure).toBe(0);
  send(packet({ pressure: 9000 })); expect(samples.at(-1).pressure).toBe(1);
  unsubscribeStatus(); unsubscribe(); release(); expect(child.ended).toBe(true); expect(child.killed).toBe(true);
});

test('HID reports keep independent switches, partial capabilities, ordering and pressure identity across reconnect',()=>{
  const {source,send,packet}=harness(),reports=[],force=[];
  const off=source.subscribeReports((sample,reason)=>reports.push(sample||reason));
  expect(source.child).toBeNull();
  const release=source.retain();source.subscribe(p=>force.push(p));
  const button={type:'buttons',device:'demo',report:5,link:1,sequence:2,time:10000,barrel2:true,inverted:true,capabilities:24};
  send(button);send(button);send({...button,sequence:1});send({...button,sequence:3,time:9600});
  expect(reports).toHaveLength(1);expect(force).toHaveLength(0);
  expect(reports[0]).toMatchObject({barrel1:null,barrel2:true,tip:null,inverted:true,eraser:null,inRange:null,pressure:null,sequence:2});
  send(packet({device:'demo',sequence:3,report:0,link:2,tip:true,barrel1:false,barrel2:false,inRange:true}));
  expect(force[0]).toMatchObject({device:'demo:0:2',tip:true,eraser:false,barrel:false});
  send({type:'reset',devices:0});expect(reports.at(-1)).toBe('reset');expect(source.getDiagnostics()).toMatchObject({devices:0,receivedPressure:false});
  send({...button,sequence:1,barrel2:false});expect(reports.at(-1).barrel2).toBe(false);
  off();release();expect(reports).toHaveLength(4);source.close();expect(source.reportListeners.size).toBe(0);
});

test("malformed and delayed native packets cannot be interpreted as fresh contact pressure", () => {
  const { source, send, packet } = harness(), samples = [];
  const release = source.retain(), unsubscribe = source.subscribe(sample => samples.push(sample));
  for (const partial of [{ type: "other" }, { device: "" }, { device: 1 }, { pressure: null },
    { min: -10 }, { max: 0 }, { max: null }, { time: 9749 }, { time: 10051 }, { time: null }]) send(packet(partial));
  expect(samples).toEqual([]);
  send(packet({ pressure: 0, tip: false })); expect(samples).toHaveLength(1);
  expect(samples[0]).toMatchObject({ pressure: 0, tip: false });
  send({ type: "reset" }); expect(samples.at(-1)).toBeNull();
  unsubscribe(); release();
});

test("a large batch of complete native reports does not trip the incomplete-line limit", () => {
  const { source, children, packet } = harness(), samples = [];
  const release = source.retain(), unsubscribe = source.subscribe(sample => samples.push(sample));
  const line = JSON.stringify(packet()) + "\n", batch = line.repeat(600);
  children[0].stdout.emit("data", batch.slice(0, 50));
  children[0].stdout.emit("data", batch.slice(50));
  expect(batch.length).toBeGreaterThan(65536);
  expect(samples).toHaveLength(600); expect(children[0].killed).toBeUndefined();
  unsubscribe(); release();
});

test("all Pie surfaces share one helper and the last surface releases it", () => {
  const { source, children } = harness();
  const a = source.retain(), b = source.retain(); expect(children).toHaveLength(1);
  a(); a(); expect(children[0].killed).toBeUndefined();
  b(); expect(children[0].killed).toBe(true);
  const c = source.retain(); expect(children).toHaveLength(2);
  // An exit callback from the old child must not stop its replacement.
  children[0].emit("close", 0); expect(children[1].killed).toBeUndefined();
  c(); expect(children[1].killed).toBe(true);
});

test("shutdown hooks close live helpers and remove themselves without leaking across retries", () => {
  for (const event of ["pagehide", "unload", "exit"]) {
    const host = new EventEmitter(), events = new Map();
    const window = { addEventListener: (name, callback) => events.set(name, callback),
      removeEventListener: (name, callback) => { if (events.get(name) === callback) events.delete(name); } };
    const { source, children, timers } = harness({ hostWindow: window, hostProcess: host });
    const release = source.retain();
    expect(events.size).toBe(2); expect(host.listenerCount("exit")).toBe(1);
    if (event === "exit") host.emit(event); else events.get(event)();
    expect(source.closed).toBe(true); expect(children[0].killed).toBe(true);
    expect(source.child).toBeNull(); expect(timers.size).toBe(0); expect(source.users).toBe(0);
    expect(events.size).toBe(0); expect(host.listenerCount("exit")).toBe(0);
    expect(() => { release(); source.close(); }).not.toThrow(); expect(source.users).toBe(0);
    source.retain(); expect(children).toHaveLength(1);
  }
});

test("deferred startup is shared, cancelled before spawn, and stale idle callbacks cannot start after unload", () => {
  for (const end of ["release", "unload", "pagehide"]) {
    const queued = [], events = new Map();
    const hostWindow = { addEventListener: (name, callback) => events.set(name, callback),
      removeEventListener: name => events.delete(name),
      requestIdleCallback(callback, options) { if (this !== hostWindow) throw new TypeError("Illegal invocation");
        queued.push({ callback, options }); return queued.length; },
      cancelIdleCallback(id) { if (this !== hostWindow) throw new TypeError("Illegal invocation"); queued[id - 1].cancelled = true; } };
    const { source, children } = harness({ hostWindow, scheduleStart: undefined });
    const first = source.retain(), second = source.retain();
    expect(source.status).toBe("queued"); expect(children).toHaveLength(0); expect(queued).toHaveLength(1);
    expect(queued[0].options.timeout).toBe(1000);
    first(); expect(queued[0].cancelled).toBeUndefined();
    if (end === "release") second();
    else if (end === "unload") source.close();
    else events.get("pagehide")();
    expect(queued[0].cancelled).toBe(true); expect(source.pendingStart).toBeNull();
    queued[0].callback(); expect(children).toHaveLength(0);
    if (end === "release") {
      const third = source.retain();
      queued[0].callback(); expect(children).toHaveLength(0);
      queued[1].callback(); expect(children).toHaveLength(1); expect(source.status).toBe("starting");
      third();
    }
    source.close(); second(); expect(events.size).toBe(0);
  }
});

test("deferred-start scheduler failures fall back without leaving callbacks or shutdown hooks", () => {
  const { source, children } = harness({ scheduleStart() { throw new Error("Scheduler unavailable"); } });
  const release = source.retain();
  expect(source.status).toBe("unavailable"); expect(source.lastError).toBe("Scheduler unavailable");
  expect(children).toHaveLength(0); expect(source.pendingStart).toBeNull(); expect(source.shutdownHandlers).toHaveLength(0);
  release(); source.close();
});

test("the timer fallback defers source preparation, cancels on release, and starts its watchdog only after spawn", () => {
  const { source, children, timers, advance } = harness({ hostWindow: null, scheduleStart: undefined });
  const first = source.retain();
  expect(source.status).toBe("queued"); expect(children).toHaveLength(0); expect(source.startupTimer).toBeNull();
  expect([...timers.values()][0].at).toBe(10000);
  first(); expect(timers.size).toBe(0);
  advance(10000); expect(children).toHaveLength(0);
  const second = source.retain(); advance(0);
  expect(source.status).toBe("starting"); expect(children).toHaveLength(1);
  advance(4999); expect(children[0].killed).toBeUndefined();
  advance(1); expect(source.status).toBe("unavailable"); expect(children[0].killed).toBe(true);
  second(); source.close(); expect(timers.size).toBe(0);
});

test("a cleanup callback or reentrant status subscriber cannot strand a helper", () => {
  for (const callback of ["throw", "close"]) {
    const { source, children, timers } = harness();
    source.subscribe(() => { throw new Error("broken surface cleanup"); });
    source.subscribeStatus(diagnostics => {
      if (diagnostics.status === "starting") {
        if (callback === "throw") throw new Error("broken status UI");
        source.close();
      }
    });
    let release;
    expect(() => { release = source.retain(); }).not.toThrow();
    expect(() => source.close()).not.toThrow();
    expect(children[0].killed).toBe(true); expect(source.child).toBeNull();
    expect(timers.size).toBe(0); expect(source.users).toBe(0);
    expect(() => release()).not.toThrow();
  }
});

test("process failure ends native input, close prevents respawn and late child output is ignored", () => {
  for (const failure of ["error", "exit", "close", "stdin", "stdout", "stdout-end", "stderr", "overflow"]) {
    const { source, children, send, packet } = harness(), samples = [];
    const release = source.retain(); source.subscribe(sample => samples.push(sample));
    const child = children[0]; send(packet()); expect(samples).toHaveLength(1);
    if (["stdin", "stdout", "stderr"].includes(failure)) child[failure].emit("error", new Error("closed"));
    else if (failure === "stdout-end") child.stdout.emit("end");
    else if (failure === "overflow") child.stdout.emit("data", "x".repeat(65537));
    else child.emit(failure, new Error("failed"));
    expect(samples).toHaveLength(2); expect(samples.at(-1)).toBeNull();
    expect(child.killed).toBe(true); expect(source.status).toBe("unavailable");
    send(packet({ pressure: 8191 }), child); expect(samples).toHaveLength(2);
    source.close(); source.retain(); release(); expect(children).toHaveLength(1);
    expect(source.listeners.size).toBe(0);
  }
});

test("a blocked PowerShell startup times out without retrying for every open surface", () => {
  const { source, children, timers, advance, send, packet } = harness(), resets = [];
  const a = source.retain(), child = children[0];
  source.subscribe((sample, reason) => resets.push({ sample, reason }));
  // A policy error or malformed stdout is not a successful helper handshake.
  child.stderr.emit("data", "Source compilation is blocked by policy");
  child.stdout.emit("data", "not a helper response\n");
  advance(4999); expect(source.status).toBe("starting");
  advance(1); expect(source.status).toBe("unavailable"); expect(source.child).toBeNull();
  expect(source.lastError).toContain("Source compilation is blocked by policy");
  expect(child.killed).toBe(true); expect(child.ended).toBe(true); expect(timers.size).toBe(0);
  expect(resets).toEqual([{ sample: null, reason: "unavailable" }]);
  send(packet(), child); expect(resets).toHaveLength(1);
  const b = source.retain(); expect(children).toHaveLength(1);
  a(); b();
  const c = source.retain(); expect(children).toHaveLength(2);
  c(); expect(timers.size).toBe(0);
});

test("ready cancels the startup watchdog and a stale watchdog cannot kill its replacement", () => {
  const { source, children, timers, advance, send } = harness();
  const a = source.retain(), oldTimeout = [...timers.values()][0].fn;
  send({ type: "ready", devices: 0 }); expect(timers.size).toBe(0);
  advance(10000); expect(source.status).toBe("ready"); expect(children[0].killed).toBeUndefined();
  a(); const b = source.retain(); oldTimeout();
  expect(source.child).toBe(children[1]); expect(source.status).toBe("starting");
  expect(children[1].killed).toBeUndefined(); b(); expect(timers.size).toBe(0);
});

test("browser timer receivers survive helper startup, ready and surface cleanup", () => {
  const vm = require("vm"), context = vm.createContext({ module: { exports: {} }, require });
  vm.runInContext(`
    const browserTimers = new Map();
    let timerId = 0;
    globalThis.setTimeout = function (callback, delay) {
      if (this !== globalThis) throw new TypeError("Illegal invocation");
      browserTimers.set(++timerId, { callback, delay });
      return timerId;
    };
    globalThis.clearTimeout = function (id) {
      if (this !== globalThis) throw new TypeError("Illegal invocation");
      browserTimers.delete(id);
    };
  `, context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../src/native-pen-pressure.js"), "utf8"), context);
  const { source: fake, children } = harness();
  const source = new context.module.exports.NativePenPressureSource({ platform: "win32", spawn: fake.spawn, launch: fake.launch });
  const runStart = () => vm.runInContext(`
    for (const [id, timer] of [...browserTimers]) {
      if (timer.delay === 0 && browserTimers.delete(id)) timer.callback();
    }
  `, context);
  const release = source.retain();
  expect(source.status).toBe("queued"); expect(children).toHaveLength(0);
  runStart();
  expect(source.status).toBe("starting");
  expect(source.lastError).toBeNull();
  expect(children[0].input).toBe("bundled-helper\n");
  expect(vm.runInContext("browserTimers.size", context)).toBe(1);
  children[0].stdout.emit("data", '{"type":"ready","devices":3}\n');
  expect(source.status).toBe("ready");
  expect(vm.runInContext("browserTimers.size", context)).toBe(0);
  release();
  const releaseStarting = source.retain();
  expect(source.status).toBe("queued"); runStart();
  expect(source.status).toBe("starting");
  expect(() => releaseStarting()).not.toThrow();
  expect(vm.runInContext("browserTimers.size", context)).toBe(0);
  expect(children[1].killed).toBe(true);
  source.close();
});

test("stdio upload and cleanup errors cannot escape a native launch failure", () => {
  const { source, children } = harness(), resets = [];
  const launch = source.spawn;
  source.spawn = (...args) => {
    const child = launch(...args);
    child.stdin.write = () => { throw new Error("EACCES"); };
    child.stdin.end = () => { throw new Error("EPIPE"); };
    child.kill = () => { child.killAttempted = true; throw new Error("EPERM"); };
    return child;
  };
  source.subscribe((sample, reason) => resets.push({ sample, reason }));
  let release;
  expect(() => { release = source.retain(); }).not.toThrow();
  expect(source.status).toBe("unavailable"); expect(source.child).toBeNull();
  expect(children[0].killAttempted).toBe(true);
  expect(resets).toEqual([{ sample: null, reason: "unavailable" }]);
  expect(() => { release(); source.close(); }).not.toThrow();
});

test("missing helpers, unsupported platforms and spawn failures preserve DOM-only input", () => {
  for (const options of [{ platform: "linux" }, { launch: () => null },
    { launch: () => { throw new Error("missing source"); } }, { spawn: () => { throw new Error("missing"); } }]) {
    const { source, children } = harness(options);
    const release = source.retain(); expect(children).toHaveLength(0);
    release(); source.close();
  }
});

test("pressure source selection uses Obsidian host flags and never launches a helper on mobile", () => {
  let prepared = 0;
  const launch = () => { prepared++; throw new Error("Must not be called during selection"); };
  for (const platform of [undefined, {}, { isDesktopApp: true, isMacOS: true }, { isDesktopApp: true, isLinux: true },
    { isWin: true, isDesktopApp: false }, { isWin: true, isDesktopApp: true, isMobileApp: true },
    { isWin: true, isDesktopApp: true, isIosApp: true }, { isWin: true, isDesktopApp: true, isAndroidApp: true },
    { isMobileApp: true, isIosApp: true }, { isMobileApp: true, isAndroidApp: true }]) {
    expect(createPenPressureSource(platform, { launch })).toBeNull();
  }
  const source = createPenPressureSource({ isDesktopApp: true, isWin: true, isMobile: true }, { launch });
  expect(source).toBeInstanceOf(NativePenPressureSource); expect(prepared).toBe(0);
  source.close();
});

test("non-Windows helper launch returns before reading source, environment or Node APIs", () => {
  const vm = require("vm");
  for (const platform of ["darwin", "linux", undefined]) {
    const context = { module: { exports: {} }, process: platform ? { platform,
      get env() { throw new Error("Must not read the Windows environment"); } } : undefined,
      require() { throw new Error("Must not load a Node API"); } };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../src/pen-pressure-helper.js"), "utf8"), context);
    const options = {
      get source() { throw new Error("Must not prepare Windows source"); },
      get windowsDirectory() { throw new Error("Must not resolve PowerShell"); }
    };
    expect(context.module.exports.getPenPressureHelperLaunch(options)).toBeNull();
  }
});

test("bundled helper launch sends readable C# to the system compiler host", () => {
  const windowsDirectory = path.resolve(tmpdir(), "Windows");
  const source = fs.readFileSync(path.join(__dirname, "../native/pen-pressure-helper/Program.cs"), "utf8").replace(/\r\n?/g, "\n");
  const options = { source, lifetimeSource, windowsDirectory, platform: "win32" };
  const launch = getPenPressureHelperLaunch(options);
  expect(launch.file).toBe(path.join(windowsDirectory, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"));
  expect(launch.args.slice(0, 5)).toEqual(["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-Command"]);
  expect(launch.args[5]).toContain("Add-Type -TypeDefinition");
  expect(launch.args[5]).toContain("[PenPressureWindow]::Run");
  expect(launch.args[5]).not.toContain("ExecutionPolicy");
  expect(launch.args[5]).not.toContain("FromBase64String");
  expect(launch.args[5]).not.toMatch(/Reflection\.Assembly[^\n]*::Load/);
  const lines = launch.input.split("\n");
  expect(Number(lines.shift())).toBe(process.pid);
  for (const expected of [lifetimeSource, source]) {
    const count = Number(lines.shift());
    expect(lines.splice(0, count).join("\n")).toBe(expected);
  }
  expect(() => getPenPressureHelperLaunch({ ...options, source: "\0" })).toThrow("invalid");
  expect(() => getPenPressureHelperLaunch({ ...options, source: null })).toThrow("missing");
  expect(() => getPenPressureHelperLaunch({ ...options, windowsDirectory: "" })).toThrow("system directory");
});

test.skipIf(process.platform !== "win32")("compiler errors are reported and disable native input without retrying or breaking DOM fallback", async () => {
  const resets = [];
  const source = new NativePenPressureSource({ platform: "win32", launch: () => getPenPressureHelperLaunch({
    lifetimeSource, source: "public class InvalidPressureSource { this is not valid CSharp; }"
  }) });
  source.subscribe((sample, reason) => resets.push({ sample, reason }));
  let child;
  try {
    const release = source.retain();
    await new Promise(resolve => setTimeout(resolve, 10)); child = source.child;
    expect(child).not.toBeNull();
    const exited = new Promise(resolve => child.once("close", resolve));
    const deadline = Date.now() + 5000;
    while (source.status === "starting" && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    expect(source.status).toBe("unavailable");
    expect(source.lastError).toContain("InvalidPressureSource");
    expect(resets).toEqual([{ sample: null, reason: "unavailable" }]);
    const releaseOther = source.retain();
    expect(source.child).toBeNull();
    releaseOther(); release();
    await exited;
  } finally {
    source.close();
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once("close", resolve)); child.kill(); await exited;
    }
  }
}, 10000);
