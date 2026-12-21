const { tr, localized } = require("../../engine/i18n");
const {PROFILES}=require('../input/input-profile');
const {segmented}=require('../settings/option-picker');
const {AppearanceInkPreview}=require('../settings/appearance-preview');
const {settingRow}=require('../settings/controls');
const schema=require('../settings/schema');

function choices(host,path,labels,cls) {
  const descriptor=schema.SETTINGS_BY_ID.get(path);
  const control=segmented(host.page,{label:descriptor.label,options:Object.keys(descriptor.options).map((value,i)=>({value,label:labels[i]})),
    onChange:value=>host.commit({[path]:value})});
  control.element.classList.add(cls);control.element.dataset.setting=path;
  host.disposables.push(control);host.renderers.push(v=>control.setValue(path==='input.profile'?v.input.profile:v[path]));return control.buttons;
}
function hardware(h){
  const buttons=choices(h,'input.profile',[tr("Универсальный", "Universal"),'Huion','Wacom','Surface',tr("Одна кнопка", "One button")],'graphite-profiles');
  buttons.forEach((button,i)=>{
    button.setAttribute('aria-label',Object.values(PROFILES)[i]);
    const icon=h.el('span',button);h.setIcon(icon,['pen-tool','tablet','tablet','monitor','pen-line'][i]);button.prepend(icon);
  });
  h.bindings();h.pressure();h.control('pieMenu.huionFix',h.conditional(v=>v.input.profile==='huion'));
}
function basics(h){
  h.control('beginnerMode');h.quickEdit();
  h.el('h4',h.page,'',tr("Бумага новых рисунков", "Paper for new drawings"));
  const buttons=choices(h,'newCanvasMode',[tr("Тетрадный лист", "Notebook page"),tr("Свободное полотно", "Freeform canvas")],'graphite-setup-paper');
  buttons.forEach((button,i)=>{
    const paper=require('../../engine/paper').normalizeCanvas({mode:i?'free-dots':'a4-grid'});
    const surface=h.el('span',button,'graphite-surface'+(i?'':' is-a4-grid'));
    surface.style.backgroundSize=`${paper.cellSize}px ${paper.cellSize}px`;
    if(!i)h.el('span',surface,'graphite-paper-margin').style.right=`${100*paper.marginPx/paper.widthPx}%`;
    button.prepend(surface);
  });
  h.el('p',h.page,'setting-item-description',tr("Это начальный вариант для новых листов. При открытии чистого листа можно выбрать другую бумагу.", "This is your starting point. You can still pick a different paper whenever you open a blank drawing."));
}
function appearance(h){
  h.control('canvasCursorStyle');h.control('appearance.accent');
  const group=h.el('div',h.page,'graphite-setup-ink');
  h.ink=new AppearanceInkPreview(h,group,'base-ink');h.disposables.push(h.ink);
  const fields=h.el('div',group,'graphite-setup-fields');
  for(const [id,label] of [['appearance.baseInk',tr("Цвет штрихов", "Stroke color")],['penDefaults.smoothing',tr("Сглаживание", "Smoothing")],['penDefaults.width',tr("Толщина", "Width")]]){
    const entry=h.control(id,fields);entry.row.querySelector('.setting-item-name').textContent=label;
    if(id==='penDefaults.width')entry.row.querySelector('.graphite-settings-unit').textContent='px';
  }
}
function handedness(h){
  h.control('menuSide');
  h.el('p',h.page,'setting-item-description',tr("Выберите сторону, с которой рука не закрывает меню. У края листа Graphite найдёт свободное место. Положение Pie-menu и кнопок холста останется прежним.", "Pick the side where your hand won’t cover the menu. Near the edge of the page, Graphite will find room for it. The pie menu and canvas buttons stay put."));
}
function online(h){
  function toggle(parent,id,label,desc){
    const setting=settingRow(h.Setting,parent,label,desc,'boolean');setting.settingEl.dataset.setting=id;
    setting.addToggle(t=>{
      const checkbox=t.toggleEl.querySelector('input');checkbox?.setAttribute('aria-label',label);
      t.onChange(value=>{if(h.store.value[id]!==value)void h.commit({[id]:value});});
      h.renderers.push(v=>{
        const checked=id==='tutorialSheetsAutoUpdate'?v.onlineContentEnabled && v[id]:v[id];
        t.setValue(checked);
        // Obsidian updates the switch styling, but not the native checkbox on reset.
        if(checkbox)checkbox.checked=checked;
      });
    });
  }
  toggle(h.page,'onlineContentEnabled',tr("Расширенный онлайн-контент", "Online extras"),tr("Новости Graphite, новые гайды и обновления.", "Get Graphite news, fresh guides, and updates."));
  h.recommendation(h.page,tr("Пока оставьте выключенным: материалы доступны офлайн, а загрузка обновлений появится позже.", "We recommend leaving this off for now. Everything’s available offline, and downloadable updates are coming later."));
  toggle(h.conditional(v=>v.onlineContentEnabled),'tutorialSheetsAutoUpdate',tr("Автообновление обучающих листов", "Update tutorial pages automatically"),tr("Получать новые версии Welcome-листа и встроенных уроков.", "Get the latest welcome page and built-in lessons."));
}
const pages=localized(()=>[
  [tr("Настроим ваше перо", "Let’s set up your pen"),tr("Выберите устройство, назначьте кнопки и настройте нажим.", "Pick your device, assign the buttons, and fine-tune the pressure."),hardware,'M32 65l5-17L82 5q5-4 12 3t3 10L52 61z M37 48l15 13M60 32l6-6m0 12 6-6M29 67C-5 78 16 49 20 54S5 64 4 53'],
  [tr("Первые штрихи", "Your first strokes"),tr("Настроим основные возможности для комфортного начала работы.", "Let’s get the basics feeling right before you put pen to paper."),basics,'M28 7h54l15 15v46H28zM82 7v15h15M10 54Q29 74 48 35C64 0 43 65 61 46S64 56 83 43Q97 34 117 42'],
  [tr("Сделайте Graphite своим", "Make Graphite yours"),tr("Выберите курсор, цвет и характер штриха.", "Choose your cursor, pick your ink, and find a stroke that feels like you."),appearance,'M8 26Q20 4 48 16T111 8M8 45Q20 23 48 35T111 27M8 64Q20 42 48 54T111 46'],
  [tr("Вы левша или правша?", "Left-handed or right-handed?"),tr("Выберите удобное расположение меню.", "Let’s keep your menus where you can see them."),handedness,'M4 48Q23 14 20 38T35 35M44 8h32v48H44zM84 22h31v46H84zM52 21h15M52 32h11M92 34h14M92 46h9'],
  [tr("Будьте впереди планеты!", "Stay ahead of the curve!"),tr("Сохраним ваш выбор на будущее. Пока все материалы работают офлайн.", "We’ll remember what you choose here. For now, everything works offline."),online,'M91 39a30 30 0 1 1-60 0 30 30 0 1 1 60 0M29 39C-45 100 168 5 92 22M103 2l3 7 7 3-7 3-3 7-3-7-7-3 7-3z']
]);
module.exports={get pages(){return pages();}};
