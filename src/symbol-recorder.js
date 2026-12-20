const { tr } = require("../engine/i18n");
const { Modal, Notice } = require("obsidian");
const { ALL_SYMBOLS, enabledSymbols } = require("../engine/symbol-catalog");
const { MIN_EXAMPLES, sampleCounts, missingCalibration, cleanSample, exportSamples, importSamples } = require("../engine/symbol-templates");
const { strokePathData } = require("./stroke-path");
const { OptionPicker } = require("./settings/option-picker");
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
    this.svg.setAttribute("aria-label", tr("Поле записи символа пером. Завершите все штрихи и нажмите Сохранить пример.", "Symbol practice pad. Finish drawing the symbol, then select Save sample."));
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
    this.minimum = this.debug ? 10 : MIN_EXAMPLES;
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
    this.symbolPicker?.setDisabled(disabled);
  }

  onOpen() {
    this.plugin.refreshBeginnerHints?.(this.contentEl.ownerDocument);
    this.modalEl?.classList.add("graphite-recorder-modal");
    this.draw();
  }

  draw() {
    if(this.closed)return;
    const active=this.contentEl.ownerDocument?.activeElement;
    const focusSymbol=active===this.symbolPicker?.button,focusAction=active?.dataset?.recorderAction;
    this.stash();this.symbolPicker?.destroy();this.symbolPicker=null;for(const binding of this.bindings)binding.destroy();this.bindings=[];
    this.recorder?.destroy();this.recorder=null;this.saveButton=null;
    const el = this.contentEl; el.empty();
    el.createEl("h2", { text: this.debug ? tr("Запись встроенной базы Graphite", "Record the built-in Graphite symbol library") : tr("Персональная калибровка символов", "Personal symbol calibration") });
    if (this.debug) el.createEl("p", { text: tr("Запишите 10–20 живых примеров каждого знака. Экспорт создаст JSON для default_templates.json; векторные заготовки не считаются записями пера.", "Draw 10–20 examples of each symbol by hand. Export them as JSON for default_templates.json. Vector templates don’t count as pen samples.") });
    if(!this.symbols.length){this.recordingSymbol=null;el.createEl("p",{cls:"graphite-settings-help",text:tr("Нет выбранных символов. Включите нужные категории и знаки в параметрах калибровки.", "No symbols selected. Choose categories and symbols in the calibration settings first.")});return;}
    const counts = sampleCounts(this.samples);
    if (this.options.initialCalibration && !this.debug) {
      const progress = el.createEl("progress");
      progress.max = this.symbols.length * MIN_EXAMPLES;
      progress.value = this.symbols.reduce((sum, symbol) => sum + Math.min(MIN_EXAMPLES, counts.get(symbol) || 0), 0);
      progress.setAttribute("aria-label", tr("Начальная калибровка символов", "Initial symbol calibration"));
    }
    const current = this.symbols[this.index];
    const controls = el.createDiv({ cls: "graphite-recorder-symbol-row" });
    this.overlays ||= this.options.overlays || new SettingsOverlays(el);
    this.symbolPicker=new OptionPicker(controls,{label:tr("Записываемый символ", "Symbol to draw"),options:this.symbols.map(symbol=>{
      const count=counts.get(symbol)||0;
      return {value:symbol,label:`${symbol} · ${count < this.minimum ? `${count}/${this.minimum}` : `${count} ✓`}`};
    }),value:current,overlays:this.overlays,motionQuery:this.options.motionQuery,setIcon:this.options.setIcon,onChange:value=>{if(this.saving||this.readOnly)return;this.index=this.symbols.indexOf(value);this.draw();}});
    controls.createDiv({ cls: "graphite-recorder-glyph", text: current });
    el.createEl("p", { text: current === "•" ? tr("Поставьте закрашенную точку в своём обычном размере. Её размер будет проверяться до нормализации.", "Draw a solid dot at your usual size. Graphite checks its size before scaling the sample.")
      : current === "◦" ? tr("Нарисуйте маленький пустой буллет в обычном размере; большой O или 0 — другой знак.", "Draw a small hollow bullet at your usual size. A full-size O or 0 is a different symbol.")
      : current === "⇒" ? tr("Подходит и слитная стрелка, и ваше обычное написание =>. Чередуйте варианты.", "Try alternating between a single, connected arrow and the way you usually write =>.")
        : current === "↵" ? tr("Нарисуйте стрелку сверху вниз с поворотом направо. Наконечник смотрит вправо. Прежние записи с поворотом налево также узнаются.", "Draw down, then turn right. The arrowhead should point right. Graphite still recognizes older samples that turn left.")
       : current === "√" ? tr("Нарисуйте корень одним непрерывным движением: вниз, длиннее вверх, затем вправо. Допустим короткий вводный штрих.", "Draw the square root sign in one stroke: down, farther up, then right. A short lead-in is fine.")
       : current === "∞" ? tr("Нарисуйте горизонтальную восьмёрку одним движением, с пересечением в середине. Два отдельных кружка не подходят.", "Draw a sideways figure eight in one stroke, crossing in the middle. Two separate circles won’t work.")
      : current === "{" || current === "}" ? tr("Запишите эту сторону отдельно. Образцы другой скобки не отражаются автоматически.", "Draw this brace separately. Graphite doesn’t mirror samples of the other brace.")
      : tr("Пишите в привычном размере: мелкая сетка — половина клетки, крупная — клетка 32 px. Не требуется обводить знак сверху.", "Write at your usual size. Each large square is one grid cell (32 px), and each small square is half a cell across. No need to trace the symbol above.") });
    this.recorder = new PenRecorder(el, () => this.refreshAvailability());
    this.recordingSymbol=current;this.recorder.strokes=this.buffers.get(current)||[];this.recorder.render();
    const buttons = el.createDiv({ cls: "graphite-recorder-controls" });
    const button = (text, action,host=buttons) => { const item = host.createEl("button", { text });item.type="button";item.dataset.recorderAction=text;this.bindings.push(new HudButtonInput(item,{enabled:()=>!this.closed&&!this.saving&&!this.readOnly,activate:action}));return item; };
    button(tr("Убрать штрих", "Undo last stroke"), () => this.recorder.undo());
    button(tr("Очистить пример", "Clear sample"), () => this.recorder.clear());
    this.saveButton = button(tr("Сохранить пример", "Save sample"), () => this.saveExample());
    this.saveButton.classList.add("mod-cta"); this.saveButton.disabled = true;
    button(tr("Предыдущий", "Previous"), () => { this.index = (this.index + this.symbols.length - 1) % this.symbols.length; this.draw(); });
    button(tr("Следующий", "Next"), () => { this.index = (this.index + 1) % this.symbols.length; this.draw(); });
    button(tr("Следующий недостающий", "Next missing sample"),()=>{const counts=sampleCounts(this.samples);for(let offset=1;offset<=this.symbols.length;offset++){const next=(this.index+offset)%this.symbols.length;if((counts.get(this.symbols[next])||0)<this.minimum){this.index=next;this.draw();break;}}});
    button(tr("Удалить последний пример", "Delete last sample"), async () => {
      const key = this.sampleKey;
      const index = this.samples.findLastIndex((sample) => sample.symbol === current);
      if (index < 0) return;
      const samples = this.samples.slice(); samples.splice(index, 1);
      try { this.saving=true;this.refreshAvailability();await this.plugin.updateSymbolSettings({ [key]: samples }); this.draw(); }
      catch (error) { new Notice(tr("Не удалось удалить пример: {0}", "Couldn’t delete the sample: {0}", error.message)); }
      finally{this.saving=false;if(!this.closed){this.refreshSymbols();this.refreshAvailability();}}
    });
    const files=el.createEl("details",{cls:"graphite-recorder-files"});files.createEl("summary",{text:tr("Импорт и экспорт образцов", "Import and export samples")});
    button(tr("Экспорт JSON", "Export JSON"), () => this.export(),files);
    const input = files.createEl("input", { type: "file", attr: { accept: ".json,application/json", "aria-label": tr("Импорт JSON-базы", "Import JSON library") } });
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
      } catch (error) { new Notice(tr("Не удалось импортировать базу: {0}", "Couldn’t import the library: {0}", error.message)); }
      finally{this.saving=false;if(!this.closed){this.refreshSymbols();this.refreshAvailability();}}
    });
    if (!this.debug && !missingCalibration(this.settings).length) {
      const finish = button(tr("Завершить калибровку", "Finish calibration"), () => this.close()); finish.classList.add("mod-cta");
    }
    this.refreshAvailability();
    const focus=focusSymbol?this.symbolPicker.button:focusAction?[...el.querySelectorAll("button")].find(item=>item.dataset.recorderAction===focusAction):null;
    if(focus&&!focus.disabled)focus.focus?.({preventScroll:true});
  }

  async saveExample() {
    if (this.closed || this.readOnly || this.saving || !this.recorder || this.recorder.active || !this.recorder.strokes.length) return;
    const symbol = this.symbols[this.index];
    const raw = { symbol, strokes: this.recorder.strokes, cellSize: 32 };
    const sample = cleanSample(raw, this.debug ? "recorded" : "personal");
    if (!sample) { new Notice(tr("Слишком большой или некорректный образец.", "This sample is too large or invalid.")); return; }
    this.saving = true;this.refreshAvailability();
    try {
      const key = this.sampleKey;
      await this.plugin.updateSymbolSettings({ [key]: this.samples.concat(sample) });
      this.buffers.delete(symbol);this.recorder.strokes=[];
      const counts = sampleCounts(this.samples);
      if ((counts.get(symbol) || 0) >= this.minimum) {
        const next = this.symbols.findIndex((item, index) => index > this.index && (counts.get(item) || 0) < this.minimum);
        if (next >= 0) this.index = next;
      }
      if(!this.closed)this.draw();
    } catch (error) { new Notice(tr("Не удалось сохранить пример: {0}", "Couldn’t save the sample: {0}", error.message)); }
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
    this.symbolPicker?.destroy();for(const binding of this.bindings)binding.destroy();if(!this.options.overlays)this.overlays?.destroy();
    const win=this.contentEl.ownerDocument.defaultView;for(const [url,timer]of this.downloads){win.clearTimeout(timer);win.URL.revokeObjectURL(url);}this.downloads.clear();
    this.recorder?.destroy(); this.contentEl.empty();
    if (this.plugin.symbolRecorder === this) this.plugin.symbolRecorder = null;
    this.plugin.refreshBeginnerHints?.(this.contentEl.ownerDocument);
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
