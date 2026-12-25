# Switching editions

[English overview](../README.md) · [Смена редакции](#смена-редакции) · [Русский](../README.ru.md)

**One vault, one edition.** Both manifests use `graphite`. Obsidian and BRAT install into `<config>/plugins/graphite/` and compare version numbers. A version number alone cannot tell you which build is running. Reinstall explicitly even at the same version. Community 1.1.0 is for a separate test vault only.

## Full → Community

1. In BRAT stop tracking `Allotrope-Labs/graphite`. Choose the option that keeps the installed plugin. Check other devices and updaters too.
2. Save drawings, close their tabs and disable Graphite. Allow sync to finish. Back up the vault including linked notes, the plugin folder with `data.json`, personal templates, and `<config>/graphite-recovery/`. Keep the vault and Obsidian profile in place: device settings and setup drafts may be local to them.
3. Replace only `main.js`, `manifest.json` and `styles.css` with the three files from one [Community build](../README.md#build-and-verify). Do not uninstall, delete the folder, or rename drawings.
4. Restart Obsidian, enable Graphite, and look for **Community Edition** in **About**. Check a drawing, a link, personal symbols, Pie and the network choice. Community uses Pointer Events while retaining Full’s stored pressure preference.

## Community → Full

1. Close drawings, disable Graphite and make the same backup. Stop tracking any Community build in third-party updaters.
2. Install [Full](https://github.com/Allotrope-Labs/graphite/releases) through BRAT (`Allotrope-Labs/graphite`) or replace the same three files manually. If BRAT considers the version current, use an explicit reinstall or the manual method. Keep only the intended update source.
3. Enable Graphite and check About, the Full hardware options, saved pressure source, calibration and linked drawings. If necessary restore a [recovery copy](format/README.md#drawing-recovery) under a new name before replacing anything.

**Update all is unresolved.** Removing a BRAT entry does not exclude a plugin from Obsidian’s updater. A newer directory release with the same ID could replace an older Full build. Equal release numbers do not protect older installations. Public Community distribution is blocked until the updater preserves the chosen channel, including on older Full installations.

## Смена редакции

**Одно хранилище — одна редакция.** Обе используют ID `graphite` и папку `<папка настроек>/plugins/graphite/`. По номеру версии редакцию определить нельзя. При одинаковых версиях нужна явная переустановка. Для внутренней Community 1.1.0 используй отдельное тестовое хранилище.

**Из Full в Community**

1. В BRAT прекрати отслеживать `Allotrope-Labs/graphite`, оставив установленный плагин на диске. Проверь другие устройства и программы обновления.
2. Сохрани и закрой рисунки, отключи Graphite, дождись синхронизации. Скопируй хранилище вместе со связанными заметками, папкой плагина, `data.json`, личными шаблонами и `graphite-recovery` внутри папки настроек. Сохрани профиль Obsidian и путь к хранилищу: от них могут зависеть локальные параметры пера и черновик мастера.
3. Замени только `main.js`, `manifest.json` и `styles.css` из одной [сборки Community](../README.ru.md#сборка-и-проверка). Сохрани папку плагина и имена рисунков.
4. Перезапусти Obsidian, включи Graphite, найди **Community Edition** в разделе **О плагине**. Проверь рисунок, ссылку, личные символы, Pie и сетевые настройки. Community использует Pointer Events, сохраняя выбор Full.

**Из Community в Full**

1. Закрой рисунки, отключи Graphite и сделай такую же резервную копию. Останови отслеживание Community в сторонних программах обновления.
2. Установи [Full](https://github.com/Allotrope-Labs/graphite/releases) через BRAT (`Allotrope-Labs/graphite`) или вручную замени те же три файла. Если BRAT считает версию актуальной, явно переустанови её. Проверь выбранный канал обновлений.
3. Включи Graphite. Проверь «О плагине», параметры оборудования Full, прежний источник давления, калибровку и ссылки. При необходимости [восстанови копию под новым именем](format/README.md#восстановление-конспектов).

**«Обновить все» требует отдельной проверки.** Удаление записи в BRAT не исключает плагин из обновлений Obsidian. Более новая версия с общим ID в каталоге может заменить старую Full. Совпадение номеров новых релизов не защищает старые установки. До подтверждения защиты выбранного канала публичный выпуск Community заблокирован.
