function createSettingsTab(PluginSettingTab, Setting) {
  return class GraphiteSettingsTab extends PluginSettingTab {
    constructor(app,plugin) { super(app,plugin); this.plugin = plugin; }
    display() {
      this.containerEl.empty();
      new Setting(this.containerEl).setName("Открыть настройки плагина")
          .addButton(button => button.setButtonText("Открыть").onClick(() => this.plugin.openSettings("controls",{mainWindow:true})));
    }
  };
}
module.exports = { createSettingsTab };
