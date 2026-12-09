const { normalizeRecognition } = require("../../engine/recognition-options");
const { samePenSettings } = require("../pen-settings");

// Presentation, recognition and hardware have distinct lifetimes. In
// particular no preference notification reconfigures document field geometry.
function applySettings(plugin, settings) {
  const previous = plugin.settings;
  plugin.settings = settings; plugin.debugSettings = settings;
  plugin.savedData = settings; plugin.symbolSettings = settings.symbols;
  plugin.confirmedPenSettings = settings.penSettings;
  const penChanged = !previous || !samePenSettings(settings.penSettings,previous.penSettings);
  plugin.penSettings = settings.penSettings;
  if (plugin.commentPreferences) {
    const changed = JSON.stringify(plugin.commentPreferences.values) !== JSON.stringify(settings.commentVisibility);
    plugin.commentPreferences.values = {...settings.commentVisibility};
    if (changed) {
      for (const leaf of plugin.app.workspace.getLeavesOfType("graphite-canvas")) leaf.view?.refreshCommentVisibility?.();
      plugin.backlinksAdapter?.refresh();
    }
  }
  plugin.alternativeActions?.configure?.(settings.alternativeMenus);
  for (const leaf of plugin.app.workspace.getLeavesOfType("graphite-canvas")) {
    const view = leaf.view;
    view?.applyPreferences?.(settings);
    if (view?.engine?.configureRecognition) {
      view.engine.configureRecognition({...normalizeRecognition(settings),symbols:plugin.runtimeSymbolSettings()});
    }
  }
  if (penChanged) { plugin.penSettingsRevision = (plugin.penSettingsRevision || 0)+1; plugin.refreshPenSettings?.(); }
  plugin.settingsModal?.refreshRuntime?.();
}
module.exports = { applySettings };
