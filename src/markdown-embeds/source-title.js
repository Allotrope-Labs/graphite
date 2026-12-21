const { tr } = require("../../engine/i18n");
const XHTML_NS = "http://www.w3.org/1999/xhtml";

class SourceTitle {
  constructor(doc, result) {
    const name = result.file?.basename || result.path.split(/[\\/]/).at(-1).replace(/\.md$/i, "");
    this.name = name; this.fullName = `${name}.md`;
    this.element = doc.createElementNS(XHTML_NS, "div"); this.element.className = "graphite-markdown-source";
    this.element.setAttribute("role", "group"); this.refreshLanguage(); this.element.setAttribute("aria-description", result.path);
    this.text = doc.createElementNS(XHTML_NS, "span"); this.text.className = "graphite-markdown-source-name"; this.text.textContent = name;
    // Measure the complete filename without changing the visible text or
    // reserving space for an extension that does not fit.
    this.measure = doc.createElementNS(XHTML_NS, "span"); this.measure.className = "graphite-markdown-source-measure";
    this.measure.setAttribute("aria-hidden", "true"); this.measure.textContent = this.fullName;
    this.element.append(this.text, this.measure);
    if (doc.defaultView.ResizeObserver) {
      this.observer = new doc.defaultView.ResizeObserver(() => this.refresh());
      this.observer.observe(this.element); this.observer.observe(this.measure);
    }
  }
  refreshLanguage() { this.element.setAttribute("aria-label", tr("Файл: {0}", "File: {0}", this.fullName)); }
  refresh() {
    const width = this.element.getBoundingClientRect().width, fullWidth = this.measure.getBoundingClientRect().width;
    const text = width > 0 && fullWidth > 0 && fullWidth <= width ? this.fullName : this.name;
    if (this.text.textContent !== text) this.text.textContent = text;
  }
  destroy() { this.observer?.disconnect(); }
}
module.exports = { SourceTitle };
