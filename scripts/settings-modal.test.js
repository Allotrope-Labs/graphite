const { test, expect } = require("bun:test");
const { createSettingsModal } = require("../src/settings/modal");
const { SettingsStore } = require("../src/settings/store");
const { migrateSettings } = require("../src/settings/migrations");
const { clone, get } = require("../src/settings/normalize");
const deferred = () => { let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject}; };

class Events {
  constructor(){this.listeners=new Map();}
  addEventListener(type,handler){if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(handler);}
  removeEventListener(type,handler){this.listeners.get(type)?.delete(handler);}
  emit(type,extra={}){const event={type,target:this,preventDefault(){this.defaultPrevented=true;},stopPropagation(){},stopImmediatePropagation(){this.stopped=true;},...extra};for(const fn of this.listeners.get(type)||[]){fn(event);if(event.stopped)break;}return event;}
}
class Element extends Events {
  constructor(doc,tag="div"){super();Object.assign(this,{ownerDocument:doc,tagName:tag.toUpperCase(),children:[],attributes:{},dataset:{},style:{setProperty(key,value){this[key]=value;}},value:"",scrollTop:0});
    this.classList={add:(...names)=>{this.className=[this.className||"",...names].join(" ");},remove:(...names)=>{this.className=(this.className||"").split(" ").filter(name=>!names.includes(name)).join(" ");},toggle:(name,on)=>{const values=new Set((this.className||"").split(" "));on?values.add(name):values.delete(name);this.className=[...values].join(" ");}};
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
}
async function harness(initial={},category="controls",targetView,legacy=false,options){
  const win=new Events();win.setTimeout=setTimeout;win.clearTimeout=clearTimeout;win.performance=performance;win.cancelAnimationFrame=()=>{};
  const doc={defaultView:win,createElement:tag=>new Element(doc,tag),createElementNS:(ns,tag)=>new Element(doc,tag)};
  const leaves=targetView?[{view:targetView}]:[],writes=[];let disk=migrateSettings(initial),writeHook;
  const store=new SettingsStore({initial:disk,read:async()=>clone(disk),write:async value=>{if(writeHook)await writeHook(value);disk=clone(value);writes.push(clone(value));},deviceStorage:{scope:"vault",label:"Общее для этого хранилища"}});
  const plugin={settingsStore:store,settingsInputGates:new Set(),alternativeActions:require("../src/alternative-actions").createAlternativeActionRegistry(),manifest:{version:"0.18.0"},getActiveGraphiteView:()=>leaves[0]?.view,getPenPressureSource:()=>null,updateSettings:(...args)=>store.update(...args)};
  const app=plugin.app={workspace:{getLeavesOfType:()=>leaves}};
  class Modal{constructor(app){this.app=app;this.containerEl=doc.createElement("div");this.modalEl=this.containerEl.appendChild(doc.createElement("div"));this.contentEl=this.modalEl.appendChild(doc.createElement("div"));}get doc(){return this.containerEl.ownerDocument;}get win(){return this.doc.defaultView;}close(){this.onClose();}}
  class Scope{register(modifiers,key,handler){this.key=key;this.handler=handler;}}
  const Setting=require("./settings-control-fixture").createSettingFixture(doc,{legacy});
  const Class=createSettingsModal(Modal,Setting,()=>{},Scope);
  const modal=new Class(app,plugin,category,options);modal.mountPie=()=>{};plugin.settingsModal=modal;modal.onOpen();
  const button=(host,text)=>host.querySelectorAll("button").find(button=>button.textContent===text);
  return {modal,plugin,store,doc,win,leaves,writes,setDisk:value=>{disk=clone(value);},disk:()=>disk,setWrite:fn=>{writeHook=fn;},button,
    click:async(host,text)=>{for(const listener of button(host,text).listeners.get("click"))await listener({});}};
}

test("settings capture an explicit owner drawing, including no drawing, instead of another window's active view",async()=>{
  const active={engine:{document:{id:"popout"}}},target={engine:{document:{id:"main"}}};
  const h=await harness({},"controls",active,false,{targetView:target});
  expect(h.modal.targetView).toBe(target);expect(h.modal.targetDocument).toBe(target.engine.document);h.modal.forceClose();
  const empty=await harness({},"controls",active,false,{targetView:null});expect(empty.modal.targetView).toBeNull();expect(empty.modal.targetDocument).toBeUndefined();empty.modal.forceClose();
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

test("failed values stay retryable and a later edit cannot resurrect an older failed edit",async()=>{
  const h=await harness();h.setWrite(async()=>{throw new Error("disk full");});
  expect(await h.modal.commit({panSpeed:2})).toBe(false);expect(h.store.confirmed.panSpeed).toBe(1);expect(h.modal.failed.get("panSpeed")).toBe(2);expect(h.modal.retry.hidden).toBe(false);
  const first=deferred();h.setWrite(()=>first.promise);const retry=h.modal.retryChanges();const newer=h.modal.commit({panSpeed:1.5});first.resolve();await retry;await newer;
  expect(h.store.confirmed.panSpeed).toBe(1.5);expect(h.modal.failed.size).toBe(0);expect(h.modal.status.textContent).toBe("Сохранено");h.modal.forceClose();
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

test("layout drafts survive category navigation, fixed empty slots and independent Pie profiles",async()=>{
  const h=await harness({},"pie"),draft=h.modal.drafts.get("pieLayout");
  h.button(draft.host,"Очистить слот").emit("click");expect(draft.value.profiles[6].tools[0]).toBeNull();expect(draft.dirty).toBe(true);expect(h.writes).toHaveLength(0);
  const mode=draft.host.querySelector("select");mode.value="8";mode.emit("change");expect(draft.value.profiles[8].tools).toHaveLength(8);expect(draft.value.profiles[6].tools[0]).toBeNull();
  h.modal.work.scrollTop=129;h.modal.selectCategory("alternative");h.modal.selectCategory("pie");expect(h.modal.drafts.get("pieLayout")).toBe(draft);expect(h.modal.work.scrollTop).toBe(129);
  expect(await h.modal.applyDraft("pieLayout")).toBe(true);expect(h.store.confirmed.pieLayout.count).toBe(8);expect(h.store.confirmed.pieLayout.profiles[6].tools[0]).toBeNull();h.modal.forceClose();
});

test("one shape field switches with a dropdown, preserves independent drafts and search selects the matching shape",async()=>{
  const h=await harness({},"alternative"),panel=h.modal.panels.get("alternative");
  expect(h.modal.navButtons.map(button=>button.textContent).filter(label=>label.includes("меню")||label.startsWith("Меню:"))).toEqual(["Альт. меню фигур"]);
  expect(panel.querySelectorAll("h4").map(heading=>heading.textContent)).toEqual(["Раскладка меню"]);
  expect(panel.querySelectorAll(".graphite-layout-sample")).toHaveLength(1);expect(panel.querySelectorAll(".graphite-layout-editor")).toHaveLength(1);
  expect(h.modal.shapeSelect.children.map(option=>option.textContent)).toEqual(["Эллипс","Волна","Прямоугольник"]);
  const ellipse=h.modal.drafts.get("alternativeMenus.ellipse"),wave=h.modal.drafts.get("alternativeMenus.wave"),rectangle=h.modal.drafts.get("alternativeMenus.rectangle");
  h.button(ellipse.host,"Очистить слот").emit("click");ellipse.preview.slots[2].emit("click");h.modal.shapeSelect.value="wave";h.modal.shapeSelect.emit("change");h.button(wave.host,"Очистить слот").emit("click");
  expect(ellipse.host.parentNode).toBeNull();expect(ellipse.preview).toBeNull();expect(h.modal.alternativeShape).toBe("wave");expect(panel.querySelectorAll(".graphite-layout-sample")).toHaveLength(1);
  expect(rectangle.dirty).toBe(false);expect(h.writes).toHaveLength(0);
  expect(await h.modal.applyDraft("alternativeMenus.wave")).toBe(true);expect(ellipse.dirty).toBe(true);expect(wave.dirty).toBe(false);
  expect(h.store.confirmed.alternativeMenus.ellipse[0]).toBe("stroke-link");expect(h.store.confirmed.alternativeMenus.wave[0]).toBeNull();
  h.modal.selectCategory("controls");h.modal.search.value="прямоугольник";h.modal.search.emit("input");
  const result=h.modal.results.querySelectorAll("button").find(button=>button.textContent==="Альт. меню фигур → Прямоугольник");
  expect(result).toBeTruthy();result.emit("click");expect(h.modal.category).toBe("alternative");expect(h.modal.alternativeShape).toBe("rectangle");expect(rectangle.host.contains(h.doc.activeElement)).toBe(true);
  h.modal.selectAlternative("ellipse");expect(h.modal.drafts.get("alternativeMenus.ellipse")).toBe(ellipse);expect(ellipse.value[0]).toBeNull();expect(ellipse.slot).toBe(2);
  h.modal.selectCategory("controls");h.modal.selectCategory("alternative");expect(h.modal.alternativeShape).toBe("ellipse");expect(ellipse.slot).toBe(2);
  h.modal.selectAlternative("rectangle");h.button(rectangle.host,"Очистить слот").emit("click");h.button(rectangle.host,"Отменить").emit("click");expect(rectangle.dirty).toBe(false);expect(ellipse.dirty).toBe(true);
  expect(h.writes).toHaveLength(1);h.modal.forceClose();
});

test("shape category reset prepares all three drafts without persisting them before Apply",async()=>{
  const initial={alternativeMenus:{ellipse:[null,null,null],wave:[null,null,null],rectangle:[null,null,null]}};
  const h=await harness(initial,"alternative");await h.modal.resetCategory("alternative");
  for(const primitive of ["ellipse","wave","rectangle"])expect(h.modal.drafts.get(`alternativeMenus.${primitive}`).dirty).toBe(true);
  expect(h.writes).toHaveLength(0);expect(h.store.confirmed.alternativeMenus).toEqual(initial.alternativeMenus);
  h.modal.close();await h.click(h.modal.prompt,"Применить");
  expect(h.store.confirmed.alternativeMenus).toEqual({ellipse:["stroke-link","stroke-files","stroke-tags"],wave:["quick-highlight","text-color","stroke-width"],rectangle:["flashcard","callout","markdown-embed"]});
  expect(h.modal.closed).toBe(true);
});

test("single, category and full resets share the pinned defaults while keeping samples and the legacy profile",async()=>{
  const sample=require("../engine/symbol-templates").cleanSample(require("../default_templates.json").templates[0]);
  const h=await harness({cellSize:64,paddingCells:4,ellipseSensitivity:.5,lineMinVoxels:24,scratchErase:false,
    pressureSource:"native",pieMenu:{huionFix:true,minPressure:.8},penSettings:{smoothing:0,width:5},symbols:{samples:[sample],debugSamples:[sample]}});
  const baseline=clone(h.store.confirmed.legacyFieldDefaults);
  h.modal.selectCategory("ergonomics");h.modal.controls.get("ellipseSensitivity").reset.extraSettingsEl.emit("click");await h.store.io;
  expect(h.store.confirmed.ellipseSensitivity).toBe(1.3);expect(h.store.confirmed.lineMinVoxels).toBe(24);
  await h.modal.resetCategory("ergonomics");expect(h.store.confirmed.lineMinVoxels).toBe(6);expect(h.store.confirmed.scratchErase).toBe(true);
  h.modal.selectCategory("vdb");await h.modal.resetCategory("vdb");
  expect(h.store.confirmed).toMatchObject({cellSize:16,paddingCells:1,smoothingCells:3,clusterXRadiusFast:76,clusterXRadiusSlow:34,clusterYRadius:12});
  h.modal.confirmReset();await h.click(h.modal.prompt,"Сбросить");
  expect(h.store.confirmed.pressureSource).toBe("pointer");expect(h.store.confirmed.pieMenu).toMatchObject({huionFix:false,minPressure:.4,holdDelayMs:180,slowMs:160,fastMs:110});
  expect(h.store.confirmed.penSettings).toMatchObject({smoothing:100,width:2});expect(h.store.confirmed.symbols.samples).toEqual([sample]);expect(h.store.confirmed.symbols.debugSamples).toHaveLength(1);
  expect(h.store.confirmed.legacyFieldDefaults).toEqual(baseline);expect(h.modal.prompt).toBeNull();expect(h.modal.work.parentNode.inert).toBe(false);h.modal.forceClose();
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
  const focused=h.modal.navButtons[3];focused.focus();h.modal.close();expect(h.modal.prompt).toBeTruthy();expect(h.modal.work.parentNode.inert).toBe(true);expect(h.plugin.settingsInputGates.has(h.doc)).toBe(true);
  const buttons=h.modal.prompt.querySelectorAll("button");buttons.at(-1).focus();h.win.emit("keydown",{key:"Tab"});expect(h.doc.activeElement).toBe(buttons[0]);
  h.button(h.modal.prompt,"Вернуться").emit("click");expect(h.doc.activeElement).toBe(focused);expect(h.modal.work.parentNode.inert).toBe(false);
  h.modal.close();h.button(h.modal.prompt,"Отбросить").emit("click");expect(h.modal.closed).toBe(true);expect(h.plugin.settingsInputGates.size).toBe(0);expect(h.win.listeners.get("keydown").size).toBe(0);expect(h.store.listeners.size).toBe(0);expect(h.writes).toHaveLength(0);
});

test("read-only layout assignment and resets do not modify preferences or drafts",async()=>{
  const h=await harness({},"alternative"),draft=h.modal.drafts.get("alternativeMenus.ellipse"),before=clone(draft.value);h.store.readOnly=true;h.modal.refresh();
  const select=draft.host.querySelector("select");select.value="text-color";select.emit("change");h.button(draft.host,"Очистить слот").emit("click");expect(draft.value).toEqual(before);expect(select.disabled).toBe(true);expect(await h.modal.commit({panSpeed:2})).toBe(false);expect(h.writes).toHaveLength(0);h.modal.forceClose();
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

test("failed reset keeps the prompt and drafts, cancelling restores interaction and retry completes cleanly",async()=>{
  const h=await harness({panSpeed:2},"alternative"),draft=h.modal.drafts.get("alternativeMenus.ellipse");
  h.button(draft.host,"Очистить слот").emit("click");h.setWrite(async()=>{throw new Error("full");});h.modal.confirmReset();await h.click(h.modal.prompt,"Сбросить");
  expect(!!h.modal.prompt).toBe(true);expect(h.modal.work.parentNode.inert).toBe(true);expect(draft.dirty).toBe(true);expect(h.store.confirmed.panSpeed).toBe(2);
  await h.click(h.modal.prompt,"Отменить");expect(h.modal.prompt).toBeNull();expect(h.modal.work.parentNode.inert).toBe(false);expect(h.modal.overlayHost.inert).toBe(false);
  h.setWrite(null);h.modal.confirmReset();await h.click(h.modal.prompt,"Сбросить");expect(h.modal.prompt).toBeNull();expect(draft.dirty).toBe(false);expect(h.store.confirmed.panSpeed).toBe(1);h.modal.forceClose();
});

test("diagnostics respect dirty-close Apply, Discard, Back and failed persistence",async()=>{
  for(const action of ["Применить","Отбросить","Вернуться","failed"]){
    const h=await harness({},"alternative");h.modal.selectAlternative("wave");const draft=h.modal.drafts.get("alternativeMenus.wave");h.button(draft.host,"Очистить слот").emit("click");let calls=0;
    h.plugin.inputDiagnosticCommand=()=>calls++;h.modal.selectCategory("system");await h.click(h.modal.panels.get("system"),"Диагностика ввода (15 секунд)");
    if(action==="failed"){h.setWrite(async()=>{throw new Error("offline");});await h.click(h.modal.prompt,"Применить");expect(calls).toBe(0);expect(h.modal.closed).not.toBe(true);await h.click(h.modal.prompt,"Вернуться");}
    else await h.click(h.modal.prompt,action);
    if(action==="Вернуться"||action==="failed"){expect(h.modal.afterClose).toBeNull();expect(h.modal.work.parentNode.inert).toBe(false);h.modal.forceClose();expect(calls).toBe(0);}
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
  expect(modal.nav.querySelectorAll(".graphite-settings-nav-icon")).toHaveLength(8);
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
  expect(h.modal.navButtons.at(-1).textContent).toBe("VDB и дополнительно");
  h.modal.selectCategory("controls");const entry=h.modal.controls.get("zoomSpeed"),children=entry.number.parentNode.children;
  expect(children.indexOf(entry.reset.extraSettingsEl)).toBe(children.indexOf(entry.number)+1);expect(entry.row.querySelector(".graphite-settings-unit")).toBeNull();
  await h.modal.commit({zoomSpeed:1.5});expect(h.store.confirmed.density).toBe("compact");h.modal.forceClose();
});

test("Pie editor leads the controls, switches pages locally and keeps runtime sector artwork",async()=>{
  const h=await harness({},"pie"),{modal}=h,draft=modal.drafts.get("pieLayout"),panel=modal.panels.get("pie");
  expect(panel.children.indexOf(draft.host)).toBeLessThan(panel.children.indexOf(panel.querySelector(".graphite-settings-pie-grid")));
  expect(draft.preview.slots).toHaveLength(6);expect(draft.host.querySelectorAll(".graphite-pie-icon").length).toBe(6);
  const {PressurePieMenu}=require("../src/pie-menu"),sectors=require("../src/pie-layout").layoutSectors(draft.value,"tools");
  const renderer={doc:h.doc,setIcon:()=>{},holeId:"runtime-parity",menuDefs:h.doc.createElementNS("svg","defs"),
    getPenSettings:()=>require("../src/pen-settings").PEN_DEFAULTS,getPenId:()=>"primary-pen",sectors:()=>sectors,refreshPage:PressurePieMenu.prototype.refreshPage};
  const runtime=PressurePieMenu.prototype.buildPage.call(renderer,"tools");
  expect(draft.preview.slots.map(slot=>slot.querySelector("path").getAttribute("d"))).toEqual([...runtime.sectorEls.values()].map(slot=>slot.querySelector("path").getAttribute("d")));
  expect(draft.host.querySelectorAll(".graphite-layout-select-arrow")).toHaveLength(2);
  draft.host.querySelector(".checkbox-container").emit("click");expect(draft.page).toBe("settings");expect(draft.dirty).toBe(false);expect(h.writes).toHaveLength(0);
  expect(draft.host.querySelector(".graphite-layout-commit").querySelectorAll("button").map(button=>button.textContent)).toEqual(["Отменить","Применить"]);
  draft.preview.slots[0].focus();draft.preview.slots[0].emit("keydown",{key:"ArrowRight"});expect(draft.slot).toBe(1);expect(h.doc.activeElement).toBe(draft.preview.slots[1]);
  modal.forceClose();
});

test("both Pie pages offer the complete action list and persist mixed assignments independently",async()=>{
  const h=await harness({},"pie"),draft=h.modal.drafts.get("pieLayout"),actions=Object.keys(require("../src/pie-layout").PIE_ACTIONS);
  for(const [page,id]of [["tools","width"],["settings","scissors"]]){
    if(draft.page!==page)draft.host.querySelector(".checkbox-container").emit("click");
    const select=draft.host.querySelector(".graphite-layout-assignment").querySelector("select");
    expect(select.children.map(option=>option.value)).toEqual(["",...actions]);select.value=id;select.emit("change");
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
  const wave=h.modal.drafts.get("alternativeMenus.wave"),control=wave.preview.slots[2];expect(control.className).toContain("graphite-width-control");
  const slot=wave.preview.slots[0];slot.emit("pointerdown",{pointerId:9,button:0,clientX:0,clientY:0});h.modal.forceClose();expect(slot.hasPointerCapture(9)).toBe(false);expect(control.parentNode).toBeNull();
});
