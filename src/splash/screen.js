const { HudButtonInput } = require("../hud-button-input");
const { normalizeCatalog } = require("./catalog");
const { splashIcon } = require("./icons");
const { embeddedSplashAssets } = require("./assets");
const { SupportFeedback } = require("./support-feedback");
let sequence = 0;
const SPLASH_EXIT_MS = 220;

class SplashScreen {
  constructor(parent, { catalog, setIcon, motionQuery, supportSession, assets = embeddedSplashAssets(), onAction = () => {}, onHideFocus = () => {}, onStateChange = () => {}, onError = () => {} } = {}) {
    this.catalog = normalizeCatalog(catalog); this.setIcon = setIcon; this.motionQuery = motionQuery;
    this.supportSession = supportSession;
    this.onAction = onAction; this.onHideFocus = onHideFocus; this.onStateChange = onStateChange; this.onError = onError;
    this.controls = []; this.inputs = []; this.canvasButtons = new Map(); this.visible = false;
    this.element = parent.ownerDocument.createElement("section"); parent.appendChild(this.element);
    this.element.className = "graphite-hint graphite-canvas-chooser"; this.element.classList.add("is-hidden");
    this.element.setAttribute("data-graphite-ui", "true"); this.element.setAttribute("role", "region");
    const titleId = `graphite-canvas-chooser-title-${++sequence}`;
    this.element.setAttribute("aria-labelledby", titleId);
    this.element.hidden = true; this.element.inert = true; this.element.setAttribute("aria-hidden", "true");
    this.build(assets, titleId);
    this.keyHandler = event => this.keyDown(event); this.element.addEventListener("keydown", this.keyHandler);
    this.animationHandler = event => {
      // Keep the entrance armed: Chromium restarts it before the first paint
      // when an ancestor tab changes from display:none back to visible.
      if (event.target === this.element && event.animationName === "graphite-splash-enter") this.enterWindow = null;
    };
    this.element.addEventListener("animationend", this.animationHandler);
    this.motionHandler = () => {
      this.element.classList.toggle("graphite-no-animations", !!this.motionQuery?.matches);
      this.supportFeedback?.syncMotion();
      if (this.motionQuery?.matches) { this.finishEnter(); if (this.leaving) this.finishHide(); }
      else if (this.visible) {
        // Re-arm future tab reveals without replaying on a live preference change.
        this.enter();
        for (const animation of this.element.getAnimations?.() || []) if (animation.animationName === "graphite-splash-enter") animation.finish();
        this.enterWindow = null;
      }
    };
    this.motionQuery?.addEventListener("change", this.motionHandler); this.motionHandler();
  }
  get blocksInput() { return this.visible || this.leaving === true; }
  el(tag, parent, cls, text) {
    const element = this.element.ownerDocument.createElement(tag);
    if (cls) element.className = cls;
    if (text != null) element.textContent = text;
    parent.appendChild(element); return element;
  }
  icon(parent, key) { return splashIcon(parent, key, this.setIcon); }
  control(element, action) { this.controls.push({ element, action }); return element; }
  link(parent, cls, href, label, activate) {
    const link = this.el("a", parent, cls); link.setAttribute("href", href);
    link.setAttribute("target", "_blank"); link.setAttribute("rel", "noopener noreferrer");
    link.setAttribute("aria-label", label);
    // Pen-up activates even without a driver compatibility click. The nested
    // native click preserves Obsidian's external-link handler and link semantics.
    return this.control(link, event => {
      if (activate) return activate(event);
      if (event.type !== "click") link.click();
    });
  }
  build(assets, titleId) {
    const catalog = this.catalog, banner = this.el("div", this.element, "graphite-splash-banner");
    banner.setAttribute("aria-hidden", "true");
    for (const [variant, key] of [["base", catalog.banner.asset], ["light", catalog.banner.light], ["dark", catalog.banner.dark]]) {
      const source = key && assets?.[key];
      if (typeof source !== "string" || !/^data:image\/(avif|png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/.test(source)) continue;
      const image = this.el("img", banner, `graphite-splash-banner-image is-${variant}`);
      image.alt = ""; image.draggable = false; image.src = source; image.style.objectPosition = catalog.banner.position;
      image.addEventListener("error", () => { image.remove(); if (variant !== "base") banner.classList.remove(`has-${variant}`); }, { once: true });
      if (variant !== "base") banner.classList.add(`has-${variant}`);
    }
    const content = this.el("div", this.element, "graphite-splash-content");
    const actions = this.el("div", content, "graphite-splash-actions");
    const header = this.el("header", actions, "graphite-splash-pane-heading");
    this.el("h2", header, "graphite-hint-title", catalog.title).id = titleId;
    this.el("p", header, "graphite-hint-text", catalog.description);
    const choices = this.el("div", actions, "graphite-splash-choices"); choices.dataset.splashGroup = "canvas";
    for (const choice of catalog.choices) {
      const button = this.el("button", choices, "graphite-canvas-choice graphite-splash-row"); button.type = "button";
      button.dataset.canvasMode = choice.id; button.setAttribute("aria-pressed", "false");
      this.icon(button, choice.icon);
      const copy = this.el("span", button, "graphite-splash-row-copy");
      this.el("span", copy, "graphite-splash-row-title", choice.title);
      this.el("span", copy, "graphite-splash-row-summary", choice.summary);
      this.control(button, () => this.activate({ type: "canvas", mode: choice.id }, button));
      this.canvasButtons.set(choice.id, button);
    }
    if (catalog.news.length) {
      const news = this.el("section", content, "graphite-splash-news");
      const headingId = `${titleId}-news`;
      this.el("h3", news, "graphite-splash-news-heading", catalog.newsTitle).id = headingId;
      news.setAttribute("aria-labelledby", headingId);
      this.feed = this.el("div", news, "graphite-splash-news-feed"); this.feed.dataset.splashGroup = "news";
      this.buildNews();
    } else content.classList.add("has-no-news");
    const footer = this.el("footer", this.element, "graphite-splash-footer");
    const social = this.el("div", footer, "graphite-splash-social");
    social.setAttribute("aria-label", catalog.communityLabel);
    for (const item of catalog.community) {
      const element = item.href ? this.link(social, "graphite-splash-social-link", item.href, item.label)
        : this.el("span", social, "graphite-splash-social-link is-unavailable");
      element.dataset.communityId = item.id;
      this.icon(element, item.icon); this.el("span", element, "", item.label);
      if (!item.href) {
        this.el("small", element, "graphite-splash-soon", catalog.comingSoon);
        element.setAttribute("aria-disabled", "true"); element.setAttribute("aria-label", `${item.label} — ${catalog.comingSoon}`);
      }
    }
    if (require('../features').fundingInterface && catalog.support) {
      const link = this.link(footer, "graphite-splash-support", catalog.support.href, `${catalog.supportLabel} · ${catalog.support.label}`,
        event => this.supportFeedback.activate(event));
      const label = this.el("span", link, "graphite-splash-support-label");
      const heart = this.el("span", label, "graphite-splash-support-heart");
      this.icon(heart, catalog.support.icon); this.el("span", label, "", catalog.supportLabel);
      this.supportFeedback = new SupportFeedback(link, heart, { motionQuery: this.motionQuery, session: this.supportSession, onError: this.onError });
      if (catalog.support.wordmark) {
        const badge = this.el("span", link, "graphite-splash-lavatop");
        this.el("span", badge, "graphite-splash-lava", catalog.support.wordmark[0]);
        this.el("span", badge, "graphite-splash-top", catalog.support.wordmark[1]);
      } else {
        this.el("span", link, "graphite-splash-support-service", catalog.support.label);
      }
    }
  }
  buildNews() {
    for (const item of this.catalog.news) {
      const external = item.action.type === 'external', cls = 'graphite-splash-row graphite-splash-news-entry';
      const button = external ? this.link(this.feed, cls, item.action.href, item.title) : this.el('button', this.feed, cls);
      if (!external) { button.type = 'button'; this.control(button, () => this.activate(item.action, button)); }
      button.dataset.newsId = item.id;
      this.icon(button, item.icon);
      const copy = this.el('span', button, 'graphite-splash-row-copy');
      this.el('span', copy, 'graphite-splash-row-title', item.title);
      this.icon(button, external ? 'action.external' : 'action.details').classList.add('graphite-splash-row-trailing');
    }
  }
  input({element,action}) {
    return new HudButtonInput(element, {enabled: () => this.visible && !this.destroyed, activate: action});
  }
  newsButton(id) {
    return this.controls.find(({element}) => element.dataset.newsId === id)?.element || this.feed?.children[0];
  }
  updateNews(catalog) {
    if (this.destroyed || !this.feed) return;
    if (this.pending) { this.nextCatalog = catalog; return; }
    const active = this.element.ownerDocument.activeElement;
    const focus = this.feed.contains(active) && active.dataset.newsId;
    this.catalog = normalizeCatalog(catalog);
    this.inputs = this.inputs.filter(input => {
      if (!this.feed.contains(input.button)) return true;
      input.destroy(); return false;
    });
    this.controls = this.controls.filter(({element}) => !this.feed.contains(element));
    this.feed.replaceChildren();
    const start = this.controls.length;
    this.buildNews();
    if (this.visible) this.inputs.push(...this.controls.slice(start).map(c => this.input(c)));
    if (focus) this.newsButton(focus)?.focus({preventScroll:true});
  }
  activate(action, source) {
    if (!this.visible || this.destroyed || this.pending) return;
    this.pending = true;
    try { return Promise.resolve(this.onAction(action, source)).catch(error => this.onError(error)).finally(() => {
      this.pending = false;
      if (this.nextCatalog) { this.updateNews(this.nextCatalog); this.nextCatalog = null; }
    }); }
    catch (error) { this.pending = false; this.onError(error); }
  }
  keyDown(event) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const group = event.target.closest?.("[data-splash-group]"); if (!group || !this.element.contains(group)) return;
    const items = this.controls.map(item => item.element).filter(element => group.contains(element));
    const index = items.indexOf(this.element.ownerDocument.activeElement); if (index < 0) return;
    let next;
    if (event.key === "ArrowDown") next = (index + 1) % items.length;
    else if (event.key === "ArrowUp") next = (index + items.length - 1) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else return;
    event.preventDefault(); event.stopPropagation(); items[next].focus();
  }
  update({ visible, selectedMode, documentKey, immediate = false }) {
    if (this.destroyed) return;
    for (const [mode, button] of this.canvasButtons) {
      button.classList.toggle("is-selected", mode === selectedMode); button.setAttribute("aria-pressed", String(mode === selectedMode));
    }
    visible = !!visible;
    const documentChanged = documentKey !== undefined && documentKey !== this.documentKey;
    if (documentKey !== undefined) this.documentKey = documentKey;
    if (this.visible === visible) {
      if (visible && documentChanged) { this.supportFeedback?.cancel(); this.enter({ restart: true }); }
      else if (!visible && immediate && this.leaving) this.finishHide();
      return;
    }
    const hadFocus = this.element.contains(this.element.ownerDocument.activeElement);
    this.visible = visible;
    this.element.inert = !visible; this.element.setAttribute("aria-hidden", String(!visible));
    if (visible) {
      this.clearHideTimer(); this.leaving = false; this.hideFocus = false;
      this.element.hidden = false; this.element.classList.remove("is-hidden", "is-leaving");
      this.inputs = this.controls.map(control => this.input(control));
      this.supportFeedback?.syncSession(); this.enter();
      this.onStateChange();
    } else {
      this.finishEnter();
      this.supportFeedback?.cancel();
      for (const input of this.inputs) input.destroy(); this.inputs = [];
      this.hideFocus = hadFocus;
      if (immediate || this.motionQuery?.matches || !this.element.ownerDocument.defaultView.setTimeout) this.finishHide();
      else {
        this.leaving = true; this.element.classList.add("is-leaving");
        this.hideWindow = this.element.ownerDocument.defaultView;
        this.hideTimer = this.hideWindow.setTimeout(() => this.finishHide(), SPLASH_EXIT_MS);
        this.onStateChange();
      }
    }
  }
  enter({ restart = false } = {}) {
    if (!this.visible || this.destroyed || this.motionQuery?.matches) return;
    if (!restart && this.element.classList.contains("is-entering")) return;
    this.finishEnter();
    // Only a new document restarts in JavaScript. Tab visibility is handled by
    // CSS, before Obsidian's delayed active-leaf-change notification arrives.
    void this.element.offsetWidth;
    this.enterWindow = this.element.ownerDocument.defaultView;
    this.element.classList.add("is-entering");
  }
  finishEnter() {
    this.element.classList.remove("is-entering"); this.enterWindow = null;
    for (const animation of this.element.getAnimations?.() || []) if (animation.animationName === "graphite-splash-enter") animation.cancel();
  }
  clearHideTimer() { if (this.hideTimer != null) this.hideWindow.clearTimeout(this.hideTimer); this.hideTimer = null; }
  finishHide() {
    this.clearHideTimer(); this.leaving = false;
    this.element.hidden = true; this.element.classList.remove("is-leaving"); this.element.classList.add("is-hidden");
    this.onStateChange();
    if (this.hideFocus) { this.hideFocus = false; this.onHideFocus(); }
  }
  syncDocument() {
    if (this.enterWindow && this.enterWindow !== this.element.ownerDocument.defaultView) this.finishEnter();
    if (this.leaving && this.hideWindow !== this.element.ownerDocument.defaultView) this.finishHide();
    this.supportFeedback?.syncDocument();
    for (const input of this.inputs) input.bindDocument();
  }
  destroy() {
    if (this.destroyed) return;
    this.update({ visible: false }); this.destroyed = true; this.hideFocus = false; this.finishHide();
    this.supportFeedback?.destroy();
    this.element.removeEventListener("keydown", this.keyHandler);
    this.element.removeEventListener("animationend", this.animationHandler);
    this.motionQuery?.removeEventListener("change", this.motionHandler);
    this.element.remove(); this.controls = []; this.canvasButtons.clear();
  }
}
module.exports = { SplashScreen, SPLASH_EXIT_MS };
