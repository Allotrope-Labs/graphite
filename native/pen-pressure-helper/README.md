# Live pen pressure and optional HID diagnostics (Windows)

The helper observes standard digitizer pressure reports through Windows Raw Input
and sends JSON Lines on stdout. It reads the HID descriptor's logical pressure
range, so a force change does not require a `pointermove` event in Electron.
`Program.cs` and `Lifetime.cs` are distributed as readable source inside `main.js`,
compiled when needed by Windows PowerShell's `Add-Type`, and run in that process.

## Platform selection

The manifest sets `isDesktopOnly: true`. During plugin load, Graphite checks
Obsidian's `Platform` host flags. Only a Windows desktop host can create the
native pressure source; macOS and Linux retain standard Pointer Events. The
source launcher additionally checks `process.platform === "win32"` before reading
the source or environment, resolving paths, or preparing a host command. A mobile
host flag also prevents source creation, including in contradictory host flags.

Neither loading the plugin nor opening a drawing on macOS/Linux runs PowerShell
or compiles C#. Platform isolation, document creation and the Pointer Events
pressure-menu path are covered by automated tests. These are not physical macOS
or Linux pen tests.

## Source distribution and runtime compilation

In Graphite settings, **Оборудование → Давление пера** selects Pointer Events
(the default), Automatic or Windows native. Automatic also uses Pointer Events.
Selecting **Windows Native** enables Raw Input pressure. Recommendations leave the source unchanged.
Only focused consumer windows request startup. Raw Input can deliver background reports while registered;
the JS bridge rejects samples without focus and stops the process after 150 ms without a focused consumer.
Refocusing schedules a fresh compilation if stopped. Switching quickly between consumer windows reuses the process. Source
changes wait for idle input. The window shows the selected and last actual source, helper status,
and a reconnect action. If native input is unavailable, Pointer Events remain active.

Separately, **Управление → Диагностика → Диагностика Windows Native** allows
an active input trace to retain the helper and observe independent HID switches.
Selecting a tablet profile, enabling this permission or opening the capability
pad does not start the helper. Stopping the trace releases its subscription.
Switch reports do not trigger canvas actions. See the [hardware protocol](../../docs/TABLET-ACCEPTANCE.md).

`bun run build` includes both complete C# files at the top of `main.js` in multiline
`String.raw` literals. Both JavaScript bundles are emitted without minification.
No prebuilt executable is required for bundling, and no binary is included in the
pressure helper's runtime payload. The usual three plugin installation files
(`main.js`, `manifest.json`, `styles.css`) contain everything this pressure adapter
needs.

When the first native canvas, native Pie test pad or opted-in trace needs the helper on Windows:

1. Graphite queues startup with `requestIdleCallback`, with a 1-second scheduling
   timeout. A deferred timer is used if idle callbacks are unavailable. Loading
   the plugin alone does not queue or start the helper. The queued task is shared
   by every open surface, and closing the last surface or unloading the plugin
   cancels it. An obsolete callback cannot create a late process.
2. In that callback Graphite starts the absolute system
   `System32/WindowsPowerShell/v1.0/powershell.exe` with `-NoLogo`, `-NoProfile`,
   `-NonInteractive`, `-STA` and the readable `HOST_COMMAND` from
   `src/pen-pressure-helper.js`.
3. Stdin receives the owning renderer PID, then two blocks containing a decimal
   line count followed by that many lines of original UTF-8 C# (`Lifetime.cs`,
   then `Program.cs`). Stdin stays open after the sources are sent.
4. Before either compilation, the host opens the owner's process handle and starts
   an independent runspace waiting on that handle. It also installs a Windows Job
   Object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`. Three Win32 imports declared
   with `Reflection.Emit` establish the job without needing a bootstrap compiler;
   the job therefore covers descendants of both `Add-Type` calls.
5. The fixed PowerShell command compiles `Lifetime.cs`, starts its independent
   stdin-EOF monitor, then compiles `Program.cs` with
   `Add-Type -TypeDefinition ... -Language CSharp -ReferencedAssemblies System.Windows.Forms`.
   Source text is compiler input, not interpolated PowerShell code.
6. PowerShell calls the public `[PenPressureWindow]::Run()` entry point. Raw Input
   device discovery emits `ready`, then pressure reports start arriving.

The child process performs compilation without blocking Obsidian's renderer.
Standard DOM input remains available throughout. The .NET Framework compiler may
use the operating system's temporary directory for compiler intermediates;
`Add-Type` normally deletes them after compilation; forced termination can
interrupt that cleanup. No helper executable is
installed or cached, and no source or output file is written into the plugin
directory. There is no download, dependency installation, elevation or execution
policy bypass.

All native-enabled canvases, the Pie test pad and HID traces share one helper process and one pair of
compilations. Closing the last consumer or selecting Pointer Events stops that process. Opening a surface later
starts a new process and recompiles; there is no persistent binary cache. The
settings pad displays queued startup, compilation, discovered devices, received reports
and failures under its test area.

## Failure handling

The DOM listener remains active during startup. A process/stdio error, compiler
error, exit or missing `ready` within 5 seconds of spawning disables native input while the
current surfaces remain open. Diagnostic output includes the bounded stderr tail
so compiler errors are visible. Additional surfaces do not repeatedly retry a
blocked compiler; closing every surface permits a later retry.

If native input fails during a press, Graphite clears its cached force and
pending hold/charge while retaining the DOM pen contact and capture listeners.
The next DOM pressure packet can start another hold without a pen lift. A hold
already driven by DOM pressure is not cancelled by a failed compiler startup.
Pen lift, blur, device removal and cancellation still end the contact.

Fallback cannot supply stationary-pressure reports that Obsidian/the driver
does not deliver through Pointer Events.

## System requirements

The native adapter targets current desktop Obsidian on Windows 10/11 with the
system Windows PowerShell and .NET Framework C# compiler. A separate .NET SDK,
PowerShell download or developer tool installation is not required on an ordinary
Windows installation. If host policy disables PowerShell or `Add-Type`, Graphite
keeps standard input and reports the failure. Windows on ARM and other tablet
brands/models have not been physically verified.

The message-only window does not take focus, use exclusive input registration or
change tablet-driver settings. Only an active DOM pen contact subscribes to
native force. Pointer capture, menu position and drift guards use DOM coordinates;
the helper does not send coordinates. Mouse input retains the pad's simulated
pressure mode.

## Development

`bun run build` reads both C# sources directly and works without compiling a binary
first. For an optional standalone developer probe, run in Windows PowerShell:

```powershell
& .\native\pen-pressure-helper\build.ps1
& .\native\pen-pressure-helper\PenPressureHelper.exe --list
```

That developer-only executable is ignored by Git and is not used by the plugin.

## Protocol and lifecycle

- `{"type":"compiling"}`: the lifetime monitor is active; Raw Input compilation follows.
- `{"type":"ready","devices":3}`: discovery completed and the helper is listening.
  Devices can also be discovered after hot-plugging.
- `pressure` and `buttons` carry `device`, a per-device increasing `sequence`,
  `time` (Unix ms), `report` (report ID), `link` (link collection) and a
  `capabilities` bitmask. Bits 1, 2, 4, 8, 16 and 32 describe `inRange`, `tip`,
  `barrel1`, `barrel2`, `inverted` and `eraser`, respectively; bit 64 denotes
  pressure. Each switch is `true`, `false` or `null`. An absent or unreadable
  switch is unknown, never a release. Pressure packets include `pressure`, `min`
  and `max`; button-only reports have `pressure: null` and do not update force.
- `{"type":"reset","devices":2}`: a device count change clears the current
  contact and sequence tracking. A replacement device may start at sequence 1.

The JS source normalizes `(pressure - min) / (max - min)`, rejects malformed
reports, repeated or out-of-order sequences and ages outside −50…250 ms. The
pressure consumer tracks `device:report:link` and combines barrel and eraser
flags for compatibility. The trace keeps the switches separate and replaces
device handles with session-local numbers. Fresh native force outranks
delayed DOM pressure; movement still enforces drift limits. No pen reports are
written to disk.

Queued work and running processes are also cancelled on `pagehide`, `unload`,
Node's process `exit`, Obsidian Component cleanup and plugin `onunload`. Native
cleanup runs before other plugin components; their errors cannot skip it.
Shutdown removes the child reference before notifications, closes its streams
and terminates the process. Old child packets and late scheduling callbacks are
ignored after cancellation.

If JavaScript cleanup cannot run, the owner's process handle still signals exit;
the helper exits independently even while reading source or compiling. The held
handle avoids a PID-reuse race. After source upload and lifetime compilation,
stdin EOF also calls `Environment.Exit` on a background thread, independent of
the WinForms message loop. Terminating the host closes its only, non-inherited
job handle and terminates its descendants. If lifetime protection cannot be
established, the host exits before starting Raw Input.

## Verification

Automated checks cover fragmented JSON Lines, normalization, stale packets,
contact isolation, shared lifecycle, idle/timer cancellation, browser timer
receivers, native/DOM priority, DOM-to-native handoff in an existing contact,
fallback and settings diagnostics. Windows integration tests install only the
three standard plugin files, compare both transmitted sources, run real
`Add-Type`, wait for `ready` and check normal compiler temporary-file cleanup.
An intentionally delayed compiler confirms event-loop progress and cancellation
without a late `ready`. Disposable owner processes cover normal exit and abrupt
loss before upload, before either compilation and after readiness. Additional
tests verify independent stdin EOF, owner exit with stdin still open, failed job
setup, invalid C# and descendant termination before either compilation. These
tests use their own processes; they do not terminate Obsidian or a tablet driver.

Physical checks for the current build:

1. Re-enable Graphite in Obsidian.
2. Select **Windows native** under **Оборудование**,
   open **Pie-Menu**, and wait for **Windows Raw Input** readiness.
3. Keep the pen tip stationary while varying force. The value should update with
   the native-input label; exceeding the threshold should open the menu after
   the configured hold. Reducing force before completion must cancel it.
4. Repeat on a canvas, including pen lift, movement past the drift limit, blur
   and closing/reopening the final surface.

The automated host/compiler tests do not reproduce the physical pen → Obsidian
renderer path.
