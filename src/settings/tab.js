const { tr, getLanguage } = require("../../engine/i18n");
function createSettingsTab(PluginSettingTab, Setting) {
  return class GraphiteSettingsTab extends PluginSettingTab {
    constructor(app,plugin) { super(app,plugin); this.plugin = plugin; }
    display() {
      this.containerEl.empty();
      this.containerEl.lang=getLanguage();
      new Setting(this.containerEl).setName(tr("Открыть настройки плагина", "Open Graphite settings"))
          .addButton(button => button.setButtonText(tr("Открыть", "Open")).onClick(() => this.plugin.openSettings("controls",{mainWindow:true})));
    }
  };
}
module.exports = { createSettingsTab };
