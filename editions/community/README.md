<!-- graphite:header -->

[Русский](README.ru.md) · **[Graphite Community Edition 1.1.3](https://github.com/Allotrope-Labs/graphite-community/releases/tag/1.1.3)** · Obsidian Desktop 1.5.3+ · [Graphite Full](https://github.com/Allotrope-Labs/graphite)

**[Add to Obsidian](https://community.obsidian.md/plugins/graphite-community)** · [Install or update](#install) · **[Quick Guide](docs/QUICK_GUIDE.md)** · [Switch editions](docs/SWITCHING-EDITIONS.md) · [Build and verify](#build-and-verify)

[Support the Project](#support-the-project) · [Roadmap](#roadmap) · [Telegram](https://t.me/AllotropeLabs) · [Discord](https://discord.gg/YRmB8wxTX)

[Download the Pulse Links trailer (65 s, MP4, 1080p60)](https://github.com/Allotrope-Labs/graphite/releases/download/1.0.0/Graphite-Pulse-Links.mp4)

<!-- graphite:highlights -->

<a name="install"></a>

## Install or update

**Coming from Full?** [Switch editions](docs/SWITCHING-EDITIONS.md) before enabling Community to bring over settings, calibration and hotkeys. Enable only one edition per vault.

1. Open the [Obsidian directory listing](https://community.obsidian.md/plugins/graphite-community) and select **Add to Obsidian**. If the plugin does not appear in the app, use the manual steps below.
2. Check that the plugin is **Graphite Community Edition** by **Allotrope**, then select **Install** and **Enable**.
3. Right-click a folder in the file explorer and choose **New Graphite file**.

**Already using Community?** Check for updates under **Settings → Community plugins**. The plugin ID is still `graphite-community`, so no transfer is needed. Version 1.1.3 improves theme compatibility in setup and the Pie menu and fixes Whisper Ink visibility when hiding or selecting comments.

### Manual installation and updates

1. Download **`main.js`, `manifest.json` and `styles.css`** from the [latest Community release](https://github.com/Allotrope-Labs/graphite-community/releases/latest) or [build them together](#build-and-verify).
2. Close Obsidian and copy the three files into `<vault>/.obsidian/plugins/graphite-community/`. Use your vault’s configuration folder if you changed it. When updating, replace only these files and keep `data.json`.
3. Reopen Obsidian and enable **Graphite Community Edition** under **Settings → Community plugins**.

**Obsidian Sync Standard:** `main.js` exceeds the 5 MB per-file limit. Install or update Community on each desktop separately.

<!-- graphite:support -->

<a name="try-the-tutorial"></a>

## First three minutes

Finish setup and accept the tutorial offer, or open **Guides & setup** later. `Welcome to Graphite!.graphite` is included offline, down to the handwritten Hall of Fame, the wizard cat and Noti. Continue opens an existing copy. Replacing an edited sheet requires a separate confirmation. The optional Founders layer does not rewrite the drawing.

1. Write two words and pause. Use **Transform** to move one word, then **Paperclip** to join them. **Scissors** separates them again.
2. Hold the pen still, slide towards a Pie sector and lift to select it. Hold `F9` and hover to pan. Use `Ctrl` + wheel to zoom and `Esc` to cancel.
3. Circle a word with an ellipse and tap `F9` → **Link to a note or file**. Pick a note, heading, block or website.
4. Draw a rectangle and tap `F9` → **Embed a note**. Write on top of the frame without editing the Markdown source.

## Tablet and touch controls

Choose a device profile under **Hardware**. With a two-button pen, match the driver’s lower button to **F9** and upper to **F8**, or change the pair under **Controls → Tablet and pen**. Use the side button on Surface or a single-button pen. Try the local pen and touch pads before drawing. The [Quick Guide](docs/QUICK_GUIDE.md#01-pen) includes mouse controls.

Pressure comes from Pointer Events. Hold the pen still to open Pie. Intent Hold compensates for missing pressure packets without altering ink. Set **Compensation packets** to zero to disable it. Huion Fix and personal symbol calibration are available. Full’s separate Windows pressure helper and developer recording commands are excluded.

<a name="storage-and-recovery"></a>

## Files and recovery

Both editions use `.gph` and `.graphite` for GRPH Exact, Compact and readable JSON. They share fields, Whisper Ink, Pulse Links, flashcards, Markdown embeds and recovery. Back up linked notes and the configuration folder too. [Format, conversion and recovery](docs/format/README.md) explains how to restore a copy beside the original. Hidden answers and comments are still in the file.

**Files outside your vault.** When you explicitly choose to import a drawing or personal symbol calibration library, Graphite reads the JSON file you select using the system file picker. The selected file may be outside your vault. You can also export personal calibration samples as a JSON download. These operations are performed locally, and the files are not uploaded.

New drawings use **GRPH 2.0 Exact**. Choose **Compact GRPH** for smaller files or **Full JSON** for readable diffs. Existing drawings keep their format until you convert them. You can also use the [offline tool](tools/graphite.py):

```sh
python tools/graphite.py verify Lecture.graphite
python tools/graphite.py export Lecture.graphite --pretty -o Lecture.json
```

## Under the hood

<details><summary><strong>How ink becomes a field · sparse 2D VDB and workers</strong></summary>

Graphite stores each stroke as a vector path with pressure and timing. A sparse grid groups nearby strokes into fields. Drag a field and the original strokes move with it. Hiding the grid only changes its visibility. Empty space needs no page-sized bitmap. The background engine, storage codec and tile renderer can run in local workers.

</details>
<details><summary><strong>Graph and backlinks · what happens when a note moves?</strong></summary>

Rename a note in Obsidian and Graphite can update references in other drawings. Website links stay separate from vault nodes. Graph, Search, Backlinks and Tags use internal Obsidian interfaces that vary by version. Graph Banner and Breadcrumbs are optional. Check **Advanced** if a view changes after updating Obsidian.

</details>
<details><summary><strong>Markdown embeds · where do my annotations go?</strong></summary>

Obsidian renders the note, heading or block inside the frame. Ink already inside the frame goes into a restorable reserve. New handwriting belongs to the drawing. To edit the text, open the source note.

</details>

<a name="reviewer-notes"></a>

## Network access

**Off by default** in **Network settings**. An existing vault’s choice is respected. When enabled, Graphite checks `/data/news.json` at startup and every 6 hours, and Hall of Fame ink in `/data/founders.json` at startup and every 24 hours. Both paths use Cloudflare Pages (`https://graphite-resources-dgk.pages.dev`), falling back to GitHub Raw (`https://raw.githubusercontent.com/DM-13-Prod/Graphite-Resources/main`). Servers see ordinary HTTPS metadata including your IP address. Graphite sends no drawings, notes, vault paths, credentials or calibration samples.

Turning access off cancels checks and keeps the last valid copies. News can only open release details or settings. Following a website link yourself or rendering external Markdown content is separate. See [limits and local storage](docs/reviewer-notes/README.md#optional-network-access).

**[Reviewer notes and security disclosure](docs/reviewer-notes/README.md)** · [Local data](docs/reviewer-notes/README.md#local-work-and-data) · [Host integrations](docs/reviewer-notes/README.md#internal-host-interfaces-and-updates)

## Build and verify

To reproduce a release, check out its tag (for example, `git checkout 1.1.3`). Run the commands below from the repository root with Node.js and Bun installed. Keep optional platform packages enabled: they supply the **Bun 1.3.14** compiler even if your global Bun is newer. The first check compares the committed bundles before rebuilding.

```sh
bun install --frozen-lockfile
bun run check:build
bun run build
bun run lint
bun run test
bun run check:build
```

The build writes `main.js` and `engine-worker.js` in the root. The worker, templates, artwork and licences are embedded in `main.js`. [SOURCE.json](SOURCE.json) identifies the development commit, toolchain and SHA-256 digests of the exported files. Submit changes to the [development project](https://github.com/Allotrope-Labs/graphite); this tree is generated from it.

## License

[GNU Affero General Public License v3.0-only](LICENSE) · [Third-party notices](docs/THIRD_PARTY_NOTICES.md) · README lettering: [Caveat](docs/assets/quick-guide/CAVEAT-LICENSE.txt) · [DM Sans](docs/assets/DM-SANS-LICENSE.txt)

---

<p align="center"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/noti-light.svg"><img src="docs/assets/noti.svg" alt="Noti, the Graphite cat mascot" width="180"></picture><br><em>Check out this cool kitty!</em><br><strong>Crafted with obsession by Allotrope.</strong><br><a href="docs/AUTHORS.md">Authors</a> · <a href="LICENSE">AGPL-3.0-only</a> · <a href="docs/reviewer-notes/README.md">Security</a></p>
