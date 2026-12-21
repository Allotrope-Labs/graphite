const MENU_MOTION = { duration: 160, easing: "cubic-bezier(.2,.7,.2,1)" };
const MENU_POPOUT_MOTION = { duration: 260, easing: "cubic-bezier(.18,.72,.22,1)", fill: "both" };
const MENU_EXIT_MOTION = { duration: 100, easing: "cubic-bezier(.2,.7,.2,1)", fill: "forwards" };
const MENU_POPOUT_EXIT_MOTION = { duration: 180, easing: "cubic-bezier(.4,0,.6,1)", fill: "forwards" };
const MENU_PAGE_MOTION = { duration: 220, easing: "cubic-bezier(.2,.7,.2,1)", fill: "both" };
const entrances = new WeakMap();
const exits = new WeakMap();
const pages = new WeakMap();
let snapshotSequence=0;

function finishMenuEntrance(element) { entrances.get(element)?.(); }
function finishMenuPageTransition(element) { pages.get(element)?.(); }
function finishMenuMotion(element) { finishMenuEntrance(element); finishMenuPageTransition(element); }

// Freeze the painted state, including an interrupted page slide. DOM cloning
// alone loses scroll/form values and the current Web Animations presentation.
function cloneMenuSurface(element) {
  const shell = element.cloneNode(true), scroll = [], win = element.ownerDocument.defaultView;
  const ids=new Map(),prefix=`graphite-snapshot-${++snapshotSequence}-`;
  const collect=source=>{const id=source.getAttribute("id");if(id&&source.closest("svg"))ids.set(id,`${prefix}${ids.size}`);for(const child of source.children)collect(child);};collect(element);
  const copy = (source, target) => {
    const id=source.getAttribute("id");if(ids.has(id))target.setAttribute("id",ids.get(id));else target.removeAttribute("id");
    // SVG clips/<use> must resolve inside the snapshot, never against a live
    // page being hidden or destroyed during this very transition.
    for(const attribute of target.getAttributeNames?.()||Object.keys(target.attributes||{})){
      const value=target.getAttribute(attribute);if(!value)continue;
      const replaced=value.replace(/url\(["']?#([^\s)"']+)["']?\)/g,(match,key)=>ids.has(key)?`url(#${ids.get(key)})`:match);
      target.setAttribute(attribute,["href","xlink:href"].includes(attribute)&&ids.has(value.slice(1))?`#${ids.get(value.slice(1))}`:replaced);
    }
    if (source.scrollTop || source.scrollLeft) scroll.push({ target, top: source.scrollTop, left: source.scrollLeft });
    // File inputs cannot be populated by assigning their non-empty value.
    for (const key of ["value", "checked", "indeterminate"]) if (key in source && !(key==="value"&&source.type==="file")) target[key] = source[key];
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
function playMenuPageTransition(view, element, effects, cleanup, motion = MENU_PAGE_MOTION) {
  finishMenuPageTransition(element);
  if (view.motionQuery?.matches || effects.some(effect => !effect.element.animate)) { cleanup(); return; }
  const doc = element.ownerDocument, win = doc.defaultView, preference = view.motionQuery;
  const animations = effects.map(effect => effect.element.animate(effect.keyframes, motion));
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
    else timer = win.setTimeout(settle, Math.max(16, ...running.map(animation => motion.duration - (animation.currentTime || 0))));
  };
  timer = win.setTimeout(settle, motion.duration);
  return finish;
}

// Animate only the visual surface. Layout, pointer ownership and existing
// transforms (bottom anchoring and the width slider) stay with their owners.
function playMenuEntrance(view, element, { unfold = false, from = "0 7px", origin, direction, popout = false, distance = popout ? 32 : 7 } = {}) {
  finishMenuEntrance(element);
  if (!element?.animate || view?.motionQuery?.matches) return;
  if(element.graphiteChild) from=require('./menu-placement').childMotion(element);
  else if(element.graphiteSide===-1 && !origin && !unfold) from='9px 0';
  const doc = element.ownerDocument, win = doc.defaultView, preference = view?.motionQuery;
  let growthX = .5, growthY = .5;
  if (origin) {
    const rect = element.getBoundingClientRect(), dx = origin.x - (rect.left + rect.right) / 2, dy = origin.y - (rect.top + rect.bottom) / 2;
    let x = direction?.x ?? -dx, y = direction?.y ?? -dy;
    // Keep the selected sector's bearing; reflect only the components whose
    // placement flipped at a viewport edge.
    if (x * dx > 0) x = -x;
    if (y * dy > 0) y = -y;
    const length = Math.hypot(x, y);
    // Start nearer the launcher and travel outwards, including flipped/clamped
    // popovers. Individual translate leaves each owner's layout transform intact.
    from = length ? `${Number((-x / length * distance).toFixed(3))}px ${Number((-y / length * distance).toFixed(3))}px` : "0 0";
    const fraction = (value, min, max) => max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : .5;
    growthX = fraction(origin.x, rect.left, rect.right); growthY = fraction(origin.y, rect.top, rect.bottom);
  }
  const growthOrigin = `${growthX * 100}% ${growthY * 100}%`;
  // Reveal the shadow's paint overflow too (24 px blur + 6 px drop). A final
  // border-box clip hides it until cancellation, causing a visible shadow pop.
  const baseTransform = popout ? win.getComputedStyle(element).transform || "none" : "none";
  // Scale after the layout transform. The individual `scale` property would
  // also scale a bottom anchor's translateY(-100%), pulling the palette down.
  const smallTransform = `${baseTransform === "none" ? "" : `${baseTransform} `}scale(.96)`;
  // Open a small window at the launcher-facing edge/corner, then expand its
  // boundaries. Content keeps its layout size instead of stretching with it.
  const percent = value => `${Number((value * 100).toFixed(3))}%`;
  const folded = `inset(${[growthY * .84, (1 - growthX) * .84, (1 - growthY) * .84, growthX * .84].map(percent).join(" ")} round 8px)`;
  const frames = unfold ? [{ opacity: 0, clipPath: "inset(-48px -48px 100% -48px)" }, { opacity: 1, clipPath: "inset(-48px -48px -48px -48px)" }] : popout ?
    [{ opacity: 0, translate: from, transform: smallTransform, transformOrigin: growthOrigin, clipPath: folded }, { opacity: 1, offset: .4 },
      { opacity: 1, translate: "0 0", transform: baseTransform, transformOrigin: growthOrigin, clipPath: "inset(-48px -48px -48px -48px round 8px)" }] :
    [{ opacity: 0, translate: from }, { opacity: 1, translate: "0 0" }];
  if(unfold && element.graphiteSide===-1) frames[0].clipPath='inset(-48px -48px 100% 28%)';
  const motion = popout && !unfold ? MENU_POPOUT_MOTION : MENU_MOTION;
  const animation = element.animate(frames, motion);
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
    else timer = win.setTimeout(settle, Math.max(16, motion.duration - (animation.currentTime || 0)));
  };
  timer = win.setTimeout(settle, motion.duration);
}

function finishMenuExits(view, owner) {
  for (const exit of [...(exits.get(view)?.values() || [])]) if (!owner || exit.owner === owner) exit.finish();
}

// A snapshot may carry the sampled transform and size limits of a live menu.
// Clear them before applying its already transformed viewport rectangle.
function positionMenuExit(shell, rect, clipPath, zIndex) {
  shell.classList.add("graphite-menu-exit", "graphite-fixed-exit");
  shell.setAttribute("data-graphite-ui", "true");
  Object.assign(shell.style, { left: `${rect.left}px`, top: `${rect.top}px`, right: "", bottom: "",
    width: `${rect.width ?? rect.right - rect.left}px`, height: `${rect.height ?? rect.bottom - rect.top}px`,
    minWidth: "", minHeight: "", maxWidth: "", maxHeight: "", transform: "", transformOrigin: "", translate: "", scale: "", clipPath, zIndex });
}

// The live menu is retired synchronously. Only an inert screen-space snapshot
// fades, so the next writing contact never waits for the visual animation.
function playMenuExit(view, element, { owner = element, popout = false, zIndex = popout ? "10001" : "1003", mount } = {}) {
  if (!element?.animate || view?.motionQuery?.matches) return;
  const doc = element.ownerDocument, win = doc.defaultView, preference = view?.motionQuery;
  const style = win.getComputedStyle(element);
  if (element.hidden || style.visibility === "hidden" || style.display === "none") return;
  const rect = element.getBoundingClientRect(), opacity = style.opacity || "1", clipPath = style.clipPath || "none";
  const snapshot = cloneMenuSurface(element), shell = snapshot.element; if (!shell.animate) return;
  // A new Pie preview may arrive before several old ones have faded. Their
  // inert snapshots finish independently; ordinary root menus still retarget.
  if (!popout) finishMenuExits(view);
  finishMenuMotion(element);
  positionMenuExit(shell, rect, clipPath, zIndex);
  shell.style.opacity = opacity;
  if (popout) shell.style.setProperty("--interactive-accent", style.getPropertyValue("--interactive-accent"));
  (mount || view?.overlayHost || doc.body).appendChild(shell);
  snapshot.restoreScroll();
  const motion = popout ? MENU_POPOUT_EXIT_MOTION : MENU_EXIT_MOTION;
  const frames = popout ? [{ opacity, transform: "scale(1)" }, { opacity: 0, transform: "scale(.9)" }] : [{ opacity }, { opacity: 0 }];
  const animation = shell.animate(frames, motion);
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
    else timer = win.setTimeout(settle, Math.max(16, motion.duration - (animation.currentTime || 0)));
  };
  timer = win.setTimeout(settle, motion.duration);
  return shell;
}

module.exports = { MENU_MOTION, MENU_POPOUT_MOTION, MENU_EXIT_MOTION, MENU_POPOUT_EXIT_MOTION, MENU_PAGE_MOTION, playMenuEntrance, finishMenuEntrance, playMenuExit, finishMenuExits,
  cloneMenuSurface, positionMenuExit, playMenuPageTransition, finishMenuPageTransition, finishMenuMotion };
