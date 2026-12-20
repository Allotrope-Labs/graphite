const { tr } = require("../../engine/i18n");
const { SYMBOL_CATEGORIES, categoryEnabled } = require("../../engine/symbol-catalog");
const { playMenuEntrance, playMenuExit, finishMenuExits, finishMenuMotion } = require("../menu-motion");
const { HorizontalListInput } = require("./horizontal-list");
const SYMBOL_PREVIEWS = Object.freeze({
  core:Object.freeze(["◦","•","{","}"]),math:Object.freeze(["∑","√","∞"]),
  arrows:Object.freeze(["←","↑","↓"]),logic:Object.freeze(["∀","∅","⇔"])
});
const SYMBOL_NAMES = Object.freeze({
  get "◦"() { return tr("Пустой буллет", "Hollow bullet"); }, get "•"() { return tr("Закрашенный буллет", "Solid bullet"); },
  get "→"() { return tr("Стрелка вправо", "Right arrow"); }, get "⇒"() { return tr("Двойная стрелка вправо", "Double right arrow"); }, get "★"() { return tr("Звезда", "Star"); }, get "*"() { return tr("Звёздочка", "Asterisk"); }, get "Δ"() { return tr("Треугольник", "Triangle"); },
  get "#"() { return tr("Решётка", "Hash sign"); }, get "{"() { return tr("Левая фигурная скобка", "Left brace"); }, get "}"() { return tr("Правая фигурная скобка", "Right brace"); },
  get "←"() { return tr("Стрелка влево", "Left arrow"); }, get "↑"() { return tr("Стрелка вверх", "Up arrow"); }, get "↓"() { return tr("Стрелка вниз", "Down arrow"); }, get "↵"() { return tr("Стрелка с поворотом", "Bent arrow"); },
  get "≈"() { return tr("Приблизительно равно", "Approximately equal to"); }, get "≠"() { return tr("Не равно", "Not equal to"); }, get "∫"() { return tr("Интеграл", "Integral"); }, get "∬"() { return tr("Двойной интеграл", "Double integral"); }, get "∑"() { return tr("Сумма", "Sum"); },
  get "∠"() { return tr("Угол", "Angle"); }, get "√"() { return tr("Корень", "Square root"); }, get "∞"() { return tr("Бесконечность", "Infinity"); }, get "∀"() { return tr("Для всех", "For all"); }, get "∅"() { return tr("Пустое множество", "Empty set"); }, get "⇔"() { return tr("Эквивалентность", "Equivalent to"); }
});

class SymbolCategories {
  constructor(modal,parent) {
    this.modal=modal;this.bindings=[];this.cards=new Map();
    this.element=modal.el("div",parent,"graphite-symbol-categories");
    this.element.setAttribute("aria-label",tr("Категории символов", "Symbol categories"));this.element.setAttribute("role","region");this.element.tabIndex=0;
    for(const category of SYMBOL_CATEGORIES){
      const card=modal.el("section",this.element,"graphite-symbol-category");card.dataset.symbolCategory=category.id;
      const examples=modal.el("div",card,"graphite-symbol-category-examples");examples.setAttribute("aria-label",tr("Примеры: {0}", "Examples: {0}", category.title));
      for(const symbol of SYMBOL_PREVIEWS[category.id])modal.el("span",examples,"",symbol);
      modal.el("h4",card,"graphite-symbol-category-title",category.title);
      const actions=modal.el("div",card,"graphite-symbol-category-actions");
      const toggle=this.toggle(actions,tr("Категория: {0}", "Category: {0}", category.title),()=>this.setCategory(category),this.bindings,tr("Распознавание", "Recognition"));
      const configure=modal.button(actions,tr("Настройка категории", "Customize category"),()=>this.open(category,configure),"mod-cta graphite-symbol-category-configure",this.bindings);
      configure.setAttribute("aria-label",tr("Настройка категории: {0}", "Customize category: {0}", category.title));
      this.cards.set(category.id,{card,toggle,configure});
    }
    this.scroller=new HorizontalListInput(this.element,{motionQuery:modal.motionQuery,available:()=>!modal.closed&&!modal.prompt&&!this.surface&&modal.category==="calibration"&&modal.calibrationPage==="parameters"});
    this.refresh();
  }
  toggle(parent,label,action,bindings,text) {
    const button=this.modal.button(parent,"",()=>{if(!this.modal.store.readOnly)return action();},"graphite-symbol-toggle",bindings);
    button.setAttribute("role","switch");button.setAttribute("aria-label",label);button.dataset.settingsWrite="true";
    if(text)this.modal.el("span",button,"graphite-symbol-toggle-label",text);
    this.modal.el("span",button,"graphite-symbol-toggle-track").setAttribute("aria-hidden","true");
    return {button};
  }
  showToggle(toggle,value) {
    toggle.button.setAttribute("aria-checked",String(value));
    toggle.button.disabled=!!this.modal.store.readOnly;
  }
  setCategory(category) {
    const settings=this.modal.store.value.symbols,enabled=categoryEnabled(settings,category.id);
    const key=category.optional?"packs":"disabledCategories",values=settings[key].filter(id=>id!==category.id);
    if(category.optional?!enabled:enabled)values.push(category.id);
    return this.modal.commit({[`symbols.${key}`]:values});
  }
  setSymbol(symbol) {
    const disabled=this.modal.store.value.symbols.disabledSymbols,values=disabled.filter(id=>id!==symbol);
    if(!disabled.includes(symbol))values.push(symbol);
    return this.modal.commit({"symbols.disabledSymbols":values});
  }
  refresh() {
    const settings=this.modal.store.value.symbols;
    for(const [id,{card,toggle}]of this.cards){const enabled=categoryEnabled(settings,id);this.showToggle(toggle,enabled);card.classList.toggle("is-disabled",!enabled);}
    for(const [symbol,toggle]of this.symbolToggles||[])this.showToggle(toggle,!settings.disabledSymbols.includes(symbol));
  }
  open(category,trigger) {
    if(this.modal.closed)return;
    const modal=this.modal;this.scroller.cancel();modal.overlays.open(this);finishMenuExits(modal);this.dialogBindings=[];this.trigger=trigger;
    this.previousInert=!!modal.contentEl.inert;modal.contentEl.inert=true;
    this.surface=modal.el("div",modal.overlayHost,"graphite-symbol-category-overlay graphite-settings");
    const dialog=this.dialog=modal.el("section",this.surface,"graphite-symbol-category-dialog");dialog.tabIndex=-1;
    dialog.setAttribute("role","dialog");dialog.setAttribute("aria-modal","true");dialog.setAttribute("aria-label",tr("Категория: {0}", "Category: {0}", category.title));
    const head=modal.el("div",dialog,"graphite-symbol-category-dialog-header");modal.el("h3",head,"",category.title);
    this.closeButton=modal.button(head,"",()=>this.close(),"graphite-symbol-category-close",this.dialogBindings);
    this.closeButton.setAttribute("aria-label",tr("Закрыть категорию", "Close category"));
    const icon=modal.ownerDoc.createElementNS("http://www.w3.org/2000/svg","svg");icon.setAttribute("viewBox","0 0 24 24");icon.setAttribute("aria-hidden","true");
    const cross=modal.ownerDoc.createElementNS("http://www.w3.org/2000/svg","path");cross.setAttribute("d","M6 6 18 18M18 6 6 18");icon.appendChild(cross);this.closeButton.appendChild(icon);
    modal.el("p",dialog,"graphite-symbol-category-description",tr("Выберите символы для распознавания и калибровки.", "Choose which symbols to recognize and calibrate."));
    const list=modal.el("div",dialog,"graphite-symbol-category-list");this.symbolToggles=new Map();
    for(const symbol of category.symbols){
      const row=modal.el("div",list,"graphite-symbol-category-row");modal.el("span",row,"graphite-symbol-category-glyph",symbol);
      modal.el("span",row,"graphite-symbol-category-name",SYMBOL_NAMES[symbol]);
      this.symbolToggles.set(symbol,this.toggle(row,tr("Символ {0}: {1}", "Symbol {0}: {1}", symbol, SYMBOL_NAMES[symbol]),()=>this.setSymbol(symbol),this.dialogBindings));
    }
    this.dialogKey=event=>{
      if(event.key!=="Tab")return;
      const buttons=[...dialog.querySelectorAll("button")].filter(button=>!button.disabled),index=buttons.indexOf(modal.ownerDoc.activeElement);
      if(buttons.length&&(index<0||event.shiftKey&&index===0||!event.shiftKey&&index===buttons.length-1)){
        event.preventDefault();event.stopImmediatePropagation();buttons[event.shiftKey?buttons.length-1:0].focus();
      }
    };
    modal.ownerWin.addEventListener("keydown",this.dialogKey,true);
    this.outside=event=>{if(event.target===this.surface&&event.button===0&&event.isPrimary!==false&&!(event.buttons&34)){event.preventDefault();this.close();}};
    this.surface.addEventListener("pointerdown",this.outside);
    this.refresh();this.closeButton.focus({preventScroll:true});playMenuEntrance(modal,dialog);
  }
  close(restore=true) {
    if(!this.surface)return;
    const modal=this.modal;modal.ownerWin.removeEventListener("keydown",this.dialogKey,true);this.surface.removeEventListener("pointerdown",this.outside);
    for(const binding of this.dialogBindings)binding.destroy();this.dialogBindings=[];
    playMenuExit(modal,this.dialog,{owner:modal.overlayHost,zIndex:"12000"});
    finishMenuMotion(this.dialog);
    this.surface.remove();this.surface=null;this.dialog=null;this.symbolToggles=null;
    modal.contentEl.inert=this.previousInert;modal.overlays.entries=modal.overlays.entries.filter(entry=>entry!==this);
    if(restore&&!modal.closed)this.trigger?.focus({preventScroll:true});
  }
  finish() { this.scroller.finish(); }
  destroy() { this.scroller.destroy();this.close(false);finishMenuExits(this.modal);for(const binding of this.bindings)binding.destroy();this.bindings=[]; }
}
module.exports={SymbolCategories,SYMBOL_NAMES,SYMBOL_PREVIEWS};
