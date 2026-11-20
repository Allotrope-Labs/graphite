const { PressurePieMenu, PIE_DEFAULTS, normalizePieSettings } = require("./pie-menu");

const STATE_LABELS = {
  idle: "ожидание",
  armed: "ожидание",
  holding: "выдержка",
  charging: "загрузка",
  open: "меню открыто",
  closing: "закрытие"
};

const SECTOR_LABELS = {
  top: "сверху",
  "upper-right": "справа вверх",
  "lower-right": "справа вниз",
  bottom: "снизу",
  "lower-left": "слева вниз",
  "upper-left": "слева вверх"
};

function createPieSettingsModal(Modal, Setting) {
  return class PieSettingsModal extends Modal {
    constructor(app, plugin) {
      super(app);
      this.plugin = plugin;
      this.settings = normalizePieSettings(plugin?.debugSettings?.pieMenu);
      this.simulatedPressure = 0.85;
      this.testPie = null;
      this.testPointerId = null;
      this.saveTimer = null;
      this.statusEl = null;
    }

    onOpen() {
      this.modalEl?.classList.add("graphite-pie-settings-modal");
      this.display();
    }

    onClose() {
      if (this.saveTimer) {
        window.clearTimeout(this.saveTimer);
        this.saveTimer = null;
        this.plugin.updatePieSettings(this.settings);
      }
      this.testPie?.destroy();
      this.testPie = null;
      this.testPointerId = null;
      this.contentEl.empty();
      if (this.plugin.pieSettingsModal === this) this.plugin.pieSettingsModal = null;
    }

    display() {
      this.testPie?.destroy();
      this.testPie = null;
      this.testPointerId = null;
      this.contentEl.empty();
      this.contentEl.createEl("h2", { text: "Pie-menu по давлению" });
      this.contentEl.createEl("p", {
        cls: "graphite-pie-settings-hint",
        text: "Настройте порог, задержки и мёртвые зоны, затем проверьте жест в тестовом поле."
      });

      const grid = this.contentEl.createDiv({ cls: "graphite-pie-settings-grid" });
      const controls = grid.createDiv({ cls: "graphite-pie-settings-controls" });
      const panel = grid.createDiv({ cls: "graphite-pie-test-panel" });

      controls.createEl("h3", { text: "Давление" });
      this.addSlider(controls, {
        key: "minPressure",
        name: "Порог давления",
        desc: "Минимальное давление, после которого начинается жест.",
        min: 0.3,
        max: 0.95,
        step: 0.01,
        format: (value) => value.toFixed(2)
      });
      this.addSlider(controls, {
        key: "maxPressure",
        name: "Давление максимальной скорости",
        desc: "При этом давлении загрузка идёт с минимальной длительностью.",
        min: 0.35,
        max: 1,
        step: 0.01,
        format: (value) => value.toFixed(2)
      });

      controls.createEl("h3", { text: "Задержка и загрузка" });
      this.addSlider(controls, {
        key: "holdDelayMs",
        name: "Тихая выдержка",
        desc: "Сколько миллисекунд удерживать давление до появления индикатора.",
        min: 0,
        max: 1500,
        step: 10,
        format: (value) => `${Math.round(value)} мс`
      });
      this.addSlider(controls, {
        key: "slowMs",
        name: "Заполнение при пороге",
        desc: "Длительность заполнения на минимальном рабочем давлении.",
        min: 50,
        max: 1500,
        step: 10,
        format: (value) => `${Math.round(value)} мс`
      });
      this.addSlider(controls, {
        key: "fastMs",
        name: "Заполнение при максимуме",
        desc: "Длительность заполнения на максимальном давлении.",
        min: 20,
        max: 800,
        step: 10,
        format: (value) => `${Math.round(value)} мс`
      });

      controls.createEl("h3", { text: "Мёртвые зоны" });
      this.addSlider(controls, {
        key: "holdDeadZonePx",
        name: "Зона тихой выдержки",
        desc: "Допустимое смещение до появления индикатора.",
        min: 0,
        max: 20,
        step: 0.1,
        format: (value) => `${value.toFixed(1)} px`
      });
      this.addSlider(controls, {
        key: "loadDeadZonePx",
        name: "Зона загрузки",
        desc: "Допустимое смещение во время заполнения индикатора.",
        min: 0,
        max: 40,
        step: 0.5,
        format: (value) => `${value.toFixed(1)} px`
      });
      this.addSlider(controls, {
        key: "menuDeadZonePx",
        name: "Зона центра меню",
        desc: "Радиус центра, в котором сектор не выбирается.",
        min: 0,
        max: 80,
        step: 1,
        format: (value) => `${Math.round(value)} px`
      });

      new Setting(controls)
        .setName("Сбросить")
        .setDesc("Вернуть значения pie-menu по умолчанию.")
        .addButton((button) => button.setButtonText("Сбросить").onClick(() => {
          if (this.saveTimer) {
            window.clearTimeout(this.saveTimer);
            this.saveTimer = null;
          }
          this.settings = { ...PIE_DEFAULTS };
          this.plugin.updatePieSettings(this.settings);
          this.display();
        }));

      this.buildTestPanel(panel);
    }

    addSlider(container, options) {
      const value = this.settings[options.key];
      const setting = new Setting(container)
        .setName(`${options.name}: ${options.format(value)}`)
        .setDesc(options.desc);
      setting.addSlider((slider) => slider
        .setLimits(options.min, options.max, options.step)
        .setValue(value)
        .setDynamicTooltip()
        .onChange((next) => {
          setting.setName(`${options.name}: ${options.format(next)}`);
          this.update({ [options.key]: next });
        }));
    }

    update(partial) {
      this.settings = normalizePieSettings({ ...this.settings, ...partial });
      this.testPie?.setSettings(this.settings);
      if (this.saveTimer) window.clearTimeout(this.saveTimer);
      this.saveTimer = window.setTimeout(() => {
        this.saveTimer = null;
        this.plugin.updatePieSettings(this.settings);
      }, 150);
    }

    buildTestPanel(panel) {
      panel.createEl("h3", { text: "Тестовое поле" });
      panel.createEl("p", {
        cls: "graphite-pie-test-hint",
        text: "Нажмите и удерживайте в поле. Перо использует реальное давление; для мыши задайте давление ниже."
      });
      const pad = panel.createDiv({ cls: "graphite-pie-test-pad" });
      pad.setAttribute("aria-label", "Поле проверки pie-menu");
      this.statusEl = panel.createEl("p", {
        cls: "graphite-pie-test-status",
        text: "Готово к проверке."
      });

      const pressureRow = panel.createDiv({ cls: "graphite-pie-test-pressure" });
      const pressureLabel = pressureRow.createSpan({
        cls: "graphite-pie-test-pressure-label",
        text: `Давление для мыши: ${this.simulatedPressure.toFixed(2)}`
      });
      const pressureSlider = pressureRow.createEl("input", {
        attr: { type: "range", min: "0.1", max: "1", step: "0.01" }
      });
      pressureSlider.value = String(this.simulatedPressure);
      pressureSlider.addEventListener("input", () => {
        this.simulatedPressure = Number(pressureSlider.value);
        pressureLabel.textContent = `Давление для мыши: ${this.simulatedPressure.toFixed(2)}`;
      });

      this.testPie = new PressurePieMenu(this.contentEl, {
        settings: this.settings,
        onOpen: () => this.setStatus("Меню открыто — выберите сектор.")
      });
      this.testPie.layer.style.zIndex = "10000";

      const pressureFor = (event) => {
        if (event.pointerType === "pen") {
          const pressure = Number(event.pressure);
          if (Number.isFinite(pressure)) return Math.min(1, Math.max(0, pressure));
          return 0;
        }
        return this.simulatedPressure;
      };
      const releasePointer = (event) => {
        if (pad.hasPointerCapture(event.pointerId)) pad.releasePointerCapture(event.pointerId);
        this.testPointerId = null;
      };

      pad.addEventListener("pointerdown", (event) => {
        if (this.testPointerId !== null || !event.isPrimary || event.button !== 0) return;
        event.preventDefault();
        this.testPointerId = event.pointerId;
        try { pad.setPointerCapture(event.pointerId); } catch (error) { console.error(error); }
        const pressure = pressureFor(event);
        this.testPie.arm({ clientX: event.clientX, clientY: event.clientY, pressure });
        this.setStatus(`Давление ${pressure.toFixed(2)} · ${this.stateLabel()}`);
      });
      pad.addEventListener("pointermove", (event) => {
        if (event.pointerId !== this.testPointerId) return;
        event.preventDefault();
        const pressure = pressureFor(event);
        this.testPie.move({ clientX: event.clientX, clientY: event.clientY, pressure });
        this.setStatus(`Давление ${pressure.toFixed(2)} · ${this.stateLabel()}`);
      });
      pad.addEventListener("pointerrawupdate", (event) => {
        if (event.pointerId !== this.testPointerId) return;
        const pressure = pressureFor(event);
        this.testPie.updatePressure(pressure);
        this.setStatus(`Давление ${pressure.toFixed(2)} · ${this.stateLabel()}`);
      });
      const end = (event) => {
        if (event.pointerId !== this.testPointerId) return;
        const pressure = pressureFor(event);
        const result = this.testPie.release({ clientX: event.clientX, clientY: event.clientY, pressure });
        releasePointer(event);
        if (result?.kind === "menu") {
          this.setStatus(result.selection
            ? `Выбран сектор: ${SECTOR_LABELS[result.selection] || result.selection}.`
            : "Меню закрыто без выбора.");
          return;
        }
        this.setStatus("Pie-menu не открылось.");
      };
      pad.addEventListener("pointerup", end);
      pad.addEventListener("pointercancel", end);
      pad.addEventListener("lostpointercapture", end);
    }

    stateLabel() {
      return STATE_LABELS[this.testPie?.stateName] || "ожидание";
    }

    setStatus(text) {
      if (this.statusEl) this.statusEl.textContent = text;
    }
  };
}

module.exports = { createPieSettingsModal };
