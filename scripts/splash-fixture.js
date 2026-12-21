// Small DOM/event fixture for lifecycle and native button/link ownership tests.
class Events {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  emit(type, extra = {}) {
    const event = { type, target: this, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...extra };
    for (const fn of [...(this.listeners.get(type) || [])]) fn(event);
    return event;
  }
  listenerCount() { return [...this.listeners.values()].reduce((sum, list) => sum + list.size, 0); }
}
class Element extends Events {
  constructor(doc, tag) {
    super(); Object.assign(this, { ownerDocument: doc, tagName: tag.toUpperCase(), children: [], attributes: {}, dataset: {}, style: {}, hidden: false });
    this.style.setProperty = (key, value) => { this.style[key] = value; };
    this.classList = {
      contains: name => (this.className || "").split(" ").includes(name),
      toggle: (name, on) => { const names = new Set((this.className || "").split(" ")); on ? names.add(name) : names.delete(name); this.className = [...names].join(" "); },
      add: (...names) => names.forEach(name => this.classList.toggle(name, true)),
      remove: (...names) => names.forEach(name => this.classList.toggle(name, false))
    };
  }
  appendChild(element) { element.remove(); this.children.push(element); element.parentNode = this; return element; }
  prepend(...elements) { for (const element of elements.reverse()) { element.remove(); this.children.unshift(element); element.parentNode = this; } }
  replaceChildren(...children) { for (const child of [...this.children]) child.remove(); for (const child of children) this.appendChild(child); }
  empty() { this.replaceChildren(); }
  remove() { if (this.parentNode) { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; } }
  get isConnected() { return this === this.ownerDocument.body || !!this.parentNode?.isConnected; }
  get textContent() { return (this.text || "") + this.children.map(child => child.textContent).join(""); }
  set textContent(text) { this.replaceChildren(); this.text = String(text); }
  setAttribute(key, value) { this.attributes[key] = String(value); if (key === "class") this.className = String(value); }
  getAttribute(key) { return this.attributes[key] ?? null; }
  removeAttribute(key) { delete this.attributes[key]; }
  matches(selector) {
    return selector.split(",").some(part => {
      part = part.trim();
      if (part.startsWith(".")) return this.classList.contains(part.slice(1));
      if (part === "[hidden]") return this.hidden;
      if (part === "[inert]") return this.inert;
      if (part === "[data-splash-group]") return !!this.dataset.splashGroup;
      return this.tagName === part.toUpperCase();
    });
  }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) { return this.matches(selector) ? this : this.parentNode?.closest(selector); }
  contains(target) { return this === target || this.children.some(child => child.contains(target)); }
  focus() { this.ownerDocument.activeElement = this; this.emit("focus"); }
  getBoundingClientRect() { return { left: 0, top: 0, right: 200, bottom: 60 }; }
  setPointerCapture(id) { this.pointerId = id; }
  hasPointerCapture(id) { return this.pointerId === id; }
  releasePointerCapture(id) { if (this.pointerId === id) { this.pointerId = null; this.ownerDocument.emit("lostpointercapture", { pointerId: id }); } }
  click() { const event = this.emit("click", { detail: 0 }); if (this.tagName === "A" && !event.defaultPrevented) this.ownerDocument.opened.push(this.getAttribute("href")); }
}
function fixture() {
  const win = new Events();
  const timers = new Map(); let now = 0, timerId = 0;
  win.setTimeout = (fn, ms) => { timers.set(++timerId, { fn, at: now + ms }); return timerId; };
  win.clearTimeout = id => timers.delete(id);
  const advance = ms => {
    const end = now + ms;
    for (;;) {
      const next = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      now = next[1].at; timers.delete(next[0]); next[1].fn();
    }
    now = end;
  };
  const doc = Object.assign(new Events(), { defaultView: win, opened: [], createElement: tag => new Element(doc, tag), createElementNS: (_, tag) => new Element(doc, tag) });
  doc.body = doc.createElement("body");
  const parent = doc.body.appendChild(doc.createElement("div"));
  function pointer(element, pointerType = "pen", extra = {}) {
    const event = { pointerType, pointerId: 1, button: 0, buttons: 1, isPrimary: true, clientX: 20, clientY: 20, ...extra };
    element.emit("pointerdown", event); return event;
  }
  function release(element, event) {
    const up = { ...event, target: element, buttons: 0 };
    element.ownerDocument.emit("pointerup", up);
    const click = element.emit("click", { ...up, detail: 1 });
    if (element.tagName === "A" && !click.defaultPrevented) element.ownerDocument.opened.push(element.getAttribute("href"));
  }
  return { win, doc, parent, timers, advance, pointer, release, tap: (element, type) => release(element, pointer(element, type)) };
}
module.exports = { fixture };
