const { tr } = require("../../engine/i18n");
const { HudButtonInput } = require("../hud-button-input");
const SVG_NS = "http://www.w3.org/2000/svg";

class CommentControl {
  constructor(view, parent) {
    this.view = view;
    const doc = parent.ownerDocument, button = this.button = doc.createElement("button");
    button.type = "button"; button.className = "graphite-hud-button graphite-comments-toggle";
    button.setAttribute("data-graphite-ui", "true");
    const icon = doc.createElementNS(SVG_NS, "svg");
    for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", width: 20, height: 20, fill: "none", stroke: "currentColor", "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false" })) icon.setAttribute(key, String(value));
    const path = d => { const el = doc.createElementNS(SVG_NS, "path"); el.setAttribute("d", d); icon.appendChild(el); return el; };
    path("M20 11V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h2v3l4-3h1");
    path("M9 16s2.8-4 7-4 7 4 7 4-2.8 4-7 4-7-4-7-4Z");
    path("M16 14.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6");
    this.slash = path("m10 10 12 12");
    this.slash.setAttribute("class", "graphite-comments-slash");
    this.slash.setAttribute("pathLength", "1");
    this.slash.setAttribute("stroke-dasharray", "1 1");
    button.appendChild(icon); parent.appendChild(button);
    this.input = new HudButtonInput(button, {
      enabled: () => !this.blocked(), onPress: event => view.onHudPointerDown(event),
      activate: () => { view.toggleComments(); this.sync(); }
    });
    this.input.on(button, "keydown", event => { if (this.keyDown(event)) event.stopPropagation(); });
    this.sync();
  }
  blocked() {
    const v = this.view;
    return !v.ready || v.penId === "comment-pen" || v.drawing || !!v.panState || !!v.toolHost?.busy || !!v.widthSession?.drag || !!v.flashcards?.busy;
  }
  text() { return this.view.penId === "comment-pen"
    ? tr("Комментарии показаны на время работы пером. После смены пера вернётся прежняя видимость.", "Whisper Ink stays visible while you write with it. Switch pens to go back to your previous setting.")
    : this.view.commentsVisible ? tr("Скрыть комментарии", "Hide Whisper Ink") : tr("Показать комментарии", "Show Whisper Ink"); }
  sync() {
    if (this.destroyed) return;
    this.input.bindDocument();
    const has = this.view.engine.getContentStrokes().some(stroke => stroke.comment === true);
    if (!has && this.button.ownerDocument.activeElement === this.button) this.view.scrollEl.focus?.({ preventScroll: true });
    this.button.hidden = !has;
    this.button.setAttribute("aria-label", tr("Комментарии", "Whisper Ink"));
    this.button.setAttribute("aria-description", this.text());
    this.button.setAttribute("aria-pressed", String(this.view.commentsVisible));
    this.button.setAttribute("aria-disabled", String(this.view.penId === "comment-pen"));
    this.button.classList.toggle("is-visible", this.view.commentsVisible);
    if (!has) this.reset();
  }
  keyDown(event) {
    if (!this.button.contains(event.target) || !["Space", "Enter"].includes(event.code) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
    if (event.repeat || this.blocked()) event.preventDefault();
    return true; // native button activation owns the eventual click; never start pan.
  }
  reset() { this.input.reset(); }
  destroy() { this.destroyed = true; this.input.destroy(); this.button.remove(); }
}
module.exports = { CommentControl };
