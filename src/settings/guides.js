const { tr } = require("../../engine/i18n");
const replaySearch={id:'restartSetup',category:'guides',get label() { return tr("Пройти первую настройку заново", "Run setup again"); },
  get description() { return tr("Повторно настройте устройство, оформление и основные возможности Graphite.", "Revisit your device, appearance, and writing preferences."); },
  get keywords() { return tr("первый запуск первоначальная настройка мастер приветствие знакомство гайды начало работы onboarding welcome first run getting started", "first launch initial configuration wizard welcome guides onboarding first run getting started"); }};

function mountGuides(modal,group){
  const {targetView:view,targetDocument:document,plugin}=modal;
  const row=new modal.Setting(group).setName(replaySearch.label);
  const valid=()=>!!(view?.file && view.documentLoaded && view.loadedFile===view.file && view.engine.document===document &&
    !view.closing && !view.session?.readOnly && !view.session?.conflict && !view.storageBusy && !modal.store.readOnly &&
    plugin.app.workspace.activeLeaf===view.leaf && !plugin.onboardingCoordinator?.ownerView);
  modal.startSetup=modal.button(row.controlEl,tr("Начать", "Start"),()=>{
    if(!valid())return refresh();
    modal.afterClose=async()=>{
      await modal.store.io;
      if(valid())plugin.onboardingCoordinator.replay(view,document);
    };
    modal.close();
  });
  const refresh=()=>{
    modal.startSetup.disabled=!valid();
    row.setDesc(valid()?replaySearch.description:tr("Откройте файл Graphite, чтобы пройти настройку.", "Open a Graphite drawing to run setup."));
  };
  refresh();return refresh;
}
module.exports={replaySearch,mountGuides};
