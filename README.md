<p align="center"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/graphite-banner-light.svg"><img src="docs/assets/graphite-banner.svg" width="960" alt="Graphite — Paper never needed a toolbar. A local-first, pen-first canvas for Obsidian."></picture></p>

<p align="center">
  <a href="#under-the-hood"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/badges/engine-light.svg"><img src="docs/assets/badges/engine.svg" width="224" alt="Engine: 2D VDB · Sparse"></picture></a>
  <a href="LICENSE"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/badges/license-light.svg"><img src="docs/assets/badges/license.svg" width="224" alt="AGPL-3.0-only"></picture></a>
  <a href="#storage-and-recovery"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/badges/format-light.svg"><img src="docs/assets/badges/format.svg" width="224" alt="GRPH · JSON"></picture></a>
</p>
<p align="center">
  <a href="#install-in-30-seconds"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/badges/install-light.svg"><img src="docs/assets/badges/install.svg" width="224" alt="Install via BRAT"></picture></a>
  <a href="#reviewer-notes"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/badges/reviewer-notes-light.svg"><img src="docs/assets/badges/reviewer-notes.svg" width="224" alt="Reviewer Notes: Security disclosure"></picture></a>
</p>

Write by hand in Obsidian, move a word like a paragraph and link the ink to a passage in your notes.

[Русский](README.ru.md) · [Field guide](docs/GUIDE.md) · [Releases](https://github.com/Allotrope-Labs/graphite/releases) · **[Full 1.1.0](docs/RELEASE-1.1.0.md)** · Obsidian Desktop 1.5.0+

**[Install Full via BRAT](#install-in-30-seconds)** · **[Community Edition on Obsidian](https://community.obsidian.md/plugins/graphite-community)** · [Quick Guide](docs/QUICK_GUIDE.md)

[Roadmap](#roadmap) · [Telegram](https://t.me/AllotropeLabs) · [Discord](https://discord.gg/YRmB8wxTX)

[Download the Pulse Links trailer (65 s, MP4, 1080p60)](https://github.com/Allotrope-Labs/graphite/releases/download/1.0.0/Graphite-Pulse-Links.mp4)

## The old way / The Graphite solution

| The old way | The Graphite solution |
| --- | --- |
| Clumsy lasso selection just to move a word. | **Move words without a lasso.** Ink is grouped into editable fields; split, merge and transform fields manually when needed. |
| Toolbars, sliders and panels competing with the page. | A contextual **Pie Menu** appears when you ask for it and then gets out of the way. |
| Isolated canvas files disconnected from notes. | **Live Graphite nodes** participate in Obsidian's native Graph and backlinks. |
| Colour palettes that break when a theme changes. | **12 theme-aware colour roles**, plus exact HEX overrides and comment ink. |
| Accounts, cloud lock-in and fragile exports. | **Local-first storage** in readable JSON or compact GRPH, with no required account, backend or telemetry. |

The lasso remains available as a convenient gesture eraser. It is not required to group, select, move or edit text and fields.

## Highlights

Recorded in Graphite in a test Obsidian vault with scripted pen gestures and the standard 5 px pen. The ring turns gold on contact. The stylus in the corner shows the gesture; button assignments depend on your profile.

### Scissors & Paperclip

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/highlights/fields-poster.webp"><img src="docs/assets/highlights/fields.webp" alt="A dashed Paperclip stroke joins Echo and Space. Scissors cuts the link, then Undo restores it." width="100%"></picture>

Split fields, connect ideas, and keep the structure editable.

### Field Transformation

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/highlights/transform-poster.webp"><img src="docs/assets/highlights/transform.webp" alt="The selected word Echo moves across the canvas. Dragging a corner handle enlarges it proportionally." width="100%"></picture>

Transform fields, not pixels.

### Adaptive Live Geometry

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/highlights/geometry-poster.webp"><img src="docs/assets/highlights/geometry.webp" alt="Graphite smooths a rough arrow, wave and ellipse as the pen lifts after each shape." width="100%"></picture>

Your stroke stays yours. The geometry gets out of the way.

### Whisper Ink

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/highlights/whisper-poster.webp"><img src="docs/assets/highlights/whisper.webp" alt="Tapping the eye beside the zoom level hides the handwritten comment Time? and brings it back." width="100%"></picture>

Leave quiet thoughts in the margin without competing with the page.

### Deep Spatial Links

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/highlights/links-poster.webp"><img src="docs/assets/highlights/links.webp" alt="Circle Echo and preview a heading from Acoustics" width="100%"></picture>

Connect ink to files, headings, blocks and native Graph nodes.

### Markdown Embeds

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/highlights/embed-poster.webp"><img src="docs/assets/highlights/embed.webp" alt="The ink inside the frame is saved and Acoustics is embedded. The frame menu makes the note collapsible. Double-tap to read, scroll and double-tap again to fold it." width="100%"></picture>

Double-tap the frame and choose **Embed → Make collapsible**. Confirm both sizes, then double-tap the title to read the note or the open page to fold it.

<a name="install-in-30-seconds"></a>

## Install in 30 seconds

These steps install **Graphite Full** (`graphite`). For **Graphite Community Edition** (`graphite-community`, Desktop 1.5.3+), use the [Community installation guide](https://github.com/Allotrope-Labs/graphite-community#install). Both editions open the same drawings. Enable only one per vault. [Switch editions](https://github.com/Allotrope-Labs/graphite-community/blob/main/docs/SWITCHING-EDITIONS.md) to transfer settings and hotkeys.

1. Install and enable [BRAT](https://github.com/TfTHacker/obsidian42-brat) from Obsidian Community Plugins.
2. Open the Command Palette and choose **BRAT: Add a beta plugin for testing**.
3. Paste `https://github.com/Allotrope-Labs/graphite` and choose the latest release.
4. Enable **Graphite** under Community Plugins.
5. Right-click a folder in the file explorer and choose **New Graphite file**.

For manual installation, close Obsidian and extract the [plugin ZIP](https://github.com/Allotrope-Labs/graphite/releases/latest) into `.obsidian/plugins/`. Alternatively place `main.js`, `manifest.json` and `styles.css` together in `.obsidian/plugins/graphite/`. Keep `data.json` when updating.

**Already installed 1.0.0 or a beta?** [Migrate your existing installation](docs/RELEASE-1.0.1.md#upgrading) before enabling the new plugin ID.

## Support the Project

Graphite is 100% free and licensed under AGPL-3.0-only. To bring native high-frequency pen performance to mobile devices, I need dedicated testing hardware and focused dev-sprint time. Toss a coin and add a platform tag to your donation comment to help accelerate the feature you care about. Every contribution matters. Thank you for staying with us. ::)

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/DM-13-Prod/Graphite-Resources/main/output/current/still.webp?v=5da16a2b548ed00e">
  <img src="https://raw.githubusercontent.com/DM-13-Prod/Graphite-Resources/main/output/current/loop.webp?v=5da16a2b548ed00e" alt="Funding progress for Graphite Core, Android and iPad tracks" width="100%">
</picture>

Support is voluntary. All features are free. You can see funding totals under **About** in Graphite settings, even offline. The plugin draws the chart locally; it never downloads the banner above. Lava.top opens only when you follow a support link.

| Tag | Track and goal | What it accelerates |
| --- | --- | --- |
| **#Core** | Graphite Major Updates — **$350** | Advanced tools, procedural algorithms and deep Zero-UI polish. |
| **#Android** | Android Tablet & S-Pen Port — **$1,000** | Android optimisation sprint plus Samsung tablet and stylus testing hardware. |
| **#iPad** | iPadOS & macOS Port — **$1,500** | Apple ecosystem sprint plus iPad and Apple Pencil testing hardware. |

Leave the comment empty for general support: 100% goes to the current leading track so the nearest goal closes faster.

<p align="center"><a href="https://app.lava.top/allotrope?tabId=about"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/support-allotrope-light.svg"><img src="docs/assets/support-allotrope.svg" width="335" alt="Support Allotrope on Lava.top"></picture></a></p>

P.S. Once all three tracks reach 100%, they merge to unlock the next allotropes: **Graphene & Carbyne**.

## Roadmap

Work on these features is already underway. Support for **#Core** helps us move faster across the roadmap. The **#Android** and **#iPad** tracks also fund development and testing on those devices.

1. **Faster previews** for Graphite drawings.
2. **Android** — bring Graphite to Android tablets.
3. **iPad** — bring Graphite to iPadOS with Apple Pencil support.
4. **Smoother interface animations** for menus, tools and transitions.
5. **Drafting and handwritten tables** — precision drawing tools and more ways to create and edit tables by hand.
6. **Graphite drawings in Markdown** — embed `.gph` files directly in `.md` notes.
7. **Export** drawings as SVG, PDF and PNG.
8. **Import** notes and drawings from Goodnotes, Nebo, Excalidraw and other note-taking apps.
9. **Better recognition and everyday usability** — improve recognition algorithms and make common tasks easier.

## First three minutes

**Network access is off by default.** Both completion buttons respect your choice, including when you repeat setup. Only turn on [network updates for this vault](docs/GUIDE.md#optional-network-access) if you want them.

Finish setup and choose your paper. **Let’s do it!** adds the built-in `Welcome to Graphite!.graphite` tutorial to the vault root and opens it offline. **Continue** opens your existing tutorial with your edits intact. To skip it, select **I’m good → I’m pretty sure**. You can [add it later](docs/GUIDE.md#getting-started) under **Guides & setup**.

1. Write a word or a small diagram with a pen or mouse. A pause lets the field engine compile nearby strokes into an editable field.
2. Use **Transform** to move it, **Scissors** to split it, or **Paperclip** to connect it to another field. The actions use ordinary selection gestures; a lasso is not needed.
3. Hold the tip still with pressure to open Pie. Slide towards a sector and lift. Hold `F9` and hover to pan, use `Ctrl` + wheel to zoom, and press `Esc` to cancel a gesture. [Undo and eraser shortcuts](docs/QUICK_GUIDE.md#08-shortcuts).
4. Circle ink with an ellipse, tap `F9` → **Link to a note or file**, and select a note, heading, block or HTTP(S) URL. File links appear in the native Graph/backlinks integration; a website opens only when you explicitly activate it.
5. Draw a rectangle and tap `F9` → **Embed a note** to embed a note, heading or block. The source `.md` remains untouched; existing enclosed ink is reserved; new annotations remain editable.

**Input:** Pointer Events is the default. With [Intent Hold](docs/RELEASE-1.1.0.md), you can hold the pen still to open the Pie menu even if pressure readings stop after contact. Recommendations never select Windows Native for you. See [what runs locally](#reviewer-notes) before choosing it.

<a name="storage-and-recovery"></a>

## Supported formats & storage / recovery

Graphite recognises `.graphite` and `.gph` files. New drawings use **GRPH 2.0 Exact** by default; **Full JSON** is readable UTF-8 for review and Git; **Compact GRPH** is an opt-in space-saving profile. Files retain their existing profile until you explicitly convert them.

**Files outside your vault.** When you explicitly choose to import a drawing or personal symbol calibration library, Graphite reads the JSON file you select using the system file picker. The selected file may be outside your vault. You can also export personal calibration samples as a JSON download. These operations are performed locally, and the files are not uploaded.

- GRPH stores vector strokes and document metadata; it is a format, not encryption.
- The conversion tool compares sizes before writing, verifies source and output hashes, creates recovery copies, and checks bytes after replacement.
- `graphite-recovery` journals and verified `.bak` copies can contain private notes, hidden answers and pen samples. Back them up separately and do not publish them.
- `tools/graphite.py` verifies and converts GRPH 1.0, 1.1 and 2.0 offline with Python's standard library.
- Saving a website upgrades the logical document to schema 7 (introduced with GRPH 1.1). The next binary save writes GRPH 2.0, even for 1.x files. JSON export does not downgrade v7. Update every device before saving it; keep a verified pre-upgrade copy for older readers.

Read the [format guide](docs/format/README.md) and [GRPH 2.0 notes](docs/format/grph-2.0.md) before converting a shared vault.
```sh
python tools/graphite.py verify Lecture.graphite
python tools/graphite.py export Lecture.graphite --pretty -o Lecture.json
```

<a name="under-the-hood"></a>

## Under the Hood

<details><summary><strong>How ink becomes a field · sparse 2D VDB and workers</strong></summary>

Graphite keeps each stroke as a vector path with samples, pressure and timing. It maps occupied regions to cells, groups nearby cells and maintains a live preview while you write. The grid tells the editor which strokes belong together. Moving a field transforms the original ink. Hiding the grid only changes its visibility. Paperclip can bridge short gaps or draw a dotted connection; Scissors separates whole strokes without cropping their paths. This is Graphite’s own sparse 2D index, independent of OpenVDB.

Empty page area needs no page-sized bitmap. For fast navigation, the view can temporarily rasterise **visible tiles**. The background engine, storage codec and optional tile renderer can run concurrently. The three-file install embeds worker sources in `main.js`; it does **not** limit execution to one worker. [Runtime and cleanup](docs/reviewer-notes/README.md#workers).

</details>
<details><summary><strong>Storage · how safe is a conversion?</strong></summary>

The extension identifies a drawing, not its encoding. Full GRPH preserves coordinates exactly. Compact keeps every sample and may round x/y by at most 0.0005 canvas units per axis when it saves space and preserves the rendered path, bounds and occupied cells. Returning to Exact cannot reconstruct discarded precision. Keep the original backup.

One tab owns writes. After an external change, preserve local edits separately. Batch conversion compares revisions, verifies a backup and checks the resulting bytes. Resume an interrupted job in **Storage & transfer → Recovery**. For older clients, restore a compatible copy to a new name before replacing the original. [Format and offline recovery](docs/format/README.md#drawing-recovery).

</details>
<details><summary><strong>Graph and backlinks · what happens when a note moves?</strong></summary>

A group of strokes can reference several files, headings or `^block` IDs. Graphite indexes references so native Graph can show the drawing as a node and backlinks can identify the source with an ink preview. A rename through Obsidian can update references in other drawings, including open views and their Undo/Redo state. A missing target may remain unresolved. HTTP(S) targets use separate records and do not create vault nodes or backlinks. [File links](docs/FILE_LINKS.md).

</details>
<details><summary><strong>Markdown embeds · what stays in the source?</strong></summary>

The drawing stores the target and frame. Obsidian renders the current note, section or block. Attaching it can move fully enclosed ink into a restorable reserve; crossing objects stay intact. New annotations belong to the drawing. Reading, scrolling and temporarily opening a folded card leave the Markdown and Undo stack alone. Defining its folded geometry is an edit. To change the text, open the source in Obsidian. Back up both files. [Embeds and reserves](docs/MARKDOWN_EMBEDS.md).

</details>
<details><summary><strong>Theme and ink · what survives a theme change?</strong></summary>

Twelve roles resolve against the active theme. Pick a literal HEX value for a fixed colour; check its contrast on both backgrounds. Rectangle CallOut fills use 12% opacity. Whisper Ink uses 50% opacity, can appear temporarily while writing and remembers visibility per drawing. Hidden ink and flashcard answers are still in the file. [Ink and fills](docs/COLORS.md).

</details>
<details><summary><strong>Windows Native · why use a helper?</strong></summary>

Some drivers deliver no new browser event when the tip stays still and pressure changes. Windows Native can supply those changes for the pressure menu. Pointer Events still control position and contact. The helper is shared by active consumers, compiled locally from readable sources and stopped when no consumer remains. Desktop macOS and Linux use Pointer Events. See the launch conditions, background reporting and failure cases below.

</details>

<a name="reviewer-notes"></a>

## Reviewer Notes / Security Disclosure

| Access | What Graphite does |
| --- | --- |
| Account, telemetry, advertising, cloud | None required; no analytics or ad client. |
| Optional updates | **Network settings → Allow network access** is off by default. When enabled, Graphite checks all three files at every plugin startup, then `news.json` and `funding.json` every 6 hours and `founders.json` every 24 hours, even with no drawing open. Turning it off cancels checks and keeps the local cache. |
| Requests and privacy | [Cloudflare Pages and the GitHub Raw fallback](docs/reviewer-notes/README.md#optional-network-access) receive ordinary HTTPS request metadata, including your IP address. Graphite sends no drawings, notes, vault paths or credentials. Hall of Fame updates appear as a separate layer without replacing the tutorial. |
| External content | Following a link opens the browser. Obsidian may load remote images in embedded Markdown. BRAT, sync and other plugins manage their own network access. |
| Vault | Reads drawings for indexing, renders linked notes, saves drawings, updates references and keeps recovery copies under the vault configuration directory. |
| Local filesystem | The built-in desktop adapter can read vault files by absolute path for indexing and storage. Device settings can live in app-local storage. Windows compilation may use `%TEMP%`. |
| Clipboard and downloads | User-initiated copying and export. Review reports before sharing. |
| Diagnostics | Optional 15-second local traces include coordinates, pressure, mapped buttons and environment details. Native diagnostics are a separate permission. |
| About | The installed version, artwork, licences and third-party notices are available offline. Opening **About** makes no extra requests. [Lava.top](https://app.lava.top/allotrope?tabId=about), GitHub, Discord and Telegram are external links. |

**Windows process boundary.** Choosing Windows Native lets a drawing or Pie test pad request a hidden local PowerShell process for stationary pressure readings. An explicitly authorised, active HID trace can independently request the helper, even in Pointer Events mode. Enabling diagnostics alone does not start it. When all consuming windows lose focus, Graphite drops samples and stops the helper after a 150 ms handoff interval. Refocusing a consuming window can restart it and recompile the code.

System Windows PowerShell compiles `Lifetime.cs` and `Program.cs` from `main.js` with `Add-Type`, without downloads, elevation or a bundled executable. Raw Input can receive digitizer reports **while Obsidian is unfocused**. The helper does not transmit coordinates. Failure or a missing ready signal after five seconds leaves Pointer Events available. An owner watcher, a kill-on-close Job Object and stdin EOF bound process lifetime.

**Host integration.** In **Advanced** you can switch Graph, Search and Backlinks on or off independently. Indexing starts after workspace layout by default. Search and graph filters adapt individual queries. When Breadcrumbs 3.6.x is installed, its optional compatibility mode resolves drawing edges locally; other plugins may miss those edges. Graphite checks private interfaces and removes its wrappers on unload. Host changes can affect results and previews.

**[Full source-level disclosure and verification steps](docs/reviewer-notes/README.md)** · [Build profiles: full, offline and minimal](docs/reviewer-notes/README.md#build-profiles) · [Report a concern](docs/SECURITY.md)

## Third-party components

| Component | Attribution |
| --- | --- |
| $P+ / $P | [Recognizer](docs/THIRD_PARTY_NOTICES.md#p-recognizer-and-p-preprocessing) |
| Detexify | [ODbL 1.0](DETEXIFY-ODbL.txt) |
| Hershey | [Hershey data](docs/THIRD_PARTY_NOTICES.md#hershey-font-data) |
| Feather | [MIT](FEATHER-LICENSE.txt) |
| README | [Caveat](resources/funding/assets/CAVEAT-LICENSE.txt) · [DM Sans](resources/funding/assets/DM-SANS-LICENSE.txt) |

## Contributing & PR policy

Read [CONTRIBUTING.md](docs/CONTRIBUTING.md), [CLA.md](docs/CLA.md), [AUTHORS.md](docs/AUTHORS.md) and the [PR template](.github/pull_request_template.md). Keep PRs focused, use synthetic fixtures, disclose format/permission/network changes, and retain upstream notices. The copyright assignment is currently a project draft pending the rights-holder identity, jurisdiction and final terms; no PR alone transfers rights.

## License

[GNU Affero General Public License v3.0-only](LICENSE) · [Third-party notices](docs/THIRD_PARTY_NOTICES.md)

---

<p align="center"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/noti-light.svg"><img src="docs/assets/noti.svg" alt="Noti, the Graphite cat mascot" width="180"></picture><br><em>Check out this cool kitty!</em><br><strong>Crafted with obsession by Allotrope.</strong><br><a href="docs/AUTHORS.md">Authors</a> · <a href="LICENSE">AGPL-3.0-only</a> · <a href="docs/SECURITY.md">Security</a></p>
