# Graphite offline files

## Choosing a format

Open **Хранение и перенос → Формат новых конспектов** to choose the default for new drawings.
See also the [instructions in Russian](../SETTINGS.md#хранение-и-перенос). A `.graphite`
or `.gph` file can use any of these options:

| Option | Saved representation |
| --- | --- |
| **Полный JSON** | Readable UTF-8 JSON for export, debugging and Git. |
| **Полный GRPH** | Default. GRPH 2.0 Exact preserves all values, including signed zero. |
| **Компактный GRPH** | Opt-in. GRPH 2.0 Compact keeps every point, pressure, timestamp and pen break. It can round some x/y values by at most 0.0005 canvas units per axis if that saves space and preserves the current SVG path, bounding box and occupied grid cells. |

**Only a backup can restore pre-rounding coordinates.** Switching from Compact
to Exact or JSON preserves the stored values. When rounding would not help,
Compact can be two bytes larger than Exact because of its profile name.

Existing drawings retain their format and profile across edits, autosaves,
reopening and link updates. Graphite reads [GRPH 1.0](grph-1.0.md) and
[GRPH 1.1](grph-1.1.md) as Exact. Opening a file does not rewrite it. The next
binary write uses [GRPH 2.0](grph-2.0.md), which supports both v6 and v7 trees.

Before saving GRPH in a shared vault, verify and reopen a 2.0 test copy on every
device. Graphite 0.19.6 reads v6 JSON. For that version, choose **Полный JSON**
and convert existing v6 drawings while the newer plugin is installed. For v7,
restore the verified backup from before the first website save to a separate
file, then convert that v6 copy to JSON. Changing storage format preserves the
logical schema, including website links.

## Comparing and converting drawings

1. Save pending edits. In **Хранение и перенос**, choose **Изменить формат** on the open
   drawing's card. For multiple files, open **Папка или хранилище**, choose a
   folder including subfolders or **Всё хранилище**, then **Изменить формат**.
2. Pick **Новый формат** and click **Рассчитать план**. The converter reads the
   saved revision and measures the available formats without writing the file.
   Review the three sizes, file list and space needed for backups. A repeat
   conversion to the same current profile skips files without savings. A change
   of format or profile, or an upgrade from GRPH 1.x, can increase file size.
3. Choose **Выполнить план** and confirm. Graphite checks the source and planned
   output hashes, verifies a backup before replacement, then checks the bytes
   read back from disk. If another edit intervenes, review the conflict and
   calculate a new plan. A conversion that rounds points or follows an autosave
   that rounded them reloads the open drawing and resets Undo. Routine Compact
   autosaves keep the live coordinates and Undo history in memory.
4. Use **Проверить файл** to verify the saved drawing. Let sync finish before
   opening it elsewhere. To resume an interrupted batch, use **Восстановление →
   Журнал переноса → Продолжить перенос**.

For a separate export, use **Экспорт в JSON → С диска** for the last saved
version or **Из редактора** for the current edits. **Сохранить .bak** copies
the original bytes. For a folder or vault the default **Создать копии в JSON**
exports separate files. **Импорт из JSON** creates a new drawing in the format
you select.

## Drawing recovery

Back up drawings, linked Markdown files and the vault's recovery folder separately.
Graphite keeps the journal and verified copies in `graphite-recovery` under the
vault's configuration directory (normally `.obsidian`). These files can include
hidden answers, reserved ink and personal pen samples.

To see a startup reminder when copies need review, enable **Хранение и перенос → Уведомления о резервных копиях**. Reminders are off by default. Graphite still checks the copies in the background.

1. In **Хранение и перенос → Восстановление → Резервные копии**, select the original path and time. Choose **Создать копию** with a new `.graphite` or `.gph` name. Open the copy and check it before replacing anything.
2. **Откатить файл** restores the original bytes of a verified conversion. For a batch use **Журнал переноса → Откатить перенос**. Graphite checks the converted revision and, if rounding changed coordinates, verifies the Compact result against the original. After later edits, restore a separate copy to keep both versions.
3. If the plugin cannot start, match the `path` in a journal `.json` entry to the `.bak` with the same stem. Copy that file to a new location and compare its SHA-256 to `before`. Use the [offline verifier and exporter](#offline-conversion) on the copy.

## Восстановление конспектов

Сохраняй отдельно конспекты, связанные Markdown-файлы и папку восстановления.
Журнал и проверенные копии находятся в `graphite-recovery` внутри папки настроек
хранилища (обычно `.obsidian`). В копии могут входить скрытые ответы, резервы и
личные образцы почерка.

Чтобы при запуске видеть, сколько копий нужно проверить, включи **Хранение и перенос → Уведомления о резервных копиях**. По умолчанию уведомления выключены. Graphite проверяет копии в фоне независимо от этой настройки.

1. В разделе **Хранение и перенос → Восстановление → Резервные копии** выбери запись по пути и времени. Укажи новое имя `.graphite` или `.gph` и нажми **Создать копию**. Открой и проверь её перед заменой оригинала. Чтобы продолжить прерванный перенос, открой **Журнал переноса**.
2. **Откатить файл** возвращает исходные байты после проверенного переноса, если файл с тех пор не менялся. Для нескольких файлов открой **Журнал переноса → Откатить перенос**. При округлении Graphite дополнительно сверит результат с преобразованием оригинала. Если уже есть более поздние правки, создай копию рядом. Преобразование в полный формат само по себе исходную точность не вернёт.
3. Если плагин не запускается, найди запись `.json` в журнале по полю `path`. Скопируй одноимённый `.bak` в другое место и сверь SHA-256 копии с полем `before`. Проверь и экспортируй копию [автономной утилитой](#offline-conversion).

## Offline conversion

Use [tools/graphite.py](../../tools/graphite.py) with Python 3.10+ and its standard library. It verifies and exports GRPH 1.0, 1.1 and both 2.0 profiles. `pack` writes **GRPH 2.0 Exact**. Compact creation uses the editor's rendering checks. The tool works offline on copies and also accepts `-` for standard input. Existing output files are always protected. `.gph` and `.graphite` use the same detection rules.

```sh
python tools/graphite.py inspect Lecture.graphite
python tools/graphite.py verify Lecture.graphite
python tools/graphite.py export Lecture.graphite --pretty -o Lecture.graphite.json
python tools/graphite.py pack Lecture.graphite.json -o Restored.gph
python tools/graphite.py export Lecture.graphite --stdout
python tools/graphite.py export-tree Notes --out JSON-export --dry-run --verify
python tools/graphite.py export-tree Notes --out JSON-export --verify
```

`inspect` checks metadata, `verify` checks all blocks. `export` reconstructs the full saved tree, including concealed answers, archived ink, extensions and calibration. Referenced Markdown files remain external. A JSON export keeps the logical schema and point precision. Back up the original bytes to preserve formatting. Compression provides no confidentiality. `pack` requires v6 or v7. Convert legacy schemas explicitly in the editor on a copy first. The reference packer prioritizes simplicity and allocates the full tree. The GRPH exporter seeks to blocks and caches eight decoded blocks. Metadata and ordinary JSON inputs must fit memory.

Exit codes are 0 for success, 2 for usage, 3 for incompatible data, 4 for damaged data, 5 for I/O or destination collision, 6 for resource limits and 7 for partial tree export. Successful tree output keeps relative paths and appends `.json` to each original filename. Errors go to stderr. Publication uses a sibling temporary file and a no-replace filesystem operation. On Unix the output filesystem must support hard links.

See the [GRPH 2.0 specification](grph-2.0.md), [schema v6](graphite-v6.schema.json), [schema v7](graphite-v7.schema.json) and the [synthetic fixture generator](../../scripts/fixtures/storage/document.js). Run `bun test scripts/storage.test.js` for both conversion directions, integrity failures and incremental writes.
