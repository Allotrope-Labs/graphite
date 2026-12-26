const { tr } = require("../../engine/i18n");
const { HudButtonInput } = require("../hud-button-input");
const { splashIcon } = require("./icons");
const { applyAppearanceCSS } = require("../appearance");
const { MotionPreference } = require("../motion-preference");
const RELEASE_EXIT_MS = 180;

function createReleaseModal(Modal, setIcon) {
  return class ReleaseModal extends Modal {
    constructor(app, { release, source, appearance, motionQuery, onClose = () => {} }) {
      super(app); this.release = release; this.source = source; this.appearance = appearance; this.afterClose = onClose;
      this.motionQuery = motionQuery; this.ownsMotionQuery = !motionQuery;
    }
    // Own the entire transition so Obsidian's mobile motion cannot remove the
    // key scope or input ownership before our closing fade has finished.
    canAnimate() { return false; }
    onOpen() {
      this.closed = false; this.closing = false; this.cleaned = false; this.restoreSource = true;
      this.modalEl.classList.add("graphite-release-modal");
      this.contentEl.classList.add("graphite-release-content");
      this.contentEl.setAttribute("data-graphite-ui", "true");
      applyAppearanceCSS(this.modalEl, this.appearance);
      const doc = this.contentEl.ownerDocument;
      this.ownerWin = doc.defaultView; this.motionEl = this.containerEl || this.modalEl;
      this.motionQuery ||= new MotionPreference(this.ownerWin);
      this.motionEl.classList.add("graphite-release-container");
      this.motionHandler = () => {
        this.motionEl.classList.toggle("graphite-no-animations", this.motionQuery.matches);
        if (this.motionQuery.matches) {
          this.finishEnter();
          if (this.closing) this.forceClose();
        }
      };
      this.motionQuery.addEventListener("change", this.motionHandler); this.motionHandler();
      this.pageHideHandler = () => this.forceClose({ restoreFocus: false });
      this.ownerWin.addEventListener("pagehide", this.pageHideHandler, true);
      this.animationHandler = event => {
        if (event.target === this.motionEl && event.animationName === "graphite-release-enter") this.finishEnter();
      };
      this.motionEl.addEventListener("animationend", this.animationHandler);
      if (!this.motionQuery.matches) this.motionEl.classList.add("is-entering");
      const el = (tag, parent, text, cls) => {
        const element = doc.createElement(tag); if (text) element.textContent = text;
        if (cls) element.className = cls; parent.appendChild(element); return element;
      };
      el("span", this.contentEl, `Graphite · ${this.release.version}`, "graphite-splash-version");
      const title = el("h2", this.contentEl, this.release.title); title.id = "graphite-release-title";
      this.modalEl.setAttribute("aria-labelledby", title.id);
      const close = el("button", this.contentEl, null, "graphite-release-close"); close.type = "button";
      close.setAttribute("aria-label", tr("Закрыть подробности релиза", "Close release notes")); splashIcon(close, "action.close", setIcon);
      this.closeInput = new HudButtonInput(close, { enabled: () => !this.closing && !this.closed, activate: () => this.close() });
      // Keep the feed readable by older clients. Render paragraphs and bullet
      // groups as plain text, never interpret markup from a remote snapshot.
      for (const paragraph of (this.release.intro || '').split(/\r?\n\r?\n/)) {
        if (!paragraph.trim()) continue;
        const lines = paragraph.split(/\r?\n/);
        if (lines.every(line => line.startsWith('• '))) {
          const list = el('ul', this.contentEl);
          for (const line of lines) el('li', list, line.slice(2));
        } else el('p', this.contentEl, paragraph);
      }
      for (const section of this.release.sections) {
        el("h3", this.contentEl, section.title);
        const list = el("ul", this.contentEl);
        for (const text of section.items) el("li", list, text);
      }
      if (this.release.community?.length) {
        const links = el('p', this.contentEl, null, 'graphite-splash-social');
        for (const {href, label} of this.release.community) {
          const link = el('a', links, label, 'external-link');
          link.setAttribute('href', href);
          link.setAttribute('target', '_blank');
          link.setAttribute('rel', 'noopener noreferrer');
        }
      }
      close.focus();
    }
    close() {
      if (this.closed || this.closing) return;
      this.closing = true; this.closeInput?.destroy(); this.closeInput = null;
      this.modalEl.inert = true;
      this.finishEnter();
      if (this.motionQuery.matches || !this.ownerWin.setTimeout) return this.forceClose();
      this.motionEl.classList.add("is-leaving");
      this.closeTimer = this.ownerWin.setTimeout(() => this.forceClose(), RELEASE_EXIT_MS);
    }
    forceClose({ restoreFocus = true } = {}) {
      if (this.closed) return;
      this.closed = true; this.restoreSource = restoreFocus;
      this.clearMotion(); this.isAnimated = false; super.close();
    }
    finishEnter() {
      this.motionEl.classList.remove("is-entering");
      for (const animation of this.motionEl.getAnimations?.() || []) if (animation.animationName === "graphite-release-enter") animation.cancel();
    }
    clearMotion() {
      if (this.closeTimer != null) this.ownerWin.clearTimeout(this.closeTimer);
      this.closeTimer = null; this.motionEl?.classList.remove("is-entering", "is-leaving");
      for (const animation of this.motionEl?.getAnimations?.() || [])
        if (["graphite-release-enter", "graphite-release-exit"].includes(animation.animationName)) animation.cancel();
    }
    onClose() {
      if (this.cleaned) return;
      this.cleaned = true; this.closed = true; this.clearMotion();
      this.motionQuery?.removeEventListener("change", this.motionHandler);
      if (this.ownsMotionQuery) this.motionQuery?.destroy();
      this.ownerWin?.removeEventListener("pagehide", this.pageHideHandler, true);
      this.motionEl?.removeEventListener("animationend", this.animationHandler);
      this.closeInput?.destroy(); this.contentEl.empty();
      const after = this.afterClose; this.afterClose = null; after?.();
      const source = this.source?.isConnected ? this.source : this.ownerView?.splashScreen?.newsButton(this.source?.dataset?.newsId);
      if (this.restoreSource && source?.isConnected && !source.closest("[hidden], [inert]")) source.focus({ preventScroll: true });
    }
  };
}
module.exports = { createReleaseModal, RELEASE_EXIT_MS };
