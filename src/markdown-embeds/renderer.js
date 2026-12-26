const { tr } = require("../../engine/i18n");
const { MarkdownResolver } = require("./resolver");
const { rectanglePolygon, bounds, overlaps, contains, encloses, transformPolygon } = require("../../engine/flashcard-geometry");
const { progress, createRevealMask, revealContour } = require("../flashcards/reveal");
const { themeCSS } = require("../colors/theme-palette");
const { uprightMarkdownBox } = require("../../engine/markdown-geometry");
const { ReadingScroll } = require("./reading-scroll");
const { ReadingSelection } = require("./reading-selection");
const { ReadingScrollbars } = require("./reading-scrollbars");
const { ReadingReturn } = require("./reading-return");
const { SourceTitle } = require("./source-title");
const { FoldPresentation } = require("./fold-presentation");
const { EmbedSurface } = require("./surface");
const { StackTransition } = require("./stack-transition");
const { rectPolygon } = require("../../engine/markdown-fold");
const XHTML_NS = "http://www.w3.org/1999/xhtml";
const TAP_MAX_MS = 250, DOUBLE_TAP_MS = 350, TAP_DRIFT_PX = 5, DOUBLE_TAP_PX = 20;
let serial = 0;

class MarkdownEmbedRenderer {
  constructor(view, svg) {
    this.view = view; this.svg = svg; this.doc = view.svg.ownerDocument; this.win = this.doc.defaultView;
    this.resolver = new MarkdownResolver(view.app); this.items = new Map(); this.events = []; this.revision = 0; this.inputEvents = new WeakSet();
    this.scroll = new ReadingScroll(this); this.selection = new ReadingSelection(this); this.scrollbars = new ReadingScrollbars(this); this.returns = new ReadingReturn(this);
    this.folds = new FoldPresentation(this);
    this.surface = new EmbedSurface(this);
    this.stack = new StackTransition(this);
    this.layer = svg("g", { class: "graphite-markdown-layer", "pointer-events": "none" });
    view.nodeGroup.parentNode.insertBefore(this.layer, view.nodeGroup);
    this.foregroundLayer = svg("g", { class: "graphite-markdown-foreground", "pointer-events": "none" });
    view.toolGroup.parentNode.insertBefore(this.foregroundLayer, view.toolGroup);
    this.defs = svg("defs"); this.layer.appendChild(this.defs);
    this.maskId = `graphite-reading-${++serial}`;
    this.inkMask = svg("mask", { id: this.maskId, maskUnits: "userSpaceOnUse", x: -1000000, y: -1000000, width: 2000000, height: 2000000 });
    this.inkMask.appendChild(svg("rect", { x: -1000000, y: -1000000, width: 2000000, height: 2000000, fill: "white" }));
    this.inkHoles = svg("g", { fill: "black" }); this.inkMask.appendChild(this.inkHoles); this.defs.appendChild(this.inkMask);
    this.blackId = `graphite-mask-black-${++serial}`;
    const filter = svg("filter", { id: this.blackId, "color-interpolation-filters": "sRGB" });
    filter.appendChild(svg("feColorMatrix", { type: "matrix", values: "0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0" })); this.defs.appendChild(filter);
    this.listen = (target, name, callback, options) => { target?.addEventListener(name, callback, options); this.events.push([target, name, callback, options]); };
    for (const name of ["pointerdown", "pointermove", "pointerrawupdate", "pointerup", "pointercancel", "lostpointercapture", "pointerout"]) this.listen(this.doc, name, event => this.pointer(event), true);
    this.listen(this.doc, "keypress", event => this.keyPress(event), true);
    this.listen(this.doc, "contextmenu", event => {
      if (this.selection.pending || this.selection.active?.word && this.nativePointer != null) { event.preventDefault(); event.stopImmediatePropagation(); }
    }, true);
    this.sourceEvents = ["modify", "delete", "rename"].map(name => view.app.vault.on?.(name, file => {
      if (file.extension === "md" || file.children) this.invalidateSource();
    })).filter(Boolean);
    this.metadataEvent = view.app.metadataCache.on?.("changed", file => { if (file?.extension === "md") this.invalidateSource(); });
    this.listen(this.doc, "visibilitychange", () => { if (this.doc.hidden) { this.view.foldEditor?.close(); this.suspendReading(); } });
    this.listen(view.motionQuery, "change", () => { this.stack.stop(); for (const item of this.items.values()) { this.folds.stop(item); this.surface.stopFocus(item); } });
    // Compositor-only canvas inertia does not dispatch scroll events. Observe
    // every rendered embed so viewport participation follows compositor motion.
    this.readingObserver = this.win.IntersectionObserver ? new this.win.IntersectionObserver(() => { if (this.reading && !this.doc.hidden) this.sync(); }, { root: view.scrollEl }) : null;
  }
  refreshLanguage() {
    if (this.exitButton) this.exitButton.textContent = tr("К письму", "Back to writing");
    for (const item of this.items.values()) {
      item.sourceTitle?.refreshLanguage();
      if (this.isReading(item)) item.content.setAttribute("aria-label", tr("Чтение Markdown", "Reading Markdown"));
    }
  }
  invalidateSource() {
    this.revision++; this.view.embedPicker?.sourceChanged();
    if (this.view.drawing || this.hasContact) { this.pendingRefresh = true; return; }
    this.sync();
  }
  viewport(layout = null) {
    if (this.view.flashcards) return this.view.flashcards.viewport(layout);
    const v = this.view, rect = v.svg.getBoundingClientRect(), viewport = v.scrollEl.getBoundingClientRect();
    return { minX: v.canvasOrigin.x + (viewport.left - rect.left) / v.zoom, minY: v.canvasOrigin.y + (viewport.top - rect.top) / v.zoom,
      maxX: v.canvasOrigin.x + (viewport.right - rect.left) / v.zoom, maxY: v.canvasOrigin.y + (viewport.bottom - rect.top) / v.zoom };
  }
  create(embed, owner) {
    const group = this.svg("g", { "data-embed-id": embed.id }), foreign = this.svg("foreignObject", { x: 0, y: 0, width: embed.layout.width, height: embed.layout.height });
    const host = this.doc.createElementNS(XHTML_NS, "div"); host.className = "graphite-markdown-embed"; host.inert = true;
    const content = this.doc.createElementNS(XHTML_NS, "div"); content.className = "graphite-markdown-viewport markdown-rendered"; content.tabIndex = -1;
    host.appendChild(content); foreign.appendChild(host); group.appendChild(foreign); this.layer.appendChild(group);
    const maskId = `graphite-embed-mask-${++serial}`, mask = this.svg("mask", { id: maskId, maskUnits: "userSpaceOnUse" });
    this.defs.appendChild(mask);
    const item = { embed, owner, group, foreign, host, content, mask, cardMasks: new Map(), token: 0, revision: -1 };
    content.addEventListener("click", event => {
      if (event.detail !== 0 && this.clickGuard?.id === embed.id && this.win.performance.now() - this.clickGuard.at < 500) { event.preventDefault(); event.stopImmediatePropagation(); return; }
      if (event.target.closest?.('input, button, .task-list-item-checkbox')) { event.preventDefault(); event.stopPropagation(); return; }
      const anchor = event.target.closest?.("a"); if (anchor && this.isReading(item)) {
        const link = anchor.getAttribute("data-href") || anchor.getAttribute("href");
        if (link) { event.preventDefault(); event.stopImmediatePropagation(); this.openLink(link, item, event.ctrlKey || event.metaKey); }
      }
    }, true);
    host.addEventListener("focusin", () => { if (!this.hasContact) this.focusReading(item, { keyboard: false }); });
    this.items.set(embed.id, item); if (this.reading) this.readingObserver?.observe(foreign); return item;
  }
  sync(preview = this.preview, cameraBox = null, geometryChanged = true, cameraOnly = false) {
    if (this.closed) return;
    const previousPreview = this.preview;
    this.preview = preview;
    if (!geometryChanged && !this.pendingRefresh && !this.reading && !this.draft) return;
    const readingViewport = this.reading && (cameraBox || this.viewport());
    const defer = (this.view.drawing && !preview && !previousPreview) || this.hasContact;
    // Existing page DOM and geometry stay fixed under a contact, but a held
    // canvas pan may bring new pages into reading without waiting for pen-up.
    if (defer && (!this.reading || !this.canvasPointer)) {
      if (readingViewport) this.checkReadingViewport(readingViewport);
      this.pendingRefresh = true; return;
    }
    const document = this.view.engine.document, viewport = readingViewport || cameraBox || this.viewport(), keep = new Set();
    const records = this.draft ? document.markdownEmbeds.filter(embed => !embed.ownerStrokeIds.some(id => this.draft.ownerStrokeIds.includes(id))).concat(this.draft) : document.markdownEmbeds;
    const scrolling = cameraOnly && !this.pendingRefresh && !this.pendingResolution && !this.reading && !this.draft && !this.foldPreview && !preview && !previousPreview;
    for (const embed of records) {
      const owner = this.view.engine.embeds.owner(embed), basePolygon = rectanglePolygon(owner); if (!basePolygon) continue;
      if (this.view.isStrokeVisible?.(owner) === false) continue;
      const polygon = preview?.movingIds?.has(owner.id) ? transformPolygon(basePolygon, preview.transform) : basePolygon;
      const fold = this.folds.geometry(embed, polygon);
      // After collapsing the last page, keep one offscreen anchor for input
      // ownership until another page joins or the user explicitly exits reading.
      const readingAnchor = this.reading?.keepAlive && this.reading.id === embed.id;
      if (!readingAnchor && !overlaps(bounds(fold ? rectPolygon(fold.open ? fold.expanded : fold.collapsed) : polygon), viewport)) continue;
      if (defer && this.items.has(embed.id)) { keep.add(embed.id); continue; }
      keep.add(embed.id); const item = this.items.get(embed.id) || this.create(embed, owner), previous = item.embed;
      // Scrolling only changes viewport membership. Keep the existing HTML,
      // caption and SVG frame; still update masks, arrivals and departures.
      if (scrolling && item.document === document && item.revision === this.revision && item.source === this.view.file?.path &&
          previous === embed && item.owner === owner && !item.foldMotion && !item.foldGeometry?.preview &&
          !!fold === !!item.foldGeometry && (!fold || item.frameOwnerPath === this.view.strokePaths.get(owner.id)) &&
          item.basePolygon?.every((p, i) => p.x === basePolygon[i].x && p.y === basePolygon[i].y)) continue;
      item.owner = owner; item.embed = embed; item.polygon = polygon; item.basePolygon = basePolygon;
      // Small saved frames get a moderately wider logical page, not a hidden
      // viewport. This is independent of canvas zoom and keeps larger notes at
      // their normal font size. The saved layout and drawing data stay intact.
      item.contentScale = Math.max(.65, Math.min(1, embed.layout.width / 260, embed.layout.height / 150));
      item.contentLayout = { width: embed.layout.width / item.contentScale, height: embed.layout.height / item.contentScale };
      item.textBox = uprightMarkdownBox(polygon, item.contentLayout);
      if (fold) this.folds.layout(item, fold); else if (item.foldGeometry) this.folds.clear(item);
      this.place(item);
      this.updateResolution(item, defer);
      item.host.style.setProperty("--graphite-embed-padding", `${Math.min(16, this.view.engine.document.cellSize / 2)}px`);
      const calloutColor = owner.callout && themeCSS(this.view.contentEl, owner.callout.color);
      if (calloutColor) item.host.style.setProperty("--graphite-embed-callout", calloutColor);
      else item.host.style.removeProperty?.("--graphite-embed-callout");
      if (item.revision !== this.revision || previous.target !== embed.target || item.document !== document || item.source !== this.view.file?.path) this.load(item, document);
    }
    this.syncVisibility(false,viewport);
    if (!defer) for (const [id, item] of this.items) if (!keep.has(id)) this.retire(id, item);
    this.pendingRefresh = defer;
    this.view.foldEditor?.refresh();
  }
  orderedItems() {
    return [this.layer, this.foregroundLayer].flatMap(layer => [...layer.children].map(group => this.items.get(group.getAttribute("data-embed-id"))).filter(Boolean));
  }
  place(item, raise = false) {
    this.surface.sync(item);
    const layer = this.isReading(item) || item.foldGeometry?.preview || item.foldOpen || item.foldMotion ? this.foregroundLayer : this.layer;
    if (item.group.parentNode === layer && !raise) return;
    // Reuse the live page, including nested scrolling and Selection, when its
    // presentation changes layers. Modern Chromium can preserve all DOM state.
    const nodes = [item.content, ...item.content.querySelectorAll("*")], scroll = nodes.filter(node => node.scrollTop || node.scrollLeft).map(node => [node, node.scrollTop, node.scrollLeft]);
    const focus = this.doc.activeElement, focused = item.host.contains(focus);
    const selection = this.doc.getSelection?.(), selected = item.host.contains(selection?.anchorNode) && item.host.contains(selection?.focusNode) &&
      { anchor: selection.anchorNode, anchorOffset: selection.anchorOffset, focus: selection.focusNode, focusOffset: selection.focusOffset };
    if (layer.moveBefore) layer.moveBefore(item.group, null); else layer.appendChild(item.group);
    for (const [node, top, left] of scroll) { node.scrollTop = top; node.scrollLeft = left; }
    if (selected && (selection.anchorNode !== selected.anchor || selection.anchorOffset !== selected.anchorOffset || selection.focusNode !== selected.focus || selection.focusOffset !== selected.focusOffset))
      selection.setBaseAndExtent?.(selected.anchor, selected.anchorOffset, selected.focus, selected.focusOffset);
    if (focused && this.doc.activeElement !== focus) focus.focus?.({ preventScroll: true });
  }
  isFront(item) { const children = this.foregroundLayer.children; return children[children.length - 1] === item.group; }
  focusReading(item, { animate = true, keyboard = true } = {}) {
    if (!this.isReading(item)) return false;
    const changed = this.reading.id !== item.embed.id || !this.isFront(item);
    this.reading.id = item.embed.id; if (!this.isFront(item)) this.stack.raise(item, { animate });
    if (changed || !item.surfaceFocused) this.surface.focus(item, { animate });
    if (keyboard) item.content.focus?.({ preventScroll: true });
    return true;
  }
  collapseReading(item) {
    if (!this.isReading(item) || !item.embed.fold || !item.foldOpen) return false;
    this.cancelTap(); this.leaveReading(item, true); this.reading.keepAlive = !this.reading.pages.size;
    const next = this.orderedItems().reverse().find(entry => this.isReading(entry));
    if (next) this.focusReading(next); else this.view.scrollEl.focus?.({ preventScroll: true });
    return true;
  }
  setFoldPreview(preview) { this.foldPreview = preview; this.sync(); }
  setFoldOpen(item, open, animate = true) {
    if (!item.embed.fold || item.foldOpen === open) return;
    this.stack.stop(item);
    this.surface.stopFocus(item);
    const snapshot = animate && !this.doc.hidden && !this.view.motionQuery?.matches ? this.folds.capture(item) : null;
    const from = snapshot?.from || item.textBox && { ...item.textBox }; item.foldOpen = open;
    this.folds.layout(item, this.folds.geometry(item.embed, item.basePolygon));
    this.updateResolution(item, true);
    if (animate) this.folds.animate(item, from, { snapshot }); else this.folds.stop(item);
    this.place(item);
  }
  updateResolution(item = null, fresh = false) {
    if (this.hasContact && !fresh) { this.pendingResolution = true; return; }
    for (const entry of item ? [item] : this.items.values()) {
      const box = entry.textBox; if (!box) continue;
      // A zoom changes the non-scaling frame width, not the paper polygon,
      // its paint or the owner path. place() handles those on model updates.
      if (!item && entry.frame) {
        if (entry.frameOwnerPath !== this.view.strokePaths.get(entry.owner.id) || this.isReading(entry)) this.surface.sync(entry);
        else if (entry.surfaceZoom !== this.view.zoom) {
          this.stack.sync(entry);
          this.surface.updateZoom(entry);
        }
      }
      // Chromium can magnify foreignObject's composited HTML at its old raster
      // scale. CSS zoom paints glyphs at the projected screen size; the inverse
      // SVG scale preserves the saved logical layout, scroll units and geometry.
      // Device pixel ratio is already applied by Chromium, never multiply twice.
      const density = Math.max(1, Math.min(8, this.view.zoom * box.scale)), { width, height } = entry.contentLayout;
      const signature = `${box.scale}:${box.x}:${box.y}:${width}:${height}:${density}`;
      if (entry.resolutionSignature === signature) continue;
      entry.resolutionSignature = signature; entry.resolution = density;
      entry.foreign.setAttribute("transform", `matrix(${box.scale / density} 0 0 ${box.scale / density} ${box.x} ${box.y})`);
      entry.foreign.setAttribute("width", width * density); entry.foreign.setAttribute("height", height * density);
      entry.host.style.width = `${width}px`; entry.host.style.height = `${height}px`; entry.host.style.zoom = String(density);
      entry.sourceTitle?.refresh();
    }
    if (!fresh) this.pendingResolution = false;
    this.scrollbars.schedule();
    this.view.foldEditor?.refresh();
  }
  async load(item, document) {
    const token = ++item.token, revision = this.revision, target = item.embed.target;
    item.pendingComponent?.close(); item.pendingComponent = null; item.staged = null;
    item.revision = revision; item.document = document; item.source = this.view.file?.path;
    const valid = () => !this.closed && item.token === token && revision === this.revision && this.items.get(item.embed.id) === item && document === this.view.engine.document && item.embed.target === target;
    item.host.classList.add("is-loading");
    try {
      const result = await this.resolver.resolve(target, item.source || ""); if (!valid()) return;
      const stage = this.doc.createElementNS(XHTML_NS, "div"), component = this.view.createMarkdownPreview();
      item.pendingComponent?.close(); item.pendingComponent = component;
      await component.render(result.renderText, stage, result.path);
      if (!valid()) { component.close(); return; }
      const staged = { stage, component, result, token, revision, document, target };
      if (this.view.drawing || this.hasContact && (!this.canvasPointer || item.rendered)) { item.staged = staged; this.pendingRefresh = true; return; }
      this.apply(item, staged);
    } catch (error) {
      if (!valid()) return;
      item.pendingComponent?.close(); item.pendingComponent = null;
      const stage = this.doc.createElementNS(XHTML_NS, "p"); stage.textContent = error.message; stage.className = "graphite-markdown-error";
      const staged = { stage, component: null, result: null, token, revision, document, target };
      if (this.view.drawing || this.hasContact && (!this.canvasPointer || item.rendered)) { item.staged = staged; this.pendingRefresh = true; } else this.apply(item, staged);
    }
  }
  apply(item, staged) {
    if (this.closed || staged.token !== item.token || staged.revision !== this.revision || staged.document !== this.view.engine.document ||
      staged.target !== item.embed.target || this.items.get(item.embed.id) !== item) {
      staged.component?.close();
      if (item.pendingComponent === staged.component) item.pendingComponent = null;
      if (item.staged === staged) item.staged = null;
      return;
    }
    this.returns.finish(item);
    this.stack.stop(item);
    if (this.isReading(item)) this.scroll.stop({ reset: true });
    item.component?.close(); item.component = staged.component; item.pendingComponent = null; item.staged = null; item.result = staged.result; item.rendered = true;
    item.sourceTitle?.destroy(); item.sourceTitle = staged.result?.path ? new SourceTitle(this.doc, staged.result) : null;
    if (item.sourceTitle) staged.stage.insertBefore(item.sourceTitle.element, staged.stage.firstChild);
    item.content.replaceChildren(staged.stage); item.host.classList.remove("is-loading");
    // Ink measures its preview in screen pixels. Only clear those measurements
    // inside our rendered copy so the scaled viewport can use intrinsic sizing.
    for (const box of staged.stage.querySelectorAll('.ddc_ink_drawing-embed .ddc_ink_resize-container')) {
      box.style.removeProperty('max-width'); box.style.removeProperty('height');
    }
    for (const preview of staged.stage.querySelectorAll('.ddc_ink_drawing-embed-preview')) {
      preview.style.removeProperty('position'); preview.style.removeProperty('height');
      for (const image of preview.querySelectorAll('svg, img')) {
        image.style.removeProperty('max-height'); image.style.removeProperty('height');
      }
    }
    item.sourceTitle?.refresh();
    this.folds.title(item);
    for (const input of item.content.querySelectorAll("input")) { input.disabled = true; input.tabIndex = -1; }
    item.content.scrollTop = 0; item.content.scrollLeft = 0; this.syncVisibility(); this.scrollbars.schedule();
  }
  flush() {
    if (this.view.drawing || this.hasContact || this.closed) return;
    if (this.pendingResolution) this.updateResolution();
    for (const item of this.items.values()) if (item.staged) this.apply(item, item.staged);
    if (this.pendingRefresh) this.sync();
  }
  syncVisibility(refreshReading = true, viewport = null) {
    if (this.reading) this.maskReadingInk();
    // A viewport update can replace every visible page, including during
    // compositor-only coast. Render newcomers before retiring the old readers.
    if (refreshReading && this.reading && !this.doc.hidden && !this.view.drawing && (!this.hasContact || this.canvasPointer)) { this.sync(undefined,viewport); return; }
    const cards = this.view.flashcards?.cards || [];
    for (const item of this.items.values()) {
      const source = bounds(item.basePolygon), box = bounds(item.polygon);
      const intersects = card => overlaps(card.box, box) || item.foldGeometry && overlaps(card.box, source);
      const concealed = cards.filter(card => !this.view.flashcards.isOpen(card.id) && intersects(card));
      const inaccessible = concealed.length > 0 || cards.some(card => this.view.flashcards.transitions.has(card.id) && intersects(card));
      // A card may cover the collapsed anchor without covering the expanded
      // page. Never leave a readable snapshot outside that card's aperture.
      if (inaccessible && this.isReading(item)) this.leaveReading(item);
      if (inaccessible) { this.stack.stop(item); this.folds.stop(item); this.surface.stopFocus(item); }
      const b = box;
      const blocked = cards.filter(card => (!this.view.flashcards.isOpen(card.id) || this.view.flashcards.transitions.has(card.id)) && overlaps(card.box, b));
      // The upright box already fits inside its frame. A redundant SVG mask
      // forces offscreen raster compositing and softens ordinary Markdown text.
      const now = this.win.performance.now(), signature = JSON.stringify([item.polygon, blocked.map(card => [card.id, card.polygon, this.view.flashcards.transitions.get(card.id) && now])]);
      if (signature !== item.maskSignature) {
        item.mask.setAttribute("x", b.minX - 2); item.mask.setAttribute("y", b.minY - 2); item.mask.setAttribute("width", b.maxX - b.minX + 4); item.mask.setAttribute("height", b.maxY - b.minY + 4);
        if (blocked.length) item.group.setAttribute("mask", `url(#${item.mask.id || item.mask.getAttribute("id")})`);
        else item.group.removeAttribute("mask");
        item.maskSignature = signature; item.mask.replaceChildren(this.svg("polygon", { points: item.polygon.map(p => `${p.x},${p.y}`).join(" "), fill: "white" }));
        const used = new Set();
        for (const card of blocked) {
          used.add(card.id); const points = card.polygon.map(p => `${p.x},${p.y}`).join(" "), transition = this.view.flashcards.transitions.get(card.id);
          const value = transition && progress(transition, now), aperture = transition?.from || (transition?.kind === "reveal" ? transition : null);
          const polygon = this.svg("polygon", { points, fill: "black", opacity: transition && !aperture ? value.eased : 1 });
          if (aperture) {
            let entry = item.cardMasks.get(card.id);
            if (!entry) { const id = `graphite-aperture-${++serial}`, mask = this.svg("mask", { id, maskUnits: "userSpaceOnUse" }); this.defs.appendChild(mask); entry = { id, mask }; item.cardMasks.set(card.id, entry); }
            const box = card.box; for (const [key, val] of Object.entries({ x: box.minX - 2, y: box.minY - 2, width: box.maxX - box.minX + 4, height: box.maxY - box.minY + 4 })) entry.mask.setAttribute(key, val);
            entry.mask.replaceChildren(this.svg("polygon", { points, fill: "white" }));
            const texture = this.view.flashcards.renderer.items.get(card.id)?.texture;
            if (texture) {
              texture.contour ||= revealContour(card.id); texture.mask ||= createRevealMask(this.doc, card.id, texture.contour);
              if (texture.mask?.canvas.toDataURL) {
                texture.markdownMaskURL ||= texture.mask.canvas.toDataURL();
                const radius = aperture.radius * (transition.from ? 1 : value.eased), size = radius * texture.mask.factor;
                if (size > 0) entry.mask.appendChild(this.svg("image", { href: texture.markdownMaskURL, x: aperture.point.x - size, y: aperture.point.y - size,
                  width: size * 2, height: size * 2, opacity: transition.from ? 1 - value.eased : 1, filter: `url(#${this.blackId})` }));
              }
            }
            polygon.setAttribute("mask", `url(#${entry.id})`);
          }
          item.mask.appendChild(polygon);
        }
        for (const [id, entry] of item.cardMasks) if (!used.has(id)) { entry.mask.remove(); item.cardMasks.delete(id); }
      }
      if (item.inaccessible !== inaccessible) item.host.setAttribute("aria-hidden", String(inaccessible));
      item.inaccessible = inaccessible;
      item.group.classList.toggle("graphite-embed-concealed", item.foldGeometry?.preview && inaccessible ||
        concealed.some(card => !this.view.flashcards.transitions.has(card.id) && encloses(card.polygon, item.polygon)));
    }
    this.checkReadingViewport(viewport);
  }
  checkReadingViewport(viewport = null) {
    if (!this.reading) return;
    if (!this.reading.pages.size && !this.reading.keepAlive && this.doc.hidden) { this.exitReading({ flush: false, preservePan: true, smooth: false }); return; }
    if (this.doc.hidden) return;
    const visible = viewport || this.viewport();
    for (const item of this.items.values()) {
      const box = item.textBox, participates = !item.inaccessible && (!item.embed.fold || item.foldOpen) && item.embed.id !== "markdown-draft" && box &&
        box.x + box.width > visible.minX && box.x < visible.maxX && box.y + box.height > visible.minY && box.y < visible.maxY;
      if (participates) this.joinReading(item);
      else if (this.isReading(item)) this.leaveReading(item);
    }
    if (!this.reading.pages.size) {
      // Empty space between frames must not end a pan's reading session before
      // the next page can join. Recheck normally once that owned pan stops.
      const pan = this.canvasPointer;
      if (!this.reading.keepAlive && (!pan || pan.cancelled || this.view.panState?.pointerId !== pan.id)) this.exitReading({ flush: false, preservePan: true });
    }
    else if (!this.reading.pages.has(this.reading.id)) this.focusReading(this.reading.pages.values().next().value.item, { keyboard: false });
  }
  isReading(item) { return !!item && this.reading?.pages.get(item.embed.id)?.item === item; }
  readingItem(target) {
    if (!this.reading || !target) return null;
    for (const { item } of this.reading.pages.values()) if (item.host.contains(target)) return item;
    return null;
  }
  joinReading(item) {
    if (this.isReading(item)) { this.reading.pages.get(item.embed.id).hole.setAttribute("points", item.polygon.map(p => `${p.x},${p.y}`).join(" ")); return; }
    this.returns.finish(item);
    const page = { item, scrollElements: new Set(
      [...item.content.querySelectorAll("*")].filter(element => element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight)) };
    this.reading.pages.set(item.embed.id, page);
    this.reading.keepAlive = false;
    page.hole = this.svg("polygon", { points: item.polygon.map(p => `${p.x},${p.y}`).join(" ") }); this.inkHoles.appendChild(page.hole);
    item.host.inert = false; item.host.classList.add("is-reading"); item.content.tabIndex = 0; item.content.setAttribute("aria-label", tr("Чтение Markdown", "Reading Markdown"));
    this.scrollbars.start(item);
    this.place(item);
  }
  leaveReading(item, smooth = false) {
    const page = this.reading?.pages.get(item.embed.id); if (!page) return;
    this.stack.stop(item);
    this.surface.stopFocus(item);
    if (this.pointerContact?.embedId === item.embed.id || this.selection.active?.item === item) this.cancelReadingContact(item);
    if (this.readingItem(this.scroll.motion?.targets[0]) === item) this.scroll.stop();
    this.selection.clear(item); this.scrollbars.stop(item); page.hole.remove();
    this.returns.start(item, page, smooth);
    item.host.classList.remove("is-reading", "is-scrolling", "is-selecting"); item.host.inert = true;
    item.content.tabIndex = -1; item.content.removeAttribute("title"); item.content.removeAttribute("aria-label");
    this.reading.pages.delete(item.embed.id);
    this.setFoldOpen(item, false, smooth);
    this.place(item);
  }
  cancelReadingContact(item) {
    const press = this.pointerContact, nativeCapture = this.nativeCapture, nativePointer = this.nativePointer;
    if (!this.canvasPointer && (press || nativePointer != null)) {
      this.canvasPointer = { id: press?.id ?? nativePointer, embedId: item.embed.id, capture: press?.capture || nativeCapture,
        document: this.view.engine.document, signature: this.tapSignature(item), cancelled: true };
      this.clickGuard = { id: item.embed.id, at: this.win.performance.now() };
    }
    this.selection.stop(); this.pointerContact = null; this.nativePointer = null; this.nativeSelection = null; this.nativeCapture = null;
    if (press?.capture?.hasPointerCapture?.(press.id)) press.capture.releasePointerCapture(press.id);
    if (nativeCapture?.hasPointerCapture?.(nativePointer)) nativeCapture.releasePointerCapture(nativePointer);
  }
  maskReadingInk() {
    this.masked ||= [];
    const groups = [this.view.highlightGroup, this.view.nodeGroup, this.view.wetGroup, this.view.activeGroup].filter(Boolean);
    for (const group of new Set(groups)) {
      if (this.masked.some(entry => entry.group === group)) continue;
      const mask = group.getAttribute("mask"), parent = group.parentNode;
      if (mask && mask !== "none" && parent) {
        // Multiplying masks on separate ancestors preserves the live coverage
        // mask. Its owner may update it while the Markdown reader is open.
        const wrapper = this.svg("g", { class: "graphite-reading-ink", mask: `url(#${this.maskId})` });
        parent.insertBefore(wrapper, group); wrapper.appendChild(group);
        this.masked.push({ group, wrapper });
      } else {
        this.masked.push({ group, mask }); group.setAttribute("mask", `url(#${this.maskId})`);
      }
    }
  }
  restoreReadingInk() {
    for (const { group, mask, wrapper } of this.masked || []) {
      if (wrapper) {
        if (group.parentNode === wrapper) {
          if (wrapper.parentNode) wrapper.parentNode.insertBefore(group, wrapper); else wrapper.removeChild(group);
        }
        wrapper.remove();
      } else if (group.getAttribute("mask") === `url(#${this.maskId})`) {
        mask == null ? group.removeAttribute("mask") : group.setAttribute("mask", mask);
      }
    }
    this.masked = null;
  }
  enterReading(id) {
    const item = this.items.get(id); if (!item || item.host.getAttribute("aria-hidden") === "true") return false;
    if (this.view.foldEditor?.session) return false;
    this.setFoldOpen(item, true);
    if (this.reading) { this.syncVisibility(); if (this.focusReading(item)) return true; this.setFoldOpen(item, false, false); return false; }
    this.exitReading(); this.returns.finish(); this.view.stopSmoothNavigation(); this.view.stopPanInertia(); this.view.pauseRecognition();
    this.view.flashcards?.cancelContact(); this.view.flashcards?.closeMenu(); this.view.strokeLinks?.reset();
    this.reading = { id, pages: new Map() };
    this.view.beginnerHint?.invalidate();
    for (const entry of this.items.values()) this.readingObserver?.observe(entry.foreign);
    this.maskReadingInk();
    this.exitButton = this.doc.createElement("button"); this.exitButton.className = "graphite-markdown-exit"; this.exitButton.textContent = tr("К письму", "Back to writing");
    this.exitButton.setAttribute("data-graphite-ui", "true"); this.exitButton.addEventListener("click", () => this.exitReading()); this.view.contentEl.appendChild(this.exitButton);
    this.view.scrollEl.focus?.({ preventScroll: true }); this.syncVisibility();
    const joined = this.focusReading(item); if (!joined) this.setFoldOpen(item, false, false); return joined;
  }
  exitReading({ flush = true, preservePan = false, smooth = true } = {}) {
    this.stack.stop();
    this.cancelTap();
    this.scrollbars.stop();
    const contactItem = this.selection.active?.item;
    this.scroll.stop({ reset: true }); this.selection.stop();
    this.readingObserver?.disconnect();
    if (!preservePan) this.stopCanvasPointer();
    if (!this.reading) return;
    if (!preservePan) this.view.stopPanInertia();
    const item = this.items.get(this.pointerContact?.embedId) || contactItem || this.items.get(this.reading.id);
    const press = this.pointerContact, nativeCapture = this.nativeCapture, nativePointer = this.nativePointer;
    // A contact cancelled by viewport movement still owns its remaining input:
    // a later barrel packet must not become a new canvas or menu gesture.
    if (preservePan && !this.canvasPointer && (press || nativePointer != null)) {
      this.canvasPointer = { id: press?.id ?? nativePointer, embedId: item?.embed.id, capture: press?.capture || nativeCapture,
        document: this.view.engine.document, signature: item && this.tapSignature(item), cancelled: true };
      this.clickGuard = { id: this.reading.id, at: this.win.performance.now() };
    }
    this.pointerContact = null; this.nativePointer = null; this.nativeSelection = null; this.nativeCapture = null;
    for (const { item: entry } of this.reading.pages.values()) this.leaveReading(entry, smooth);
    this.reading = null;
    this.view.beginnerHint?.invalidate();
    if (press?.capture?.hasPointerCapture?.(press.id)) press.capture.releasePointerCapture(press.id);
    if (nativeCapture?.hasPointerCapture?.(nativePointer)) nativeCapture.releasePointerCapture(nativePointer);
    this.restoreReadingInk();
    this.exitButton?.remove(); this.exitButton = null; this.view.scrollEl.focus?.({ preventScroll: true });
    if (flush) this.flush();
  }
  suspendReading() {
    this.stack.stop();
    for (const item of this.items.values()) { this.folds.stop(item); this.surface.stopFocus(item); }
    this.returns.finish();
    this.cancelTap(); this.scroll.stop(); this.selection.stop();
    if (this.hasContact) this.clickGuard = { id: this.reading?.id, at: this.win.performance.now() };
    this.stopCanvasPointer();
    if (this.reading) this.view.stopPanInertia();
    const press = this.pointerContact, nativeCapture = this.nativeCapture, nativePointer = this.nativePointer;
    this.pointerContact = null; this.nativePointer = null; this.nativeSelection = null; this.nativeCapture = null;
    for (const { item } of this.reading?.pages.values() || []) item.host.classList.remove("is-scrolling", "is-selecting");
    if (press?.capture?.hasPointerCapture?.(press.id)) press.capture.releasePointerCapture(press.id);
    if (nativeCapture?.hasPointerCapture?.(nativePointer)) nativeCapture.releasePointerCapture(nativePointer);
    this.flush();
  }
  wheel(event) {
    const item = this.readingItem(event.target); if (!item) return false;
    if (!this.hasContact) this.focusReading(item);
    event.preventDefault(); event.stopPropagation?.();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? item.content.clientHeight : 1;
    let x = (event.deltaX || 0) * (event.deltaMode === 2 ? item.content.clientWidth : unit), y = (event.deltaY || 0) * unit;
    if (event.shiftKey && !x) { x = y; y = 0; }
    if (this.hasContact) this.scroll.stop();
    else this.scroll.wheel(this.scrollTargets(event.target, item), x, y);
    return true;
  }
  scrollTargets(target, item) {
    target = this.scrollbars.target(target) || target;
    const targets = [];
    for (let element = target; element && item.content.contains(element); element = element.parentNode) {
      const style = this.win.getComputedStyle(element), scrollable = element === item.content ||
        (element.scrollWidth > element.clientWidth && /auto|scroll/.test(style.overflowX) || element.scrollHeight > element.clientHeight && /auto|scroll/.test(style.overflowY));
      if (scrollable) {
        targets.push(element);
        const page = this.reading?.pages.get(item.embed.id);
        if (page && element !== item.content) page.scrollElements.add(element);
      }
      if (element === item.content) break;
    }
    if (!targets.includes(item.content)) targets.push(item.content);
    return targets;
  }
  scrollContent(targets, dx, dy) {
    return this.scroll.scroll(targets, dx, dy);
  }
  get hasContact() { return !!this.pointerContact || this.nativePointer != null || !!this.canvasPointer; }
  stopCanvasPointer(inertia = false) {
    const press = this.canvasPointer; if (!press) return;
    this.canvasPointer = null;
    this.clickGuard = { id: press.embedId, at: this.win.performance.now() };
    if (this.view.panState?.pointerId === press.id) this.view.stopPanning(true, inertia);
    if (press.capture?.hasPointerCapture?.(press.id)) press.capture.releasePointerCapture(press.id);
  }
  canvasInput(event) {
    if (this.view.foldEditor?.session) { this.view.foldEditor.pointer(event); return true; }
    if (!this.reading && !this.canvasPointer) return this.ownsInput(event);
    // Document capture usually owns these first; keep direct view routing safe
    // as well, without letting reading input reach tools or alternative actions.
    if (!this.inputEvents.has(event)) this.pointer(event);
    return true;
  }
  readingBounds() {
    const pane = this.view.scrollEl, rect = pane.getBoundingClientRect(), left = rect.left + (pane.clientLeft || 0), top = rect.top + (pane.clientTop || 0);
    return { left, top, right: Math.min(rect.right, left + pane.clientWidth), bottom: Math.min(rect.bottom, top + pane.clientHeight) };
  }
  caretAt(event, item) {
    const rect = item.content.getBoundingClientRect(), canvas = this.readingBounds(), scale = this.view.zoom * item.textBox.scale;
    const contentLeft = rect.left + (item.content.clientLeft || 0) * scale, contentTop = rect.top + (item.content.clientTop || 0) * scale;
    const left = Math.max(contentLeft, canvas.left), top = Math.max(contentTop, canvas.top);
    const right = Math.min(rect.right, contentLeft + item.content.clientWidth * scale, canvas.right), bottom = Math.min(rect.bottom, contentTop + item.content.clientHeight * scale, canvas.bottom);
    if (right - left <= 2 || bottom - top <= 2) return null;
    const x = Math.max(left + 1, Math.min(right - 1, event.clientX)), y = Math.max(top + 1, Math.min(bottom - 1, event.clientY));
    const caret = this.doc.caretPositionFromPoint?.(x, y), range = !caret && this.doc.caretRangeFromPoint?.(x, y);
    const node = caret?.offsetNode || range?.startContainer, offset = caret?.offset ?? range?.startOffset;
    return item.content.contains(node) ? { node, offset } : null;
  }
  onScrollbar(event) {
    return this.scrollbars.hit(event);
  }
  dragScrollbar(bar, event) {
    this.scrollbars.drag(bar, event);
  }
  cancelTap() { this.tapContact = null; this.lastTap = null; }
  tapSignature(item) {
    const embed = this.view.engine.embeds.get(item.embed.id);
    return JSON.stringify([embed, rectanglePolygon(embed && this.view.engine.embeds.owner(embed))]);
  }
  tapItem(event) {
    const point = this.view.getPoint(event);
    return this.orderedItems().reverse().find(item => item.embed.id !== "markdown-draft" &&
      item.document === this.view.engine.document && item.host.getAttribute("aria-hidden") !== "true" && contains(point, item.polygon)) || null;
  }
  beginTap(event) {
    this.tapContact = null;
    const v = this.view;
    if (!v.ready || this.reading || v.engine.document.captureInk || v.toolHost?.mode || v.flashcards?.contact ||
      event.button !== 0 || event.isPrimary === false || (event.buttons & 34) || v.isPanPointer(event)) { this.lastTap = null; return; }
    const item = this.tapItem(event); if (!item) { this.lastTap = null; return; }
    const at = this.win.performance.now(), signature = this.tapSignature(item);
    const second = this.lastTap?.id === item.embed.id && this.lastTap.document === v.engine.document && this.lastTap.signature === signature &&
      this.lastTap.pointerType === event.pointerType && at - this.lastTap.at <= DOUBLE_TAP_MS &&
      Math.hypot(event.clientX - this.lastTap.x, event.clientY - this.lastTap.y) <= DOUBLE_TAP_PX;
    this.lastTap = null;
    this.tapContact = { id: item.embed.id, pointerId: event.pointerId, pointerType: event.pointerType, x: event.clientX, y: event.clientY,
      started: at, document: v.engine.document, signature, second };
  }
  moveTap(event) {
    const press = this.tapContact; if (!press) return;
    if (event.pointerId !== press.pointerId || this.view.isPanPointer(event) || (event.buttons & 34) ||
      [...(event.getCoalescedEvents?.() || []), event].some(sample => Math.hypot(sample.clientX - press.x, sample.clientY - press.y) > TAP_DRIFT_PX)) this.cancelTap();
  }
  finishTap(event) {
    this.moveTap(event); const press = this.tapContact; if (!press) return false;
    this.tapContact = null;
    const item = this.items.get(press?.id), now = this.win.performance.now();
    if (event.type !== "pointerup" || now - press.started > TAP_MAX_MS || (event.pointerType !== 'touch' && this.view.pressMode !== "ink") ||
      press.document !== this.view.engine.document || this.tapItem(event) !== item || this.tapSignature(item) !== press.signature) { this.lastTap = null; return false; }
    if (event.pointerType !== 'touch') { this.view.pieMenu?.cancel(); this.view.resetPressState(); }
    if (press.second) this.enterReading(press.id);
    else this.lastTap = { ...press, at: now };
    this.flush(); return true;
  }
  pointer(event) {
    if (this.view.foldEditor?.session) return this.view.foldEditor.pointer(event);
    if (this.tapContact && event.type === "pointerdown" && event.pointerId !== this.tapContact.pointerId) this.cancelTap();
    if (this.canvasPointer) return this.panPointer(event);
    if (!this.reading) {
      if (event.type === "pointerdown" && !this.view.svg.contains(event.target)) this.cancelTap();
      return false;
    }
    const canvas = this.view.svg.contains(event.target) || this.view.scrollEl.contains(event.target);
    const contactItem = this.items.get(this.pointerContact?.embedId) || this.selection.active?.item;
    const targetItem = this.readingItem(event.target);
    const pointItem = canvas && this.tapItem(event);
    const item = contactItem || targetItem || pointItem || this.items.get(this.reading.id); if (!item) return false;
    const inside = targetItem === item || pointItem === item && this.isReading(item);
    const collapsed = !inside && pointItem === item && !!item.embed.fold && !item.foldOpen;
    const contactId = this.pointerContact?.id ?? this.nativePointer;
    const buttonPan = (event.pointerType === "mouse" || event.pointerType === "pen") &&
      ((event.buttons & 2) !== 0 || event.type === "pointerdown" && event.button === 2) && !(event.buttons & 32);
    const startsPan = event.type === "pointerdown" || event.pointerType === "pen" && ["pointermove", "pointerrawupdate"].includes(event.type);
    if (this.view.ready && !this.doc.hidden && startsPan && buttonPan && event.isPrimary !== false &&
      (contactId == null || contactId === event.pointerId) && (inside || canvas && !event.target?.closest?.("[data-graphite-ui]"))) {
      // Reuse a reading contact's capture. Releasing it before the pan starts
      // sends lostpointercapture and can terminate an in-contact barrel switch.
      const capture = this.pointerContact?.capture || this.nativeCapture;
      this.pointerContact = null; this.nativePointer = null; this.nativeCapture = null; this.nativeSelection = null;
      this.scroll.stop(); this.selection.stop(); this.cancelTap();
      item.host.classList.remove("is-scrolling", "is-selecting");
      this.view.startPanning(event, "button", event.type === "pointerrawupdate" ? event : null, capture);
      if (this.view.panState) this.canvasPointer = { id: event.pointerId, embedId: item.embed.id, capture: this.view.panState.captureTarget,
        document: this.view.engine.document, signature: this.tapSignature(item) };
      else if (capture?.hasPointerCapture?.(event.pointerId)) capture.releasePointerCapture(event.pointerId);
      this.clickGuard = { id: item.embed.id, at: this.win.performance.now() };
      this.inputEvents.add(event); event.preventDefault(); event.stopImmediatePropagation?.();
      return true;
    }
    if (event.type === "pointerout") return false;
    if (this.nativePointer != null) {
      this.inputEvents.add(event);
      if (event.pointerId !== this.nativePointer) { this.selection.cancel(); event.preventDefault(); event.stopImmediatePropagation?.(); return true; }
      event.preventDefault(); event.stopImmediatePropagation?.();
      this.lastTap = null;
      if (["pointermove", "pointerrawupdate", "pointerup"].includes(event.type)) this.selection.update(event, { animate: event.type !== "pointerup" });
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
        this.selection.stop();
        if (this.nativeSelection) this.clickGuard = { id: item.embed.id, at: this.win.performance.now() };
        const capture = this.nativeCapture, id = this.nativePointer;
        this.nativePointer = null; this.nativeSelection = null; this.nativeCapture = null; item.host.classList.remove("is-selecting");
        if (capture?.hasPointerCapture?.(id)) capture.releasePointerCapture(id);
        this.flush();
      }
      return true;
    }
    const press = this.pointerContact;
    if (press) {
      this.inputEvents.add(event);
      if (event.pointerId !== press.id) { press.invalid = true; this.selection.cancelHold(); event.preventDefault(); event.stopImmediatePropagation?.(); return true; }
      event.preventDefault(); event.stopImmediatePropagation?.();
      for (const sample of [...(event.getCoalescedEvents?.() || []), event]) press.drift = Math.max(press.drift, Math.hypot(sample.clientX - press.x, sample.clientY - press.y));
      if (event.buttons & 34) press.invalid = true;
      if (press.invalid || press.drift > TAP_DRIFT_PX) this.selection.cancelHold();
      if (press.bar && ["pointermove", "pointerrawupdate", "pointerup"].includes(event.type)) this.dragScrollbar(press.bar, event);
      else if (!press.outside && !press.collapsed && !press.blocked && press.drift > TAP_DRIFT_PX && ["pointermove", "pointerrawupdate", "pointerup"].includes(event.type)) {
        const scale = this.view.zoom * item.textBox.scale;
        this.scrollContent(press.scrollTargets, (press.lastX - event.clientX) / scale, (press.lastY - event.clientY) / scale);
        item.host.classList.add("is-scrolling");
      }
      if (["pointermove", "pointerrawupdate"].includes(event.type) && (event.clientX !== press.lastX || event.clientY !== press.lastY)) this.scroll.sample(press, event.clientX, event.clientY);
      press.lastY = event.clientY; press.lastX = event.clientX;
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
        this.selection.cancelHold();
        this.clickGuard = { id: item.embed.id, at: this.win.performance.now() }; item.host.classList.remove("is-scrolling");
        this.pointerContact = null; if (press.capture?.hasPointerCapture?.(press.id)) press.capture.releasePointerCapture(press.id);
        if (press.clearSelection && event.type === "pointerup" && !press.invalid && press.drift <= TAP_DRIFT_PX && this.win.performance.now() - press.started <= TAP_MAX_MS &&
          press.document === this.view.engine.document && press.signature === this.tapSignature(item) && !this.selection.selectedHit(event, item)) {
          for (const { item: page } of this.reading.pages.values()) this.selection.clear(page);
        }
        if (press.outside) {
          const valid = event.type === "pointerup" && !press.invalid && press.drift <= TAP_DRIFT_PX && this.win.performance.now() - press.started <= TAP_MAX_MS &&
            press.document === this.view.engine.document && press.signature === this.tapSignature(item) && !this.readingItem(event.target) &&
            ![...this.reading.pages.values()].some(page => contains(this.view.getPoint(event), page.item.polygon));
          if (valid && press.second) this.exitReading();
          else this.lastTap = valid ? { id: item.embed.id, document: press.document, signature: press.signature, pointerType: press.pointerType,
            outside: true, at: this.win.performance.now(), x: event.clientX, y: event.clientY } : null;
        } else if (event.type === "pointerup" && !press.invalid && !press.bar) {
          if (press.drift > TAP_DRIFT_PX) { if (!press.collapsed) this.scroll.coast(press); }
          else if (press.link) this.openLink(press.link, item, event.ctrlKey || event.metaKey);
          else {
            const valid = press.tap && this.win.performance.now() - press.started <= TAP_MAX_MS && press.document === this.view.engine.document &&
              press.signature === this.tapSignature(item) && this.tapItem(event) === item;
            if (valid && press.second) {
              if (press.collapsed) this.enterReading(item.embed.id);
              else if (item.foldOpen) this.collapseReading(item);
            }
            else this.lastTap = valid ? { id: item.embed.id, document: press.document, signature: press.signature, pointerType: press.pointerType,
              outside: false, collapsed: press.collapsed, at: this.win.performance.now(), x: event.clientX, y: event.clientY } : null;
          }
        }
        this.flush();
      }
      return true;
    }
    if (event.type !== "pointerdown") { if (canvas) this.inputEvents.add(event); return false; }
    if (!inside && (!canvas || event.target?.closest?.("[data-graphite-ui]"))) { this.lastTap = null; return false; }
    this.scroll.stop(); this.clickGuard = null;
    this.inputEvents.add(event);
    if (inside && event.pointerType === "mouse" && event.button === 0 && event.isPrimary !== false && !(event.buttons & 34) && event.shiftKey && !this.scrollbars.target(event.target)) {
      event.preventDefault(); event.stopImmediatePropagation?.();
      this.selection.begin(event, item);
      return true;
    }
    event.preventDefault(); event.stopImmediatePropagation?.();
    const anchor = event.target.closest?.("a"), link = anchor?.getAttribute("data-href") || anchor?.getAttribute("href");
    const now = this.win.performance.now(), signature = this.tapSignature(item);
    const second = this.lastTap?.outside === (!inside && !collapsed) && !!this.lastTap.collapsed === collapsed && this.lastTap.id === item.embed.id && this.lastTap.document === this.view.engine.document && this.lastTap.signature === signature &&
      this.lastTap.pointerType === event.pointerType && now - this.lastTap.at <= DOUBLE_TAP_MS &&
      Math.hypot(event.clientX - this.lastTap.x, event.clientY - this.lastTap.y) <= DOUBLE_TAP_PX;
    this.lastTap = null;
    const capture = inside ? item.host : this.view.svg;
    const blocked = event.isPrimary === false || event.button !== 0 && !(inside && event.pointerType === "mouse" && event.button === 1) || !!(event.buttons & 34);
    if (inside && !blocked) this.focusReading(item);
    const bar = inside && !blocked ? this.onScrollbar(event) : null;
    this.pointerContact = { id: event.pointerId, embedId: item.embed.id, pointerType: event.pointerType, x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY,
      drift: 0, invalid: blocked, blocked, bar, link, tap: event.button === 0, outside: !inside && !collapsed, collapsed, second, samples: [{ x: event.clientX, y: event.clientY, time: now }],
      started: now, document: this.view.engine.document, signature, capture, scrollTargets: this.scrollTargets(event.target, item),
      clearSelection: event.button === 0 && !blocked && !bar && !this.selection.selectedHit(event, item) };
    try { capture.setPointerCapture(event.pointerId); } catch { this.pointerContact.invalid = true; }
    if (bar) this.dragScrollbar(bar, event);
    if (!collapsed) this.selection.arm(this.pointerContact, event, item);
    return true;
  }
  panPointer(event) {
    const navigation = this.canvasPointer, item = this.items.get(navigation.embedId);
    this.inputEvents.add(event); event.preventDefault(); event.stopImmediatePropagation?.();
    if (event.pointerId !== navigation.id || navigation.document !== this.view.engine.document || !item ||
          navigation.signature !== this.tapSignature(item) || this.doc.hidden || !require('../active-view').isActive(this.view)) {
      navigation.cancelled = true;
      if (this.view.panState?.pointerId === navigation.id) this.view.stopPanning();
    }
    if (event.pointerId !== navigation.id) return true;
    if (navigation.cancelled) {
      if (["pointerup", "pointercancel"].includes(event.type)) { this.stopCanvasPointer(); this.flush(); }
      return true;
    }
    if (["pointermove", "pointerrawupdate"].includes(event.type)) {
      this.view.movePanning(event); this.sync();
      if (!this.view.panState) navigation.cancelled = true;
    } else if (["pointerup", "pointercancel", "lostpointercapture", "pointerout"].includes(event.type)) {
      if (event.type === "pointerout" && (event.pointerType !== "pen" || event.relatedTarget !== null)) return true;
      if (event.type === "lostpointercapture" && event.target !== navigation.capture && navigation.capture?.hasPointerCapture?.(navigation.id)) return true;
      this.stopCanvasPointer(event.type === "pointerup" || event.type === "pointerout"); this.flush();
    }
    return true;
  }
  keyDown(event) {
    if (this.view.foldEditor?.keyDown(event)) return true;
    if (!this.reading) return false;
    // Native inputs elsewhere (search, source editor, dialogs) keep their keys.
    if (event.target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "")) return true;
    const targetItem = this.readingItem(event.target), item = targetItem || this.items.get(this.reading.id), inContent = !!targetItem,
      onCanvas = inContent || event.target === this.view.scrollEl || this.view.svg.contains(event.target);
    if (event.code === "Escape" && !event.isComposing) { event.preventDefault(); event.stopPropagation?.(); this.exitReading(); return true; }
    if (!onCanvas || event.isComposing) return true;
    if (!this.isReading(item)) return true;
    if (!this.hasContact) this.focusReading(item, { keyboard: false });
    if ((event.ctrlKey || event.metaKey) && ["KeyZ", "KeyY"].includes(event.code)) { event.preventDefault(); event.stopPropagation?.(); return true; }
    if (event.ctrlKey || event.metaKey || event.altKey) return true;
    const pageY = item.content.clientHeight * .85;
    const steps = { ArrowLeft: [-40, 0], ArrowRight: [40, 0], ArrowUp: [0, -40], ArrowDown: [0, 40], PageUp: [0, -pageY], PageDown: [0, pageY],
      Space: [0, event.shiftKey ? -pageY : pageY], Home: [-item.content.scrollLeft, -item.content.scrollTop],
      End: [0, Math.max(0, item.content.scrollHeight - item.content.clientHeight - item.content.scrollTop)] };
    if (steps[event.code]) { event.preventDefault(); event.stopPropagation?.(); if (!this.hasContact) this.scroll.wheel(this.scrollTargets(inContent ? event.target : item.content, item), ...steps[event.code]); }
    return true;
  }
  keyPress(event) {
    if (!this.reading || event.code !== "Space" && event.key !== " ") return;
    if (event.target === this.view.scrollEl || this.view.svg.contains(event.target) || this.readingItem(event.target)) {
      // Some input drivers (and CDP) send a separate char event even when the
      // physical keydown was cancelled. Its default must not page the canvas.
      event.preventDefault(); event.stopPropagation?.();
    }
  }
  ownsInput(event) { return this.inputEvents.has(event) || !!this.readingItem(event.target); }
  openLink(link, item, split = false) {
    if (/^(https?:|mailto:)/i.test(link)) this.win.open(link, "_blank", "noopener");
    else if (!/^[a-z][a-z\d+.-]*:|^\/\//i.test(link)) this.view.app.workspace.openLinkText(link, item.result?.path || "", split);
  }
  setDraft(embed) { this.draft = embed; this.sync(); }
  retire(id, item) {
    if (this.tapContact?.id === id || this.lastTap?.id === id) this.cancelTap();
    this.returns.finish(item);
    if (this.canvasPointer?.embedId === id) this.stopCanvasPointer();
    if (this.isReading(item)) this.leaveReading(item);
    if (this.reading && !this.reading.pages.size && (!this.reading.keepAlive || this.reading.id === id)) this.exitReading({ flush: false, preservePan: true });
    else if (this.reading?.id === id) this.reading.id = this.reading.pages.keys().next().value;
    this.readingObserver?.unobserve?.(item.foreign); this.folds.clear(item); this.surface.clear(item); item.sourceTitle?.destroy(); item.token++; item.component?.close(); item.pendingComponent?.close(); item.group.remove(); item.mask.remove();
    for (const entry of item.cardMasks.values()) entry.mask.remove(); this.items.delete(id);
  }
  reset() { this.exitReading({ flush: false, smooth: false }); this.returns.finish(); this.draft = null; this.pendingRefresh = false; for (const [id, item] of this.items) this.retire(id, item); }
  destroy() { this.closed = true; this.reset(); this.layer.remove(); this.foregroundLayer.remove(); for (const [target, name, callback, options] of this.events) target?.removeEventListener(name, callback, options);
    for (const event of this.sourceEvents) this.view.app.vault.offref(event); if (this.metadataEvent) this.view.app.metadataCache.offref(this.metadataEvent); }
}
module.exports = { MarkdownEmbedRenderer };
