<picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/graphite-mark-inverted.svg"><img src="docs/assets/graphite-mark.svg" width="64" alt="Graphite"></picture>

# Graphite · Community Edition

[Русский](README.ru.md) · [Illustrated Quick Guide](docs/QUICK_GUIDE.md) · [Switch editions](docs/SWITCHING-EDITIONS.md) · [Reviewer notes](docs/reviewer-notes/README.md)

Write two words on a page in Obsidian. Pause, then move one word without selecting every stroke. Circle it to link the handwriting to a note, a heading or a website. Graphite keeps the ink editable and stores your work in the vault.

Community Edition is an official edition of [Graphite by Allotrope](https://github.com/Allotrope-Labs/graphite). **Community 1.1.0 is an internal desktop test build.** The installed ID is `graphite`, also used by Full. This build has no Community Directory release. Test in a separate vault.

## Install or update

1. Build this checkout using the commands below. If Graphite is already installed, follow [Switching editions](docs/SWITCHING-EDITIONS.md) first.
2. With Graphite disabled, put **`main.js`, `manifest.json` and `styles.css`** from the same build in `<vault>/.obsidian/plugins/graphite/`. Use your vault’s configuration folder if you changed it. To update manually, replace just these three files together.
3. Restart Obsidian, enable Graphite under **Settings → Community plugins**, and check **Graphite → About → Community Edition**. Right-click a folder and choose **New Graphite file**.

The manifest declares desktop Obsidian 1.5.0 or later. Confirmation on the exact minimum is pending. The news feed never installs plugin updates. Do not track Full in BRAT while using Community: both update channels target the same folder. Protection against switching editions through **Update all** is a release prerequisite.

## Try the tutorial

Finish setup and accept the tutorial offer, or open **Guides & setup** later. `Welcome to Graphite!.graphite` is included offline, down to the handwritten Hall of Fame, the wizard cat and Noti. Continue opens an existing copy. Replacing an edited sheet requires a separate confirmation. The optional Founders layer does not rewrite the drawing.

<picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/quick-guide/sheet-light.svg"><img src="docs/assets/quick-guide/sheet.svg" width="100%" alt="Pen and mouse controls, Pie menu, fields and gestures. Text version in the Quick Guide."></picture>

## Tablet and touch controls

Choose a device profile under **Hardware**. With a two-button pen, match the driver’s lower button to **F9** and upper to **F8**, or change the pair under **Controls → Tablet and pen**. Use the side button on Surface or a single-button pen. Try the local pen and touch pads before drawing. The [Quick Guide](docs/QUICK_GUIDE.md#01-pen) includes mouse controls.

Pressure comes from Pointer Events. Hold the pen still to open Pie. Intent Hold compensates for missing pressure packets without altering ink. Set **Compensation packets** to zero to disable it. Huion Fix and personal symbol calibration are available. Full’s separate Windows pressure helper and developer recording commands are excluded.

## Files and integrations

Both editions use `.gph` and `.graphite` for GRPH Exact, Compact and readable JSON. They share fields, Whisper Ink, Pulse Links, flashcards, Markdown embeds and recovery. Back up linked notes and the configuration folder too. [Format, conversion and recovery](docs/format/README.md) explains how to restore a copy beside the original. Hidden answers and comments are still in the file.

Graph, Search, Backlinks and Tags can use internal Obsidian interfaces that vary by version. Graph Banner and Breadcrumbs are optional. Check **Advanced** if a view changes after updating Obsidian.

## Network access

**Off by default** in **Network settings**. An existing vault’s choice is respected. When enabled, Graphite checks `/data/news.json` at startup and every 6 hours, and Hall of Fame ink in `/data/founders.json` at startup and every 24 hours. Both paths use Cloudflare Pages (`https://graphite-resources-dgk.pages.dev`), falling back to GitHub Raw (`https://raw.githubusercontent.com/DM-13-Prod/Graphite-Resources/main`). Servers see ordinary HTTPS metadata including your IP address. Graphite sends no drawings, notes, vault paths, credentials or calibration samples.

Turning access off cancels checks and keeps the last valid copies. News can only open release details or settings. Following a website link yourself or rendering external Markdown content is separate. See [limits and local storage](docs/reviewer-notes/README.md#optional-network-access).

## Build and verify

Use **Bun 1.3.14** from this repository’s root. No other checkout or vault is required.

```sh
bun install --frozen-lockfile
bun run build
bun run lint
bun run test
bun run check:build
```

The build writes `main.js` and `engine-worker.js` in the root. The worker, templates, artwork and licences are embedded in `main.js`. [SOURCE.json](SOURCE.json) identifies the development commit, toolchain and SHA-256 digests of the exported files. Submit changes to the [development project](https://github.com/Allotrope-Labs/graphite); this tree is generated from it.

[AGPL-3.0-only](LICENSE) · [Authors](docs/AUTHORS.md) · [Third-party notices](docs/THIRD_PARTY_NOTICES.md) · [Discord](https://discord.gg/YRmB8wxTX) · [Telegram](https://t.me/AllotropeLabs)
