// Opt-in, in-memory event trace. It never reads saved ink, file names or settings.
function captureInputDiagnostics(view, onComplete) {
  const document = view.svg.ownerDocument, window = document.defaultView;
  const events = [], lastMoves = new Map(), started = window.performance.now();
  let stopped = false, timer;
  const targetName = target => target === view.svg ? "svg" : target === view.scrollEl ? "scroll"
    : target === document ? "document" : target === window ? "window"
    : view.scrollEl.contains(target) ? "canvas-child" : "outside";
  const record = event => {
    const keyboard = event.type === "keydown" || event.type === "keyup";
    const spaceKey = keyboard && (event.code === "Space" || event.key === " ");
    const upperKey = keyboard && event.code === "F8";
    if (keyboard && (!(spaceKey || upperKey) || view.app?.workspace.activeLeaf !== view.leaf)) return;
    const scope = targetName(event.target);
    const pointerId = event.pointerId ?? null;
    const active = pointerId !== null && (pointerId === view.activePointerId || pointerId === view.panState?.pointerId);
    if (scope === "outside" && !active && !keyboard && !(view.panState && event.type.startsWith("mouse")) && event.type !== "blur") return;
    const time = Math.round(window.performance.now() - started);
    if (/move|rawupdate/.test(event.type)) {
      const key = `${event.type}:${pointerId}:${event.buttons}`;
      if (time - (lastMoves.get(key) ?? -Infinity) < 20) return;
      lastMoves.set(key, time);
    }
    if (events.length >= 2000) return;
    events.push({ t:time, type:event.type, target:scope, pointerType:event.pointerType ?? null,
      pointerId, isPrimary:event.isPrimary ?? null, button:event.button ?? null, buttons:event.buttons ?? null,
      x:event.clientX ?? null, y:event.clientY ?? null, pressure:event.pressure ?? null,
      cancelable:event.cancelable, defaultPrevented:event.defaultPrevented,
      drawing:view.drawing, activePointerId:view.activePointerId,
      pressMode:view.pressMode ?? null, pieState:view.pieMenu?.stateName ?? null,
      pieSection:view.pieMenu?.section ?? null, pieReleasePending:Boolean(view.pieMenu?.pendingRelease),
      pieSpaceDown:Boolean(view.pieMenu?.sectionButton.spaceDown), pieBarrelDown:Boolean(view.pieMenu?.sectionButton.barrelDown),
      huionFix:view.pieMenu?.settings?.huionFix === true,
      piePointerId:view.pieMenu?.pointerId ?? null,
      pieReleasePassive:Boolean(view.pieMenu?.pendingRelease?.passive),
      piePresentationHeld:Boolean(view.pieMenu?.pendingRelease?.presentationHeld),
      pieReleaseAge:view.pieMenu?.pendingRelease ? Math.round(window.performance.now() - view.pieMenu.pendingRelease.startedAt) : null,
      pieReleaseRemaining:view.pieMenu?.pendingRelease ? Math.round(view.pieMenu.pendingRelease.deadline - window.performance.now()) : null,
      pieReleaseButton:Boolean(view.pieMenu?.pendingRelease?.button),
      pieReleaseTaps:view.pieMenu?.pendingRelease?.taps ?? 0,
      pieHoverMoved:Boolean(view.pieMenu?.pendingRelease?.hoverMoved),
      cursorSuspended:Boolean(view.canvasCursor?.suspended),
      panPointerId:view.panState?.pointerId ?? null, panTarget:view.panState?.captureTarget ? targetName(view.panState.captureTarget) : null,
      scrollLeft:view.scrollEl.scrollLeft, scrollTop:view.scrollEl.scrollTop, zoom:view.zoom,
      spaceKey:spaceKey ? event.type : null, spaceHeld:view.spaceHeld,
      upperKey:upperKey ? event.type : null, quickEditing:Boolean(view.toolHost?.quickEditing), sketchMode:view.sketchMode,
      panMode:view.panState?.mode ?? null,
      svgCapture:pointerId !== null && view.svg.hasPointerCapture(pointerId),
      scrollCapture:pointerId !== null && view.scrollEl.hasPointerCapture(pointerId) });
  };
  const types = ["pointerover", "pointerout", "pointerdown", "pointermove", "pointerrawupdate", "pointerup",
    "pointercancel", "gotpointercapture", "lostpointercapture", "mousedown", "mousemove", "mouseup", "contextmenu"];
  for (const type of types) document.addEventListener(type, record, true);
  // Canvas window-capture handlers consume mapped Space before document
  // capture sees it. Observe keys at the same level, after the owning handler.
  for (const type of ["keydown", "keyup"]) window.addEventListener(type, record, true);
  window.addEventListener("blur", record, true);
  const stop = (report = true) => {
    if (stopped) return;
    stopped = true;
    window.clearTimeout(timer);
    for (const type of types) document.removeEventListener(type, record, true);
    for (const type of ["keydown", "keyup"]) window.removeEventListener(type, record, true);
    window.removeEventListener("blur", record, true);
    onComplete(report ? { version:3, userAgent:window.navigator.userAgent,
      durationMs:Math.round(window.performance.now()-started), limit:2000, events } : null);
  };
  timer = window.setTimeout(stop, 15000);
  // Upper-button handlers stop immediate propagation before the listeners
  // above. They forward only the events they consumed to the same recorder.
  return { stop, record };
}

module.exports = { captureInputDiagnostics };
