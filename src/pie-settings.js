const { tr } = require("../engine/i18n");
const { PressurePieMenu, PIE_DEFAULTS, normalizePieSettings, supportsIntentHold } = require("./pie-menu");
const { PenSettingsPopover } = require("./pen-settings-popover");
const { normalizePenSettings } = require("./pen-settings");
const { colorLabel } = require("../engine/color-values");
const { isSettingsControl } = require("./settings/overlays");
const { bindingLabel } = require('./input/binding-codes');

const STATE_LABELS = {
  get idle() { return tr("ожидание", "waiting"); },
  get armed() { return tr("ожидание", "waiting"); },
  get holding() { return tr("выдержка", "holding"); },
  get charging() { return tr("загрузка", "filling"); },
  get open() { return tr("меню открыто", "menu open"); },
  get closing() { return tr("закрытие", "closing"); }
};

function createPieSettingsModal(Modal, Setting, setIcon) {
  return class PieSettingsModal extends Modal {
    constructor(app, plugin) {
      super(app);
      this.plugin = plugin;
      this.settings = normalizePieSettings(plugin?.debugSettings?.pieMenu);
      this.simulatedPressure = this.settings.mousePressure;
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
      const win=this.contentEl.ownerDocument?.defaultView||globalThis;win.clearTimeout(this.pressureTimer);this.pressureTimer=null;
      this.resizeObserver?.disconnect();
      this.motionQuery?.destroy?.();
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
      this.contentEl.createEl("h2", { text: tr("Pie-menu по давлению", "Open the pie menu with pressure") });
      this.contentEl.createEl("p", {
        cls: "graphite-pie-settings-hint",
        text: tr("Настройте порог, задержки и мёртвые зоны, затем проверьте жест в тестовом поле.", "Adjust pressure, timing, and movement limits, then try the gesture on the test pad.")
      });

      const grid = this.contentEl.createDiv({ cls: "graphite-pie-settings-grid" });
      const controls = grid.createDiv({ cls: "graphite-pie-settings-controls" });
      const panel = grid.createDiv({ cls: "graphite-pie-test-panel" });

      controls.createEl("h3", { text: tr("Давление", "Pressure") });
      this.addSlider(controls, {
        key: "minPressure",
        name: tr("Порог давления", "Pressure threshold"),
        desc: tr("Нажим для появления индикатора после выдержки.", "Pressure needed to show the indicator after the hold delay."),
        min: 0.05,
        max: 0.95,
        step: 0.01,
        format: (value) => value.toFixed(2)
      });
      if (supportsIntentHold(this.plugin.settings?.pressureSource)) {
        this.addSlider(controls, {
          key: "intentMinPressure",
          name: tr("Минимальный порог Intent Hold", "Intent Hold minimum pressure"),
          desc: tr("До какого нажима снижать порог, если показания пера перестали поступать.", "How low the threshold can drop when pen readings stop."),
          min: 0, max: this.settings.minPressure, step: 0.01,
          format: (value) => value.toFixed(2)
        });
        this.addSlider(controls, {
          key: "intentPacketLimit",
          name: tr("Пакеты компенсации", "Compensation packets"),
          desc: tr("Касание считается первым пакетом. 0 отключает Intent Hold.", "Contact counts as the first packet. Set to 0 to turn off Intent Hold."),
          min: 0, max: 20, step: 1, format: String
        });
      }
      this.addSlider(controls, {
        key: "maxPressure",
        name: tr("Давление максимальной скорости", "Pressure for fastest opening"),
        desc: tr("При этом давлении загрузка идёт с минимальной длительностью.", "At this pressure, the indicator fills as quickly as possible."),
        min: 0.35,
        max: 1,
        step: 0.01,
        format: (value) => value.toFixed(2)
      });

      controls.createEl("h3", { text: tr("Задержка и загрузка", "Hold and fill times") });
      this.addSlider(controls, {
        key: "holdDelayMs",
        name: tr("Тихая выдержка", "Hold delay"),
        desc: tr("Сколько миллисекунд удерживать давление до появления индикатора.", "How long to hold the pen still before the indicator appears, in milliseconds."),
        min: 0,
        max: 1500,
        step: 10,
        format: (value) => tr("{0} мс", "{0} ms", Math.round(value))
      });
      this.addSlider(controls, {
        key: "slowMs",
        name: tr("Заполнение при пороге", "Fill time at threshold"),
        desc: tr("Длительность заполнения на минимальном рабочем давлении.", "How long the indicator takes to fill at the lowest pressure that opens the menu."),
        min: 50,
        max: 1500,
        step: 10,
        format: (value) => tr("{0} мс", "{0} ms", Math.round(value))
      });
      this.addSlider(controls, {
        key: "fastMs",
        name: tr("Заполнение при максимуме", "Fill time at maximum pressure"),
        desc: tr("Длительность заполнения на максимальном давлении.", "How long the indicator takes to fill when you press firmly."),
        min: 20,
        max: 800,
        step: 10,
        format: (value) => tr("{0} мс", "{0} ms", Math.round(value))
      });

      controls.createEl("h3", { text: tr("Мёртвые зоны", "Dead zones") });
      this.addSlider(controls, {
        key: "holdDeadZonePx",
        name: tr("Зона тихой выдержки", "Movement during hold"),
        desc: tr("Допустимое смещение до появления индикатора.", "How far the pen can move before the indicator appears."),
        min: 0,
        max: 20,
        step: 0.1,
        format: (value) => `${value.toFixed(1)} px`
      });
      this.addSlider(controls, {
        key: "loadDeadZonePx",
        name: tr("Зона загрузки", "Movement during fill"),
        desc: tr("Допустимое смещение во время заполнения индикатора.", "How far the pen can move while the indicator fills."),
        min: 0,
        max: 40,
        step: 0.5,
        format: (value) => `${value.toFixed(1)} px`
      });
      this.addSlider(controls, {
        key: "menuDeadZonePx",
        name: tr("Зона центра меню", "Neutral center"),
        desc: tr("Радиус центра, в котором сектор не выбирается.", "The radius of the center area where no sector is selected."),
        min: 0,
        max: 80,
        step: 1,
        format: (value) => `${Math.round(value)} px`
      });

      new Setting(controls)
        .setName(tr("Сбросить", "Reset"))
        .setDesc(tr("Вернуть значения pie-menu по умолчанию.", "Restore the default pie menu settings."))
        .addButton((button) => button.setButtonText(tr("Сбросить", "Reset")).onClick(() => {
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
      setting.addSlider((slider) => {
        if (options.key === 'intentMinPressure') this.syncIntentSlider = () => {
          const { minPressure, intentMinPressure } = this.settings;
          slider.setLimits(options.min, minPressure, options.step).setValue(intentMinPressure);
          setting.setName(`${options.name}: ${options.format(intentMinPressure)}`);
        };
        slider.setLimits(options.min, options.max, options.step)
        .setValue(value)
        .onChange((next) => {
          setting.setName(`${options.name}: ${options.format(next)}`);
          this.update({ [options.key]: next });
          if (options.key === 'minPressure') this.syncIntentSlider?.();
        });
      });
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
      const heading = panel.createEl("h3", { text: tr("Тестовое поле", "Test pad") });
      heading.id = "graphite-pie-test-label";
      const pad = panel.createDiv({ cls: "graphite-pie-test-pad" });
      const placeholder=pad.createDiv({cls:"graphite-pie-test-placeholder",text:tr("Нажмите и удерживайте", "Press and hold")});placeholder.setAttribute("aria-hidden","true");
      pad.tabIndex = 0;
      // Obsidian turns aria-label into a hover tooltip. Reference the visible
      // heading instead so the pad stays named without obscuring pen debugging.
      pad.setAttribute("aria-labelledby", heading.id);
      this.statusEl = panel.createEl("p", {
        cls: "graphite-pie-test-status",
        text: tr("Готово к проверке.", "Ready when you are.")
      });
      this.nativeStatusEl = panel.createEl("p", { cls: "graphite-pie-native-status" });
      this.layoutStatusEl=panel.createEl("p",{cls:"graphite-pie-layout-status"});this.layoutStatusEl.setAttribute("role","status");
      this.stageStatusEl=panel.createEl("span",{cls:"graphite-settings-live"});this.stageStatusEl.setAttribute("role","status");
      const stages=panel.createEl("p",{cls:"graphite-pie-stages",text:tr("Нажим → выдержка → заполнение → выбор", "Press → Hold → Fill → Select")});stages.setAttribute("aria-hidden","true");

      const help=panel.createEl("details",{cls:"graphite-pie-test-hint"});help.createEl("summary",{text:tr("Как проверить жест", "How to try it")});
      const input={...(this.plugin?.settings?.input || require('./input/input-profile').INPUT_DEFAULTS)};
      const instructions=help.createEl('p');
      this.syncInput=()=>{
        if (this.testPointerId!=null || this.testPie?.isActive || this.testPie?.pendingRelease || this.smoothingPanel?.pinned) return;
        Object.assign(input,this.plugin?.settings?.input);
        instructions.textContent=tr("Перо использует реальное давление; для мыши задайте его ползунком. Кнопка пера или {0} переключает раздел. Выберите настройку пера, оторвите перо и настройте отдельным касанием. Плашки за кольцом сбрасывают ширину, сглаживание и цвет. Выбор инструмента изолирован от холста.", "Your pen uses real pressure. For a mouse, set the pressure with the slider. Press the pen button or {0} to switch pages. To adjust a pen setting, point to it, lift your pen, then touch down again. The tabs outside the ring reset width, smoothing, and color. Feel free to experiment here. Your drawing won’t change.", bindingLabel(input.lower));
      };
      this.syncInput();

      const nativePressure = this.plugin?.getPenPressureSource?.();
      this.unsubscribeNativeStatus = nativePressure?.subscribeStatus?.(diagnostics => this.setNativeStatus(diagnostics));
      if (!nativePressure) this.setNativeStatus(null);
      const doc = pad.ownerDocument, win = doc.defaultView;
      this.testPenId = "primary-pen";
      this.smoothingPanel = new PenSettingsPopover({ svg: pad, scrollEl: panel, contentEl: panel, overlayHost:this.overlayHost, plugin: this.plugin, motionQuery: this.motionQuery||win.matchMedia?.("(prefers-reduced-motion: reduce)"),
        input, isPanPointer: event => (event.buttons & 2) !== 0 || event.button === 2 }, {
        getSettings: () => this.plugin?.penSettings,
        getDefaults: () => this.plugin?.settings?.penDefaults,
        commit: async partial => {
          await this.plugin.updatePenSettings(partial);
          this.refreshPenSettings(); const settings = normalizePenSettings(this.plugin.penSettings);
          this.setStatus(tr("Перо: {0} px · сглаживание {1}% · {2} · {3}. Применяется к новым штрихам.", "Pen: {0} px · {1}% smoothing · {2} · {3}. Applies to new strokes.", settings.width, settings.smoothing, settings.penType === "handwriting" ? tr("рукописное", "handwriting") : tr("стандартное", "standard"), colorLabel(settings.color)));
        },
        onError: () => this.setStatus(tr("Не удалось сохранить настройку пера. Восстановлено сохранённое значение.", "Couldn’t save this pen setting. Graphite restored the previous value."))
      });
      this.testPie = new PressurePieMenu(this.contentEl, {
        input,
        motionQuery:this.motionQuery,
        setIcon,
        settings: this.settings,
        getPressureMode: () => this.plugin.settings?.pressureSource,
        layout: this.plugin?.settings?.pieLayout,
        appearance: this.plugin?.settings?.appearance,
        overlayHost: this.overlayHost,
        nativePressure,
        onRelease: result => finishRelease(result),
        onReleasePending: () => releasePointer({ pointerId: this.testPointerId }),
        getPenSettings: () => this.plugin?.penSettings,
        getPenDefaults: () => this.plugin?.settings?.penDefaults,
        getPenId: () => this.testPenId,
        onSettingPreview: (sector, center) => this.smoothingPanel?.preview(sector, center),
        onPressure: (pressure, source) => {
          this.pressureSource = source;
          this.setPressureStatus(pressure);
        },
        onOpen: () => {pad.classList.add("is-pie");this.setStatus(tr("Меню открыто — выберите сектор. Кнопка / {0} — другой режим.", "Choose a sector. Press the pen button or {0} to switch pages.", bindingLabel(input.lower)));},
        onPresentationEnd: () => pad.classList.remove("is-pie"),
        onSectionChange: section => this.setStatus(section === "settings" ? tr("Альт. режим — выберите сектор. Отрыв подтверждает действие или закрепляет настройку.", "Alternate page · Choose a sector. Lift your pen to use the tool or keep the setting open.") : tr("Основной режим — выберите сектор.", "Main page · Choose a sector."))
      });
      this.testPie.layer.classList.add("is-test");
      this.testPie.onLayoutApplied=()=>this.refreshLayoutStatus();

      const pressureFor = (event) => {
        if (event.pointerType === "pen") {
          const pressure = Number(event.pressure);
          if (Number.isFinite(pressure)) return Math.min(1, Math.max(0, pressure));
          return 0;
        }
        return normalizePieSettings(this.settings).mousePressure;
      };
      const releasePointer = (event) => {
        this.testPointerId = null;
        if (pad.hasPointerCapture(event.pointerId)) pad.releasePointerCapture(event.pointerId);
      };
      const finishRelease = result => {
        if (!result?.passive) releasePointer({ pointerId: this.testPointerId });
        if (result?.kind === "menu") {
          if (result.action?.kind === "noti") { this.setStatus("Noti"); return; }
          if (result.resetId) {
            void this.smoothingPanel.resetSetting(result.resetId).catch(() => {}); return;
          }
          if (["smoothing", "width", "color", "penType"].includes(result.settingId)) {
            this.smoothingPanel.pin(this.testPie.menuCenter, result.settingId); this.setStatus(tr("{0}: новое касание редактирует. Esc отменяет; {1} возвращает к полю.", "{0}: Touch down again to adjust. Press Esc to cancel or {1} to return to the test pad.", result.item.label, bindingLabel(input.lower))); return;
          }
          if (result.action?.kind === "pen") {
            this.testPenId = result.action.penId;
            this.setStatus(this.testPenId === "highlighter-pen" ? tr("Выбран текстовыделитель. На рисунке он создаёт отдельные синие пометки; тестовое поле не изменяет документ.", "Highlighter selected. On the canvas, it adds translucent blue highlights. Your drawing won’t change here.") : this.testPenId === "accent-pen" ? tr("Выбрана акцентная ручка. Тестовое поле не изменяет документ.", "Accent pen selected. Your drawing won’t change here.") : tr("Выбрана основная ручка. Тестовое поле не изменяет документ.", "Main pen selected. Your drawing won’t change here.")); return;
          }
          this.setStatus(result.item?.reserved ? tr("Пустой слот — меню закрыто без действия.", "Empty slot. The menu closed without selecting anything.") : result.selection
             ? tr("Выбрано действие: {0}.", "Selected: {0}.", result.item?.label || result.selection)
            : tr("Меню закрыто без выбора.", "Menu closed without a selection."));
          return;
        }
        this.setStatus(tr("Pie-menu не открылось.", "The pie menu didn’t open."));
      };
      const cancelContact = event => {
        this.testPie.cancel();
        releasePointer(event);
        this.setStatus(tr("Меню отменено без выбора.", "Canceled. Nothing selected."));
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
        this.syncInput();
        this.syncPressureSource?.();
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
        this.testPie.arm({ clientX: event.clientX, clientY: event.clientY, pressure, button:event.button, buttons:event.buttons,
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
        if(event.defaultPrevented||this.isActive?.()===false || isSettingsControl(event.target))return;
        if (this.smoothingPanel?.keyDown(event)) return;
        if (event.code === "Escape" && (this.testPointerId !== null || this.testPie.pendingRelease?.passive)) {
          event.preventDefault(); event.stopPropagation?.();
          cancelContact({ pointerId: this.testPointerId });
        } else this.testPie?.keyDown(event);
      };
      const keyUp = event => {if(event.defaultPrevented||this.isActive?.()===false || isSettingsControl(event.target))return;return this.smoothingPanel?.keyUp(event) || this.testPie?.keyUp(event);};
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
      this.resizeObserver=win.ResizeObserver?new win.ResizeObserver(()=>{const box=pad.getBoundingClientRect(),geometry=`${box.left}:${box.top}:${box.width}:${box.height}`;if(this.padGeometry&&this.padGeometry!==geometry)resize();this.padGeometry=geometry;}):null;this.resizeObserver?.observe(pad);
      const scroll=()=>{if(this.testPointerId!=null||this.testPie?.isActive||this.testPie?.pendingRelease)resize();};doc.addEventListener?.("scroll",scroll,true);
      const pointerEvents = ["pointerdown", "pointermove", "pointerrawupdate", "pointerup", "pointercancel", "lostpointercapture"];
      const pointer = event => {
        if(this.isActive?.()===false)return;
        if (event.type === "pointerdown" && this.testPie.pendingRelease?.passive && !pad.contains(event.target)) this.testPie.cancel();
        this.smoothingPanel?.handlePointer(event);
      };
      for (const type of pointerEvents) doc.addEventListener?.(type, pointer, true);
      this.suspend=blur;
      this.removeTestInput = () => {
        if (this.testPointerId !== null) releasePointer({pointerId:this.testPointerId});
        win.removeEventListener("keydown", keyDown, true);
        win.removeEventListener("keyup", keyUp, true);
        win.removeEventListener("blur", blur);
        win.removeEventListener("resize", resize);
        doc.removeEventListener?.("scroll",scroll,true);this.resizeObserver?.disconnect();
        for (const type of pointerEvents) doc.removeEventListener?.(type, pointer, true);
      };
    }

    setHuionFix(huionFix) {
      this.settings = normalizePieSettings({ ...this.settings, huionFix });
      this.testPie?.setSettings(this.settings);
    }

    refreshPenSettings() { this.testPie?.refreshPenSettings(); this.smoothingPanel?.refresh(); }

    stateLabel() {
      return STATE_LABELS[this.testPie?.stateName] || tr("ожидание", "waiting");
    }

    setPressureStatus(pressure) {
      pressure=Number.isFinite(pressure)?pressure:normalizePieSettings(this.settings).mousePressure;
      const win=this.contentEl.ownerDocument.defaultView,now=win.performance?.now?.()??Date.now(),state=this.stateLabel();
      if(this.lastStage!==state){this.lastStage=state;if(this.stageStatusEl)this.stageStatusEl.textContent=tr("Этап: {0}", "Stage: {0}", state);}
      this.queuedPressure=pressure;
      if(now-(this.lastPressureUpdate??-Infinity)<80&&this.lastDisplayedSource===this.pressureSource){if(this.pressureTimer==null)this.pressureTimer=win.setTimeout(()=>{this.pressureTimer=null;this.lastPressureUpdate=-Infinity;this.setPressureStatus(this.queuedPressure);},80);return;}
      win.clearTimeout(this.pressureTimer);this.pressureTimer=null;this.lastPressureUpdate=now;this.lastDisplayedSource=this.pressureSource;
      const source = this.pressureSource === "native" ? " · Windows Raw Input" : "";
      if(this.statusEl)this.statusEl.textContent=tr("Давление {0} · {1}{2}", "Pressure: {0} · {1}{2}", pressure.toFixed(2), state, source);
      if (this.pressureSource === "native" && this.nativeStatusEl) {
        this.nativeStatusEl.textContent = tr("Windows Raw Input: нативное давление принято в активном контакте.", "Windows Raw Input: Receiving pressure from the current pen contact.");
      }
    }

    setNativeStatus(diagnostics) {
      if (!this.nativeStatusEl) return;
      if (!diagnostics) {
        this.nativeStatusEl.textContent = tr("Windows Raw Input не используется на этой платформе.", "Windows Raw Input isn’t available on this platform.");
      } else if (diagnostics.status === "queued") {
        this.nativeStatusEl.textContent = tr("Windows Raw Input: фоновый запуск запланирован; обычный ввод уже работает.", "Windows Raw Input will start in the background. You can already write using standard input.");
      } else if (diagnostics.status === "starting") {
        this.nativeStatusEl.textContent = tr("Windows Raw Input: запуск PowerShell и компиляция helper…", "Windows Raw Input: Starting PowerShell and compiling the helper…");
      } else if (diagnostics.status === "ready") {
        const devices = diagnostics.devices === null ? tr("число HID-устройств неизвестно", "HID device count unknown") : tr("HID-устройств: {0}", "HID devices: {0}", diagnostics.devices);
        const reports = diagnostics.receivedPressure ? tr("; отчёты давления получены", "; pressure data received") : tr("; отчётов давления пока нет", "; no pressure data yet");
        this.nativeStatusEl.textContent = tr("Windows Raw Input: готов; {0}{1}.", "Windows Raw Input: Ready · {0}{1}.", devices, reports);
      } else if (diagnostics.status === "unavailable") {
        this.nativeStatusEl.textContent = tr("Windows Raw Input недоступен: {0}", "Windows Raw Input unavailable: {0}", diagnostics.error || tr("причина не определена", "unknown cause"));
      } else {
        this.nativeStatusEl.textContent = tr("Windows Raw Input: ожидание открытия Pie-поверхности.", "Windows Raw Input: Waiting for the pie menu to open.");
      }
    }

    setStatus(text) {
      const win=this.contentEl.ownerDocument?.defaultView;win?.clearTimeout(this.pressureTimer);this.pressureTimer=null;
      if (this.statusEl) this.statusEl.textContent = text;
      if(this.stageStatusEl)this.stageStatusEl.textContent=text;
    }
    setLayout(layout,{draft=false}={}) { this.layoutDraft=draft;this.testPie?.setLayout(layout);this.refreshLayoutStatus(); }
    refreshLayoutStatus() { if(this.layoutStatusEl)this.layoutStatusEl.textContent=this.testPie?.nextLayout?tr("Новая раскладка будет использована со следующего жеста", "The new layout takes effect on your next gesture"):this.layoutDraft?tr("Проверяется черновик · не применён", "Testing your draft · Not applied yet"):tr("Проверяется сохранённая раскладка", "Testing your saved layout"); }
  };
}

function mountPiePanel(container,plugin,{Setting,setIcon,overlayHost,isActive} = {}) {
  const Panel = createPieSettingsModal(class { constructor() { this.contentEl = container; } },Setting,setIcon);
  // Test pen settings are isolated even though the controller is shared with
  // the real menu. Choosing/resetting a pen in the sandbox writes nothing.
  const sandbox = Object.create(plugin);
  sandbox.penSettings = normalizePenSettings(plugin.penSettings);
  sandbox.updatePenSettings = async partial => { sandbox.penSettings = normalizePenSettings({...sandbox.penSettings,...partial}); };
  sandbox.getPenPressureSource = () => plugin.settings.pressureSource === "native" ? plugin.getPenPressureSource() : null;
  const panel = new Panel(plugin.app,sandbox); panel.overlayHost = overlayHost;panel.isActive=isActive;
  panel.settings=normalizePieSettings(plugin.settings.pieMenu);
  panel.motionQuery=new (require("./motion-preference").MotionPreference)(container.ownerDocument.defaultView,plugin.settings.animations!==false);
  panel.buildTestPanel(container);
  let source=sandbox.getPenPressureSource();
  panel.syncPressureSource=()=>{
    if(panel.testPointerId!=null || panel.testPie.isActive || panel.testPie.pendingRelease)return;
    const next=sandbox.getPenPressureSource();
    if(next===source)return;
    panel.unsubscribeNativeStatus?.();
    panel.testPie.pressureInput.setNativeSource(next);
    panel.unsubscribeNativeStatus=next?.subscribeStatus?.(status=>panel.setNativeStatus(status));
    if(!next)panel.setNativeStatus(null);
    source=next;
  };
  return panel;
}
module.exports = { createPieSettingsModal, mountPiePanel };
