<p align="center"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/graphite-banner-light.svg"><img src="docs/assets/graphite-banner.svg" width="960" alt="Graphite — Paper never needed a toolbar. A local-first, pen-first canvas for Obsidian."></picture></p>

<p align="center">
  <a href="#under-the-hood"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/badges/engine-light.svg"><img src="docs/assets/badges/engine.svg" width="224" alt="Engine: 2D VDB · Sparse"></picture></a>
  <a href="LICENSE"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/badges/license-light.svg"><img src="docs/assets/badges/license.svg" width="224" alt="AGPL-3.0-only"></picture></a>
  <a href="#storage-and-recovery"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/badges/format-light.svg"><img src="docs/assets/badges/format.svg" width="224" alt="GRPH · JSON"></picture></a>
</p>
<p align="center">
  <a href="#install-in-30-seconds"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/badges/install-light.svg"><img src="docs/assets/badges/install.svg" width="224" alt="Install via BRAT"></picture></a>
  <a href="#reviewer-notes"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/badges/reviewer-notes-light.svg"><img src="docs/assets/badges/reviewer-notes.svg" width="224" alt="Reviewer Notes: Security disclosure"></picture></a>
</p>

Пишите от руки в Obsidian, перемещайте слова как абзацы и связывайте штрихи с фрагментами заметок.

[English](README.md) · [Руководство](docs/GUIDE.ru.md) · [Релизы](https://github.com/DM-13-Prod/graphite/releases) · **0.21.1** · Obsidian Desktop 1.5.0+

## Старый способ / решение Graphite

| Старый способ | Решение Graphite |
| --- | --- |
| Неуклюжее лассо, чтобы просто передвинуть слово. | **Передвигайте слова без лассо.** Штрихи собираются в редактируемые поля; их можно разделять, объединять и трансформировать. |
| Панели, ползунки и кнопки загромождают страницу. | Контекстное **Pie Menu** появляется по запросу и исчезает, когда больше не нужно. |
| Холст живёт отдельно от заметок. | **Узлы Graphite** видны во встроенном графе и обратных ссылках Obsidian. |
| Палитра ломается при смене темы. | **12 ролей цвета темы**, точный HEX и отдельное перо комментариев. |
| Для доступа к записям нужны аккаунт и облако. | **Локальные файлы** в читаемом JSON или компактном GRPH без обязательного сервера и телеметрии. |

Лассо остаётся удобным жестом-ластиком. Оно не требуется для группировки, выбора, перемещения и редактирования текста или полей.

## Возможности

Снято в Graphite в тестовом хранилище Obsidian. Жесты заданы по сценарию, выбрана обычная ручка толщиной 5 px. При касании кольцо становится золотистым. Схема стилуса в углу показывает жесты, а назначение кнопок зависит от вашего профиля.

### Ножницы и Скрепка

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/highlights/fields-poster.webp"><img src="docs/assets/highlights/fields.webp" alt="Пунктир Скрепки соединяет Echo и Space. Ножницы разрезают связь, а отмена восстанавливает её." width="100%"></picture>

Разделяйте и соединяйте поля, сохраняя возможность их править.

### Трансформация поля

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/highlights/transform-poster.webp"><img src="docs/assets/highlights/transform.webp" alt="Выделенное слово Echo перемещают по холсту и пропорционально увеличивают за угловой маркер рамки." width="100%"></picture>

Меняйте размер поля, а не пикселей.

### Адаптивная геометрия

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/highlights/geometry-poster.webp"><img src="docs/assets/highlights/geometry.webp" alt="После отрыва пера Graphite выравнивает нарисованные от руки стрелку, волну и эллипс." width="100%"></picture>

Почерк остаётся вашим. Геометрия помогает держать форму.

### Перо комментариев

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/highlights/whisper-poster.webp"><img src="docs/assets/highlights/whisper.webp" alt="Кнопка с глазом рядом с масштабом скрывает рукописный комментарий «Time?» и показывает его снова." width="100%"></picture>

Оставляйте на полях комментарии, которые не отвлекают от текста.

### Пространственные ссылки

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/highlights/links-poster.webp"><img src="docs/assets/highlights/links.webp" alt="Обводим Echo и открываем предпросмотр раздела Acoustics" width="100%"></picture>

Связывайте штрихи с файлами, заголовками, блоками и узлами графа.

### Встраивание Markdown

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/highlights/embed-poster.webp"><img src="docs/assets/highlights/embed.webp" alt="При встраивании Acoustics чернила внутри рамки уходят в резерв. В меню рамки настраивают сворачивание, затем двойным касанием открывают заметку, прокручивают и сворачивают её." width="100%"></picture>

Дважды коснитесь рамки и выберите **Встраивание → Сделать сворачиваемым**. Подтвердите оба размера. Двойное касание заголовка открывает заметку для чтения, а двойное касание страницы сворачивает её.

<a name="install-in-30-seconds"></a>

## Установка за 30 секунд

1. Установите и включите [BRAT](https://github.com/TfTHacker/obsidian42-brat) в Community Plugins Obsidian.
2. Откройте Command Palette и выберите **BRAT: Add a beta plugin for testing**.
3. Вставьте `https://github.com/DM-13-Prod/graphite` и выберите последний релиз.
4. Включите **Graphite** в разделе сторонних плагинов.
5. Щёлкните правой кнопкой по папке и выберите **Создать файл Graphite**.

В закрытой бете BRAT нужен доступ к репозиторию. Для ручной установки закройте Obsidian и распакуйте [архив плагина](https://github.com/DM-13-Prod/graphite/releases/latest) в `.obsidian/plugins/` или положите `main.js`, `manifest.json` и `styles.css` в подпапку `graphite-files/`. При обновлении сохраните `data.json`.

## Поддержать проект

Graphite полностью бесплатен и распространяется под AGPL-3.0-only. Чтобы принести на мобильные устройства нативную высокочастотную работу пера, мне нужны отдельное тестовое оборудование и сосредоточенное время dev-sprint. Подбросьте монетку и добавьте тег платформы в комментарий к переводу, чтобы ускорить важную для вас возможность. Важен каждый вклад. Спасибо, что остаётесь с нами. ::)

<picture><source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/DM-13-Prod/Graphite-Resources/main/output/current/still.webp?v=5da16a2b548ed00e"><img src="https://raw.githubusercontent.com/DM-13-Prod/Graphite-Resources/main/output/current/loop.webp?v=5da16a2b548ed00e" alt="Прогресс поддержки направлений Core, Android и iPad" width="100%"></picture>

Поддержка добровольна. В Graphite есть только одна кнопка Lava.top с анимацией при нажатии на стартовом экране — никаких ограничений функций через оплату.

| Тег | Направление и цель | Что ускоряет поддержка |
| --- | --- | --- |
| **#Core** | Graphite Major Updates — **$350** | Новые инструменты, процедурные алгоритмы и глубокая доработка Zero-UI. |
| **#Android** | Android Tablet & S-Pen Port — **$1,000** | Оптимизация Android и планшет Samsung со стилусом для тестов. |
| **#iPad** | iPadOS & macOS Port — **$1,500** | Спринт Apple и оборудование iPad с Apple Pencil. |

Пустой комментарий означает общую поддержку: 100% уходит текущему лидирующему направлению, чтобы быстрее закрыть ближайшую цель.

<p align="center"><a href="https://app.lava.top/allotrope?tabId=about"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/support-allotrope-light.svg"><img src="docs/assets/support-allotrope.svg" width="335" alt="Поддержать Allotrope на Lava.top"></picture></a></p>

P.S. Когда все три направления достигнут 100%, они объединятся и откроют следующие аллотропы: **Graphene и Carbyne**.

## Первые три минуты

Завершите настройку и выберите бумагу. Кнопка **«Поехали!»** добавит встроенный туториал `Welcome to Graphite!.graphite` в корень хранилища и откроет его без интернета. **«Продолжить»** откроет уже установленный лист со всеми вашими правками. Чтобы пропустить туториал, нажмите **«Я справлюсь» → «Точно справлюсь»**. [Добавить его позже](docs/GUIDE.ru.md#первые-шаги) можно в разделе **«Гайды и начало работы»**.

1. Напишите слово или схему пером/мышью. После паузы движок соберёт соседние штрихи в редактируемое поле.
2. Используйте **Трансформацию**, **Ножницы** или **Скрепку**. Обычного жеста выбора достаточно — лассо не нужно.
3. Удерживайте кончик на месте и нажмите для вызова кругового меню. Для перемещения холста удерживайте `F9` и двигайте перо. `Ctrl` + колесо меняет масштаб, `Esc` отменяет действие.
4. Обведите чернила эллипсом, выберите **Ссылка на заметку/файл** и укажите заметку, заголовок, block ID или HTTP(S)-адрес.
5. Встройте заметку, заголовок или блок в рамку. Исходный `.md` не изменяется, а прежние штрихи внутри рамки уходят в резерв, а новые пометки остаются редактируемыми.

**Ввод:** заводской режим — Pointer Events. На Windows принятие рекомендаций первого запуска выбирает Windows Native, если вы ещё не указали источник. [Что при этом запускается](#reviewer-notes).

<a name="storage-and-recovery"></a>

## Форматы и восстановление

Graphite распознаёт `.graphite` и `.gph`. Новые записи используют **GRPH 2.0 Exact**; **Full JSON** удобен для чтения и Git; **Compact GRPH** включается отдельно для экономии места. Существующий профиль файла сохраняется, пока вы явно не запустите преобразование.

- GRPH — формат, а не шифрование: в нём лежат векторные штрихи и метаданные.
- Перед заменой Graphite сравнивает размеры, проверяет хэши, создаёт резервную копию и сверяет записанные байты.
- `graphite-recovery` может содержать личные заметки, скрытые ответы и образцы пера — не публикуйте его.
- `tools/graphite.py` автономно проверяет и конвертирует GRPH 1.0, 1.1 и 2.0.
- При сохранении сайта документ переходит на схему 7 (появилась с GRPH 1.1). Следующая запись двоичного файла обновляет даже GRPH 1.x до 2.0. Экспорт в JSON не понижает схему v7. Обновите все устройства и сохраните проверенную копию до перехода.

Подробнее: [руководство по форматам](docs/format/README.md) и [GRPH 2.0](docs/format/grph-2.0.md).
```sh
python tools/graphite.py verify Lecture.graphite
python tools/graphite.py export Lecture.graphite --pretty -o Lecture.json
```

<a name="under-the-hood"></a>

## Под капотом

<details><summary><strong>Как штрихи превращаются в поля · разреженный 2D VDB и воркеры</strong></summary>

Graphite хранит каждый штрих как векторную линию с точками, нажимом и временем. Движок отмечает занятые ячейки, группирует соседние участки и обновляет предварительные границы прямо во время письма. При переносе поля меняются координаты самих штрихов. Скрытие сетки не отключает группировку. Скрепка соединяет близкие поля мостиком, далёкие — пунктиром. Ножницы разделяют поля по целым штрихам. Это собственный двумерный индекс Graphite, не зависящий от OpenVDB.

Хранить пустую страницу как сплошное растровое изображение не нужно. Для быстрой навигации редактор может временно отрисовывать видимые участки в виде растровых плиток. Фоновые задачи движка, кодека и отрисовки плиток могут идти одновременно. В `main.js` встроены исходники воркеров, но экземпляров может быть несколько. [Жизненный цикл](docs/reviewer-notes/README.md#workers).

</details>
<details><summary><strong>Хранение · что происходит при преобразовании?</strong></summary>

Расширение определяет тип документа, но не способ записи. Полный GRPH сохраняет координаты точно. Компактный профиль оставляет все точки и может округлить x/y не более чем на 0,0005 единицы холста по каждой оси, если это экономит место и сохраняет видимый контур, границы и занятые ячейки. Обратное преобразование не вернёт исходную точность. Сохраните копию оригинала.

Записью управляет одна вкладка. Если файл изменён извне, сохраните местные правки отдельно. При массовом переносе Graphite сверяет версии, проверяет резервную копию, затем повторно читает записанные байты. Прерванный перенос можно продолжить в разделе **Хранение и перенос → Восстановление**. Для старой версии сначала восстановите совместимую копию под новым именем. [Восстановление](docs/format/README.md#восстановление-конспектов).

</details>
<details><summary><strong>Граф и обратные ссылки · что происходит при переименовании?</strong></summary>

Группа штрихов может ссылаться на несколько файлов, заголовков или блоков `^id`. Индекс позволяет показать конспект узлом встроенного графа, а в обратных ссылках — источник и миниатюру. Переименование через Obsidian может обновить адреса в других рисунках, включая открытые вкладки и историю отмены. Отсутствующая цель может остаться неразрешённой. Адреса HTTP(S) хранятся отдельно и не создают узлов и обратных ссылок. [Файловые ссылки](docs/FILE_LINKS.md).

</details>
<details><summary><strong>Встраивание Markdown · где остаётся текст?</strong></summary>

Рисунок хранит ссылку и рамку. Obsidian показывает актуальную заметку, раздел или блок. При встраивании целиком попавшие внутрь штрихи могут уйти в восстанавливаемый резерв. Объекты, пересекающие границу, остаются целыми. Новые пометки принадлежат рисунку. Чтение, прокрутка и временное раскрытие карточки не меняют Markdown и историю отмены. Настройка геометрии сворачивания — отдельная правка. Для изменения текста откройте исходник в Obsidian. Сохраняйте оба файла. [Встраивания и резервы](docs/MARKDOWN_EMBEDS.md).

</details>
<details><summary><strong>Тема и чернила · что изменится при смене оформления?</strong></summary>

Двенадцать ролей берут цвета из текущей темы. Для постоянного цвета задайте HEX и проверьте контраст на обоих фонах. Непрозрачность заливки прямоугольников CallOut — 12%, комментариев Whisper Ink — 50%. Комментарии можно временно показывать во время письма; видимость запоминается для каждого рисунка. Скрытые чернила и ответы карточек остаются в файле. [Цвета и заливки](docs/COLORS.md).

</details>
<details><summary><strong>Windows Native · зачем нужен отдельный процесс?</strong></summary>

Некоторые драйверы не передают браузеру изменения нажима, пока кончик неподвижен. Windows Native позволяет получить эти изменения для кругового меню. Координаты и контакт по-прежнему определяют Pointer Events. Активные поверхности используют общий процесс, который компилируется локально из открытого кода и завершается с последней подпиской. На macOS и Linux работают Pointer Events. Условия запуска, фоновый приём и обработка ошибок описаны ниже.

</details>

<a name="reviewer-notes"></a>

## Для ревьюеров: доступ к данным и безопасность

| Доступ | Поведение 0.21.1 |
| --- | --- |
| Аккаунт, телеметрия, реклама, облако | Аккаунт и облако не нужны. Аналитики и рекламы нет. |
| Сеть | **«Сетевые настройки → Разрешить доступ к сети»** по умолчанию выключено. На пятом шаге мастер позволяет выбрать значение; **«Продолжить с рекомендациями»** включает обновления после сохранения настроек. С вашего разрешения Graphite проверяет `news.json`, `funding.json` и `founders.json` при запуске и каждые 15 минут через Cloudflare Pages, при сбое — через GitHub Raw. Все три файла сохраняются в локальном кэше. Рукописный Зал славы отображается отдельным слоем. Graphite не отправляет ваши рисунки и не скачивает замену туториала. Внешние ссылки открываются в браузере. У Markdown, синхронизации и BRAT собственное сетевое поведение. |
| Хранилище | Чтение рисунков для индекса, показ связанных заметок, сохранение рисунков, обновление ссылок и резервные копии в папке конфигурации. |
| Локальные файлы | Стандартный адаптер настольного Obsidian может читать файлы хранилища по абсолютному пути при индексации и сохранении. Настройки устройства могут храниться в локальных данных приложения. Компилятор Windows использует `%TEMP%`. |
| Буфер обмена и загрузки | Копирование и экспорт по команде пользователя. Перед отправкой проверьте отчёт. |
| Диагностика | Добровольная локальная запись на 15 секунд: координаты, нажим, назначенные кнопки и сведения о среде. Для нативной диагностики нужно отдельное разрешение. |
| Поддержка | Добровольная ссылка [Lava.top](https://app.lava.top/allotrope?tabId=about). Платных функций нет. |

**Граница процесса Windows.** Pointer Events и автоматический режим не требуют PowerShell. Windows Native включается напрямую или через рекомендации при первом запуске, если не выбран другой источник. Запуск планируется для рисунка или тестовой площадки Pie. Отдельно разрешённая и запущенная запись HID может запросить процесс даже при выборе Pointer Events. Само разрешение ничего не запускает.

Системный Windows PowerShell компилирует `Lifetime.cs` и `Program.cs` из `main.js` через `Add-Type` без скачивания, повышения привилегий и готового исполняемого файла. Raw Input может получать отчёты дигитайзера **даже без фокуса Obsidian**. Процесс не передаёт координаты. При ошибке или отсутствии сигнала готовности через пять секунд остаются доступны Pointer Events. Завершение контролируют наблюдатель за владельцем, Job Object с остановкой при закрытии и конец потока stdin.

**Интеграция с Obsidian.** Graphite оборачивает часть интерфейсов графа, обратных ссылок и поиска тегов, временно меняет перечисление ссылок при загрузке Breadcrumbs 3.6.x. Эти внутренние интерфейсы могут меняться. Адаптеры проверяют доступность методов и снимают свои обёртки при выгрузке. При несовместимости результаты поиска, миниатюры или граф могут быть неполными.

**[Подробный разбор кода и проверка (EN)](docs/reviewer-notes/README.md)** · [Сообщить о проблеме](docs/SECURITY.md)

## Сторонние компоненты

| Компонент | Условия и авторство |
| --- | --- |
| $P+ / $P | [Recognizer](docs/THIRD_PARTY_NOTICES.md#p-recognizer-and-p-preprocessing) |
| Detexify | [ODbL 1.0](DETEXIFY-ODbL.txt) |
| Hershey | [Hershey data](docs/THIRD_PARTY_NOTICES.md#hershey-font-data) |
| Feather | [MIT](FEATHER-LICENSE.txt) |
| README | [Caveat](resources/funding/assets/CAVEAT-LICENSE.txt) · [DM Sans](resources/funding/assets/DM-SANS-LICENSE.txt) |

## Участие и PR

Начните с [CONTRIBUTING.md](docs/CONTRIBUTING.md), [CLA.md](docs/CLA.md), [AUTHORS.md](docs/AUTHORS.md) и [шаблона PR](.github/pull_request_template.md). CLA пока является проектом: правообладатель, юрисдикция и окончательные условия будут определены до внешних PR.

## Лицензия

[GNU Affero General Public License v3.0-only](LICENSE) · [Third-party notices](docs/THIRD_PARTY_NOTICES.md)

---

<p align="center"><picture><source media="(prefers-color-scheme: light)" srcset="docs/assets/noti-light.svg"><img src="docs/assets/noti.svg" alt="Noti, кот-маскот Graphite" width="180"></picture><br><em>Check out this cool kitty!</em><br><strong>Crafted with obsession by Allotrope.</strong><br><a href="docs/AUTHORS.md">Авторы</a> · <a href="LICENSE">AGPL-3.0-only</a> · <a href="docs/SECURITY.md">Безопасность</a> · <a href="https://app.lava.top/allotrope?tabId=about">Lava.top</a></p>
