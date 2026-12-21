<p align="center">
  <img src="docs/assets/graphite-banner.svg" alt="Graphite — A pen-first vector canvas for Obsidian" width="960">
</p>

<p align="center">
  <strong>Write freely. Give your ideas structure.</strong><br>
  A pen-first vector canvas for Obsidian.
</p>

<p align="center">
  <strong>English</strong> · <a href="README.ru.md">Русский</a><br>
  Private development · v0.21.1 · Obsidian 1.5+ · Built with Bun
</p>

---

## Meet Graphite

Graphite brings handwritten notes, sketches and structured diagrams into your
Obsidian vault. Start with ink, then move, reshape and connect your ideas without
leaving the canvas.

New drawings default to **Полный GRPH** (lossless). Under **Хранение и перенос →
Формат новых конспектов**, choose **Полный JSON** for readable text and Git, or opt
into **Компактный GRPH** to save more space. Compact keeps every point and may
round coordinates only when it saves space and the stroke passes the visual
checks. Restoring the original precision requires a backup.

Existing `.graphite` and `.gph` drawings keep their format and profile. The
[converter](docs/format/README.md) compares all three sizes before you change
a drawing, folder or vault. Graphite reads GRPH 1.0 and 1.1 and writes
[GRPH 2.0](docs/format/grph-2.0.md) on the next binary save.

**Update every device before saving GRPH or attaching a website.** Graphite
0.19.6 reads v6 JSON. The first save with a website uses schema 7. Removing
links or converting to JSON preserves v7. Older readers need the verified
[pre-upgrade copy](docs/format/README.md#drawing-recovery) in a compatible format.

### Writing and navigation

- Beginner mode is on by default. The small translucent hint at the bottom right fades between instructions for the current shape, symbol or Pie action. You can draw through it. Toggle it under **Управление → Подсказки**.
- Under **Внешний вид → Холст → Курсор холста**, choose a crosshair, a hollow or filled 6 px dot, or no cursor.
- The zoom button keeps the center of the visible canvas fixed. It cycles through **100 → 149 → 50 → 100%** on a free canvas and **149 → 200 → 100 → 149%** on A4. Starting a pan finishes the selected step so the next click continues the cycle. After a manual change away from the base zoom, the first click restores the base.
- Unlinked strokes stay at their usual opacity on a single tap. Double-tap tagged, colored or width-adjusted strokes to edit them.
- You can start writing while a pen adjustment or reset is saving. Each stroke uses the last confirmed settings at contact. A status message appears after 300 ms if the save is still pending.
- To [attach a website](docs/FILE_LINKS.md#сайты), circle the strokes with an ellipse, choose **Ссылка на заметку/файл**, paste an HTTP or HTTPS address and press Enter.

### What it can do

| Feature | Details |
| --- | --- |
| **Pen-first writing** | Pressure-aware ink, pen gestures and a pressure-activated pie menu with two independently configurable pages for tools, pens and pen settings. |
| **From ink to geometry** | Lines, corners, rectangles, ellipses, waves and arrows, with structural snapping. |
| **Personal symbols** | Calibrated symbol recognition with automatic, suggestion-only and off modes; original ink can be restored. |
| **Structured ink fields** | Sparse VDB occupancy grids group strokes into editable fields; transform, scale, separate and merge them. |
| **Make room with spacing** | Shift wet and compiled ink in four directions, keeping enclosed content together, with a live preview and one Undo step. |
| **Connections between strokes** | Create stroke-to-stroke links with target previews and navigation. |
| **File links and Graph** | Multiple file destinations per ink group, native drawing nodes, backlinks and rename-safe undo/redo. |
| **Tags on handwritten ink** | Assign multiple tags, edit local bindings, and find drawings with native `tag:` search (verified on Obsidian 1.15.1 desktop). |
| **Spatial flashcards** | Turn a recognized rectangle into a concealed answer; tap to reveal it, then write normally. Nested cards, link previews and viewport reset are supported. |
| **Live Markdown in frames** | Embed a whole note, heading or block, annotate above it, and enter a separate reading mode. Previous ink stays in persistent, restorable reserves. |
| **Reversible stroke thickness** | Adjust selected ink from +0% to +150% with live preview, compact controls, and double-tap re-editing. |
| **Theme-aware ink and CallOuts** | Assign 12 live theme roles or exact HEX colors; re-edit fixed ink groups and add 12%-opacity rectangle backdrops. |
| **Comment pen** | Separate muted ink at 50% opacity, temporary showing while writing, and remembered visibility for each file. |
| **Room to think** | Notebook-style grid paper or a free dotted canvas, with smooth zoom, scrolling and panning. |
| **Editable documents** | Undo/redo, background processing on desktop and vector data stored inside the drawing file. |

## Project status

Graphite is under active private development. The current plugin version is
**0.21.1**, with **Obsidian 1.5.0** as the declared minimum version.

- The installed plugin is currently named **Graphite Files**; its ID and folder
  are `graphite-files`. The product and repository are called **Graphite**.
- Graphite uses Russian when Obsidian is in Russian and English otherwise.
  Choose a language under **Appearance → Interface language** to override this
  for the vault. Reset the setting to follow Obsidian again.
- The current build targets desktop Obsidian (`isDesktopOnly: true`). Electron
  uses an embedded Chromium worker; macOS and Linux use standard Pointer Events
  for pen input, while Windows can also use Raw Input.

In 0.19.6, VDB fields and connections appear only while using [field tools](docs/FIELD_TOOLS.md) by default. Paperclip bridges gaps of up to six voxels.

Version 0.19.5 introduces a compact, flat start screen with theme-aware semantic
icons, a fully visible embedded AVIF banner and actionable offline release news.
The 640 px screen places both columns close to the banner. “Новости Allotrope” takes
33% of the wide layout, with matching icons and no descriptions
or versions. Paper choices are just 4 px apart. The heart and support label remain
alongside the tighter Lava top badge, with a heart beat and sparks before following the link.
The heart stays filled for the Obsidian session; community icons and names share the hover accent.
The canvas stays locked while the screen is open; a left/right click or pen tap on
the surrounding canvas only fades it out. News opens
local release details or the relevant Graphite settings. Splash entry and release
opening/closing animate smoothly and respect reduced motion. Discord and Telegram
show “Coming soon” until their destinations are available. Choosing a sheet is
remembered after Undo and reopening an empty file. Content and assets are maintained
through a dedicated catalog; see the [start-screen guide](docs/SPLASH-0.19.5.md).

Version 0.18.7 groups all 62 settings with detailed help, searchable aliases,
keyboard-accessible option lists and theme-aware controls. Stable 6/8-sector Pie
and shape-layout editors add visible drag-and-drop; the isolated Pie test pad
automatically uses the current draft. Calibration opens Parameters first, with
directional transitions to Recording and retained unsaved strokes during navigation.
Optional symbol packs now gate recognition; upgrading old settings keeps the
previously available 28 signs.
Recognition controls apply at packet boundaries; drawing format v6 preserves
each document's field profile. Calibration is nonblocking.
Appearance controls add independent Pie page colors, a Graphite UI accent, base
handwriting and accent-pen colors, quick-highlight styling and configurable pen
reset defaults. Preview, drawing Pie and test-pad color effects share 320 ms motion.
The factory profile uses 50% pen smoothing, 2 px pen width and 16 px cells, with Windows native
input and **Huion Fix** initially off; upgrades preserve explicit previous choices.
It also includes the Huion false-lift, delayed context-menu and single-use Pan
recovery fixes, and compositor-based Pie entry. Synthetic input scenarios are
covered automatically; physical Huion behavior still needs hardware verification.
See the [changelog](docs/CHANGELOG.md) for current changes and limits.
See the [0.19.5 release notes](docs/RELEASE-0.19.5.md) for downloads and upgrade details.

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
The current build embeds its renderer worker in `main.js`, so a standard
three-file install (`main.js`, `manifest.json`, `styles.css`) also supports background
processing. The splash banner is embedded too; it needs no separate runtime asset.
`engine-worker.js` remains available for standalone engine checks.

### Install or update from a release

Download **`graphite-<version>-plugin.zip`** from the
[latest published release](https://github.com/DM-13-Prod/graphite/releases/latest).
Published packages can trail the development version; use the clone instructions
above for the current checked-in build.
With Obsidian closed, extract its `graphite-files/` folder into the vault's
`.obsidian/plugins/` directory, replacing plugin files. The archive includes the
background worker, default templates and third-party notices; it omits personal
`data.json`, so an update preserves existing settings and calibration.

From 0.20.0, the separate **backup ZIP** includes the plugin source, build script
and offline converter.

## Getting started

The first drawing in a new vault opens a welcome screen. Choose **Start setup**
for five steps: pen and tablet, writing aids and paper, appearance, menu placement,
and optional online content. Select **Let’s go!** at the end, or **Finish with
recommended settings** on the welcome screen or at any step.
Recommendations keep your choices and select Windows Native on Windows if you
haven't picked a pressure source. Online options start off and make no downloads.
If you close the tab, Graphite saves your progress locally and resumes on the same
step. Settings take effect when you finish. Existing vaults skip the wizard.

Try **Быстрая настройка** above the zoom indicator while you write. A one-time
hint points to this button as soon as your first canvas is ready. Use **Я готов → Уверен?**
to hide it. Under **Гайды и начало работы** in Graphite settings you can bring
the button back or run setup again. See the [settings guide](docs/SETTINGS.md).

### On the canvas

- Choose notebook grid paper or a free dotted canvas when setting up a drawing.
- Write with a pen, or use the mouse for basic drawing. Pause to let the engine
  process ink into geometry and fields.
- Use the pressure pie menu or Obsidian commands **Режим трансформации**,
  **Ножницы** and **Скрепка** to move/scale, separate or merge fields.
- With Pie open, tap and release the **lower pen button / `F9`** to switch to
  the **alternative** page; tap again to return to the main page. Its colors inherit
  from the main page until customized in Appearance. Either
  page accepts tools, pens and pen settings. In the default layout, the alternative
  upper-right **Сглаживание** (“Smoothing”) sector previews a slider. Lift to pin it, then
  adjust with a separate contact; releasing commits and closes the panel.
  **1€ Filter smoothing defaults to 50%**, ranges from 0–100% in 5% steps,
  and is shared by all three pens and drawings across restarts. It affects new
  strokes only; 0% bypasses the input filter. See the [Pie-Menu guide](docs/PIE_MENU.md)
  for keyboard controls, cancellation and pen-driver recovery rules.
  The filter also suppresses hand tremor during movement. Deferred recognition
  runs in a persistent desktop worker to keep it out of UI frames.
- Choose **Раздвинуть** (“Make room”) in the bottom pie sector or commands to shift
  content in four directions. Releasing applies the result and returns to writing.
- Hold `F9` and move the mouse **without clicking**, or hover the pen and move it
  to pan. A short press accepts a symbol suggestion or opens a shape's menu.
- Use `Ctrl` + mouse wheel to zoom. `Esc` cancels a gesture/menu; another `Esc`
  returns from a tool to writing.
- Draw a rectangle and choose **Создать флеш-карточку** (“Create flashcard”) in its
  contextual menu. Tap inside to reveal; use the external **×** to hide the answer.
  Double-tap the frame to open its menu, including removal while preserving the frame and ink.
  The frame has a wider, zoom-independent hitbox for easy tapping.
- Open **Settings → Graphite Files → Открыть настройки плагина → Открыть**.
  The **Настройки pie-menu** command opens Pie-Menu settings. To show the
  **Калибровка β** section and the **Калибровка символов** command, choose
  Auto or Suggest under **Распознавание → Режим форматирования β**.
- Draw a wave under ink and choose **Быстро выделить** for +75% stroke width and
  the theme's red. Its menu then offers **Изменить цвет** (theme/HEX) and the width slider.
  Choose **Добавить заливку** (“Add fill”) on a rectangle for a 12% backdrop. Double-tap an ink
  group's bounding box or a rectangle's frame to edit it again.

### Tablet and touch controls

Select your tablet or pen under **Оборудование → Профиль устройства** in Graphite
settings. The default is a two-button pen. For Huion or Wacom on Windows, enable
Windows Ink and map **lower → F9**, **upper → F8** in the driver's Obsidian profile.
To change both keys, go to **Управление → Планшет и перо → Обучить раскладку**.
Press and release the lower key, then the upper key. The second release saves the
pair. Use **Отменить изменение** to undo, or ↺ to restore F9/F8. The same pair applies
to all profiles on this device in this vault. Huion Fix is a separate setting.

Choose two different physical keys: F1–F24, A–Z, digits, supported punctuation,
Space (including legacy drivers) or the numeric keypad with Num Lock on. Match the
keys in the driver and make sure it sends key-up when you release the button. On
Surface or a single-button pen, keep the native side button. Expand **Клавиши
управления с клавиатуры** to change the independent keyboard shortcuts.

| Action | Two buttons (including Huion/Wacom) | Surface / single button |
| --- | --- | --- |
| Context action | Lower click | Single side click; waits 250 ms for a second click. Writing cancels the wait. |
| Toggle sketch | Upper click | Double side click |
| Quick Edit | Hold upper for 250 ms | Hold side for 250 ms; lift the tip between edits |
| Pan | Lower + movement | Two fingers or F9 + movement |
| Change an open Pie page | Lower click | Immediate side click |

The two shortcuts retain their separate roles in every profile. Hold the tip still to
open Pie. The reverse tip erases entire strokes from first contact; lift to commit
one Undo step. Two fingers pan and pinch together; **tap with two to undo, three
to redo**. Pen contact stops inertia and takes priority over touch. Only the
**Microsoft Surface** profile shows the gesture and palm rejection settings
under **Управление → Сенсорный экран**.

Use **Управление → Диагностика** to check which signals actually arrive. Some
drivers report buttons only on contact. See the [hardware checks and 15-second
trace guide](docs/TABLET-ACCEPTANCE.md).

### Settings and drawing profiles

The left navigation stays on the left in narrow windows. Ordinary controls save
when an edit finishes; menu layouts use independent **Apply / Cancel** drafts.
Closing with an unapplied layout offers Apply, Discard or Back. Search opens and
focuses the matching control. The Pie test pad has its own pen/tool state.

Missing symbol samples disable symbol recognition temporarily, while writing,
geometry and tools remain available. Resetting preferences preserves personal
samples and the immutable legacy drawing baseline.

VDB defaults affect new drawings. Existing drawings retain their own profile;
**«Применить профиль и перестроить поля текущего рисунка»** explicitly rebuilds
the current document in one Undo step without scaling ink or re-recognizing it.
Older files open without being rewritten and become v6 on their next save without websites.
See [settings and migration](docs/SETTINGS.md) for
the factory profile, device storage and compatibility details.

### Make room

Choose **Split Tool**, touch the canvas at the spacing boundary, and drag right,
left, down or up. The instructions appear on the button at the bottom of the
canvas. Tap it to return to writing. The preview includes offscreen content, wet ink and compiled
fields. Direction can change during the same gesture; stable axis tracking keeps
small sideways drift from switching it accidentally. Guides show the original
boundary and the current displacement.

Rectangles, ellipses and their enclosed content move as whole groups, including
nested containers. Ordinary text fields can split at the boundary. Tags, CallOuts,
flashcards, Markdown embeds and their reserves follow their owners. Notebook
paper constrains the shift at its top and side edges and extends downward.

Release to apply one Undo step and resume the selected pen. `Esc`, a pan or lost
contact cancels the preview; a tap, empty selection or zero shift creates no edit.
See [field tools](docs/FIELD_TOOLS.md#раздвинуть) for detailed interaction rules.

### Comment pen

The upper-left pie sector selects **Перо комментариев** (“Comment pen”); choosing
it again returns to the primary pen. The lower-left sector switches primary and
accent pens, or goes directly from comments to the accent pen. `Esc`, panning and
field tools preserve the selected pen.

Comment ink uses the theme's muted color at 50% opacity by default. Recoloring
keeps its type and opacity. Comments attach to ordinary ink and to one another
using the same field settings, including after compilation and a writing pause.
They move with their field even when hidden; recognition keeps the two ink types
separate. Hidden comments do not enlarge the visible VDB or transform frame.

Comments start hidden. An **eye button** beside the zoom indicator appears when
the active drawing contains comments and remembers manual visibility per file,
including after restart or rename. Selecting the comment pen temporarily shows
them and disables the toggle; changing pen restores the manual state. Open views
share the file preference, while temporary showing stays local to each view.
Toggling does not change drawing data, Undo, canvas size, zoom or camera position.

Ink fades and the eye's slash draws or erases along its path over **120 ms**.
Rapid taps reverse the transition, reduced motion settles it immediately, and
visibility changes reuse existing ink layers. Press `Enter` or `Space` to activate
the focused button. Screen readers can announce its state and action.

Hidden comments cannot be erased or directly activate links or menus. Closed
flashcard answers stay concealed, including when their frame is a comment.
See [comment visibility](docs/FIELD_TOOLS.md#видимость-комментариев) for details.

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
Choose **Управление → Расположение меню → Сторона новых меню** to place indicators
and menus to the left or right of the ink. Near an edge Graphite uses the available
space. Sections slide in from the side the menu opened on; Back reverses the
direction. The shell smoothly adjusts its height and vertical
position over the same 220 ms without stretching content. Reduced motion skips these transitions.
Child editors slide out from their parent. Tags share the file catalog's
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

Drawings save as **v6** until the first publication of a website upgrades them to **v7**.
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

# Run setup, quick settings and menu placement tests only
bun run test:setup
```

The test command covers engine behavior, recognition, field tools, links, input
routing and plugin registration. It does not replace testing inside Obsidian.

Pressure defaults to **Pointer Events**. Under **Оборудование** (Hardware),
Automatic also uses Pointer Events. Choose **Windows native** here or use the
first-run recommendations for stationary Raw Input pressure on Windows.
Separately, **Диагностика Windows Native**
allows the helper to collect extra HID signals during a requested input trace.
HID button reports are diagnostic only. macOS and Linux keep Pointer Events.
Source changes wait for idle input. `bun run build` includes the complete, readable `Program.cs` and
`Lifetime.cs` sources from `native/pen-pressure-helper/` at the top of `main.js`
and leaves both JavaScript bundles unminified. Loading the plugin creates no
helper process. With native input enabled on Windows, the first consuming canvas
or Pie-menu settings pad schedules startup with `requestIdleCallback` (a 1-second scheduling timeout,
or a deferred timer on hosts without that API). The system Windows PowerShell
host then compiles the sources with `Add-Type` and the installed .NET Framework.
The UI never awaits compilation; Pointer Events stay active while startup is
queued, during compilation and after a compiler/host error.

Canvases, the Pie test pad and opt-in traces share one process. Releasing the last consumer or unloading the
plugin cancels queued work and terminates a running helper; stale callbacks cannot
restart it. Before either compilation, the host installs an owner-process watcher
and a kill-on-close Windows Job Object to cover compiler descendants as well.
Stdin EOF also ends the helper independently of its UI message loop. A missing
`ready` handshake within 5 seconds of spawning disables native input for the open
surfaces, preserving standard input.

There is no bundled executable, encoded binary, runtime download or dependency
installation. The .NET compiler can create temporary files in the system temp
directory and normally removes them after compilation; forced termination can
interrupt that compiler cleanup. Nothing is written into
the plugin directory by this path. macOS and Linux never start PowerShell or
request compilation. Automated host-isolation checks cover those paths; physical
macOS testing is still pending. Current Obsidian targets Windows 10/11. See the
[helper guide](native/pen-pressure-helper/README.md) for lifecycle details and
physical verification. The settings pad labels native readings **Windows Raw Input**.

The disabled Windows Ink handwriting-to-text integration has been removed.
Geometry and symbol recognition, and text already saved in drawings, remain supported.

### Package a release

After building, testing and committing a release, Python 3 can package that exact
commit into an existing, empty directory outside the repository:

```sh
python scripts/release.py --ref HEAD --output /path/to/empty-release-directory
```

The packager verifies matching manifest/package versions, creates install and
source backup ZIPs with a top-level `graphite-files/` folder, copies the five
standalone runtime assets and verifies `SHA256SUMS.txt`. The backup follows the
commit's `export-ignore` rules in `.gitattributes`. Packaging requires Git 2.40+.

`bun scripts/runtime-smoke.js` checks the bundled worker and round-trips a generated drawing.

### Repository map

```text
engine/             Vector document model, VDB, geometry, recognition and tools
src/                Obsidian integration, canvas, input, menus and link UI
native/             Windows Raw Input pen-pressure helper source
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
The build preserves their complete text in both JavaScript bundles; release ZIPs
also include the separate notice files.

---

**Graphite** · Developed by Allotrope · [DM-13-Prod/graphite](https://github.com/DM-13-Prod/graphite)
