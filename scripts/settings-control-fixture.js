// Minimal public Setting-component contract for non-Obsidian test/preview DOMs.
function createSettingFixture(doc,{legacy=false}={}) {
  const node=(parent,tag,cls)=>{const el=doc.createElement(tag);if(cls)el.className=cls;return parent.appendChild(el);};
  const valueComponent=(el,key)=>({setValue(value){el[key]=String(value);return this;},setDisabled(value){el.disabled=value;return this;},onChange(fn){el.addEventListener("change",()=>fn(el[key]));return this;}});
  return class Setting {
    constructor(parent){this.settingEl=node(parent,"div","setting-item");this.infoEl=node(this.settingEl,"div","setting-item-info");this.nameEl=node(this.infoEl,"div","setting-item-name");this.descEl=node(this.infoEl,"div","setting-item-description");this.controlEl=node(this.settingEl,"div","setting-item-control");}
    setName(text){this.nameEl.textContent=text;return this;}
    setDesc(text){this.descEl.textContent=text;return this;}
    addToggle(callback){const el=node(this.controlEl,"div","checkbox-container");el.tabIndex=legacy?-1:0;el.setAttribute("role","switch");if(legacy){const checkbox=node(el,"input");checkbox.type="checkbox";checkbox.tabIndex=0;}let value=false,change;const toggle={toggleEl:el,setValue(next){if(value!==next){value=next;el.setAttribute("aria-checked",String(next));el.classList.toggle("is-enabled",next);change?.(value);}return this;},setDisabled(next){el.disabled=next;el.setAttribute("aria-disabled",String(next));return this;},onChange(fn){change=fn;return this;}};el.addEventListener("click",()=>{if(!el.disabled)toggle.setValue(!value);});callback(toggle);return this;}
    addSlider(callback){const el=node(this.controlEl,"input");el.type="range";callback({...valueComponent(el,"value"),sliderEl:el,setLimits(min,max,step){Object.assign(el,{min,max,step});return this;}});return this;}
    addDropdown(callback){const el=node(this.controlEl,"select");callback({...valueComponent(el,"value"),selectEl:el,addOption(value,text){const option=node(el,"option");option.value=value;option.textContent=text;return this;}});return this;}
    addText(callback){const el=node(this.controlEl,"input");el.type="text";callback({...valueComponent(el,"value"),inputEl:el});return this;}
    addExtraButton(callback){const el=node(this.controlEl,"div","clickable-icon extra-setting-button");el.tabIndex=legacy?-1:0;el.setAttribute("role","button");callback({extraSettingsEl:el,setIcon(icon){el.dataset.icon=icon;return this;},setTooltip(text){el.setAttribute("aria-label",text);return this;},setDisabled(value){el.disabled=value;return this;},onClick(fn){el.addEventListener("click",fn);return this;}});return this;}
  };
}
module.exports={createSettingFixture};
