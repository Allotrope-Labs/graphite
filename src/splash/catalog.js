const { tr, localized } = require("../../engine/i18n");
const schema = require("../settings/schema");
const features = require('../features');
const community = require('../edition')==='community';
const {communityAction} = require('../content/news-actions');
const networkText = require('../content/network-text');

// Ordered, offline release content. Updating this catalog never changes document
// state; action execution belongs to the owning GraphiteView.
const baseCatalog = localized(() => ({
  brand: "Graphite",
  title: tr("Новый лист", "A fresh page"),
  description: tr("Выберите пространство для первой мысли.", "Where would you like to put that first idea?"),
  newsTitle: tr("Новости Allotrope", "Allotrope news"),
  communityLabel: tr("Мы на связи", "Stay in touch"),
  comingSoon: tr("Скоро", "Coming soon"),
  supportLabel: features.fundingInterface ? require('./support-feedback').supportLabel() : '',
  banner: { asset: "banner", position: "center", light: null, dark: null },
  choices: [
    { id: "a4-grid", title: tr("Тетрадный лист", "Notebook page"), summary: tr("Лист с сеткой", "Grid paper"), icon: "canvas.notebook" },
    { id: "free-dots", title: tr("Свободный холст", "Freeform canvas"), summary: tr("Точечная сетка", "Dot grid"), icon: "canvas.free" }
  ],
  releases: {
    "1.1.3": { title: tr("Совместимость с темами", "Theme compatibility"), version: "1.1.3",
      intro: tr("Обновили оформление мастера настройки, меню пера и полос прокрутки в Obsidian.", "We updated the setup wizard, pen menus and scrollbars to work better with Obsidian themes."),
      sections: [{ title: tr("Что изменилось", "What’s changed"), items: [
        tr("Холст включает ускорение отдельного слоя пера только на время рисования на этом слое.", "The canvas now requests acceleration for the pen layer only while you draw on it."),
        tr("Уточнили, как меняется прозрачность комментариев при скрытии и выделении.", "We refined how Whisper Ink fades when you hide or select comments.")
      ] }] },
    "1.1.2": { title: "Graphite Community Edition", version: "1.1.2",
      intro: tr("В списке плагинов Obsidian редакция Community теперь называется Graphite Community Edition.", "Look for Graphite Community Edition in Obsidian’s plugin list."),
      sections: [{ title: tr("Что изменилось", "What’s changed"), items: [
        tr("При обновлении с Community 1.1.1 настройки и горячие клавиши сохраняются. Переносить их вручную не нужно.", "Updating from Community 1.1.1 keeps your settings and hotkeys without a manual transfer."),
        tr("Community больше не принимает одноимённый менеджер задач за Graphite Full.", "Community no longer mistakes the unrelated Graphite task manager for Graphite Full.")
      ] }] },
    "1.1.1": { title: tr("Граф и обратные ссылки", "Graph and backlinks"), version: "1.1.1",
      intro: tr("После отключения Graphite больше не добавляет значки и панели, даже если другой плагин тоже меняет эти представления.", "When you disable Graphite, it stops adding icons and panels even if another plugin also customizes these views."),
      sections: [{ title: tr("Что изменилось", "What’s changed"), items: [
        tr("При повторном открытии панели обратных ссылок миниатюры обновляются один раз.", "Reopening a backlinks pane no longer refreshes thumbnails twice."),
        tr("Описание Intent Hold доступно на стартовом экране без интернета.", "You can read about Intent Hold on the start screen offline.")
      ] }] },
    "1.1.0": { title: "Intent Hold", version: "1.1.0",
      intro: tr("Коснитесь холста и удерживайте перо на месте. Теперь Pie-menu может открыться, даже если после касания перестали поступать показания давления.", "Touch the canvas and hold the pen still. The Pie menu can now open even if pressure readings stop just after contact."),
      sections: [{ title: tr("Что изменилось", "What’s changed"), items: [
        features.nativePenPressure ? require('../settings/native-pressure').intentText() : tr('Intent Hold работает через Pointer Events. Нажим при письме не меняется.', 'Intent Hold uses Pointer Events. Ink pressure stays the same.'),
        tr("Если меню мешает ставить точки, уменьшите число пакетов компенсации в настройках Pie-menu. Значение 0 отключает Intent Hold.", "If the menu opens while you’re dotting letters, lower Compensation packets in the Pie menu settings. Set it to 0 to turn off Intent Hold."),
        tr("При наведении иконка Noti теперь поднимается прямо вверх.", "Noti’s icon now lifts straight up when you hover over it.")
      ] }] },
    "1.0.4": { title: tr("Штриховка в режиме эскиза", "Hatching in Sketch mode"), version: "1.0.4",
      intro: tr("Штрихуйте в медленном или среднем темпе. Чтобы включить ластик, быстро проведите пером туда и обратно несколько раз.", "Shade at a slow or moderate pace. To erase, move the pen quickly back and forth a few times."),
      sections: [{ title: tr("Что изменилось", "What’s changed"), items: [
        tr("В режиме эскиза ластик лучше распознаёт короткие быстрые зигзаги. В обычном режиме жест работает как раньше.", "Sketch mode recognizes short, quick scratch-outs more reliably. The gesture works as before in regular writing mode."),
        tr("В Windows при отрыве пера курсор больше не перескакивает к мыши. Когда вы убираете перо от планшета, курсор быстрее реагирует на движение мыши.", "On Windows, the cursor no longer jumps to the mouse when you lift the pen. It follows the mouse sooner when the pen leaves tablet range.")
      ] }] },
    "1.0.3": { title: tr("Более точное выделение волной", "More precise wave selection"), version: "1.0.3",
      intro: tr("Волна точнее выделяет строку над ней, включая точки, перекладины и знаки препинания.", "A wave now selects the line above it more precisely, including dots, crossbars and punctuation."),
      sections: [{ title: tr("Что исправили", "Fixes"), items: [
        tr("Волна выделяет штриховку внутри нарисованных от руки контуров.", "Wave selection includes hatching inside hand-drawn outlines."),
        tr("После сброса цвета быстрое выделение больше не возвращает исчезнувшую волну.", "Quick highlight no longer brings back a faded wave after a color reset."),
        tr("Рукописные I и T реже превращаются в фигуры.", "Handwritten I and T are less likely to turn into shapes."),
        tr("Секторы Pie-menu остаются непрозрачными при открытии и смене страниц.", "Pie-menu sectors stay opaque when opening the menu or switching pages.")
      ] }] },
    "1.0.2": { title: tr("Сообщества Allotrope", "Allotrope communities"), version: "1.0.2",
      intro: tr("Присоединяйтесь к нам в Discord и Telegram!", "Join us on Discord and Telegram!"),
      sections: [{ title: tr("Где найти ссылки", "Where to find the links"), items: [
        tr("На стартовом экране и в настройках Graphite → «О плагине».", "On the start screen and in Graphite settings → About.")
      ] }] },
    "1.0.1": { title: tr("Новый идентификатор плагина", "New plugin ID"), version: "1.0.1",
      intro: tr("Теперь идентификатор плагина и имя папки — graphite.", "The plugin ID and installation folder are now both graphite."),
      sections: [{ title: tr("После обновления", "After updating"), items: [
        tr("Сохраните data.json и проверьте свои горячие клавиши в Obsidian.", "Keep data.json and check your custom hotkeys in Obsidian."),
        tr("Переименовывать рисунки не нужно.", "Your drawings keep their existing filenames.")
      ] }] },
    "1.0.0": { title: tr("Первый публичный релиз Graphite", "Graphite’s first public release"), version: "1.0.0",
      intro: tr("Обведите написанное слово эллипсом и свяжите его с заметкой, заголовком или блоком.", "Circle a handwritten word with an ellipse and link it to a note, heading or block."),
      sections: [{ title: tr("Что попробовать", "What to try"), items: [
        tr("Пишите пояснения пером комментариев и скрывайте их кнопкой с глазом.", "Use the comment pen for side notes and tap the eye to hide them."),
        features.interactiveTutorial && tr("В конце Welcome вас ждёт котик-маг. Сможете нарисовать лучше? ::)", "There’s a wizard cat at the end of Welcome. Can you draw a better one? ::)"),
        features.nativeGraph && tr("Настройте интеграции с Obsidian в разделе «Дополнительно».", "Choose your Obsidian integrations under Advanced.")
      ].filter(Boolean) }] },
    "0.22.0": { title: tr("Туториал и навигация", "Tutorial and navigation"), version: "0.22.0",
      intro: tr("На больших листах прокрутка, масштабирование и переходы по ссылкам стали плавнее.", "Scrolling, zooming and following ink links are smoother on large drawings."),
      sections: [{ title: tr("Что попробовать", "What to try"), items: [
        features.interactiveTutorial && tr("Откройте «Гайды и начало работы», чтобы добавить встроенный туториал Welcome. Он работает без интернета.", "Add the built-in Welcome tutorial under Guides & setup. It works offline."),
        features.networkSettings && networkText().splash,
        networkText().about
      ].filter(Boolean) }] },
    "0.21.1": { title: tr("Начало работы", "Getting started"), version: "0.21.1",
      intro: tr("При первом запуске приветствие появится после короткой паузы.", "The first welcome screen appears after a short pause."),
      sections: [{ title: tr("Быстрая настройка", "Quick setup"), items: [
        tr("На первом готовом холсте подсказка укажет на кнопку над масштабом. Нажмите её, чтобы настроить управление.", "When your first canvas is ready, a hint points to the button above the zoom indicator. Select it to adjust your controls.")
      ] }] },
    "0.21.0": { title: tr("Начало работы", "Getting started"), version: "0.21.0",
      intro: tr("При первом открытии рисунка в новом хранилище Graphite поможет настроить перо и холст.", "The first time you open a drawing in a new vault, Graphite will help you get your pen and canvas feeling just right."),
      sections: [{ title: tr("Попробуйте на своём рисунке", "Try it on your canvas"), items: [
        tr("В разделе «Управление» выберите, с какой стороны штриха открывать меню.", "Under Controls, choose which side of a stroke your menus open on."),
        tr("В разделе «Гайды и начало работы» можно заново пройти настройку или вернуть кнопку над масштабом.", "Under Guides & setup, you can run setup again or bring back the Quick setup button above the zoom indicator.")
      ] }] },
    "0.20.4": { title: tr("Живые поля", "Live fields"), version: "0.20.4",
      intro: tr("Поля обновляются по мере письма. Эллипс плавно расширяется вокруг рукописи.", "Fields now take shape as you write. Draw an ellipse around an idea and watch it grow with your handwriting."),
      sections: [{ title: tr("Работа с большими конспектами", "More room for big ideas"), items: [
        tr("При перемещении холста и входе в быстрое редактирование Graphite повторно использует уже подготовленные штрихи и поля.", "Panning and switching to Quick Edit feel smoother because Graphite reuses strokes and fields it’s already prepared."),
        tr("При переносе и раздвижении содержимого вы видите предварительный результат. Готовое изменение можно отменить за один шаг.", "Preview changes as you move ink or use the Split Tool. One Undo puts everything back.")
      ] }] },
    "0.20.1": { title: tr("Перо и рукопись", "Pen and ink"), version: "0.20.1",
      intro: tr("Pie быстрее подтверждает выбор при отрыве пера. Защита Huion по-прежнему учитывает запоздалые нажатия кнопки.", "The pie menu now confirms your choice sooner when you lift your pen. Huion Fix still accounts for delayed button presses."),
      sections: [
        { title: tr("На холсте", "On the canvas"), items: [
          tr("Штриховой ластик лучше отличает стирание от прописных букв. Переключатель теперь в разделе «Управление → Ластик».", "Graphite is better at telling a scratch-out gesture from a capital letter. You’ll find the switch under Controls → Eraser."),
          tr("После разреза дополнительной скрепки стрелка остаётся с исходным штрихом.", "When you cut an extra paperclip connection, the arrow stays with its original stroke.")
        ] },
        { title: tr("Ссылки на сайты", "Web links"), items: [
          tr("К рукописи можно привязать сайт. Перед первым сохранением такой ссылки обновите Graphite на всех устройствах.", "You can now link your handwriting to a website. Update Graphite on all your devices before saving your first web link.")
        ] }
      ] },
    "0.20.0": { title: tr("Хранение и перенос", "Storage & transfer"), version: "0.20.0",
      intro: tr("По умолчанию новые конспекты используют «Полный GRPH». В разделе «Хранение и перенос» можно сравнить размеры файлов и выбрать другой формат.", "New drawings use Full GRPH by default. Go to Storage & transfer to compare file sizes and choose another format."),
      sections: [
        { title: tr("Если вы работаете на нескольких устройствах", "Working across devices?"), items: [
          tr("Обновите Graphite на всех устройствах и проверьте, что на каждом из них открывается копия конспекта.", "Update Graphite everywhere, then check that you can open a copy of your drawing on each device."),
          tr("Если устройство не поддерживает ссылки на сайты, используйте резервную копию до первого сохранения сайта.", "If a device doesn’t support web links, use the backup made before you saved your first one.")
        ] },
        { title: tr("Работа с конспектами", "Working with drawings"), items: [
          tr("В настройках можно проверить файл, сменить формат целой папки или восстановить конспект из резервной копии.", "In settings, you can check a file, convert a whole folder, or bring a drawing back from a backup."),
          tr("Один конспект можно открыть в нескольких вкладках. Когда вы закроете вкладку для редактирования, писать можно будет в другой.", "Open the same drawing in several tabs. Close the tab you’re writing in to pick up in another one."),
          tr("На больших страницах Graphite отрисовывает штрихи в видимой области и хранит весь конспект для редактирования.", "On large pages, Graphite draws the strokes in view while keeping the whole drawing available for editing.")
        ] }
      ] },
    "0.19.5": { title: tr("Новый старт Graphite", "A fresh start for Graphite"), version: "0.19.5",
      intro: tr("Выберите бумагу и переходите к мысли. Новости и подробности обновлений доступны без подключения к сети.", "Pick your paper and get that thought down. News and release notes are right here, even when you’re offline."),
      sections: [
        { title: tr("Компактный интерфейс", "A little more breathing room"), items: [
          tr("Плоские поверхности, небольшие радиусы и короткие строки выбора бумаги.", "A simpler layout, gently rounded corners, and a compact paper picker give your ideas more room."),
          tr("Цвета и иконки следуют теме Obsidian и выбранному акценту Graphite.", "Colors and icons follow your Obsidian theme and the accent you’ve chosen in Graphite."),
          tr("Экран адаптируется к узким панелям, масштабу интерфейса и уменьшению движения.", "The start screen adapts to narrow panes, interface zoom, and reduced motion.")
        ] },
        { title: tr("Новости с действием", "From news to pen in hand"), items: [
          tr("Открывайте встроенные заметки о релизах или переходите прямо к нужным настройкам.", "Read the release notes here or jump straight to the settings you want to try."),
          tr("Ссылки на Discord и Telegram находятся внизу стартового экрана.", "Find Discord and Telegram at the bottom of the start screen.")
        ] },
        { title: tr("Начинайте как удобно", "Start your way"), items: [
          tr("Тетрадный лист и свободный холст выбираются одним нажатием мыши, клавиатуры или пера.", "Choose a notebook page or a freeform canvas with a click, a keystroke, or a tap of your pen."),
          tr("После первого рисунка или выбора бумаги стартовый экран остаётся скрытым, даже после Undo и повторного открытия пустого листа.", "Once you pick your paper or make your first mark, the start screen stays out of the way, even if you undo everything and reopen the blank page.")
        ] }
      ] }
  },
  community: [
    { id: "github", label: "GitHub", icon: "brand.github", href: community ? "https://github.com/Allotrope-Labs/graphite-community" : "https://github.com/Allotrope-Labs/graphite" },
    { id: "discord", label: "Discord", icon: "brand.discord", href: "https://discord.gg/YRmB8wxTX" },
    { id: "telegram", label: "Telegram", icon: "brand.telegram", href: "https://t.me/AllotropeLabs" }
  ],
  support: features.fundingInterface ? require('./support-link') : null
}));

const text = value => typeof value === "string" ? value.trim() : "";
// Select translations only when building a screen, never when caching a feed.
function catalogFor(feed) {
  const base = baseCatalog(), releases = { ...base.releases };
  const translate = value => typeof value === 'string' ? value : tr(value?.ru || value?.en, value?.en || value?.ru);
  for (const [id, entry] of Object.entries(feed.releases || {})) {
    releases[id] = { title: translate(entry.title), version: entry.version, intro: translate(entry.intro),
      sections: (entry.sections || []).map(section => ({ title: translate(section.title), items: section.items.map(translate) })) };
  }
  // The embedded catalog can also be displayed directly before cache restore.
  const news = feed.news.filter(item=>allowedNewsAction(item.action)).map(item => ({ ...item, title: translate(item.title), summary: translate(item.summary) }));
  return { ...base, news, releases };
}
const catalog = localized(() => catalogFor(require('../../resources/data/news.json')));

function externalHref(value) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value)) return null;
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}
function allowedNewsAction(action){
  return communityAction(action)||(!community&&action?.type==='external');
}
function normalizeAction(action, releases) {
  if(!allowedNewsAction(action))return null;
  if (action?.type === "release" && typeof action.releaseId === 'string' && Object.hasOwn(releases, action.releaseId)) return { type: "release", releaseId: action.releaseId };
  if (action?.type === "settings" && schema.CATEGORIES.some(category => category.id === action.category)) return { type: "settings", category: action.category };
  const href = action?.type === "external" && externalHref(action.href);
  return href ? { type: "external", href } : null;
}
function normalizeCatalog(raw = catalog()) {
  const SPLASH_CATALOG = catalog();
  raw = raw && typeof raw === "object" ? raw : {};
  const result = {};
  for (const key of ["brand", "title", "description", "newsTitle", "communityLabel", "comingSoon", "supportLabel"])
    result[key] = text(raw[key]) || SPLASH_CATALOG[key];
  const banner = raw.banner || {};
  result.banner = { asset: text(banner.asset), position: text(banner.position) || "center", light: text(banner.light), dark: text(banner.dark) };
  result.choices = SPLASH_CATALOG.choices.map(fallback => {
    const item = Array.isArray(raw.choices) && raw.choices.find(item => item?.id === fallback.id);
    return { id: fallback.id, title: text(item?.title) || fallback.title, summary: text(item?.summary) || fallback.summary, icon: text(item?.icon) || fallback.icon };
  });
  result.releases = Object.fromEntries(Object.entries(raw.releases || {}).filter(([, entry]) => text(entry?.title)).map(([id, entry]) => [id, {
    title: text(entry.title), version: text(entry.version) || id, intro: text(entry.intro),
    sections: (Array.isArray(entry.sections) ? entry.sections : []).filter(section => text(section?.title)).map(section => ({
      title: text(section.title), items: (Array.isArray(section.items) ? section.items : []).map(text).filter(Boolean)
    }))
  }]));
  const seen = new Set();
  result.news = (Array.isArray(raw.news) ? raw.news : []).flatMap(item => {
    const id = text(item?.id), title = text(item?.title), action = normalizeAction(item?.action, result.releases);
    if (!id || !title || !action || seen.has(id)) return [];
    seen.add(id);
    return [{ id, title, summary: text(item.summary), version: text(item.version), icon: text(item.icon) || "news.release", action }];
  }).slice(0, 9);
  result.community = (Array.isArray(raw.community) ? raw.community : []).filter(item => text(item?.id) && text(item?.label)).map(item => ({
    id: text(item.id), label: text(item.label), icon: text(item.icon),
    href: item.status === "coming-soon" ? null : externalHref(item.href)
  }));
  // News supplies localized text, never the destinations of the community links.
  const links = result.community.filter(item => item.href && (item.id === 'discord' || item.id === 'telegram'));
  for (const id of ['community', 'wizard-cat', '1.0.2']) {
    if (result.releases[id]) result.releases[id].community = links;
  }
  result.support = features.fundingInterface && raw.support && externalHref(raw.support.href) ? {
    label: text(raw.support.label) || result.supportLabel, icon: text(raw.support.icon) || "support", href: externalHref(raw.support.href),
    wordmark: Array.isArray(raw.support.wordmark) && raw.support.wordmark.length === 2 && raw.support.wordmark.every(part => text(part)) ? raw.support.wordmark.map(text) : null
  } : null;
  return result;
}

module.exports = { get SPLASH_CATALOG() { return catalog(); }, get builtinReleases() { return baseCatalog().releases; },
  catalogFor, normalizeCatalog, normalizeAction, allowedNewsAction, externalHref };
