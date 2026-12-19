// Opt-in, in-memory event trace. Only the hardware profile is exported.
const {mapped,reserved} = require('./input/key-bindings');
const {INPUT_DEFAULTS} = require('./input/input-profile');
const {InputCapabilities,owner} = require('./input/input-trace');
function captureInputDiagnostics(view, onComplete, {detailed=false,limit=detailed?12000:2000}={}) {
  const document = view.svg.ownerDocument, window = document.defaultView;
  const events = [], lastMoves = new Map(), started = window.performance.now();
  const input=view.input || INPUT_DEFAULTS, capabilities=new InputCapabilities(), rows=new WeakMap();
  let stopped = false, timer, overflow=false;
  const append = item => { if(events.length<limit) events.push(item); else overflow=true; };
  const native=input.nativeDiagnostics ? view.plugin?.getPenPressureSource?.(true) : null;
  const release=native?.retain(), devices=new Map();
  const detach=native?.subscribeReports?.((packet,reason)=>{
    if (stopped || overflow || view.app.workspace.activeLeaf!==view.leaf || !document.hasFocus() || view.inputBlocked()) return;
    if (!packet) { devices.clear();append({type:'hid-reset',reason,t:window.performance.now()-started});return; }
    if (!devices.has(packet.device)) devices.set(packet.device,devices.size+1);
    append({...packet,device:devices.get(packet.device),type:'hid',t:window.performance.now()-started});
  });
  const targetName = target => target === view.svg ? "svg" : target === view.scrollEl ? "scroll"
    : target === document ? "document" : target === window ? "window"
    : view.scrollEl.contains(target) ? "canvas-child" : "outside";
  // A document capture listener runs after the motion handlers, but *before*
  // SVG tip-down/up. Keep one row per event and refresh its outcome at the
  // owning handler, synchronously (several events can share a single task).
  const begin = event => {
    if (!stopped && !overflow && view.app?.workspace.activeLeaf===view.leaf)
      rows.set(event,{t:window.performance.now()-started,ownerBefore:owner(view)});
  };
  const record = (event,decision,reason) => {
    if (stopped || overflow || rows.get(event)?.type) return;
    if (event.type==='blur' && event.target!==window) return;
    if (event.type!=='blur' && (view.app?.workspace.activeLeaf!==view.leaf || view.inputBlocked())) return;
    const keyboard = event.type === "keydown" || event.type === "keyup";
    const lowerKey = keyboard && mapped(event,input.lower);
    const upperKey = keyboard && mapped(event,input.upper);
    if (keyboard && (!(lowerKey || upperKey) || reserved(event) || view.app?.workspace.activeLeaf !== view.leaf)) return;
    const scope = targetName(event.target);
    const pointerId = event.pointerId ?? null;
    const active = pointerId !== null && (pointerId === view.activePointerId || pointerId === view.panState?.pointerId || capabilities.active.has(pointerId));
    if (scope === "outside" && !active && !keyboard && !(view.panState && event.type.startsWith("mouse")) && event.type !== "blur") return;
    const row=rows.get(event) || {t:window.performance.now()-started,ownerBefore:owner(view)};
    const time=row.t;
    const edges=reason==='capture-transfer' || reason==='stale-copy' ? {pressed:0,released:0} : capabilities.observe(event,input);
    if (!detailed && !edges.pressed && !edges.released && /move|rawupdate/.test(event.type)) {
      const key = `${event.type}:${pointerId}`;
      if (time - (lastMoves.get(key) ?? -Infinity) < 20) return;
      lastMoves.set(key, time);
    }
    if (events.length >= limit) { overflow=true;return; }
    Object.assign(row,{timeStamp:event.timeStamp, type:event.type, target:scope, pointerType:event.pointerType ?? null,
      ...edges,width:event.width,height:event.height,coalesced:event.getCoalescedEvents?.().length ?? 0,
      leftWindow:event.type==='pointerout'?event.relatedTarget===null:undefined,
      pointerId, isPrimary:event.isPrimary ?? null, button:event.button ?? null, buttons:event.buttons ?? null,
      x:event.clientX ?? null, y:event.clientY ?? null, pressure:event.pressure ?? null,
      cancelable:event.cancelable,repeat:keyboard?!!event.repeat:undefined,
      lowerKey:lowerKey ? event.type : null, upperKey:upperKey ? event.type : null,
      spaceKey:lowerKey && input.lower==='Space' ? event.type : null });
    rows.set(event,row);
    append(row);
    complete(event,decision,reason);
  };
  const complete = (event,decision,reason) => {
    const row=rows.get(event);
    if (!row?.type || stopped) return;
    const pointerId=row.pointerId, current=owner(view);
    const handled=event.defaultPrevented || current!==row.ownerBefore ||
      (event.type==='pointerrawupdate' && pointerId===view.activePointerId && view.pieMenu?.isActive);
    Object.assign(row,{owner:current,decision:decision || (handled?'handled':'observed'),reason:reason ?? null,
      defaultPrevented:event.defaultPrevented,
      drawing:view.drawing, activePointerId:view.activePointerId,
      pressMode:view.pressMode ?? null, pieState:view.pieMenu?.stateName ?? null,
      pieSection:view.pieMenu?.section ?? null, pieReleasePending:Boolean(view.pieMenu?.pendingRelease),
      pieKeyHeld:Boolean(view.pieMenu?.sectionButton.keyHeld), pieBarrelDown:Boolean(view.pieMenu?.sectionButton.barrelDown),
      pieSpaceDown:input.lower==='Space' && Boolean(view.pieMenu?.sectionButton.keyHeld),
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
      lowerKeyHeld:view.lowerKeyHeld, spaceHeld:input.lower==='Space' && view.lowerKeyHeld,
      quickEditing:Boolean(view.toolHost?.quickEditing), sketchMode:view.sketchMode,
      panMode:view.panState?.mode ?? null,
      svgCapture:pointerId !== null && view.svg.hasPointerCapture(pointerId),
      scrollCapture:pointerId !== null && view.scrollEl.hasPointerCapture(pointerId) });
  };
  const types = ["pointerover", "pointerout", "pointerdown", "pointermove", "pointerrawupdate", "pointerup",
    "pointercancel", "gotpointercapture", "lostpointercapture", "mousedown", "mousemove", "mouseup", "contextmenu"];
  for (const type of types) document.addEventListener(type, record, true);
  // Observe mapped keys at the same level as the canvas handlers.
  for (const type of ["keydown", "keyup"]) window.addEventListener(type, record, true);
  window.addEventListener("blur", record, true);
  const stop = (report = true) => {
    if (stopped) return;
    stopped = true;
    window.clearTimeout(timer);
    for (const type of types) document.removeEventListener(type, record, true);
    for (const type of ["keydown", "keyup"]) window.removeEventListener(type, record, true);
    window.removeEventListener("blur", record, true);
    const nativeStatus=native?.status || (input.nativeDiagnostics?'unavailable':'off');
    detach?.();release?.();
    onComplete(report ? { version:4, detailed, userAgent:window.navigator.userAgent,
      graphite:view.plugin?.manifest?.version,obsidian:view.plugin?.apiVersion || window.navigator.userAgent.match(/Obsidian\/([\d.]+)/i)?.[1],
      electron:globalThis.process?.versions?.electron, chromium:globalThis.process?.versions?.chrome,
      input,profile:input.profile,lower:input.lower,upper:input.upper,pressureSource:view.pressureMode,huionFix:view.huionFix,
      devicePixelRatio:window.devicePixelRatio,zoom:view.zoom,nativeStatus,capabilities:capabilities.result,summary:capabilities.summary(input),
      durationMs:Math.round(window.performance.now()-started), limit, overflow, events } : null);
  };
  timer = window.setTimeout(stop, 15000);
  return { stop, begin, record, complete };
}

module.exports = { captureInputDiagnostics };
