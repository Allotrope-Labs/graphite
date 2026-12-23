const {tr}=require('../../engine/i18n');
const {settingRow}=require('./controls');

// Informational only: no writable setting or download action behind this row.
const tutorialUpdates={id:'tutorialSheetsAutoUpdate',category:'network',
  get label(){return tr('Автообновление обучающих листов','Update tutorial pages automatically');},
  get description(){return tr('Туториал встроен в Graphite и не обновляется через сеть.','The tutorial comes with Graphite and never updates over the network.');},
  get keywords(){return tr('сетевые настройки туториал интернет в разработке','network settings tutorial internet in development');}};
function mountTutorialUpdates(host,parent){
  const row=settingRow(host.Setting,parent,tutorialUpdates.label,tutorialUpdates.description,'boolean');
  host.el('span',row.nameEl,'graphite-development-label',tr('В разработке','In development'));
  row.settingEl.dataset.setting=tutorialUpdates.id;row.settingEl.tabIndex=-1;
  row.addToggle(toggle=>{
    toggle.setValue(false);toggle.setDisabled(true);
    const input=toggle.toggleEl.querySelector('input');
    if(input){input.disabled=true;input.setAttribute('aria-label',tutorialUpdates.label);}
  });
  return row.settingEl;
}
module.exports={tutorialUpdates,mountTutorialUpdates};
