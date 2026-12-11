# Graphite 0.19.5

A calmer start for every new drawing: two familiar paper choices on the left,
Allotrope news on the right, and quick access to release details and settings.
This release includes all changes since **0.18.7**, including the **0.19.0**
development iteration.

**Platform:** desktop Obsidian; optional native pressure adapter on Windows

**Declared minimum Obsidian version:** `1.5.0`

**Plugin ID / installation folder:** `graphite-files`

## A simpler start screen

- Choose notebook paper or a free canvas from two compact, keyboard- and
  pen-friendly buttons. The left column starts with “Новый лист” and keeps room
  around the choices; the repeated Graphite/version row has been removed.
- See the complete embedded AVIF banner, theme-aware icons and a flat,
  top-aligned layout. The wide screen is about **640 × 559 px**, with one third
  reserved for news. Narrow panels stack sections and short panels scroll.
- Read “Новости Allotrope” as a compact list with matching newspaper icons and
  a subtle heading separator. Open release details offline or jump directly to
  Graphite's Appearance and Pie settings, then return to the news item.
- Find GitHub and Lava top in the footer. Discord and Telegram show an inactive
  “Скоро” state until their community destinations are available.
- Activate support with a heart beat and sparks followed by one delayed link
  opening. The heart stays filled for the Obsidian session across sheets,
  detached windows and plugin reloads.

## Smoother motion and reliable input

- Return to a blank drawing tab without a visible flash or a delayed animation
  restart. An initialized drawing never briefly shows the start screen while
  its file is loading.
- Smoothly enter and dismiss the start screen, open and close release details,
  and fade community/support highlights in either direction, including quick
  cursor reversals. Live reduced motion and the plugin's animation setting apply
  throughout.
- Keep drawing, pan, zoom, HUD and canvas shortcuts blocked while the start
  screen owns input. A left/right click or pen tap outside the screen dismisses
  it without drawing; that contact remains blocked until release.
- Preserve the chosen paper after Undo returns the drawing to empty and after
  reopening. Reading news or settings leaves the document and history intact.
- Keep one close button in release details, return focus to its source, and
  correctly move input handlers and dialogs with detached drawing windows.

## Downloads and installation

| Asset | Purpose |
| --- | --- |
| **`graphite-0.19.5-plugin.zip`** | Complete manual installation, including runtime files, templates, recognition data, readable pressure-helper sources and notices. Personal settings are omitted. |
| `graphite-0.19.5-backup.zip` | Source snapshot with build instructions, tests and documentation. |
| `SHA256SUMS.txt` | SHA-256 checksums for the five standalone runtime files and both ZIPs. |

The five runtime files — `main.js`, `manifest.json`, `styles.css`, `engine-worker.js`
and `default_templates.json` — are also attached separately. Both the banner and
renderer worker are embedded in `main.js`, supporting a standard three-file
installation of `main.js`, `manifest.json` and `styles.css`.

With Obsidian closed, extract **`graphite-0.19.5-plugin.zip`** into the vault's
`.obsidian/plugins/` directory and replace the `graphite-files/` plugin files.
Existing `data.json` remains in place, preserving settings and calibration.
Reopen Obsidian and enable **Graphite Files**.

Settings and symbol schemas remain **2**, drawing format **v6**, and sample JSON
and device storage **v1**. Older saved paper modes remain compatible; the next
normal save preserves the explicit paper-initialization marker.

## Verification

- Production bundles build with **Bun 1.3.14**; the shipped-worker smoke returns
  **`valid: true`**.
- **1,570 tests across 47 files**, **254,608 assertions**, no failures.
- Isolated Obsidian **1.15.1** checks cover **32 theme/size/font combinations**,
  keyboard and synthetic pen activation/cancellation, focus return, input locks,
  offline release details, live reduced motion, zoom **1 / 1.25 / 1.5** and popouts.
- First-frame tab-return sampling, six delayed-file-read scenarios, interrupted
  hover transitions and session-persistent support feedback passed.
- Visual layout and motion were checked through DOM/CSS metrics and frame samples;
  physical pen behavior and subjective screenshot review were not part of this run.

**Changelog:** https://github.com/DM-13-Prod/graphite/blob/0.19.5/docs/CHANGELOG.md

**Start-screen guide:** https://github.com/DM-13-Prod/graphite/blob/0.19.5/docs/SPLASH-0.19.5.md

**Full diff:** https://github.com/DM-13-Prod/graphite/compare/0.18.7...0.19.5

---

## По-русски

**Graphite 0.19.5** — обновлённый стартовый экран с простым выбором из двух листов
слева и «Новостями Allotrope» справа:

- Плоский макет **640 × 559 px**, полностью видимый баннер, аккуратные иконки,
  адаптация к узким и коротким панелям. Строка «Graphite · версия» слева убрана,
  заголовок и выбор бумаги подняты на её место.
- Новости открывают подробности релиза офлайн или нужную категорию настроек;
  после закрытия фокус возвращается к исходной записи.
- Появление без рывка при возврате к вкладке, отсутствие вспышки сплеша при
  загрузке готового рисунка, плавное снятие hover и поддержка reduced motion.
- Клик мышью или касание пера вне экрана только закрывает его: холст остаётся
  защищённым от случайного штриха до отпускания контакта.
- Выбранная бумага сохраняется после Undo до пустого листа и повторного открытия.
- Поддержка через Lava top с ударом сердца, искрами и одним отложенным переходом;
  заливка сердца сохраняется на время сессии Obsidian.

Для обновления скачайте **`graphite-0.19.5-plugin.zip`** и при закрытом Obsidian
распакуйте его в `.obsidian/plugins/` с заменой файлов папки `graphite-files/`.
Личные настройки и калибровка в `data.json` сохранятся.

Проверки: **1 570 тестов, 0 ошибок**, сборка и runtime-smoke, 32 сочетания
оформления/размеров и регрессии загрузки, анимаций, ввода и отдельных окон.
