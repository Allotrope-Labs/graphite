const SVG_NS = "http://www.w3.org/2000/svg";
const SUPPORT_BEAT_MS = 560;
const SUPPORT_PAUSE_MS = 140;
const SESSION_KEY = Symbol.for("graphite.splash.support-session");

// App-owned memory survives closing sheets, popouts and plugin reloads, but is
// discarded when Obsidian exits. No drawing or settings file is changed.
function supportSessionFor(app) { return app[SESSION_KEY] ||= { supported: false, listeners: new Set() }; }

// Keep the real anchor and Obsidian's external-link handling. Only its primary
// activation is deferred until the heart beat, sparks and short pause finish.
class SupportFeedback {
  constructor(link, heart, { motionQuery, session = supportSessionFor({}), onError = () => {} } = {}) {
    this.link = link; this.motionQuery = motionQuery; this.onError = onError;
    this.session = session; this.sessionHandler = () => this.syncSession();
    session.listeners.add(this.sessionHandler); this.syncSession();
    link.style.setProperty("--graphite-support-beat-duration", `${SUPPORT_BEAT_MS}ms`);
    const doc = link.ownerDocument, sparks = doc.createElementNS(SVG_NS, "svg");
    for (const [key, value] of Object.entries({ class: "graphite-splash-support-sparks", viewBox: "0 0 60 60", "aria-hidden": "true", focusable: "false" }))
      sparks.setAttribute(key, value);
    for (let angle = 0; angle < 360; angle += 60) {
      const ray = doc.createElementNS(SVG_NS, "path");
      ray.setAttribute("d", "M30 17 Q26 11 30 5"); ray.setAttribute("transform", `rotate(${angle} 30 30)`);
      sparks.appendChild(ray);
    }
    heart.appendChild(sparks);
  }
  reducedMotion() {
    return this.motionQuery?.matches === true || this.link.ownerDocument.defaultView.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  }
  activate(event) {
    if (this.following) return;
    event.preventDefault(); event.stopPropagation?.();
    if (this.task || this.destroyed || !this.available()) return;
    this.session.supported = true;
    for (const listener of this.session.listeners) listener();
    const task = this.task = { doc: this.link.ownerDocument, win: this.link.ownerDocument.defaultView, phase: "beat", timer: null };
    this.link.setAttribute("aria-busy", "true"); this.link.classList.add("is-support-active");
    if (this.reducedMotion()) return this.pause(task);
    this.link.classList.add("is-celebrating");
    task.timer = task.win.setTimeout(() => this.pause(task), SUPPORT_BEAT_MS);
  }
  available() {
    const doc = this.link.ownerDocument;
    return this.link.isConnected && !doc.hidden && !doc.defaultView.closed && !this.link.closest("[hidden], [inert]");
  }
  pause(task) {
    if (this.task !== task) return;
    task.win.clearTimeout(task.timer); this.link.classList.remove("is-celebrating"); task.phase = "pause";
    task.timer = task.win.setTimeout(() => this.follow(task), SUPPORT_PAUSE_MS);
  }
  follow(task) {
    if (this.task !== task) return;
    if (task.doc !== this.link.ownerDocument || !this.available()) return this.cancel();
    this.following = true;
    try { this.link.click(); }
    catch (error) { this.onError(error); }
    finally { this.following = false; this.cancel(); }
  }
  syncMotion() { if (this.task?.phase === "beat" && this.reducedMotion()) this.pause(this.task); }
  syncSession() { this.link.classList.toggle("is-supported", this.session.supported); }
  syncDocument() { if (this.task && this.task.doc !== this.link.ownerDocument) this.cancel(); }
  cancel() {
    if (this.task) this.task.win.clearTimeout(this.task.timer);
    this.task = null; this.link.classList.remove("is-celebrating", "is-support-active"); this.link.removeAttribute("aria-busy");
  }
  destroy() { this.cancel(); this.destroyed = true; this.session.listeners.delete(this.sessionHandler); }
}
function supportLabel(){return require('../../engine/i18n').tr('Поддержать','1-Click Support');}
function mountSupport(screen,footer,catalog){
  const link=screen.link(footer,'graphite-splash-support',catalog.support.href,`${catalog.supportLabel} · ${catalog.support.label}`,
    event=>screen.supportFeedback.activate(event));
  const label=screen.el('span',link,'graphite-splash-support-label');
  const heart=screen.el('span',label,'graphite-splash-support-heart');
  screen.icon(heart,catalog.support.icon);screen.el('span',label,'',catalog.supportLabel);
  if(catalog.support.wordmark){
    const badge=screen.el('span',link,'graphite-splash-lavatop');
    screen.el('span',badge,'graphite-splash-lava',catalog.support.wordmark[0]);
    screen.el('span',badge,'graphite-splash-top',catalog.support.wordmark[1]);
  }else screen.el('span',link,'graphite-splash-support-service',catalog.support.label);
  return new SupportFeedback(link,heart,{motionQuery:screen.motionQuery,session:screen.supportSession,onError:screen.onError});
}
const heart={name:'heart',path:'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z'};
module.exports = { SupportFeedback, SUPPORT_BEAT_MS, SUPPORT_PAUSE_MS, supportSessionFor, mountSupport, supportLabel, heart };
