const { PressurePieMenu, PIE_DEFAULTS, normalizePieSettings } = require("./pie-menu");
const { PenSettingsPopover } = require("./pen-settings-popover");
const { normalizePenSettings } = require("./pen-settings");
const { colorLabel } = require("../engine/color-values");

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

function createPieSettingsModal(Modal, Setting, setIcon) {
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
      this.nativeStatusEl = null;
      this.unsubscribeNativeStatus = null;
      this.pressureSource = "pointer";
    }

    onOpen() {
      this.modalEl?.classList.add("graphite-pie-settings-modal");
      this.display();
    }

    onClose() {
      this.smoothingPanel?.destroy(); this.smoothingPanel = null;
      this.removeTestInput?.();
      this.removeTestInput = null;
      this.unsubscribeNativeStatus?.();
      this.unsubscribeNativeStatus = null;
      this.testPie?.destroy();
      this.testPie = null;
      this.testPointerId = null;
      if (this.saveTimer) {
        window.clearTimeout(this.saveTimer);
        this.saveTimer = null;
        this.plugin.updatePieSettings(this.settings);
      }
      this.contentEl.empty();
      if (this.plugin.pieSettingsModal === this) this.plugin.pieSettingsModal = null;
    }

    display() {
      this.smoothingPanel?.destroy(); this.smoothingPanel = null;
      this.removeTestInput?.();
      this.removeTestInput = null;
      this.unsubscribeNativeStatus?.();
      this.unsubscribeNativeStatus = null;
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
      const heading = panel.createEl("h3", { text: "Тестовое поле" });
      heading.id = "graphite-pie-test-label";
      panel.createEl("p", {
        cls: "graphite-pie-test-hint",
        text: "Нажмите и удерживайте в поле. Перо использует реальное давление; для мыши задайте давление ниже. Нижняя кнопка / Space переключает раздел. Подписи появляются при наведении. Выберите настройку пера, оторвите перо и настройте отдельным касанием. Плашки с крестиком за кольцом сбрасывают изменённые ширину, сглаживание и цвет при отрыве над ними. Настройки общие для всех рисунков; текстовыделитель здесь только показывает выбор инструмента."
      });
      const pad = panel.createDiv({ cls: "graphite-pie-test-pad" });
      pad.tabIndex = 0;
      // Obsidian turns aria-label into a hover tooltip. Reference the visible
      // heading instead so the pad stays named without obscuring pen debugging.
      pad.setAttribute("aria-labelledby", heading.id);
      this.statusEl = panel.createEl("p", {
        cls: "graphite-pie-test-status",
        text: "Готово к проверке."
      });
      this.nativeStatusEl = panel.createEl("p", { cls: "graphite-pie-native-status" });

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

      const nativePressure = this.plugin?.getPenPressureSource?.();
      this.unsubscribeNativeStatus = nativePressure?.subscribeStatus?.(diagnostics => this.setNativeStatus(diagnostics));
      if (!nativePressure) this.setNativeStatus(null);
      const doc = pad.ownerDocument, win = doc.defaultView;
      this.testPenId = "primary-pen";
      this.smoothingPanel = new PenSettingsPopover({ svg: pad, scrollEl: panel, contentEl: panel, plugin: this.plugin, motionQuery: win.matchMedia?.("(prefers-reduced-motion: reduce)"),
        isPanPointer: event => (event.buttons & 2) !== 0 || event.button === 2 }, {
        getSettings: () => this.plugin?.penSettings,
        commit: async partial => {
          await this.plugin.updatePenSettings(partial);
          this.refreshPenSettings(); const settings = normalizePenSettings(this.plugin.penSettings);
          this.setStatus(`Перо: ${settings.width} px · сглаживание ${settings.smoothing}% · ${settings.penType === "handwriting" ? "рукописное" : "стандартное"} · ${colorLabel(settings.color)}. Применяется к новым штрихам.`);
        },
        onError: () => this.setStatus("Не удалось сохранить настройку пера. Восстановлено сохранённое значение.")
      });
      this.testPie = new PressurePieMenu(this.contentEl, {
        setIcon,
        settings: this.settings,
        nativePressure,
        onRelease: result => finishRelease(result),
        onReleasePending: () => releasePointer({ pointerId: this.testPointerId }),
        getPenSettings: () => this.plugin?.penSettings,
        getPenId: () => this.testPenId,
        onSettingPreview: (sector, center) => this.smoothingPanel?.preview(sector, center),
        onPressure: (pressure, source) => {
          this.pressureSource = source;
          this.setPressureStatus(pressure);
        },
        onOpen: () => this.setStatus("Меню открыто — выберите сектор. Кнопка / Space — настройки."),
        onSectionChange: section => this.setStatus(section === "settings" ? "Настройки пера: сверху — ширина, справа вверх — сглаживание, справа вниз — цвет, снизу — вид пера; слева вверх — акцентная ручка. Отрыв закрепляет панель." : "Инструменты — выберите сектор.")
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
        this.testPointerId = null;
        if (pad.hasPointerCapture(event.pointerId)) pad.releasePointerCapture(event.pointerId);
      };
      const finishRelease = result => {
        if (!result?.passive) releasePointer({ pointerId: this.testPointerId });
        if (result?.kind === "menu") {
          if (result.resetId) {
            void this.smoothingPanel.resetSetting(result.resetId).catch(() => {}); return;
          }
          if (["smoothing", "width", "color", "penType"].includes(result.settingId)) {
            this.smoothingPanel.pin(this.testPie.menuCenter, result.settingId); this.setStatus(`${result.item.label}: новое касание редактирует. Esc отменяет; Space возвращает к полю.`); return;
          }
          if (result.action?.kind === "pen") {
            this.testPenId = result.action.penId;
            this.setStatus(this.testPenId === "highlighter-pen" ? "Выбран текстовыделитель. На рисунке он создаёт отдельные синие пометки; тестовое поле не изменяет документ." : this.testPenId === "accent-pen" ? "Выбрана акцентная ручка. Тестовое поле не изменяет документ." : "Выбрана основная ручка. Тестовое поле не изменяет документ."); return;
          }
          this.setStatus(result.item?.reserved ? `${result.item.label}: зарезервирован для будущих настроек пера.` : result.selection
            ? `Выбран сектор: ${SECTOR_LABELS[result.selection] || result.selection}.`
            : "Меню закрыто без выбора.");
          return;
        }
        this.setStatus("Pie-menu не открылось.");
      };
      const cancelContact = event => {
        this.testPie.cancel();
        releasePointer(event);
        this.setStatus("Меню отменено без выбора.");
      };
      const chordedTipUp = event => this.testPie.isOpen && this.testPie.sectionButton.isTipUp(event);
      const buttonPointer = event => {
        const previous = this.testPointerId, consumed = this.testPie.handleButtonPointer(event);
        if (this.testPie.isOpen && !this.testPie.pendingRelease && this.testPie.pointerId === event.pointerId) {
          this.testPointerId = event.pointerId;
          if (previous !== event.pointerId) {
            try { pad.setPointerCapture(event.pointerId); } catch (error) { console.error(error); }
          }
        }
        return consumed;
      };

      pad.addEventListener("pointerdown", (event) => {
        if (this.smoothingPanel.handlePointer(event)) return;
        const consumed = buttonPointer(event);
        if (this.testPie.isOpen && !this.testPie.pendingRelease && event.pointerId === this.testPointerId) {
          event.preventDefault();
          try { pad.setPointerCapture(event.pointerId); } catch (error) { console.error(error); }
          return;
        }
        if (consumed) return;
        if (this.testPointerId !== null || !event.isPrimary || event.button !== 0) return;
        event.preventDefault();
        pad.focus({ preventScroll: true });
        this.testPointerId = event.pointerId;
        try { pad.setPointerCapture(event.pointerId); } catch (error) { console.error(error); }
        const pressure = pressureFor(event);
        this.pressureSource = event.pointerType === "pen" ? "pointer" : "mouse";
        this.testPie.arm({ clientX: event.clientX, clientY: event.clientY, pressure,
          pointerType: event.pointerType, pointerId: event.pointerId, timeStamp: event.timeStamp });
        this.setPressureStatus(pressure);
      });
      pad.addEventListener("pointermove", (event) => {
        if (buttonPointer(event)) return;
        if (event.pointerId !== this.testPointerId) return;
        if (chordedTipUp(event)) { cancelContact(event); return; }
        event.preventDefault();
        this.testPie.move(event.pointerType === "pen" ? event : {
          clientX: event.clientX, clientY: event.clientY, pressure: pressureFor(event)
        });
        const pressure = event.pointerType === "pen" ? this.testPie.pressure : pressureFor(event);
        this.setPressureStatus(pressure);
      });
      pad.addEventListener("pointerrawupdate", (event) => {
        if (event.pointerType !== "pen") return;
        if (buttonPointer(event)) return;
        if (event.pointerId !== this.testPointerId) return;
        if (chordedTipUp(event)) { cancelContact(event); return; }
        if (this.testPie.isOpen) { this.testPie.move(event); return; }
        this.testPie.updatePointerPressure(event);
        const pressure = this.testPie.pressure;
        this.setPressureStatus(pressure);
      });
      const end = (event) => {
        if (buttonPointer(event)) return;
        if (event.pointerId !== this.testPointerId) return;
        if (event.type !== "pointerup") {
          cancelContact(event);
          return;
        }
        const pressure = pressureFor(event);
        const result = this.testPie.release({ clientX: event.clientX, clientY: event.clientY, pressure });
        finishRelease(result);
      };
      pad.addEventListener("pointerup", end);
      pad.addEventListener("pointercancel", end);
      pad.addEventListener("lostpointercapture", end);
      pad.addEventListener("pointerout", event => { if (event.relatedTarget === null) end(event); });
      pad.addEventListener("contextmenu", event => { this.testPie.handleContextMenu(event); event.preventDefault(); });
      const keyDown = event => {
        if (this.smoothingPanel?.keyDown(event)) return;
        if (event.code === "Escape" && (this.testPointerId !== null || this.testPie.pendingRelease?.passive)) {
          event.preventDefault(); event.stopPropagation?.();
          cancelContact({ pointerId: this.testPointerId });
        } else this.testPie?.keyDown(event);
      };
      const keyUp = event => this.smoothingPanel?.keyUp(event) || this.testPie?.keyUp(event);
      const blur = () => {
        this.smoothingPanel?.reset();
        this.testPie?.cancel();
        this.testPie?.sectionButton.reset({ preserveRelease: true });
        if (this.testPointerId !== null) releasePointer({ pointerId: this.testPointerId });
      };
      win.addEventListener("keydown", keyDown, true);
      win.addEventListener("keyup", keyUp, true);
      win.addEventListener("blur", blur);
      const resize = () => { this.smoothingPanel?.reset(); this.testPie?.cancel(); if (this.testPointerId !== null) releasePointer({ pointerId: this.testPointerId }); };
      win.addEventListener("resize", resize);
      const pointerEvents = ["pointerdown", "pointermove", "pointerrawupdate", "pointerup", "pointercancel", "lostpointercapture"];
      const pointer = event => {
        if (event.type === "pointerdown" && this.testPie.pendingRelease?.passive && !pad.contains(event.target)) this.testPie.cancel();
        this.smoothingPanel?.handlePointer(event);
      };
      for (const type of pointerEvents) doc.addEventListener?.(type, pointer, true);
      this.removeTestInput = () => {
        win.removeEventListener("keydown", keyDown, true);
        win.removeEventListener("keyup", keyUp, true);
        win.removeEventListener("blur", blur);
        win.removeEventListener("resize", resize);
        for (const type of pointerEvents) doc.removeEventListener?.(type, pointer, true);
      };
    }

    setHuionFix(huionFix) {
      this.settings = normalizePieSettings({ ...this.settings, huionFix });
      this.testPie?.setSettings(this.settings);
    }

    refreshPenSettings() { this.testPie?.refreshPenSettings(); this.smoothingPanel?.refresh(); }

    stateLabel() {
      return STATE_LABELS[this.testPie?.stateName] || "ожидание";
    }

    setPressureStatus(pressure) {
      const source = this.pressureSource === "native" ? " · Windows Raw Input" : "";
      this.setStatus(`Давление ${pressure.toFixed(2)} · ${this.stateLabel()}${source}`);
      if (this.pressureSource === "native" && this.nativeStatusEl) {
        this.nativeStatusEl.textContent = "Windows Raw Input: нативное давление принято в активном контакте.";
      }
    }

    setNativeStatus(diagnostics) {
      if (!this.nativeStatusEl) return;
      if (!diagnostics) {
        this.nativeStatusEl.textContent = "Windows Raw Input не используется на этой платформе.";
      } else if (diagnostics.status === "queued") {
        this.nativeStatusEl.textContent = "Windows Raw Input: фоновый запуск запланирован; обычный ввод уже работает.";
      } else if (diagnostics.status === "starting") {
        this.nativeStatusEl.textContent = "Windows Raw Input: запуск PowerShell и компиляция helper…";
      } else if (diagnostics.status === "ready") {
        const devices = diagnostics.devices === null ? "число HID-устройств неизвестно" : `HID-устройств: ${diagnostics.devices}`;
        const reports = diagnostics.receivedPressure ? "; отчёты давления получены" : "; отчётов давления пока нет";
        this.nativeStatusEl.textContent = `Windows Raw Input: готов; ${devices}${reports}.`;
      } else if (diagnostics.status === "unavailable") {
        this.nativeStatusEl.textContent = `Windows Raw Input недоступен: ${diagnostics.error || "причина не определена"}`;
      } else {
        this.nativeStatusEl.textContent = "Windows Raw Input: ожидание открытия Pie-поверхности.";
      }
    }

    setStatus(text) {
      if (this.statusEl) this.statusEl.textContent = text;
    }
  };
}

module.exports = { createPieSettingsModal };
