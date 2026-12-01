const MENU_MOTION = { duration: 160, easing: "cubic-bezier(.2,.7,.2,1)" };
const MENU_EXIT_MOTION = { duration: 100, easing: "cubic-bezier(.2,.7,.2,1)", fill: "forwards" };
const MENU_PAGE_MOTION = { duration: 220, easing: "cubic-bezier(.2,.7,.2,1)", fill: "both" };
const entrances = new WeakMap();
const exits = new WeakMap();
const pages = new WeakMap();

function finishMenuEntrance(element) { entrances.get(element)?.(); }
function finishMenuPageTransition(element) { pages.get(element)?.(); }
function finishMenuMotion(element) { finishMenuEntrance(element); finishMenuPageTransition(element); }

// Freeze the painted state, including an interrupted page slide. DOM cloning
// alone loses scroll/form values and the current Web Animations presentation.
function cloneMenuSurface(element) {
  const shell = element.cloneNode(true), scroll = [], win = element.ownerDocument.defaultView;
  const copy = (source, target) => {
    target.removeAttribute("id");
    if (source.scrollTop || source.scrollLeft) scroll.push({ target, top: source.scrollTop, left: source.scrollLeft });
    for (const key of ["value", "checked", "indeterminate"]) if (key in source) target[key] = source[key];
    const animations = source.getAnimations?.().filter(animation => animation.effect?.target === source) || [];
    if (animations.length) {
      const style = win.getComputedStyle(source);
      for (const animation of animations) for (const frame of animation.effect.getKeyframes()) {
        for (const key of Object.keys(frame)) if (!["offset", "computedOffset", "easing", "composite"].includes(key)) {
          if (key.startsWith("--")) target.style.setProperty(key, style.getPropertyValue(key)); else target.style[key] = style[key];
        }
      }
    }
    [...source.children].forEach((child, index) => copy(child, target.children[index]));
  };
  copy(element, shell);
  shell.inert = true; shell.setAttribute("aria-hidden", "true"); shell.removeAttribute("role");
  shell.classList.add("graphite-menu-snapshot");
  return { element: shell, restoreScroll: () => { for (const { target, top, left } of scroll) { target.scrollTop = top; target.scrollLeft = left; } } };
}

// One timeline owns the slide and shell geometry. Retiring any part retires
// the whole transition; no visual clone ever owns input or document state.
function playMenuPageTransition(view, element, effects, cleanup) {
  finishMenuPageTransition(element);
  if (view.motionQuery?.matches || effects.some(effect => !effect.element.animate)) { cleanup(); return; }
  const doc = element.ownerDocument, win = doc.defaultView, preference = view.motionQuery;
  const animations = effects.map(effect => effect.element.animate(effect.keyframes, MENU_PAGE_MOTION));
  let timer;
  const finish = () => {
    if (pages.get(element) !== finish) return;
    pages.delete(element); win.clearTimeout(timer); preference?.removeEventListener?.("change", onMotion);
    for (const animation of animations) { animation.onfinish = animation.oncancel = null; animation.cancel(); }
    cleanup();
  };
  const onMotion = () => { if (preference.matches) finish(); }, completed = new Set();
  pages.set(element, finish);
  for (const animation of animations) {
    animation.oncancel = finish;
    animation.onfinish = () => { completed.add(animation); if (completed.size === animations.length) finish(); };
  }
  preference?.addEventListener?.("change", onMotion);
  const settle = () => {
    if (pages.get(element) !== finish) return;
    const running = animations.filter(animation => animation.playState && animation.playState !== "finished");
    if (doc.visibilityState === "hidden" || !running.length) finish();
    else timer = win.setTimeout(settle, Math.max(16, ...running.map(animation => MENU_PAGE_MOTION.duration - (animation.currentTime || 0))));
  };
  timer = win.setTimeout(settle, MENU_PAGE_MOTION.duration);
  return finish;
}

// Animate only the visual surface. Layout, pointer ownership and existing
// transforms (bottom anchoring and the width slider) stay with their owners.
function playMenuEntrance(view, element, { unfold = false, from = "0 7px" } = {}) {
  finishMenuEntrance(element);
  if (!element?.animate || view?.motionQuery?.matches) return;
  const doc = element.ownerDocument, win = doc.defaultView, preference = view?.motionQuery;
  // Reveal the shadow's paint overflow too (24 px blur + 6 px drop). A final
  // border-box clip hides it until cancellation, causing a visible shadow pop.
  const frames = unfold ? [{ opacity: 0, clipPath: "inset(-48px -48px 100% -48px)" }, { opacity: 1, clipPath: "inset(-48px -48px -48px -48px)" }] :
    [{ opacity: 0, translate: from }, { opacity: 1, translate: "0 0" }];
  const animation = element.animate(frames, MENU_MOTION);
  let timer;
  const finish = () => {
    if (entrances.get(element) !== finish) return;
    entrances.delete(element); win.clearTimeout(timer);
    preference?.removeEventListener?.("change", onMotion);
    animation.onfinish = animation.oncancel = null; animation.cancel();
  };
  const onMotion = () => { if (preference.matches) finish(); };
  entrances.set(element, finish); animation.onfinish = animation.oncancel = finish;
  preference?.addEventListener?.("change", onMotion);
  const settle = () => {
    if (entrances.get(element) !== finish) return;
    if (doc.visibilityState === "hidden" || !animation.playState || animation.playState === "finished") finish();
    else timer = win.setTimeout(settle, Math.max(16, MENU_MOTION.duration - (animation.currentTime || 0)));
  };
  timer = win.setTimeout(settle, MENU_MOTION.duration);
}

function finishMenuExits(view, owner) {
  for (const exit of [...(exits.get(view)?.values() || [])]) if (!owner || exit.owner === owner) exit.finish();
}

// The live menu is retired synchronously. Only an inert screen-space snapshot
// fades, so the next writing contact never waits for the visual animation.
function playMenuExit(view, element, { owner = element } = {}) {
  if (!element?.animate || view?.motionQuery?.matches) return;
  const doc = element.ownerDocument, win = doc.defaultView, preference = view?.motionQuery;
  const style = win.getComputedStyle(element);
  if (element.hidden || style.visibility === "hidden" || style.display === "none") return;
  const rect = element.getBoundingClientRect(), opacity = style.opacity || "1", clipPath = style.clipPath || "none";
  const snapshot = cloneMenuSurface(element), shell = snapshot.element; if (!shell.animate) return;
  finishMenuExits(view); finishMenuMotion(element);
  shell.classList.add("graphite-menu-exit"); shell.setAttribute("data-graphite-ui", "true");
  Object.assign(shell.style, { position: "fixed", left: `${rect.left}px`, top: `${rect.top}px`, right: "auto", bottom: "auto",
    width: `${rect.width ?? rect.right - rect.left}px`, height: `${rect.height ?? rect.bottom - rect.top}px`,
    minWidth: "0", minHeight: "0", maxWidth: "none", maxHeight: "none", margin: "0", boxSizing: "border-box",
    transform: "none", translate: "0 0", opacity, clipPath, zIndex: "1003", pointerEvents: "none" });
  doc.body.appendChild(shell);
  snapshot.restoreScroll();
  const animation = shell.animate([{ opacity }, { opacity: 0 }], MENU_EXIT_MOTION);
  let active = exits.get(view), timer;
  if (!active) exits.set(view, active = new Map());
  const finish = () => {
    if (active.get(shell)?.finish !== finish) return;
    active.delete(shell); if (!active.size) exits.delete(view);
    win.clearTimeout(timer); preference?.removeEventListener?.("change", onMotion);
    animation.onfinish = animation.oncancel = null; shell.remove(); animation.cancel();
  };
  const onMotion = () => { if (preference.matches) finish(); };
  active.set(shell, { owner, finish }); animation.onfinish = animation.oncancel = finish;
  preference?.addEventListener?.("change", onMotion);
  const settle = () => {
    if (active.get(shell)?.finish !== finish) return;
    if (doc.visibilityState === "hidden" || !animation.playState || animation.playState === "finished") finish();
    else timer = win.setTimeout(settle, Math.max(16, MENU_EXIT_MOTION.duration - (animation.currentTime || 0)));
  };
  timer = win.setTimeout(settle, MENU_EXIT_MOTION.duration);
  return shell;
}

module.exports = { MENU_MOTION, MENU_EXIT_MOTION, MENU_PAGE_MOTION, playMenuEntrance, finishMenuEntrance, playMenuExit, finishMenuExits,
  cloneMenuSurface, playMenuPageTransition, finishMenuPageTransition, finishMenuMotion };
