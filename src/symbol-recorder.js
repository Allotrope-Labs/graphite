const { Modal, Notice } = require("obsidian");
const { SYMBOL_CATEGORIES, ALL_SYMBOLS, enabledSymbols } = require("../engine/symbol-catalog");
const { MIN_EXAMPLES, sampleCounts, missingCalibration, cleanSample, exportSamples, importSamples } = require("../engine/symbol-templates");
const { strokePathData } = require("./stroke-path");
const { OptionPicker, segmented } = require("./settings/option-picker");
const { SettingsOverlays } = require("./settings/overlays");
const { HudButtonInput } = require("./hud-button-input");

const NS = "http://www.w3.org/2000/svg";

class PenRecorder {
  constructor(container, onChange = () => {}) {
    this.strokes = [];
    this.onChange = onChange;
    this.doc = container.ownerDocument || document;
    this.svg = this.doc.createElementNS(NS, "svg");
    this.svg.setAttribute("viewBox", "0 0 384 240");
    this.svg.setAttribute("class", "graphite-recorder-pad");
    this.svg.setAttribute("aria-label", "Поле записи символа пером. Завершите все штрихи и нажмите Сохранить пример.");
    this.svg.setAttribute("role", "img");
    container.appendChild(this.svg);
    this.render();
    this.handlers = {
      pointerdown: (event) => this.down(event), pointermove: (event) => this.move(event),
      pointerup: (event) => this.end(event), pointercancel: (event) => this.cancel(event),
      lostpointercapture: (event) => this.cancel(event)
    };
    for (const [name, handler] of Object.entries(this.handlers)) this.svg.addEventListener(name, handler);
  }

  point(event) {
    const rect = this.svg.getBoundingClientRect();
    // Account for SVG's default xMidYMid meet letterboxing on small displays.
    const scale = Math.max(0.001, Math.min(rect.width / 384, rect.height / 240));
    return { x: (event.clientX - rect.left - (rect.width - 384 * scale) / 2) / scale,
      y: (event.clientY - rect.top - (rect.height - 240 * scale) / 2) / scale,
      pressure: event.pressure > 0 ? event.pressure : 0.5, t: event.timeStamp };
  }

  down(event) {
    if (this.disabled || this.active || event.isPrimary === false || event.button > 0 || event.buttons & 34) return;
    const point = this.point(event);
    if (!this.inside(point)) return;
    event.preventDefault();
    this.pointer = event.pointerId;
    this.active = [point];
    this.svg.setPointerCapture(event.pointerId);
    this.render(); this.onChange();
  }

  move(event) {
    if (!this.active || event.pointerId !== this.pointer) return;
    if(event.buttons&34){this.cancel(event);return;}
    event.preventDefault();
    const samples = event.getCoalescedEvents?.() || [];
    for (const sample of samples.length ? samples : [event]) {
      const point = this.point(sample), last = this.active.at(-1);
      if (this.inside(point) && Math.hypot(point.x - last.x, point.y - last.y) >= 0.35 && this.active.length < 4096) this.active.push(point);
    }
    this.render();
  }

  end(event) {
    if (!this.active || event.pointerId !== this.pointer) return;
    const point = this.point(event), last = this.active.at(-1);
    if (this.inside(point) && Math.hypot(point.x - last.x, point.y - last.y) >= 0.35) this.active.push(point);
    if (this.strokes.length < 12) this.strokes.push(this.active);
    this.active = null;
    this.release(); this.render(); this.onChange();
  }

  cancel(event) {
    if (event.pointerId !== this.pointer) return;
    this.active = null; this.release(); this.render(); this.onChange();
  }

  inside(point) { return point.x >= 0 && point.x <= 384 && point.y >= 0 && point.y <= 240; }

  release() {
    const pointer = this.pointer; this.pointer = null;
    if (pointer !== null && pointer !== undefined && this.svg.hasPointerCapture(pointer)) this.svg.releasePointerCapture(pointer);
  }

  clear() { this.active = null; this.release(); this.strokes = []; this.render(); this.onChange(); }
  undo() { if (!this.active) { this.strokes.pop(); this.render(); this.onChange(); } }

  render() {
    this.svg.replaceChildren();
    const grid = this.doc.createElementNS(NS, "path");
    grid.setAttribute("class", "graphite-recorder-grid");
    let data = "";
    for (let x = 16; x < 384; x += 16) data += `M${x} 0V240 `;
    for (let y = 16; y < 240; y += 16) data += `M0 ${y}H384 `;
    grid.setAttribute("d", data); this.svg.appendChild(grid);
    for (const points of this.strokes.concat(this.active ? [this.active] : [])) {
      const path = this.doc.createElementNS(NS, "path");
      path.setAttribute("class", "graphite-stroke");
      path.setAttribute("d", strokePathData(points, true));
      this.svg.appendChild(path);
    }
  }

  destroy() {
    this.active = null; this.release();
    for (const [name, handler] of Object.entries(this.handlers)) this.svg.removeEventListener(name, handler);
  }
}

function createSymbolRecorder(Parent) { return class SymbolRecorder extends Parent {
  constructor(app, plugin, options = {}) {
    super(app); this.plugin = plugin; this.options = options;
    this.debug = options.debug === true;
    this.symbols = options.symbols || (this.debug ? ALL_SYMBOLS : [...enabledSymbols(this.settings)]);
    this.buffers=new Map();this.bindings=[];this.downloads=new Map();
    this.target = this.debug ? 10 : MIN_EXAMPLES;
    this.index = 0;
    if (!this.debug && !options.symbols) {
      const missing = missingCalibration(this.settings);
      this.index = Math.max(0, this.symbols.indexOf(missing[0]));
    }
  }

  get sampleKey() { return this.debug ? "debugSamples" : "samples"; }
  get settings() { return this.plugin.settingsStore?.value.symbols || this.plugin.symbolSettings || this.plugin.settings?.symbols || {}; }
  get samples() { return (this.plugin.settingsStore?.value.symbols || this.plugin.symbolSettings)[this.sampleKey] || []; }

  setReadOnly(value) { this.readOnly=value;if(value)this.suspend();this.refreshAvailability(); }
  suspend() { if(this.recorder?.active)this.recorder.cancel({pointerId:this.recorder.pointer}); }
  stash() { this.suspend();if(this.recorder&&this.recordingSymbol)this.buffers.set(this.recordingSymbol,this.recorder.strokes.map(stroke=>stroke.map(point=>({...point})))); }
  refreshSymbols() {
    if(this.options.symbols||this.debug||this.closed||this.saving)return;
    const next=[...enabledSymbols(this.settings)];if(JSON.stringify(next)===JSON.stringify(this.symbols))return;
    const current=this.symbols[this.index];this.stash();this.symbols=next;this.index=Math.max(0,next.indexOf(current));this.draw();
  }
  refreshAvailability() {
    const disabled=!!(this.readOnly||this.saving);
    if(this.recorder)this.recorder.disabled=disabled;
    for(const element of this.contentEl.querySelectorAll?.("button,input,select")||[])element.disabled=disabled;
    if(this.saveButton)this.saveButton.disabled=disabled||!this.recorder.strokes.length||!!this.recorder.active;
    this.symbolPicker?.setDisabled(disabled);this.targetControl?.setDisabled(disabled);
  }

  onOpen() {
    this.modalEl?.classList.add("graphite-recorder-modal");
    this.draw();
  }

  draw() {
    if(this.closed)return;
    const active=this.contentEl.ownerDocument?.activeElement;
    const focusSymbol=active===this.symbolPicker?.button,focusTarget=this.targetControl?.buttons.indexOf(active)??-1,focusAction=active?.dataset?.recorderAction;
    this.stash();this.symbolPicker?.destroy();this.targetControl?.destroy();this.symbolPicker=null;this.targetControl=null;for(const binding of this.bindings)binding.destroy();this.bindings=[];
    this.recorder?.destroy();this.recorder=null;this.saveButton=null;
    const el = this.contentEl; el.empty();
    el.createEl("h2", { text: this.debug ? "Запись встроенной базы Graphite" : "Персональная калибровка символов" });
    el.createEl("p", { text: this.debug
      ? "Запишите 10–20 живых примеров каждого знака. Экспорт создаст JSON для default_templates.json; векторные заготовки не считаются записями пера."
      : "Запишите 5–10 вариантов каждого знака. Порядок движений сохраняется: новый пример добавляет личный вариант жеста. Любое число штрихов до Сохранить пример — один образец. Прогресс сохраняется после каждого примера." });
    const counts = sampleCounts(this.samples);
    const total = this.symbols.length * this.target;
    const done = this.symbols.reduce((sum, symbol) => sum + Math.min(this.target, counts.get(symbol) || 0), 0);
    const progress = el.createEl("progress"); progress.max = Math.max(1,total); progress.value = done;
    progress.setAttribute("aria-label", `Записано ${done} из ${total} примеров`);
    el.createEl("p", { text: `${done} / ${total} примеров · ${this.symbols.length} символов`, attr: { "aria-live": "polite" } });
    if(!this.symbols.length){this.recordingSymbol=null;el.createEl("p",{cls:"graphite-settings-help",text:"Нет выбранных символов. Включите нужные категории и знаки в параметрах калибровки."});return;}
    const current = this.symbols[this.index];
    const categories=SYMBOL_CATEGORIES.filter(category=>category.symbols.some(symbol=>this.symbols.includes(symbol)));
    const step=categories.findIndex(category=>category.symbols.includes(current));
    if (!this.debug && step >= 0) el.createEl("h3", { text: `Шаг ${step + 1} из ${categories.length} · ${categories[step].title}` });
    const controls = el.createDiv({ cls: "graphite-recorder-controls" });
    this.overlays ||= this.options.overlays || new SettingsOverlays(el);
    this.symbolPicker=new OptionPicker(controls,{label:"Записываемый символ",options:this.symbols.map(symbol=>({value:symbol,label:`${symbol} · ${counts.get(symbol)||0}/${this.target}`,description:(counts.get(symbol)||0)>=this.target?"Личная цель достигнута":"Записать личный вариант"})),value:current,overlays:this.overlays,motionQuery:this.options.motionQuery,setIcon:this.options.setIcon,onChange:value=>{if(this.saving||this.readOnly)return;this.index=this.symbols.indexOf(value);this.draw();}});
    this.targetControl=segmented(controls,{label:"Личная цель записи",options:(this.debug?[10,15,20]:[5,7,10]).map(value=>({value,label:`${value} примеров`})),value:this.target,onChange:value=>{if(this.saving||this.readOnly)return;this.target=Number(value);this.draw();}});
    el.createEl("p",{cls:"graphite-settings-help",text:`Личная цель: ${this.target} примеров. Для калибровки нужны минимум ${MIN_EXAMPLES} образцов каждого выбранного символа.`});
    el.createDiv({ cls: "graphite-recorder-glyph", text: current });
    el.createEl("p", { text: current === "•" ? "Поставьте закрашенную точку в своём обычном размере. Её размер будет проверяться до нормализации."
      : current === "◦" ? "Нарисуйте маленький пустой буллет в обычном размере; большой O или 0 — другой знак."
      : current === "⇒" ? "Подходит и слитная стрелка, и ваше обычное написание =>. Чередуйте варианты."
        : current === "↵" ? "Нарисуйте стрелку сверху вниз с поворотом направо. Наконечник смотрит вправо. Прежние записи с поворотом налево также узнаются."
       : current === "√" ? "Нарисуйте корень одним непрерывным движением: вниз, длиннее вверх, затем вправо. Допустим короткий вводный штрих."
       : current === "∞" ? "Нарисуйте горизонтальную восьмёрку одним движением, с пересечением в середине. Два отдельных кружка не подходят."
      : current === "{" || current === "}" ? "Запишите эту сторону отдельно. Образцы другой скобки не отражаются автоматически."
      : "Пишите в привычном размере: мелкая сетка — половина клетки, крупная — клетка 32 px. Не требуется обводить знак сверху." });
    this.recorder = new PenRecorder(el, () => this.refreshAvailability());
    this.recordingSymbol=current;this.recorder.strokes=this.buffers.get(current)||[];this.recorder.render();
    const buttons = el.createDiv({ cls: "graphite-recorder-controls" });
    const button = (text, action,host=buttons) => { const item = host.createEl("button", { text });item.type="button";item.dataset.recorderAction=text;this.bindings.push(new HudButtonInput(item,{enabled:()=>!this.closed&&!this.saving&&!this.readOnly,activate:action}));return item; };
    button("Убрать штрих", () => this.recorder.undo());
    button("Очистить пример", () => this.recorder.clear());
    this.saveButton = button("Сохранить пример", () => this.saveExample());
    this.saveButton.classList.add("mod-cta"); this.saveButton.disabled = true;
    button("Предыдущий", () => { this.index = (this.index + this.symbols.length - 1) % this.symbols.length; this.draw(); });
    button("Следующий", () => { this.index = (this.index + 1) % this.symbols.length; this.draw(); });
    button("Следующий недостающий",()=>{const counts=sampleCounts(this.samples);for(let offset=1;offset<=this.symbols.length;offset++){const next=(this.index+offset)%this.symbols.length;if((counts.get(this.symbols[next])||0)<this.target){this.index=next;this.draw();break;}}});
    button("Удалить последний пример", async () => {
      const key = this.sampleKey;
      const index = this.samples.findLastIndex((sample) => sample.symbol === current);
      if (index < 0) return;
      const samples = this.samples.slice(); samples.splice(index, 1);
      try { this.saving=true;this.refreshAvailability();await this.plugin.updateSymbolSettings({ [key]: samples }); this.draw(); }
      catch (error) { new Notice(`Не удалось удалить пример: ${error.message}`); }
      finally{this.saving=false;if(!this.closed){this.refreshSymbols();this.refreshAvailability();}}
    });
    const files=el.createEl("details",{cls:"graphite-recorder-files"});files.createEl("summary",{text:"Импорт и экспорт образцов"});
    button("Экспорт JSON", () => this.export(),files);
    const input = files.createEl("input", { type: "file", attr: { accept: ".json,application/json", "aria-label": "Импорт JSON-базы" } });
    input.addEventListener("change", async () => {
      if(this.closed||this.readOnly||this.saving)return;
      if(!input.files?.[0])return;
      this.saving=true;this.refreshAvailability();
      try {
        const text = await input.files[0].text();
        if(this.closed||this.readOnly)return;
        const samples = importSamples(text, this.debug ? "recorded" : "personal");
        const key = this.sampleKey;
        const ids = new Set(this.samples.map((sample) => sample.id));
        await this.plugin.updateSymbolSettings({ [key]: this.samples.concat(samples.filter((sample) => !ids.has(sample.id))) });
        this.draw();
      } catch (error) { new Notice(`Не удалось импортировать базу: ${error.message}`); }
      finally{this.saving=false;if(!this.closed){this.refreshSymbols();this.refreshAvailability();}}
    });
    if (!this.debug && !missingCalibration(this.settings).length) {
      const finish = button("Завершить калибровку", () => this.close()); finish.classList.add("mod-cta");
    }
    this.refreshAvailability();
    const focus=focusSymbol?this.symbolPicker.button:focusTarget>=0?this.targetControl.buttons[focusTarget]:focusAction?[...el.querySelectorAll("button")].find(item=>item.dataset.recorderAction===focusAction):null;
    if(focus&&!focus.disabled)focus.focus?.({preventScroll:true});
  }

  async saveExample() {
    if (this.closed || this.readOnly || this.saving || !this.recorder || this.recorder.active || !this.recorder.strokes.length) return;
    const symbol = this.symbols[this.index];
    const raw = { symbol, strokes: this.recorder.strokes, cellSize: 32 };
    const sample = cleanSample(raw, this.debug ? "recorded" : "personal");
    if (!sample) { new Notice("Слишком большой или некорректный образец."); return; }
    this.saving = true;this.refreshAvailability();
    try {
      const key = this.sampleKey;
      await this.plugin.updateSymbolSettings({ [key]: this.samples.concat(sample) });
      this.buffers.delete(symbol);this.recorder.strokes=[];
      const counts = sampleCounts(this.samples);
      if ((counts.get(symbol) || 0) >= this.target) {
        const next = this.symbols.findIndex((item, index) => index > this.index && (counts.get(item) || 0) < this.target);
        if (next >= 0) this.index = next;
      }
      if(!this.closed)this.draw();
    } catch (error) { new Notice(`Не удалось сохранить пример: ${error.message}`); }
    finally {
      this.saving = false;
      if(!this.closed){this.refreshSymbols();this.refreshAvailability();}
    }
  }

  export() {
    const doc = this.contentEl.ownerDocument || document, win = doc.defaultView || globalThis;
    const blob = new win.Blob([exportSamples(this.samples, this.debug)], { type: "application/json" });
    const url = win.URL.createObjectURL(blob), link = doc.createElement("a");
    link.href = url; link.download = this.debug ? "default_templates.json" : "graphite-personal-templates.json";
    link.click();this.downloads.set(url,win.setTimeout(()=>{win.URL.revokeObjectURL(url);this.downloads.delete(url);},1000));
  }

  onClose() {
    this.closed=true;
    this.symbolPicker?.destroy();this.targetControl?.destroy();for(const binding of this.bindings)binding.destroy();if(!this.options.overlays)this.overlays?.destroy();
    const win=this.contentEl.ownerDocument.defaultView;for(const [url,timer]of this.downloads){win.clearTimeout(timer);win.URL.revokeObjectURL(url);}this.downloads.clear();
    this.recorder?.destroy(); this.contentEl.empty();
    if (this.plugin.symbolRecorder === this) this.plugin.symbolRecorder = null;
  }
}; }

const SymbolRecorderModal = createSymbolRecorder(Modal);
function mountSymbolRecorder(container,plugin,options = {}) {
  const Panel = createSymbolRecorder(class {
    constructor() { this.contentEl = container; }
    close() { if(this.options.onClose)this.options.onClose();else this.onClose(); }
  });
  const panel = new Panel(plugin.app,plugin,options); panel.onOpen(); return panel;
}

module.exports = { PenRecorder, SymbolRecorderModal, mountSymbolRecorder };
