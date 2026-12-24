# Graphite 1.0.3 — More precise wave selection

Draw a wave under a word to recolor or highlight it. Graphite now follows the line directly above the wave more closely, even when a letter dips below it or the word sits inside a frame.

## Fixed

- **Wave selection** keeps dots on `i`, accents on `й`, crossbars and punctuation with the word. It’s less likely to pick up the line above, a surrounding frame or unrelated strokes that touch the selection.
- **Hand-drawn outlines** such as circles and hearts now include the hatching inside them when selected with a wave.
- **Quick highlight** no longer makes a wave reappear and fade a second time after you change the ink color and restore the default.
- **Handwritten `I` and `T`** are less likely to turn into corners or open rectangles, even if you draw the bars first.
- **Pie-menu** sectors stay opaque as the menu opens and when you switch pages quickly.

**Install or update:** Use BRAT with `https://github.com/Allotrope-Labs/graphite` or close Obsidian and extract `graphite-1.0.3-plugin.zip` into `.obsidian/plugins/`. Keep `graphite/data.json`. [Upgrading from 1.0.0 or a beta? Migrate the old plugin ID first.](https://github.com/Allotrope-Labs/graphite/blob/1.0.3/docs/RELEASE-1.0.1.md#upgrading)

## По-русски

Проведите волну под словом, чтобы изменить его цвет или выделить его. Теперь Graphite точнее выбирает строку прямо над волной, даже если хвост буквы опускается ниже волны или слово находится внутри рамки.

### Что исправили

- **Выделение волной** лучше захватывает точки над `i`, дужки над `й`, перекладины и знаки препинания. Реже выделяются соседняя строка, окружающая рамка и посторонние штрихи, которые касаются слова.
- **Рисунки от руки.** Если провести волну под нарисованным кругом или сердечком, вместе с контуром выделится и штриховка внутри.
- **«Быстро выделить».** После смены цвета и возврата к обычному цвету исчезнувшая волна больше не появляется и не затухает повторно.
- **Рукописные `I` и `T`** реже превращаются в углы или незамкнутые прямоугольники, даже если начать с перекладин.
- **Pie-menu.** Секторы остаются непрозрачными при открытии меню и быстром переключении страниц.

**Установка и обновление:** в BRAT укажите `https://github.com/Allotrope-Labs/graphite` или закройте Obsidian и распакуйте `graphite-1.0.3-plugin.zip` в `.obsidian/plugins/`. Сохраните `graphite/data.json`. [Для версии 1.0.0 и беты сначала перенесите установку на новый ID.](https://github.com/Allotrope-Labs/graphite/blob/1.0.3/docs/RELEASE-1.0.1.md#по-русски)
