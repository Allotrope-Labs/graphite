const { tr } = require("../../engine/i18n");
const replaySearch={id:'restartSetup',category:'guides',get label() { return tr("Пройти первую настройку заново", "Run setup again"); },
  get description() { return tr("Повторно настройте устройство, оформление и основные возможности Graphite.", "Revisit your device, appearance, and writing preferences."); },
  get keywords() { return tr("первый запуск первоначальная настройка мастер приветствие знакомство гайды начало работы onboarding welcome first run getting started", "first launch initial configuration wizard welcome guides onboarding first run getting started"); }};

const tutorialSearch={id:'installTutorial',category:'guides',
  get label(){return tr('Добавить/Перезаписать туториал файл','Add or overwrite the tutorial file');},
  get description(){return tr('Встроенный лист Welcome to Graphite! в корне хранилища. Перед записью вы увидите имя файла.','Install the built-in Welcome to Graphite! page in the vault root. Review the filename before writing.');},
  get keywords(){return tr('обучение урок восстановить туториал гайд','tutorial guide restore lesson');}};

function mountTutorial(modal,group){
  const {plugin}=modal;
  const row=new modal.Setting(group).setName(tutorialSearch.label).setDesc(tutorialSearch.description);
  const cancel=[tr('Отменить','Cancel'),()=>modal.dismissPrompt()];
  const done=[tr('Закрыть','Close'),()=>modal.dismissPrompt()];
  let busy=false;
  const active=()=>!modal.closed&&!plugin.unloading&&modal.installTutorial===button;
  const failure=error=>modal.showPrompt(tr('Не удалось установить туториал. {0}','Couldn’t install the tutorial. {0}',error.message),[done]);
  const button=modal.installTutorial=modal.button(row.controlEl,tr('Выбрать…','Review…'),async()=>{
    if(busy||!active()||modal.store.readOnly)return;
    busy=true;button.disabled=true;
    try{
      const plan=await plugin.tutorialFiles.settingsAction();
      if(!active()||modal.prompt||modal.category!=='guides')return;
      const message=plan.existing?
        tr('Перезаписать «{0}» в корне хранилища встроенной версией? Ваши изменения в этом туториале будут потеряны.','Overwrite “{0}” in the vault root with the bundled tutorial? Your changes to this tutorial will be lost.',plan.path):
        tr('Добавить встроенный туториал «{0}» в корень хранилища?','Add the bundled tutorial “{0}” to the vault root?',plan.path);
      modal.showPrompt(message,[cancel,[plan.existing?tr('Перезаписать','Overwrite'):tr('Добавить','Add'),async()=>{
        if(busy||!active()||modal.prompt!==prompt||modal.store.readOnly)return;
        busy=true;button.disabled=true;
        for(const b of prompt.querySelectorAll('button'))b.disabled=true;
        try{
          await plan.confirm();
          if(active()&&modal.prompt===prompt)modal.showPrompt(tr('Туториал сохранён: {0}','Tutorial saved: {0}',plan.path),[done]);
        }catch(error){if(active()&&modal.prompt===prompt)failure(error);}
        finally{busy=false;refresh();}
      }]]);
      const prompt=modal.prompt;
    }catch(error){if(active()&&!modal.prompt)failure(error);}
    finally{busy=false;refresh();}
  });
  const refresh=()=>{button.disabled=busy||!!modal.store.readOnly;};
  return refresh;
}
function mountGuides(modal,group){
  const {targetView:view,targetDocument:document,plugin}=modal;
  const row=new modal.Setting(group).setName(replaySearch.label);
  const valid=()=>!!(view?.file && view.documentLoaded && view.loadedFile===view.file && view.engine.document===document &&
    !view.closing && !view.session?.readOnly && !view.session?.conflict && !view.storageBusy && !modal.store.readOnly &&
    require('../active-view').isActive(view,plugin.app.workspace) && !plugin.onboardingCoordinator?.ownerView);
  modal.startSetup=modal.button(row.controlEl,tr("Начать", "Start"),()=>{
    if(!valid())return refresh();
    modal.afterClose=async()=>{
      await modal.store.io;
      if(valid())plugin.onboardingCoordinator.replay(view,document);
    };
    modal.close();
  });
  const refreshTutorial=require('../features').interactiveTutorial?mountTutorial(modal,group):()=>{};
  const refresh=()=>{
    refreshTutorial();
    modal.startSetup.disabled=!valid();
    row.setDesc(valid()?replaySearch.description:tr("Откройте файл Graphite, чтобы пройти настройку.", "Open a Graphite drawing to run setup."));
  };
  refresh();return refresh;
}
module.exports={replaySearch,tutorialSearch,mountGuides};
