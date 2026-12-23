# Graphite 1.0.1 — New plugin ID

Graphite now uses `graphite` for its Obsidian plugin ID, package name and installation folder. Drawing formats and extensions are unchanged.

[Pulse Links trailer](https://github.com/Allotrope-Labs/graphite/releases/download/1.0.0/Graphite-Pulse-Links.mp4) · [Demos](https://github.com/Allotrope-Labs/graphite#highlights) · [Field guide](https://github.com/Allotrope-Labs/graphite/blob/1.0.1/docs/GUIDE.md)

**First install:** In Obsidian Desktop, enable BRAT and run **BRAT: Add a beta plugin for testing**. Paste `https://github.com/Allotrope-Labs/graphite`, choose the latest release and enable Graphite. For manual installation, extract `graphite-1.0.1-plugin.zip` into `.obsidian/plugins/` with Obsidian closed.

## Upgrading

Obsidian treats the new ID as a different plugin. If you installed 1.0.0 or a beta, migrate once per vault:

1. Disable the old Graphite, close Obsidian and back up `.obsidian/plugins/graphite-files/` outside the vault.
2. Rename that folder to `graphite`, then extract `graphite-1.0.1-plugin.zip` into `.obsidian/plugins/`, replacing the plugin files. Keep `data.json` and the recovery folder. If both folders already exist, back up both and move the old installation outside the vault before choosing which settings to keep.
3. Reopen Obsidian, enable only the new Graphite and check custom hotkeys. Obsidian prefixes command IDs with the plugin ID, so you may need to reassign shortcuts. Check that BRAT tracks `Allotrope-Labs/graphite` for future updates.

Graphite imports device preferences, unfinished setup, hints and cached feeds from the same vault when the new keys are missing. Your drawings need no conversion.

## По-русски

Новый ID плагина, имя пакета и папки — `graphite`. Для первой установки через BRAT вставьте `https://github.com/Allotrope-Labs/graphite`, выберите последний релиз и включите Graphite.

**Обновление с 1.0.0 или беты:** Obsidian считает новый ID отдельным плагином. Один раз в каждом хранилище:

1. Отключите старый Graphite, закройте Obsidian и сделайте резервную копию `.obsidian/plugins/graphite-files/` вне хранилища.
2. Переименуйте папку в `graphite` и распакуйте `graphite-1.0.1-plugin.zip` в `.obsidian/plugins/` с заменой файлов плагина. Сохраните `data.json` и папку восстановления. Если обе папки уже есть, сначала скопируйте обе, вынесите старую установку из хранилища и выберите, какие настройки оставить.
3. Откройте Obsidian и включите только новый Graphite. Проверьте горячие клавиши: из-за смены ID их может понадобиться назначить заново. Для дальнейших обновлений проверьте, что в BRAT указан `Allotrope-Labs/graphite`.

Graphite подхватит прежние настройки устройства, черновик настройки, подсказки и кэш в том же хранилище, если новых значений ещё нет. Переименовывать или конвертировать рисунки не нужно.
