// Settings tab and defaults for this version of Graphite.
const { PluginSettingTab, Setting } = require("obsidian");
const { ENGINE_DEFAULTS } = require("../engine/index.js");

const DEFAULT_DEBUG_SETTINGS = {
  cellSize: ENGINE_DEFAULTS.cellSize,
  paddingCells: ENGINE_DEFAULTS.paddingCells,
  smoothingCells: ENGINE_DEFAULTS.smoothingCells
};

class GraphiteDebugSettingsTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Graphite: отладка VDB" });
    containerEl.createEl("p", {
      text: "Настройки применяются ко всем открытым листам Graphite."
    });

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
      .setName("Сбросить настройки")
      .setDesc(`Вернуть разрешение ${DEFAULT_DEBUG_SETTINGS.cellSize}px, паддинг ${DEFAULT_DEBUG_SETTINGS.paddingCells} вокс. и сглаживание ${DEFAULT_DEBUG_SETTINGS.smoothingCells} вокс.`)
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
