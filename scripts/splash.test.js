const { test, expect } = require("bun:test");
require('../engine/i18n').setLanguage('ru');
const { SplashScreen, SPLASH_EXIT_MS } = require("../src/splash/screen");
const { SplashInputGate } = require("../src/splash/input-gate");
const { SPLASH_CATALOG, normalizeCatalog } = require("../src/splash/catalog");
const { splashIcon } = require("../src/splash/icons");
const { createReleaseModal, RELEASE_EXIT_MS } = require("../src/splash/release-modal");
const { fixture } = require("./splash-fixture");
const { SUPPORT_BEAT_MS, SUPPORT_PAUSE_MS, supportSessionFor } = require("../src/splash/support-feedback");
function harness(options = {}) {
  const h = fixture(), actions = [], errors = [], motion = new (require("../src/motion-preference").MotionPreference)(h.win);
  const screen = new SplashScreen(h.parent, { onAction: (action, source) => actions.push({ action, source }), motionQuery: motion, onError: error => errors.push(error), ...options });
  screen.update({ visible: true, selectedMode: "a4-grid" });
  return { ...h, screen, actions, errors, motion };
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

test("offline catalog preserves mode IDs, ordered actionable news and unavailable community destinations", () => {
  const catalog = normalizeCatalog();
  expect(catalog.choices.map(item => item.id)).toEqual(["a4-grid", "free-dots"]);
  expect(catalog.news.map(item => item.action.type)).toEqual(["release", "settings", "settings"]);
  const latest = catalog.releases[catalog.news[0].action.releaseId];
  expect(latest.version).toBe(require("../manifest.json").version);
  expect(latest.sections.length).toBeGreaterThan(0);
  expect(catalog.community.slice(1).map(item => item.href)).toEqual([null, null]);
  expect(catalog.releases["0.19.5"].sections.length).toBeGreaterThan(0);
  expect(catalog.newsTitle).toBe("Новости Allotrope");
});

test("invalid optional entries and empty news cannot prevent paper selection", () => {
  for (const news of [[], [null, {}, { id: "bad", title: "broken", action: { type: "release", releaseId: "missing" } }]]) {
    const h = harness({ catalog: { news } });
    expect(h.screen.element.querySelector(".graphite-splash-news")).toBeNull();
    expect(h.screen.canvasButtons.size).toBe(2);
    h.screen.canvasButtons.get("free-dots").click();
    expect(h.actions[0].action).toEqual({ type: "canvas", mode: "free-dots" }); h.screen.destroy();
  }
});

test("news normalization skips unknown actions, deduplicates IDs and caps the explicit valid order", () => {
  const item = (id, action = { type: "settings", category: "pie" }) => ({ id, title: id, action });
  const catalog = normalizeCatalog({ news: [item("bad", { type: "settings", category: "missing" }), item("a"), item("a"), item("b"), item("c"), item("d")] });
  expect(catalog.news.map(item => item.id)).toEqual(["a", "b", "c"]);
});

test("compact news executes its catalog action and keeps versions only in the catalog", () => {
  const h = harness();
  const buttons = h.screen.element.querySelectorAll(".graphite-splash-news-entry");
  buttons[1].click(); expect(h.actions[0]).toEqual({ action: { type: "settings", category: "appearance" }, source: buttons[1] });
  expect(buttons[1].textContent).not.toContain("0.18.7");
  expect(h.screen.catalog.news[1].version).toBe("0.18.7");
  for (const button of buttons) {
    expect(button.querySelector(".graphite-splash-version")).toBeNull();
    expect(button.querySelector(".graphite-splash-row-summary")).toBeNull();
  }
  for (const item of h.screen.element.querySelectorAll(".is-unavailable")) {
    expect(item.tagName).toBe("SPAN"); expect(item.getAttribute("href")).toBeNull(); expect(item.getAttribute("aria-label")).toContain("Скоро");
  }
  h.screen.destroy();
});

test("mouse, keyboard and pen activate paper and release buttons once and ignore pen click copies", async () => {
  for (const type of ["mouse", "pen", "keyboard"]) {
    const h = harness(), targets = [h.screen.canvasButtons.get("free-dots"), h.screen.element.querySelector(".graphite-splash-news-entry")];
    for (const button of targets) {
      if (type === "keyboard") button.click(); else h.tap(button, type);
      await flush();
    }
    expect(h.actions.map(item => item.action.type)).toEqual(["canvas", "release"]);
    h.screen.destroy();
  }
});

test("external news retains real links and opens once with pen, mouse and keyboard", () => {
  const catalog = { ...SPLASH_CATALOG, news: [{ id: "docs", title: "Docs", action: { type: "external", href: "https://example.com/docs" } }] };
  for (const type of ["pen", "mouse", "keyboard"]) {
    const h = harness({ catalog }), link = h.screen.element.querySelector(".graphite-splash-news-entry");
    expect(link.tagName).toBe("A"); expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    if (type === "keyboard") link.click(); else h.tap(link, type);
    expect(h.doc.opened).toEqual(["https://example.com/docs"]); expect(h.actions).toHaveLength(0); h.screen.destroy();
  }
});

test("support preserves the Lava top wordmark, accessible label and catalog destination", () => {
  const h = harness(), support = h.screen.element.querySelector(".graphite-splash-support");
  expect(support.querySelector(".graphite-splash-lava").textContent).toBe("Lava");
  expect(support.querySelector(".graphite-splash-top").textContent).toBe("top");
  expect(support.getAttribute("aria-label")).toBe("Поддержать · Lava top");
  expect(support.querySelector(".graphite-splash-support-label").textContent).toBe("Поддержать");
  expect(support.querySelector(".graphite-splash-support-label").querySelector("svg")).toBeTruthy();
  h.tap(support, "pen"); h.advance(SUPPORT_BEAT_MS + SUPPORT_PAUSE_MS);
  expect(h.doc.opened).toEqual([SPLASH_CATALOG.support.href]); h.screen.destroy();
});

test("support opens once only after its heart beat, curved sparks and short pause for mouse, pen and keyboard", () => {
  for (const type of ["mouse", "pen", "keyboard"]) {
    const h = harness(), link = h.screen.element.querySelector(".graphite-splash-support");
    if (type === "keyboard") link.click(); else h.tap(link, type);
    expect(h.doc.opened).toEqual([]); expect(link.classList.contains("is-celebrating")).toBe(true);
    expect(link.querySelector(".graphite-splash-support-sparks").querySelectorAll("path")).toHaveLength(6);
    link.click(); h.advance(SUPPORT_BEAT_MS - 1); expect(h.doc.opened).toEqual([]);
    h.advance(1); expect(link.classList.contains("is-celebrating")).toBe(false);
    h.advance(SUPPORT_PAUSE_MS - 1); expect(h.doc.opened).toEqual([]);
    h.advance(1); expect(h.doc.opened).toEqual([SPLASH_CATALOG.support.href]);
    expect(link.getAttribute("aria-busy")).toBeNull(); expect(h.timers.size).toBe(0); h.screen.destroy();
  }
});

test("support skips motion when disabled, and a live preference change finishes the beat without duplicate navigation", () => {
  for (const live of [false, true]) {
    const h = harness(), link = h.screen.element.querySelector(".graphite-splash-support");
    if (!live) h.motion.setEnabled(false);
    link.click(); if (live) { h.advance(100); h.motion.setEnabled(false); }
    expect(link.classList.contains("is-celebrating")).toBe(false);
    h.advance(SUPPORT_PAUSE_MS - 1); expect(h.doc.opened).toEqual([]);
    h.advance(1); expect(h.doc.opened).toHaveLength(1); h.advance(1000);
    expect(h.doc.opened).toHaveLength(1); h.screen.destroy();
  }
});

test("support keeps the accepted heart filled across sheets and new screens for this app session only", () => {
  const app = {}, session = supportSessionFor(app), first = harness({ supportSession: session }), second = harness({ supportSession: session });
  const link = first.screen.supportFeedback.link, other = second.screen.supportFeedback.link;
  expect(link.classList.contains("is-supported")).toBe(false);
  const press = first.pointer(link); first.doc.emit("pointercancel", { pointerId: press.pointerId }); first.release(link, press);
  expect(session.supported).toBe(false);
  link.click();
  expect(link.classList.contains("is-supported")).toBe(true); expect(other.classList.contains("is-supported")).toBe(true);
  first.advance(SUPPORT_BEAT_MS + SUPPORT_PAUSE_MS);
  expect(first.doc.opened).toHaveLength(1); expect(link.classList.contains("is-support-active")).toBe(false);
  expect(link.classList.contains("is-supported")).toBe(true);
  first.screen.update({ visible: false }); first.screen.update({ visible: true });
  expect(link.classList.contains("is-supported")).toBe(true);
  first.screen.destroy(); second.screen.destroy(); expect(session.listeners.size).toBe(0);
  const reopened = harness({ supportSession: supportSessionFor(app) }), fresh = harness({ supportSession: supportSessionFor({}) });
  expect(reopened.screen.supportFeedback.link.classList.contains("is-supported")).toBe(true);
  expect(fresh.screen.supportFeedback.link.classList.contains("is-supported")).toBe(false);
  reopened.screen.destroy(); fresh.screen.destroy(); expect(session.listeners.size).toBe(0);
});

test("support never follows a delayed link after hiding, destroying, disconnecting or moving the screen", () => {
  for (const cancel of [
    h => h.screen.update({ visible: false }),
    h => h.screen.destroy(),
    h => h.screen.element.remove(),
    h => {
      const next = fixture(), adopt = el => { el.ownerDocument = next.doc; for (const child of el.children) adopt(child); };
      adopt(h.screen.element); h.screen.syncDocument();
    }
  ]) {
    const h = harness(), link = h.screen.element.querySelector(".graphite-splash-support"); link.click();
    cancel(h); h.advance(SUPPORT_BEAT_MS + SUPPORT_PAUSE_MS + 100);
    expect(h.doc.opened).toEqual([]); expect(link.classList.contains("is-celebrating")).toBe(false);
    h.screen.destroy(); expect(h.timers.size).toBe(0);
  }
});

test("movement, barrel buttons, cancellation, blur and hiding cancel a pending pen press", () => {
  for (const cancel of [
    h => h.doc.emit("pointermove", { pointerId: 1, buttons: 1, clientX: 40, clientY: 20 }),
    h => h.doc.emit("pointermove", { pointerId: 1, buttons: 3, clientX: 20, clientY: 20 }),
    h => h.doc.emit("pointercancel", { pointerId: 1 }),
    h => h.win.emit("blur"),
    h => { h.screen.update({ visible: false }); h.screen.update({ visible: true }); }
  ]) {
    const h = harness(), button = h.screen.canvasButtons.get("a4-grid"), event = h.pointer(button);
    cancel(h); h.release(button, event); expect(h.actions).toHaveLength(0); h.screen.destroy();
  }
});

test("hiding releases controls immediately but fades before hiding and restoring canvas focus", () => {
  let focused = 0; const h = harness({ onHideFocus: () => focused++ }), button = h.screen.canvasButtons.get("a4-grid");
  button.focus(); h.pointer(button);
  h.screen.update({ visible: false, selectedMode: "free-dots" });
  expect(h.screen.element.hidden).toBe(false); expect(h.screen.element.inert).toBe(true);
  expect(h.screen.element.classList.contains("is-leaving")).toBe(true); expect(h.screen.blocksInput).toBe(true);
  expect(button.hasPointerCapture(1)).toBe(false); expect(h.doc.listenerCount()).toBe(0); expect(h.win.listenerCount()).toBe(0); expect(focused).toBe(0);
  h.advance(SPLASH_EXIT_MS); expect(h.screen.element.hidden).toBe(true); expect(h.screen.blocksInput).toBe(false); expect(focused).toBe(1);
  expect(button.getAttribute("aria-pressed")).toBe("false"); h.screen.destroy();
});

test("splash entrance stays armed after completion, without replaying during routine hint or tab notifications", () => {
  const h = harness(), screen = h.screen, documentKey = {};
  expect(screen.element.classList.contains("is-entering")).toBe(true); expect(screen.blocksInput).toBe(true);
  screen.update({ visible: true, documentKey });
  screen.canvasButtons.get("a4-grid").focus();
  screen.element.emit("animationend", { target: screen.canvasButtons.get("a4-grid"), animationName: "graphite-splash-enter" });
  expect(screen.element.classList.contains("is-entering")).toBe(true);
  screen.element.emit("animationend", { animationName: "graphite-splash-enter" });
  expect(screen.enterWindow).toBeNull();
  const animations = [], animation = { animationName: "graphite-splash-enter", cancel: () => animations.push("cancel") };
  screen.element.getAnimations = () => [animation];
  screen.update({ visible: true, documentKey, selectedMode: "free-dots" });
  screen.enter(); expect(animations).toEqual([]);
  expect(screen.element.classList.contains("is-entering")).toBe(true);
  screen.update({ visible: true, documentKey: {} });
  expect(animations).toEqual(["cancel"]);
  expect(screen.element.classList.contains("is-entering")).toBe(true);
  expect(h.doc.activeElement).toBe(screen.canvasButtons.get("a4-grid"));
  screen.update({ visible: false }); expect(screen.element.classList.contains("is-entering")).toBe(false);
  screen.update({ visible: true }); expect(screen.element.classList.contains("is-entering")).toBe(true);
  screen.destroy(); expect(h.timers.size).toBe(0);
});

test("reduced motion and document migration finish a splash entrance without hiding or replaying it", () => {
  const h = harness(); h.motion.setEnabled(false);
  expect(h.screen.element.classList.contains("is-entering")).toBe(false); expect(h.screen.visible).toBe(true);
  h.screen.enter(); expect(h.screen.element.classList.contains("is-entering")).toBe(false);
  h.motion.setEnabled(true); expect(h.screen.element.classList.contains("is-entering")).toBe(true);
  h.screen.finishEnter();
  h.screen.enter(); expect(h.screen.element.classList.contains("is-entering")).toBe(true);
  const next = fixture(), adopt = element => { element.ownerDocument = next.doc; for (const child of element.children) adopt(child); };
  adopt(h.screen.element); h.screen.syncDocument();
  expect(h.screen.element.classList.contains("is-entering")).toBe(false); expect(h.screen.visible).toBe(true);
  h.screen.destroy(); expect(h.doc.listenerCount()).toBe(0); expect(next.doc.listenerCount()).toBe(0);
});

test("reopening cancels an exit, while disabling motion or destroying finishes it and frees its timer", () => {
  for (const finish of [h => h.motion.setEnabled(false), h => h.screen.destroy()]) {
    const h = harness(); h.screen.update({ visible: false }); h.advance(60);
    h.screen.update({ visible: true }); h.advance(SPLASH_EXIT_MS);
    expect(h.screen.element.hidden).toBe(false); expect(h.screen.visible).toBe(true); expect(h.timers.size).toBe(0);
    h.screen.update({ visible: false }); finish(h);
    expect(h.screen.element.hidden).toBe(true); expect(h.screen.blocksInput).toBe(false); expect(h.timers.size).toBe(0);
    h.screen.destroy();
  }
});

test("splash blocks wheel, canvas keys, HUD and the complete first mouse/right/pen contact through its fade", () => {
  for (const [pointerType, button] of [["mouse", 0], ["mouse", 2], ["pen", 0]]) {
    let gate; const h = harness({ onStateChange: () => gate?.sync() }), canvas = h.parent.appendChild(h.doc.createElement("div"));
    gate = new SplashInputGate(h.parent, h.screen, { targets: () => [canvas], onDismiss: () => h.screen.update({ visible: false }) });
    expect(canvas.inert).toBe(true); expect(gate.veil.hidden).toBe(false);
    expect(h.parent.emit("wheel", { target: gate.veil, deltaY: 40 }).defaultPrevented).toBe(true);
    expect(h.win.emit("keydown", { target: h.doc.body, key: " ", code: "Space" }).defaultPrevented).toBe(true);
    expect(h.win.emit("keydown", { target: h.doc.body, key: "Tab" }).defaultPrevented).toBeUndefined();
    const source = h.screen.canvasButtons.get("a4-grid");
    expect(h.win.emit("keydown", { target: source, key: " " }).defaultPrevented).toBeUndefined();
    const pointer = { target: gate.veil, pointerId: 17, pointerType, button, buttons: button === 2 ? 2 : 1, isPrimary: true };
    expect(h.win.emit("pointerdown", pointer).defaultPrevented).toBe(true);
    expect(h.screen.visible).toBe(false); expect(h.screen.leaving).toBe(true);
    h.advance(SPLASH_EXIT_MS + 10); expect(h.screen.element.hidden).toBe(true); expect(gate.blocked).toBe(true);
    expect(h.win.emit("pointermove", { ...pointer, clientX: 80 }).defaultPrevented).toBe(true);
    expect(h.win.emit("pointerup", { ...pointer, buttons: 0 }).defaultPrevented).toBe(true);
    expect(gate.blocked).toBe(false); expect(canvas.inert).toBeUndefined(); expect(gate.veil.hidden).toBe(true);
    expect(h.parent.emit("wheel", { target: canvas, deltaY: 40 }).defaultPrevented).toBeUndefined();
    expect(h.win.emit(button === 2 ? "contextmenu" : "click", pointer).defaultPrevented).toBe(true);
    expect(h.win.emit("pointerdown", { ...pointer, target: canvas }).defaultPrevented).toBeUndefined();
    expect(h.actions).toHaveLength(0); gate.destroy(); h.screen.destroy();
    expect(h.win.listenerCount()).toBe(0); expect(h.doc.listenerCount()).toBe(0); expect(h.timers.size).toBe(0);
  }
});

test("input gate stays local to its pane, leaves modals usable and releases the old window after moving", () => {
  const h = harness(), canvas = h.parent.appendChild(h.doc.createElement("div")); let dismissed = 0;
  const gate = new SplashInputGate(h.parent, h.screen, { targets: () => [canvas], canDismiss: () => false, onDismiss: () => dismissed++ });
  expect(h.win.emit("wheel", { target: h.doc.body }).defaultPrevented).toBeUndefined();
  h.win.emit("pointerdown", { target: gate.veil, pointerId: 2, button: 0 }); expect(dismissed).toBe(0);
  h.win.emit("pointerup", { target: gate.veil, pointerId: 2 });
  const modal = h.doc.body.appendChild(h.doc.createElement("div")); modal.className = "modal-container";
  expect(h.win.emit("keydown", { target: modal, key: "Escape" }).defaultPrevented).toBeUndefined();
  const next = fixture(), adopt = el => { el.ownerDocument = next.doc; for (const child of el.children) adopt(child); };
  adopt(h.parent); gate.syncDocument(); h.screen.syncDocument();
  expect(h.win.listenerCount()).toBe(0); expect(h.doc.listenerCount()).toBe(0);
  expect(next.win.listeners.get("wheel")?.size || 0).toBe(0);
  expect(h.parent.emit("wheel", { target: gate.veil }).defaultPrevented).toBe(true);
  gate.destroy(); h.screen.destroy(); expect(next.win.listenerCount()).toBe(0); expect(next.doc.listenerCount()).toBe(0);
  expect(h.parent.listenerCount()).toBe(0);
});

test("element blur cannot release a dismissing contact; actual window blur or hidden document does", () => {
  for (const release of [h => h.win.emit("blur"), h => { h.doc.hidden = true; h.doc.emit("visibilitychange"); }]) {
    let gate, focused = 0; const h = harness({ onStateChange: () => gate?.sync() });
    gate = new SplashInputGate(h.parent, h.screen, { onDismiss: () => h.screen.update({ visible: false }), onUnblock: () => focused++ });
    h.win.emit("pointerdown", { target: gate.veil, pointerId: 9, button: 0 }); h.advance(SPLASH_EXIT_MS);
    h.win.emit("blur", { target: h.screen.element }); expect(gate.blocked).toBe(true); expect(focused).toBe(0);
    release(h); expect(gate.blocked).toBe(false); expect(focused).toBe(1);
    gate.destroy(); h.screen.destroy(); expect(h.win.listenerCount()).toBe(0); expect(h.doc.listenerCount()).toBe(0);
  }
});

test("arrow and Home/End navigation changes only local focus while Tab and Space remain native", () => {
  const h = harness(), buttons = [...h.screen.canvasButtons.values()]; buttons[0].focus();
  const key = value => h.screen.element.emit("keydown", { target: h.doc.activeElement, key: value });
  key("End"); expect(h.doc.activeElement).toBe(buttons[1]); key("ArrowDown"); expect(h.doc.activeElement).toBe(buttons[0]);
  key("ArrowUp"); expect(h.doc.activeElement).toBe(buttons[1]); key("Home"); expect(h.doc.activeElement).toBe(buttons[0]);
  expect(key("Tab").defaultPrevented).toBeUndefined(); expect(key(" ").defaultPrevented).toBeUndefined(); expect(h.actions).toHaveLength(0); h.screen.destroy();
});

test("adopting a view rebinds all pen ownership to its new document and destroy releases everything", () => {
  const h = harness(), next = fixture();
  const adopt = element => { element.ownerDocument = next.doc; for (const child of element.children) adopt(child); };
  adopt(h.screen.element); h.screen.syncDocument();
  expect(h.doc.listenerCount()).toBe(0); expect(h.win.listenerCount()).toBe(0);
  next.tap(h.screen.canvasButtons.get("free-dots")); expect(h.actions).toHaveLength(1);
  h.screen.destroy(); expect(next.doc.listenerCount()).toBe(0); expect(next.win.listenerCount()).toBe(0); expect(h.motion.listeners.size).toBe(0);
});

test("unknown host icons fall back to semantic outlines; dot canvas and brand icons stay distinct", () => {
  const h = fixture();
  for (const render of [undefined, () => {}, () => { throw new Error("old icon API"); }]) {
    expect(splashIcon(h.parent, "canvas.notebook", render).querySelector("path")).toBeTruthy();
  }
  expect(splashIcon(h.parent, "canvas.free").querySelectorAll("circle")).toHaveLength(9);
  expect(splashIcon(h.parent, "brand.discord").classList.contains("graphite-splash-brand-icon")).toBe(true);
});

function releaseHarness() {
  const h = fixture(), source = h.parent.appendChild(h.doc.createElement("button")); let closed = 0;
  const motion = new (require("../src/motion-preference").MotionPreference)(h.win);
  class Modal {
    constructor() {
      this.containerEl = h.parent.appendChild(h.doc.createElement("div")); this.modalEl = this.containerEl.appendChild(h.doc.createElement("div"));
      this.contentEl = this.modalEl.appendChild(h.doc.createElement("div"));
    }
    close() { this.onClose(); this.containerEl.remove(); }
  }
  const Release = createReleaseModal(Modal), modal = new Release({}, { release: normalizeCatalog().releases["0.19.5"], source, motionQuery: motion, onClose: () => closed++ });
  modal.onOpen();
  return { ...h, modal, motion, source, closed: () => closed };
}

test("release modal fades before releasing ownership and source focus, then frees its handlers", () => {
  const h = releaseHarness(), { modal, source } = h;
  expect(modal.canAnimate()).toBe(false); expect(modal.motionEl.classList.contains("is-entering")).toBe(true);
  expect(modal.contentEl.textContent).toContain("0.19.5"); expect(modal.contentEl.querySelectorAll("li").length).toBeGreaterThan(0);
  modal.motionEl.emit("animationend", { animationName: "graphite-release-enter" });
  expect(modal.motionEl.classList.contains("is-entering")).toBe(false);
  modal.close(); modal.close();
  expect(modal.modalEl.inert).toBe(true); expect(modal.motionEl.classList.contains("is-leaving")).toBe(true);
  expect(h.closed()).toBe(0); expect(h.doc.activeElement === source).toBe(false); expect(modal.modalEl.isConnected).toBe(true);
  h.advance(RELEASE_EXIT_MS - 1); expect(h.closed()).toBe(0);
  h.advance(1); expect(h.doc.activeElement === source).toBe(true); expect(h.closed()).toBe(1); expect(modal.modalEl.isConnected).toBe(false);
  expect(h.doc.listenerCount()).toBe(0); expect(h.win.listenerCount()).toBe(0); expect(h.motion.listeners.size).toBe(0); expect(h.timers.size).toBe(0);
  modal.onClose(); modal.forceClose(); expect(h.closed()).toBe(1);
});

test("release reduced motion skips or finishes transitions and forced teardown cancels timers without restoring stale focus", () => {
  for (const finish of ["disabled", "live", "force", "pagehide"]) {
    const h = releaseHarness(), { modal } = h;
    if (finish === "disabled") h.motion.setEnabled(false);
    modal.close();
    if (finish === "live") { h.advance(30); h.motion.setEnabled(false); }
    if (finish === "force") modal.forceClose({ restoreFocus: false });
    if (finish === "pagehide") h.win.emit("pagehide");
    expect(h.closed()).toBe(1); expect(h.timers.size).toBe(0); expect(h.motion.listeners.size).toBe(0);
    expect(h.doc.activeElement === h.source).toBe(!["force", "pagehide"].includes(finish));
    h.advance(RELEASE_EXIT_MS + 1); expect(h.closed()).toBe(1);
  }
});

test("failed asynchronous actions are reported and can be retried without stuck pending state", async () => {
  let calls = 0; const h = harness({ onAction: async () => { calls++; throw new Error("failed"); } }), button = h.screen.canvasButtons.get("a4-grid");
  button.click(); button.click(); expect(calls).toBe(1); await flush(); expect(h.errors).toHaveLength(1);
  button.click(); await flush(); expect(calls).toBe(2); h.screen.destroy();
});
