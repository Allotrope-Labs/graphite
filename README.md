<p align="center">
  <img src="docs/assets/graphite-banner.svg" alt="Graphite — A pen-first vector canvas for Obsidian" width="960">
</p>

<p align="center">
  <strong>Write freely. Give your ideas structure.</strong><br>
  A pen-first vector canvas for Obsidian.
</p>

<p align="center">
  <strong>English</strong> · <a href="README.ru.md">Русский</a><br>
  Private development · v0.15.0 · Obsidian 1.5+ · Built with Bun
</p>

---

## Meet Graphite

Graphite brings handwritten notes, sketches and structured diagrams into your
Obsidian vault. Start with ink, then move, reshape and connect your ideas without
leaving the canvas.

Drawings are stored as `.graphite` or `.gph` files: JSON containing vector strokes
and document metadata, rather than flattened images.

### What it can do

| Feature | Details |
| --- | --- |
| **Pen-first writing** | Pressure-aware ink, pen gestures and a configurable pressure-activated pie menu. |
| **From ink to geometry** | Lines, corners, rectangles, ellipses, waves and arrows, with structural snapping. |
| **Personal symbols** | Calibrated symbol recognition with automatic, suggestion-only and off modes; original ink can be restored. |
| **Structured ink fields** | Sparse VDB occupancy grids group strokes into editable fields; transform, scale, separate and merge them. |
| **Connections between strokes** | Create stroke-to-stroke links with target previews and navigation. |
| **File links and Graph** | Multiple file destinations per ink group, native drawing nodes, backlinks and rename-safe undo/redo. |
| **Tags on handwritten ink** | Assign multiple tags, edit local bindings, and find drawings with native `tag:` search (verified on Obsidian 1.15.1 desktop). |
| **Spatial flashcards** | Turn a recognized rectangle into a concealed answer; tap to reveal it, then write normally. Nested cards, link previews and viewport reset are supported. |
| **Reversible stroke thickness** | Adjust selected ink from +0% to +150% with live preview, compact controls, and double-tap re-editing. |
| **Theme-aware ink and CallOuts** | Assign 12 live theme roles or exact HEX colors; re-edit fixed ink groups and add 12%-opacity rectangle backdrops. |
| **Room to think** | Notebook-style grid paper or a free dotted canvas, with smooth zoom, scrolling and panning. |
| **Editable documents** | Undo/redo, background processing on desktop and vector data stored inside the drawing file. |

## Project status

Graphite is under active private development. The current plugin version is
**0.15.0**, with **Obsidian 1.5.0** as the declared minimum version.

- The installed plugin is currently named **Graphite Files**; its ID and folder
  are `graphite-files`. The product and repository are called **Graphite**.
- Much of the current plugin interface and command names are in Russian.
- Handwriting-to-text recognition is disabled in the current build. The Windows
  Ink helper is retained for development; geometric and symbol recognition are
  separate features.
- The manifest allows mobile installation, but this repository does not claim
  verified mobile compatibility. The background worker and Windows Ink helper
  have desktop-specific requirements.

## Install a development copy

This private repository contains the development version.

1. Close Obsidian and open the vault's `.obsidian/plugins/` directory in a terminal.
2. Clone into a new `graphite-files` directory:

   ```sh
   git clone https://github.com/DM-13-Prod/graphite.git graphite-files
   ```

3. Open Obsidian and enable **Graphite Files** under **Settings → Community plugins**.
4. Right-click a folder in the file explorer and select **Создать файл Graphite**
   (“Create Graphite file”). Existing `.graphite` and `.gph` files open in the canvas.

The repository includes the built `main.js` and `engine-worker.js`, `manifest.json`,
`styles.css`, and symbol templates. A fresh clone
can use these checked-in assets without rebuilding.

## Getting started

- Choose notebook grid paper or a free dotted canvas when setting up a drawing.
- Write with a pen, or use the mouse for basic drawing. Pause to let the engine
  process ink into geometry and fields.
- Use the pressure pie menu or Obsidian commands **Режим трансформации**,
  **Ножницы** and **Скрепка** to move/scale, separate or merge fields.
- Hold `Space` or the pen's mapped side button while dragging to pan. A stationary
  press can open available contextual actions; see the detailed interaction guide.
- Use `Ctrl` + mouse wheel to zoom. `Esc` cancels a gesture/menu; another `Esc`
  returns from a tool to writing.
- Draw a rectangle and choose **Создать флеш-карточку** (“Create flashcard”) in its
  contextual menu. Tap inside to reveal; use the external **×** to hide the answer.
  Double-tap the frame to open its menu, including removal while preserving the frame and ink.
  The frame has a wider, zoom-independent hitbox for easy tapping.
- Open **Калибровка символов** to record personal symbols and **Настройки pie-menu**
  to tune the pressure menu.
- Draw a wave under ink and choose **Быстро выделить** for +75% stroke width and
  the theme's red. Its menu then offers **Изменить цвет** (theme/HEX) and the width slider.
  Choose **Создать CallOut** on a rectangle for a 12% backdrop. Double-tap an ink
  group's bounding box or a rectangle's frame to edit it again.

See [file links and Graph](docs/FILE_LINKS.md), [field tools](docs/FIELD_TOOLS.md), [contextual actions and stroke links](docs/ALTERNATIVE_ACTIONS.md)
and [flashcards](docs/FLASHCARDS.md), plus [colors and CallOuts](docs/COLORS.md) and
[symbol recognition](docs/SYMBOLS.md), for detailed behavior and developer notes.
These guides are currently in Russian.

## Development

### Requirements

- [Bun](https://bun.sh/) — the current development environment uses **1.3.14**.
- Git and access to the private GitHub repository.
- Obsidian for testing the actual plugin interface.

The current build has no npm dependencies to install. Obsidian supplies its plugin
API at runtime, and Bun bundles the local CommonJS modules.

```sh
# Build the background worker and Obsidian plugin bundles
bun run build

# Run the existing automated suite
bun run test
```

The test command covers engine behavior, recognition, field tools, links, input
routing and plugin registration. It does not replace testing inside Obsidian.

`bun scripts/runtime-smoke.js` checks the bundled worker and round-trips a generated drawing.

### Repository map

```text
engine/             Vector document model, VDB, geometry, recognition and tools
src/                Obsidian integration, canvas, input, menus and link UI
native/             Windows Ink helper source and checked-in binary
scripts/            Tests and build tools
docs/               Guides and artwork
main.js             Built Obsidian plugin
engine-worker.js    Built desktop background worker
manifest.json       Obsidian plugin identity and compatibility
styles.css          Plugin styles
default_templates.json  Default symbol templates
```

## Third-party components

Recognition data, recognizer adaptations, Hershey font data and Feather icons
have their own notices. See [THIRD_PARTY_NOTICES.md](docs/THIRD_PARTY_NOTICES.md),
[DETEXIFY-ODbL.txt](DETEXIFY-ODbL.txt) and [FEATHER-LICENSE.txt](FEATHER-LICENSE.txt).

---

**Graphite** · Developed by Allotrope · [DM-13-Prod/graphite](https://github.com/DM-13-Prod/graphite)
