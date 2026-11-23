// Settings tab and defaults for this version of Graphite.
const { Notice, PluginSettingTab, Setting } = require("obsidian");
const { PACKS } = require("../engine/symbol-catalog");
const { missingCalibration } = require("../engine/symbol-templates");
const { ENGINE_DEFAULTS } = require("../engine/index.js");
const { PIE_DEFAULTS } = require("./pie-menu");

const DEFAULT_DEBUG_SETTINGS = {
  cellSize: ENGINE_DEFAULTS.cellSize,
  paddingCells: ENGINE_DEFAULTS.paddingCells,
  smoothingCells: ENGINE_DEFAULTS.smoothingCells,
  blockingMaxGapCells: ENGINE_DEFAULTS.blockingMaxGapCells,
  clusterXRadiusFast: ENGINE_DEFAULTS.clusterXRadiusFast,
  clusterXRadiusSlow: ENGINE_DEFAULTS.clusterXRadiusSlow,
  clusterYRadius: ENGINE_DEFAULTS.clusterYRadius,
  fastTimeGapMs: ENGINE_DEFAULTS.fastTimeGapMs,
  lineTolerancePx: ENGINE_DEFAULTS.lineTolerancePx,
  lineMinVoxels: ENGINE_DEFAULTS.lineMinVoxels,
  lineSensitivity: ENGINE_DEFAULTS.lineSensitivity,
  ellipseSensitivity: ENGINE_DEFAULTS.ellipseSensitivity,
  scratchErase: ENGINE_DEFAULTS.scratchErase,
  arrowGestures: ENGINE_DEFAULTS.arrowGestures,
  smoothZoom: true,
  smoothScroll: true,
  pieMenu: { ...PIE_DEFAULTS },
  recognitionLanguage: "auto"
};

class GraphiteDebugSettingsTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Graphite" });
    containerEl.createEl("p", {
      text: "Настройки применяются ко всем открытым листам Graphite."
    });
    new Setting(containerEl).setName("Нативный Graph и файловые ссылки")
      .setDesc(`${this.plugin.graphAdapter?.status || "Graph ещё не открыт"}. ${this.plugin.referenceUpdater?.status || "Индекс ссылок недоступен"}. Иконка ноды использует цвет фона темы.`);

    containerEl.createEl("h3", { text: "Навигация по холсту" });
    new Setting(containerEl).setName("Плавный зум")
      .setDesc("Мягкий разгон и затухание масштаба с инерцией (ease-in-out). Ctrl + колесо приближает к курсору; Ctrl + +/− и возврат к 100% тоже работают плавно.")
      .addToggle(toggle => toggle.setValue(this.plugin.debugSettings.smoothZoom)
        .onChange(smoothZoom => this.plugin.setDebugSettings({ smoothZoom })));
    new Setting(containerEl).setName("Плавная прокрутка")
      .setDesc("Колесо прокручивает холст с мягким разгоном и инерционным затуханием. Shift + колесо — по горизонтали. Начало письма или перетаскивания сразу останавливает движение.")
      .addToggle(toggle => toggle.setValue(this.plugin.debugSettings.smoothScroll)
        .onChange(smoothScroll => this.plugin.setDebugSettings({ smoothScroll })));

    containerEl.createEl("h3", { text: "Символы и персональная калибровка" });
    const symbols = this.plugin.symbolSettings || { enabled: true, packs: [], greek: [] };
    new Setting(containerEl).setName("Режим значков и символов")
      .setDesc("Только калибруемые значки из каталога. В автоматическом режиме пограничное совпадение предлагает замену; в режиме предложений даже уверенный значок ждёт нижнюю кнопку пера (Пробел). Линии, углы, примитивы, геометрические стрелки и волны работают независимо. Калибровка сохраняется.")
      .addDropdown(dropdown => dropdown.addOption("auto", "Автоматически подставлять (по умолчанию)")
        .addOption("suggest", "Только предложения").addOption("off", "Отключить авто-значки")
        .setValue(symbols.mode || (symbols.enabled === false ? "off" : "auto"))
        .onChange(mode => this.plugin.updateSymbolSettings({ mode, enabled: mode !== "off" })));
    new Setting(containerEl).setName("Чувствительность символов")
      .setDesc("Меньше — строже совпадение и меньше случайных подмен текста. По умолчанию 0,75; 1 — прежняя чувствительность.")
      .addSlider(slider=>slider.setLimits(.5,1,.05).setValue(symbols.sensitivity ?? .75).setDynamicTooltip()
        .onChange(sensitivity=>this.plugin.updateSymbolSettings({sensitivity})));
    new Setting(containerEl).setName("Жестовая проверка символов")
      .setDesc("Проверяет порядок движений пера после обычной паузы. Запрет: явное противоречие жесту сохраняет рукопись. Мягкий режим снижает уверенность. Новые личные примеры добавляют варианты рисования.")
      .addDropdown(dropdown => dropdown.addOption("veto","Запрещать подмену при противоречии")
        .addOption("soft","Снижать уверенность").addOption("off","Выключена")
        .setValue(symbols.gestureMode || "veto").onChange(gestureMode => this.plugin.updateSymbolSettings({gestureMode})));
    new Setting(containerEl).setName("Самостоятельные буллеты")
      .setDesc("По умолчанию ◦ и • распознаются только перед текстом рядом. Включите, чтобы распознавать и отдельные маркеры без текста; для крупных маркеров используются личные образцы.")
      .addToggle(toggle => toggle.setValue(symbols.standaloneBullets === true)
        .onChange(standaloneBullets => this.plugin.updateSymbolSettings({standaloneBullets})));
    new Setting(containerEl).setName("Базовые символы")
      .setDesc(`Нужно дополнить: ${missingCalibration(symbols).join(" ") || "все символы заполнены"}. По 5–10 примеров; прогресс не сбрасывается.`)
      .addButton((button) => button.setButtonText("Калибровать").onClick(() => this.plugin.openSymbolRecorder()));
    for (const pack of PACKS) {
      new Setting(containerEl).setName(pack.title).setDesc(pack.symbols.join(" "))
        .addButton((button) => button.setButtonText("Калибровать пак").onClick(() => this.plugin.openSymbolRecorder({ symbols: pack.symbols })));
    }
    new Setting(containerEl).setName("Отладка: запись встроенной базы")
      .setDesc("Все символы, по 10–20 живых примеров. Отдельное хранилище и экспорт default_templates.json.")
      .addButton((button) => button.setButtonText("Открыть рекордер").onClick(() => this.plugin.openSymbolRecorder({ debug: true })));

    containerEl.createEl("h3", { text: "Жесты пера" });
    new Setting(containerEl)
      .setName("Штриховое удаление")
      .setDesc("Заштрихуйте не менее 85% штриха зигзагом: до отпускания пера жест станет ластиком и удалит любой штрих, которого коснётся. Цели подсвечиваются красным; Undo возвращает удалённое.")
      .addToggle((toggle) => toggle.setValue(this.plugin.debugSettings.scratchErase)
        .onChange((value) => this.plugin.setDebugSettings({ scratchErase: value })));
    new Setting(containerEl)
      .setName("Жест стрелки")
      .setDesc("Линия и два коротких штриха у её конца с паузой до 1,4 секунды. Можно нарисовать всё одним движением с возвратом к кончику. Направление выравнивается с шагом 45°; лёгкий изгиб сохраняется.")
      .addToggle((toggle) => toggle.setValue(this.plugin.debugSettings.arrowGestures)
        .onChange((value) => this.plugin.setDebugSettings({ arrowGestures: value })));
    new Setting(containerEl)
      .setName("Pie-menu по давлению")
      .setDesc("Порог давления, тихая выдержка, скорость загрузки и мёртвые зоны. Открывает окно с настройками и тестовым полем.")
      .addButton((button) => button.setButtonText("Настроить").onClick(() => this.plugin.openPieSettings()));

    containerEl.createEl("h3", { text: "Отладка VDB" });
    new Setting(containerEl)
      .setName("Разрешение VDB")
      .setDesc("Размер вокселя в пикселях. Чем больше значение, тем ниже разрешение.")
      .addSlider((slider) => {
        slider
          .setLimits(8, 96, 8)
          .setValue(this.plugin.debugSettings.cellSize)
          .setDynamicTooltip()
          .onChange((value) => {
            this.plugin.setDebugSettings({ cellSize: value });
          });
      });

    new Setting(containerEl)
      .setName("Паддинг VDB (воксели)")
      .setDesc("Отступ дебажной VDB-границы от штрихов в целых вокселях.")
      .addSlider((slider) => {
        slider
          .setLimits(0, 8, 1)
          .setValue(this.plugin.debugSettings.paddingCells)
          .setDynamicTooltip()
          .onChange((value) => {
            this.plugin.setDebugSettings({ paddingCells: value });
          });
      });

    new Setting(containerEl)
      .setName("Сглаживание VDB (воксели)")
      .setDesc("Морфологическое закрытие: заполняет щели и делает блоки монолитнее.")
      .addSlider((slider) => {
        slider
          .setLimits(0, 4, 1)
          .setValue(this.plugin.debugSettings.smoothingCells)
          .setDynamicTooltip()
          .onChange((value) => {
            this.plugin.setDebugSettings({ smoothingCells: value });
          });
      });

    new Setting(containerEl)
      .setName("Блокировка VDB: макс. щель (воксели)")
      .setDesc("Заполняет L-углы и горизонтальные/вертикальные щели до указанной длины.")
      .addSlider((slider) => {
        slider
          .setLimits(0, 16, 1)
          .setValue(this.plugin.debugSettings.blockingMaxGapCells)
          .setDynamicTooltip()
          .onChange((value) => {
            this.plugin.setDebugSettings({ blockingMaxGapCells: value });
          });
      });

    containerEl.createEl("h3", { text: "Кластеризация" });

    new Setting(containerEl)
      .setName("Горизонтальный радиус: быстро (px)")
      .setDesc("Радиус по горизонтали, если следующий штрих начат в пределах быстрой паузы.")
      .addSlider((slider) => {
        slider
          .setLimits(24, 120, 4)
          .setValue(this.plugin.debugSettings.clusterXRadiusFast)
          .setDynamicTooltip()
          .onChange((value) => {
            this.plugin.setDebugSettings({ clusterXRadiusFast: value });
          });
      });

    new Setting(containerEl)
      .setName("Горизонтальный радиус: пауза (px)")
      .setDesc("Радиус по горизонтали после более длинной паузы между штрихами.")
      .addSlider((slider) => {
        slider
          .setLimits(12, 80, 2)
          .setValue(this.plugin.debugSettings.clusterXRadiusSlow)
          .setDynamicTooltip()
          .onChange((value) => {
            this.plugin.setDebugSettings({ clusterXRadiusSlow: value });
          });
      });

    new Setting(containerEl)
      .setName("Вертикальный радиус (px)")
      .setDesc("Вертикальное расстояние, при котором штрихи ещё считаются одной строкой.")
      .addSlider((slider) => {
        slider
          .setLimits(8, 40, 2)
          .setValue(this.plugin.debugSettings.clusterYRadius)
          .setDynamicTooltip()
          .onChange((value) => {
            this.plugin.setDebugSettings({ clusterYRadius: value });
          });
      });

    new Setting(containerEl)
      .setName("Быстрая пауза (мс)")
      .setDesc("Пауза после отпускания пера, в течение которой действует быстрый горизонтальный радиус.")
      .addSlider((slider) => {
        slider
          .setLimits(100, 1000, 50)
          .setValue(this.plugin.debugSettings.fastTimeGapMs)
          .setDynamicTooltip()
          .onChange((value) => {
            this.plugin.setDebugSettings({ fastTimeGapMs: value });
          });
      });

    new Setting(containerEl)
      .setName("Допуск строки (px)")
      .setDesc("Насколько низ штриха может отличаться, чтобы попасть в ту же строку.")
      .addSlider((slider) => {
        slider
          .setLimits(8, 32, 2)
          .setValue(this.plugin.debugSettings.lineTolerancePx)
          .setDynamicTooltip()
          .onChange((value) => {
            this.plugin.setDebugSettings({ lineTolerancePx: value });
          });
      });

    containerEl.createEl("h3", { text: "Геометрические примитивы" });

    new Setting(containerEl)
      .setName("Линия: мин. длина (воксели)")
      .setDesc("Кривая длиннее этого порога заменяется прямой, если она похожа на линию.")
      .addSlider((slider) => {
        slider
          .setLimits(4, 32, 1)
          .setValue(this.plugin.debugSettings.lineMinVoxels)
          .setDynamicTooltip()
          .onChange((value) => {
            this.plugin.setDebugSettings({ lineMinVoxels: value });
          });
      });

    new Setting(containerEl)
      .setName("Прямая линия: чувствительность")
      .setDesc("Больше значение — сильнее изогнутые и неровные штрихи превращаются в прямую. Минимальная длина задаётся отдельно. Стандартное значение: 1.")
      .addSlider((slider) => slider.setLimits(0.5, 2, 0.1)
        .setValue(this.plugin.debugSettings.lineSensitivity)
        .setDynamicTooltip()
        .onChange((value) => this.plugin.setDebugSettings({ lineSensitivity: value })));

    new Setting(containerEl)
      .setName("Эллипс: чувствительность")
      .setDesc("Больше значение — эллипс распознаётся при более сильном дрожании и нахлёсте.")
      .addSlider((slider) => {
        slider
          .setLimits(0.5, 2, 0.1)
          .setValue(this.plugin.debugSettings.ellipseSensitivity)
          .setDynamicTooltip()
          .onChange((value) => {
            this.plugin.setDebugSettings({ ellipseSensitivity: value });
          });
      });

    if (this.plugin.recognitionEnabled) {
      containerEl.createEl("h3", { text: "Распознавание" });

      new Setting(containerEl)
        .setName("Язык рукописи")
        .setDesc("Авто выбирает русский или английский по кандидатам распознавания.")
        .addDropdown((dropdown) => {
          dropdown
            .addOptions({
              auto: "Авто",
              ru: "Русский",
              en: "English"
            })
            .setValue(this.plugin.debugSettings.recognitionLanguage || "auto")
            .onChange((value) => {
              this.plugin.setDebugSettings({ recognitionLanguage: value });
            });
        });

      new Setting(containerEl)
        .setName("Windows Ink helper")
        .setDesc("Локальное распознавание работает без сети. Проверьте, что helper собран.")
        .addButton((button) => {
          button.setButtonText("Проверить").onClick(() => {
            new Notice(
              this.plugin.isRecognitionAvailable()
                ? "Windows Ink helper готов."
                : "Windows Ink helper не найден. Соберите native/windows-ink-helper/build.ps1."
            );
          });
        })
        .addButton((button) => {
          button.setButtonText("Распознать лист").onClick(() => {
            const view = this.plugin.getActiveGraphiteView();
            if (!view) {
              new Notice("Откройте файл .gph или .graphite.");
              return;
            }
            view.recognizeText();
          });
        });
    }

    new Setting(containerEl)
      .setName("Сбросить настройки")
      .setDesc("Вернуть стандартные значения навигации, жестов, VDB и кластеризации.")
      .addButton((button) => {
        button.setButtonText("Сбросить").onClick(() => {
          this.plugin.setDebugSettings({ ...DEFAULT_DEBUG_SETTINGS });
          this.display();
        });
      });
  }
}

module.exports = {
  DEFAULT_DEBUG_SETTINGS,
  GraphiteDebugSettingsTab
};

