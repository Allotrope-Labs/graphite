const { CATEGORIES } = require("../settings/schema");

// Ordered, offline release content. Updating this catalog never changes document
// state; action execution belongs to the owning GraphiteView.
const SPLASH_CATALOG = {
  brand: "Graphite",
  title: "Новый лист",
  description: "Выберите пространство для первой мысли.",
  newsTitle: "Новости Allotrope",
  communityLabel: "Мы на связи",
  comingSoon: "Скоро",
  supportLabel: "Поддержать",
  banner: { asset: "banner", position: "center", light: null, dark: null },
  choices: [
    { id: "a4-grid", title: "Тетрадный лист", summary: "Лист с сеткой", icon: "canvas.notebook" },
    { id: "free-dots", title: "Свободный холст", summary: "Точечная сетка", icon: "canvas.free" }
  ],
  news: [
    { id: "release-0.21.0", version: "0.21.0", title: "Начало работы",
      summary: "Настройка пера, внешнего вида и стороны меню.", icon: "news.release",
      action: { type: "release", releaseId: "0.21.0" } },
    { id: "appearance-0.18.7", version: "0.18.7", title: "Ваши цвета и почерк",
      summary: "Акцент интерфейса, чернила и параметры пера.", icon: "news.release",
      action: { type: "settings", category: "appearance" } },
    { id: "pie-0.18.5", version: "0.18.5", title: "Pie-menu под рукой",
      summary: "Настройте раскладку и проверьте её на тестовом поле.", icon: "news.release",
      action: { type: "settings", category: "pie" } }
  ],
  releases: {
    "0.21.0": { title: "Начало работы", version: "0.21.0",
      intro: "При первом открытии рисунка в новом хранилище Graphite поможет настроить перо и холст.",
      sections: [{ title: "Попробуйте на своём рисунке", items: [
        "В разделе «Управление» выберите, с какой стороны штриха открывать меню.",
        "В разделе «Гайды и начало работы» можно заново пройти настройку или вернуть кнопку над масштабом."
      ] }] },
    "0.20.4": { title: "Живые поля", version: "0.20.4",
      intro: "Поля обновляются по мере письма. Эллипс плавно расширяется вокруг рукописи.",
      sections: [{ title: "Работа с большими конспектами", items: [
        "При перемещении холста и входе в быстрое редактирование Graphite повторно использует уже подготовленные штрихи и поля.",
        "При переносе и раздвижении содержимого вы видите предварительный результат. Готовое изменение можно отменить за один шаг."
      ] }] },
    "0.20.1": { title: "Перо и рукопись", version: "0.20.1",
      intro: "Pie быстрее подтверждает выбор при отрыве пера. Защита Huion по-прежнему учитывает запоздалые нажатия кнопки.",
      sections: [
        { title: "На холсте", items: [
          "Штриховой ластик лучше отличает стирание от прописных букв. Переключатель теперь в разделе «Управление → Ластик».",
          "После разреза дополнительной скрепки стрелка остаётся с исходным штрихом."
        ] },
        { title: "Ссылки на сайты", items: [
          "К рукописи можно привязать сайт. Перед первым сохранением такой ссылки обновите Graphite на всех устройствах."
        ] }
      ] },
    "0.20.0": { title: "Хранение и перенос", version: "0.20.0",
      intro: "По умолчанию новые конспекты используют «Полный GRPH». В разделе «Хранение и перенос» можно сравнить размеры файлов и выбрать другой формат.",
      sections: [
        { title: "Если вы работаете на нескольких устройствах", items: [
          "Обновите Graphite на всех устройствах и проверьте, что на каждом из них открывается копия конспекта.",
          "Если устройство не поддерживает ссылки на сайты, используйте резервную копию до первого сохранения сайта."
        ] },
        { title: "Работа с конспектами", items: [
          "В настройках можно проверить файл, сменить формат целой папки или восстановить конспект из резервной копии.",
          "Один конспект можно открыть в нескольких вкладках. Когда вы закроете вкладку для редактирования, писать можно будет в другой.",
          "На больших страницах Graphite отрисовывает штрихи в видимой области и хранит весь конспект для редактирования."
        ] }
      ] },
    "0.19.5": { title: "Новый старт Graphite", version: "0.19.5",
      intro: "Выберите бумагу и переходите к мысли. Новости и подробности обновлений доступны без подключения к сети.",
      sections: [
        { title: "Компактный интерфейс", items: [
          "Плоские поверхности, небольшие радиусы и короткие строки выбора бумаги.",
          "Цвета и иконки следуют теме Obsidian и выбранному акценту Graphite.",
          "Экран адаптируется к узким панелям, масштабу интерфейса и уменьшению движения."
        ] },
        { title: "Новости с действием", items: [
          "Открывайте встроенные заметки о релизах или переходите прямо к нужным настройкам.",
          "Ссылки Discord и Telegram появятся здесь, когда сообщества будут готовы."
        ] },
        { title: "Начинайте как удобно", items: [
          "Тетрадный лист и свободный холст выбираются одним нажатием мыши, клавиатуры или пера.",
          "После первого рисунка или выбора бумаги стартовый экран остаётся скрытым, даже после Undo и повторного открытия пустого листа."
        ] }
      ] }
  },
  community: [
    { id: "github", label: "GitHub", icon: "brand.github", href: "https://github.com/DM-13-Prod/graphite" },
    { id: "discord", label: "Discord", icon: "brand.discord", href: null, status: "coming-soon" },
    { id: "telegram", label: "Telegram", icon: "brand.telegram", href: null, status: "coming-soon" }
  ],
  support: { label: "Lava top", icon: "support", wordmark: ["Lava", "top"], href: "https://app.lava.top/allotrope?tabId=about" }
};

const text = value => typeof value === "string" ? value.trim() : "";
function externalHref(value) {
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}
function normalizeAction(action, releases) {
  if (action?.type === "release" && Object.hasOwn(releases, action.releaseId)) return { type: "release", releaseId: action.releaseId };
  if (action?.type === "settings" && CATEGORIES.some(category => category.id === action.category)) return { type: "settings", category: action.category };
  const href = action?.type === "external" && externalHref(action.href);
  return href ? { type: "external", href } : null;
}
function normalizeCatalog(raw = SPLASH_CATALOG) {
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
  }).slice(0, 3);
  result.community = (Array.isArray(raw.community) ? raw.community : []).filter(item => text(item?.id) && text(item?.label)).map(item => ({
    id: text(item.id), label: text(item.label), icon: text(item.icon),
    href: item.status === "coming-soon" ? null : externalHref(item.href)
  }));
  result.support = raw.support && externalHref(raw.support.href) ? {
    label: text(raw.support.label) || result.supportLabel, icon: text(raw.support.icon) || "support", href: externalHref(raw.support.href),
    wordmark: Array.isArray(raw.support.wordmark) && raw.support.wordmark.length === 2 && raw.support.wordmark.every(part => text(part)) ? raw.support.wordmark.map(text) : null
  } : null;
  return result;
}

module.exports = { SPLASH_CATALOG, normalizeCatalog, externalHref };
