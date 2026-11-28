<p align="center">
  <img src="docs/assets/graphite-banner.svg" alt="Graphite — A pen-first vector canvas for Obsidian" width="960">
</p>

<p align="center">
  <strong>Write freely. Give your ideas structure.</strong><br>
  A pen-first vector canvas for Obsidian.
</p>

<p align="center">
  <strong>English</strong> · <a href="README.ru.md">Русский</a><br>
  Private development · v0.15.5 · Obsidian 1.5+ · Built with Bun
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
| **Live Markdown in frames** | Embed a whole note, heading or block, annotate above it, and enter a separate reading mode. Previous ink stays in persistent, restorable reserves. |
| **Reversible stroke thickness** | Adjust selected ink from +0% to +150% with live preview, compact controls, and double-tap re-editing. |
| **Theme-aware ink and CallOuts** | Assign 12 live theme roles or exact HEX colors; re-edit fixed ink groups and add 12%-opacity rectangle backdrops. |
| **Room to think** | Notebook-style grid paper or a free dotted canvas, with smooth zoom, scrolling and panning. |
| **Editable documents** | Undo/redo, background processing on desktop and vector data stored inside the drawing file. |

## Project status

Graphite is under active private development. The current plugin version is
**0.15.5**, with **Obsidian 1.5.0** as the declared minimum version.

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
  Choose **Добавить заливку** (“Add fill”) on a rectangle for a 12% backdrop. Double-tap an ink
  group's bounding box or a rectangle's frame to edit it again.

### Double-tap editors

Frame menus keep frequent actions at the top and group settings under
**Встраивание** (Embed), **Флеш-карточка** (Flashcard), **Заливка** (Fill) and
**Резервы** (Reserves), with at most six root rows. Ink menus follow **Canvas link →
File links → Tags → Color → Thickness**. The thickness slider expands with the same
animation as the Alt-menu, revealing its label, value and endpoints during adjustment.
**Back** restores the previous scroll position and launcher focus. Narrow panes hide
the parent while a child editor is open; scrolling a menu never draws or pans the canvas.
Root menus unfold downward with the divider below their title and description 4 px above
the drawing cursor's top edge at the second tap, clamped to the pane.
Entering a section slides the new page over the previous one from right to left;
Back reverses the direction. The shell smoothly adjusts its height and vertical
position over the same 220 ms without stretching content. Reduced motion skips these transitions.
Separate editors fade in and rise by 7 px over 160 ms. Tags share the file catalog's
dimensions, rows and placement; live updates and resizing do not replay the entrance.
Double-tap and Alt-menus close with a quick 100 ms fade. Input is released immediately,
so the next stroke can begin while the noninteractive visual copy disappears.

### Embed a Markdown note

1. Draw a rectangle, open its contextual menu, and choose **Встроить заметку**
   (“Embed note”). A double-tap on any saved rectangle opens the same frame actions.
2. Use the same searchable file-tree menu as file links, then tap a Markdown file to review it.
   **Вся заметка** (“Whole note”) is the default;
   select a heading or enter a `[[Note#^block]]` link for a smaller fragment.
3. Check the canvas preview and confirm. Fully enclosed ink moves to a persistent
   reserve inside the drawing; crossing strokes and fields stay whole on the canvas.
   Opening, previewing, going Back or pressing `Esc` does not edit the document.
4. Write above the passive Markdown normally. Double-tap inside the embed to read,
   drag with the pen or mouse to scroll both axes with inertia, and follow links.
   Hold text with the pen, touch or left mouse button, then drag to select; edges
   auto-scroll the selection. Shift + mouse drag also selects text. The wheel scrolls
   smoothly; Shift + wheel scrolls horizontally.
   Every visible embed joins reading independently, including frames appearing while panning.
   A tap, scrolling, selection, a link or keyboard focus brings the interacted page
   and its frame forward with a 240 ms sweep across the overlapping area, preserving
   each page's scroll position. Pages stay stationary and opaque throughout the transition.
   Double-tap outside all reading embeds, press **К письму** or use `Esc` to return
   to writing. Pages and nested blocks smoothly scroll to the top and local ink reappears. Double-tap
   the frame itself for management. Checkboxes remain read-only.

Text always stays upright, regardless of the frame's drawing direction or rotation.
Enlarged text is repainted at screen scale to stay crisp without changing line wrapping.
Small frames show moderately reduced content; normal frames keep the usual font size.
The filename appears inside the page in a compact header, sits closely above the
first content line, and scrolls away with the text.
The frame menu's **Встраивание → Сделать сворачиваемым** (“Embed → Make collapsible”) configures a compact
multiline filename plaque and a full-size reading page in two preview stages.
Move and resize each independently using corners or edges; the expanded page always
contains the plaque. Opening and closing take 240 ms; the frame follows the page
without stretching its stroke. Double-tap an expanded page to collapse it while
staying in reading, even after the last page closes; double-tap a plaque to reopen it.
The selected page progressively covers the previous page without moving either one.
Leaving reading collapses all open pages. Transform previews use compact
controls without an instruction panel. The same menu can reconfigure the sizes or restore the original ordinary embed.
Reading uses plugin-styled scrollbars, including nested code and tables. Space and
navigation keys scroll without leaving reading; other buttons and focus changes keep the mode active.

The **Встраивание** (Embed) section also changes/removes the embed and opens the native Markdown editor
beside the drawing; **Резервы** (Reserves) restores ink in place or beside the frame. The
**Резервы рисунка** (“Drawing reserves”) pane action/command includes reserves whose
frames were deleted. Replacing the source keeps existing reserves and annotations;
live source edits do not move handwriting along with words.

Drawings now save as **document format v4**, with support for older documents.
Markdown text stays in its source note. See [Markdown embeds and reserves](docs/MARKDOWN_EMBEDS.md)
for source limits, heading ambiguity and the data model.

See [file links and Graph](docs/FILE_LINKS.md), [field tools](docs/FIELD_TOOLS.md), [contextual actions and stroke links](docs/ALTERNATIVE_ACTIONS.md)
and [flashcards](docs/FLASHCARDS.md), plus [Markdown embeds and reserves](docs/MARKDOWN_EMBEDS.md), [colors and CallOuts](docs/COLORS.md) and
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
