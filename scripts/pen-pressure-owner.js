// Isolated owner for lifecycle integration tests. Killing this process simulates
// losing Obsidian's renderer without running its JavaScript cleanup callbacks.
const fs = require("fs"), path = require("path"), { spawn } = require("child_process");
const { getPenPressureHelperLaunch } = require("../src/pen-pressure-helper");
const directory = path.join(__dirname, "../native/pen-pressure-helper");
const mode = process.argv[2];
const launch = getPenPressureHelperLaunch({
  source: fs.readFileSync(path.join(directory, "Program.cs"), "utf8"),
  lifetimeSource: fs.readFileSync(path.join(directory, "Lifetime.cs"), "utf8")
});
if (mode === "bootstrap") launch.args[5] = launch.args[5].replace(
  "Add-Type -TypeDefinition $lifetimeSource", "[Console]::WriteLine('{\"type\":\"bootstrap\"}'); Start-Sleep -Seconds 30; Add-Type -TypeDefinition $lifetimeSource");
if (mode === "compiling") launch.args[5] = launch.args[5].replace(
  "Add-Type -TypeDefinition $source", "Start-Sleep -Seconds 30; Add-Type -TypeDefinition $source");
const child = spawn(launch.file, launch.args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
child.stdin.on("error", () => {});
child.stdout.on("data", data => process.stdout.write(data));
child.stderr.on("data", data => process.stderr.write(data));
child.on("error", error => { process.stderr.write(error.stack); process.exit(1); });
process.stdout.write(JSON.stringify({ type: "spawned", pid: child.pid }) + "\n");
child.stdin.write(mode === "partial" ? `${process.pid}\n1\n` : launch.input);
if (mode === "exit") {
  child.stdout.once("data", () => process.exit(0));
}
