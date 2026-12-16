# Graphite offline files

## Choosing a format

The editor stores v6 drawings in GRPH 1.0 or JSON and v7 drawings in [GRPH 1.1](grph-1.1.md) or JSON. **Хранение и перенос → Формат новых конспектов** controls new drawings only. On the open drawing's card, use **Проверить файл** to verify the saved version. Both formats use `.graphite` or `.gph`.

Before switching a shared vault to GRPH, check that every device can verify and reopen a GRPH test copy. The published 0.19.6 plugin reads v6 JSON. For a v7 drawing, restore the verified backup from before the first website save to a separate file. Converting a v7 drawing to JSON preserves v7. For v6 drawings, select JSON for new files and convert existing GRPH 1.0 drawings while the newer plugin is installed.

- For one drawing, choose **Изменить формат → Читаемый JSON** on its card.
- For multiple drawings, open **Папка или хранилище**, select a folder or **Всё хранилище**, then choose **Преобразовать в JSON**. The default **Создать копии в JSON** exports separate files and keeps the originals in their current format.

Choose **Рассчитать план**, review the file list and estimated space, then choose **Выполнить план** and confirm. Verify the result and let sync finish before opening it elsewhere.

## Drawing recovery

Back up drawings, linked Markdown files and the vault's recovery folder separately.
Graphite keeps the journal and verified copies in `graphite-recovery` under the
vault's configuration directory (normally `.obsidian`). These files can include
hidden answers, reserved ink and personal pen samples.

1. In **Хранение и перенос → Восстановление → Резервные копии**, select the original path and time. Choose **Создать копию** with a new `.graphite` or `.gph` name. Open the copy and check it before replacing anything. To resume an interrupted transfer, open **Журнал переноса**.
2. Use **Откатить файл** for a verified conversion only if the file still matches the converted version. After subsequent edits, convert the current drawing back to JSON to keep those edits.
3. If the plugin cannot start, match the `path` in a journal `.json` entry to the `.bak` with the same stem. Copy that file to a new location and compare its SHA-256 to `before`. Use the [offline verifier and exporter](#offline-conversion) on the copy.

## Восстановление конспектов

Сохраняй отдельно конспекты, связанные Markdown-файлы и папку восстановления.
Журнал и проверенные копии находятся в `graphite-recovery` внутри папки настроек
хранилища (обычно `.obsidian`). В копии могут входить скрытые ответы, резервы и
личные образцы почерка.

1. В разделе **Хранение и перенос → Восстановление → Резервные копии** выбери запись по пути и времени. Укажи новое имя `.graphite` или `.gph` и нажми **Создать копию**. Открой и проверь её перед заменой оригинала. Чтобы продолжить прерванный перенос, открой **Журнал переноса**.
2. Кнопка **Откатить файл** возвращает исходные байты после проверенного переноса, если файл с тех пор не менялся. Чтобы сохранить последующие правки при возврате к JSON, преобразуй текущий конспект в JSON.
3. Если плагин не запускается, найди запись `.json` в журнале по полю `path`. Скопируй одноимённый `.bak` в другое место и сверь SHA-256 копии с полем `before`. Проверь и экспортируй копию [автономной утилитой](#offline-conversion).

## Offline conversion

Use `tools/graphite.py` with Python 3.10+ and its standard library. It works offline on copies and also accepts `-` for standard input. Existing output files are always protected. `.gph` and `.graphite` use the same detection rules.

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

See [GRPH 1.0](grph-1.0.md) with [schema v6](graphite-v6.schema.json), [GRPH 1.1](grph-1.1.md) with [schema v7](graphite-v7.schema.json), and the [synthetic fixture generator](../../scripts/fixtures/storage/document.js). Run `bun test scripts/storage.test.js` for both conversion directions, integrity failures and incremental writes.
