const { tr } = require("../../engine/i18n");
const { clone, get } = require("./normalize");
const { PIE_ACTIONS, DEFAULT_LAYOUT, allowedPieAction } = require("../pie-layout");
const { DEFAULT_ALTERNATIVE_MENUS, actionAllowed } = require("../alternative-layout");
const { OptionPicker, segmented } = require("./option-picker");
const { LayoutDrag } = require("./layout-drag");
const { LayoutReorder } = require("./layout-reorder");
const { createPieIcon } = require("../pie-menu-icons");
const { playMenuPageTransition, finishMenuPageTransition } = require("../menu-motion");
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const SHAPE_LABELS={get ellipse() { return tr("Эллипс", "Ellipse"); },get wave() { return tr("Волна", "Wave"); },get rectangle() { return tr("Прямоугольник", "Rectangle"); }};
const ACTION_HELP={get transform() { return tr("Перемещение, поворот и масштаб выделения", "Move, rotate, or resize the selection"); },get scissors() { return tr("Разделение рукописного поля", "Cut a handwritten field into separate parts"); },get paperclip() { return tr("Объединение полей скрепкой", "Join two fields with a paperclip"); },get spacing() { return tr("Добавление места между строками", "Drag to open a gap between lines of writing"); },
  get "highlighter-pen"() { return tr("Отдельные полупрозрачные пометки", "Add translucent highlights over your writing"); },get "comment-pen"() { return tr("Рукопись с управляемой видимостью", "Write side notes you can show or hide"); },get "accent-pen"() { return tr("Акцентный цвет рукописи", "Write in your accent color"); },get "primary-pen"() { return tr("Возврат к основной ручке", "Switch back to your main pen"); },get width() { return tr("Ширина новых штрихов", "Set the width of new strokes"); },get smoothing() { return tr("Сглаживание траектории пера", "Smooth out wobbles as you write"); },get color() { return tr("Цвет новых штрихов", "Pick a color for new strokes"); },get penType() { return tr("Стандартное или рукописное перо", "Choose a standard or handwriting pen"); },
  get "stroke-link"() { return tr("Связь выбранных штрихов на холсте", "Create stroke links between parts of this canvas"); },get "stroke-files"() { return tr("Ссылки из штрихов на заметки и файлы", "Link strokes to notes, files, or websites"); },get "stroke-tags"() { return tr("Теги выбранных штрихов", "Tag selected strokes"); },get "text-color"() { return tr("Цвет выбранных штрихов", "Recolor selected strokes"); },get "stroke-width"() { return tr("Обратимое утолщение выбранных штрихов", "Thicken selected strokes without losing their original widths"); },get "quick-highlight"() { return tr("Выделение выбранных штрихов", "Emphasize selected strokes with color and extra width"); },get "flashcard"() { return tr("Вопрос и ответ в рамке", "Hide an answer inside a frame"); },get "callout"() { return tr("Цветная подложка прямоугольника", "Add a colored background to a rectangle"); },get "markdown-embed"() { return tr("Заметка или раздел внутри рамки", "Embed a note or section inside a frame"); }};

class LayoutEditor {
  constructor(modal,panel,path,{embedded=false}={}) {
    Object.assign(this,{modal,path,embedded,isPie:path==="pieLayout",primitive:path.split(".")[1]});
    const host=modal.el("div",embedded?null:panel,embedded?"graphite-layout-shape-content":"graphite-layout-editor");
    const draft=this.draft={host,base:clone(get(modal.store.confirmed,path)),value:clone(get(modal.store.confirmed,path)),dirty:false,page:"tools",slot:0,editor:this};modal.drafts.set(path,draft);
    draft.render=()=>this.refresh();draft.cancelDrag=()=>this.drag?.cancel();draft.finishMotion=()=>this.finishMotion();draft.destroy=()=>this.destroy();
    const heading=embedded?null:modal.el("div",host,"graphite-layout-heading");
    if(heading){modal.el("h4",heading,"",tr("Раскладка меню", "Menu layout"));const toolbar=modal.el("div",heading,"graphite-layout-toolbar");
      this.count=segmented(toolbar,{label:tr("Количество секторов", "Number of sectors"),options:[{value:6,label:tr("6 секторов", "6 sectors")},{value:8,label:tr("8 секторов", "8 sectors")}],value:draft.value.count,onChange:value=>{if(modal.store.readOnly)return;this.drag.cancel();draft.value.count=Number(value);draft.slot=0;this.change();}});
      const mode=new modal.Setting(toolbar).setName(tr("Альт. режим", "Alt. page"));mode.settingEl.classList.add("graphite-layout-mode");mode.addToggle(toggle=>{this.mode=toggle;toggle.toggleEl.setAttribute("aria-label",tr("Альтернативная страница", "Alternate page"));toggle.toggleEl.querySelector("input")?.setAttribute("aria-label",tr("Альтернативная страница", "Alternate page"));toggle.onChange(value=>{if(this.rendering||modal.closed)return;this.drag.cancel();this.finishReorder();draft.page=value?"settings":"tools";draft.slot=0;this.refresh();});});
    } else modal.el("p",host,"graphite-settings-help",this.primitive==="rectangle"?tr("Общие действия выбирают только полностью внутренние видимые штрихи. Рамка сохраняется.", "Shared actions affect only visible strokes entirely inside the rectangle. The frame stays in place."):this.primitive==="wave"?tr("Меню действует на полосу над волной. Служебная волна удаляется при подтверждении.", "Actions apply to the strip just above the wave. The wave disappears when you confirm."):tr("Меню действует на штрихи внутри эллипса. Служебный эллипс удаляется при подтверждении.", "Actions apply to the strokes inside the ellipse. The ellipse disappears when you confirm."));
    const body=modal.el("div",host,`graphite-layout-body${this.isPie?" is-pie":""}`);this.previewHost=modal.el("div",body,"graphite-layout-preview");
    const assignment=modal.el("div",body,"graphite-layout-assignment");this.slotHeading=modal.el("div",assignment,"graphite-layout-slot-heading");
    this.picker=new OptionPicker(assignment,{label:tr("Действие выбранного слота", "Action for selected slot"),overlays:modal.overlays,motionQuery:modal.motionQuery,setIcon:modal.setIcon,createIcon:option=>{const action=this.actions().find(([id])=>id===option.value)?.[1];return action?createPieIcon(modal.ownerDoc,{...action,settingId:option.value==="stroke-width"?"width":action.settingId},modal.setIcon):null;},onChange:value=>{if(modal.store.readOnly)return;this.ids()[draft.slot]=value||null;this.change();}});
    const actions=modal.el("div",assignment,"graphite-layout-edit-actions");
    for(const [offset,label]of [[-1,tr("← Передвинуть", "← Move")],[1,tr("Передвинуть →", "Move →")]])modal.writeButton(actions,label,()=>this.swap(draft.slot,(draft.slot+this.ids().length+offset)%this.ids().length));
    modal.writeButton(actions,tr("Очистить слот", "Clear slot"),()=>{this.ids()[draft.slot]=null;this.change();});
    this.actionsRow=actions;this.alignPicker=()=>{const boxes=[...actions.children].map(button=>button.getBoundingClientRect?.()).filter(box=>box?.width);if(boxes.length){const width=`${Math.max(...boxes.map(box=>box.right))-Math.min(...boxes.map(box=>box.left))}px`;this.picker.button.style.width=width;this.slotHeading.style.width=width;if(this.isPie)this.dropHint.style.width=width;}};
    this.actionsObserver=modal.ownerWin.ResizeObserver?new modal.ownerWin.ResizeObserver(this.alignPicker):null;this.actionsObserver?.observe(actions);for(const button of actions.children)this.actionsObserver?.observe(button);modal.ownerWin.addEventListener("resize",this.alignPicker);
    this.dropHint=modal.el("p",assignment,"graphite-settings-help",tr("Перетащите действие на другой слот или используйте кнопки перемещения.", "Drag an action to another slot or use the arrow buttons to move it."));
    const footer=modal.el("div",host,"graphite-layout-footer");this.factoryButton=modal.writeButton(footer,this.isPie?tr("Заводской профиль 6 / 8", "Reset 6/8-sector layout"):tr("Заводская раскладка", "Reset layout"),()=>{this.drag.cancel();if(this.isPie)draft.value.profiles[draft.value.count]=clone(DEFAULT_LAYOUT.profiles[draft.value.count]);else draft.value=clone(DEFAULT_ALTERNATIVE_MENUS[this.primitive]);this.change();},"is-quiet");
    if(this.isPie)modal.el("p",footer,"graphite-layout-reset-note",tr("Сброс обеих страниц выбранного профиля. Изменения остаются черновиком.", "Resets both pages of this layout. Choose Apply to save your changes."));
    const commit=modal.el("div",footer,"graphite-layout-commit");this.cancelButton=modal.button(commit,tr("Отменить", "Cancel"),()=>{this.drag.cancel();this.finishMotion();draft.base=clone(get(modal.store.confirmed,path));draft.value=clone(draft.base);draft.dirty=draft.conflict=false;this.refresh();modal.refresh();});
    this.applyButton=modal.writeButton(commit,tr("Применить", "Apply"),()=>modal.applyDraft(path),"mod-cta");draft.message=modal.el("p",host,"graphite-settings-help");draft.message.setAttribute("role","status");
    this.drag=new LayoutDrag(this);this.refresh();
    this.previewScroll=()=>this.drag.cancel();modal.work.addEventListener("scroll",this.previewScroll);
  }
  ids() { const d=this.draft;return this.isPie?d.value.profiles[d.value.count][d.page]:d.value; }
  actions() { return this.isPie?Object.entries(PIE_ACTIONS):[...this.modal.plugin.alternativeActions.tools]; }
  label(index) { const id=this.ids()[index];return this.actions().find(([key])=>key===id)?.[1].label||tr("Пусто", "Empty"); }
  select(index) { this.draft.slot=index;this.refresh(); }
  change() { this.finishReorder();this.draft.dirty=!equal(this.draft.value,this.draft.base);this.refresh();this.modal.refresh(); }
  swap(a,b,{visual,dragged=false}={}) {
    if(this.modal.store.readOnly)return;this.drag.cancel();this.finishReorder();
    if(!visual&&!this.modal.motionQuery.matches){visual=new LayoutReorder(this,a,{dragged:false});visual.hover(b);const moving=visual.item(a);visual.move(moving,b);}
    const ids=this.ids(),label=this.label(a);[ids[a],ids[b]]=[ids[b],ids[a]];this.draft.slot=b;
    if(visual&&!this.isPie)visual.commit(a,b);else if(!this.isPie)this.draft.preview.exchange(a,b);
    this.change();this.modal.announce(tr("{0}: слот {1} → {2}. Черновик не применён.", "{0}: Slot {1} → {2}. Changes haven’t been applied yet.", label, a+1, b+1));
    if(visual){this.reorder=visual;if(this.isPie){visual.hide(a,true);visual.hide(b,true);}if(dragged)visual.land(b);
      const element=visual.root;playMenuPageTransition(this.modal,element,[{element,keyframes:[{opacity:1},{opacity:1}]}],()=>{visual.destroy();if(this.reorder===visual)this.reorder=null;});}
  }
  refresh() {
    const {modal,draft}=this;if(modal.closed)return;
    require("../appearance").applyAppearanceCSS(draft.host,modal.store.confirmed.appearance);
    const key=this.isPie?`${draft.value.count}`:this.primitive;
    if(key!==this.previewKey){const previous=draft.preview,focused=previous?.slots.some(slot=>slot===modal.ownerDoc.activeElement);this.drag?.unbind();this.finishReorder();this.previewHost.replaceChildren();draft.preview=this.isPie?require("../pie-menu").createPieLayoutPreview(this.previewHost,{layout:draft.value,section:draft.page,setIcon:modal.setIcon,motionQuery:modal.motionQuery,selected:draft.slot}):require("./layout-preview").createAlternativeLayoutPreview(this.previewHost,{primitive:this.primitive,ids:this.ids(),actions:modal.plugin.alternativeActions.tools,setIcon:modal.setIcon,motionQuery:modal.motionQuery,selected:draft.slot});this.previewKey=key;if(previous&&this.isPie)draft.preview.transitionCount(previous);previous?.destroy?.();if(focused)draft.preview.slots[draft.slot].focus({preventScroll:true});}
    else draft.preview.update(this.isPie?draft.value:this.ids(),draft.slot,draft.page);
    if(!this.boundSlots||this.boundSlots.length!==draft.preview.slots.length||this.boundSlots.some((slot,i)=>slot!==draft.preview.slots[i])){this.drag.bind(draft.preview.slots);this.boundSlots=draft.preview.slots.slice();}
    this.slotHeading.textContent=tr("Слот {0} из {1} · {2}", "Slot {0} of {1} · {2}", draft.slot+1, this.ids().length, this.label(draft.slot));
    const options=this.actions().filter(([id])=>this.isPie?allowedPieAction(id):actionAllowed(id,this.primitive)).map(([id,action])=>{
      const occupied=this.isPie||this.ids()[draft.slot]===id?-1:this.ids().findIndex((value,index)=>value===id&&index!==draft.slot);
      return {value:id,label:action.label,icon:action.icon,description:occupied>=0?tr("Уже в слоте {0}", "Already in slot {0}", occupied+1):ACTION_HELP[id]||action.description||tr("Назначить выбранному слоту", "Assign to the selected slot"),disabled:occupied>=0};
    });
    if(!this.isPie)options.sort((a,b)=>Number(a.disabled)-Number(b.disabled));
    this.picker.setOptions([{value:"",label:tr("Пусто", "Empty"),description:tr("Направление остаётся свободным", "Leave this direction unassigned")},...options]).setValue(this.ids()[draft.slot]||"").setDisabled(!!modal.store.readOnly);
    this.alignPicker();
    if(this.isPie){this.count.setValue(draft.value.count).setDisabled(!!modal.store.readOnly);this.rendering=true;try{this.mode.setValue(draft.page==="settings");}finally{this.rendering=false;}}
    this.refreshAvailability();
    modal.syncPieSandbox?.();
  }
  refreshAvailability() {
    const {modal,draft}=this;
    for(const button of draft.host.querySelectorAll("[data-settings-write]"))button.disabled=!!modal.store.readOnly;
    this.picker.setDisabled(!!modal.store.readOnly);this.count?.setDisabled(!!modal.store.readOnly);
    this.applyButton.disabled=!!modal.store.readOnly||!draft.dirty||!!draft.saving;this.applyButton.textContent=draft.saving?tr("Сохранение…", "Saving…"):tr("Применить", "Apply");this.applyButton.setAttribute("aria-busy",String(!!draft.saving));this.cancelButton.disabled=!draft.dirty||!!draft.saving;
    if(this.isPie)this.factoryButton.textContent=tr("Заводской профиль {0}", "Reset {0}-sector layout", draft.value.count);
  }
  finishReorder() { if(this.reorder){const visual=this.reorder;this.reorder=null;finishMenuPageTransition(visual.root);visual.destroy();} }
  finishMotion() { this.drag?.finishMotion();this.finishReorder();this.draft.preview?.finishMotion?.(); }
  destroy() { this.modal.work.removeEventListener("scroll",this.previewScroll);this.modal.ownerWin.removeEventListener("resize",this.alignPicker);this.actionsObserver?.disconnect();this.drag.destroy();this.picker.destroy();this.count?.destroy();this.finishMotion();this.draft.preview?.destroy?.(); }
}
module.exports={LayoutEditor,SHAPE_LABELS};
