# Graphite 0.21.1

Start with a pen, a page and a few choices you can change as you write. This release rolls up **all changes since 0.20.0**, including the 0.20.1, 0.20.4 and 0.21.0 development milestones.

**Platform:** desktop Obsidian; optional Windows Native input

**Declared minimum Obsidian version:** `1.5.0`

**Plugin ID / installation folder:** `graphite-files`

## Before you update: shared vaults

**Update every device before editing shared drawings.** Existing GRPH 1.0 and 1.1 files open without being rewritten. The next binary save writes **GRPH 2.0**. Saving a website link requires document schema 7. Switching to JSON or deleting a link does not downgrade the schema. Keep a verified pre-upgrade backup if you need an older reader.

## Start writing sooner

- Choose pen, paper, writing aids, appearance and menu placement in a new vault. Resume an unfinished local setup or accept recommendations. Existing configurations skip first-run setup.
- The first welcome waits 300 ms. The one-time Quick setup hint waits for an editable canvas, including paper selection. Adjust settings above the zoom indicator and bring the shortcut back from settings later.
- Use the English or Russian interface and choose which side menus open on. The plugin now appears as **Graphite** in Community Plugins; its folder and settings stay in place.

## Ink, fields and links

- Watch fields update as you write. Move groups, preview spacing and commit a large edit in one history step. Ellipses can grow around handwriting. Visible ink tiles can be rendered in the background on supported desktops.
- Attach an HTTP(S) link to handwritten ink. Website targets stay separate from vault Graph nodes. Pen gestures and Pie selection better tolerate delayed button input, and scratch erasing is less likely to remove cursive writing.
- New two-button profiles use **F9** for the lower button and **F8** for the upper one. Existing bindings are preserved. Tablet settings include touch controls and opt-in input diagnostics.

**Input choice:** Pointer Events is the factory default. On Windows, first-run recommendations select Windows Native unless you already chose another source. Native mode uses a local Windows PowerShell process to compile the included C# pressure helper. An authorised HID trace can also request it. Digitizer reports can arrive while Obsidian is unfocused. See the [full disclosure](https://github.com/DM-13-Prod/graphite/blob/0.21.1/docs/reviewer-notes/README.md).

## Downloads and installation

| Asset | Purpose |
| --- | --- |
| **`graphite-0.21.1-plugin.zip`** | Manual install with runtime, templates, recognition data, readable helper sources, license and notices. |
| `graphite-0.21.1-backup.zip` | Filtered source snapshot with build tools, documentation and the offline converter. Not a backup of your vault. |
| `SHA256SUMS.txt` | Checksums for both archives and the five standalone files. |

BRAT can use `main.js`, `manifest.json` and `styles.css`. `engine-worker.js` and `default_templates.json` are also attached separately; `main.js` embeds the worker sources and default templates.

For manual updates, close Obsidian and extract **`graphite-0.21.1-plugin.zip`** into `.obsidian/plugins/`. Replace the matching files under `graphite-files/`, keep `data.json`, reopen Obsidian and enable **Graphite**. Right-click a folder and choose **New Graphite file**.

Full GRPH (Exact) is the lossless default. Compact is optional: it keeps all samples but can round coordinates after visual and size checks. Converting back cannot recover discarded precision. Use the [offline verification and recovery guide](https://github.com/DM-13-Prod/graphite/blob/0.21.1/docs/format/README.md).

## Verification

- Bun **1.3.14** build and shipped-worker smoke: **`valid: true`**.
- **2,067 tests across 57 files**, 282,758 assertions, **0 failures**. Three Python converter tests passed.
- Windows source compilation, Raw Input readiness and owner-exit cleanup were exercised. The README demonstrations use scripted ink in a disposable Obsidian vault; they are not physical tablet tests.

**Changelog:** https://github.com/DM-13-Prod/graphite/blob/0.21.1/docs/CHANGELOG.md

**Full diff:** https://github.com/DM-13-Prod/graphite/compare/0.20.0...0.21.1

---

## По-русски

**Graphite 0.21.1** объединяет изменения с 0.20.0. Минимальная заявленная версия настольного Obsidian — 1.5.0.

**Перед записью в общее хранилище обновите все устройства.** Файлы GRPH 1.0 и 1.1 открываются без изменений, но при следующем двоичном сохранении записываются в GRPH 2.0. Первая сохранённая ссылка на сайт требует схемы 7. Экспорт в JSON не понижает схему. Сохраните проверенную копию до обновления. Полный GRPH сохраняет исходную точность; компактный профиль может округлять координаты.

- Приветствие в новом хранилище появляется через 300 мс. Настройку можно продолжить с места остановки. Подсказка быстрого доступа появляется один раз на первом доступном для письма холсте, после выбора бумаги.
- Русский и английский интерфейсы, выбор стороны меню, профили планшетов и управление касаниями. В новых двухкнопочных профилях нижняя кнопка — F9, верхняя — F8. Старые назначения сохраняются.
- Поля обновляются во время письма, эллипсы растут вокруг текста. Ускорены перемещение, предпросмотр и отрисовка. Сайты можно привязать к штрихам без добавления узлов в граф. Жестовый ластик реже принимает рукопись за зачёркивание.
- Заводской ввод — Pointer Events. На Windows рекомендации первого запуска выбирают Windows Native, если вы не указали другой источник. Нативное давление и отдельно разрешённая запись HID могут запускать локальную компиляцию C# через Windows PowerShell. Дигитайзер может передавать отчёты и при неактивном окне.

Для ручного обновления закройте Obsidian и распакуйте **`graphite-0.21.1-plugin.zip`** в `.obsidian/plugins/` с заменой файлов в `graphite-files/`. Сохраните свой `data.json`. Включите **Graphite** и выберите **Создать файл Graphite** в контекстном меню папки.

Проверки: **2 067 тестов Bun, 0 ошибок**, три теста автономной утилиты Python, сборка и проверка worker. Физическое перо в этом прогоне не тестировалось.
