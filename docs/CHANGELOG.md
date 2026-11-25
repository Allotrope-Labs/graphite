# Changelog

## Unreleased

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

[0.15.0]: https://github.com/DM-13-Prod/graphite/compare/0.14.6...0.15.0
[0.14.6]: https://github.com/DM-13-Prod/graphite/compare/0.14.1...0.14.6
[0.14.1]: https://github.com/DM-13-Prod/graphite/releases/tag/0.14.1
