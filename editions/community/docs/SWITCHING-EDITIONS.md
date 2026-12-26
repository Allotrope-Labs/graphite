# Switching editions

[English overview](../README.md) · [Смена редакции](#смена-редакции) · [Русский](../README.ru.md)

**One active edition per vault.** Look for **Graphite** (Full) or **Graphite Community Edition**, both by **Allotrope**. Community 1.1.1 was also displayed as Graphite. Its folder and ID have not changed, so updating Community needs no transfer. An unrelated task manager used the same `graphite` folder as Full. Check the author before installing Full; never overwrite another plugin’s folder.

| Edition | Under your vault’s configuration folder | Desktop | Update channel |
| --- | --- | --- | --- |
| Full | `plugins/graphite/` | 1.5.0+ | [Full releases](https://github.com/Allotrope-Labs/graphite/releases) or BRAT `Allotrope-Labs/graphite` |
| Community | `plugins/graphite-community/` | 1.5.3+ | [Obsidian directory](https://community.obsidian.md/plugins/graphite-community) or [manual installation](../README.md#manual-installation-and-updates) |

**Updating Community 1.1.1 or 1.1.2 to 1.1.3?** Use [the update instructions](../README.md#install). Keep `data.json` and skip the transfer commands below. They are only for switching between Full and Community.

## Full → Community

1. Save and close all drawings. Disable both editions, finish sync and quit Obsidian on all devices sharing the configuration. Back up the vault including linked notes, the configuration folder (usually `.obsidian`), templates and `graphite-recovery/`. Keep the same profile and vault location.
2. Keep Full installed. Put Community’s `main.js`, `manifest.json` and `styles.css` together in its **own** folder. An early internal Community build with ID `graphite` counts as the source for this transfer. Retire that old build before using BRAT for Full.
3. From this source checkout with Bun 1.3.14, preview the [transfer](../scripts/switch-edition.js). Substitute the actual configuration directory. Review the paths and conflicts before applying:

```sh
bun scripts/switch-edition.js "/path/to/Vault/.obsidian" --to community
bun scripts/switch-edition.js "/path/to/Vault/.obsidian" --to community --apply
```

4. A conflict stops the transfer. Add `--replace` only if the source should win **all** listed conflicts. Keep the printed backup name. Restart and enable only Community. Look for **Community Edition** in About. Check a drawing, links, calibration, Pie, network choice and command hotkeys. Community uses Pointer Events and remembers Full’s pressure preference.

## Community → Full

Repeat the backup and shutdown steps. Install Full in its own folder if missing; keep automatic enabling off in BRAT. Preview, then apply with `--to full` instead of `--to community`. Review conflicts again. Enable only Full and verify hardware preferences, command bindings and personal symbols. For regular updates replace just the three files of the chosen edition. No transfer is needed within an edition. If both IDs are enabled at startup, Full has priority. Disable the active edition before switching.

## What moves and how to undo it

The tool copies `data.json` (including calibration and the network choice) and any `default_templates.json` and `graphite-personal-templates.json` present at the source. It mirrors the shared commands in `<config>/hotkeys.json`: an empty list stays unbound and a missing source assignment resets the destination to defaults after conflict approval. Source, Full-only and unrelated command bindings remain in place. Check for combinations already used by other commands in **Settings → Hotkeys**. Device settings, pen buttons, local setup drafts, caches, drawings and [recovery copies](format/README.md#drawing-recovery) stay in the vault or local profile. There is no continuous sync between folders.

To undo before making further edits, disable both, quit Obsidian, then preview `bun scripts/switch-edition.js "/path/to/Vault/.obsidian" --restore graphite-switch-XXXXXX` using the real backup name. Append `--apply` to restore. If files have since changed, compare the originals in `<config>/graphite-switch-XXXXXX/` manually. Keep backups private: they may include samples and all custom hotkeys.

## Смена редакции

**В одном хранилище включай одну редакцию.** Ищи **Graphite** (Full) или **Graphite Community Edition** от **Allotrope**. У Full папка `plugins/graphite/` и минимум 1.5.0, у Community — `plugins/graphite-community/` и минимум 1.5.3. В Community 1.1.1 отображалось имя Graphite. Папка и ID не менялись, при обновлении Community перенос не нужен. Папку `graphite` также использовал сторонний менеджер задач. Перед установкой Full проверь автора в `manifest.json`, чтобы не перезаписать чужой плагин.

**Обновляешь Community с 1.1.1 или 1.1.2 до 1.1.3?** Следуй [инструкции по обновлению](../README.ru.md#install) и сохрани `data.json`. Команды ниже нужны только при переходе между Full и Community.

1. Сохрани и закрой рисунки. Отключи обе редакции, дождись синхронизации и закрой Obsidian на всех устройствах с общими настройками. Скопируй хранилище со связанными заметками и папкой настроек, включая шаблоны и `graphite-recovery/`. Сохрани путь к хранилищу и профиль Obsidian.
2. Оставь исходную редакцию на месте. Установи три файла `main.js`, `manifest.json`, `styles.css` [Community](../README.ru.md#ручная-установка-и-обновление) или [Full](https://github.com/Allotrope-Labs/graphite/releases) в отдельную папку нужной редакции. Для Full в BRAT используй `Allotrope-Labs/graphite` без автоматического включения. Старую внутреннюю Community с ID `graphite` переноси как Full → Community до установки настоящей Full.
3. В корне исходников запусти Bun 1.3.14. Подставь путь к папке настроек. Выбери **одну** команду для предварительного просмотра:

```sh
bun scripts/switch-edition.js "C:\Vault\.obsidian" --to community
bun scripts/switch-edition.js "C:\Vault\.obsidian" --to full
```

4. Проверь список и повтори выбранную команду с `--apply`. При конфликте запись остановится. Добавляй `--replace`, только если хочешь заменить **все** указанные значения данными источника. Сохрани имя резервной папки. Запусти Obsidian и включи только целевую редакцию. Если при запуске включены обе, приоритет у Full.
5. Проверь «О плагине», рисунок, ссылки, личные символы, настройки сети, Pie и горячие клавиши команд. Community показывает **Community Edition** и использует Pointer Events. При возврате в Full проверь сохранённый источник давления. При обычном обновлении одной редакции меняй только её три файла, без переноса.

Скрипт копирует `data.json` с калибровкой и сетевым выбором, при наличии — `default_templates.json` и `graphite-personal-templates.json`. В `hotkeys.json` он переносит назначения общих команд: пустой список оставляет команду без клавиши, отсутствие назначения после подтверждения сбрасывает его к умолчанию. Назначения источника, остальных плагинов и команд только для Full сохраняются. Проверь совпадения сочетаний в настройках Obsidian. Параметры устройства, кнопки пера, черновик мастера, кэши, рисунки и [копии для восстановления](format/README.md#восстановление-конспектов) остаются в профиле или хранилище. Папки редакций не синхронизируются автоматически.

Для отката отключи обе редакции и закрой Obsidian. Вместо `--to …` укажи `--restore graphite-switch-XXXXXX` с полученным именем. Проверь список и повтори с `--apply`. Если данные уже изменились, сравни их вручную с копиями в папке настроек. В резервной папке могут быть личные образцы и все назначения клавиш.
