# Changelog

## [1.1.3] - 2026-12-26 (Community Edition)

[GitHub release](https://github.com/Allotrope-Labs/graphite-community/releases/tag/1.1.3) · [Obsidian directory](https://community.obsidian.md/plugins/graphite-community)

- Updated the setup wizard, settings, scrollbars and Pie menu to work with older Obsidian Desktop versions without forcing theme overrides.
- Refined how the canvas switches between live strokes and saved ink, including Whisper Ink visibility and selection previews.
- Pinned the build compiler across Windows and Linux and updated the lint dependency chain to resolve two minimatch advisories.
- Obsidian’s automated review reproduced the release `main.js` byte for byte and found no vulnerable dependencies. Warnings dropped from 102 to 2: the 5 MB Sync Standard limit and direct filesystem access.

## [1.1.2] - 2026-12-26 (Community Edition)

### Changed

- Obsidian now shows **Graphite Community Edition** in the plugin list. Updating from Community 1.1.1 keeps the `graphite-community` folder, settings and hotkeys.

### Fixed

- Community no longer mistakes the unrelated Graphite task manager for Graphite Full. The [transfer tool](../scripts/switch-edition.js) recognizes both Community display names and checks the author before copying settings.

## [1.1.0] - 2026-12-25

- [Intent Hold](RELEASE-1.1.0.md) lets a stationary pen open the Pie menu when Pointer Events stop reporting pressure shortly after contact. It works in Pointer Events and Automatic modes without changing ink pressure.
- Set the minimum pressure and packet limit per device. A limit of zero turns Intent Hold off. Existing pressure and movement settings are preserved.
- Noti’s icon now lifts straight up when you hover over its Pie-menu slot.

## [1.0.4] - 2026-12-25

- [Sketch mode](RELEASE-1.0.4.md) keeps slow and medium-paced hatching as ink and recognizes short, quick scratch-out gestures. Regular writing mode is unchanged.
- On Windows, the cursor no longer jumps to the parked mouse position on pen lift. It follows the mouse sooner when the pen leaves tablet range.
- Illustrated Quick Guides are available in [English](QUICK_GUIDE.md) and [Russian](QUICK_GUIDE.ru.md).

## [1.0.3] - 2026-12-24

- [Wave selection](RELEASE-1.0.3.md) follows the nearest line more closely, keeps dots, crossbars and punctuation with the text, and includes hatching inside hand-drawn outlines.
- Quick highlight no longer brings back a faded wave after a color reset.
- Handwritten `I` and `T` are less likely to turn into shapes. Pie-menu sectors stay opaque when opening or switching pages.

## [1.0.2] - 2026-12-23

- [Discord and Telegram](RELEASE-1.0.2.md) are now available on the start screen, in **About**, and in the community and wizard cat stories. Links open only when selected.

## [1.0.1] - 2026-12-23

- The plugin ID, package name and installation folder are now `graphite`. [Upgrade instructions](RELEASE-1.0.1.md#upgrading) cover preserving settings and custom hotkeys.
- Import device preferences, setup drafts, hints and cached feeds from the previous ID in the same vault.

## [1.0.0] - 2026-12-23

**First public release** for Obsidian Desktop. [Install via BRAT or download the plugin ZIP](RELEASE-1.0.0.md).

### Added

- **Advanced** settings for native Graph, Search and Backlinks, Breadcrumbs compatibility, isolated query matching and deferred startup.
- A handwritten closing letter in the built-in Welcome tutorial and a wizard cat drawing challenge on the start screen.

### Changed

- Recommended settings now preserve your choices for network access and Windows Native pressure. Both start off in new vaults. The Windows helper pauses when Graphite loses focus.
- With network access enabled, Graphite checks at startup, then every 6 hours for news and funding and every 24 hours for the Hall of Fame.
- The funding chart now lives in **About**. Existing Welcome sheets keep your edits and their Hall of Fame follows the divider.

## [0.22.0] - 2026-12-23

- [Release notes and installation](RELEASE-0.22.0.md). Pan and zoom large drawings and follow ink links more smoothly. Graphite reuses prepared strokes and avoids rebuilding Markdown frames during camera movement.
- Try the built-in tutorial after choosing paper. Continue an existing copy, skip with a second click, or install it later from **Guides & setup**. Replacing the tutorial requires separate confirmation.
- **Network settings** now follows **Guides & setup**. Optional updates to news, funding totals and the handwritten Hall of Fame are off by default. **Finish with recommended settings** enables them after setup is saved. Turning them off stops checks and keeps the last saved data. Hall of Fame updates never rewrite the tutorial. [How to stay offline](GUIDE.md#optional-network-access).
- Open **About** at the bottom of Graphite settings to see the installed version, the same funding chart as in Welcome, a support link, licences and third-party notices. The page works offline without installing the tutorial.

## [0.21.1] - 2026-12-21

- [Release notes and upgrade instructions](RELEASE-0.21.1.md). Update all clients before saving shared GRPH drawings: the next binary write uses GRPH 2.0.
- The display name is now Graphite. The plugin ID and installation folder remain `graphite-files`.
- Show the Quick setup hint once on the first editable canvas, after paper selection if needed.
- Wait 300 ms before the first welcome. Resume saved drafts and reopen setup immediately.

## [0.21.0] - 2026-12-20

### Added

- Set up your pen, paper, writing aids, appearance and menu placement before opening the first drawing in a new vault. Resume a local draft or finish with recommendations that respect your choices. Online content preferences are saved for future use; no downloads are made.
- Adjust common settings above the zoom indicator while trying out the canvas. A one-time hint points to the shortcut on the next drawing open. Hide it with **Я готов → Уверен?** and restore it or replay setup under **Гайды и начало работы**.
- Choose the left or right side for ink indicators, context menus and nested editors. Menus adapt to the space at the edge of the pane.

### Changed

- New two-button pen profiles use `F9` for the lower button and `F8` for the upper button. Existing bindings are preserved.
- Settings schema 5 records setup completion per vault. Upgrading an existing configuration skips first-run setup.

## [0.20.4] - 2026-12-19

### Changed

- Update ink fields as you write and animate ellipse growth around enclosed handwriting.
- Reuse visible ink and field geometry during camera movement, selection previews and Quick Edit. Large moves and spacing adjustments preview before committing a single history step.

## [0.20.1] - 2026-12-16

### Added

- Attach website links to handwriting. Update Graphite on all devices before saving the first website link in a drawing. These drawings require JSON schema 7 or GRPH 1.1.
- Get contextual hints while learning canvas gestures and keep pen preferences between sessions.

### Changed

- Pie confirms a pen selection sooner while keeping recovery for delayed Huion button events. Panning and the Pie pointer share updates across samples within a frame.
- Find scratch erasing under **Управление → Ластик**.

### Fixed

- Reduce accidental erasing of cursive letters and bound recognition work on long strokes.
- Keep an arrow attached to its original ink when cutting a later paperclip connection.

## [0.20.0] - 2026-12-16

**Compatibility:** Graphite 0.19.6 reads JSON only. Keep using JSON until all devices support GRPH 1.0. Before downgrading, select JSON for new drawings and [convert existing GRPH files back to JSON](format/README.md) in 0.20.0.

### Added

- Verify, import, export and convert drawings in **Хранение и перенос**. Review the file list and space estimate before converting a folder or vault. Resume interrupted work from the journal or recover a verified backup.
- Use the [offline Python tool](format/README.md) to check drawings and convert between GRPH and JSON without Obsidian.
- Open the same drawing in multiple tabs with a single writer. Recover local edits separately after an external change.

### Changed

- New drawings default to GRPH 1.0. Graphite respects an explicit JSON preference and preserves the format of existing `.graphite` and `.gph` files.
- Large canvases can render individual visible strokes within a field. The editor keeps the full geometry for tools and history.
- The release backup ZIP contains buildable source and the offline converter.

### Fixed

- Changing a linked drawing clears stale previews even when its links stay the same. Missing or ambiguous flashcard frames block the preview.

## [0.19.6] - 2026-12-16

### Added

- Sketch mode and quick field editing from the upper pen button or F8.
- Geometric checkboxes, better pen-up fitting and two-step Undo for recognized shapes.

### Changed

- VDB fields, wet previews, bindings, bridges and dotted connections now fade in for Transform, Scissors, Paperclip and Spacing. Fields keep updating while hidden.
- Permanent display defaults to off on installation and upgrade. Enable “Показывать VDB” in the field settings to keep the overlay visible while writing.
- Paperclip now fills gaps of up to six voxels with a continuous field, without a solid line over the bridge. Larger gaps use a dotted connection.
- Large drawings use incremental background processing, reusable ink paths and cooperative saving. Symbol calibration uses seven examples per symbol.
- Link taps give immediate feedback. Navigation highlights separate targets underneath the ink and respects reduced motion.

### Fixed

- Center linked handwriting across word spaces, including near page margins and growing canvas edges. Keep the current zoom and leave visible targets in place.
- Preserve independent calibration profiles across interrupted worker jobs and fallback compilation.

## [0.19.5] - 2026-12-11

### Added

- Actionable offline news: open built-in release details or go directly to
  Graphite's Appearance and Pie settings, then return focus to the source news item.
- A dedicated content catalog, embedded-asset registry and semantic icon fallbacks
  for older Obsidian versions. News and community destinations can be updated
  without changing the screen component.

### Changed

- Use a compact, flat start screen with theme tokens, small radii and a maximum
  width of 640 px, with both columns closer to the banner, paper rows from 56 px and
  only 4 px between the paper choices.
  Give the wide content area a 336 px minimum height, keeping both columns
  top-aligned and extra space below their content (about 559 px overall).
  The “Новости Allotrope” column occupies 33% of the wide layout; entries show
  titles with matching newspaper icons, without descriptions or versions. Narrow panels stack sections.
  Add a subtle 1 px separator below its heading.
- Start the left column with “Новый лист”, removing the Graphite/version row and
  moving the heading, description and paper choices up.
- Show the complete embedded AVIF banner at its original 1940:500 proportions.
- Keep the Lava top badge alongside the heart and “Поддержать” label. Discord and
  Telegram display an inactive “Скоро” state until their destinations are available.
- Fill the support heart and accent the Lava top wordmark on hover/focus. Activate
  support with a heart beat and curved sparks before opening the link once after
  a short pause; reduced motion skips the effects. Keep the heart filled after
  activation throughout the Obsidian session, including other sheets and windows.
- Tighten the left edge of the Lava top badge and accent both community icons and
  names on hover/focus.
- Animate eligible-sheet entry over 260 ms and release details over 220 ms;
  fade release details out over 180 ms while retaining modal input ownership.
- Fade the start screen out over 220 ms. A left/right click or pen tap on the
  surrounding canvas dismisses it without drawing or changing the document.
- Support native buttons/links, local arrow and Home/End navigation, live reduced
  motion, increased font sizes, short-panel scrolling and detached windows.

### Fixed

- Show a single close button in release details across Obsidian's modal variants.
- Block drawing, pan, zoom, wheel, context menus and canvas shortcuts while the
  start screen or release details are open, including after a window move.
  Keep a dismissing contact blocked until release, and cancel delayed support
  navigation and event handlers when the screen hides or moves.
- Preserve selected blank paper through Undo and reopening. Reading news or
  settings leaves the drawing and its initialization marker untouched.
- Refresh the splash when changing between byte-identical blank files; routine
  hint updates do not replay the entry animation.
- Start tab-return entry before the first visible frame, avoiding a fully visible
  flash followed by a delayed animation reset.
- Wait until the actual document has loaded before showing the splash. Hide the
  previous screen immediately while reading another file, including an outgoing fade.
- Smooth community and support hover removal, including interrupted transitions
  and heart-fill opacity when the cursor moves quickly away.

### Validation

- Passed **1,570 tests across 47 files**, with **254,608 assertions**. Both bundles
  build successfully and the shipped-worker smoke returns **`valid: true`**.
- Isolated Obsidian **1.15.1** checks passed **32 theme/size/font combinations**,
  keyboard and pen activation/cancellation, focus return, offline release details,
  live reduced motion, UI zoom **1 / 1.25 / 1.5**, and moving the view to a popout.
  Paper spacing measured **4 px** throughout the layout matrix; the input lock,
  entry/exit animations and single delayed support activation passed mouse/pen/keyboard checks.
  Session heart fill, community accents, identical empty files and tab-return entry also passed.
  First-frame tab-return sampling, six deferred-read cases and fast hover reversals passed.
- See the [start-screen guide](SPLASH-0.19.5.md).

## [0.19.0] - 2026-12-11

### Added

- A theme-aware start screen for new drawings, with an AVIF banner embedded in
  `main.js`, a Graphite news panel, SVG community icons and a Lava top button.
- Responsive notebook/free-canvas choices showing sheet names and SVG icons
  without emoji or numeric labels.

### Fixed

- Keep the start screen dismissed after Undo removes the last stroke, including
  after saving and reopening an initialized blank sheet. The initialization
  marker is persistent metadata outside content Undo history.
- Distinguish new serialized files from previously initialized documents while
  retaining compatibility with older saved canvas modes.

## [0.18.7] - 2026-12-11

Customize Pie and handwriting with live appearance previews, configurable pen
defaults and consistent color motion. This published release includes all changes
since **0.17.4**, including the settings, calibration and drawing-profile work
documented below under the **0.18.0** and **0.18.5** development versions.

### Added

- Appearance controls for Pie selection, separators and cursor colors, with a
  live layout preview and independent alternate-page links to each main color.
  Choosing an alternate color detaches only that link; relinking discards its override.
- A base handwriting display color for existing and new uncolored ink, plus
  configurable accent-pen and quick-highlight colors using theme roles or exact HEX.
- Default pen smoothing and width in Appearance, with a configured reset baseline
  for Pie controls. Pie adjustments retain their own current values; new contacts
  use the updated settings while saved ink retains its settings.
- A shared Graphite UI accent and configurable mouse pressure for Pie activation
  in both the test pad and the drawing canvas.
- Quick-highlight thickness from 0–150%, retaining a single Undo operation for
  color, thickness and any consumed helper shape. Defaults remain theme red and +75%.

### Changed

- Use **50% smoothing** and **2 px width** as factory pen defaults. Existing saved
  pen settings become the initial reset baseline, preserving explicit choices.
- Avoid rebuilding recognition and revalidating personal sample geometry for
  appearance edits. Live color dragging reuses contact geometry and paints only
  the relevant preview elements.
- Keep **Obsidian 1.5.0**, desktop-only support, settings/symbol schemas **2**,
  drawing format **v6**, and sample/device storage **v1**.

### Fixed

- Keep base handwriting colors consistent in detached source/file previews and
  refresh flashcard color caches when the display color changes.
- Preserve keyboard Space activation in the settings color editor, with local
  focus ownership and cleanup on close. Pie color transitions respect reduced motion.
- Keep each Pie page's own colors while a new page fans over it, including
  interrupted transitions and their retained artwork layers.
- Share **320 ms** separator, cursor and selection color effects across the
  appearance preview, drawing Pie and test pad. Page switches explicitly start
  the outward separator fill on incoming petals, staggered with their fan motion.
  Continuous color dragging updates only the relevant artwork without eased lag.
- Keep Pie color cards the same height across modes and link states, align sliders
  with their labels, and use ordinary groups for motion, UI accent and paper settings.
- Restore the canvas crosshair after Pie closes even when the pointer stays still
  or a driver-recovery ticket briefly remains pending.
- Move colliding default-value labels below the scale and extend pen panels
  downwards, keeping labels inside their bounds at endpoint defaults.
- Remove persistent compositor hints from settled Pie artwork and pen panels,
  and align menu placement to physical pixels to improve rendering sharpness.
- Keep retained pen controls suspended while preparing a new preview so delayed
  focus loss cannot cancel the panel during reopening.
- Rebuild the appearance preview when the saved Pie profile changes between six
  and eight sectors, including external updates and failed-save rollback.

### Validation

- Passed **1,533 tests across 46 files**, with **254,065 assertions**. Both runtime
  bundles build successfully and the shipped-worker smoke returns **`valid: true`**.
- Version 0.18.7 release checks passed another **94 plugin/settings-modal tests**
  with **1,848 assertions**, including the standard three-file installation.
- Isolated Obsidian **1.15.1** checks covered canvas/test-pad Pie profiles **6/8**,
  interrupted color/fan motion, reduced motion, color commit/cancel, cursor recovery,
  responsive labels, zoom/DPR **1 / 1.25 / 1.5**, and full resource cleanup.
- Live-drag frame intervals had p50 **16.6–16.7 ms** and p95 **16.9–17.3 ms**, with
  isolated frame/layout spikes. This is not a guarantee of spike-free rendering.
- The latest appearance changes were not repeated on the earlier 1.5.3 compatibility
  host. Exact 1.5.0, subjective visual sharpness and physical Huion remain unverified.
- Published downloads and upgrade instructions: [0.18.7 release notes](RELEASE-0.18.7.md).

## [0.18.5] - 2026-12-09

Make settings easier to find, explain and test, with stable menu editors and
working optional symbol packs.

### Added

- Meaningful groups and detailed help for all 48 settings, including defaults,
  storage scope, application timing and explanations for inactive dependencies.
  Search includes aliases, units, technical IDs, layouts and calibration pages.
- Keyboard-accessible option lists with action icons in both the selected value
  and available choices, descriptions and type-ahead search. Short choices use
  segmented controls; scrolling retains wheel, keyboard and pointer support.
- Visible drag-and-drop in Pie and shape-menu editors: a 6 CSS px threshold,
  centered icon-only preview with pickup/landing/return motion, source/target
  feedback and one fixed-slot swap on drop. Hover previews the exchange without
  changing the draft; Pie icons follow the circle beneath occupied icons and
  above empty slots. Selection keeps the preview and focus; cancellation leaves
  the layout intact.
- Automatic use of the current Pie draft in the isolated test pad, with separate
  saved/draft/next-gesture statuses. Testing does not save settings or change the
  drawing, Undo history or working pen.
- Four symbol-category cards in one horizontally scrolling row: Basic,
  Mathematics, Arrows and Logic. Accent-colored configuration buttons open a
  centered dialog with named symbols, compact switches and an icon-only close button.

### Changed

- Keep Pie settings on one grouped page, with the full test area reachable in
  narrow and short windows. Navigation stays on the left in all eight categories.
- Open calibration on **Parameters**, followed by **Recording**, with directional
  page transitions. Keep finished unsaved strokes across symbol, target, pack and
  page changes; add a next-missing-symbol action and move import/export into details.
- Combine all 13 basic signs into one card. Category and individual-symbol choices
  control both recognition and calibration while retaining saved personal examples.
- Use **260×320 px** cards with equally sized representative previews, including
  both braces in Basic. Add a decorative dot-grid background to the scrolling strip,
  smooth ordinary-wheel scrolling and inertial mouse dragging from the card/background.
- Move **Formatting mode** directly below **Automatic formatting** in Recognition.
  Remove Canvas hints and Direction alignment from the visible settings.
- Add interruptible surface exits and directional calibration motion. Closed
  surfaces release input immediately; live reduced-motion changes finish effects.
- Animate 6/8-sector editor geometry, use runtime Pie motion for alternate pages,
  and collapse formatting-dependent settings while leaving arrow gestures and
  scratch erase available with their independent switches.
- Order layout actions as Move left, Move right, then Clear. In wide shape-menu
  editors, align the buttons with the drag hint and the assignment list above them.
  Match the list's width and both edges to the actual three-button group.
  Align slot headings with the buttons' left edge, and the Pie drag hint as well.
- Allow repeated tools in every Pie profile/page. In shape editors, lock tools
  assigned to other slots and put all locked choices at the very bottom of the list.
  Previously saved repeated assignments remain supported; repeated width controls
  share the menu's scope and synchronize after an edit.
- Keep each choice's detailed explanation on a separate line.
- Animate details in normal flow and remove standalone multiplier labels beneath
  navigation-speed sliders.
- Version settings and symbol preferences as **2**. First-run settings enable the
  13 core signs; upgrading old settings enables all three optional packs to retain
  the previously available 28 signs. Explicit empty v2 packs stay disabled, and
  unfinished legacy recognition packets retain their original effective set.
- Require five examples of every selected sign, including selected optional symbols.
  Deselected signs do not block calibration; personal targets of 7/10 remain optional.
  Drawing format **v6**, sample JSON **v1** and device storage **v1** are unchanged.

### Fixed

- Move the original shape-menu buttons and their text during hover/button swaps
  while fixed slots retain input and focus. Pickup lifts only the source icon;
  drop continues from its painted position without replacing the width control.
- Use the actual custom width and smoothing artwork in assignment pickers.
- Show accent-pen icons in the theme's red across choices, selected values and
  layout drag/reorder previews.
- Prevent Obsidian's HTML-only hover tooltips from throwing on settings SVGs
  while preserving their accessible names.
- Recognize arrow gestures with automatic formatting off while retaining raw
  ink for ordinary strokes and respecting explicit capture and gesture switches.
- Handle the first mouse or pen tap after a focus change. Captured element blur
  no longer cancels a button press intended for the newly focused control.
- Make optional-pack switches affect both default and personal recognition and
  the recorder's visible signs. Turning a pack off preserves its stored examples.
- Keep Space/Escape local to settings controls and child surfaces, and cancel
  test-pad contact on scrolling, resizing and closing without selecting an action.
- Protect the final Pie test result from a delayed pressure readout, and reject
  barrel-button, eraser and nonprimary contacts in the symbol recorder.
- Keep layout conflicts retryable, settings errors separate from confirmed
  runtime values, and newer schemas read-only. Release captures, subscriptions,
  overlays, timers and effects when settings close.
- Align worker smoke fixtures and recognition diagnostics with explicit pack
  selection and persisted-settings migration.
- Keep calibration pages opaque, preserve SVG references in transition snapshots,
  and stabilize the last-frame handoff in editor/category transitions.
- Refresh each background request's captured recognition profile even when the
  transport omits unchanged preferences, so later packets use current accuracy and
  symbol selections. Started packets retain their original settings.
- Respect disabled symbols on geometric-bullet and brace-reference paths, and handle
  an empty calibration selection without remounting an inactive drawing pad.
- Contain details text margins throughout disclosure motion, removing the 6 px
  completion jump in neighboring rows. Rapid reversals retain the current height.
- Replace shape slots before disposing their inline width controls; interrupt
  pickup smoothly when a tool is released before its lift animation finishes.

### Validation

- Passed **1,505 tests across 46 files**, with **253,255 assertions**. Both release
  bundles build successfully; the shipped-worker smoke check passes.
- Isolated Obsidian **1.15.1** and **1.5.3** application packages passed native
  input/control, draft, motion, main/popout ownership, autosave, failed-write retry,
  external-conflict and newer-schema read-only checks. Each host passed 48 DOM
  geometry cases: eight categories × light/dark × normal/narrow/short windows.
- The 1.5.3 compatibility host uses Electron 34.2.0 / Chromium 132, rather than
  that version's original installer. Exact Obsidian 1.5.0, visual design review,
  screen-reader and physical tablet/Huion acceptance remain unverified.
- Follow-up motion/layout checks passed on **1.15.1**, including 78 disclosure
  endpoints, mouse/pen pickup and interrupted release, circular hover/drop,
  reduced-motion cleanup and another 48-case geometry matrix. These follow-up
  changes were not rerun on the 1.5.3 compatibility host.
- Symbol-card follow-up passed 12 light/dark and window-size cases on **1.15.1**:
  one row, equal **226×144 px** previews, **320 px** card height, centered child dialogs,
  named signs and no horizontal page overflow. Mouse/pen, keyboard focus, ordinary
  and horizontal wheel scrolling, inertial mouse dragging/cancellation, reduced-motion, selected-only
  calibration, failed-write retry and read-only behavior passed.

## [0.18.0] - 2026-12-07

Configure Graphite in one native Obsidian settings window, customize both menus,
and keep drawing-specific field geometry stable across preference changes.

### Added

- A single settings launcher with eight searchable categories, left navigation,
  native Obsidian controls, keyboard focus management and per-window canvas input
  isolation. Normal preferences save on completion; menu layouts have independent
  Apply/Cancel drafts and an explicit dirty-close prompt.
- A keyboard-accessible settings gear immediately before the drawing header's
  native More options button, opening the same settings window in that drawing's
  main or popout window.
- Independent 6/8-sector Pie profiles and one shape-menu editor with a shape
  dropdown in **Альт. меню фигур**. Empty directions remain empty; actions are checked against
  the shape's capabilities before opening or committing a child editor.
- Recognition switches, snapping controls and strict/standard/soft presets,
  navigation speeds, appearance preferences and hardware diagnostics. Calibration
  stays available without blocking writing when personal samples are incomplete.
- Document format **v6**, with a versioned field profile, one persisted cell size
  and a saved recognition-packet snapshot. An explicit field rebuild preserves
  ink coordinates, manual partitions, logical identities and links in one Undo.
- [Settings documentation](SETTINGS.md) covering defaults, storage scopes,
  migration, draft conflicts, runtime application and legacy documents.

### Changed

- Add category icons and one smoothly moving selection indicator that respects
  live reduced-motion preferences. Keep numeric values and their reset arrows
  together, remove interface density, and move VDB visibility into **VDB и дополнительно**.
- Put the Pie layout editor first, reuse runtime sector artwork and icons, and
  replace page buttons with **Альт. Режим**. Add clear dropdown chevrons and
  right-aligned Cancel/Apply actions, with a square sticky test pad beside the
  pressure and dwell controls below.
- Offer the complete tool, pen and pen-setting action list on both Pie pages,
  with working setting previews and tool selection regardless of the page.
- Show one **Graphite** shape sample beside its actual-style three-slot alternative
  menu, including the width control. A dropdown switches shapes in the shared
  field while preserving each draft and selected slot. Apply/Cancel target the
  selected shape; dirty-close includes every changed shape.
- Pin the configured 0.17.4 profile as factory defaults: 100% pen smoothing,
  16 px VDB cells, the configured field/recognition parameters and faster Pie
  activation. Windows native pressure and Huion Fix start off. Existing explicit
  choices survive migration; reset keeps personal samples and the legacy baseline.
- Serialize settings writes through one confirmed-state queue. Disjoint external
  edits rebase, layout conflicts need a new Apply, and failed edits remain
  retryable without silently resurfacing in a later write.
- Keep pressure-source and hardware preferences local to the device/vault where
  supported. Presentation updates do not change drawing history; active gestures,
  pen strokes and recognition packets retain their own settings boundaries.
- Keep desktop-only support and the Obsidian **1.5.0** minimum. Older documents
  load without an automatic rewrite and acquire v6 on their next normal save.

### Fixed

- Respect native Modal ownership and Obsidian's keymap when cancelling a local
  edit, dismissing a child surface or closing settings, including popout windows.
- Open the Community Plugins settings launcher in the full main Obsidian window
  instead of sizing it against a separate Settings window. Capture the drawing
  belonging to that owner, preserve popout-local input gates and renew native
  Electron/renderer focus before opening the modal.
- Restore a drawing's pending-save state after native TextFileView I/O failure,
  report the unsaved document operation, and allow an ordinary save to retry.
- Verify local hardware preferences through the public reader after writing,
  including on older hosts that silently swallow storage failures.
- Reject stale background results after document, content, configuration or job
  changes, while preserving in-progress recognition snapshots and cosmetic edits.
- Freeze shape-menu selections for child actions, reject stale/hidden/changed
  targets and consume service waves/ellipses only with a confirmed, undoable edit.
- Keep Pie and its pointer visually continuous across Huion button-induced
  contact gaps while releasing contact/capture immediately. An unassociated lift
  gets at most 100 ms for its late mapped/native button edge; only a current
  button gesture can retain presentation until the 400/800 ms recovery deadlines.
- Merge delayed pen context-menu copies with their native/Space owner, so one press changes one page. Rapid independent
  presses and context-menu-only devices still work.
- Retire recovery after hover motion or a sustained hover followed by a light
  new landing. A standalone stroke no longer revives an old Pie page or loses
  its capture to the previous release timer.
- Accept weak first-contact packets after a queued Space page change, fixing
  premature exits, including valid replacement pointer streams.
- Ignore post-lift context menus without mapped/native button evidence. They no
  longer queue a page switch or make a hidden Pie reappear on the next landing,
  including in the settings test pad. Old page history cannot authorize recovery;
  a completed mapped/native press owns at most one short release-edge gap.
  An unowned native button release cannot establish that association either.
- Anchor Huion Pan's final recovery window to the actual button release and
  consume it once. Repeated physical lifts cannot renew old Pan ownership or
  swallow independent writing contacts.
- Remove repeated SVG repaint/layout work during Pie entry with a prebuilt
  compositor reveal. Reciprocal HTML transforms keep the artwork full-size and
  preserve the 360 ms easing, transparent center and interrupted-entry fan.
  Stable stroke rasterization avoids an icon/inner-edge jump at completion.
  Entry uses three effects (seven in the SVG fallback), plus its separate fade;
  idle preparation, effect cleanup and live reduced-motion support are retained.
- Include Huion mode, pointer ownership, release deadlines and visual/cursor
  state in input diagnostics version 3.

### Validation

- Passed **1,451 tests across 46 files** with 251,479 assertions. The release
  bundles build successfully; the shipped `engine-worker.js` runtime smoke passes.
- Isolated Obsidian **1.15.1** and **1.5.3** hosts passed native keyboard/control,
  draft/close, slider cancellation, Pie sandbox, live reduced-motion, failed-write
  retry and open-settings autosave checks. Each host passed 80 layout-geometry
  cases across narrow/wide windows, light/dark Material Gruvbox and larger text,
  including all three shape selections and adjacent slider/number placement.
- Verified the native shape dropdown, independent hidden drafts, search routing,
  shared Pie action lists and mixed-page preview/release behavior on both hosts.
- Rechecked header placement, mouse/Enter/Space activation, main/popout ownership,
  launcher routing, Escape cleanup and unchanged drawing/Undo state on both hosts.
  The 1.15.1 separate 900×700 Settings launcher opens Graphite at 1120×810 in the
  1280×900 main window, including when a drawing popout was previously active.
- The 1.5.3 compatibility host used the current Electron shell with the older
  Obsidian application package. Exact 1.5.0 runtime, full visual review and physical
  tablet/Huion acceptance remain unverified.
## [0.17.4] - 2026-12-05

Refresh Pie and free the canvas immediately after an empty lift. This published
release also includes the pen styling, highlights and lasso erasing documented
under 0.17.3; the previous published GitHub Release was 0.17.0.

### Added

- Optional **Huion Fix** under **Settings → Graphite → Pen gestures**, shared by
  Pie, Pan and the settings test pad. It defaults off and remembers the choice.
  Driver recovery handles false lifts, late native/Space/context-menu events and
  replacement pointer IDs without creating stray ink or Undo entries.

### Changed

- Give Pie a flat graphite ring with outline icons, hover labels and values,
  aligned reset badges, a transparent center and a high-contrast pointer.
- Reveal Pie from the center and switch pages with a clockwise fan of full-size
  leaves. Rapid switches keep earlier motion continuous underneath the new page;
  pages and animation layers are reused, with reduced-motion support.
- Keep zoom and comment HUD backgrounds opaque in normal, hover and disabled
  states. Disabled comments use a muted icon rather than fading the whole button.

### Fixed

- Start closing empty Pie selections immediately and release the canvas, cursor,
  HUD and pointer capture in the same event. A passive recovery record no longer
  blocks new input or clears a later stroke when its timer expires.
- Bound ordinary Pie recovery to 125 ms; Huion Fix uses a 400 ms recovery window
  with an 800 ms total limit for missing button releases. Hover and repeat keys
  cannot prolong it. Keep document recognition outside the recovery window.
- Apply the Huion choice consistently to Pan. Ordinary input preserves completed
  strokes; expanded recovery retracts only the associated false stroke and keeps
  Undo/Redo intact. Continuous contact retains its purpose across mode changes.
- Activate pen taps on zoom and comments at tip-up even when the driver omits
  click. Ignore duplicate clicks, drags, barrel/eraser contacts and cancellations;
  mouse and keyboard activation remain available.

### Validation

- Passed 1,323 tests across 41 files and isolated Obsidian renderer checks for
  recovery, HUD input, SVG paint, text fit, hover continuity and rapid switches.

## [0.17.3] - 2026-12-05

Improve pen styling, erasing and navigation. Changes since 0.17.0, including
the intervening development commits.

### Added

- Shared Pie controls for pen width, color and pen type, including
  pressure-responsive handwriting and persistent chisel highlights. Ink styling
  and highlight ownership survive transforms, previews, save/load and Undo/Redo.
- Quick reset badges for width, smoothing and color on either Pie page, with
  continuous cursor movement around the menu boundary.
- Lasso erasing in the same contact as a scratch gesture, covering ordinary ink
  and highlights. The preview preserves the document, protected/hidden content
  stays intact, and a completed erase uses one Undo entry.

### Fixed

- Keep Pie open through a mapped pen button's synthetic tip-up, hold and
  recontact, including weak or zero pressure and motion between button edges.
  Mixed native/Space input switches pages once; a missing release is bounded.
- Highlight the ordinary sector under a stationary pointer immediately after a
  Pie page switch, including its settings preview and lift-to-confirm action.
- Prevent Pan from leaving a dot, extra Undo entry or accidental Pie activation
  after tablet button interruptions. Retract only the associated speculative
  stroke while restoring Redo and evicted history entries; ordinary taps and
  unrelated edits remain intact.
- Avoid restoring and rendering the whole page when retracting a simple appended
  stroke. Reuse stationary SVG, VDB fields and saved highlights, and defer an
  already-applied compilation's render until navigation ends.
- Pause recognition, compilation and serialization as soon as Pan is pressed,
  including before its first pointer packet. Resume interrupted saves after
  navigation without restarting the timer twice.
- Activate scratch erasing from pen motion even on empty paper; empty gestures
  preserve the existing Redo branch.

### Changed

- Apply coalesced Pan viewport updates once per interior packet while preserving
  every sample's edge clamping, easing and release velocity. Canvas growth,
  direction reversals and rounded Windows scroll offsets retain coverage.
- Validation passed 1,295 tests, and bundled-plugin,
  Windows and three-file installation checks. On a synthetic 800-field page,
  recontact-to-Pan CPU time fell from about 179 ms to 4.3 ms; a 1,000-packet,
  16-sample stream used 1,003 camera updates instead of 16,002.

### Remaining limits

- Pan measurements use Bun and a test DOM, not browser paint or a physical pen.
  The first pen-up on an 800-field page still took about 57 ms to create cold
  history snapshots; with a warm history cache it took about 6.5 ms.

## [0.17.0] - 2026-12-01

Protect handwriting from false symbol substitutions and reuse recognition work
across previews. This release implements the recognition, cache and preview
improvements audited in 0.16.7, with measured latency limits documented below.

### Fixed

- Preserve words and letter groups instead of replacing them with arrows or
  bullets. All recognition routes, including exact matches to calibrated symbols, now
  respect writing ownership and mandatory structure/intent checks. Intentional
  `⇒`, `⇔`, `=>`, `<=>` and list markers retain regression coverage.
- Avoid repeated expensive recognition by replacing whole-cache clearing with
  bounded LRU caches, sharing features/rankings and scanning dirty neighborhoods.
- Run the desktop worker in Electron renderers through an embedded Chromium
  worker, including three-file installations. Cancel stale processing, isolate
  speculative changes and recover through cooperative fallback and worker retry.
- Transfer only changed geometry and preserve unchanged metadata/VDB/layer state.
  Batch cursor DOM updates per frame and remove unnecessary hover, scratch and
  duplicate preview work.
- Resolve a save deadlock caused by sharing Obsidian's disk-save promise. Prepare
  large JSON saves cooperatively and separate compiled-state application from
  rendering, including when pen input resumes between those stages.
- Retain complete original samples and all pen contacts behind automatic geometry,
  without truncating dense symbol originals or joining pen lifts. Restoration,
  transforms, recoloring and undo/redo preserve the retained ink.

### Changed

- Use two-dimensional local queries for node bridging, batch barrier rebuilds and
  bound history retention by estimated bytes as well as entry count.
- Cover recognition, background processing and restoration on generated drawings.

### Remaining limits

- The 4 ms cooperative budget is a scheduling target, not a maximum task/frame
  guarantee. Cold fallback compilation still produced an 82.7 ms frame gap in
  the isolated renderer; large history recording and dense merge remain
  synchronous. History's 64 MiB budget estimates retained cost, not actual heap.
- Scripted hover probes do not validate physical pen drivers or initial view load.

## [0.16.7] - 2026-12-01

Adjust pen smoothing from Pie.

### Added

- **Pen smoothing** in the upper-right sector of the cyan pen-settings page.
  Preview the slider while selecting, lift to pin it, then use a separate contact
  to adjust and commit. The same control is available in the Pie settings test pad.
- A shared **0–100%** smoothing preference in **5%** steps, defaulting to **50%**,
  for primary, accent and comment pens across drawings and restarts. Keyboard
  controls, cancellation, reduced motion and save-failure recovery are supported.
- Adaptive **1€ Filter** input smoothing with consistent screen-space behavior
  across rotation, zoom and sample rates. It affects new strokes only; 0% bypasses
  the input filter, and symbol-calibration capture retains unfiltered input.
- Numerical, persistence,
  interaction and deferred-processing regression coverage.

### Changed

- Keep the desktop worker alive between contacts and coalesce pending requests
  to the latest state. Deferred preview and compilation use it even for small jobs.
- Store dense strokes with more than 192 points before deferred recognition,
  retaining their exact geometry, metadata and one input Undo entry.
- Reuse scratch-erasing contact checks for appended segments and reject ordinary
  writing before nearest-segment searches. Scratch erasing uses a separate
  temporary raw path so smoothing does not change the gesture.
- Round display-only SVG coordinates to three decimal places to reduce path
  strings without rounding saved geometry. Thickness and smoothing share the
  same slider interaction and animation infrastructure.

### Fixed

- Process coalesced samples and final contact samples through the input filter
  without duplicating raw-input events, while preserving fractional timestamps.
- Synchronize pen preferences between open views and recover the last confirmed
  value after a failed save without overwriting newer changes.
- Release smoothing-panel drafts, pointer capture and listeners on cancellation,
  resize, file changes, popout rebinding and plugin unload.

### Known issues

- Handwritten text may trigger false arrow or bullet substitutions and slow recognition. Suggestion-only
  mode prevents automatic catalog-symbol substitutions but does not remove the
  recognition cost.

## [0.16.6] - 2026-11-30

Switch between Pie tools and a dedicated pen-settings page, with resilient
handling of mapped pen buttons and clearer input diagnostics.
The published 0.16.6 package also includes the spacing tool and comment pen
described under 0.16.5 below; the previous published package was 0.16.0.

### Added

- An alternate **pen settings** Pie section with six reserved slots and a cyan
  theme accent. Tap the lower pen button / `Space` to switch sections and tap
  again to return; each new opening starts with tools.
- A stationary pointer and interruptible 220 ms page transition
  using the selectors' shared motion lifecycle, including reduced-motion support.
- Protection against accidental selection after a page change, mixed native/Space
  button events, repeat keys and button-held tip lift. Reserved slots preserve
  the selected pen, field tool, drawing and Undo history; the settings test pad
  supports the same controls. Pie sectors fit viewport edges.

### Fixed

- Keep Pie open when a pen driver reports barrel-only button packets or a barrel
  `pointerup` with no tip bit. Its implicit capture-loss tail no longer restores
  the ordinary cursor during a section switch; real tip-up still ends the menu.
- Preserve Pie through a Space-mapped pen button's synthetic tip-up/recontact
  sequence on both button edges. A 140 ms release confirmation keeps the original
  selection endpoint and only rejoins nearby contact with button evidence.
- Record consumed Space events at window capture in pen diagnostics, with Pie
  section, button and pending-release state in version 2 reports.
- Remove the text caption and switching hints below Pie.

## [0.16.5] - 2026-11-30

Make room for new ideas and keep optional annotations in a separate comment pen.
Changes since the published 0.16.0 release.

### Added

- **Раздвинуть** (“Make room”): drag a boundary in any of four directions to shift
  wet and compiled ink, including offscreen content, with a live preview and one
  Undo step on release. Stable axis tracking and guides keep direction changes
  predictable; notebook paper constrains the shift at its top and side edges.
- Whole-group spacing for rectangles, ellipses and their enclosed content,
  including nested containers. Tags, CallOuts, flashcards, Markdown embeds and
  reserves follow their owners while ordinary text fields can split at the boundary.
- A third, independent **comment pen** in the upper-left pie sector, using the
  theme's muted color at 50% opacity by default. Colors remain editable without
  changing comment identity, and switching tools or panning preserves the pen.
- An eye button beside zoom with remembered visibility per file, shared across
  open views and retained through restart and file/folder rename. The comment pen
  temporarily shows comments locally without changing that preference.
- Keyboard-accessible comment controls and mouse/hovering-pen tooltips, with
  reversible 120 ms ink fades and an animated eye slash; reduced motion is supported.

### Changed

- Keep hidden annotations structurally attached during move, scale and spacing,
  while deriving hit areas, visible VDB, transform frames and link/tag bounds from
  exposed ink. Spacing binds annotations to their nearest ordinary stroke.
- Reuse ink and recognized-text layers when visibility changes, share fade
  surfaces between consecutive comments, and cache visibility-dependent overlays.
  Visibility toggles preserve drawing data, Undo, canvas size, zoom and camera.
- Apply comment visibility and half-opacity throughout previews, backlinks,
  reserves, Markdown frames and flashcards. Comment identity survives recognition,
  original-ink restoration, background processing, save/load and Undo/Redo in
  document format v4.

### Fixed

- Use the same distance and writing-tempo settings when attaching new ink to wet
  strokes or compiled fields, including slow writing after a pause and larger
  configured slow radii. Barriers, paper regions and explicit separations remain respected.
- Prevent ordinary and comment sources from being consumed into one symbol or
  primitive, or inheriting each other's gesture context and wave color.
- Exclude hidden comments from direct hits, scratch erasing, hover and editing
  menus. Hidden link targets remain distinct from deleted ones, mixed recognized
  text cannot reveal hidden comments, and hidden flashcard frames still conceal answers.
- Rebind canvas input, pressure menus, cursors and comment controls when a live
  view moves to an Obsidian popout window.

## [0.16.0] - 2026-11-28

Live stationary pen pressure on Windows, deferred native startup and source-only helper distribution.
Changes since the published 0.15.5 release.

### Added

- Windows Raw Input pressure for the canvas Pie-menu and its settings test pad,
  including force changes while the pen stays still. The adapter reads each HID
  device's logical pressure range; pointer coordinates still come from Obsidian.
- Live settings diagnostics for queued startup, compilation, readiness, received
  pressure reports and failures, with a Windows Raw Input label on native readings.
- Deferred, shared helper startup: opening the first canvas or settings pad queues
  compilation outside UI construction while standard Pointer Events remain usable.
- Windows process-lifecycle checks covering slow/failed compilation, cancelled
  startup, stdin EOF, owner exit and compiler-descendant cleanup.
- A repeatable release packager for commit-based install/backup ZIPs and SHA-256 checksums.

### Changed

- Distribute readable, unminified JavaScript and both complete C# helper sources
  inside `main.js`. Windows PowerShell compiles them on demand with the installed
  .NET Framework; the pressure adapter ships no executable and downloads nothing.
- Protect the host and compiler descendants with an owner-process watcher and a
  kill-on-close Windows Job Object before either compilation. Closing the last
  surface or unloading the plugin cancels startup and stops the shared helper.
- Mark the plugin desktop-only. macOS and Linux retain standard Pointer Events;
  native compilation is limited to Windows desktop hosts.
- Preserve complete bundled third-party notices in both standalone JavaScript files
  and include separate notices in the manual-install archive.

### Fixed

- Capture raw and coalesced pressure independently of distance-filtered ink so a
  stationary press can charge or cancel the menu without adding stroke points.
- Hand off an active contact from DOM pressure to native input without resetting
  its hold. A native failure preserves the DOM contact and standard-input fallback.
- Keep browser timer/idle API receivers intact and reject stale startup callbacks
  or packets after cancellation, teardown or a replacement helper.
- Remove hover tooltips that obscured pressure testing while keeping its pad labeled.
- Resolve nested Markdown resources with portable vault paths rather than Node's
  desktop path API, including parent/current segments and missing targets.

### Removed

- The disabled Windows Ink handwriting-to-text pipeline, its prebuilt executable,
  commands and settings. Geometry and symbol recognition, and rendering
  of text already saved in drawings, remain available.

## [0.15.5] - 2026-11-28

Compact saved-object editors, smoother menu navigation and consistent tag/file catalogs.
Changes since the published 0.15.2 release.

### Changed

- Double-tap frame menus now show frequent actions first and group embed,
  flashcard, fill and reserve settings into compact sections with clear state labels.
- Ink editors group canvas links, file destinations and tags, while keeping color
  and the animated, expanding Alt-menu thickness slider directly accessible.
- Child editors share Back/Close navigation and restore launcher focus. Narrow
  panes hide the parent, and pane resizing preserves the open editor and ink selection.
- Reserve panels separate placement choices from restoration and confirmed deletion.
- Alt-menu surfaces and child editors share the file catalog's 160 ms fade-and-rise
  entrance, with reduced-motion and close/reopen cleanup.
- Alt-menus are slightly roomier, with 240/272 px widths, 34 px buttons and larger text and padding.
- Double-tap ink and frame menus unfold downward with the measured header divider
  4 px above the drawing cursor's top edge, clamped to pane bounds. Frame menus
  open with a 16 px screen-space gap to the right of the frame when space permits.
- Double-tap menu sections overlap from right to left on entry and left to right
  on Back, with synchronized 220 ms height and vertical-position changes. Rapid
  navigation retargets the transition; resize, live updates and reduced motion settle it cleanly.
- Double-tap and Alt-menus close with a quick 100 ms opacity fade. Live input and
  edit sessions release immediately while an inert visual snapshot disappears;
  reopen, teardown and reduced motion clean up pending snapshots.
- Tags share file-catalog sizing, 48 px rows and responsive placement. The remove-all
  action reserves its space so the first assignment keeps the list stable.

### Fixed

- Double-tap menu shadows reveal with the panel instead of appearing abruptly after unfolding.
- Menu scrolling supports wheel, pen and touch without activating rows or moving the canvas;
  low panes keep color controls and reserve actions reachable.
- Overlapping ink groups require an explicit choice; canvas-link actions use the
  selected link's exact source membership.
- Live assignment updates retain menu pages, controls and frozen editing sessions.

## [0.15.2] - 2026-11-28

Live Markdown embeds, collapsible reading pages and persistent content reserves.
Changes since the published 0.15.0 release.

### Added

- Quick highlight action in the wave alternative menu, applying the theme's red
  and +75% stroke width in one Undo operation.
- Live Markdown inside recognized rectangles: whole notes, heading sections and
  block links, with a single-target catalog, source preview and explicit confirmation.
- Persistent content reserves stored in the drawing. Fully enclosed ink and fields
  can be restored in place or beside their frame, including after a restart or frame deletion.
- Frame actions for reading, changing/removing an embed, opening the native source
  editor beside the drawing, and managing reserves; a drawing-wide reserve command.
- A separate reading mode with scrolling, hold-and-drag or Shift + mouse text selection, source-relative
  links, read-only checkboxes and a smooth scroll to the top on exit. Every visible Markdown
  embed joins independently, including new frames entering the viewport while panning.
- Hold text with pen, touch or the left mouse button to select a word, then extend
  either direction with edge autoscroll, including nested scrollers and a stationary pointer.
- Tap outside the selected fragment, including unselected text or an empty area
  of the embed or canvas, to clear selection while staying in reading mode.
  Taps within the highlighted text and scroll drags preserve the selection.
- Collapsible Markdown embeds with a multiline filename plaque and a full-size reading page.
  Configure both states in two preview stages using move, corner and independent edge handles;
  expanded bounds always contain the plaque. Reading animates between the two states,
  with reconfiguration and restoration of the original frame in the double-tap menu.

### Changed

- Double-tap inside a Markdown embed to enter reading, and double-tap outside all reading embeds
  to return to writing without leaving ink. Frame double-taps still open management.
- Markdown text stays upright regardless of frame winding, starting corner or rotation.
  Pen and mouse reading supports both scroll axes with release inertia, including wide
  nested code and tables; leaving reading smoothly returns pages to the top.
- Reading has plugin-styled scrollbars, smooth wheel scrolling, Shift + wheel horizontal
  scrolling, keyboard navigation and reduced-motion support. Unrelated keys, secondary
  buttons and focus changes keep reading active; Escape, the exit button or an outside
  double-tap return to writing.
- Drawing format v4 retains archived geometry, identities and metadata separately
  from active compilation, selection and erasing, while reading older documents.
- Backlinks, Graph references and rename-safe Undo/Redo include active and reserved
  Markdown sources without copying the source note's body links into the drawing.
- Markdown follows frame transforms and canvas zoom, updates after pen contact,
  and shares flashcard concealment/reveal masks, focus and accessibility guards.
- Enlarged Markdown repaints at screen density without changing its logical layout.
  Redundant SVG masks no longer soften visible text; concealment transitions retain their masks.
- Markdown note selection now shares the file-link menu's tree, virtual rows, pen scrolling,
  keyboard handling, placement and motion, with compact section selection and a canvas preview.
- Small Markdown frames keep their content visible at a moderately reduced size;
  normal frames retain the usual font size. The filename appears in a compact header
  inside each page and scrolls out of view with the text.
- Filename headers use a single line with ellipsis for long names, show `.md` only
  when the complete filename fits, and sit closely above the first content line.
- Right mouse / pen barrel drags pan the canvas while keeping Markdown reading,
  local scroll and text selection active. Reading automatically ends when the
  last available embed moves completely offscreen, after a held canvas pan finishes.
  Explicitly collapsing the last page keeps reading available, including while panning offscreen.
- Markdown embeds use 75% opacity while writing and full opacity while reading.
- Leaving reading mode smoothly scrolls each Markdown page and its nested blocks back to the top.
- Reading pages and their frames move together above canvas content on a tap,
  scrolling, selection, links or keyboard focus. A 240 ms sweep progressively
  changes which page covers the overlapping area, preserving fully opaque paper,
  live page content, selection and independent scrolling, including rapid switches.
  Focus no longer moves the page or pulses its outline width.
- Double-tap an expanded collapsible page to collapse only it without leaving reading,
  including the last open page; double-tap a plaque to reopen it, also within reading mode.
- Collapsible embed frames follow the expanded page through 240 ms opening/closing transitions;
  transform previews keep compact controls without an overlay instruction panel.
- Markdown content now starts closer to the top of its frame while keeping preview and reading layout aligned.

### Fixed

- Selected Markdown text stays highlighted throughout scroll drags without blinking.
- Hidden YAML frontmatter no longer leaves a heading-sized gap below the filename divider.
- Reading paper fully covers lower pages, including ordinary embeds and animated folds.
- Fold animation no longer stretches the top and bottom frame strokes or an inset border.
- Entering Markdown reading keeps the preview's text size, line wrapping and
  block positions. Draggable scrollbars overlay the page instead of taking
  space from paragraphs, code blocks, tables and nested previews.
- Code blocks and tables in passive Markdown embeds stay sharp after fractional canvas
  panning and release inertia; nested scrolling remains available in reading mode.
- Nested Ink Drawing previews fit the available Markdown width with their intrinsic
  SVG/image proportions, avoiding clipping and screen-scale-dependent heights.

## [0.15.0] - 2026-11-25

Theme-aware ink, CallOuts, and file links with native Graph and backlinks.
Changes since the published 0.14.6 release.

### Added

- Multiple file destinations on handwritten ink, with a searchable folder tree,
  destination previews, single-tap navigation and double-tap editing.
- Native Graph nodes for `.gph` and `.graphite`, drawing backlinks with thumbnails,
  and rename-safe destinations across open documents and Undo/Redo history.
- Shared theme/HEX editor for ink and CallOuts, with 12 live theme roles, an HSV
  hue ring and fixed triangle, numeric fields, previews and explicit HEX fixing.
- Persistent color groups with double-tap re-editing and a shared selection scope
  for color, thickness, tags, stroke links and file destinations.
- Per-rectangle CallOut backdrops at 12% opacity, independent from frame ink and
  flashcards, with stable non-darkening overlap, transformations and previews.
- A common frame menu for every recognized rectangle, including saved ordinary
  frames and explicit owner selection for coincident frames.

### Changed

- File catalogs use virtual rows, cached paths and smooth folder/menu motion;
  destination updates preserve the current editor and frozen ink selection.
- The wave color action opens an editor; its first committed assignment removes
  the wave in the same Undo operation and keeps the frozen selection available.
- Explicit ink colors take priority over semantic tag/link colors. Clearing an
  assignment restores semantic styling; existing HEX colors remain exact.
- Theme changes refresh semantic colors without editing or saving documents.
- The color panel expands upward as one surface with a neutral mode switch and
  inertial list scrolling consistent with the tag and file catalogs.
- Double-tap editing offers the file-link launcher only for ink with stroke or
  file destinations and updates it immediately when destinations are removed.
- The fixed HSV triangle places black at the top, white at bottom-left and the
  pure hue at bottom-right. Theme colors use descriptive names without hover tips.
- Alt-menu and double-tap actions omit ellipses; the CallOut color heading omits
  the opacity percentage. The color mode switch fades its hover highlight in and out.
- The color action is the last action in shared double-tap menus, immediately
  before the stroke thickness modifier, including after file destination updates.
  Rectangle menus also keep the CallOut color action last.
- A short outside tap closes the color editor together with its parent menu.
  Both fade out and move down over 120 ms, matching the file-link catalog, while
  Back and the color launcher preserve the parent editing session.

### Fixed

- Pen compatibility clicks no longer toggle the color mode twice; duplicate raw
  pointer samples no longer discard list inertia.
- Closing inactive tag/file catalogs no longer unpins the color/width menu after
  its wave gesture has been consumed.
- Document Undo/Redo shortcuts are consumed once, preventing propagation to
  additional handlers while preserving native Undo inside color fields.

## [0.14.6] - 2026-11-22

Changes since the published 0.14.1 release.
The existing 0.14.5 development tag is retained at its original commit.

### Added

- Tags on handwritten ink: assign multiple tags, edit local bindings, and find
  Graphite drawings with Obsidian's native `tag:` search.
- Flashcards made from rectangles, with concealed answers, tap-to-reveal effects,
  and controls for hiding or editing cards.
- Reversible stroke thickness from +0% to +150% in 15% steps, with live preview,
  keyboard controls, reset, and one Undo operation per completed adjustment.
- Double-tap editing for thickness groups, with a shared editor for matching
  tag and stroke-link selections and an explicit chooser for overlapping groups.

### Changed

- The thickness slider stays compact at rest and reveals its labels with a
  180 ms ease animation during adjustment. The track stays at the same screen Y
  while the control and menu expand equally above and below it.
- A clearer vector icon follows the supplied handwritten wave, with more legible
  thin and thick halves at small sizes.
- Link previews, tag backdrops, flashcard frames, and erase contact account for
  the displayed ink thickness. Field scaling previews preserve the final width.
- Flashcard rendering and lifecycle handling are optimized for canvas interaction.

### Fixed

- Thickness assignments retain their membership through save/load, Undo/Redo,
  recognition, compilation, source-ink restoration, and field transformations.
- Existing percentages keep their exact thickness when opening older documents.
- Cancelled adjustments and unchanged values do not create saved edits; stale
  background results cannot overwrite an active thickness edit.
- Hidden flashcard ink is excluded from semantic selections. Shared tag pickers,
  slider keyboard input, and menu teardown preserve their interaction state.

## [0.14.1] - 2026-11-20

### Added

- Published a saved development build with pen-first vector ink, geometry and
  personal-symbol recognition, structured ink fields, and stroke-to-stroke links.
- Included notebook and free dotted canvas modes, smooth navigation, Undo/Redo,
  bilingual documentation, installation archives, and a complete project backup.

[0.18.0]: https://github.com/DM-13-Prod/graphite/compare/0.17.4...0.18.0
[0.17.4]: https://github.com/DM-13-Prod/graphite/compare/0.17.3...0.17.4
[0.17.3]: https://github.com/DM-13-Prod/graphite/compare/0.17.0...0.17.3
[0.17.0]: https://github.com/DM-13-Prod/graphite/compare/0.16.7...0.17.0
[0.16.7]: https://github.com/DM-13-Prod/graphite/compare/0.16.6...0.16.7
[0.16.6]: https://github.com/DM-13-Prod/graphite/compare/0.16.0...0.16.6
[0.16.5]: https://github.com/DM-13-Prod/graphite/compare/0.16.0...c00152db99b772d5505c72bb0de1fdcd9714cf1d
[0.16.0]: https://github.com/DM-13-Prod/graphite/compare/0.15.5...0.16.0
[0.15.5]: https://github.com/DM-13-Prod/graphite/compare/0.15.2...0.15.5
[0.15.2]: https://github.com/DM-13-Prod/graphite/compare/0.15.0...0.15.2
[0.15.0]: https://github.com/DM-13-Prod/graphite/compare/0.14.6...0.15.0
[0.14.6]: https://github.com/DM-13-Prod/graphite/compare/0.14.1...0.14.6
[0.14.1]: https://github.com/DM-13-Prod/graphite/releases/tag/0.14.1
