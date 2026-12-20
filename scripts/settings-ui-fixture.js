// Synthetic browser fixture: no vault paths, documents or personal samples.
const { createSettingsModal } = require("../src/settings/modal");
const { SettingsStore } = require("../src/settings/store");
const { applySettings } = require("../src/settings/apply");
const { createDeviceStorage } = require("../src/settings/storage");
const { migrateSettings } = require("../src/settings/migrations");
const { createAlternativeActionRegistry } = require("../src/alternative-actions");
const { clone } = require("../src/settings/normalize");
Element.prototype.empty=function(){this.replaceChildren();};
Element.prototype.createEl=function(tag,options={}){const el=this.ownerDocument.createElement(tag);if(options.cls)el.className=options.cls;if(options.text!=null)el.textContent=options.text;if(options.value!=null)el.value=options.value;if(options.type)el.type=options.type;for(const [key,value]of Object.entries(options.attr||{}))el.setAttribute(key,value);return this.appendChild(el);};
Element.prototype.createDiv=function(options){return this.createEl("div",options);};
Element.prototype.createSpan=function(options){return this.createEl("span",options);};
class Modal{
  constructor(app){this.app=app;this.containerEl=document.body.createDiv({cls:"modal-container"});this.modalEl=this.containerEl.createDiv({cls:"modal"});this.contentEl=this.modalEl.createDiv({cls:"modal-content"});}
  get doc(){return this.containerEl.ownerDocument;}
  get win(){return this.doc.defaultView;}
  open(){this.onOpen();}
  close(){this.onClose();this.containerEl.remove();}
}
const initial=migrateSettings({}),writes=[];
let disk=clone(initial);
const plugin={app:{workspace:{getLeavesOfType:()=>[]}},manifest:{version:"0.18.7"},settingsInputGates:new Set(),settings:initial,debugSettings:initial,penSettings:initial.penSettings,symbolSettings:initial.symbols,
  alternativeActions:createAlternativeActionRegistry(),getActiveGraphiteView:()=>null,getPenPressureSource:()=>null,
  updateSettings:(...args)=>plugin.settingsStore.update(...args),updateSymbolSettings:patch=>plugin.updateSettings(Object.fromEntries(Object.entries(patch).map(([key,value])=>[`symbols.${key}`,value])))};
plugin.settingsStore=new SettingsStore({initial,read:async()=>clone(disk),write:async value=>{disk=clone(value);writes.push(clone(value));},
  deviceStorage:createDeviceStorage(plugin.app),onChange:(settings,store,paths)=>applySettings(plugin,settings,paths)});
const Setting=require("./settings-control-fixture").createSettingFixture(document);
const SettingsModal=createSettingsModal(Modal,Setting,()=>{});
window.fixture={plugin,writes,open(category="controls"){plugin.settingsModal?.forceClose();const modal=plugin.settingsModal=new SettingsModal(plugin.app,plugin,category);modal.open();return modal;}};
fixture.open();
