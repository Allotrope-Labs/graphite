const { test, expect } = require("bun:test");
require('../engine/i18n').setLanguage('ru');
const { createSettingsModal } = require("../src/settings/modal");
const { SettingsStore } = require("../src/settings/store");
const { migrateSettings } = require("../src/settings/migrations");
const { clone, get, SCHEMA_VERSION } = require("../src/settings/normalize");
const deferred = () => { let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject}; };

class Events {
  constructor(){this.listeners=new Map();this.captures=new Map();}
  addEventListener(type,handler,options){if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(handler);if(options===true||options?.capture){if(!this.captures.has(type))this.captures.set(type,new Set());this.captures.get(type).add(handler);}}
  removeEventListener(type,handler){this.listeners.get(type)?.delete(handler);this.captures.get(type)?.delete(handler);}
  emit(type,extra={}){const event={type,target:this,preventDefault(){this.defaultPrevented=true;},stopPropagation(){},stopImmediatePropagation(){this.stopped=true;},...extra};for(const fn of this.listeners.get(type)||[]){fn(event);if(event.stopped)break;}return event;}
}
class Element extends Events {
  constructor(doc,tag="div"){super();Object.assign(this,{ownerDocument:doc,tagName:tag.toUpperCase(),children:[],attributes:{},dataset:{},style:{setProperty(key,value){this[key]=value;}},value:"",scrollTop:0});
    this.classList={contains:name=>(this.className||"").split(" ").includes(name),add:(...names)=>{this.className=[this.className||"",...names].join(" ");},remove:(...names)=>{this.className=(this.className||"").split(" ").filter(name=>!names.includes(name)).join(" ");},toggle:(name,on)=>{const values=new Set((this.className||"").split(" "));on?values.add(name):values.delete(name);this.className=[...values].join(" ");}};
  }
  get textContent(){return (this.text||"")+this.children.map(child=>child.textContent).join("");}
  set textContent(value){this.replaceChildren();this.text=String(value);}
  get firstChild(){return this.children[0]||null;}
  append(...els){for(const el of els)this.appendChild(el);}
  prepend(el){el.remove();this.children.unshift(el);el.parentNode=this;}
  insertBefore(el,before){el.remove();this.children.splice(this.children.indexOf(before),0,el);el.parentNode=this;return el;}
  appendChild(el){el.remove();this.children.push(el);el.parentNode=this;return el;}
  remove(){if(this.parentNode){const parent=this.parentNode;parent.children.splice(parent.children.indexOf(this),1);this.parentNode=null;}}
  replaceChildren(...children){for(const child of [...this.children])child.remove();for(const child of children)this.appendChild(child);}
  empty(){this.replaceChildren();}
  createEl(tag,options={}){const el=this.ownerDocument.createElement(tag);if(options.cls)el.className=options.cls;if(options.text!=null)el.textContent=options.text;if(options.value!=null)el.value=options.value;for(const [key,value]of Object.entries(options.attr||{}))el.setAttribute(key,value);return this.appendChild(el);}
  createDiv(options){return this.createEl("div",options);}
  setAttribute(key,value){this.attributes[key]=String(value);if(key==="class")this.className=String(value);if(key==="tabindex")this.tabIndex=Number(value);if(key.startsWith("data-"))this.dataset[key.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=String(value);}
  removeAttribute(key){delete this.attributes[key];}
  getAttribute(key){return this.attributes[key]??null;}
  matches(selector){return selector.split(",").some(part=>{part=part.trim();if(part.startsWith("."))return (this.className||"").split(" ").includes(part.slice(1));if(part==="[hidden]")return this.hidden;const attr=part.match(/^\[([^\]]+)\]$/);if(attr)return attr[1].startsWith("data-")?this.dataset[attr[1].slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]!=null:this.attributes[attr[1]]!=null;return this.tagName===part.toUpperCase();});}
  querySelectorAll(selector){return this.children.flatMap(child=>[...(child.matches(selector)?[child]:[]),...child.querySelectorAll(selector)]);}
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
  closest(selector){return this.matches(selector)?this:this.parentNode?.closest(selector);}
  contains(el){return this===el||this.children.some(child=>child.contains(el));}
  focus(){this.ownerDocument.activeElement=this;}
  getClientRects(){return this.hidden||this.closest("[hidden]")?[]:[{}];}
  setPointerCapture(id){this.pointer=id;}
  hasPointerCapture(id){return this.pointer===id;}
  releasePointerCapture(id){if(this.pointer===id){this.pointer=null;this.emit("lostpointercapture",{pointerId:id});}}
  cloneNode(deep=false){const copy=new Element(this.ownerDocument,this.tagName);copy.className=this.className;copy.attributes={...this.attributes};Object.assign(copy.style,this.style);copy.text=this.text;if(deep)for(const child of this.children)copy.appendChild(child.cloneNode(true));return copy;}
}
async function harness(initial={},category="controls",targetView,legacy=false,options,factory=createSettingsModal){
  const win=new Events();win.setTimeout=setTimeout;win.clearTimeout=clearTimeout;win.performance=performance;win.cancelAnimationFrame=()=>{};
  win.innerWidth=1200;win.innerHeight=900;win.getComputedStyle=element=>({...element.style,getPropertyValue:()=>"#4488cc"});
  const doc=Object.assign(new Events(),{defaultView:win,createElement:tag=>new Element(doc,tag),createElementNS:(ns,tag)=>new Element(doc,tag)});
  const leaves=targetView?[{view:targetView}]:[],writes=[];let disk=migrateSettings(initial,'ru'),writeHook;
  const store=new SettingsStore({initial:disk,defaultLanguage:'ru',read:async()=>clone(disk),write:async value=>{if(writeHook)await writeHook(value);disk=clone(value);writes.push(clone(value));},deviceStorage:{scope:"vault",label:"Общее для этого хранилища"}});
  const plugin={settingsStore:store,settingsInputGates:new Set(),alternativeActions:require("../src/alternative-actions").createAlternativeActionRegistry(),manifest:{version:"0.18.0"},getActiveGraphiteView:()=>leaves[0]?.view,getPenPressureSource:()=>null,updateSettings:(...args)=>store.update(...args)};
  const app=plugin.app={workspace:{getLeavesOfType:()=>leaves}};
  class Modal{constructor(app){this.app=app;this.containerEl=doc.createElement("div");this.modalEl=this.containerEl.appendChild(doc.createElement("div"));this.contentEl=this.modalEl.appendChild(doc.createElement("div"));}get doc(){return this.containerEl.ownerDocument;}get win(){return this.doc.defaultView;}close(){this.onClose();}}
  class Scope{
    register(modifiers,key,handler){if(key===null)return this.any={handler};this.key=key;this.handler=handler;}
    unregister(binding){if(binding===this.any)this.any=null;}
  }
  const Setting=require("./settings-control-fixture").createSettingFixture(doc,{legacy});
  const Class=factory(Modal,Setting,()=>{},Scope);
  const modal=new Class(app,plugin,category,options);modal.mountPie=()=>{};plugin.settingsModal=modal;modal.onOpen();
  const button=(host,text)=>host.querySelectorAll("button").find(button=>button.textContent===text);
  return {modal,plugin,store,doc,win,leaves,writes,setDisk:value=>{disk=clone(value);},disk:()=>disk,setWrite:fn=>{writeHook=fn;},button,
    click:async(host,text)=>{for(const listener of button(host,text).listeners.get("click"))await listener({});}};
}
async function calibrationHarness(initial={}) {
  const fs=require("fs"),path=require("path"),vm=require("vm"),{createRequire}=require("module");
  const load=(relative,replace)=>{const filename=path.resolve(__dirname,relative),native=createRequire(filename),module={exports:{}};vm.runInNewContext(fs.readFileSync(filename,"utf8"),{module,require:name=>replace(name)??native(name)});return module.exports;};
  const recorder=load("../src/symbol-recorder.js",name=>name==="obsidian"?{Modal:class {},Notice:class {}}:undefined);
  const factory=load("../src/settings/modal.js",name=>name==="../symbol-recorder"?recorder:undefined).createSettingsModal;
  return harness({settingsVersion:SCHEMA_VERSION,...initial,symbols:{mode:"auto",...initial.symbols}},"calibration",undefined,false,undefined,factory);
}
async function appearanceHarness(initial={}) {
  const h=await harness(initial,"appearance"),frames=new Map();let id=0;
  h.win.requestAnimationFrame=fn=>{frames.set(++id,fn);return id;};h.win.cancelAnimationFrame=id=>frames.delete(id);h.win.queueMicrotask=queueMicrotask;
  h.win.getComputedStyle=element=>({color:element.style.color?.startsWith("#")?element.style.color:"rgb(68, 136, 204)",getPropertyValue:()=>"#4488cc"});
  const create=h.doc.createElement;h.doc.createElement=tag=>{const element=create(tag);element.getBoundingClientRect=()=>({left:300,top:300,right:480,bottom:340,width:180,height:40});if(tag==="canvas")element.getContext=()=>null;return element;};
  for(const entry of h.modal.controls.values())entry.input.getBoundingClientRect=()=>({left:300,top:300,right:480,bottom:340,width:180,height:40});
  require("../src/colors/theme-palette").invalidateThemeColors();
  return {...h,frames,flush:async()=>{for(let i=0;i<16;i++)await Promise.resolve();while(h.store.pending.length)await h.store.io;for(let i=0;i<8;i++)await Promise.resolve();}};
}

test('About follows Network, shares the offline funding feed and releases it on translation and close',async()=>{
  const {Resource}=require('../src/content/resource'),{readFunding}=require('../src/content/funding');
  const {setLanguage}=require('../engine/i18n');
  const {modal,plugin,doc,writes,store}=await harness({},'network');
  const snapshot=require('../resources/data/funding.json');
  let requests=0;
  const resource=plugin.funding=new Resource('funding',snapshot,readFunding,{storage:{read:async()=>null},request:()=>{requests++;}});
  try {
    expect(modal.navButtons.slice(-3).map(button=>button.dataset.category)).toEqual(['guides','network','about']);
    expect(modal.panels.has('about')).toBe(false);
    modal.nav.emit('keydown',{key:'End'});
    const panel=modal.panels.get('about'),chart=panel.querySelector('.graphite-funding');
    expect(modal.category).toBe('about');expect(panel.getAttribute('aria-label')).toBe('О плагине');
    expect(panel.querySelector('[data-settings-write]')).toBeNull();
    expect(panel.querySelector('img').alt).toBe('Allotrope');
    expect(panel.querySelectorAll('img').every(img=>img.src.startsWith('data:image/svg+xml'))).toBe(true);
    expect(panel.querySelector('.graphite-about-support').href).toBe(require('../manifest.json').fundingUrl);
    expect(panel.querySelector('.graphite-about-credits').querySelectorAll('a').map(a=>a.href)).toEqual([
      'https://github.com/Allotrope-Labs/graphite','https://discord.gg/YRmB8wxTX','https://t.me/AllotropeLabs'
    ]);
    expect(panel.textContent).toContain(plugin.manifest.version);
    expect(chart.getAttribute('aria-label')).toContain('#Android');
    const updated=clone(resource.value);updated.revision++;updated.tracks[0].raised=updated.tracks[0].goal/2;
    resource.publish(updated);expect(chart.getAttribute('aria-label')).toContain('(50%)');
    modal.selectCategory('network');modal.search.value='AGPL';modal.searchSettings();modal.results.querySelector('button').emit('click');
    expect(doc.activeElement).toBe(panel.querySelector('summary'));
    expect(resource.listeners.size).toBe(1);
    for(const text of ['GNU AFFERO GENERAL PUBLIC LICENSE','Radu-Daniel Vatavu','Hershey','ODbL','Cole Bemis'])expect(panel.textContent).toContain(text);
    plugin.settings=store.confirmed;store.onChange=settings=>require('../src/settings/apply').applySettings(plugin,settings);
    expect(writes).toHaveLength(0);
    await plugin.updateSettings({language:'en'});
    const translated=modal.panels.get('about');
    expect(translated.getAttribute('aria-label')).toBe('About');
    expect(translated.querySelector('.graphite-funding').getAttribute('aria-label')).toContain('(50%)');
    expect(translated.querySelector('.graphite-about-support').getAttribute('aria-label')).toContain('Support Allotrope');
    expect(resource.listeners.size).toBe(1);expect(requests).toBe(0);
  } finally {modal.forceClose();setLanguage('ru');}
  expect(resource.listeners.size).toBe(0);
});

test('Network has the only online switch and a disabled tutorial placeholder; Guides requires a separate confirmation',async()=>{
  const {modal,plugin,click,doc,writes}=await harness({tutorialSheetsAutoUpdate:true},'network');
  const panel=modal.panels.get('network');
  expect(panel.contains(modal.controls.get('onlineContentEnabled').row)).toBe(true);
  expect(panel.contains(modal.tutorialUpdates)).toBe(true);
  expect(modal.tutorialUpdates.textContent).toContain('В разработке');
  expect(modal.controls.has('tutorialSheetsAutoUpdate')).toBe(false);
  modal.selectCategory('guides');
  const guides=modal.panels.get('guides');
  expect(guides.contains(modal.controls.get('onlineContentEnabled').row)).toBe(false);
  let confirmed=0;
  plugin.tutorialFiles={settingsAction:async()=>({existing:true,path:'Welcome to Graphite! (1).graphite',confirm:async()=>{confirmed++;}})};
  await click(guides,'Выбрать…');
  expect(modal.prompt.textContent).toContain('Welcome to Graphite! (1).graphite');
  expect(doc.activeElement.textContent).toBe('Отменить');
  await click(modal.prompt,'Отменить');expect(confirmed).toBe(0);
  await click(guides,'Выбрать…');await click(modal.prompt,'Перезаписать');
  expect(confirmed).toBe(1);expect(writes).toHaveLength(0);modal.forceClose();
});

test('interface language is last in Appearance and only changes after a successful vault write',async()=>{
  const {getLanguage,setLanguage}=require('../engine/i18n'),{applySettings}=require('../src/settings/apply');
  const h=await harness({},'appearance'),{modal,plugin,store}=h,gate=deferred();
  plugin.settings=store.confirmed;store.onChange=settings=>applySettings(plugin,settings);
  const language=()=>modal.controls.get('language');
  try {
    const groups=modal.panels.get('appearance').querySelectorAll('.graphite-settings-group');
    expect(groups.at(-1).contains(language().row)).toBe(true);
    expect(language().component.options.map(option=>option.label)).toEqual(['Русский','English']);
    h.setWrite(()=>gate.promise);
    const change=language().component.onChange('en');
    expect(getLanguage()).toBe('ru');expect(modal.contentEl.lang).toBe('ru');
    gate.reject(new Error('offline'));expect(await change).toBe(false);
    expect(h.disk().language).toBe('ru');expect(modal.status.textContent).toContain('Не удалось сохранить');
    h.setWrite(null);expect(await modal.retryChanges()).toBe(true);
    expect(h.disk().language).toBe('en');expect(modal.contentEl.lang).toBe('en');
    expect(modal.search.placeholder).toBe('Search settings…');expect(language().input.getAttribute('aria-label')).toBe('Interface language');
    modal.search.value='split tool';modal.searchSettings();
    expect(modal.results.textContent).toContain('Pie menu layout');
    expect(modal.results.textContent).not.toContain('Quick Edit');
    modal.search.value='scissors';modal.searchSettings();
    expect(modal.results.textContent).toContain('Quick Edit');
    expect(modal.results.textContent).toContain('Pie menu layout');
    for(const [word,shape] of [['stroke links','Ellipse'],['embeds','Rectangle']]){
      modal.search.value=word;modal.searchSettings();
      expect(modal.results.textContent).toContain(`Shape menus → ${shape}`);
      modal.results.querySelector('button').emit('click');
      expect(modal.alternativeShape).toBe(shape.toLowerCase());
    }
    modal.selectCategory('appearance');expect(await language().component.onChange('ru')).toBe(true);
    expect(modal.search.placeholder).toBe('Поиск настроек…');expect(language().input.getAttribute('aria-label')).toBe('Язык интерфейса');
    expect(h.writes.map(write=>write.language)).toEqual(['en','ru']);
    expect(language().row.classList.contains('is-modified')).toBe(true);
    language().reset.extraSettingsEl.emit('click');await store.io;
    expect(h.disk()).not.toHaveProperty('language');expect(store.confirmed.language).toBe('ru');
    expect(language().row.classList.contains('is-modified')).toBe(false);
  } finally {setLanguage('ru');modal.forceClose();}
});

test('switching languages after visiting an editor keeps Appearance at its full scroll height',async()=>{
  const {setLanguage}=require('../engine/i18n'),{applySettings}=require('../src/settings/apply');
  const {modal,plugin,store,win,doc}=await harness({},'alternative');
  plugin.settings=store.confirmed;store.onChange=settings=>applySettings(plugin,settings);
  const animate=Element.prototype.animate;
  Element.prototype.animate=()=>({playState:'running',cancel(){this.playState='idle';}});
  try {
    modal.selectCategory('appearance');
    expect(modal.panelViewport.querySelector('.graphite-settings-category-snapshot')).toBeTruthy();
    win.emit('resize'); // Finish the ordinary navigation before opening the language picker.
    Object.assign(modal.work,{scrollHeight:2400,clientHeight:600,scrollTop:1800});
    const create=doc.createElement;
    doc.createElement=tag=>tag==='main'?Object.assign(create(tag),{scrollHeight:2431,clientHeight:600}):create(tag);
    expect(await modal.controls.get('language').component.onChange('en')).toBe(true);
    expect(modal.panelViewport.querySelector('.graphite-settings-category-snapshot')).toBeNull();
    expect([...modal.panels.keys()].filter(id=>!modal.panels.get(id).hidden)).toEqual(['appearance']);
    expect(modal.work.scrollTop).toBe(1831);
  } finally {
    if(animate)Element.prototype.animate=animate;else delete Element.prototype.animate;
    setLanguage('ru');modal.forceClose();
  }
});

test('language round trip preserves unsaved layouts, ink samples, scroll and one modal input gate',async()=>{
  const {setLanguage}=require('../engine/i18n'),{applySettings}=require('../src/settings/apply');
  const {modal,plugin,store,doc,win}=await calibrationHarness();
  plugin.settings=store.confirmed;store.onChange=settings=>applySettings(plugin,settings);
  try {
    modal.selectCalibration('recording');
    const sample=[[{x:2,y:3},{x:25,y:40}]];
    modal.recorder.recorder.strokes=clone(sample);
    modal.selectCategory('pie');modal.drafts.get('pieLayout').editor.swap(0,1);
    modal.selectCategory('alternative');modal.selectAlternative('rectangle');
    modal.drafts.get('alternativeMenus.rectangle').editor.swap(0,1);
    const drafts=[...modal.drafts].filter(([,d])=>d.dirty).map(([path,d])=>[path,clone(d.value)]);
    expect(drafts).toHaveLength(2);
    modal.selectCategory('appearance');modal.selectPieColors('alternative');modal.work.scrollTop=721;
    for(const lang of ['en','ru']){
      expect(await modal.controls.get('language').component.onChange(lang)).toBe(true);
      expect(modal.category).toBe('appearance');expect(modal.work.scrollTop).toBe(721);
      expect(doc.activeElement).toBe(modal.controls.get('language').focusEl);
      expect(modal.appearancePage).toBe('alternative');expect(modal.alternativeShape).toBe('rectangle');
      for(const [path,value] of drafts){
        expect(modal.drafts.get(path)).toMatchObject({dirty:true,slot:1,value});
        expect(get(store.confirmed,path)).not.toEqual(value);
      }
      expect(modal.calibrationPage).toBe('recording');expect(modal.recorder.recorder.strokes).toEqual(sample);
      expect(store.confirmed.symbols.samples).toHaveLength(0);
      expect(store.listeners.size).toBe(1);expect(win.listeners.get('keydown').size).toBe(1);
      expect(plugin.settingsInputGates.has(doc)).toBe(true);
    }
    expect(await modal.applyDraft('pieLayout')).toBe(true);
    expect(store.confirmed.pieLayout).toEqual(drafts.find(([path])=>path==='pieLayout')[1]);
  } finally {setLanguage('ru');modal.forceClose();}
  expect(win.listeners.get('keydown').size).toBe(0);expect(store.listeners.size).toBe(0);expect(plugin.settingsInputGates.size).toBe(0);
});

test("settings capture an explicit owner drawing, including no drawing, instead of another window's active view",async()=>{
  const active={engine:{document:{id:"popout"}}},target={engine:{document:{id:"main"}}};
  const h=await harness({},"controls",active,false,{targetView:target});
  expect(h.modal.targetView).toBe(target);expect(h.modal.targetDocument).toBe(target.engine.document);h.modal.forceClose();
  const empty=await harness({},"controls",active,false,{targetView:null});expect(empty.modal.targetView).toBeNull();expect(empty.modal.targetDocument).toBeUndefined();empty.modal.forceClose();
});

test('Hardware selects the profile and only Surface exposes touch controls in the panel and search',async()=>{
  const h=await harness(),{modal,store}=h,panel=modal.panels.get('controls');
  const visibleGroups=()=>panel.querySelectorAll('.graphite-settings-group').filter(group=>!group.hidden);
  const tablet=visibleGroups()[0],diagnostics=visibleGroups().at(-1);
  expect(panel.children[1]).toBe(tablet);
  expect(tablet.querySelectorAll('[data-setting]').map(row=>row.dataset.setting)).toEqual(['input.bindings','input.eraser','quickEditEnabled']);
  expect(diagnostics.contains(modal.controls.get('input.nativeDiagnostics').row)).toBe(true);
  expect(diagnostics.contains(h.button(panel,'Проверить перо'))).toBe(true);
  modal.search.value='Профиль устройства';modal.search.emit('input');
  await h.click(modal.results,'Оборудование → Профиль устройства');
  const profile=modal.controls.get('input.profile'),hardware=modal.panels.get('system');
  expect(hardware.querySelector('[data-setting]')).toBe(profile.row);
  expect(h.doc.activeElement).toBe(profile.input);
  expect(hardware.querySelector('.graphite-settings-note').textContent).toContain('«Управление»');
  modal.search.value='Защита от ладони';modal.search.emit('input');
  for(const value of ['dual','huion','surface','single','wacom']){
    profile.component.choose(profile.component.options.findIndex(option=>option.value===value));await store.io;
    expect(store.confirmed.input.profile).toBe(value);
    expect(modal.results.querySelectorAll('button')).toHaveLength(value==='surface'?1:0);
    modal.selectCategory('controls');
    expect(visibleGroups()[1].dataset.group).toBe('placement');
    expect(visibleGroups()[2].dataset.group).toBe(value==='surface'?'touch':'zoom');
    if(value==='surface'){
      await h.click(modal.results,'Управление → Защита от ладони');
      expect(h.doc.activeElement).toBe(modal.controls.get('input.palm').focusEl);
      await modal.commit({'input.palm':false});modal.search.emit('input');
    }
    modal.selectCategory('system');
  }
  expect(store.confirmed.input.palm).toBe(false);
  await modal.resetCategory('controls');expect(store.confirmed.input).toMatchObject({profile:'wacom',palm:true});
  await modal.resetCategory('system');expect(store.confirmed.input.profile).toBe('dual');
  modal.forceClose();
});

test('tablet controls reject duplicate keys and check hardware without a drawing or a helper',async()=>{
  const h=await harness(),{modal,plugin}=h,panel=modal.panels.get('controls');
  let requests=0,trace;
  plugin.getPenPressureSource=()=>requests++;
  plugin.inputDiagnosticCommand=detailed=>{trace={detailed,closed:modal.closed,blocked:plugin.settingsInputGates.has(h.doc)};};
  expect(await modal.commit({'input.profile':'surface','input.lower':'F13'})).toBe(true);
  expect(await modal.commit({'input.upper':'F13'})).toBe(false);
  expect(modal.bindingControl.keys.map(item=>item.key.textContent)).toEqual(['F13','F8']);
  expect(modal.status.textContent).toContain('разные клавиши');
  await h.click(panel,'Проверить перо');
  const pad=panel.querySelector('.graphite-input-check-pad');
  pad.emit('pointermove',{pointerType:'pen',pointerId:4,buttons:2,pressure:0});
  pad.emit('pointerdown',{pointerType:'pen',pointerId:4,buttons:1,pressure:.35});
  pad.emit('keydown',{code:'F13'});
  expect(panel.textContent).toContain('В воздухе: ✓');expect(panel.textContent).toContain('Давление: ✓');
  expect(panel.textContent).toContain('Клавиша действия (F13): ✓');
  expect(pad.emit('keydown',{code:'F8',ctrlKey:true}).defaultPrevented).toBeUndefined();
  expect(panel.textContent).toContain('Клавиша эскиза (F8): —');
  await h.click(panel,'Проверить сенсорный экран');
  for(let id=0;id<3;id++)pad.emit('pointerdown',{pointerType:'touch',pointerId:id,buttons:1});
  expect(panel.textContent).toContain('Касаний: 3');expect(requests).toBe(0);expect(trace).toBeUndefined();
  h.win.emit('blur');expect(pad.hidden).toBe(true);expect(pad.hasPointerCapture(2)).toBe(false);
  await h.click(panel,'Записать события');expect(trace).toEqual({detailed:true,closed:true,blocked:false});
});

async function bindingHarness() {
  const h=await harness(),{modal,store,win}=h,control=modal.bindingControl;
  const local=[],updates=[];
  store.deviceStorage={scope:'device',label:'Локально',write:async data=>local.push(data.values)};
  h.plugin.updateSettings=(patch,options)=>{updates.push({patch,options});return store.update(patch,options);};
  const key=(type,code,extra)=>win.emit(type,{code,key:code,target:h.doc.activeElement,view:win,...extra});
  const press=code=>{key('keydown',code);key('keyup',code);};
  const settle=async()=>{await store.io;await Promise.resolve();await Promise.resolve();};
  return {...h,control,local,updates,key,press,settle};
}

test('pen keyboard training owns the local scope, ignores pen copies and commits only on the second release',async()=>{
  const h=await bindingHarness(),{modal,control:c,store,key,press,doc,win}=h;
  await store.update({'input.profile':'huion','pieMenu.huionFix':true});
  await h.click(modal.panels.get('controls'),'Проверить перо');
  const check=doc.activeElement;check.emit('pointerdown',{pointerType:'pen',pointerId:4,buttons:1});
  const listeners=()=>['keydown','keyup','keypress','focus','blur'].map(type=>win.listeners.get(type)?.size||0);
  const original=listeners();await h.click(c.row,'Обучить раскладку');
  const d=c.dialog;expect(check.hidden).toBe(true);expect(check.hasPointerCapture(4)).toBe(false);
  expect(modal.contentEl.inert).toBe(true);expect(doc.activeElement).toBe(d.pad);
  expect(d.dialog.textContent).toContain('Huion · Huion Fix включён');
  expect(d.dialog.querySelectorAll('kbd').slice(0,2).map(el=>el.textContent)).toEqual(['F9','F8']);
  expect(key('keydown','KeyA',{view:{}}).defaultPrevented).toBeUndefined();
  const foreign={type:'keydown',key:'a',code:'KeyA',view:null,target:{ownerDocument:{}}};
  expect(modal.scope.any.handler(foreign)).toBeUndefined();
  expect(modal.scope.handler({...foreign,key:'Escape',code:'Escape'})).toBeUndefined();
  expect(d.learner.held).toBeNull();expect(c.dialog).toBe(d);
  const tab={type:'keydown',key:'Tab',preventDefault(){},stopImmediatePropagation(){}};
  expect(modal.scope.any.handler(tab)).toBe(false);d.onKey(tab);expect(doc.activeElement).toBe(d.cancelButton);
  expect(key('keydown','Enter').defaultPrevented).toBeUndefined();key('keydown','Tab',{shiftKey:true});expect(doc.activeElement).toBe(d.pad);
  const pen=(type,pointerId,button,buttons)=>d.surface.emit(type,{pointerType:'pen',pointerId,button,buttons});
  pen('pointerdown',13,2,2);expect(d.hint.textContent).toContain('без клавиши');
  key('keydown','F8');key('keydown','F8',{repeat:true});expect(key('keypress','F8').defaultPrevented).toBe(true);
  pen('pointerup',13,2,0);key('keyup','F10');expect(d.learner.held).toBe('F8');expect(d.progress.textContent).toContain('1 из 2');
  key('keyup','F8');pen('lostpointercapture',13,-1,0);pen('pointerdown',14,0,1);
  expect(pen('contextmenu',88,2,0).defaultPrevented).toBe(true);expect(d.progress.textContent).toContain('2 из 2');
  press('F8');expect(d.hint.textContent).toContain('уже назначена');
  key('keydown','F9');expect(h.updates).toHaveLength(0);expect(store.confirmed.input.lower).toBe('F9');
  key('keyup','F9');press('KeyB');await h.settle();
  expect(h.updates).toEqual([{patch:{'input.lower':'F8','input.upper':'F9'},options:{expected:{'input.lower':'F9','input.upper':'F8','input.profile':'huion','pieMenu.huionFix':true}}}]);
  expect(h.local.at(-1).input).toMatchObject({profile:'huion',lower:'F8',upper:'F9'});expect(h.writes).toHaveLength(0);
  expect(c.dialog).toBeNull();expect(modal.scope.any).toBeNull();expect(listeners()).toEqual(original);
  expect(modal.contentEl.inert).toBe(false);expect(doc.activeElement).toBe(c.trigger);expect(c.undo.hidden).toBe(false);
  await h.click(c.feedback,'Отменить изменение');expect(store.confirmed.input).toMatchObject({lower:'F9',upper:'F8'});expect(c.undo.hidden).toBe(true);
  modal.forceClose();expect(h.plugin.settingsInputGates.has(doc)).toBe(false);
});

test('every profile learns all five pairs without changing Huion Fix or writing shared data',async()=>{
  const h=await bindingHarness(),{modal,control:c,store,key,press}=h;
  for(const {profile,huionFix,lower,upper} of require('./binding-matrix').bindings()) {
    await store.update({'input.profile':profile,'pieMenu.huionFix':huionFix});
    const before=store.confirmed.input, count=h.updates.length;
    c.reveal();c.trigger.emit('click');const d=c.dialog;
    expect(d.dialog.textContent).toContain(huionFix?'Huion Fix включён':'Huion Fix выключен');
    expect(d.dialog.textContent).toContain(require('../src/input/input-profile').PROFILES[profile]);
    expect(d.dialog.querySelectorAll('kbd').slice(0,2).map(el=>el.textContent)).toEqual(['F9','F8']);
    press(lower);key('keydown',upper);expect(store.confirmed.input).toBe(before);expect(h.updates).toHaveLength(count);
    key('keyup',upper);await h.settle();expect(h.updates).toHaveLength(count+1);expect(c.dialog).toBeNull();
    expect(store.confirmed.input).toMatchObject({profile,lower,upper});expect(store.confirmed.pieMenu.huionFix).toBe(huionFix);
  }
  expect(h.writes).toHaveLength(0);modal.forceClose();
});

test('search exposes shared keyboard roles on one-button hardware, and pair reset and undo survive profile changes',async()=>{
  const h=await bindingHarness(),{modal,control:c,store,press}=h;
  for(const profile of ['surface','single','wacom','huion','dual']){
    await store.update({'input.profile':profile});
    const single=['surface','single'].includes(profile);
    expect(c.singleInfo.hidden).toBe(!single);expect(c.fold.contains(c.trigger)).toBe(single);
    modal.search.value='input.upper';modal.search.emit('input');expect(modal.results.children).toHaveLength(1);
    await h.click(modal.results,'Управление → '+(single?'Клавиши управления с клавиатуры':'Клавиши пера'));
    expect(h.doc.activeElement).toBe(c.trigger);if(single)expect(c.fold.open).toBe(true);
    c.open();expect(c.dialog.dialog.textContent.includes('Нижняя')).toBe(!single);
    if(profile==='surface') {press('KeyA');press('Numpad2');await h.settle();}
    else c.dialog.cross.emit('click');
    expect(c.keys.map(item=>item.key.textContent)).toEqual(['A','Num 2']);
    expect(c.undo.hidden).toBe(false);
  }
  modal.search.value='Num 2';modal.search.emit('input');expect(modal.results.children).toHaveLength(1);
  c.reset.emit('click');await h.settle();expect(store.confirmed.input).toMatchObject({lower:'F9',upper:'F8'});
  await h.click(c.feedback,'Отменить изменение');expect(store.confirmed.input).toMatchObject({lower:'KeyA',upper:'Numpad2'});
  await modal.resetCategory('controls');expect(c.feedback.hidden).toBe(true);expect(c.keys.map(item=>item.key.textContent)).toEqual(['F9','F8']);
  modal.forceClose();
});

test('a late release belongs to the training pad after Tab; rejected chords stop waiting on the final release',async()=>{
  const h=await bindingHarness(),{modal,control:c,win,key,press,doc}=h;
  let timer;win.setTimeout=fn=>(timer=fn);win.clearTimeout=id=>{if(timer===id)timer=null;};
  c.open();const d=c.dialog;
  key('keydown','Space');timer();press('Tab');expect(doc.activeElement).toBe(d.retry);
  expect(key('keyup','Space').defaultPrevented).toBe(true);
  expect(d.learner.lower).toBe('Space');expect(doc.activeElement).toBe(d.pad);expect(d.retry.hidden).toBe(true);
  key('keydown','KeyA');key('keydown','KeyB');key('keyup','KeyB');timer();
  expect(d.retry.hidden).toBe(false);key('keyup','KeyA');
  expect(d.retry.hidden).toBe(true);expect(timer).toBeNull();expect(d.hint.textContent).toContain('только одну');
  expect(d.learner.upper).toBeNull();expect(h.updates).toHaveLength(0);modal.forceClose();
});

test('interrupted training can resume, restart or cancel; hardware changes, read-only and disposal invalidate a draft',async()=>{
  const h=await bindingHarness(),{modal,control:c,store,win,key,press}=h;
  let timer;win.setTimeout=fn=>(timer=fn);win.clearTimeout=id=>{if(timer===id)timer=null;};
  c.open();press('KeyA');key('keydown','Digit1');win.emit('blur');press('Digit2');win.emit('focus');key('keyup','Digit1');
  expect(c.dialog.learner.lower).toBe('KeyA');expect(c.dialog.learner.held).toBeNull();
  key('keydown','Digit1');timer();expect(c.dialog.retry.hidden).toBe(false);
  key('keydown','Tab');key('keydown','Tab');expect(h.doc.activeElement).toBe(c.dialog.retry);
  key('keydown','ShiftLeft',{shiftKey:true});key('keydown','Tab',{shiftKey:true});key('keyup','Tab');key('keyup','ShiftLeft');
  expect(h.doc.activeElement).toBe(c.dialog.back);press('Tab');expect(h.doc.activeElement).toBe(c.dialog.retry);
  expect(key('keydown','Enter').defaultPrevented).toBeUndefined();
  c.dialog.retry.emit('click');key('keyup','Digit1');expect(c.dialog.learner.lower).toBe('KeyA');
  c.dialog.back.emit('click');expect(c.dialog.learner.lower).toBeNull();
  key('keydown','KeyQ');modal.scope.handler({type:'keydown',key:'Escape',preventDefault(){},stopImmediatePropagation(){}});
  key('keydown','Escape',{repeat:true});
  expect(timer).toBeNull();expect(c.dialog).toBeNull();expect(modal.closed).not.toBe(true);
  c.open();press('F14');await store.update({'input.profile':'surface'});expect(c.dialog).toBeNull();
  c.open();press('F14');await store.update({'input.upper':'F15'});expect(c.dialog).toBeNull();
  store.readOnly=true;store.notify();c.open();expect(c.dialog).toBeNull();expect(c.reset.disabled).toBe(true);
  store.readOnly=false;store.notify();c.open();press('F14');key('keydown','Digit5');modal.forceClose();
  expect(timer).toBeNull();expect(key('keyup','Digit5').defaultPrevented).toBeUndefined();expect(h.updates).toHaveLength(0);
});

test('a failed device write keeps both working assignments, retries together and does not overwrite later changes',async()=>{
  const h=await bindingHarness(),{modal,control:c,store,press}=h;
  const adapter=store.deviceStorage.write,write=deferred();store.deviceStorage.write=()=>write.promise;
  c.open();press('KeyA');press('KeyB');expect(c.dialog.saving).toBe(true);expect(c.keys[0].key.textContent).toBe('F9');
  write.reject(new Error('quota'));await h.settle();
  expect(store.confirmed.input).toMatchObject({lower:'F9',upper:'F8'});expect(c.dialog.retry.hidden).toBe(false);
  store.deviceStorage.write=adapter;await h.click(c.dialog.dialog,'Повторить');expect(c.dialog).toBeNull();
  expect(store.confirmed.input).toMatchObject({lower:'KeyA',upper:'KeyB'});
  store.deviceStorage.write=async()=>{throw Error('quota');};c.reset.emit('click');await h.settle();expect(c.retry.hidden).toBe(false);
  store.deviceStorage.write=adapter;await store.update({'input.lower':'F20'});expect(c.feedback.hidden).toBe(true);
  c.retryChange();expect(store.confirmed.input.lower).toBe('F20');modal.forceClose();
});

test("settings opened by splash news return focus only to a connected visible source",async()=>{
  for(const visible of [true,false]){
    const h=await harness(),source=h.doc.createElement("button");source.isConnected=true;
    source.closest=()=>visible?null:{};h.modal.options.returnFocus=source;
    h.modal.forceClose();
    expect(h.doc.activeElement===source).toBe(visible);
  }
});

test("range previews commit once on release and cancel on capture loss, blur, Escape or category change",async()=>{
  const h=await harness(),entry=h.modal.controls.get("panSpeed"),input=entry.input;
  const drag=value=>{input.emit("pointerdown",{pointerId:7});input.value=String(value);input.emit("input");};
  for(const cancel of [()=>input.emit("pointercancel",{pointerId:7}),()=>input.releasePointerCapture(7),()=>h.win.emit("blur"),()=>h.modal.keyDown({key:"Escape",target:input,preventDefault(){},stopImmediatePropagation(){}}),()=>h.modal.selectCategory("alternative")]){
    drag(2);expect(h.store.confirmed.panSpeed).toBe(1);expect(h.writes).toHaveLength(0);cancel();input.emit("change");expect(input.value).toBe("1");expect(input.hasPointerCapture(7)).toBe(false);expect(h.writes).toHaveLength(0);h.modal.selectCategory("controls");
  }
  drag(1.75);input.emit("pointerup",{pointerId:7});input.emit("change");await h.store.io;
  expect(h.store.confirmed.panSpeed).toBe(1.75);expect(h.writes).toHaveLength(1);h.modal.forceClose();
});

test("number entry validates, commits on Enter/blur and Escape restores confirmed without closing",async()=>{
  const h=await harness(),entry=h.modal.controls.get("zoomSpeed"),number=entry.number;
  number.value="99";number.emit("input");number.emit("blur");expect(number.getAttribute("aria-invalid")).toBe("true");expect(h.writes).toHaveLength(0);
  h.modal.keyDown({key:"Escape",target:number,preventDefault(){},stopImmediatePropagation(){}});expect(number.value).toBe("1");expect(h.modal.closed).not.toBe(true);
  number.value="1.5";number.emit("input");number.emit("keydown",{key:"Enter"});await h.store.io;expect(h.store.confirmed.zoomSpeed).toBe(1.5);
  number.value="2";number.emit("input");number.emit("blur");await h.store.io;expect(h.store.confirmed.zoomSpeed).toBe(2);h.modal.forceClose();
});

test("native keymap Escape cancels the local edit before root-close and is not handled twice",async()=>{
  const h=await harness(),entry=h.modal.controls.get("zoomSpeed");entry.number.value="2";entry.number.emit("input");
  const event={key:"Escape",target:entry.number,preventDefault(){this.defaultPrevented=true;},stopImmediatePropagation(){}};
  expect(h.modal.scope.key).toBe("Escape");expect(h.modal.scope.handler(event)).toBe(false);h.modal.keyDown(event);
  expect(entry.number.value).toBe("1");expect(h.modal.closed).not.toBe(true);expect(h.writes).toHaveLength(0);
  h.modal.scope.handler({...event,defaultPrevented:false});expect(h.modal.closed).toBe(true);
});

test("first mouse and pen taps activate navigation, pickers and segmented controls across focus changes exactly once",async()=>{
  for(const pointerType of ["mouse","pen"]){
    const h=await harness(),tap=button=>{
      button.getBoundingClientRect=()=>({left:0,top:0,right:100,bottom:40,width:100,height:40});
      const event={pointerType,pointerId:1,button:0,buttons:1,isPrimary:true,clientX:20,clientY:20};
      button.emit("pointerdown",event);for(const fn of h.win.captures.get("blur")||[])fn({target:h.modal.search});button.focus();
      h.doc.emit("pointerup",{...event,target:button,buttons:0});button.emit("click",{...event,buttons:0,detail:1});
    };
    tap(h.modal.navButtons[3]);expect(h.modal.category).toBe("alternative");
    tap(h.modal.shapePicker.button);expect(h.modal.shapePicker.popup).toBeTruthy();
    tap(h.modal.shapePicker.items[2]);expect(h.modal.alternativeShape).toBe("rectangle");expect(h.modal.shapePicker.popup).toBeNull();
    tap(h.modal.navButtons[2]);const draft=h.modal.drafts.get("pieLayout");tap(draft.editor.count.buttons[1]);expect(draft.value.count).toBe(8);expect(h.writes).toHaveLength(0);
    h.modal.forceClose();
  }
});

test("failed values stay retryable and a later edit cannot resurrect an older failed edit",async()=>{
  const h=await harness();h.setWrite(async()=>{throw new Error("disk full");});
  expect(await h.modal.commit({panSpeed:2})).toBe(false);expect(h.store.confirmed.panSpeed).toBe(1);expect(h.modal.failed.get("panSpeed")).toBe(2);expect(h.modal.retry.hidden).toBe(false);
  const first=deferred();h.setWrite(()=>first.promise);const retry=h.modal.retryChanges();const newer=h.modal.commit({panSpeed:1.5});first.resolve();await retry;await newer;
  expect(h.store.confirmed.panSpeed).toBe(1.5);expect(h.modal.failed.size).toBe(0);expect(h.modal.status.textContent).toBe("Сохранено");h.modal.forceClose();
});

test("eraser sensitivity persists at zero, follows its own switch and resets to the standard gesture",async()=>{
  const h=await harness({scratchErase:false,automaticFormatting:false}),entry=h.modal.controls.get("scratchSensitivity");
  expect(entry.descriptor).toMatchObject({category:"controls",group:"eraser",min:0,max:100,step:1,unit:"%"});
  expect(entry.reason.hidden).toBe(false);
  await h.modal.commit({scratchErase:true});expect(entry.reason.hidden).toBe(true);
  entry.input.emit("pointerdown",{pointerId:3});entry.input.value="0";entry.input.emit("input");
  expect(entry.number.value).toBe("0");expect(h.store.confirmed.scratchSensitivity).toBe(27);
  entry.input.emit("pointerup",{pointerId:3});await h.store.io;h.modal.forceClose();
  const next=await harness(h.disk()),restored=next.modal.controls.get("scratchSensitivity");
  expect(restored.number.value).toBe("0");expect(next.store.confirmed.scratchErase).toBe(true);
  restored.reset.extraSettingsEl.emit("click");await next.store.io;
  expect(next.disk().scratchSensitivity).toBe(27);next.modal.forceClose();
});

test("Controls saves the quick edit switch and restores the enabled default",async()=>{
  const h=await harness(),entry=h.modal.controls.get("quickEditEnabled");
  expect(entry.descriptor.category).toBe("controls");
  expect(entry.input.getAttribute("aria-checked")).toBe("true");
  entry.input.emit("click");await h.store.io;
  expect(h.disk().quickEditEnabled).toBe(false);h.modal.forceClose();
  const reopened=await harness(h.disk()),saved=reopened.modal.controls.get("quickEditEnabled");
  expect(reopened.store.confirmed.quickEditEnabled).toBe(false);
  expect(saved.input.classList.contains("is-enabled")).toBe(false);
  saved.reset.extraSettingsEl.emit("click");await reopened.store.io;
  expect(reopened.disk().quickEditEnabled).toBe(true);reopened.modal.forceClose();
});

test("native toggle rendering never writes an external or failed value back through onChange",async()=>{
  const h=await harness();const entry=h.modal.controls.get("smoothZoom");
  h.setDisk({...h.disk(),smoothZoom:false});await h.store.reload();expect(h.writes).toHaveLength(0);expect(h.store.pending).toHaveLength(0);
  expect(entry.input.getAttribute("aria-checked")).toBe("false");
  let attempts=0;h.setWrite(async()=>{attempts++;throw new Error("offline");});
  entry.input.emit("click");await h.store.io;await Promise.resolve();
  expect(attempts).toBe(1);expect(h.store.confirmed.smoothZoom).toBe(false);expect(h.modal.failed.get("smoothZoom")).toBe(true);
  h.modal.refresh();h.modal.refresh();await h.store.io;expect(attempts).toBe(1);expect(h.store.pending).toHaveLength(0);
  h.setWrite(null);await h.modal.retryChanges();expect(h.writes).toHaveLength(1);expect(h.store.confirmed.smoothZoom).toBe(true);h.modal.forceClose();
});

test("legacy native checkbox receives search focus and click-only reset gains keyboard activation",async()=>{
  const h=await harness({smoothZoom:false},"controls",undefined,true),entry=h.modal.controls.get("smoothZoom"),checkbox=entry.input.querySelector("input");
  h.modal.search.value="Плавный зум";h.modal.search.emit("input");h.modal.results.querySelector("button").emit("click");
  expect(h.doc.activeElement).toBe(checkbox);expect(checkbox.checked).toBe(false);expect(entry.reset.extraSettingsEl.tabIndex).toBe(0);
  entry.reset.extraSettingsEl.emit("keydown",{key:"Enter"});await h.store.io;
  expect(h.writes).toHaveLength(1);expect(h.store.confirmed.smoothZoom).toBe(true);expect(checkbox.checked).toBe(true);
  h.store.readOnly=true;h.modal.refresh();expect(checkbox.disabled).toBe(true);
  entry.reset.extraSettingsEl.emit("keydown",{key:" "});expect(h.writes).toHaveLength(1);h.modal.forceClose();
});

test('Intent Hold controls and active search follow the selected source even when Native is unavailable',async()=>{
  const {modal,store}=await harness({pressureSource:'native',pieMenu:{intentPacketLimit:7,intentMinPressure:.02}},'pie');
  modal.search.value='intent';modal.searchSettings();
  for (const mode of ['native','pointer','auto','pointer','native']) {
    await store.update({pressureSource:mode});
    for (const id of ['pieMenu.intentMinPressure','pieMenu.intentPacketLimit']) {
      expect(modal.controls.get(id).row.hidden,mode).toBe(mode==='native');
    }
    expect(modal.results.querySelectorAll('button')).toHaveLength(mode==='native'?0:2);
    expect(modal.controls.get('pieMenu.minPressure').row.hidden).not.toBe(true);
  }
  await modal.resetCategory('pie');
  expect(store.confirmed.pieMenu).toMatchObject({intentPacketLimit:7,intentMinPressure:.02});
  modal.forceClose();
});

test('Intent Hold packet slider can disable compensation and reset without changing pressure',async()=>{
  const h=await harness({pieMenu:{minPressure:.13,intentMinPressure:.04}},'pie');
  const packets=h.modal.controls.get('pieMenu.intentPacketLimit');
  expect(packets.number.value).toBe('4');
  packets.input.value='0';packets.input.emit('input');packets.input.emit('change');await h.store.io;
  expect(h.store.confirmed.pieMenu).toMatchObject({intentPacketLimit:0,minPressure:.13,intentMinPressure:.04});
  packets.reset.extraSettingsEl.emit('click');await h.store.io;
  expect(h.store.confirmed.pieMenu.intentPacketLimit).toBe(4);h.modal.forceClose();
});

test('Intent Hold slider and number follow the main pressure threshold and reset independently',async()=>{
  const h=await harness({pieMenu:{minPressure:.13,intentMinPressure:.03}},'pie');
  const floor=h.modal.controls.get('pieMenu.intentMinPressure');
  expect(floor.input.max).toBe('0.13');expect(floor.number.value).toBe('0.03');
  floor.number.value='0.00';floor.number.emit('input');floor.number.emit('keydown',{key:'Enter'});await h.store.io;
  expect(h.store.confirmed.pieMenu.intentMinPressure).toBe(0);
  floor.input.value='0.09';floor.input.emit('input');floor.input.emit('change');await h.store.io;
  expect(h.store.confirmed.pieMenu.intentMinPressure).toBe(.09);
  await h.store.update({'pieMenu.minPressure':.07});
  expect(floor.input.max).toBe('0.07');expect(floor.number.max).toBe('0.07');expect(floor.number.value).toBe('0.07');
  floor.reset.extraSettingsEl.emit('click');await h.store.io;
  expect(h.store.confirmed.pieMenu).toMatchObject({minPressure:.07,intentMinPressure:0});
  h.modal.forceClose();
});

test("layout drafts survive category navigation, fixed empty slots and independent Pie profiles",async()=>{
  const h=await harness({},"pie"),draft=h.modal.drafts.get("pieLayout");
  h.button(draft.host,"Очистить слот").emit("click");expect(draft.value.profiles[6].tools[0]).toBeNull();expect(draft.dirty).toBe(true);expect(h.writes).toHaveLength(0);
  h.button(draft.host,"8 секторов").emit("click");expect(draft.value.profiles[8].tools).toHaveLength(8);expect(draft.value.profiles[6].tools[0]).toBeNull();
  h.modal.work.scrollTop=129;h.modal.selectCategory("alternative");h.modal.selectCategory("pie");expect(h.modal.drafts.get("pieLayout")).toBe(draft);expect(h.modal.work.scrollTop).toBe(129);
  expect(await h.modal.applyDraft("pieLayout")).toBe(true);expect(h.store.confirmed.pieLayout.count).toBe(8);expect(h.store.confirmed.pieLayout.profiles[6].tools[0]).toBeNull();h.modal.forceClose();
});

test("one shape field switches with a picker, preserves independent drafts and search selects the matching shape",async()=>{
  const h=await harness({},"alternative"),panel=h.modal.panels.get("alternative");
  expect(h.modal.navButtons.map(button=>button.textContent).filter(label=>label.includes("меню")||label.startsWith("Меню"))).toEqual(["Меню фигур"]);
  expect(panel.querySelectorAll("h4").map(heading=>heading.textContent)).toEqual(["Раскладка меню"]);
  expect(panel.querySelectorAll(".graphite-layout-sample")).toHaveLength(1);expect(panel.querySelectorAll(".graphite-layout-editor")).toHaveLength(1);
  expect(h.modal.shapePicker.options.map(option=>option.label)).toEqual(["Эллипс","Волна","Прямоугольник"]);
  const ellipse=h.modal.drafts.get("alternativeMenus.ellipse"),wave=h.modal.drafts.get("alternativeMenus.wave"),rectangle=h.modal.drafts.get("alternativeMenus.rectangle");
  h.button(ellipse.host,"Очистить слот").emit("click");ellipse.preview.slots[2].emit("click");h.modal.shapePicker.onChange("wave");h.button(wave.host,"Очистить слот").emit("click");
  expect(ellipse.host.parentNode).toBeNull();expect(ellipse.preview.slots).toHaveLength(3);expect(h.modal.alternativeShape).toBe("wave");expect(panel.querySelectorAll(".graphite-layout-sample")).toHaveLength(1);
  expect(rectangle.dirty).toBe(false);expect(h.writes).toHaveLength(0);
  expect(await h.modal.applyDraft("alternativeMenus.wave")).toBe(true);expect(ellipse.dirty).toBe(true);expect(wave.dirty).toBe(false);
  expect(h.store.confirmed.alternativeMenus.ellipse[0]).toBe("stroke-link");expect(h.store.confirmed.alternativeMenus.wave[0]).toBeNull();
  h.modal.selectCategory("controls");h.modal.search.value="прямоугольник";h.modal.search.emit("input");
  const result=h.modal.results.querySelectorAll("button").find(button=>button.textContent==="Меню фигур → Прямоугольник");
  expect(result).toBeTruthy();result.emit("click");expect(h.modal.category).toBe("alternative");expect(h.modal.alternativeShape).toBe("rectangle");expect(rectangle.host.contains(h.doc.activeElement)).toBe(true);
  h.modal.selectAlternative("ellipse");expect(h.modal.drafts.get("alternativeMenus.ellipse")).toBe(ellipse);expect(ellipse.value[0]).toBeNull();expect(ellipse.slot).toBe(2);
  h.modal.selectCategory("controls");h.modal.selectCategory("alternative");expect(h.modal.alternativeShape).toBe("ellipse");expect(ellipse.slot).toBe(2);
  h.modal.selectAlternative("rectangle");h.button(rectangle.host,"Очистить слот").emit("click");h.button(rectangle.host,"Отменить").emit("click");expect(rectangle.dirty).toBe(false);expect(ellipse.dirty).toBe(true);
  expect(h.writes).toHaveLength(1);h.modal.forceClose();
});

test("factory reset prepares each shape draft without persisting it before Apply",async()=>{
  const initial={alternativeMenus:{ellipse:[null,null,null],wave:[null,null,null],rectangle:[null,null,null]}};
  const h=await harness(initial,"alternative");for(const primitive of ["ellipse","wave","rectangle"])h.button(h.modal.drafts.get(`alternativeMenus.${primitive}`).host,"Заводская раскладка").emit("click");
  for(const primitive of ["ellipse","wave","rectangle"])expect(h.modal.drafts.get(`alternativeMenus.${primitive}`).dirty).toBe(true);
  expect(h.writes).toHaveLength(0);expect(h.store.confirmed.alternativeMenus).toEqual(initial.alternativeMenus);
  h.modal.close();await h.click(h.modal.prompt,"Применить");
  expect(h.store.confirmed.alternativeMenus).toEqual({ellipse:["stroke-link","stroke-files","stroke-tags"],wave:["quick-highlight","text-color","stroke-width"],rectangle:["flashcard","callout","markdown-embed"]});
  expect(h.modal.closed).toBe(true);
});

test("Windows Native is selectable only on supported hosts and unavailable saved values display Pointer Events",async()=>{
  for(const available of [true,false,undefined]){
    const h=await harness({pressureSource:"native"});
    if(available!==undefined)h.plugin.isWindowsNativeAvailable=()=>available;
    h.modal.selectCategory("system");
    const picker=h.modal.controls.get("pressureSource").component;
    expect(picker.options.map(option=>option.value)).toEqual(available?["auto","pointer","native"]:["auto","pointer"]);
    expect(picker.value).toBe(available?"native":"pointer");expect(picker.text.textContent).toBe(available?"Windows native":"Pointer Events");
    h.modal.refresh();expect(picker.value).toBe(available?"native":"pointer");expect(h.writes).toHaveLength(0);
    picker.choose(picker.options.findIndex(option=>option.value==="auto"));await h.store.io;
    expect(h.store.confirmed.pressureSource).toBe("auto");expect(picker.value).toBe("auto");
    h.modal.forceClose();
  }
});

test("hardware diagnostics and reconnect follow the explicit pressure mode after settings change",async()=>{
  const h=await harness(),listeners=new Set();let stops=0,starts=0,selected="pointer";
  const source={getDiagnostics:()=>({status:"idle",devices:null,receivedPressure:false}),
    subscribeStatus:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);},stop:()=>stops++,queueStart:()=>starts++};
  h.plugin.getPenPressureSource=()=>selected==="native"?source:null;
  h.modal.selectCategory("system");const reconnect=h.button(h.modal.panels.get("system"),"Переподключить helper");
  expect(reconnect.disabled).toBe(true);expect(listeners.size).toBe(0);
  selected="native";h.modal.updateHardwareStatus();expect(reconnect.disabled).toBe(false);expect(listeners.size).toBe(1);
  reconnect.emit("click");expect(stops).toBe(1);expect(starts).toBe(1);
  for(const mode of ["auto","pointer"]){
    selected=mode;h.modal.updateHardwareStatus();expect(reconnect.disabled).toBe(true);expect(listeners.size).toBe(0);
    reconnect.emit("click");expect(starts).toBe(1);
  }
  selected="native";h.modal.updateHardwareStatus();expect(listeners.size).toBe(1);
  h.modal.forceClose();expect(listeners.size).toBe(0);
});

test("single, category and full resets share the pinned defaults while keeping samples and the legacy profile",async()=>{
  const sample=require("../engine/symbol-templates").cleanSample(require("../default_templates.json").templates[0]);
  const h=await harness({cellSize:64,paddingCells:4,clusterYRadius:12,ellipseSensitivity:.5,lineMinVoxels:24,scratchErase:false,
    pressureSource:"native",pieMenu:{huionFix:true,minPressure:.8},penSettings:{smoothing:0,width:5},symbols:{samples:[sample],debugSamples:[sample]}});
  const baseline=clone(h.store.confirmed.legacyFieldDefaults);
  h.modal.selectCategory("ergonomics");h.modal.controls.get("ellipseSensitivity").reset.extraSettingsEl.emit("click");await h.store.io;
  expect(h.store.confirmed.ellipseSensitivity).toBe(1.3);expect(h.store.confirmed.lineMinVoxels).toBe(24);
  await h.modal.resetCategory("ergonomics");expect(h.store.confirmed.lineMinVoxels).toBe(6);expect(h.store.confirmed.scratchErase).toBe(false);
  h.modal.selectCategory("controls");await h.modal.resetCategory("controls");expect(h.store.confirmed.scratchErase).toBe(true);
  h.modal.selectCategory("vdb");await h.modal.resetCategory("vdb");
  expect(h.store.confirmed).toMatchObject({cellSize:16,paddingCells:0,smoothingCells:3,clusterXRadiusFast:76,clusterXRadiusSlow:34,clusterYRadius:28});
  await h.modal.commit({"symbols.mode":"auto","symbols.enabled":true});
  h.modal.confirmReset();await h.click(h.modal.prompt,"Сбросить");
  expect(h.store.confirmed.symbols).toMatchObject({mode:"off",enabled:false});
  expect(h.store.confirmed.pressureSource).toBe("pointer");expect(h.store.confirmed.pieMenu).toMatchObject({huionFix:false,minPressure:.38,holdDelayMs:180,slowMs:160,fastMs:110});
  expect(h.store.confirmed.penSettings).toMatchObject({smoothing:50,width:2});expect(h.store.confirmed.symbols.samples).toEqual([sample]);expect(h.store.confirmed.symbols.debugSamples).toHaveLength(1);
  expect(h.store.confirmed.legacyFieldDefaults).toEqual(baseline);expect(h.modal.prompt).toBeNull();expect(h.modal.work.closest(".graphite-settings-body").inert).toBe(false);h.modal.forceClose();
});

test("each external layout conflict needs a fresh explicit Apply, including a change between reload and write",async()=>{
  const h=await harness({},"alternative"),path="alternativeMenus.ellipse",draft=h.modal.drafts.get(path);
  h.button(draft.host,"Очистить слот").emit("click");
  h.modal.selectAlternative("wave");
  const external=clone(h.disk());external.alternativeMenus.ellipse=["text-color",null,null];h.setDisk(external);
  await h.store.reload();expect(draft.conflict).toBe(true);expect(draft.value[0]).toBeNull();
  h.modal.selectAlternative("ellipse");expect(draft.message.textContent).toContain("изменилось извне");
  expect(await h.modal.applyDraft(path)).toBe(false);expect(draft.conflict).toBe(true);expect(h.writes).toHaveLength(0);
  const update=h.plugin.updateSettings;let injected=false;
  h.plugin.updateSettings=(patch,options)=>{if(!injected){injected=true;const next=clone(h.disk());next.alternativeMenus.ellipse=[null,"stroke-width",null];h.setDisk(next);}return update(patch,options);};
  expect(await h.modal.applyDraft(path)).toBe(false);expect(draft.value[0]).toBeNull();expect(draft.conflict).toBe(true);
  expect(await h.modal.applyDraft(path)).toBe(true);expect(h.store.confirmed.alternativeMenus.ellipse).toEqual([null,"stroke-files","stroke-tags"]);h.modal.forceClose();
});

test("editing a layout during a slow Apply preserves the new unsaved draft",async()=>{
  const h=await harness({},"alternative"),path="alternativeMenus.ellipse",draft=h.modal.drafts.get(path),gate=deferred();
  h.button(draft.host,"Очистить слот").emit("click");h.setWrite(()=>gate.promise);const saving=h.modal.applyDraft(path);await Promise.resolve();await Promise.resolve();
  draft.slot=1;draft.render();h.button(draft.host,"Очистить слот").emit("click");gate.resolve();expect(await saving).toBe(false);
  expect(h.store.confirmed.alternativeMenus.ellipse).toEqual([null,"stroke-files","stroke-tags"]);expect(draft.value).toEqual([null,null,"stroke-tags"]);expect(draft.dirty).toBe(true);h.modal.forceClose();
});

test("closing or entering read-only during layout reread prevents a late write",async()=>{
  for(const close of [false,true]){
    const h=await harness({},"alternative"),path="alternativeMenus.ellipse",draft=h.modal.drafts.get(path),gate=deferred(),reload=h.store.reload.bind(h.store);
    h.button(draft.host,"Очистить слот").emit("click");h.store.reload=async()=>{await gate.promise;return reload();};
    const saving=h.modal.applyDraft(path);
    if(close)h.modal.forceClose();else{h.store.readOnly=true;h.modal.refresh();}
    gate.resolve();expect(await saving).toBe(false);expect(h.writes).toHaveLength(0);expect(h.store.confirmed.alternativeMenus.ellipse[0]).toBe("stroke-link");
    expect(draft.dirty).toBe(true);expect(draft.saving).toBe(false);h.modal.forceClose();
  }
});

test("confirmed layout and reset writes finish after close without rebuilding detached controls",async()=>{
  for(const reset of [false,true]){
    const h=await harness({panSpeed:2},"alternative"),draft=h.modal.drafts.get("alternativeMenus.ellipse"),gate=deferred(),started=deferred();
    h.button(draft.host,"Очистить слот").emit("click");h.setWrite(()=>{started.resolve();return gate.promise;});
    let saving;if(reset){h.modal.confirmReset();saving=h.click(h.modal.prompt,"Сбросить");}else saving=h.modal.applyDraft("alternativeMenus.ellipse");
    await started.promise;h.modal.forceClose();for(const item of h.modal.drafts.values())item.render=()=>{throw new Error("closed modal rendered");};
    gate.resolve();await saving;expect(h.writes).toHaveLength(1);expect(h.store.confirmed.alternativeMenus.ellipse[0]).toBe(reset?"stroke-link":null);
    expect(h.plugin.settingsInputGates.size).toBe(0);expect(h.store.listeners.size).toBe(0);expect(h.modal.contentEl.children).toHaveLength(0);
  }
});

test("read-only refresh cancels captured input and restores its confirmed value",async()=>{
  const h=await harness(),entry=h.modal.controls.get("panSpeed"),input=entry.input;
  input.emit("pointerdown",{pointerId:9});input.value="2";input.emit("input");h.store.readOnly=true;h.modal.refresh();
  expect(input.hasPointerCapture(9)).toBe(false);expect(input.value).toBe("1");expect(entry.editing).toBe(false);expect(input.disabled).toBe(true);
  input.emit("pointerup",{pointerId:9});input.emit("change");expect(h.writes).toHaveLength(0);h.modal.forceClose();
});

test("dirty close prompts trap focus, cancel restores focus and discard releases input gates and listeners",async()=>{
  const h=await harness({},"alternative"),draft=h.modal.drafts.get("alternativeMenus.ellipse");h.button(draft.host,"Очистить слот").emit("click");
  const focused=h.modal.navButtons[3];focused.focus();h.modal.close();expect(h.modal.prompt).toBeTruthy();expect(h.modal.work.closest(".graphite-settings-body").inert).toBe(true);expect(h.plugin.settingsInputGates.has(h.doc)).toBe(true);
  const buttons=h.modal.prompt.querySelectorAll("button");buttons.at(-1).focus();h.win.emit("keydown",{key:"Tab"});expect(h.doc.activeElement).toBe(buttons[0]);
  h.button(h.modal.prompt,"Вернуться").emit("click");expect(h.doc.activeElement).toBe(focused);expect(h.modal.work.closest(".graphite-settings-body").inert).toBe(false);
  h.modal.close();h.button(h.modal.prompt,"Отбросить").emit("click");expect(h.modal.closed).toBe(true);expect(h.plugin.settingsInputGates.size).toBe(0);expect(h.win.listeners.get("keydown").size).toBe(0);expect(h.store.listeners.size).toBe(0);expect(h.writes).toHaveLength(0);
});

test("read-only layout assignment and resets do not modify preferences or drafts",async()=>{
  const h=await harness({},"alternative"),draft=h.modal.drafts.get("alternativeMenus.ellipse"),before=clone(draft.value);h.store.readOnly=true;h.modal.refresh();
   const picker=draft.editor.picker;picker.onChange("text-color");h.button(draft.host,"Очистить слот").emit("click");expect(draft.value).toEqual(before);expect(picker.button.disabled).toBe(true);expect(await h.modal.commit({panSpeed:2})).toBe(false);expect(h.writes).toHaveLength(0);h.modal.forceClose();
});

test("search opens the matching category and focuses the real control without replacing the shell",async()=>{
  const h=await harness(),nav=h.modal.nav;h.modal.search.value="чувствительность линий";h.modal.search.emit("input");h.modal.results.querySelector("button").emit("click");
  expect(h.modal.category).toBe("ergonomics");expect(h.doc.activeElement).toBe(h.modal.controls.get("lineSensitivity").input);expect(h.modal.nav).toBe(nav);expect(h.modal.search.value).toBe("чувствительность линий");h.modal.forceClose();
});

test("Escape gives an active child surface priority over closing the settings modal",async()=>{
  const h=await harness();let child=true;
  h.modal.piePanel={smoothingPanel:{keyDown:event=>{expect(event.code).toBe("Escape");if(!child)return false;child=false;return true;}},onClose(){}};
  h.win.emit("keydown",{key:"Escape",code:"Escape"});expect(h.modal.closed).not.toBe(true);h.win.emit("keydown",{key:"Escape",code:"Escape"});expect(h.modal.closed).toBe(true);
});

test("appearance is available without an active drawing and keeps document controls unavailable",async()=>{
  const h=await harness({},"appearance");expect(h.modal.category).toBe("appearance");expect(h.modal.panels.get("appearance").textContent).not.toBe("error");
  expect(()=>h.modal.refreshPaper()).not.toThrow();expect(h.button(h.modal.panels.get("appearance"),"Текущий: сетка")).toBeUndefined();h.modal.forceClose();
});

test("base pen defaults edit the shared Pie settings, preserve other pen fields, and support reset, failure and read-only",async()=>{
  const h=await appearanceHarness({penSettings:{smoothing:20,width:4,color:"#112233",penType:"handwriting"}}),m=h.modal;
  for(const [path,value]of [["penDefaults.smoothing",65],["penDefaults.width",3.25]]){
    const entry=m.controls.get(path);expect(entry.row.closest("section").dataset.group).toBe("base-ink");
    entry.number.value=String(value);entry.number.emit("input");entry.number.emit("keydown",{key:"Enter"});await h.flush();expect(get(h.store.confirmed,path)).toBe(value);
  }
  expect(h.disk().penSettings).toEqual({smoothing:65,width:3.25,color:"#112233",penType:"handwriting"});
  await h.store.update({"penSettings.width":5});expect(m.controls.get("penDefaults.width").number.value).toBe("3.25");
  m.search.value="Сглаживание по умолчанию";m.search.emit("input");m.results.querySelector("button").emit("click");expect(h.doc.activeElement).toBe(m.controls.get("penDefaults.smoothing").input);
  m.controls.get("penDefaults.smoothing").reset.extraSettingsEl.emit("click");await h.flush();expect(h.store.confirmed.penSettings.smoothing).toBe(50);
  h.setWrite(async()=>{throw new Error("offline");});const width=m.controls.get("penDefaults.width");width.number.value="6";width.number.emit("input");width.number.emit("blur");await h.flush();
  expect(h.store.confirmed.penSettings.width).toBe(5);expect(h.store.confirmed.penDefaults.width).toBe(3.25);expect(m.failed.get("penDefaults.width")).toBe(6);
  h.setWrite(null);await m.retryChanges();await m.resetCategory("appearance");expect(h.store.confirmed.penSettings).toEqual({smoothing:50,width:2,color:"#112233",penType:"handwriting"});
  h.store.readOnly=true;m.refresh();expect(width.number.disabled).toBe(true);expect(width.input.disabled).toBe(true);const count=h.writes.length;width.reset.extraSettingsEl.emit("click");expect(h.writes).toHaveLength(count);m.forceClose();
});

test("ink previews share live base smoothing and width, cancel locally, and close without retained frames",async()=>{
  const h=await appearanceHarness(),m=h.modal,base=m.inkPreviews.find(p=>p.kind==="base-ink"),quick=m.inkPreviews.find(p=>p.kind==="quick-highlight"),accent=m.inkPreviews.find(p=>p.kind==="accent-ink");
  const frame=()=>{const pending=[...h.frames.values()];h.frames.clear();for(const fn of pending)fn();};
  expect(base.svg.getAttribute("data-smoothing")).toBe("50");expect(base.svg.getAttribute("data-width")).toBe("2");expect(quick.svg.getAttribute("data-width")).toBe("3.5");
  const original=base.paths[0].getAttribute("d"),entry=m.controls.get("penDefaults.smoothing"),input=entry.input;
  input.emit("pointerdown",{pointerId:8});input.value="0";input.emit("input");frame();
  expect(base.paths[0].getAttribute("d")).not.toBe(original);expect(accent.svg.getAttribute("data-smoothing")).toBe("0");expect(h.store.confirmed.penDefaults.smoothing).toBe(50);expect(h.writes).toHaveLength(0);
  input.emit("pointercancel",{pointerId:8});expect(base.paths[0].getAttribute("d")).toBe(original);expect(m.preferencePreviews.size).toBe(0);
  const width=m.controls.get("penDefaults.width");width.number.value="4";width.number.emit("input");frame();expect(quick.svg.getAttribute("data-width")).toBe("7");
  width.number.emit("keydown",{key:"Enter"});await h.flush();expect(h.store.confirmed.penDefaults.width).toBe(4);expect(accent.svg.getAttribute("data-width")).toBe("4");
  m.previewPreference("appearance.accentInk","#123456");expect(h.frames.size).toBeGreaterThan(0);m.forceClose();expect(h.frames.size).toBe(0);expect(m.preferencePreviews.size).toBe(0);
});

test("color drag paints its preview in the picker frame without invalidating modal-wide Pie variables",async()=>{
  const h=await appearanceHarness(),m=h.modal,color=m.controls.get("appearance.pie.main.cursor").component;
  color.open();const picker=color.picker,frame=()=>{const pending=[...h.frames.values()];h.frames.clear();for(const fn of pending)fn();};frame();
  const inherited=m.modalEl.style["--graphite-pie-main-cursor"],dot=m.appearancePreview.svg.querySelector(".graphite-pie-pointer-dot"),original=dot.style.fill;
  picker.press={kind:"hue"};picker.preview("#112233");picker.preview("#445566");expect(h.frames.size).toBe(1);frame();picker.press=null;
  expect(dot.style.fill).toBe("#445566");expect(m.modalEl.style["--graphite-pie-main-cursor"]).toBe(inherited);
  expect(h.frames.size).toBe(0);expect(h.writes).toHaveLength(0);expect((m.modalEl.className||"").split(" ")).toContain("graphite-settings-live-preview");
  picker.cancel();expect(dot.style.fill).toBe(original);expect((m.modalEl.className||"").split(" ")).not.toContain("graphite-settings-live-preview");
  m.selectPieColors("alternative");expect(m.appearancePages.main.inert).toBe(true);expect(m.appearancePages.main.getAttribute("aria-hidden")).toBe("true");expect(m.appearancePages.alternative.inert).toBe(false);
  m.forceClose();expect(h.frames.size).toBe(0);
});

test("separator changes reveal the new color outwards and retire effects on drag, reduced motion and close",async()=>{
  const h=await appearanceHarness(),m=h.modal,preview=m.appearancePreview,effects=[];
  for(const page of preview.renderer.pages.values())for(const petal of page.petals.values()){
    petal.divider.animate=function(){throw new Error("Animate the old-color cover, not the shared divider");};
  }
  const create=h.doc.createElementNS;h.doc.createElementNS=(ns,tag)=>{const node=create(ns,tag);node.animate=(frames,options)=>{const effect={node,frames,options,cancelled:false,cancel(){this.cancelled=true;}};effects.push(effect);return effect;};return node;};
  await h.store.update({"appearance.pie.main.separator":"#112233"});
  expect(effects).toHaveLength(preview.renderer.sectors("tools").length);
  for(const effect of effects){expect(effect.frames[0].strokeDashoffset).toBe(1);expect(effect.frames.at(-1).strokeDashoffset).toBe(0);expect(effect.options.duration).toBe(320);expect(effect.node.getAttribute("pathLength")).toBe("1");expect(effect.node.style.stroke).toBe("#112233");}
  for(const petal of preview.renderer.pages.get("settings").petals.values())expect(petal.divider.style.stroke).toBe("#112233");
  m.previewPreference("appearance.pie.main.separator","#445566",{immediate:true});
  expect(effects.every(effect=>effect.cancelled&&!effect.node.parentNode)).toBe(true);const before=effects.length;
  m.previewPreference("appearance.pie.main.separator",undefined);expect(effects).toHaveLength(before);await h.flush();
  const control=m.controls.get("appearance.pie.main.separator").component;control.open();const picker=control.picker;
  picker.press={kind:"hue"};picker.preview("#abcdef");for(const fn of h.frames.values())fn();h.frames.clear();picker.press=null;
  expect(effects).toHaveLength(before);picker.commit("#abcdef");await h.flush();
  expect(effects.length).toBeGreaterThan(before);expect(effects.at(-1).node.style.stroke).toBe("#abcdef");control.close(false);
  await h.store.update({"appearance.pie.main.separator":"#778899"});expect(effects.length).toBeGreaterThan(before);
  await h.store.update({animations:false});expect(effects.every(effect=>effect.cancelled&&!effect.node.parentNode)).toBe(true);const reduced=effects.length;
  await h.store.update({"appearance.pie.main.separator":"#8899aa"});expect(effects).toHaveLength(reduced);
  await h.store.update({animations:true});await h.store.update({"appearance.pie.main.separator":"#aabbcc"});expect(effects.length).toBeGreaterThan(reduced);
  m.forceClose();expect(effects.every(effect=>effect.cancelled&&!effect.node.parentNode)).toBe(true);expect(h.frames.size).toBe(0);
});

test("each alternative Pie color detaches even for the same color and relinking forgets its override",async()=>{
  const h=await appearanceHarness({appearance:{pie:{main:{selection:"#112233",separator:"#224466",cursor:"#335577"}}}}),m=h.modal;
  expect(m.appearancePage).toBe("main");m.appearanceMode.toggleEl.emit("click");expect(m.appearancePage).toBe("alternative");expect(h.writes).toHaveLength(0);
  const selection=m.controls.get("appearance.pie.alternative.selection").component,cursor=m.controls.get("appearance.pie.alternative.cursor").component;
  expect(selection.link.getAttribute("aria-pressed")).toBe("true");selection.open();selection.picker.commit("#112233");await h.flush();
  expect(h.store.confirmed.appearance.pie.alternative).toEqual({selection:"#112233",separator:null,cursor:null});expect(selection.link.getAttribute("aria-pressed")).toBe("false");selection.close();
  await cursor.toggleLink();await h.flush();expect(h.store.confirmed.appearance.pie.alternative.cursor).toBe("#335577");
  selection.toggleLink();await h.flush();await h.store.update({"appearance.pie.main.selection":"#aabbcc"});expect(selection.current()).toBe("#aabbcc");
  selection.toggleLink();await h.flush();expect(h.store.confirmed.appearance.pie.alternative.selection).toBe("#aabbcc");expect(h.store.confirmed.appearance.pie.alternative.cursor).toBe("#335577");
  selection.open();selection.picker.action("reset");await h.flush();expect(h.store.confirmed.appearance.pie.alternative.selection).toBeNull();
  m.selectCategory("controls");m.search.value="appearance.pie.alternative.separator";m.search.emit("input");m.results.querySelector("button").emit("click");
  expect(m.appearancePage).toBe("alternative");expect(m.appearancePreview.element.getAttribute("data-section")).toBe("settings");expect(h.doc.activeElement).toBe(m.controls.get("appearance.pie.alternative.separator").input);
  m.forceClose();expect(h.frames.size).toBe(0);
});

test("real Pie and sandbox page switches reveal prepared colors and retire interrupted or disabled effects",async()=>{
  const h=await appearanceHarness(),{PressurePieMenu}=require("../src/pie-menu"),effects=[],create=h.doc.createElementNS;
  h.doc.createElementNS=(ns,tag)=>{const node=create(ns,tag);node.animate=(frames,options)=>{const effect={node,frames,options,cancelled:false,cancel(){this.cancelled=true;}};effects.push(effect);return effect;};return node;};
  const appearance={pie:{main:{separator:"#cc2222",selection:"#bb3311"},alternative:{separator:"#2288dd",selection:"#3366aa"}}};
  for(const kind of ["canvas","sandbox"]){
    const host=h.doc.createElement("div"),pie=new PressurePieMenu(host,{overlayHost:host,motionQuery:h.modal.motionQuery,appearance});
    pie.arm({clientX:300,clientY:300,pointerType:"mouse",pointerId:1});pie.openMenu();
    pie.position={x:300,y:230};pie.setActiveSector(pie.hitTest(pie.position));
    for(const section of ["settings","tools","settings"]){
      pie.toggleSection();const page=pie.pages.get(section),wipes=page.element.querySelectorAll(".graphite-pie-separator-color-wipe"),color=section==="settings"?"#2288dd":"#cc2222";
      expect(wipes,kind).toHaveLength(pie.sectors().length);
      for(const [i,wipe]of wipes.entries()){const effect=effects.find(x=>x.node===wipe);expect(effect.options.duration).toBe(320);expect(effect.options.delay).toBe(i*46);expect(effect.frames[0].strokeDashoffset).toBe(1);expect(wipe.style.stroke).toBe(color);}
      const tweens=[...pie.colors.tweens];expect(tweens.length).toBeGreaterThanOrEqual(3);
      pie.refreshPenSettings();expect([...pie.colors.tweens]).toEqual(tweens);
      const outgoing=pie.pages.get(section==="settings"?"tools":"settings");expect(outgoing.element.querySelectorAll(".graphite-pie-separator-color-wipe")).toHaveLength(0);
    }
    h.modal.motionQuery.setEnabled(false);expect(pie.colors.wipes.size).toBe(0);expect(pie.colors.tweens.size).toBe(0);
    pie.toggleSection();expect(pie.layer.querySelectorAll(".graphite-pie-separator-color-wipe")).toHaveLength(0);
    h.modal.motionQuery.setEnabled(true);pie.toggleSection();expect(pie.colors.wipes.size).toBeGreaterThan(0);
    pie.cancel();expect(pie.colors.wipes.size).toBe(0);expect(pie.colors.tweens.size).toBe(0);
    pie.destroy();expect(effects.filter(x=>x.node.className?.includes("separator-color-wipe")).every(x=>x.cancelled&&!x.node.parentNode)).toBe(true);
  }
  h.modal.forceClose();expect(h.frames.size).toBe(0);
});

test("appearance preview rebuilds six/eight-sector artwork after Apply, external updates and failed writes",async()=>{
  const h=await appearanceHarness(),m=h.modal;m.selectPieColors("alternative");
  const initial=m.appearancePreview;m.selectCategory("pie");const draft=m.drafts.get("pieLayout");
  h.button(draft.host,"8 секторов").emit("click");expect(await m.applyDraft("pieLayout")).toBe(true);
  expect(m.appearancePreview).not.toBe(initial);expect(initial.element.parentNode).toBeNull();expect(m.disposables).not.toContain(initial);
  m.selectCategory("appearance");
  for(const count of [6,8,6]){
    const previous=m.appearancePreview;await h.store.update({"pieLayout.count":count});
    expect(m.appearancePreview.slots).toHaveLength(count);expect(m.appearancePreview.renderer.section).toBe("settings");
    expect(m.appearancePreview.element.inert).toBe(true);expect(m.appearancePreview.element.getAttribute("aria-hidden")).toBe("true");
    expect(m.appearancePreview.svg.querySelectorAll(".graphite-pie-pointer-dot")).toHaveLength(1);
    expect(previous.element.parentNode).toBeNull();expect(m.disposables).not.toContain(previous);
    expect(m.disposables.filter(x=>x===m.appearancePreview)).toHaveLength(1);
  }
  h.setWrite(async()=>{throw Error("offline");});expect(await m.commit({"pieLayout.count":8})).toBe(false);
  expect(m.appearancePreview.slots).toHaveLength(6);expect(h.store.confirmed.pieLayout.count).toBe(6);
  m.forceClose();expect(h.frames.size).toBe(0);expect(m.motionQuery.listeners.size).toBe(0);
});

test("settings color editor uses the real fallback, traps focus, cancels drafts and retires listeners on every close path",async()=>{
  const h=await appearanceHarness(),m=h.modal,color=m.controls.get("appearance.pie.main.cursor").component;
  m.selectCategory("controls");m.selectCategory("appearance");
  const listeners=target=>[...target.listeners.values()].reduce((sum,set)=>sum+set.size,0),docCount=listeners(h.doc),winCount=listeners(h.win);
  color.open();let picker=color.picker;expect(picker.value).toBe("#4488cc");expect(picker.element.getAttribute("aria-modal")).toBe("true");expect(m.contentEl.inert).toBe(true);
  expect(color.keyDown({key:" ",code:"Space",target:picker.switch})).toBe(false);expect(color.picker).toBe(picker);
  picker.resetButton.focus();h.win.emit("keydown",{key:"Tab",target:picker.resetButton});expect(h.doc.activeElement.getAttribute("aria-label")).toBe("Закрыть редактор цвета");
  picker.preview("#123456");h.win.emit("keydown",{key:"Escape",target:picker.switch});expect(color.picker).toBe(picker);expect(picker.draft).toBeUndefined();expect(h.writes).toHaveLength(0);
  h.win.emit("keydown",{key:"Escape",target:picker.switch});expect(color.picker).toBeNull();expect(m.contentEl.inert).toBe(false);expect(h.doc.activeElement).toBe(color.button);expect(m.closed).not.toBe(true);
  for(const close of [()=>m.selectCategory("controls"),()=>h.win.emit("blur"),()=>{h.store.readOnly=true;m.refresh();}]){
    m.selectCategory("appearance");color.open();close();expect(color.picker).toBeNull();expect(m.contentEl.inert).toBe(false);expect(m.overlays.active).toBe(false);expect(h.frames.size).toBe(0);expect(listeners(h.doc)).toBe(docCount);expect(listeners(h.win)).toBe(winCount);h.store.readOnly=false;m.refresh();
  }
  m.selectCategory("appearance");color.open();h.win.innerWidth=700;h.win.emit("resize");expect(color.picker.session.viewport.right).toBe(700);m.forceClose();expect(h.frames.size).toBe(0);expect(listeners(h.doc)).toBe(0);expect(listeners(h.win)).toBe(0);
});

test("color writes stay retryable through failures and finish safely after their editor is closed",async()=>{
  const h=await appearanceHarness(),m=h.modal,color=m.controls.get("appearance.accentInk").component;
  color.open();color.picker.commit("#445566");await h.flush();expect(h.store.confirmed.appearance.accentInk).toBe("#445566");color.picker.action("reset");await h.flush();expect(h.store.confirmed.appearance.accentInk).toEqual({kind:"theme",role:"red"});
  h.setWrite(async()=>{throw new Error("offline");});color.picker.commit("#112233");await h.flush();expect(h.store.confirmed.appearance.accentInk).toEqual({kind:"theme",role:"red"});expect(m.failed.get("appearance.accentInk")).toBe("#112233");
  h.setWrite(null);await m.retryChanges();expect(h.disk().appearance.accentInk).toBe("#112233");
  const gate=deferred(),started=deferred();h.setWrite(()=>{started.resolve();return gate.promise;});color.picker.commit({kind:"theme",role:"blue"});await started.promise;m.forceClose();gate.resolve();await h.flush();
  expect(h.disk().appearance.accentInk).toEqual({kind:"theme",role:"blue"});expect(h.plugin.settingsInputGates.size).toBe(0);expect(h.frames.size).toBe(0);expect(h.store.listeners.size).toBe(0);
});

test("failed reset keeps the prompt and drafts, cancelling restores interaction and retry completes cleanly",async()=>{
  const h=await harness({panSpeed:2},"alternative"),draft=h.modal.drafts.get("alternativeMenus.ellipse");
  h.button(draft.host,"Очистить слот").emit("click");h.setWrite(async()=>{throw new Error("full");});h.modal.confirmReset();await h.click(h.modal.prompt,"Сбросить");
  expect(!!h.modal.prompt).toBe(true);expect(h.modal.work.closest(".graphite-settings-body").inert).toBe(true);expect(draft.dirty).toBe(true);expect(h.store.confirmed.panSpeed).toBe(2);
  await h.click(h.modal.prompt,"Отменить");expect(h.modal.prompt).toBeNull();expect(h.modal.work.closest(".graphite-settings-body").inert).toBe(false);expect(h.modal.overlayHost.inert).toBe(false);
  h.setWrite(null);h.modal.confirmReset();await h.click(h.modal.prompt,"Сбросить");expect(h.modal.prompt).toBeNull();expect(draft.dirty).toBe(false);expect(h.store.confirmed.panSpeed).toBe(1);h.modal.forceClose();
});

test("diagnostics respect dirty-close Apply, Discard, Back and failed persistence",async()=>{
  for(const action of ["Применить","Отбросить","Вернуться","failed"]){
    const h=await harness({},"alternative");h.modal.selectAlternative("wave");const draft=h.modal.drafts.get("alternativeMenus.wave");h.button(draft.host,"Очистить слот").emit("click");let calls=0;
    h.plugin.inputDiagnosticCommand=()=>calls++;h.modal.selectCategory("system");await h.click(h.modal.panels.get("system"),"Диагностика ввода (15 секунд)");
    if(action==="failed"){h.setWrite(async()=>{throw new Error("offline");});await h.click(h.modal.prompt,"Применить");expect(calls).toBe(0);expect(h.modal.closed).not.toBe(true);await h.click(h.modal.prompt,"Вернуться");}
    else await h.click(h.modal.prompt,action);
    if(action==="Вернуться"||action==="failed"){expect(h.modal.afterClose).toBeNull();expect(h.modal.work.closest(".graphite-settings-body").inert).toBe(false);h.modal.forceClose();expect(calls).toBe(0);}
    else{expect(h.modal.closed).toBe(true);expect(calls).toBe(1);expect(h.store.confirmed.alternativeMenus.wave[0]).toBe(action==="Применить"?null:"quick-highlight");}
  }
});

test("paper and field operations expose caught save failures and refuse stale target documents",async()=>{
  for(const category of ["appearance","vdb"]){
    const {GraphiteEngine}=require("../engine"),engine=new GraphiteEngine(),view={engine,ready:true,dirty:false,applyLoadedDocument(){},cancelPreviewWork(){},markDirty(){this.dirty=true;},async saveNow(){}};
    const h=await harness({},category,view),panel=h.modal.panels.get(category),label=category==="appearance"?"Текущий: свободное полотно":"Применить профиль и перестроить поля текущего рисунка";
    await h.click(panel,label);expect(h.modal.status.textContent.includes("ещё не сохранён")).toBe(true);expect(view.dirty).toBe(true);
    engine.document=new GraphiteEngine().document;const before=engine.serialize();await h.click(panel,label);expect(engine.serialize()).toBe(before);h.modal.forceClose();
  }
});

test("category icons share one moving indicator, respect live motion preferences and release observers",async()=>{
  const h=await harness(),{modal,win}=h;
  let disconnected=false;modal.navObserver={disconnect(){disconnected=true;}};
  modal.nav.getBoundingClientRect=()=>({top:10});
  modal.navButtons.forEach((button,index)=>{button.getBoundingClientRect=()=>({top:22+index*44,height:40});});
  const animations=[];modal.navIndicator.animate=(frames,options)=>{const animation={frames,options,cancelled:false,cancel(){this.cancelled=true;}};animations.push(animation);return animation;};
  modal.moveNavIndicator(true);modal.selectCategory("appearance");
  expect(modal.nav.querySelectorAll(".graphite-settings-nav-indicator")).toHaveLength(1);
  expect(modal.nav.querySelectorAll(".graphite-settings-nav-icon")).toHaveLength(modal.navButtons.length);
  expect(animations).toHaveLength(1);expect(animations[0].frames.map(frame=>frame.transform)).toEqual(["translateY(12px)","translateY(56px)"]);
  modal.refresh();modal.moveNavIndicator(true);expect(animations[0].cancelled).toBe(false);
  const media=new Events();media.matches=false;win.matchMedia=()=>media;modal.motionQuery.setWindow(win);
  media.matches=true;media.emit("change");expect(animations[0].cancelled).toBe(true);
  modal.selectCategory("controls");expect(animations).toHaveLength(1);
  media.matches=false;media.emit("change");modal.selectCategory("appearance");expect(animations).toHaveLength(2);
  await modal.commit({animations:false});expect(animations[1].cancelled).toBe(true);
  modal.forceClose();expect(disconnected).toBe(true);expect(media.listeners.get("change").size).toBe(0);expect(win.listeners.get("resize").size).toBe(0);
});

test("removed density stays legacy data, VDB visibility belongs to VDB and numeric reset follows the number",async()=>{
  const h=await harness({density:"compact"},"appearance");
  expect(h.modal.controls.has("density")).toBe(false);expect(h.modal.controls.has("showVdb")).toBe(false);
  h.modal.selectCategory("vdb");expect(h.modal.controls.get("showVdb").descriptor.category).toBe("vdb");
  expect(h.modal.navButtons.slice(-6).map(button=>button.textContent)).toEqual([
    'Поля и VDB','Дополнительно','Хранение и перенос','Гайды и начало работы','Сетевые настройки','О плагине'
  ]);
  h.modal.selectCategory('advanced');
  for(const key of ['nativeGraph','nativeBacklinks','nativeSearch','deferIntegrations','breadcrumbsCompatibility','isolatedMatchers'])expect(h.modal.controls.has(key)).toBe(true);
  await h.modal.commit({nativeSearch:false});expect(h.store.confirmed.nativeSearch).toBe(false);expect(h.store.confirmed.nativeGraph).toBe(true);
  h.modal.selectCategory("controls");const entry=h.modal.controls.get("zoomSpeed"),children=entry.number.parentNode.children;
  expect(children.indexOf(entry.reset.extraSettingsEl)).toBeGreaterThan(children.indexOf(entry.number));expect(entry.row.querySelector(".graphite-settings-unit")).toBeNull();
  await h.modal.commit({zoomSpeed:1.5});expect(h.store.confirmed.density).toBe("compact");h.modal.forceClose();
});
test("first run skips calibration in navigation and search points to the mode that enables it",async()=>{
  const h=await harness(),{modal,doc}=h;
  expect(modal.calibrationButton.hidden).toBe(true);
  modal.search.value="калибровка";modal.search.emit("input");
  const matches=modal.results.querySelectorAll("button");expect(matches).toHaveLength(1);
  matches[0].emit("click");expect(doc.activeElement).toBe(modal.controls.get("symbols.mode").input);
  modal.navButtons.find(button=>button.dataset.category==="ergonomics").focus();
  modal.nav.emit("keydown",{key:"ArrowDown"});expect(modal.category).toBe("system");
  modal.nav.emit("keydown",{key:"ArrowUp"});expect(modal.category).toBe("ergonomics");
  expect(modal.panels.has("calibration")).toBe(false);expect(h.writes).toHaveLength(0);modal.forceClose();
});
test("a mode change from another window closes calibration and preserves the saved samples",async()=>{
  const sample=require("../engine/symbol-templates").cleanSample(require("../default_templates.json").templates[0]);
  const h=await calibrationHarness({symbols:{samples:[sample]}}),{modal}=h;
  modal.calibrationButton.focus();modal.search.value="Запись символов";modal.search.emit("input");
  expect(modal.results.querySelector("button")).toBeTruthy();
  const external=clone(h.disk());external.symbols.mode="off";external.symbols.enabled=false;h.setDisk(external);await h.store.reload();
  expect(modal.calibrationButton.hidden).toBe(true);expect(modal.category).toBe("ergonomics");
  expect(h.doc.activeElement).toBe(modal.controls.get("symbols.mode").input);
  expect(modal.results.querySelector("button")).toBeNull();
  await modal.controls.get("symbols.mode").component.onChange("suggest");
  expect(modal.calibrationButton.hidden).toBe(false);modal.results.querySelector("button").emit("click");
  expect(modal.calibrationPage).toBe("recording");expect(h.store.confirmed.symbols.samples).toHaveLength(1);modal.forceClose();
});
test("removed controls leave search and formatting mode follows automatic formatting in Recognition",async()=>{
  const h=await calibrationHarness({showHints:false,angleSnap:false,symbols:{mode:"off"}}),modal=h.modal;
  expect(modal.category).toBe("ergonomics");expect(modal.panels.has("calibration")).toBe(false);
  modal.selectCategory("appearance");modal.selectCategory("ergonomics");
  expect(modal.controls.has("showHints")).toBe(false);expect(modal.controls.has("angleSnap")).toBe(false);
  const automatic=modal.controls.get("automaticFormatting"),mode=modal.controls.get("symbols.mode");
  expect(mode.row.parentNode).toBe(automatic.row.parentNode);expect(mode.row.parentNode.children.indexOf(mode.row)).toBe(mode.row.parentNode.children.indexOf(automatic.row)+1);
  expect(mode.shown).toBe("off");
  mode.component.onChange("auto");await h.store.io;expect(h.disk().symbols.enabled).toBe(true);
  expect(modal.calibrationButton.hidden).toBe(false);modal.selectCategory("calibration");
  expect(modal.calibrationPanels.parameters.contains(mode.row)).toBe(false);modal.selectCategory("ergonomics");
  mode.reset.extraSettingsEl.emit("click");await h.store.io;expect(h.disk().symbols).toMatchObject({mode:"off",enabled:false});
  expect(modal.calibrationButton.hidden).toBe(true);
  mode.component.onChange("suggest");await h.store.io;expect(h.store.confirmed.symbols).toMatchObject({mode:"suggest",enabled:true});
  for(const query of ["Подсказки на холсте","Выравнивание направлений","Режим символов"]){modal.search.value=query;modal.search.emit("input");expect(modal.results.querySelectorAll("button")).toHaveLength(0);}
  for(const [key,value]of [["rectanglePreset","soft"],["cornerPreset","strict"],["wavePreset","soft"]]){modal.controls.get(key).component.onChange(value);await h.store.io;expect(h.disk()[key]).toBe(value);}
  await modal.resetCategory("calibration");expect(h.store.confirmed.symbols.mode).toBe("suggest");await modal.resetCategory("ergonomics");expect(h.store.confirmed.symbols).toMatchObject({mode:"off",enabled:false});
  expect(h.store.confirmed).toMatchObject({showHints:false,angleSnap:false});modal.forceClose();
});
test("settings recording keeps initial calibration progress and personal goals out of the tab",async()=>{
  const {CORE_SYMBOLS,DEFAULT_TEMPLATES}=require("../engine/symbol-catalog");
  const {cleanSample}=require("../engine/symbol-templates");
  const complete=CORE_SYMBOLS.flatMap(symbol=>Array.from({length:7},()=>cleanSample(DEFAULT_TEMPLATES.templates.find(item=>item.symbol===symbol))));
  for(const samples of [[],complete]){
    const {modal}=await calibrationHarness({settingsVersion:2,symbols:{version:2,samples}});
    modal.selectCalibration("recording");
    const {recording}=modal.calibrationPanels;
    expect(recording.querySelector("progress")).toBeNull();
    expect(recording.textContent).not.toMatch(/Личная цель|Запишите 5|Шаг \d+ из|примеров ·/);
    expect(recording.textContent).toContain("Сохранить пример");
    expect(recording.textContent.includes("Завершить калибровку")).toBe(samples.length>0);
    modal.forceClose();
  }
});

test("category cards save independent symbol switches, trap child focus and refresh recorder requirements",async()=>{
  const h=await calibrationHarness(),modal=h.modal,categories=modal.symbolCategories,{SYMBOL_CATEGORIES}=require("../engine/symbol-catalog");
  expect(categories.cards.size).toBe(4);expect(modal.packHost.textContent).not.toContain("Дополнительные наборы");
  const {SYMBOL_PREVIEWS}=require("../src/settings/symbol-categories");expect(SYMBOL_PREVIEWS.core).toEqual(expect.arrayContaining(["{","}"]));
  for(const category of SYMBOL_CATEGORIES){const {card,toggle,configure}=categories.cards.get(category.id),examples=card.querySelector(".graphite-symbol-category-examples");expect(examples.children.map(item=>item.textContent)).toEqual(SYMBOL_PREVIEWS[category.id]);expect(examples.children.length).toBeLessThanOrEqual(4);expect(SYMBOL_PREVIEWS[category.id].every(symbol=>category.symbols.includes(symbol))).toBe(true);expect(toggle.button.getAttribute("role")).toBe("switch");expect(card.contains(configure)).toBe(true);expect(configure.className.split(" ")).toContain("mod-cta");}
  const math=categories.cards.get("math");math.toggle.button.emit("click");await h.store.io;expect(h.store.confirmed.symbols.packs).toEqual(["math"]);expect(modal.recorder.symbols).toContain("√");
  math.configure.emit("click");expect(categories.dialog.getAttribute("role")).toBe("dialog");expect(modal.contentEl.inert).toBe(true);expect(modal.overlays.active).toBe(true);
  expect(categories.closeButton.textContent).toBe("");expect(categories.closeButton.getAttribute("aria-label")).toBe("Закрыть категорию");expect(categories.closeButton.querySelector("svg")).toBeTruthy();
  const {SYMBOL_NAMES}=require("../src/settings/symbol-categories");expect(Object.keys(SYMBOL_NAMES).sort()).toEqual(require("../engine/symbol-catalog").ALL_SYMBOLS.slice().sort());
  for(const [symbol,toggle]of categories.symbolToggles){expect(toggle.button.textContent).toBe("");expect(toggle.button.parentNode.querySelector(".graphite-symbol-category-name").textContent).toBe(SYMBOL_NAMES[symbol]);}
  const root=categories.symbolToggles.get("√").button;root.emit("click");await h.store.io;expect(h.store.confirmed.symbols.disabledSymbols).toEqual(["√"]);expect(modal.recorder.symbols).not.toContain("√");
  const last=[...categories.symbolToggles.values()].at(-1).button;last.focus();const tab=h.win.emit("keydown",{key:"Tab",target:last});expect(tab.defaultPrevented).toBe(true);expect(h.doc.activeElement).toBe(categories.closeButton);
  modal.keyDown({key:"Escape",preventDefault(){},stopImmediatePropagation(){}});expect(categories.surface).toBeNull();expect(modal.closed).not.toBe(true);expect(modal.contentEl.inert).toBe(false);expect(h.doc.activeElement).toBe(math.configure);
  math.toggle.button.emit("click");await h.store.io;math.toggle.button.emit("click");await h.store.io;expect(h.store.confirmed.symbols.disabledSymbols).toEqual(["√"]);expect(modal.recorder.symbols).not.toContain("√");
  math.configure.emit("click");h.store.readOnly=true;modal.refresh();expect([...categories.symbolToggles.values()].every(toggle=>toggle.button.disabled)).toBe(true);root.emit("click");expect(h.store.confirmed.symbols.disabledSymbols).toEqual(["√"]);
  modal.selectCategory("controls");expect(categories.surface).toBeNull();expect(modal.contentEl.inert).toBe(false);h.store.readOnly=false;
  modal.selectCategory("calibration");math.configure.emit("click");modal.forceClose();expect(categories.surface).toBeNull();expect(categories.bindings).toHaveLength(0);expect(h.store.listeners.size).toBe(0);expect(h.plugin.settingsInputGates.size).toBe(0);expect(h.win.listeners.get("keydown").size).toBe(0);
});
test("failed symbol selection retries and category reset keeps recorded samples",async()=>{
  const sample=require("../engine/symbol-templates").cleanSample(require("../default_templates.json").templates[0]),h=await calibrationHarness({settingsVersion:2,symbols:{version:2,samples:[sample],debugSamples:[sample]}}),modal=h.modal,categories=modal.symbolCategories;
  h.setWrite(async()=>{throw Error("offline");});const core=categories.cards.get("core");core.configure.emit("click");categories.symbolToggles.get("★").button.emit("click");await h.store.io;await Promise.resolve();
  expect(modal.failed.get("symbols.disabledSymbols")).toEqual(["★"]);expect(h.store.confirmed.symbols.disabledSymbols).toEqual([]);expect(modal.recorder.symbols).toContain("★");
  h.setWrite(null);expect(await modal.retryChanges()).toBe(true);expect(h.store.confirmed.symbols.disabledSymbols).toEqual(["★"]);expect(modal.recorder.symbols).not.toContain("★");
  categories.close();core.toggle.button.emit("click");await h.store.io;expect(modal.recorder.symbols).toEqual([]);await modal.resetCategory("calibration");expect(h.store.confirmed.symbols).toMatchObject({disabledSymbols:[],disabledCategories:[],packs:[]});expect(h.store.confirmed.symbols.samples).toHaveLength(1);expect(h.store.confirmed.symbols.debugSamples).toHaveLength(1);modal.forceClose();
});
test("rapid symbol toggles compose against pending selections and settle to the last requested state",async()=>{
  const h=await calibrationHarness(),modal=h.modal,categories=modal.symbolCategories,gate=deferred();h.setWrite(()=>gate.promise);
  categories.cards.get("core").configure.emit("click");categories.symbolToggles.get("★").button.emit("click");categories.symbolToggles.get("◦").button.emit("click");
  expect(h.store.value.symbols.disabledSymbols).toEqual(["◦","★"]);expect(h.store.confirmed.symbols.disabledSymbols).toEqual([]);
  categories.symbolToggles.get("★").button.emit("click");expect(h.store.value.symbols.disabledSymbols).toEqual(["◦"]);gate.resolve();while(h.store.pending.length)await h.store.io;
  expect(h.disk().symbols.disabledSymbols).toEqual(["◦"]);expect(modal.recorder.symbols).toContain("★");expect(modal.recorder.symbols).not.toContain("◦");modal.forceClose();
});
test("category wheel scroll converts ordinary, horizontal, line and page deltas but leaves edges and zoom native",async()=>{
  const h=await calibrationHarness(),list=h.modal.symbolCategories.element;Object.assign(list,{clientWidth:400,scrollWidth:1200,scrollLeft:0});
  for(const [delta,left]of [[{deltaY:90},90],[{deltaX:70,deltaY:1},160],[{deltaY:2,deltaMode:1},192],[{deltaY:1,deltaMode:2},592],[{deltaY:-100},492]]){
    expect(list.emit("wheel",delta).defaultPrevented).toBe(true);expect(list.scrollLeft).toBe(left);
  }
  for(const modifier of ["ctrlKey","metaKey","altKey"]){expect(list.emit("wheel",{deltaY:60,[modifier]:true}).defaultPrevented).not.toBe(true);expect(list.scrollLeft).toBe(492);}
  list.scrollLeft=800;expect(list.emit("wheel",{deltaY:60}).defaultPrevented).not.toBe(true);
  list.scrollLeft=0;expect(list.emit("wheel",{deltaY:-60}).defaultPrevented).not.toBe(true);
  list.scrollWidth=400;expect(list.emit("wheel",{deltaY:60}).defaultPrevented).not.toBe(true);
  list.scrollWidth=1200;h.modal.selectCalibration("recording");expect(list.emit("wheel",{deltaY:60}).defaultPrevented).not.toBe(true);expect(list.scrollLeft).toBe(0);
  expect(h.writes).toHaveLength(0);h.modal.forceClose();
});
test("category background drag captures after threshold and never activates controls or writes settings",async()=>{
  const h=await calibrationHarness(),categories=h.modal.symbolCategories,list=categories.element,scroller=categories.scroller;
  Object.assign(list,{clientWidth:400,scrollWidth:1200,scrollLeft:0});let now=100;scroller.now=()=>now;
  const event={pointerType:"mouse",pointerId:21,button:0,buttons:1,isPrimary:true,clientX:200,clientY:20};
  for(const extra of [{pointerType:"pen"},{pointerType:"touch"},{button:2,buttons:2},{isPrimary:false},{buttons:33}]){list.emit("pointerdown",{...event,...extra});expect(scroller.press).toBeNull();}
  list.emit("pointerdown",{...event,target:categories.cards.get("core").configure});expect(scroller.press).toBeNull();
  list.emit("pointerdown",event);expect(list.hasPointerCapture(21)).toBe(false);
  h.doc.emit("pointermove",{...event,clientX:196});expect(list.scrollLeft).toBe(0);expect(list.hasPointerCapture(21)).toBe(false);
  h.doc.emit("pointermove",{...event,pointerId:22,clientX:100});expect(list.scrollLeft).toBe(0);
  h.doc.emit("pointermove",{...event,clientX:150});expect(list.scrollLeft).toBe(50);expect(list.hasPointerCapture(21)).toBe(true);expect(list.className).toContain("is-dragging");
  h.doc.emit("pointerup",{...event,buttons:0,clientX:110});expect(list.scrollLeft).toBe(90);expect(scroller.press).toBeNull();expect(list.hasPointerCapture(21)).toBe(false);
  expect(list.emit("click",{detail:1,pointerType:"mouse"}).defaultPrevented).toBe(true);expect(list.emit("click",{detail:0}).defaultPrevented).not.toBe(true);
  now+=501;expect(list.emit("click",{detail:1,pointerType:"mouse"}).defaultPrevented).not.toBe(true);
  list.emit("pointerdown",event);h.doc.emit("pointermove",{...event,clientX:201,clientY:40});expect(scroller.press).toBeNull();expect(list.scrollLeft).toBe(90);
  expect(h.writes).toHaveLength(0);expect(categories.surface).toBeUndefined();h.modal.forceClose();
});
test("category drag cancels on Escape, navigation, lost capture, blur, resize and close without leaking handlers",async()=>{
  const h=await calibrationHarness(),categories=h.modal.symbolCategories,list=categories.element,scroller=categories.scroller;
  Object.assign(list,{clientWidth:400,scrollWidth:1200,scrollLeft:0});const event={pointerType:"mouse",pointerId:9,button:0,buttons:1,isPrimary:true,clientX:200,clientY:20};
  for(const cancel of [()=>h.modal.keyDown({key:"Escape",preventDefault(){},stopImmediatePropagation(){}}),()=>list.releasePointerCapture(9),()=>h.doc.emit("pointercancel",event),()=>h.win.emit("blur"),()=>h.win.emit("resize"),()=>h.modal.selectCalibration("recording"),()=>h.modal.selectCategory("controls"),()=>categories.open(require("../engine/symbol-catalog").SYMBOL_CATEGORIES[0],categories.cards.get("core").configure)]){
    h.modal.selectCategory("calibration");h.modal.selectCalibration("parameters");list.emit("pointerdown",event);h.doc.emit("pointermove",{...event,clientX:160});expect(list.hasPointerCapture(9)).toBe(true);
    cancel();expect(scroller.press).toBeNull();expect(list.hasPointerCapture(9)).toBe(false);expect(list.className).not.toContain("is-dragging");expect(h.modal.closed).not.toBe(true);
    const left=list.scrollLeft;h.doc.emit("pointermove",{...event,clientX:100});expect(list.scrollLeft).toBe(left);categories.close(false);
  }
  h.modal.selectCalibration("parameters");list.emit("pointerdown",event);h.doc.emit("pointermove",{...event,clientX:160});h.modal.forceClose();
  expect(scroller.press).toBeNull();expect(scroller.listeners).toHaveLength(0);expect(list.hasPointerCapture(9)).toBe(false);
  for(const type of ["pointermove","pointerup","pointercancel","lostpointercapture"])expect(h.doc.listeners.get(type)?.size||0).toBe(0);
  expect(h.writes).toHaveLength(0);
});
function scrollClock(h) {
  let time=0,id=0;const frames=new Map();h.win.performance={now:()=>time};
  h.win.requestAnimationFrame=fn=>{frames.set(++id,fn);return id;};h.win.cancelAnimationFrame=id=>frames.delete(id);
  return {frames,step(dt=16){time+=dt;for(const [id,fn]of [...frames])if(frames.delete(id))fn(time);},settle(){for(let i=0;i<200&&frames.size;i++)this.step();expect(frames.size).toBe(0);}};
}
test("category wheel scroll moves smoothly, accumulates and reverses input, then settles without background frames",async()=>{
  const h=await calibrationHarness(),s=h.modal.symbolCategories.scroller,list=s.element,clock=scrollClock(h);Object.assign(list,{clientWidth:400,scrollWidth:1400,scrollLeft:0});
  let painted=0;Object.defineProperty(list,"scrollLeft",{get:()=>painted,set:value=>{painted=Math.round(value);}});
  list.emit("wheel",{deltaY:180});expect(list.scrollLeft).toBe(0);expect(clock.frames.size).toBe(1);
  clock.step();expect(list.scrollLeft).toBeGreaterThan(0);expect(list.scrollLeft).toBeLessThan(180);const first=list.scrollLeft;
  list.emit("wheel",{deltaY:120});expect(list.scrollLeft).toBe(first);expect(clock.frames.size).toBe(1);clock.settle();expect(list.scrollLeft).toBe(300);expect(s.motion).toBeNull();
  list.emit("wheel",{deltaY:160});clock.step();const forward=list.scrollLeft;list.emit("wheel",{deltaY:-300});clock.step();expect(list.scrollLeft).toBeLessThan(forward);clock.settle();expect(list.scrollLeft).toBe(160);
  list.emit("wheel",{deltaY:10000});clock.settle();expect(list.scrollLeft).toBe(1000);expect(list.emit("wheel",{deltaY:60}).defaultPrevented).not.toBe(true);expect(clock.frames.size).toBe(0);
  expect(h.writes).toHaveLength(0);h.modal.forceClose();
});
test("category drag coasts after release, slows to rest and stops immediately on a new press or cancellation",async()=>{
  const h=await calibrationHarness(),s=h.modal.symbolCategories.scroller,list=s.element,clock=scrollClock(h);Object.assign(list,{clientWidth:400,scrollWidth:2400,scrollLeft:0});
  const event={pointerType:"mouse",pointerId:3,button:0,buttons:1,isPrimary:true,clientX:300,clientY:20};
  const flick=()=>{list.emit("pointerdown",event);clock.step(24);h.doc.emit("pointermove",{...event,clientX:270});clock.step(24);h.doc.emit("pointermove",{...event,clientX:240});h.doc.emit("pointerup",{...event,buttons:0,clientX:240});};
  flick();expect(s.press).toBeNull();expect(list.hasPointerCapture(3)).toBe(false);expect(s.motion?.kind).toBe("inertia");const released=list.scrollLeft;
  clock.step();const firstDelta=list.scrollLeft-released;expect(firstDelta).toBeGreaterThan(0);const next=list.scrollLeft;clock.step();expect(list.scrollLeft-next).toBeLessThan(firstDelta);clock.settle();expect(list.scrollLeft).toBeGreaterThan(released);expect(list.scrollLeft).toBeLessThan(500);expect(s.motion).toBeNull();
  flick();clock.step();const stopped=list.scrollLeft;list.emit("pointerdown",{...event,target:h.modal.symbolCategories.cards.get("core").configure});expect(s.press).toBeNull();expect(s.motion).toBeNull();clock.step(100);expect(list.scrollLeft).toBe(stopped);
  for(const cancel of [()=>h.win.emit("blur"),()=>h.modal.keyDown({key:"Escape",preventDefault(){},stopImmediatePropagation(){}}),()=>h.modal.selectCategory("ergonomics"),()=>h.modal.selectCalibration("recording"),()=>h.win.emit("resize")]){
    h.modal.selectCategory("calibration");h.modal.selectCalibration("parameters");list.scrollLeft=0;flick();expect(s.motion?.kind).toBe("inertia");cancel();const left=list.scrollLeft;clock.step(80);expect(list.scrollLeft).toBe(left);expect(clock.frames.size).toBe(0);expect(s.motion).toBeNull();expect(h.modal.closed).not.toBe(true);
  }
  h.modal.selectCalibration("parameters");list.scrollLeft=1900;flick();clock.settle();expect(list.scrollLeft).toBeLessThanOrEqual(2000);expect(s.motion).toBeNull();
  expect(h.writes).toHaveLength(0);h.modal.forceClose();expect(clock.frames.size).toBe(0);
});
test("category scrolling respects reduced motion, held releases, focus and close cleanup",async()=>{
  const h=await calibrationHarness(),s=h.modal.symbolCategories.scroller,list=s.element,clock=scrollClock(h);Object.assign(list,{clientWidth:400,scrollWidth:1400,scrollLeft:0});
  list.emit("wheel",{deltaY:180});clock.step();h.modal.motionQuery.setEnabled(false);expect(list.scrollLeft).toBe(180);expect(s.motion).toBeNull();expect(clock.frames.size).toBe(0);
  list.emit("wheel",{deltaY:120});expect(list.scrollLeft).toBe(300);expect(clock.frames.size).toBe(0);
  const event={pointerType:"mouse",pointerId:4,button:0,buttons:1,isPrimary:true,clientX:200,clientY:20};
  const drag=()=>{list.emit("pointerdown",event);clock.step(24);h.doc.emit("pointermove",{...event,clientX:140});};
  drag();h.doc.emit("pointerup",{...event,buttons:0,clientX:140});expect(s.motion).toBeNull();
  h.modal.motionQuery.setEnabled(true);drag();clock.step(160);h.doc.emit("pointerup",{...event,buttons:0,clientX:140});expect(s.motion).toBeNull();
  for(const type of ["keydown","focusin"]){list.emit("wheel",{deltaY:120});clock.step();const left=list.scrollLeft;list.emit(type,{key:"Tab"});clock.step(100);expect(list.scrollLeft).toBe(left);expect(s.motion).toBeNull();}
  list.emit("wheel",{deltaY:120});expect(clock.frames.size).toBe(1);h.modal.forceClose();expect(clock.frames.size).toBe(0);expect(s.raf).toBeNull();expect(s.listeners).toHaveLength(0);expect(h.writes).toHaveLength(0);
});

test("Pie editor leads the controls, switches pages locally and keeps runtime sector artwork",async()=>{
  const h=await harness({},"pie"),{modal}=h,draft=modal.drafts.get("pieLayout"),panel=modal.panels.get("pie");
  expect(panel.children.indexOf(draft.host)).toBeLessThan(panel.children.indexOf(panel.querySelector(".graphite-settings-pie-grid")));
  expect(draft.preview.slots).toHaveLength(6);expect(draft.preview.contents.every(content=>content.querySelector(".graphite-pie-icon"))).toBe(true);
  const {PressurePieMenu}=require("../src/pie-menu"),sectors=require("../src/pie-layout").layoutSectors(draft.value,"tools");
  const renderer={doc:h.doc,setIcon:()=>{},holeId:"runtime-parity",menuDefs:h.doc.createElementNS("svg","defs"),
    getPenSettings:()=>require("../src/pen-settings").PEN_DEFAULTS,getPenId:()=>"primary-pen",sectors:()=>sectors,refreshPage:PressurePieMenu.prototype.refreshPage};
  const runtime=PressurePieMenu.prototype.buildPage.call(renderer,"tools");
  expect(draft.preview.slots.map(slot=>slot.querySelector("path").getAttribute("d"))).toEqual([...runtime.sectorEls.values()].map(slot=>slot.querySelector("path").getAttribute("d")));
  expect(draft.host.querySelectorAll("select")).toHaveLength(0);expect(draft.editor.count.buttons).toHaveLength(2);
  draft.host.querySelector(".checkbox-container").emit("click");expect(draft.page).toBe("settings");expect(draft.dirty).toBe(false);expect(h.writes).toHaveLength(0);
  expect(draft.host.querySelector(".graphite-layout-commit").querySelectorAll("button").map(button=>button.textContent)).toEqual(["Отменить","Применить"]);
  draft.preview.slots[0].focus();draft.preview.slots[0].emit("keydown",{key:"ArrowRight"});expect(draft.slot).toBe(1);expect(h.doc.activeElement).toBe(draft.preview.slots[1]);
  modal.forceClose();
});

test("both Pie pages offer the complete action list and persist mixed assignments independently",async()=>{
  const h=await harness({},"pie"),draft=h.modal.drafts.get("pieLayout"),actions=Object.keys(require("../src/pie-layout").PIE_ACTIONS);
  for(const [page,id]of [["tools","width"],["settings","scissors"]]){
    if(draft.page!==page)draft.host.querySelector(".checkbox-container").emit("click");
    const picker=draft.editor.picker;
    expect(picker.options.map(option=>option.value)).toEqual(["",...actions]);picker.onChange(id);
    expect(draft.value.profiles[6][page][0]).toBe(id);expect(draft.preview.slots[0].getAttribute("aria-label")).toContain(id==="width"?"Ширина":"Ножницы");
  }
  expect(h.writes).toHaveLength(0);expect(await h.modal.applyDraft("pieLayout")).toBe(true);
  expect(h.store.confirmed.pieLayout.profiles[6].tools[0]).toBe("width");expect(h.store.confirmed.pieLayout.profiles[6].settings[0]).toBe("scissors");h.modal.forceClose();
});

test("layout drag exchanges only a confirmed drop and alternative previews never invoke action factories",async()=>{
  const h=await harness(),actions=h.plugin.alternativeActions.tools;
  for(const [id,tool]of actions)actions.set(id,{...tool,run(){throw Error("preview dispatched an action");},labelFor(){throw Error("preview used live labels");},createControl(){throw Error("preview created a live scope");}});
  h.modal.selectCategory("alternative");
  for(const primitive of ["ellipse","wave","rectangle"]){h.modal.selectAlternative(primitive);const draft=h.modal.drafts.get(`alternativeMenus.${primitive}`);
    expect(draft.preview.slots).toHaveLength(3);expect(draft.host.querySelector(".graphite-layout-sample").querySelector("text").textContent).toBe("Graphite");
    expect(draft.host.querySelector(".graphite-layout-sample-shape").tagName).toBe(primitive==="ellipse"?"ELLIPSE":primitive==="wave"?"PATH":"RECT");
  }
  h.modal.selectAlternative("ellipse");const draft=h.modal.drafts.get("alternativeMenus.ellipse"),before=clone(draft.value);
  const drag=(cancel=false)=>{const slots=draft.preview.slots;h.doc.elementFromPoint=()=>slots[1];slots[0].emit("pointerdown",{pointerId:1,button:0,clientX:0,clientY:0});if(cancel)slots[0].emit("pointercancel",{pointerId:1});slots[0].emit("pointerup",{pointerId:1,clientX:0,clientY:60});};
  drag(true);expect(draft.value).toEqual(before);
  for(const cancel of [()=>h.win.emit("blur"),()=>h.modal.keyDown({key:"Escape",preventDefault(){},stopImmediatePropagation(){}}),()=>h.modal.selectCategory("controls"),()=>h.modal.selectAlternative("wave"),()=>{h.store.readOnly=true;h.modal.refresh();}]){
    h.modal.selectCategory("alternative");h.modal.selectAlternative("ellipse");const slot=draft.preview.slots[0];slot.emit("pointerdown",{pointerId:8,button:0,clientX:0,clientY:0});expect(slot.hasPointerCapture(8)).toBe(true);
    cancel();expect(slot.hasPointerCapture(8)).toBe(false);expect(draft.drag).toBeNull();expect(h.modal.closed).not.toBe(true);slot.emit("pointerup",{pointerId:8,clientX:0,clientY:60});expect(draft.value).toEqual(before);h.store.readOnly=false;
  }
  h.modal.selectCategory("alternative");h.modal.selectAlternative("ellipse");drag();expect(draft.value).toEqual([before[1],before[0],before[2]]);expect(draft.dirty).toBe(true);expect(h.writes).toHaveLength(0);
  h.modal.selectAlternative("wave");
  const wave=h.modal.drafts.get("alternativeMenus.wave"),control=wave.preview.contents[2];expect(control.className).toContain("graphite-width-control");
  const slot=wave.preview.slots[0];slot.emit("pointerdown",{pointerId:9,button:0,clientX:0,clientY:0});h.modal.forceClose();expect(slot.hasPointerCapture(9)).toBe(false);expect(control.parentNode).toBeNull();
});

test("layout previews keep their DOM and focused slot through selection, assignment and cancellation",async()=>{
  for(const category of ["pie","alternative"]){
    const h=await harness({},category),path=category==="pie"?"pieLayout":"alternativeMenus.ellipse",draft=h.modal.drafts.get(path),preview=draft.preview,slots=preview.slots.slice();
    slots[1].focus();slots[1].emit("keydown",{key:" "});expect(draft.preview.slots.every((slot,i)=>slot===slots[i])).toBe(true);
    draft.editor.picker.onChange(category==="pie"?"width":"text-color");
    expect(draft.preview===preview).toBe(true);expect(draft.preview.slots[0]===slots[0]).toBe(true);expect(h.doc.activeElement===draft.preview.slots[1]).toBe(true);expect(draft.slot).toBe(1);
    h.button(draft.host,"Отменить").emit("click");expect(draft.preview===preview).toBe(true);expect(h.doc.activeElement===draft.preview.slots[1]).toBe(true);expect(draft.dirty).toBe(false);h.modal.forceClose();
  }
});

test("layout drag respects its threshold, pointer ownership, invalid drops and compatibility clicks",async()=>{
  for(const category of ["pie","alternative"]){
    const h=await harness({},category),draft=h.modal.drafts.get(category==="pie"?"pieLayout":"alternativeMenus.ellipse"),drag=draft.editor.drag,slots=draft.preview.slots,before=clone(draft.value);
    const event={pointerId:1,pointerType:"pen",button:0,buttons:1,isPrimary:true,clientX:0,clientY:0};h.doc.elementFromPoint=()=>slots[1];
    slots[0].emit("pointerdown",event);slots[0].emit("pointermove",{...event,clientX:5.9});expect(drag.ghost==null).toBe(true);expect(draft.value).toEqual(before);
    slots[0].emit("pointermove",{...event,clientX:6});expect(drag.ghost.parentNode).toBe(h.modal.overlayHost);expect(drag.ghost.getAttribute("aria-hidden")).toBe("true");expect(drag.ghost.textContent).toBe("");expect(drag.ghost.querySelector("svg").querySelector("path")).toBeTruthy();expect(draft.value).toEqual(before);
    slots[2].emit("pointerdown",{...event,pointerId:2});slots[2].emit("pointerup",{...event,pointerId:2,clientX:60});expect(draft.drag.id).toBe(1);expect(draft.value).toEqual(before);
    slots[0].emit("pointerup",{...event,clientX:60});expect(draft.dirty).toBe(true);expect(draft.slot).toBe(1);expect(slots[0].hasPointerCapture(1)).toBe(false);expect(drag.ghost).toBeNull();
    const compatibility=slots[0].emit("click",{pointerType:"pen",detail:1});expect(compatibility.defaultPrevented).toBe(true);expect(draft.slot).toBe(1);expect(h.writes).toHaveLength(0);
    h.button(draft.host,"Отменить").emit("click");h.doc.elementFromPoint=()=>null;slots[0].emit("pointerdown",event);slots[0].emit("pointerup",{...event,clientX:60});expect(draft.value).toEqual(before);expect(draft.drag).toBeNull();
    for(const type of ["lostpointercapture","pointercancel"]){slots[0].emit("pointerdown",event);slots[0].emit("pointermove",{...event,clientX:60});slots[0].emit(type,event);expect(draft.drag).toBeNull();expect(drag.ghost).toBeNull();expect(draft.value).toEqual(before);}
    slots[0].emit("pointerdown",{...event,buttons:3});expect(draft.drag).toBeNull();h.modal.forceClose();expect(h.doc.listeners.get("pointerup")?.size||0).toBe(0);
  }
});

test("recognition collapses formatting-dependent blocks while both independent gestures stay available",async()=>{
  const h=await harness({automaticFormatting:false},"ergonomics"),{modal}=h;
  const parents=modal.collapses.map(c=>c.element);
  expect(parents).toHaveLength(3);expect(parents.every(e=>e.hidden&&e.inert&&e.getAttribute("aria-hidden")==="true")).toBe(true);
  const arrow=modal.controls.get("arrowGestures");expect(arrow.row.closest("[hidden]")).toBeUndefined();expect(arrow.reason.hidden).toBe(true);
  modal.selectCategory("controls");
  const eraser=modal.controls.get("scratchErase");
  expect(eraser.row.closest("[hidden]")).toBeUndefined();expect(eraser.reason.hidden).toBe(true);
  modal.selectCategory("ergonomics");
  expect(modal.controls.get("recognizeLines").row.closest("[hidden]")).toBeTruthy();
  modal.search.value="Чувствительность линий";modal.search.emit("input");modal.results.querySelector("button").emit("click");
  expect(h.doc.activeElement).toBe(modal.controls.get("automaticFormatting").focusEl);expect(h.writes).toHaveLength(0);
  const values=clone(h.store.confirmed);await modal.commit({automaticFormatting:true});
  expect(parents.every(e=>!e.hidden&&!e.inert)).toBe(true);expect(h.store.confirmed.recognizeLines).toBe(values.recognizeLines);
  modal.controls.get("lineSensitivity").input.focus();await modal.commit({automaticFormatting:false});
  expect(h.doc.activeElement).toBe(modal.controls.get("automaticFormatting").focusEl);expect(h.writes).toHaveLength(2);modal.forceClose();
});

test("details reversals retain normal content and retire their height effects on reduced motion and close",async()=>{
  const h=await harness(),entry=h.modal.controls.get("zoomSpeed"),details=entry.row.querySelector("details"),summary=details.querySelector("summary"),animations=[];
  details.getBoundingClientRect=()=>({height:details.open?160:28});summary.getBoundingClientRect=()=>({height:28});
  details.animate=(frames,options)=>{const animation={frames,options,playState:"running",cancel(){this.playState="idle";}};animations.push(animation);return animation;};
  summary.emit("click");expect(details.open).toBe(true);expect(animations[0].frames.map(f=>f.height)).toEqual(["28px","160px"]);
  summary.emit("click");expect(animations[0].playState).toBe("idle");expect(details.open).toBe(true);
  expect(details.classList.contains("graphite-height-transition")).toBe(true);
  h.modal.motionQuery.setEnabled(false);expect(details.open).toBe(false);expect(details.classList.contains("graphite-height-transition")).toBe(false);expect(animations.at(-1).playState).toBe("idle");
  expect(h.writes).toHaveLength(0);h.modal.forceClose();expect(summary.listeners.get("click").size).toBe(0);
});

async function storageHarness(open=true){
  const vault=require('./fixtures/storage/vault').fakeVault();
  const raw=JSON.stringify(require('./fixtures/storage/document').documentFixture(4));
  const file=await vault.create('Notes/Example.gph',raw);
  const view=open?{engine:{document:{}},file,documentLoaded:true,session:{format:'json',schema:6,readOnly:true},getViewData:()=>raw}:undefined;
  const h=await harness({},'controls',view);
  h.plugin.app.vault=vault;
  const migration=h.plugin.migration=new (require('../src/storage/migration').Migration)(h.plugin);
  h.modal.selectCategory('storage');
  const panel=h.modal.panels.get('storage');
  const toggle=key=>panel.querySelectorAll('button').find(b=>b.dataset.storageAction===key);
  const escape=()=>h.win.emit('keydown',{key:'Escape',target:h.doc.activeElement});
  return {...h,vault,file,panel,toggle,migration,escape};
}

test('storage disclosures reverse at the painted height and retire input before the exit completes',async()=>{
  const {modal,doc,panel,toggle,escape,button}=await storageHarness();
  const batch=toggle('batch'),slot=panel.querySelectorAll('.graphite-storage-slot').find(s=>s.id===batch.getAttribute('aria-controls'));
  let painted,animation;
  slot.getBoundingClientRect=()=>({height:slot.hidden?0:painted??300});
  slot.animate=frames=>animation={frames,playState:'running',cancel(){this.playState='idle';painted=null;}};
  const listeners=doc.listeners.get('pointerup').size;
  batch.emit('click');expect(animation.frames.map(f=>f.height)).toEqual(['0px','300px']);
  const calculate=button(slot,'Рассчитать план');calculate.focus();
  painted=90;escape();expect(doc.activeElement).toBe(batch);
  expect(animation.frames.map(f=>f.height)).toEqual(['90px','0px']);
  expect(calculate.listeners.get('click').size).toBe(0);expect(slot.inert).toBe(true);
  expect(doc.listeners.get('pointerup').size).toBe(listeners);
  painted=42;batch.emit('click');expect(animation.frames.map(f=>f.height)).toEqual(['42px','300px']);
  expect(slot.querySelector('.graphite-menu-snapshot')).toBeNull();
  expect(slot.classList.contains('graphite-height-transition')).toBe(true);
  modal.motionQuery.setEnabled(false);expect(slot.classList.contains('graphite-height-transition')).toBe(false);expect(animation.playState).toBe('idle');
  escape();expect(slot.hidden).toBe(true);expect(slot.firstChild).toBeNull();
  modal.motionQuery.setEnabled(true);batch.emit('click');modal.forceClose();
  expect(animation.playState).toBe('idle');expect(doc.listeners.get('pointerup').size).toBe(0);
});

test('storage search works without a drawing and a late recovery response cannot change the new form',async()=>{
  const {modal,panel,migration,toggle,doc,escape}=await storageHarness(false);
  expect(toggle('file')).toBeUndefined();expect(toggle('convert')).toBeUndefined();
  const pending=deferred();migration.history.list=()=>pending.promise;
  modal.search.value='восстановление';modal.search.emit('input');modal.results.querySelector('button').emit('click');
  expect(toggle('recovery').getAttribute('aria-expanded')).toBe('true');
  toggle('import').emit('click');const before=panel.textContent;
  pending.resolve([{path:'Private.gph',kind:'migration',status:'verified'}]);await Bun.sleep(0);
  expect(panel.textContent).toBe(before);expect(doc.activeElement).toBe(toggle('import'));
  const picker=panel.querySelector('.graphite-storage-form').querySelector('.graphite-option-picker');
  picker.emit('click');escape();expect(modal.overlays.active).toBe(false);expect(doc.activeElement).toBe(picker);
  escape();expect(doc.activeElement).toBe(toggle('import'));expect(modal.closed).not.toBe(true);
  escape();expect(modal.closed).toBe(true);
});

test('empty storage scope does not scan the vault and changing scope invalidates the plan before confirmation',async()=>{
  const {panel,modal,toggle,click,button,migration,vault}=await storageHarness();
  const scopes=[],files=migration.files.bind(migration);migration.files=(dir,dest)=>{scopes.push(dir);return files(dir,dest);};
  toggle('batch').emit('click');await click(panel,'Рассчитать план');
  expect(scopes).toHaveLength(0);expect(panel.querySelector('.graphite-storage-error').textContent).toContain('Укажите папку');
  await click(panel,'Всё хранилище');await click(panel,'Рассчитать план');expect(scopes).toEqual(['']);
  const apply=button(panel,'Выполнить план');expect(apply.hidden).toBe(false);
  await click(panel,'Папка');expect(apply.hidden).toBe(true);expect(vault.getFiles()).toHaveLength(1);
  const input=panel.querySelector('.graphite-storage-form').querySelector('input');input.value='Notes';input.oninput();
  await click(panel,'Рассчитать план');await click(panel,'Выполнить план');expect(modal.prompt.textContent).toContain('Graphite JSON');
  await click(modal.prompt,'Отмена');expect(vault.getFiles()).toHaveLength(1);
  expect(vault.recovery.size).toBe(0);modal.forceClose();
});

test('storage recovery selects the open file, requires a copy name and confirms replacement separately',async()=>{
  const {panel,modal,toggle,click,button,migration,file,vault,doc,escape}=await storageHarness();
  const plan=await migration.plan([file],'grph');await migration.run(plan);
  const [record]=await migration.history.list();expect(record.status).toBe('verified');
  migration.history.list=async()=>[{...record,id:'other',path:'Other.gph'},record];
  toggle('recovery').emit('click');await Bun.sleep(0);
  const input=panel.querySelector('.graphite-storage-form').querySelector('input');
  expect(input.value).toBe('Notes/Example — копия.gph');input.value=' ';input.oninput();
  expect(button(panel,'Создать копию').disabled).toBe(true);
  await click(panel,'Откатить файл');expect(doc.activeElement).toBe(button(modal.prompt,'Отмена'));
  expect(modal.prompt.textContent).toContain(file.path);escape();expect(modal.prompt).toBeNull();
  expect(vault.writes).toHaveLength(1);expect(toggle('recovery').getAttribute('aria-expanded')).toBe('true');modal.forceClose();
});

test("hovered layout tools orbit without changing drafts, reverse over gaps and leave no visual layer after cancellation",async()=>{
  const h=await harness({},"pie"),draft=h.modal.drafts.get("pieLayout"),drag=draft.editor.drag,slots=draft.preview.slots,before=clone(draft.value),animations=[];
  const animate=Element.prototype.animate;Element.prototype.animate=function(frames,options){const a={element:this,frames,options,playState:"running",cancel(){this.playState="idle";}};animations.push(a);return a;};
  try{
    const event={pointerId:1,button:0,buttons:1,clientX:100,clientY:100};let target=slots[3];h.doc.elementFromPoint=()=>target;
    slots[0].emit("pointerdown",event);slots[0].emit("pointermove",{...event,clientX:160});
    expect(drag.ghost.style.transform).toBe("translate3d(138px,78px,0)");expect(drag.visual.items.has(3)).toBe(true);
    const lift=animations.find(a=>a.element===drag.ghost.firstChild);
    expect(lift.frames[0].transform).toContain("scale(.55)");expect(lift.frames[1].transform).toContain("scale(1.12)");expect(lift.frames.at(-1).transform).toBe("translate(0px, 0px) scale(1)");
    expect(lift.options.duration).toBe(220);
    const item=drag.visual.items.get(3),orbit=animations.find(a=>a.element===item.node);
    expect(orbit.frames.length).toBeGreaterThan(12);
    for(const frame of orbit.frames){const [x,y]=frame.transform.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g).map(Number);expect(Math.hypot(x,y)).toBeCloseTo(68,6);}
    expect(item.mask.querySelectorAll("circle")).toHaveLength(4);expect(draft.value).toEqual(before);expect(h.writes).toHaveLength(0);
    target=null;slots[0].emit("pointermove",{...event,clientX:180});expect(item.position).toBe(3);expect(orbit.playState).toBe("idle");
    slots[0].emit("pointercancel",event);expect(drag.visual).toBeNull();expect(drag.ghost).toBeNull();expect(draft.preview.svg.querySelectorAll("mask")).toHaveLength(0);expect(draft.value).toEqual(before);
    slots[0].emit("pointerdown",event);slots[0].emit("pointermove",{...event,clientX:160});
    const surface=drag.ghost.firstChild,painted={transform:"matrix(.8, 0, 0, .8, -5, -4)",opacity:".7"};h.win.getComputedStyle=()=>painted;
    slots[0].emit("pointerup",{...event,clientX:160});
    expect(animations.filter(a=>a.element===surface).at(-1).frames[0]).toEqual(painted);expect(drag.returning).toBeTruthy();
    h.modal.motionQuery.setEnabled(false);expect(drag.returning).toBeNull();expect(draft.preview.svg.querySelectorAll("mask")).toHaveLength(0);expect(draft.value).toEqual(before);
  }finally{if(animate)Element.prototype.animate=animate;else delete Element.prototype.animate;h.modal.forceClose();}
});

test("surface snapshots remap SVG ids and local references before the original artwork is retired",async()=>{
  const h=await harness({},"pie"),svg=h.modal.drafts.get("pieLayout").preview.svg;
  const snapshot=require("../src/menu-motion").cloneMenuSurface(svg).element;
  const liveIds=new Set(svg.querySelectorAll("[id]").map(e=>e.getAttribute("id"))),ids=new Set(snapshot.querySelectorAll("[id]").map(e=>e.getAttribute("id")));
  expect(ids.size).toBe(liveIds.size);expect([...ids].some(id=>liveIds.has(id))).toBe(false);
  for(const element of snapshot.querySelectorAll("[clip-path]")){const id=element.getAttribute("clip-path").slice(5,-1);expect(ids.has(id)).toBe(true);}
  expect(snapshot.inert).toBe(true);expect(snapshot.getAttribute("aria-hidden")).toBe("true");h.modal.forceClose();
});

test("moving a shape's inline width control keeps fixed slots and the same live presentation",async()=>{
  const h=await harness({},"alternative");h.modal.selectAlternative("wave");
  const draft=h.modal.drafts.get("alternativeMenus.wave"),slots=draft.preview.slots.slice(),control=draft.preview.contents[2],menu=slots[2].parentNode,insert=menu.insertBefore.bind(menu);
  menu.insertBefore=(node,before)=>{if(before.parentNode!==menu)throw Error("insertBefore target was already disposed");return insert(node,before);};
  draft.preview.slots[2].focus();draft.editor.swap(2,0);
  expect(draft.value).toEqual(["stroke-width","text-color","quick-highlight"]);expect(draft.preview.contents[0]).toBe(control);expect(draft.preview.slots).toEqual(slots);expect(draft.slot).toBe(0);
  expect(h.writes).toHaveLength(0);h.modal.forceClose();
});

test("layout action rows end with Clear after both Move buttons",async()=>{
  for(const category of ["pie","alternative"]){
    const h=await harness({},category),draft=h.modal.drafts.get(category==="pie"?"pieLayout":"alternativeMenus.ellipse");
    expect(draft.host.querySelector(".graphite-layout-edit-actions").children.map(button=>button.textContent)).toEqual(["← Передвинуть","Передвинуть →","Очистить слот"]);
    h.modal.forceClose();
  }
});
test("layout pickers show the actual selected artwork, including custom width and smoothing icons",async()=>{
  const {STROKE_WIDTH_ICON}=require("../src/stroke-width-icon");
  for(const category of ["pie","alternative"]){
    const h=await harness({},category),draft=h.modal.drafts.get(category==="pie"?"pieLayout":"alternativeMenus.ellipse"),picker=draft.editor.picker;
    picker.button.getBoundingClientRect=()=>({left:100,top:100,right:450,bottom:140,width:350});picker.open();
    for(const [index,option]of picker.options.entries())if(option.value){expect(picker.items[index].querySelector("svg").querySelectorAll("path").length).toBeGreaterThan(0);picker.setValue(option.value);expect(picker.icon.hidden).toBe(false);expect(picker.icon.querySelectorAll("path").map(path=>path.getAttribute("d"))).toEqual(picker.items[index].querySelectorAll("path").map(path=>path.getAttribute("d")));for(const svg of [picker.icon.querySelector("svg"),picker.items[index].querySelector("svg")])expect(svg.getAttribute("data-pen")).toBe(option.value==="accent-pen"?"accent-pen":null);}
    picker.setValue(category==="pie"?"width":"stroke-width");expect(picker.icon.querySelectorAll("path").map(path=>path.getAttribute("d"))).toEqual(STROKE_WIDTH_ICON.map(([d])=>d));
    picker.setValue("");expect(picker.icon.hidden).toBe(true);expect(picker.icon.children).toHaveLength(0);h.modal.forceClose();
  }
});
test("Pie permits repeated assignments in every profile and page",async()=>{
  const h=await harness({},"pie"),pie=h.modal.drafts.get("pieLayout");
  for(const count of [6,8]){pie.value.count=count;for(const page of ["tools","settings"]){pie.page=page;pie.editor.refresh();for(let slot=0;slot<2;slot++){pie.editor.select(slot);expect(pie.editor.picker.options.find(option=>option.value==="width").disabled).toBe(false);pie.editor.picker.onChange("width");}}}
  expect(await h.modal.applyDraft("pieLayout")).toBe(true);
  for(const count of [6,8])for(const page of ["tools","settings"])expect(h.store.confirmed.pieLayout.profiles[count][page].slice(0,2)).toEqual(["width","width"]);
  h.modal.forceClose();
});
test("shape pickers keep tools assigned to other slots locked at the very bottom and unlock cleared tools",async()=>{
  const h=await harness({},"alternative");
  for(const primitive of ["ellipse","wave","rectangle"]){
    h.modal.selectAlternative(primitive);const draft=h.modal.drafts.get(`alternativeMenus.${primitive}`),editor=draft.editor,picker=editor.picker,before=clone(draft.value);
    picker.button.getBoundingClientRect=()=>({left:100,top:100,right:450,bottom:140,width:350});
    for(let slot=0;slot<3;slot++){
      editor.select(slot);const locked=picker.options.filter(option=>option.disabled);
      expect(locked.map(option=>option.value).sort()).toEqual(before.filter((id,index)=>index!==slot).sort());expect(picker.options.slice(-locked.length)).toEqual(locked);
      expect(picker.options.find(option=>option.value===before[slot]).disabled).toBe(false);picker.open();
      for(const option of locked){const index=picker.options.indexOf(option);expect(picker.items[index].getAttribute("aria-disabled")).toBe("true");expect(option.description).toContain("Уже в слоте");picker.choose(index);expect(draft.value).toEqual(before);expect(picker.popup).toBeTruthy();}
      picker.close(false);
    }
    editor.select(0);editor.actionsRow.children[2].emit("click");editor.select(1);const released=picker.options.find(option=>option.value===before[0]);expect(released.disabled).toBe(false);expect(picker.options.indexOf(released)).toBeLessThan(picker.options.findIndex(option=>option.disabled));
    picker.open();picker.choose(picker.options.indexOf(released));expect(draft.value).toEqual([null,before[0],before[2]]);expect(await h.modal.applyDraft(editor.path)).toBe(true);
  }
  h.modal.forceClose();
});
test("stored repeated shape tools remain selectable in their own slots without allowing another repeat",async()=>{
  const before=["stroke-width","stroke-width",null],h=await harness({alternativeMenus:{ellipse:before,wave:before,rectangle:before}},"alternative");
  for(const primitive of ["ellipse","wave","rectangle"]){
    h.modal.selectAlternative(primitive);const draft=h.modal.drafts.get(`alternativeMenus.${primitive}`),editor=draft.editor,picker=editor.picker;
    picker.button.getBoundingClientRect=()=>({left:100,top:100,right:450,bottom:140,width:350});
    for(let slot=0;slot<2;slot++){editor.select(slot);const index=picker.options.findIndex(option=>option.value==="stroke-width");expect(picker.options[index].disabled).toBe(false);picker.open();picker.choose(index);expect(picker.popup).toBeNull();expect(draft.value).toEqual(before);expect(draft.dirty).toBe(false);}
    editor.select(2);const index=picker.options.findIndex(option=>option.value==="stroke-width");expect(picker.options[index].disabled).toBe(true);expect(picker.options[index]).toBe(picker.options.at(-1));picker.open();picker.choose(index);expect(picker.popup).toBeTruthy();expect(draft.value).toEqual(before);expect(h.writes).toHaveLength(0);picker.close(false);
  }
  h.modal.forceClose();
});
test("shape pickup lifts only the source icon and hover moves original buttons with text while hit slots stay fixed",async()=>{
  const h=await harness({},"alternative"),draft=h.modal.drafts.get("alternativeMenus.ellipse"),preview=draft.preview,slots=preview.slots.slice(),contents=preview.contents.slice(),before=clone(draft.value),animations=[];
  const animate=Element.prototype.animate;Element.prototype.animate=function(frames){const animation={element:this,frames,playState:"running",cancel(){this.playState="idle";}};animations.push(animation);return animation;};
  try{
    slots.forEach((slot,i)=>slot.getBoundingClientRect=()=>({left:0,top:i*38,right:240,bottom:i*38+34,width:240,height:34}));preview.element.getBoundingClientRect=()=>({left:0,top:0});
    const drag=draft.editor.drag,event={pointerId:2,button:0,buttons:1,clientX:20,clientY:16};let target=slots[0];h.doc.elementFromPoint=()=>target;
    slots[0].emit("pointerdown",event);slots[0].emit("pointermove",{...event,clientX:30});
    expect(contents[0].textContent).toContain("Ссылка на штрих");expect(contents[0].querySelector(".graphite-alternative-icon").className).toContain("is-layout-icon-lifted");expect(contents[1].querySelector(".is-layout-icon-lifted")).toBeNull();expect(draft.value).toEqual(before);
    target=slots[2];slots[0].emit("pointermove",{...event,clientY:90});
    for(const index of [0,2]){expect(drag.visual.items.get(index).node).toBe(contents[index]);expect(animations.some(a=>a.element===contents[index]&&a.frames.at(-1).transform.includes(index===0?"76px":"-76px"))).toBe(true);}
    expect(preview.slots).toEqual(slots);expect(preview.contents).toEqual(contents);expect(draft.value).toEqual(before);
    slots[0].emit("pointerup",{...event,clientY:90});expect(preview.slots).toEqual(slots);expect(preview.contents).toEqual([contents[2],contents[1],contents[0]]);expect(draft.value).toEqual([before[2],before[1],before[0]]);
    h.modal.motionQuery.setEnabled(false);expect(preview.element.querySelectorAll(".is-layout-icon-lifted")).toHaveLength(0);expect(preview.element.querySelectorAll(".graphite-layout-reorder")).toHaveLength(0);expect(preview.contents.every(node=>!node.style.transform)).toBe(true);
  }finally{if(animate)Element.prototype.animate=animate;else delete Element.prototype.animate;h.modal.forceClose();}
});
test("select setting help gives each option its own line",async()=>{
  const h=await harness(),{SETTINGS}=require("../src/settings/schema"),{presentation}=require("../src/settings/presentation");
  for(const descriptor of SETTINGS.filter(item=>item.type==="select")){
    if(['input.lower','input.upper'].includes(descriptor.id)){
      expect(h.modal.controls.has(descriptor.id)).toBe(false);
      expect(h.modal.bindingControl.help.textContent).toContain('Num Lock');
      continue;
    }
    const help=presentation(descriptor).help,lines=help.split("\n");
    for(const label of Object.values(descriptor.options))expect(lines.some(line=>line.startsWith(`${label} —`)),descriptor.id).toBe(true);
    if(descriptor.category!=="calibration"){h.modal.selectCategory(descriptor.category);expect(h.modal.controls.get(descriptor.id).row.querySelector(".graphite-setting-help").textContent).toBe(help);}
  }
  h.modal.forceClose();
});

test("picker supports keyboard selection, disabled actions, typeahead, Escape, Tab and clipped anchors",async()=>{
  const h=await harness({},"alternative"),picker=h.modal.drafts.get("alternativeMenus.ellipse").editor.picker;
  picker.button.getBoundingClientRect=()=>({left:100,top:100,right:400,bottom:140,width:300});
  picker.button.emit("keydown",{key:"ArrowDown"});expect(h.modal.overlays.active).toBe(true);expect(picker.button.getAttribute("aria-expanded")).toBe("true");
  picker.popup.emit("keydown",{key:"End"});expect(h.doc.activeElement).toBe(picker.items.at(-1));picker.popup.emit("keydown",{key:"Home"});expect(h.doc.activeElement).toBe(picker.items[0]);
  const disabled=1,before=clone(picker.value);picker.options[disabled].disabled=true;picker.choose(disabled);expect(picker.value).toBe(before);expect(picker.popup).toBeTruthy();picker.options[disabled].disabled=false;
  picker.popup.emit("keydown",{key:"и"});expect(picker.options[picker.index].label.toLocaleLowerCase().startsWith("и")).toBe(true);
  const selected=picker.options[picker.index].value;picker.popup.emit("keydown",{key:" "});expect(picker.value).toBe(selected);expect(h.doc.activeElement).toBe(picker.button);expect(h.writes).toHaveLength(0);
  picker.open();h.modal.scope.handler({key:"Escape",preventDefault(){},stopImmediatePropagation(){}});expect(picker.popup).toBeNull();expect(h.modal.closed).not.toBe(true);
  picker.open();picker.popup.emit("keydown",{key:"Tab"});expect(picker.popup).toBeNull();expect(h.doc.activeElement).toBe(picker.button);
  picker.open();picker.button.getBoundingClientRect=()=>({left:100,top:-100,right:400,bottom:-60,width:300});h.win.emit("resize");expect(picker.popup).toBeNull();
  h.modal.forceClose();for(const type of ["pointerdown","scroll","pointerup"])expect(h.doc.listeners.get(type)?.size||0).toBe(0);
});

test("picker fade-out releases input immediately, starts at the painted opacity and retires on reopen, reduced motion and close",async()=>{
  const h=await harness({},"alternative"),picker=h.modal.shapePicker,animations=[],timers=new Map();let sequence=0;
  h.win.setTimeout=fn=>{timers.set(++sequence,fn);return sequence;};h.win.clearTimeout=id=>timers.delete(id);
  h.win.getComputedStyle=()=>({opacity:"0.6",transform:"none",clipPath:"none",getPropertyValue:()=>""});
  const animate=Element.prototype.animate,rect=Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect=()=>({left:20,top:20,right:320,bottom:180,width:300,height:160});
  Element.prototype.animate=function(frames,options){const animation={element:this,frames,options,playState:"running",cancel(){this.playState="idle";}};animations.push(animation);return animation;};
  try{
    picker.open();picker.close();const exit=animations.at(-1),shell=exit.element;
    expect(picker.popup).toBeNull();expect(h.modal.overlays.active).toBe(false);expect(h.doc.activeElement).toBe(picker.button);
    expect(shell.inert).toBe(true);expect(shell.getAttribute("aria-hidden")).toBe("true");expect(shell.classList.contains("graphite-menu-exit")).toBe(true);expect(exit.frames).toEqual([{opacity:"0.6"},{opacity:0}]);
    picker.open();expect(shell.parentNode).toBeNull();expect(exit.playState).toBe("idle");picker.close();const reduced=animations.at(-1).element;
    h.modal.motionQuery.setEnabled(false);expect(reduced.parentNode).toBeNull();expect(timers.size).toBe(0);
    h.modal.motionQuery.setEnabled(true);picker.open();picker.close();const closing=animations.at(-1).element;h.modal.forceClose();expect(closing.parentNode).toBeNull();expect(timers.size).toBe(0);expect(h.modal.motionQuery.listeners.size).toBe(0);
  }finally{if(animate)Element.prototype.animate=animate;else delete Element.prototype.animate;if(rect)Element.prototype.getBoundingClientRect=rect;else delete Element.prototype.getBoundingClientRect;if(!h.modal.closed)h.modal.forceClose();}
});

test("calibration starts with Parameters and slides directionally without rebuilding ink or retaining animations",async()=>{
  const h=await calibrationHarness(),modal=h.modal,viewport=modal.calibrationViewport,animations=[],timers=new Map();let sequence=0;
  h.win.setTimeout=fn=>{timers.set(++sequence,fn);return sequence;};h.win.clearTimeout=id=>timers.delete(id);
  h.win.getComputedStyle=()=>({opacity:"1",transform:"none",clipPath:"none",getPropertyValue:()=>""});
  const animate=Element.prototype.animate,rect=Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect=()=>({left:20,top:20,right:620,bottom:420,width:600,height:400});
  Element.prototype.animate=function(frames,options){const animation={element:this,frames,options,playState:"running",cancel(){this.playState="idle";}};animations.push(animation);return animation;};
  try{
    expect(modal.calibrationTabs.buttons.map(button=>button.textContent)).toEqual(["Параметры","Запись"]);expect(modal.calibrationPage).toBe("parameters");expect(modal.calibrationPanels.recording.hidden).toBe(true);
    const recorder=modal.recorder.recorder;recorder.strokes=[[{x:20,y:30},{x:50,y:60}]];
    modal.selectCalibration("recording");const forward=animations.filter(a=>a.element===modal.calibrationPanels.recording).at(-1);
    expect(forward.frames[0].translate).toBe("100% 0");expect(modal.calibrationTransition).toBeTruthy();expect(viewport.querySelectorAll(".graphite-menu-snapshot")).toHaveLength(1);
    recorder.down({pointerId:7,clientX:100,clientY:100,pressure:.6,preventDefault(){}});expect(recorder.active).toBeTruthy();
    modal.selectCalibration("parameters");const backward=animations.filter(a=>a.element===modal.calibrationPanels.parameters).at(-1);
    expect(backward.frames[0].translate).toBe("-100% 0");expect(forward.playState).toBe("idle");expect(recorder.active).toBeNull();expect(recorder.strokes).toHaveLength(1);expect(modal.recorder.recorder).toBe(recorder);
    for(const page of ["recording","parameters","recording","parameters"])modal.selectCalibration(page);
    expect(viewport.querySelectorAll(".graphite-menu-snapshot").length).toBeLessThanOrEqual(2);
    modal.motionQuery.setEnabled(false);expect(modal.calibrationTransition).toBeNull();expect(viewport.querySelectorAll(".graphite-menu-snapshot")).toHaveLength(0);expect(timers.size).toBe(0);
    const count=animations.length;modal.selectCalibration("recording");expect(animations).toHaveLength(count);expect(modal.calibrationPage).toBe("recording");
    modal.motionQuery.setEnabled(true);modal.selectCalibration("parameters");h.win.emit("resize");expect(modal.calibrationTransition).toBeNull();
    modal.selectCalibration("recording");modal.forceClose();expect(viewport.querySelectorAll(".graphite-menu-snapshot")).toHaveLength(0);expect(timers.size).toBe(0);expect(h.writes).toHaveLength(0);
  }finally{if(animate)Element.prototype.animate=animate;else delete Element.prototype.animate;if(rect)Element.prototype.getBoundingClientRect=rect;else delete Element.prototype.getBoundingClientRect;if(!modal.closed)modal.forceClose();}
});

test("sandbox bridge always selects the editor draft across runtime refresh, Cancel and external reload",async()=>{
  const h=await harness({},"pie"),draft=h.modal.drafts.get("pieLayout"),updates=[];
  h.plugin.settings=h.store.confirmed;h.modal.piePanel={setLayout:(value,state)=>updates.push({value:clone(value),...state}),onClose(){}};
  h.button(draft.host,"Очистить слот").emit("click");h.modal.refreshRuntime();expect(updates.at(-1).value.profiles[6].tools[0]).toBeNull();expect(updates.at(-1).draft).toBe(true);expect(h.writes).toHaveLength(0);
  h.button(draft.host,"Отменить").emit("click");expect(updates.at(-1)).toEqual({value:h.store.confirmed.pieLayout,draft:false});
  const external=clone(h.disk());external.pieLayout.count=8;h.setDisk(external);await h.store.reload();expect(updates.at(-1).value.count).toBe(8);expect(updates.at(-1).draft).toBe(false);h.modal.forceClose();
});
