# Graphite · Reviewer Notes and security disclosure

[English](../../README.md) · [Русский](../../README.ru.md) · [Private reporting](../SECURITY.md) · [Build](../../scripts/build.js)

This maintainer disclosure covers [Graphite 1.1.0](../RELEASE-1.1.0.md) for desktop. It is not an independent audit or Obsidian approval. The minimum version in the manifest is 1.5.0. A declared minimum is not a compatibility test of every private interface. The installed ID is `graphite`.

## What runs when

| Trigger | Work and data involved | Where to inspect |
| --- | --- | --- |
| Enable plugin | Load preferences, local setup state and symbol templates. Register `.gph` and `.graphite`, file menus, commands, settings and view handlers. Probe storage capabilities. By default the index and adapters start when the workspace layout is ready. Recovery checks also wait for layout. No drawing needs to be open for indexing. | [Plugin lifecycle](../../src/main.js), [integration startup](../../src/integrations.js), [vault index](../../src/obsidian-tags/vault-index.js) |
| Open or edit a drawing | Load vectors and metadata, render visible ink and referenced notes, schedule previews and writes. Multiple views coordinate access; local changes may need separate recovery after an external edit. | [Storage sessions](../../src/storage/session.js), [format guide](../format/README.md) |
| Change a link target or rename a file | Resolve links against vault metadata. Updating references can write **other** Graphite drawings. A web address is stored in the drawing and may be present in copies. | [Reference updater](../../src/obsidian-files/reference-updater.js), [file links](../../engine/file-links.js) |
| Open a website or support destination | Explicit action opens an external address. The destination receives the browser request. Saving a URL does not fetch the page or insert a Graph node. | [Splash destinations](../../src/splash/catalog.js), [link guide](../FILE_LINKS.md) |
| Request diagnostics, export or copying | A trace is gathered in memory. The report is shown locally. Explicit copy sends text to the system clipboard. Explicit export creates output requested by the user. | [Trace](../../src/input-diagnostics.js), [offline tool](../../tools/graphite.py) |

## Optional network access

Graphite has no account, telemetry pipeline, ad client, remote model or mandatory backend. **Network settings → Allow network access** controls one per-vault preference (`onlineContentEnabled`, default `false`). [Both setup buttons](../../src/onboarding/draft.js) respect explicit choices and otherwise preserve saved settings, including on replay. [Changes take effect after a successful save](../../src/settings/apply.js). An already enabled vault checks for updates at plugin startup without waiting for a drawing to open.

The [resource loader](../../src/content/resource.js) makes HTTPS GET requests to fixed paths under the [configured origins](../../resources/cdn.json):

1. Cloudflare Pages: `https://graphite-resources-dgk.pages.dev`
2. GitHub Raw fallback: `https://raw.githubusercontent.com/DM-13-Prod/Graphite-Resources/main`

| Path appended to either base | Response limit | Accepted content and use |
| --- | ---: | --- |
| `/data/news.json` | 256 KiB | [News and release text](../../src/content/news.js). A user action can open release details, a known settings category or a validated HTTPS link. |
| `/data/funding.json` | 16 KiB | [Aggregate USD totals and goals](../../src/content/funding.js) for three tracks. [About](../../src/settings/about-funding.js) draws the chart locally. |
| `/data/founders.json` | 2 MiB | [Validated Compact GRPH ink](../../src/content/founders.js) for the read-only [Hall of Fame layer](../../src/onboarding/founders.js). No replacement drawing is fetched. |

**Request data.** The loader omits credentials and the referrer and rejects redirects. Requests have no body. Graphite adds no vault content, local paths or device identifiers. Each contacted service sees ordinary request metadata, including the IP address. HTTP cache revalidation is allowed. Drawing contents cannot select a feed endpoint.

**Timing and failure.** With access enabled, all three feeds are checked at every plugin startup regardless of cache age. News and funding are then checked every 6 hours and the Hall of Fame every 24 hours. An unsuccessful request or an invalid, older or conflicting revision triggers the fallback for that feed only. Each attempt has a 15-second timeout. If both sources fail, Graphite retries that feed once after 60 seconds, then returns to the normal interval. Disabling access cancels pending requests and timers without clearing the cache.

**Local copies.** On startup, each feed uses the newest valid bundled or saved revision, even when access is off. The [vault-local cache](../../src/settings/storage.js) uses `graphite:<feed>:v1` for `news`, `funding` and `founders`. Missing keys can be imported from the previous ID in the same vault. If persistence fails, the update remains in memory. Opening another view or **About** does not start a second check. The artwork, licences and notices are embedded in `main.js`.

**Other traffic.** Support links in the start screen, About and the manifest are voluntary. A browser handles external destinations after activation. BRAT, sync clients, other plugins and assets loaded by Obsidian's Markdown renderer have separate network policies.

The [tutorial](../../src/onboarding/tutorial-files.js) comes from `main.js`. An unanswered offer persists across restarts. Accepting it can only create a new file or open a recognised copy. Replacement requires a separate [Guides & setup confirmation](../../src/settings/guides.js) showing the path and warning about edits. Graphite checks the marker, version, file contents and open editors, and prepares a recovery copy before replacement. The disabled auto-update row makes no requests, including when a legacy preference is true.

**Documentation only.** The two READMEs load an animated WebP or a reduced-motion still from [Graphite-Resources](https://github.com/DM-13-Prod/Graphite-Resources). The [funding workflow](../../.github/workflows/update-banner.yml) separately keeps a local copy. Its [importer](../../resources/funding/sync_funding.py) reads one public revision, validates the aggregate USD totals and verifies the image pair against the snapshot's SHA-256 before updating the local files and README cache keys. It executes no public repository code. The public workflow has no write access to Graphite and the snapshot contains no donor records.

## File boundaries and recovery

1. **Vault and device settings.** Preferences and calibration may be in the plugin's `data.json`. [Device storage](../../src/settings/storage.js) uses Obsidian's local storage helpers or a vault-scoped localStorage fallback. The vault-root digest scopes a key; it does not encrypt data. A per-vault setup draft can survive a restart. A manual install can include `default_templates.json`; on absence or load failure the bundle provides defaults.
2. **Desktop reads.** The local path is enabled when the adapter constructor matches Obsidian's built-in `FileSystemAdapter`. This is an adapter check, **not a separate user permission or a GRPH-only setting**. [Source reads](../../src/storage/source.js) resolve the vault file through `getFullPath`, open it read-only, check bounds and recheck the descriptor, pathname revision and adapter before closing in `finally`. Revision hashing for files of at least 1 MiB can read 512 KiB chunks. Custom adapters use vault bytes. This optimisation is for vault content, not a general outside-vault scan. The desktop plugin runs with the host user's privileges; these checks are not an OS sandbox.
3. **Durable copies.** Batch conversion compares the planned source and output with the current revision, verifies a backup before replacement, and checks the result. Journal entries and backups live under `<vault.configDir>/graphite-recovery/`. Without the configuration directory Graphite cannot prepare a backup. Disabling reminders does not remove copies. Restore beside the source first. Keep a separate vault backup, including linked Markdown. Local settings, clipboard managers, sync and backups may outlive plugin removal.
4. **Disclosure on sharing.** A hidden comment, an unrevealed flashcard or a collapsed embed is a presentation choice. Reserved ink, targets, tags, device samples and private answers may still be in a drawing, JSON export or backup. Neither encoding is encryption. See [GRPH 2.0](../format/grph-2.0.md) for precision, revision and compatibility constraints.

## Workers

One install bundle is not one running worker. [Bun's build script](../../scripts/build.js) emits `engine-worker.js`, embeds its source in `main.js` and independently embeds the browser tile worker. The standard three files require no worker download. The standalone engine artifact also supports local tools. Worker count depends on active views, available browser features and queued jobs.

| Owner | Isolation and failure handling |
| --- | --- |
| [Background engine](../../engine/background.js) | A view requests compilation and recognition previews from a persistent worker. Results are associated with the submitted state; cancellation and closure invalidate outstanding work. The browser path uses a local Blob URL, revoked on response, failure or termination. Node-based tools can use `worker_threads`. Worker loss and retry are separate from the Windows pressure process. |
| [Storage codec](../../src/storage/codec.js) | Serial queue per vault, separate worker instance. Checks response identity and revision, rejects stale replies and handles cancellation by stopping its worker. Probe timeout is 6 seconds; regular jobs time out after 120 seconds. Failure can make a storage operation unavailable; it does not justify silently changing file format. |
| [Ink tiles](../../src/ink-tiles.js) | A capable view can use a browser worker with OffscreenCanvas and ImageBitmap. It rasterises disposable tiles, not the document of record. Without this path the view can render vector ink. The Blob URL is revoked after construction. Closing the view releases rendering resources. |
| Indexing and previews | The built-in desktop adapter can provide a worker factory to local read jobs. These jobs may run without an active drawing. They share the engine code, not necessarily its live instance. |

On Windows, the [canvas cursor](../../src/canvas-cursor.js) can read Electron’s `screen.getCursorScreenPoint()` for up to 550 ms after the pen leaves tablet range in a focused window. This keeps the cursor moving while mouse events are delayed. The coordinates are used only for display. This works independently of the pressure source and does not start the native helper.

## Windows Native: separate process, distinct consent paths

**Why this exists.** A driver can change force without moving the pen. Chromium may then deliver no new `pointermove`. In Pointer Events and Automatic modes, [Intent Hold](../../src/pie-menu.js) can recognize a stationary hold when the first readings stop. It adjusts only the menu threshold, leaves ink pressure intact and starts no helper. Selecting Windows Native disables this compensation, including during fallback. Raw Input supplies independent pressure samples. DOM events remain authoritative for position, contact and capture. This path is limited to desktop Windows. It does not install a driver, request administrator rights or change system policy.

| User choice | Result |
| --- | --- |
| Factory profile, Automatic or Pointer Events | Standard DOM pressure. Enabling the plugin or selecting a tablet brand alone does not start the helper. |
| Finish with recommended settings | The [setup UI](../../src/settings/setup-host.js) recommends Native on Windows. The [draft](../../src/onboarding/draft.js) commits only explicit source choices. Existing device preferences are retained on replay. |
| Windows Native in settings | A drawing or the native Pie test pad can acquire a subscription. To opt out, stop any native trace and switch back to Pointer Events. Source changes wait for idle input. |
| Native diagnostics permission **and** active input trace | Separate acquisition path, possible even when the drawing uses Pointer Events. Permission alone does not start a process. Stopping the trace releases its subscription. HID switch reports are diagnostic, not canvas commands. |
| macOS, Linux or a mobile host | No Windows helper creation, PowerShell launch or local C# compilation. Mobile installation is not supported. |

### From first subscription to shutdown

1. [Native source](../../src/native-pen-pressure.js) checks platform flags and retains consumers. The first schedules an idle callback with a one-second scheduling timeout or a deferred timer. Last release cancels pending startup. This timer is distinct from the readiness deadline.
2. [Launcher](../../src/pen-pressure-helper.js) checks `win32` and resolves system `System32\WindowsPowerShell\v1.0\powershell.exe`. It starts a hidden child with `-NoLogo -NoProfile -NonInteractive -STA -Command`, a fixed host command and private pipes. It does not interpolate a note, URL or user-entered script into the command. No network bootstrap, downloaded executable, elevation, execution-policy override or service is required.
3. Stdin carries the owner PID and line-count-prefixed UTF-8 sources: [Lifetime.cs](../../native/pen-pressure-helper/Lifetime.cs), then [Program.cs](../../native/pen-pressure-helper/Program.cs). Both are readable in `main.js`. The host watches the renderer's process handle and establishes a kill-on-close Windows Job Object before compilation. `Add-Type` compiles the lifetime monitor, which watches stdin EOF, then the Windows Forms input code. The system compiler may spawn locally and write intermediates to `%TEMP%`. Normal cleanup can be interrupted by forced termination. Graphite installs no cached helper binary.
4. A message-only window registers digitizer usage page 13 using `PAGEONLY` and `INPUTSINK`. **Reports can arrive when Obsidian is unfocused.** Device filtering and DOM contact checks do not change the OS registration scope. The helper sends local JSON Lines for readiness, reset and samples: device identity, timing, pressure/range and supported switch states. It does not send screen coordinates. An active diagnostic trace can separately include DOM coordinates. Closing an Obsidian tab is not equivalent to stopping all subscriptions if another tab, pad or trace remains.
5. Missing `ready` within five seconds of spawn, blocked compilation, stream errors or child exit leave DOM input available. Cached native pressure and pending native holds are cleared. Fallback cannot recover samples the driver never sends to Chromium. A bounded diagnostic error tail may contain local details. The adapter avoids repeatedly launching a failing compiler for the same open surfaces.
6. A consumer window must have focus for startup. During focus loss Windows may still deliver reports; the JS source discards samples without a focused consumer. After a 150 ms window handoff grace period it stops the process. Refocusing restarts a stopped helper if still requested. Last release, plugin unload or owner exit ends the session. Normal shutdown closes stdin and tears down the child and streams; owner watch, EOF and the Job Object cover different interruption points. A future session recompiles the sources. [Detailed lifecycle and hardware checks](../../native/pen-pressure-helper/README.md).

**Review rationale.** Bundling readable source makes the exact input to the system compiler inspectable in the same release as the plugin. It avoids distributing opaque native code or fetching executable content. A blocked compiler is respected, not worked around. Local compilation is still code execution with the user's privileges. These design choices explain the path; they do not certify compliance with every workplace policy or imply acceptance by Obsidian's community reviewers.

### Diagnostics: what a report contains

The palette labels these commands **Debug: Test pen buttons (15 seconds)** and **Debug: Record a detailed input trace (15 seconds)**. They require an open drawing. Repeat the command to stop early or wait 15 seconds. The trace uses document/window listeners for input and blur; keyboard capture is filtered to mapped controls. Expect timestamps, pointer IDs, coordinates, pressure, button states, gesture ownership, capture state, profile, zoom, platform and version data. Native devices receive session-local numbers in the trace. Stopping removes listeners, timers and native subscriptions. The copy button writes the report to the OS clipboard; there is no automatic upload. Review it before sharing. The separate built-in symbol recorder is a development command, not required for ordinary calibration.

## Private Obsidian interfaces

**Advanced**, immediately before **Storage & transfer**, exposes six per-vault [options](../../src/settings/integrations.js). Native graph, Native search, Backlinks, Breadcrumbs compatibility and Isolated query matching apply on save. Defer integrations applies on the next plugin load. All six default to on in the full build. Switching off Backlinks also uses local graph edges. Neither that switch nor a change of compatibility mode interrupts the queue of pending reference updates.

| Integration | Why it touches internals | Lifecycle and compatibility limit |
| --- | --- | --- |
| [Breadcrumbs 3.6.x](../../src/obsidian-graph/legacy-breadcrumbs.js) | Reads the installed manifest version. This version counts every resolved source as Markdown, so Graphite skips queueing drawings and resolves their graph edges locally. | Optional in Advanced. Other plugins may miss outgoing drawing edges. Neither the loader nor the shared link map is wrapped. |
| [Global and local Graph](../../src/obsidian-graph/native-graph-adapter.js) | Watches view creation and lifecycle, hooks supported engine `setQuery`/`render` and renderer `setData`/`destroy` to add drawing nodes and decorate them. The graph icon is independent of the README mark. | Checks method availability. Releasing the engine closes decorators and reverses wrappers. Unsupported Graph versions may omit drawing nodes. |
| [Backlinks](../../src/obsidian-files/backlinks-adapter.js) and [reference updates](../../src/obsidian-files/reference-updater.js) | Watches backlink views and extends `recomputeBacklink` with source previews. Reference maintenance tracks resolved and unresolved paths and listens for renames. | Restores the backlink factory and owned methods, removes listeners and clears adapter state. Previews are supplementary; preserve drawings even if the host view changes. |
| [Native tags](../../src/obsidian-tags/native-bridge.js) and [Search](../../src/obsidian-tags/native-search.js) | Extends cache queries, signals `changed` and debounces `finished`. Search and Graph optionally adapt individual query instances. | Query hooks are released on replacement or teardown. Search can be disabled independently of the tag index. |

These are in-process compatibility hooks, not a stable public extension contract. A later plugin can replace a wrapped method; restoration is conditional where ownership is checked. Verify interoperability with actual enabled plugins rather than assuming every stacking order is equivalent.

## Build profiles

Use Bun **1.3.14** as pinned in `package.json`. The [profile definitions](../../scripts/profiles.js) exclude disabled modules before Bun follows their imports. The [build](../../scripts/build.js) checks bundle markers, notices, the manifest and package versions. The profile name and flags are in the `// Graphite profile:` line of `main.js`.

| Command | Output | Content |
| --- | --- | --- |
| `bun run build` or `bun run build:release` | Repository root | `full`: the main desktop build, including optional network access, Windows Native, support, Welcome, the Hall of Fame, integrations and developer commands. |
| `bun run build:community` | `dist/community/` | `community`: Pointer Events, personal calibration, Welcome, optional news and Hall of Fame. Only the manifest carries the support link. The separate [Community notes](../../editions/community/docs/reviewer-notes/README.md) use paths relative to the exported repository. |
| `bun run build:offline` | `dist/offline/` | Bundled news and funding data, support UI, Native, Welcome and integrations. Omits the feed loader, network controls and remote Hall of Fame layer. External links can still open in a browser. |
| `bun run build:minimal` | `dist/minimal/` | Also omits Native, funding UI and manifest link, tutorial installer and asset, developer commands and native Graph, Search, Backlinks, tag and Breadcrumbs adapters. Keeps the internal index and rename support. |

Offline and minimal are test profiles with Full’s `graphite` ID. Community uses `graphite-community` (desktop 1.5.3+) and filters the Full-only stylesheet sections. Only one edition can own the drawing views and extensions in a vault. See [Dual Edition verification and release preparation](../DUAL-EDITION.md) for the activation guard and offline settings and hotkey transfer.

## Reproduce the checks

Use a **disposable clone**, not the plugin folder of a working vault. The test suite generates pen input and drawings locally. It also uses licensed Detexify and Hershey fixtures. No live vault is needed.

```sh
bun install --frozen-lockfile
bun run build
bun run check:build
bun run lint
bun run lint:community
bun run test:setup
bun run test:profiles
bun run test
bun scripts/runtime-smoke.js
python -B -m unittest discover -s tools
```

`check:build` rebuilds in memory and compares both full bundles byte for byte. Run it before `build` to check a committed checkout for stale bundles. `test:profiles` builds both test profiles and loads each in a VM with saved full-build preferences. It checks adapter registration, settings search, device preference writes and the absence of feed requests. `lint` reports errors only; `lint:community` includes warnings from the [local configuration](../../eslint.config.mjs) based on `eslint-plugin-obsidianmd`. Neither runs the Community Directory submission scanner. The desktop feed loader uses streaming `fetch` to bound response sizes, reject redirects, omit credentials and referrers, and abort pending reads.

Both `bun run build` and `bun run build:release` use local assets. The explicit maintainer command `bun run sync:content` refreshes bundled news and funding only. The [tutorial v1 baseline](../../resources/README.md#welcome-tutorial) stays fixed. The [three-file install test](../../scripts/plugin.test.js) checks offline installation, continuation and the opt-in request list with a simulated outage. The [settings tests](../../scripts/settings-modal.test.js) cover shared funding data and subscription cleanup in About.

For a network check in a disposable vault, filter DevTools Network by the two hosts above. Finish setup with access off and **Let’s go!**, then open About and Welcome: expect no feed requests. Enable access and check the three paths. Disable it, restart and verify that the last saved content is still available without requests. Repeat with **Finish with recommended settings** to check the other setup path.

To package a committed release, run `python scripts/release.py --ref HEAD --output ../empty-release-directory` with an existing empty directory outside the repository. Replace `HEAD` with a tag to reproduce that tag. Packaging reads committed blobs, checks the full profile for builds with feature flags, checks export rules, preserves readable C# and third-party notices, compares ZIP entries and generates SHA-256 sums. The source ZIP allows one drawing, `resources/data/Welcome to Graphite!.graphite`, for offline rebuilds. Its bytes must match the copy in `main.js`; the install ZIP needs no standalone drawing. A Git clone and its history are not filtered by `export-ignore`.

For a manual pass, install only the three BRAT files in a blank vault. Compare factory settings with recommendations. With a tablet, move focus between the main window, a popout and another app. Check a second drawing, the last consuming view, a cancelled trace, a blocked helper and plugin unload. Test a renamed Markdown heading, a hidden comment, a folded card and an interrupted conversion on copies. Compare Graph, backlinks and `tag:` search before enable, during use and after disable. Try Breadcrumbs 3.6.x in both load orders and verify the declared minimum on Obsidian 1.5.0. These are reproduction steps, not a claim of physical-device coverage.
