# Graphite 0.18.7

Personalize Pie and handwriting, configure both menu layouts, and manage symbol
calibration in one searchable settings window. This release includes all changes
since the previous published GitHub Release, **0.17.4**, including work recorded
under the **0.18.0** and **0.18.5** development versions.

**Platform:** desktop Obsidian; optional native pressure adapter on Windows

**Declared minimum Obsidian version:** `1.5.0`

**Plugin ID / installation folder:** `graphite-files`

## Appearance and pen defaults

- Set each Pie page's selection, separator and cursor colors with live previews,
  theme roles or exact HEX/RGB/HSV. Alternate colors independently inherit their
  main-page counterparts; choosing a color detaches only that link.
- Configure the Graphite UI accent, base handwriting display color, accent-pen
  color, and quick-highlight color and thickness. Display-only color changes keep
  the drawing and Undo intact; quick highlighting remains one reversible action.
- Choose pen smoothing and width as the reset baseline for Pie controls. Factory
  defaults are **50% smoothing** and **2 px width**; existing saved choices become
  the initial baseline. In-progress contacts retain their captured settings.
- Share configurable mouse pressure between the drawing canvas and test pad.
- Use the same **320 ms** color effects in the appearance preview, drawing Pie and
  test pad. Separator color fills from the center outward, staggered with incoming
  petals; continuous color dragging follows the pointer without eased lag.
- Keep default labels inside pen panels, extending the panel downward when labels
  need another row. Restore the stationary crosshair after Pie closes and safely
  reuse focused controls. Settled artwork releases temporary compositor hints and
  aligns placement to physical pixels.

## Settings, layouts and symbols

- Find **62 settings** in eight categories with detailed help, searchable aliases,
  keyboard-accessible lists, local focus ownership and theme-aware controls.
- Configure independent **6/8-sector** Pie profiles and shape menus with visible
  drag-and-drop and keyboard reordering. The isolated Pie test pad follows the
  current draft without saving it or changing the drawing or working pen.
- Select categories and individual signs from **Basic, Mathematics, Arrows and
  Logic**. Five examples per selected sign enable personal calibration; deselecting
  signs preserves their samples and completed unsaved recorder strokes.
- Keep arrow gestures and scratch erase independent from automatic formatting.
  New recognition choices apply at packet boundaries; started packets retain their
  original settings. Appearance edits reuse prepared recognition data.
- Serialize preference writes, retain failed edits for retry, detect external
  conflicts, keep newer schemas read-only and release input/resources on close.

## Drawing structure and input

- Preserve each drawing's field profile in **document format v6**. Explicit field
  rebuilding keeps ink coordinates, logical identities and links in one Undo.
- Improve symbol/wave field membership, nested-container transforms, directional
  ellipse growth and endpoint-anchored analytic arrows.
- Prevent stale Huion recovery or delayed context menus from reopening a hidden
  Pie. Bound Pie/Pan release recovery to its current button gesture and consume
  recovery once, preserving independent writing contacts.

## Downloads and installation

| Asset | Purpose |
| --- | --- |
| **`graphite-0.18.7-plugin.zip`** | Complete manual installation, including runtime files, templates, recognition data, readable pressure-helper sources and third-party notices. Personal settings are omitted. |
| `graphite-0.18.7-backup.zip` | Source snapshot with build instructions, tests and documentation. |
| `SHA256SUMS.txt` | SHA-256 checksums for the five standalone runtime files and both ZIPs. |

The five runtime files — `main.js`, `manifest.json`, `styles.css`, `engine-worker.js`
and `default_templates.json` — are also attached separately. The embedded renderer
worker supports a standard three-file installation of `main.js`, `manifest.json`
and `styles.css`.

With Obsidian closed, extract **`graphite-0.18.7-plugin.zip`** into the vault's
`.obsidian/plugins/` directory and replace the `graphite-files/` plugin files.
Existing `data.json` remains in place, preserving settings and calibration.
Reopen Obsidian and enable **Graphite Files**. Use the plugin ZIP for normal updates;
the backup ZIP contains the source, tests and documentation.

Settings and symbol schemas are **2**, drawing format is **v6**, and sample JSON
and device storage remain **v1**. Legacy documents are not rewritten on opening;
their next normal save uses the current drawing format. Old symbol preferences
retain the previously available packs during migration.

## Verification

- Production bundles build with **Bun 1.3.14**; bundled-worker runtime smoke returns
  **`valid: true`**.
- The full implementation suite passed **1,533 tests across 46 files**, with
  **254,065 assertions** and no failures.
- Version **0.18.7** release checks passed another **94 plugin/settings-modal tests**
  with **1,848 assertions**, including standard three-file installation and native
  helper source compilation/cleanup.
- Isolated Obsidian **1.15.1** checks cover settings input, failed-write retry,
  read-only behavior, color previews, canvas/test-pad Pie profiles **6/8**,
  interrupted motion, reduced motion, stationary cursor recovery, label placement,
  zoom/DPR **1 / 1.25 / 1.5**, and resource teardown with restored baseline data.
- Earlier settings checks also used an Obsidian **1.5.3** application package in
  the current Electron shell. The latest appearance fixes were not rerun there;
  exact Obsidian 1.5.0 and macOS/Linux acceptance remain unverified.
- Live-drag frame intervals had p50 **16.6–16.7 ms** and p95 **16.9–17.3 ms**, with
  isolated frame/layout spikes. Subjective visual sharpness, live screen-reader
  behavior and physical Huion/Raw Input still need direct acceptance.

**Changelog:** https://github.com/DM-13-Prod/graphite/blob/0.18.7/docs/CHANGELOG.md

**Full diff:** https://github.com/DM-13-Prod/graphite/compare/0.17.4...0.18.7

---

## По-русски

**Graphite 0.18.7** включает все изменения после опубликованного **0.17.4**:

- Единое окно с **62 настройками**, поиском, подробной помощью, редакторами Pie
  **6/8** и меню фигур. Тестовое поле автоматически использует черновик раскладки.
- Цвета выделения, разделителей и курсора обеих страниц Pie с независимыми
  привязками; акцент интерфейса, цвета рукописи и акцентной ручки, оформление
  быстрого выделения. Предпросмотр, холст и тестовое Pie используют эффекты **320 мс**.
- Настраиваемая база сброса пера: заводские **50% сглаживания** и **2 px толщины**.
  Прежние сохранённые значения сохраняются. Подписи значений помещаются в панель,
  а курсор возвращается после закрытия Pie без дополнительного движения.
- Выбор категорий и отдельных символов, калибровка выбранных знаков с сохранением
  образцов и незавершённой записи. Стрелки и штриховой ластик работают независимо
  от общего автоформатирования.
- Собственный профиль полей рисунка в формате **v6**, уточнённые правила вложенных
  контейнеров, роста эллипсов и стрелок; исправления устаревшего восстановления Huion.

Для обновления скачайте **`graphite-0.18.7-plugin.zip`** и при закрытом Obsidian
распакуйте его в `.obsidian/plugins/` с заменой файлов папки `graphite-files/`.
Личный `data.json` сохраняется. Полный набор проверок — **1533 теста, 0 ошибок**;
сборка, runtime-smoke и нативные проверки в изолированном Obsidian прошли.
Визуальная приёмка резкости и физический Huion остаются непроверенными.
