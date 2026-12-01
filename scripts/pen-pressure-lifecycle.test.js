const { test, expect } = require("bun:test");
const fs = require("fs"), path = require("path"), { spawn } = require("child_process");
const { NativePenPressureSource } = require("../src/native-pen-pressure");
const { getPenPressureHelperLaunch } = require("../src/pen-pressure-helper");
const directory = path.join(__dirname, "../native/pen-pressure-helper");
const sources = Object.fromEntries([["source", "Program.cs"], ["lifetimeSource", "Lifetime.cs"]]
  .map(([key, file]) => [key, fs.readFileSync(path.join(directory, file), "utf8")]));
const windowsTest = test.skipIf(process.platform !== "win32");
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === "ESRCH") return false; throw error; }
}

async function until(predicate, label, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`Timed out: ${label}`);
    await pause(10);
  }
}

function observe(child) {
  const state = { child, packets: [], stderr: "", error: null, closed: false, code: null };
  let buffer = "";
  child.stdout?.on("data", data => {
    buffer += data;
    let end;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      try { state.packets.push(JSON.parse(line)); } catch {}
    }
  });
  child.stderr?.on("data", data => { state.stderr += data; });
  child.stdin?.on("error", () => {});
  child.on("error", error => { state.error = error; });
  child.on("close", code => { state.closed = true; state.code = code; });
  state.wait = type => until(() => {
    if (state.error) throw state.error;
    if (state.closed && !state.packets.some(packet => packet.type === type)) throw new Error(`Helper exited before ${type}: ${state.stderr}`);
    return state.packets.some(packet => packet.type === type);
  }, `${type} packet`);
  return state;
}

function helper(options = {}, transform = command => command) {
  const launch = getPenPressureHelperLaunch({ ...sources, ...options });
  launch.args[5] = transform(launch.args[5]);
  const state = observe(spawn(launch.file, launch.args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }));
  state.child.stdin.write(launch.input);
  return state;
}

async function cleanup(...pids) {
  for (const pid of pids.filter(Number.isSafeInteger)) if (alive(pid)) {
    process.kill(pid, "SIGKILL");
    await until(() => !alive(pid), `test process ${pid} cleanup`);
  }
}

windowsTest("real helper exits when the last surface closes or source unloads, including during startup", async () => {
  for (const stage of ["starting", "ready"]) for (const action of ["release", "unload"]) {
    const source = new NativePenPressureSource({ platform: "win32", launch: () => getPenPressureHelperLaunch(sources) });
    let child;
    try {
      const release = source.retain();
      await until(() => source.child || source.status === "unavailable", "asynchronous helper spawn");
      child = source.child;
      expect(child).not.toBeNull();
      const state = observe(child);
      if (stage === "ready") await state.wait("ready");
      if (action === "release") release(); else source.close();
      expect(source.child).toBeNull();
      await until(() => state.closed && !alive(child.pid), `${stage}/${action} helper exit`);
      expect(alive(child.pid)).toBe(false);
      expect(source.shutdownHandlers).toHaveLength(0);
    } finally { source.close(); await cleanup(child?.pid); }
  }
}, 15000);

windowsTest("stdin EOF exits the native host without a renderer callback", async () => {
  const state = helper();
  try {
    await state.wait("ready");
    state.child.stdin.end();
    await until(() => state.closed && !alive(state.child.pid), "independent EOF exit");
    expect(state.code).toBe(0);
  } finally { await cleanup(state.child.pid); }
}, 10000);

windowsTest("lifetime protection and compiler errors exit the host without waiting for the living owner", async () => {
  for (const [options, transform, diagnostic] of [
    [{}, command => command.replace("$jobPointer = $jobApi::CreateJobObjectW([IntPtr]::Zero, $null)", "$jobPointer = [IntPtr]::Zero"), "lifetime job"],
    [{ lifetimeSource: "public class InvalidLifetime { this is not CSharp; }" }, undefined, "InvalidLifetime"],
    [{ source: "public class InvalidInput { this is not CSharp; }" }, undefined, "InvalidInput"]
  ]) {
    const state = helper(options, transform);
    try {
      await until(() => state.closed && !alive(state.child.pid), `failed host exit (${diagnostic})`);
      expect(state.code).toBe(1); expect(state.stderr).toContain(diagnostic);
      expect(state.packets.some(packet => packet.type === "ready")).toBe(false);
    } finally { await cleanup(state.child.pid); }
  }
}, 15000);

windowsTest("deliberately slow Add-Type does not block the event loop and unload cancels it without a late ready", async () => {
  const source = new NativePenPressureSource({ platform: "win32", launch: () => {
    const launch = getPenPressureHelperLaunch(sources);
    launch.args[5] = launch.args[5].replace("Add-Type -TypeDefinition $source", "Start-Sleep -Seconds 30; Add-Type -TypeDefinition $source");
    return launch;
  } });
  let child;
  try {
    source.retain();
    expect(source.status).toBe("queued"); expect(source.child).toBeNull();
    await until(() => source.child || source.status === "unavailable", "deferred slow compiler spawn");
    child = source.child; expect(child).not.toBeNull();
    const state = observe(child);
    await state.wait("compiling");
    let ticks = 0;
    for (let i = 0; i < 5; i++) { await pause(10); ticks++; }
    expect(ticks).toBe(5); expect(source.status).toBe("starting");
    expect(state.packets.some(packet => packet.type === "ready")).toBe(false);
    source.close();
    await until(() => state.closed && !alive(child.pid), "slow compiler cancellation");
    await pause(50);
    expect(source.closed).toBe(true); expect(source.child).toBeNull(); expect(source.pendingStart).toBeNull();
    expect(state.packets.some(packet => packet.type === "ready")).toBe(false);
  } finally { source.close(); await cleanup(child?.pid); }
}, 10000);

windowsTest("parent process death terminates the helper even while stdin is still open", async () => {
  const owner = spawn(process.execPath, ["-e", "setInterval(() => {}, 10000)"], { windowsHide: true, stdio: "ignore" });
  let state;
  try {
    state = helper({ ownerPid: owner.pid });
    await state.wait("ready");
    expect(state.child.stdin.destroyed).toBe(false);
    owner.kill("SIGKILL");
    await until(() => state.closed && !alive(state.child.pid), "owner-handle exit");
    expect(state.code).toBe(0);
  } finally { await cleanup(state?.child.pid, owner.pid); }
}, 10000);

windowsTest("abrupt renderer loss leaves no helper before upload, during either compile stage, or after ready", async () => {
  for (const mode of ["partial", "bootstrap", "compiling", "ready"]) {
    const owner = observe(spawn(process.execPath, [path.join(__dirname, "pen-pressure-owner.js"), mode], {
      windowsHide: true, stdio: ["ignore", "pipe", "pipe"]
    }));
    let pid;
    try {
      await owner.wait("spawned");
      pid = owner.packets.find(packet => packet.type === "spawned").pid;
      if (mode !== "partial") await owner.wait(mode);
      const stopped = performance.now();
      owner.child.kill("SIGKILL");
      await until(() => !alive(pid), `${mode} orphan exit`);
      expect(alive(pid)).toBe(false);
      console.log(`Graphite ${mode} owner-crash cleanup: ${Math.round(performance.now() - stopped)} ms`);
    } finally { await cleanup(pid, owner.child.pid); }
  }
}, 20000);

windowsTest("normal owner-process exit leaves no helper without calling source.close", async () => {
  const owner = observe(spawn(process.execPath, [path.join(__dirname, "pen-pressure-owner.js"), "exit"], {
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"]
  }));
  let pid;
  try {
    await owner.wait("spawned"); pid = owner.packets.find(packet => packet.type === "spawned").pid;
    await until(() => owner.closed && !alive(pid), "normal owner exit cleanup");
    expect(owner.code).toBe(0); expect(alive(pid)).toBe(false);
  } finally { await cleanup(pid, owner.child.pid); }
}, 10000);

for (const stage of ["lifetimeSource", "source"]) windowsTest(`the lifetime job protects descendants before compiling ${stage}`, async () => {
  const target = `Add-Type -TypeDefinition $${stage}`;
  const state = helper({}, command => command.replace(target, `
  $descendant = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList @('-NoLogo', '-NoProfile', '-NonInteractive', '-Command', 'Start-Sleep -Seconds 30') -WindowStyle Hidden -PassThru
  [Console]::WriteLine('{"type":"descendant","pid":' + $descendant.Id + '}')
  Start-Sleep -Seconds 30
  ${target}`));
  let descendant;
  try {
    await state.wait("descendant");
    descendant = state.packets.find(packet => packet.type === "descendant").pid;
    expect(alive(descendant)).toBe(true);
    state.child.kill("SIGKILL");
    await until(() => !alive(state.child.pid) && !alive(descendant), "job process-tree exit");
    expect(alive(descendant)).toBe(false);
  } finally { await cleanup(state.child.pid, descendant); }
}, 10000);
