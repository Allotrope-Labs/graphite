# Graphite 0.22.0

Explore Graphite on a handwritten tutorial page, move through large drawings more smoothly and choose whether to receive updates inside the plugin.

**Obsidian Desktop 1.5.0+** · Plugin ID: `graphite-files` · [Changes since 0.21.1](https://github.com/DM-13-Prod/graphite/compare/0.21.1...0.22.0)

## What’s new

- **Welcome to Graphite!** After setup, choose your paper and try the built-in tutorial offline. Already using Graphite? Open **Guides & setup → Add or overwrite the tutorial file → Review…**. Continue an existing copy to keep your edits. Replacing it requires separate confirmation and creates a recovery copy.
- **Smoother navigation.** Pan, zoom and follow ink links in large drawings with less redrawing. Graphite reuses prepared strokes and keeps embedded Markdown and flashcards in place as the viewport moves.
- **About** shows the installed version, funding progress, a voluntary support link and full licence texts. The chart shares its data with Welcome, so opening About makes no extra requests.

## Network access is optional

**Network settings → Allow network access** is off by default. To stay offline in setup, leave it off on step five and select **Let’s go!**. **Finish with recommended settings** enables updates, even if you previously turned them off in the wizard. On Windows, first-run recommendations also select Windows Native if you haven’t picked a pressure source.

When enabled, Graphite checks news, funding totals and handwritten Hall of Fame updates at startup and every 15 minutes via Cloudflare Pages, with GitHub Raw as a fallback. The checks send no vault content. Hall of Fame updates appear as a separate layer without rewriting your tutorial. Turning off access cancels checks and keeps cached content. [Network and Windows helper details](https://github.com/DM-13-Prod/graphite/blob/0.22.0/docs/reviewer-notes/README.md).

## Installation

Update through BRAT or close Obsidian and extract **`graphite-0.22.0-plugin.zip`** into `.obsidian/plugins/`. Replace the matching files in `graphite-files/`, keep your `data.json`, then reopen Obsidian and enable Graphite.

- BRAT uses `main.js`, `manifest.json` and `styles.css`. The worker and default templates are embedded and also available separately.
- `graphite-0.22.0-backup.zip` contains the source, build tools and documentation. It is not a vault backup.
- `SHA256SUMS.txt` covers both archives and the five standalone files.

**Verification:** 2,123 Bun tests across 57 files and three Python converter tests passed. The bundled worker passed its integration checks.

---

## По-русски

**Graphite 0.22.0** для настольного Obsidian 1.5.0 и новее.

- **Рукописный туториал Welcome** доступен без интернета после выбора бумаги. Если Graphite уже настроен, откройте **«Гайды и начало работы → Добавить/Перезаписать туториал файл → Выбрать…»**. Чтобы сохранить правки, продолжайте работу в существующем листе. Замена требует отдельного подтверждения и создаёт копию для восстановления.
- **Навигация по большим рисункам стала плавнее.** При прокрутке, масштабировании и переходах по ссылкам Graphite повторно использует готовые штрихи и реже перерисовывает встроенные заметки и карточки.
- **«О плагине»** показывает версию, диаграмму сборов, ссылку для добровольной поддержки и полные тексты лицензий. Диаграмма использует те же данные, что и Welcome. Открытие раздела не вызывает дополнительных запросов.

Переключатель **«Сетевые настройки → Разрешить доступ к сети»** по умолчанию выключен. Чтобы работать офлайн, оставьте его выключенным на пятом шаге и нажмите **«Погнали!»**. Кнопка **«Продолжить с рекомендациями»** включает обновления, даже если вы отключили их в мастере. При первой настройке на Windows рекомендации также выбирают Windows Native, если источник нажима ещё не задан.

При включённом доступе Graphite проверяет новости, суммы сборов и Зал славы при запуске и каждые 15 минут через Cloudflare Pages, при сбое — через GitHub Raw. Содержимое хранилища не отправляется. Обновления Зала славы видны отдельным слоем и не меняют файл туториала. Отключение отменяет запросы и сохраняет локальный кэш.

**Обновление:** используйте BRAT или закройте Obsidian и распакуйте **`graphite-0.22.0-plugin.zip`** в `.obsidian/plugins/` с заменой файлов в `graphite-files/`. Сохраните свой `data.json`. Снова откройте Obsidian и включите Graphite. Архив `graphite-0.22.0-backup.zip` содержит исходники проекта. Контрольные суммы — в `SHA256SUMS.txt`.

[Руководство](https://github.com/DM-13-Prod/graphite/blob/0.22.0/docs/GUIDE.ru.md) · [Настройки](https://github.com/DM-13-Prod/graphite/blob/0.22.0/docs/SETTINGS.md)
