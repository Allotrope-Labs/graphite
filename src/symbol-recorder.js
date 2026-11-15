const { Modal, Notice } = require("obsidian");
const { CORE_STEPS, CORE_SYMBOLS, ALL_SYMBOLS } = require("../engine/symbol-catalog");
const { MIN_EXAMPLES, sampleCounts, missingCalibration, cleanSample, exportSamples, importSamples } = require("../engine/symbol-templates");
const { strokePathData } = require("./stroke-path");

const NS = "http://www.w3.org/2000/svg";

class PenRecorder {
  constructor(container, onChange = () => {}) {
    this.strokes = [];
    this.onChange = onChange;
    this.svg = document.createElementNS(NS, "svg");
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
    if (this.active || event.isPrimary === false || (event.pointerType === "mouse" && event.button !== 0)) return;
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
    const grid = document.createElementNS(NS, "path");
    grid.setAttribute("class", "graphite-recorder-grid");
    let data = "";
    for (let x = 16; x < 384; x += 16) data += `M${x} 0V240 `;
    for (let y = 16; y < 240; y += 16) data += `M0 ${y}H384 `;
    grid.setAttribute("d", data); this.svg.appendChild(grid);
    for (const points of this.strokes.concat(this.active ? [this.active] : [])) {
      const path = document.createElementNS(NS, "path");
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

class SymbolRecorderModal extends Modal {
  constructor(app, plugin, options = {}) {
    super(app); this.plugin = plugin; this.options = options;
    this.debug = options.debug === true;
    this.symbols = options.symbols || (this.debug ? ALL_SYMBOLS : CORE_SYMBOLS);
    this.target = this.debug ? 10 : MIN_EXAMPLES;
    this.index = 0;
    if (!this.debug && !options.symbols) {
      const missing = missingCalibration(plugin.symbolSettings);
      this.index = Math.max(0, this.symbols.indexOf(missing[0]));
    }
  }

  get sampleKey() { return this.debug ? "debugSamples" : "samples"; }
  get samples() { return this.plugin.symbolSettings[this.sampleKey] || []; }

  onOpen() {
    this.modalEl?.classList.add("graphite-recorder-modal");
    this.draw();
  }

  draw() {
    this.recorder?.destroy();
    const el = this.contentEl; el.empty();
    el.createEl("h2", { text: this.debug ? "Запись встроенной базы Graphite" : "Персональная калибровка символов" });
    el.createEl("p", { text: this.debug
      ? "Запишите 10–20 живых примеров каждого знака. Экспорт создаст JSON для default_templates.json; векторные заготовки не считаются записями пера."
      : "Запишите 5–10 вариантов каждого знака. Порядок движений сохраняется: новый пример добавляет личный вариант жеста. Любое число штрихов до Сохранить пример — один образец. Прогресс сохраняется после каждого примера." });
    const counts = sampleCounts(this.samples);
    const total = this.symbols.length * this.target;
    const done = this.symbols.reduce((sum, symbol) => sum + Math.min(this.target, counts.get(symbol) || 0), 0);
    const progress = el.createEl("progress"); progress.max = total; progress.value = done;
    progress.setAttribute("aria-label", `Записано ${done} из ${total} примеров`);
    el.createEl("p", { text: `${done} / ${total} примеров · ${this.symbols.length} символов`, attr: { "aria-live": "polite" } });
    const current = this.symbols[this.index];
    const step = CORE_STEPS.findIndex((item) => item.symbols.includes(current));
    if (!this.debug && step >= 0) el.createEl("h3", { text: `Шаг ${step + 1} из 4 · ${CORE_STEPS[step].title}` });
    const controls = el.createDiv({ cls: "graphite-recorder-controls" });
    const select = controls.createEl("select", { attr: { "aria-label": "Записываемый символ" } });
    for (const symbol of this.symbols) select.createEl("option", { text: `${symbol} · ${counts.get(symbol) || 0}/${this.target}`, value: symbol });
    select.value = current;
    select.addEventListener("change", () => { this.index = this.symbols.indexOf(select.value); this.draw(); });
    const target = controls.createEl("select", { attr: { "aria-label": "Количество примеров на символ" } });
    for (const number of this.debug ? [10, 15, 20] : [5, 7, 10]) target.createEl("option", { text: `${number} примеров`, value: String(number) });
    target.value = String(this.target);
    target.addEventListener("change", () => { this.target = Number(target.value); this.draw(); });
    el.createDiv({ cls: "graphite-recorder-glyph", text: current });
    el.createEl("p", { text: current === "•" ? "Поставьте закрашенную точку в своём обычном размере. Её размер будет проверяться до нормализации."
      : current === "◦" ? "Нарисуйте маленький пустой буллет в обычном размере; большой O или 0 — другой знак."
      : current === "⇒" ? "Подходит и слитная стрелка, и ваше обычное написание =>. Чередуйте варианты."
        : current === "↵" ? "Нарисуйте стрелку сверху вниз с поворотом направо. Наконечник смотрит вправо. Прежние записи с поворотом налево также узнаются."
       : current === "√" ? "Нарисуйте корень одним непрерывным движением: вниз, длиннее вверх, затем вправо. Допустим короткий вводный штрих."
       : current === "∞" ? "Нарисуйте горизонтальную восьмёрку одним движением, с пересечением в середине. Два отдельных кружка не подходят."
      : current === "{" || current === "}" ? "Запишите эту сторону отдельно. Образцы другой скобки не отражаются автоматически."
      : "Пишите в привычном размере: мелкая сетка — половина клетки, крупная — клетка 32 px. Не требуется обводить знак сверху." });
    this.recorder = new PenRecorder(el, () => { if (this.saveButton) this.saveButton.disabled = this.saving || !this.recorder.strokes.length || Boolean(this.recorder.active); });
    const buttons = el.createDiv({ cls: "graphite-recorder-controls" });
    const button = (text, action) => { const item = buttons.createEl("button", { text }); item.addEventListener("click", action); return item; };
    button("Убрать штрих", () => this.recorder.undo());
    button("Очистить пример", () => this.recorder.clear());
    this.saveButton = button("Сохранить пример", () => this.saveExample());
    this.saveButton.classList.add("mod-cta"); this.saveButton.disabled = true;
    button("Предыдущий", () => { this.index = (this.index + this.symbols.length - 1) % this.symbols.length; this.draw(); });
    button("Следующий", () => { this.index = (this.index + 1) % this.symbols.length; this.draw(); });
    button("Удалить последний пример", async () => {
      const key = this.sampleKey;
      const index = this.samples.findLastIndex((sample) => sample.symbol === current);
      if (index < 0) return;
      const samples = this.samples.slice(); samples.splice(index, 1);
      try { await this.plugin.updateSymbolSettings({ [key]: samples }); this.draw(); }
      catch (error) { new Notice(`Не удалось удалить пример: ${error.message}`); }
    });
    button("Экспорт JSON", () => this.export());
    const input = buttons.createEl("input", { type: "file", attr: { accept: ".json,application/json", "aria-label": "Импорт JSON-базы" } });
    input.addEventListener("change", async () => {
      try {
        if (!input.files?.[0]) return;
        const text = await input.files[0].text();
        const samples = importSamples(text, this.debug ? "recorded" : "personal");
        const key = this.sampleKey;
        const ids = new Set(this.samples.map((sample) => sample.id));
        await this.plugin.updateSymbolSettings({ [key]: this.samples.concat(samples.filter((sample) => !ids.has(sample.id))) });
        this.draw();
      } catch (error) { new Notice(`Не удалось импортировать базу: ${error.message}`); }
    });
    if (!this.debug && !missingCalibration(this.plugin.symbolSettings).length) {
      const finish = button("Завершить калибровку", () => this.close()); finish.classList.add("mod-cta");
    }
  }

  async saveExample() {
    if (this.saving || this.recorder.active || !this.recorder.strokes.length) return;
    const symbol = this.symbols[this.index];
    const raw = { symbol, strokes: this.recorder.strokes, cellSize: 32 };
    const sample = cleanSample(raw, this.debug ? "recorded" : "personal");
    if (!sample) { new Notice("Слишком большой или некорректный образец."); return; }
    this.saving = true; this.saveButton.disabled = true;
    try {
      const key = this.sampleKey;
      await this.plugin.updateSymbolSettings({ [key]: this.samples.concat(sample) });
      const counts = sampleCounts(this.samples);
      if ((counts.get(symbol) || 0) >= this.target) {
        const next = this.symbols.findIndex((item, index) => index > this.index && (counts.get(item) || 0) < this.target);
        if (next >= 0) this.index = next;
      }
      this.draw();
    } catch (error) { new Notice(`Не удалось сохранить пример: ${error.message}`); }
    finally {
      this.saving = false;
      if (this.saveButton) this.saveButton.disabled = !this.recorder.strokes.length || Boolean(this.recorder.active);
    }
  }

  export() {
    const blob = new Blob([exportSamples(this.samples, this.debug)], { type: "application/json" });
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url; link.download = this.debug ? "default_templates.json" : "graphite-personal-templates.json";
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  onClose() {
    this.recorder?.destroy(); this.contentEl.empty();
    this.plugin.symbolRecorder = null;
  }
}

module.exports = { PenRecorder, SymbolRecorderModal };
