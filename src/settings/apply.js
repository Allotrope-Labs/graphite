const { normalizeRecognition } = require("../../engine/recognition-options");
const { samePenSettings } = require("../pen-settings");
const { RECOGNITION_DEFAULTS } = require("../../engine/recognition-options");
const { setLanguage } = require('../../engine/i18n');
const same = (a,b) => a === b || JSON.stringify(a) === JSON.stringify(b);

// Presentation, recognition and hardware have distinct lifetimes. In
// particular no preference notification reconfigures document field geometry.
function applySettings(plugin, settings, paths) {
  const previous = plugin.settings;
  const languageChanged = previous && previous.language !== settings.language;
  setLanguage(settings.language);
  if (previous && paths && require('./pen-file').penOnly(paths)) {
    plugin.settings = plugin.debugSettings = plugin.savedData = settings;
    plugin.symbolSettings = settings.symbols;
    plugin.confirmedPenSettings = plugin.penSettings = settings.penSettings;
    if (!samePenSettings(previous.penSettings, settings.penSettings)) {
      plugin.penSettingsRevision = (plugin.penSettingsRevision || 0) + 1;
      plugin.refreshPenSettings?.();
    }
    return;
  }
  const recognitionChanged = !previous || Object.keys(RECOGNITION_DEFAULTS).some(key=>previous[key]!==settings[key]) || !same(previous.symbols,settings.symbols);
  const presentationChanged = !previous || previous.menuSide!==settings.menuSide || ["appearance","pieLayout","pieMenu","input"].some(key=>!same(previous[key],settings[key])) ||
    ["viewportMode","smoothZoom","smoothScroll","animations","showHints","showVdb","pressureSource","zoomSpeed","scrollSpeed","panSpeed","panInertia","quickEditEnabled"].some(key=>previous[key]!==settings[key]);
  let previewsChanged = JSON.stringify(previous?.appearance?.baseInk ?? null) !== JSON.stringify(settings.appearance?.baseInk ?? null);
  plugin.settings = settings; plugin.debugSettings = settings;
  if(plugin.integrationsReady && ['nativeGraph','nativeBacklinks','nativeSearch','isolatedMatchers','breadcrumbsCompatibility'].some(key=>previous?.[key]!==settings[key]))
    require('../integrations').syncIntegrations(plugin,previous);
  if (previous?.onlineContentEnabled !== settings.onlineContentEnabled) {
    plugin.funding?.setEnabled(settings.onlineContentEnabled);
    plugin.news?.setEnabled(settings.onlineContentEnabled);
    plugin.founders?.setEnabled(settings.onlineContentEnabled);
  }
  plugin.savedData = settings; plugin.symbolSettings = settings.symbols;
  plugin.confirmedPenSettings = settings.penSettings;
  const penChanged = !previous || !samePenSettings(settings.penSettings,previous.penSettings) || !samePenSettings(settings.penDefaults,previous.penDefaults);
  plugin.penSettings = settings.penSettings;
  if (plugin.commentPreferences) {
    const changed = JSON.stringify(plugin.commentPreferences.values) !== JSON.stringify(settings.commentVisibility);
    plugin.commentPreferences.values = {...settings.commentVisibility};
    if (changed) {
      for (const leaf of plugin.app.workspace.getLeavesOfType("graphite-canvas")) leaf.view?.refreshCommentVisibility?.();
      previewsChanged = true;
    }
  }
  if (previewsChanged || languageChanged) plugin.backlinksAdapter?.refresh();
  if (languageChanged) {
    plugin.refreshCommandNames?.();
    if (plugin.settingsTab?.containerEl?.isConnected) plugin.settingsTab.display();
    plugin.symbolRecorder?.draw?.();
  }
  const menusChanged = !previous || !same(previous.alternativeMenus,settings.alternativeMenus);
  if(previous?.quickSetupEnabled && !settings.quickSetupEnabled)plugin.onboardingCoordinator?.quickTip?.setPending(false);
  if (menusChanged) plugin.alternativeActions?.configure?.(settings.alternativeMenus);
  const recognition = recognitionChanged ? {...normalizeRecognition(settings),symbols:plugin.runtimeSymbolSettings()} : null;
  for (const leaf of plugin.app.workspace.getLeavesOfType("graphite-canvas")) {
    const view = leaf.view;
    if(previous?.tutorialOffer!==settings.tutorialOffer&&view?.ready&&view.documentLoaded)view.updateHint?.();
    if (previous?.quickSetupEnabled!==settings.quickSetupEnabled) view?.syncQuickSetup?.(true);
    if (previous?.scratchSensitivity !== settings.scratchSensitivity) view?.engine?.setScratchSensitivity?.(settings.scratchSensitivity);
    if (previewsChanged && view?.strokeLinks?.preview?.readController) view.strokeLinks.hideHover();
    if (languageChanged) view?.refreshLanguage?.();
    if (previewsChanged || languageChanged) void view?.refreshProtectedView?.();
    if(presentationChanged) view?.applyPreferences?.(settings);
    else if (previous.canvasCursorStyle !== settings.canvasCursorStyle || previous.beginnerMode !== settings.beginnerMode)
      view?.applyCanvasPreferences?.(settings);
    if (recognition && view?.engine?.configureRecognition) {
      view.engine.configureRecognition(recognition);
    }
    if (recognition || menusChanged) view?.beginnerHint?.sync(true);
  }
  if (penChanged) { plugin.penSettingsRevision = (plugin.penSettingsRevision || 0)+1; plugin.refreshPenSettings?.(); }
  plugin.settingsModal?.refreshRuntime?.();
}
module.exports = { applySettings };
