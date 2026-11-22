# Changelog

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

[0.14.6]: https://github.com/DM-13-Prod/graphite/compare/0.14.1...0.14.6
[0.14.1]: https://github.com/DM-13-Prod/graphite/releases/tag/0.14.1
