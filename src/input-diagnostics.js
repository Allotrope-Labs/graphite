// Opt-in, in-memory event trace. It never reads saved ink, file names or settings.
function captureInputDiagnostics(view, onComplete) {
  const document = view.svg.ownerDocument, window = document.defaultView;
  const events = [], lastMoves = new Map(), started = window.performance.now();
  let stopped = false, timer;
  const targetName = target => target === view.svg ? "svg" : target === view.scrollEl ? "scroll"
    : target === document ? "document" : target === window ? "window"
    : view.scrollEl.contains(target) ? "canvas-child" : "outside";
  const record = event => {
    const spaceKey = (event.type === "keydown" || event.type === "keyup") && (event.code === "Space" || event.key === " ");
    if ((event.type === "keydown" || event.type === "keyup") && (!spaceKey || view.app?.workspace.activeLeaf !== view.leaf)) return;
    const scope = targetName(event.target);
    const pointerId = event.pointerId ?? null;
    const active = pointerId !== null && (pointerId === view.activePointerId || pointerId === view.panState?.pointerId);
    if (scope === "outside" && !active && !spaceKey && !(view.panState && event.type.startsWith("mouse")) && event.type !== "blur") return;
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
      panPointerId:view.panState?.pointerId ?? null, panTarget:view.panState?.captureTarget ? targetName(view.panState.captureTarget) : null,
      scrollLeft:view.scrollEl.scrollLeft, scrollTop:view.scrollEl.scrollTop, zoom:view.zoom,
      spaceKey:spaceKey ? event.type : null, spaceHeld:view.spaceHeld,
      panMode:view.panState?.mode ?? null,
      svgCapture:pointerId !== null && view.svg.hasPointerCapture(pointerId),
      scrollCapture:pointerId !== null && view.scrollEl.hasPointerCapture(pointerId) });
  };
  const types = ["pointerover", "pointerout", "pointerdown", "pointermove", "pointerrawupdate", "pointerup",
    "pointercancel", "gotpointercapture", "lostpointercapture", "mousedown", "mousemove", "mouseup", "contextmenu", "keydown", "keyup"];
  for (const type of types) document.addEventListener(type, record, true);
  window.addEventListener("blur", record, true);
  const stop = (report = true) => {
    if (stopped) return;
    stopped = true;
    window.clearTimeout(timer);
    for (const type of types) document.removeEventListener(type, record, true);
    window.removeEventListener("blur", record, true);
    onComplete(report ? { version:1, userAgent:window.navigator.userAgent,
      durationMs:Math.round(window.performance.now()-started), limit:2000, events } : null);
  };
  timer = window.setTimeout(stop, 15000);
  return { stop };
}

module.exports = { captureInputDiagnostics };
