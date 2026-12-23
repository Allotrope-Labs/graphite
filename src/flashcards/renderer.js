const { tr } = require("../../engine/i18n");
const { bounds, overlaps, clipSegment, contains } = require("../../engine/flashcard-geometry");
const { visualInk } = require("../../engine/stroke-selection");
const { resolvesStroke } = require("../../engine/stroke-identity");
const { baseStrokeWidth, assignedStrokeColor, effectiveStrokeColor, PEN_WIDTH_MAX } = require("../../engine/ink-style");
const { STROKE_WIDTH_MAX } = require("../../engine/stroke-width-modifiers");
const { sourceIndex, resolveAnchor } = require("../../engine/highlight-anchors");
const { fragmentPolygons, polygonsBounds, compoundPath, HIGHLIGHT_COLOR, HIGHLIGHT_OPACITY } = require("../../engine/highlight-geometry");
const { highlightPolygons } = require("../highlights/renderer");
const { prepareStrokePath, inkPaintedBounds, handwritingStroke } = require("../ink-outline");
const { resolveColor, resolveCSSColor } = require("../colors/theme-palette");
const { hash, particlesInRect, MAX_PARTICLES, ParticleCache } = require("./dust");
const { progress, createRevealMask, revealContour, maskOpacity, dustMaskRadius, createMaskJob } = require("./reveal");
const XHTML_NS = "http://www.w3.org/1999/xhtml";
const MAX_CACHE = 24, MAX_PIXELS = 4 * 1024 * 1024, MAX_POOL_PIXELS = 512 * 1024;

function pathPolygon(ctx, polygon) {
  ctx.beginPath(); polygon.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](p.x, p.y)); ctx.closePath();
}
function polygonsOverlap(first, second) {
  return first.some(point => contains(point, second)) || second.some(point => contains(point, first)) ||
    first.some((point, i) => clipSegment(point, first[(i + 1) % first.length], second));
}
function mix(color, amount) { return color.map(n => Math.round(n + (255 - n) * amount)); }
const rgb = color => `rgb(${color.join(",")})`;
function attribute(element, key, value) { value = String(value); if (element.getAttribute(key) !== value) element.setAttribute(key, value); }
function style(element, key, value) { if (element.style[key] !== value) element.style[key] = value; }

const { solidPaint } = require('../ink-paints');
class FlashcardRenderer {
  constructor(controller, svg) {
    this.controller = controller; this.view = controller.view; this.doc = this.view.svg.ownerDocument;
    this.win = this.doc.defaultView; this.svg = svg; this.items = new Map(); this.guards = new Map(); this.cache = new Map(); this.frame = null; this.lastPaint = -Infinity;
    this.layer = svg("g", { class: "graphite-flashcard-layer", "pointer-events": "none", "aria-hidden": "true" });
    this.view.inkPaints?.bind(this.layer);
    this.view.toolGroup.parentNode?.insertBefore(this.layer, this.view.toolGroup);
    this.colors = new Map(); this.themeRevision = 0; this.pool = []; this.contentRevision = 0; this.particles = new ParticleCache(); this.uncachedParticles = new ParticleCache(0);
    this.metrics = { paints: 0, dustPaints: 0, coveragePaints: 0, textureBuilds: 0, textureHits: 0, allocations: 0, resizes: 0, draws: 0 };
  }
  invalidateTheme() { this.themeRevision++; this.cache.clear(); this.colors.clear(); this.sync(true); }
  color(value, fallback = [180, 180, 170]) {
    if (this.colors.has(value)) return this.colors.get(value);
    this.colorCanvas ||= this.doc.createElement("canvas");
    const ctx = this.colorCanvas.getContext?.("2d", { willReadFrequently: true });
    if (!ctx) return fallback;
    this.colorCanvas.width = this.colorCanvas.height = 1;
    ctx.fillStyle = rgb(fallback); try { ctx.fillStyle = value; } catch {}
    ctx.fillRect(0, 0, 1, 1);
    const color = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); this.colors.set(value, color);
    if (this.colors.size > 128) this.colors.delete(this.colors.keys().next().value);
    return color;
  }
  style(element) { return element && this.win.getComputedStyle?.(element); }
  background() { return this.style(this.view.surfaceEl)?.backgroundColor || "#282828"; }
  snapshot() {
    if (this.content) return this.content;
    const engine = this.view.engine;
    return this.content = { index:engine.document.content, visible:new Set(), styles:new WeakMap(),
      nodes: engine.getNodes().filter(node => node.renderMode === "text") };
  }
  strokeWidth(stroke) { return this.view.strokeWidth?.(stroke) ?? this.view.engine.widths?.width(stroke) ?? baseStrokeWidth(stroke); }
  strokeColor(stroke, computed) {
    if (computed && computed !== "none") return solidPaint(computed);
    if (this.view.linkVisualIds?.has(stroke.id) && this.view.contentEl && !assignedStrokeColor(stroke))
      return this.snapshot().linkColor ??= resolveCSSColor(this.view.contentEl, "var(--graphite-link-color, var(--link-color, var(--text-accent)))");
    const value = effectiveStrokeColor(stroke);
    return value && typeof value !== "string" && this.view.contentEl ? resolveColor(this.view.contentEl, value) : value;
  }
  inkStyle(stroke) {
    const styles = this.snapshot().styles, path = this.view.strokePaths.get(stroke.id), width = this.strokeWidth(stroke);
    // Re-sample a remounted element, without keeping an evicted SVG subtree
    // alive for the lifetime of the drawing. Unmounted ink uses model colors.
    const key = path || stroke, previous = styles.get(key);
    const linked = this.view.linkVisualIds?.has(stroke.id);
    if (!previous || previous.linked !== linked || previous.ink !== stroke.ink || previous.color !== stroke.color || previous.width !== width) {
      const style = this.style(path);
      // Palette weights describe settled ink, never an intermediate CSS fade.
      const outline = handwritingStroke(stroke);
      styles.set(key, { ink: stroke.ink, color: stroke.color, width, linked, stroke: this.strokeColor(stroke, outline ? style?.fill : style?.stroke),
        strokeWidth: outline ? width : parseFloat(style?.strokeWidth) || width,
        opacity: stroke.comment === true ? .5 : 1 });
    }
    return styles.get(key);
  }
  candidates(card) {
    const snapshot = this.snapshot(), box=bounds(card.basePolygon);
    const padding=PEN_WIDTH_MAX*(1+STROKE_WIDTH_MAX/100)/2;
    const candidates=snapshot.index.query(box,padding);
    for (const stroke of this.view.engine.links.visibleStrokes(candidates)) {
      if (this.view.isStrokeVisible?.(stroke)!==false) snapshot.visible.add(stroke);
    }
    return candidates;
  }
  highlightCoverage() {
    this.highlightSamples ||= new WeakMap();
    const visible = this.view.isHighlightFragmentVisible?.bind(this.view) || this.view.engine.highlightVisibilityFilter;
    return (this.view.engine.document.highlights || []).flatMap(mark => {
      const flags = mark.fragments.map(fragment => visible?.(fragment, mark) !== false);
      const key = flags.join(","), previous = this.highlightSamples.get(mark);
      if (previous?.flags === key) return previous.polygons.length ? [previous] : [];
      const shown = new Set(mark.fragments.filter((fragment, i) => flags[i]));
      const polygons = highlightPolygons(mark, { isFragmentVisible: fragment => shown.has(fragment) });
      const entry = { mark, flags: key, polygons, box: polygonsBounds(polygons) }; this.highlightSamples.set(mark, entry);
      return polygons.length ? [entry] : [];
    });
  }
  fragmentProtected(fragment, mark) {
    const cards = this.controller.cards.filter(card => !this.controller.isOpen(card.id) || this.controller.transitions.has(card.id));
    if (!cards.length) return false;
    // Lineage matters even when an attached fragment protrudes beyond its answer.
    // Rebuild on demand: document transfers can retain the same stroke identities.
    if (fragment.anchor && resolveAnchor(fragment, sourceIndex(this.view.engine.document)).some(owner => this.controller.protects(owner.stroke))) return true;
    const polygons = fragmentPolygons(mark, fragment), box = polygonsBounds(polygons);
    return !!box && cards.some(card => overlaps(card.box, box) && polygons.some(polygon => polygonsOverlap(polygon, card.polygon)));
  }
  sampleCoverage(ctx, card, box, add, paint, opacity, color) {
    if (!ctx || !(opacity > 0)) return false;
    const canvas = ctx.canvas, width = box.maxX - box.minX, height = box.maxY - box.minY;
    const sx = canvas.width / Math.max(1, width), sy = canvas.height / Math.max(1, height);
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save(); ctx.setTransform(sx, 0, 0, sy, -box.minX * sx, -box.minY * sy);
    pathPolygon(ctx, card.basePolygon); ctx.clip(); ctx.fillStyle = "white"; paint(ctx); ctx.restore();
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data, area = 1 / (sx * sy);
    for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
      const alpha = pixels[(y * canvas.width + x) * 4 + 3] / 255;
      if (alpha) add({ x: box.minX + (x + .5) / sx, y: box.minY + (y + .5) / sy }, alpha * opacity * area, color);
    }
    return true;
  }
  *signature(card, candidates) {
    const signature = [card.owner.points, card.owner.color, card.owner.ink, card.owner.inkDynamics,
      this.themeRevision, this.view.colorThemeKey, this.view.engine.document.highlightRevision];
    // Distinguish incomplete renders from mounted ink, but compare sampled
    // paints rather than DOM identity across trips through the same window.
    let work = 0;
    for (const stroke of candidates) {
      if (++work % 64 === 0) yield;
      const path = this.view.strokePaths.get(stroke.id), style = this.inkStyle(stroke);
      signature.push(!!path, stroke, stroke.points, stroke.color, stroke.ink, stroke.inkDynamics, stroke.symbol, stroke.arrow,
        this.snapshot().visible.has(stroke), style?.stroke, style?.strokeWidth, style?.opacity);
    }
    const box = bounds(card.basePolygon);
    for (const entry of this.highlightCoverage()) if (overlaps(entry.box, box)) signature.push(entry.mark, entry.flags);
    for (const node of this.snapshot().nodes) if (overlaps(node.bbox, card.box)) {
      const layer = this.view.renderedNodes.get(node.id)?.nodeLayer;
      signature.push(node, !!layer, node.recognizedText, this.view.nodeHasLinkedInk(node), solidPaint(this.style(layer?.firstChild)?.fill));
    }
    return signature;
  }
  texture(card) {
    const task = this.textureTask(card); let value;
    do { value = task.next(); } while (!value.done);
    return value.value;
  }
  *textureTask(card, cached = this.items.get(card.id)?.texture || this.cache.get(card.id)) {
    if (cached?.placeholder) cached = null;
    const candidates = this.candidates(card), signature = yield* this.signature(card, candidates);
    if (cached && signature.length === cached.signature.length && signature.every((value, i) => value === cached.signature[i])) {
      cached.revision = this.contentRevision; this.metrics.textureHits++; return cached;
    }
    this.metrics.textureBuilds++;
    const box = bounds(card.basePolygon), width = Math.max(1, box.maxX - box.minX), height = Math.max(1, box.maxY - box.minY);
    const canvas = this.doc.createElement("canvas"), scale = 256 / Math.max(width, height);
    canvas.width = Math.max(1, Math.ceil(width * scale)); canvas.height = Math.max(1, Math.ceil(height * scale));
    const ctx = canvas.getContext?.("2d");
    const base = this.background(), fallback = this.color(this.strokeColor(card.owner, this.style(this.view.strokePaths.get(card.owner.id))?.stroke) || "#ded8c4");
    const colors = [], cells = new Map(), grid = 16, cell = Math.max(width, height) / grid;
    const add = (point, weight, color) => {
      const x = Math.floor((point.x - box.minX) / cell), y = Math.floor((point.y - box.minY) / cell);
      const key = `${x}:${y}`, entry = cells.get(key) || { x: 0, y: 0, weight: 0, color: [0, 0, 0] };
      entry.x += point.x * weight; entry.y += point.y * weight; entry.weight += weight;
      color.forEach((n, i) => entry.color[i] += n * weight); cells.set(key, entry);
      let group = colors.find(group => group.color.reduce((sum, n, i) => sum + (n - color[i]) ** 2, 0) < 24 ** 2);
      if (!group) colors.push(group = { color, weight: 0 }); group.weight += weight;
    };
    // Readable coverage lives only on this small, private sampling surface. The
    // returned texture contains merged gradients, never the answer's paths.
    const Path = this.win.Path2D;
    let sample = null;
    if (typeof Path === "function") {
      this.sampleCanvas ||= this.doc.createElement("canvas");
      if (this.sampleCanvas.width !== 128 || this.sampleCanvas.height !== 128) this.sampleCanvas.width = this.sampleCanvas.height = 128;
      sample = this.sampleCanvas.getContext?.("2d", { willReadFrequently: true });
    }
    const highlights = this.highlightCoverage().filter(entry => overlaps(entry.box, box)).flatMap(entry => entry.polygons);
    if (highlights.length) {
      const color = this.color(HIGHLIGHT_COLOR);
      if (sample) this.sampleCoverage(sample, card, box, add, context => context.fill(new Path(compoundPath(highlights))), HIGHLIGHT_OPACITY, color);
      else {
        // Sample the union once, bounded by the card even for huge imported marks.
        const stride = Math.max(width, height) / 128;
        for (let x = box.minX + stride / 2; x < box.maxX; x += stride) for (let y = box.minY + stride / 2; y < box.maxY; y += stride)
          if (contains({ x, y }, card.basePolygon) && highlights.some(polygon => contains({ x, y }, polygon))) add({ x, y }, stride ** 2 * HIGHLIGHT_OPACITY, color);
      }
    }
    const owners = new Set(card.record.ownerStrokeIds);
    let work = 0;
    for (const stroke of candidates) {
      const style = this.inkStyle(stroke);
      const thickness = Math.max(.1, parseFloat(style?.strokeWidth) || this.strokeWidth(stroke));
      if (!this.snapshot().visible.has(stroke) || !overlaps(inkPaintedBounds(stroke, thickness), box) || resolvesStroke(stroke, owners)) continue;
      const color = this.color(style?.stroke || rgb(fallback));
      const opacity = Math.max(0, Math.min(1, Number(style?.opacity) || 0));
      if (sample && handwritingStroke(stroke)) {
        const prepared = prepareStrokePath(stroke, thickness);
        this.sampleCoverage(sample, card, box, add, context => context.fill(new Path(prepared.d)), opacity, color);
        if (++work % 8 === 0) yield;
        continue;
      }
      const points = visualInk(stroke).points;
      const segment = (a, b) => {
        const length = Math.hypot(b.x - a.x, b.y - a.y), steps = Math.max(1, Math.ceil(length / cell));
        for (let j = 0; j < steps; j++) {
          const t = (j + .5) / steps;
          add({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, opacity * Math.max(thickness, length) * thickness / steps, color);
        }
      };
      // Stream the same clipped fragments and weights instead of materializing
      // every clipped answer point in one blocking pass. Yield bounded chunks.
      for (let i = 0; i < points.length; i++) {
        if (++work % 128 === 0) yield;
        if (i > 0 && !points[i].move && (!points[i + 1] || points[i + 1].move)) continue;
        const a = points[i], b = points[i + 1] && !points[i + 1].move ? points[i + 1] : a;
        const hit = clipSegment(a, b, card.basePolygon); if (!hit) continue;
        const first = { x: a.x + (b.x - a.x) * hit[0], y: a.y + (b.y - a.y) * hit[0] };
        if (Math.hypot(a.x - b.x, a.y - b.y) > 1e-7) {
          const last = { x: a.x + (b.x - a.x) * hit[1], y: a.y + (b.y - a.y) * hit[1] };
          segment(first, last); segment(last, last);
        } else segment(first, first);
      }
    }
    // Imported recognized text is displayed instead of its original handwriting.
    for (const node of this.snapshot().nodes) {
      if (node.renderMode !== "text" || this.view.nodeHasLinkedInk(node) || node.strokes.every(stroke => this.view.isStrokeVisible?.(stroke) === false) || !overlaps(node.bbox, box)) continue;
      const layer = this.view.renderedNodes.get(node.id)?.nodeLayer;
      const color = this.color(solidPaint(this.style(layer?.firstChild)?.fill) || rgb(fallback));
      const x = Math.max(box.minX, (node.bbox.minX + node.bbox.maxX) / 2), y = Math.max(box.minY, (node.bbox.minY + node.bbox.maxY) / 2);
      add({ x: Math.min(box.maxX, x), y: Math.min(box.maxY, y) }, (node.strokes.every(stroke => stroke.comment === true) ? .5 : 1) * Math.max(1, (node.recognizedText || "").length * 8), color);
    }
    colors.sort((a, b) => b.weight - a.weight);
    const dominant = colors[0]?.color || fallback, accents = colors.slice(1, 7);
    const palette = { dominant: [0, .1, .2].map(n => rgb(mix(dominant, n))), accents: accents.map(group => ({ color: rgb(group.color), weight: group.weight })),
      light: [.3, .45, .6].map(n => rgb(mix(dominant, n))) };
    if (ctx) {
      ctx.fillStyle = base; ctx.fillRect(0, 0, canvas.width, canvas.height);
      // Merge neighboring 2x2 cells before creating gradients: neither zoom nor
      // a high density of pen samples can recover legible stroke-sized detail.
      const merged = new Map();
      for (const [key, value] of cells) {
        const [x, y] = key.split(":").map(Number), groupKey = `${Math.floor(x / 2)}:${Math.floor(y / 2)}`;
        const group = merged.get(groupKey) || { x: 0, y: 0, weight: 0, color: [0, 0, 0] };
        group.x += value.x; group.y += value.y; group.weight += value.weight;
        value.color.forEach((n, i) => group.color[i] += n); merged.set(groupKey, group);
      }
      const blobs = [...merged.values()].sort((a, b) => b.weight - a.weight).slice(0, 48);
      for (const item of blobs) {
        const x = (item.x / item.weight - box.minX) * scale, y = (item.y / item.weight - box.minY) * scale;
        const color = item.color.map(n => Math.round(n / item.weight)), radius = Math.max(41, cell * scale * 3.9);
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
        for (const [stop, alpha] of [[0,.22],[.3,.18],[.6,.08],[.85,.012],[1,0]])
          gradient.addColorStop(stop, `rgba(${color.join(",")},${alpha})`);
        ctx.fillStyle = gradient; ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      }
      const background = this.color(base), dark = background.reduce((sum, n) => sum + n, 0) < 400;
      ctx.fillStyle = `rgba(255,255,255,${dark ? .035 : .018})`; ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    const entry = { signature, canvas, palette, box, base, mask: cached?.mask || null, contour: cached?.contour || null,
      revision: this.contentRevision, ownerPoints: card.owner.points };
    return entry;
  }
  placeholder(card) {
    const color = this.strokeColor(card.owner, this.style(this.view.strokePaths.get(card.owner.id))?.stroke) || "#ded8c4";
    return { placeholder: true, canvas: null, base: this.base || this.background(), palette: { dominant: [color, color, color], accents: [], light: [color, color, color] } };
  }
  prepareTextures() {
    const started = this.win.performance.now(); let chunks = 0;
    for (const item of this.items.values()) if (item.textureTask) {
      do {
        const result = item.textureTask.next(); chunks++;
        if (result.done) {
          if (!result.value.mask && item.texture?.mask) { result.value.mask = item.texture.mask; result.value.contour = item.texture.contour; }
          item.texture = result.value; item.textureTask = null; item.dirty = item.coverageDirty = true;
          attribute(item.fallback, "fill", item.texture.base); break;
        }
        if (chunks >= 64 || this.win.performance.now() - started >= 2) return;
      } while (true);
      if (chunks >= 64 || this.win.performance.now() - started >= 2) return;
    }
  }
  retire(id, item) {
    item.group.remove(); this.items.delete(id);
    if (item.texture && !item.texture.placeholder) { this.cache.delete(id); this.cache.set(id, item.texture); }
    item.texture = null;
    item.textureTask = null;
    this.pool.push(item);
    let pixels = this.pool.reduce((sum, p) => sum + p.canvas.width * p.canvas.height * 2, 0);
    while (this.pool.length > 8 || pixels > MAX_POOL_PIXELS) {
      const old = this.pool.shift(); pixels -= old.canvas.width * old.canvas.height * 2;
      old.canvas.width = old.canvas.height = old.coverCanvas.width = old.coverCanvas.height = 1;
    }
    while (this.cache.size > MAX_CACHE) this.cache.delete(this.cache.keys().next().value);
  }
  sync(refresh = false, viewport = this.controller.viewport(), visibleIds = null) {
    if (refresh) { this.contentRevision++; this.content = null; }
    if (!this.layer.parentNode && this.view.toolGroup.parentNode) this.view.toolGroup.parentNode.insertBefore(this.layer, this.view.toolGroup);
    const cards = this.controller.cards, visible = cards.filter(card => (visibleIds ? visibleIds.has(card.id) : this.controller.isVisible(card, viewport)) && !this.controller.renderCovered(card)), keep = new Set(visible.map(card => card.id));
    const order = cards.map(card => card.id), reorder = !this.guardOrder || order.length !== this.guardOrder.length || order.some((id, i) => id !== this.guardOrder[i]);
    this.guardOrder = order;
    for (const [id, item] of this.items) if (!keep.has(id)) this.retire(id, item);
    const ids = new Set(cards.map(card => card.id));
    for (const id of this.cache.keys()) if (!ids.has(id)) this.cache.delete(id);
    for (const [id, guard] of this.guards) if (!ids.has(id)) { guard.group.remove(); this.guards.delete(id); }
    // Resolving computed style after mounting ink forces a synchronous layout.
    // No guards need a background on a page without cards.
    if (!cards.length) this.base = null;
    else if (refresh || !this.base) this.base = this.background();
    for (const card of cards) {
      let guard = this.guards.get(card.id);
      if (!guard) {
        const group = this.svg("g"), polygon = this.svg("polygon"); group.appendChild(polygon);
        this.guards.set(card.id, guard = { group, polygon });
      }
      // Keep cheap opaque SVG coverage even offscreen. Compositor scrolling can
      // expose a card before JS allocates its visible Canvas on the scroll event.
      if (reorder) this.layer.appendChild(guard.group);
      const mounted = keep.has(card.id);
      if (guard.mounted !== mounted) {
        guard.group.classList.toggle('graphite-card-mounted', mounted);
        guard.mounted = mounted;
      }
      attribute(guard.polygon, "points", card.polygon.map(p => `${p.x},${p.y}`).join(" "));
      attribute(guard.polygon, "fill", this.base);
      // Keep paper behind the fading texture. A translucent card must never
      // expose the answer. Only the card's own reveal/hide owns that aperture.
      const transitioning = this.controller.transitions.has(card.id);
      guard.polygon.classList.toggle("graphite-card-uncovered", this.controller.isOpen(card.id) || (mounted && transitioning));
      const framePath = this.view.strokePaths.get(card.owner.id);
      const ownerWidth = this.view.strokeWidth(card.owner);
      if (!guard.frame || guard.owner !== card.owner || guard.points !== card.owner.points || guard.path !== framePath || guard.color !== card.owner.color ||
        guard.ink !== card.owner.ink || guard.inkDynamics !== card.owner.inkDynamics || guard.width !== ownerWidth) {
        guard.frame?.remove(); guard.frame = this.view.createStrokePath(card.owner, true);
        guard.frame.classList.remove("graphite-flashcard-owner"); guard.owner = card.owner; guard.group.appendChild(guard.frame);
        guard.points = card.owner.points; guard.path = framePath; guard.color = card.owner.color;
        guard.ink = card.owner.ink; guard.inkDynamics = card.owner.inkDynamics;
        guard.width = ownerWidth;
      }
      const linked = !!this.view.linkVisualIds?.has(card.owner.id), tagged = !!this.view.tagVisualIds?.has(card.owner.id);
      this.view.styleStrokeColor?.(guard.frame, card.owner);
      this.view.styleCommentInk?.(guard.frame, card.owner);
      if (guard.linked !== linked || guard.tagged !== tagged) {
        guard.frame.classList.toggle("graphite-stroke-link", linked); guard.frame.classList.toggle("graphite-stroke-tag", tagged);
        guard.linked = linked; guard.tagged = tagged;
      }
      if (card.transform) {
        const { scale = 1, dx = 0, dy = 0, origin = { x: 0, y: 0 } } = card.transform;
        guard.frame.style.setProperty("--graphite-stroke-width", String(ownerWidth / scale));
        attribute(guard.frame, "transform", `matrix(${scale} 0 0 ${scale} ${dx + origin.x * (1 - scale)} ${dy + origin.y * (1 - scale)})`);
      } else if (guard.frame.hasAttribute("transform")) { guard.frame.removeAttribute("transform"); guard.frame.style.setProperty("--graphite-stroke-width", String(ownerWidth)); }
    }
    const plans = [];
    for (const card of visible) {
      let item = this.items.get(card.id);
      if (!item) {
        item = this.pool.pop();
        if (item) { item.ctx ||= item.canvas.getContext?.("2d"); item.coverCtx ||= item.coverCanvas.getContext?.("2d"); }
        if (!item) {
          const group = this.svg("g"), fallback = this.svg("path", { "fill-rule": "evenodd" }), foreign = this.svg("foreignObject"), canvas = this.doc.createElementNS(XHTML_NS, "canvas");
          const host = this.doc.createElement("div"), coverCanvas = this.doc.createElementNS(XHTML_NS, "canvas");
          host.className = "graphite-card-canvases";
          host.append(coverCanvas, canvas);
          foreign.appendChild(host); group.appendChild(fallback); group.appendChild(foreign);
          item = { group, fallback, foreign, canvas, ctx: canvas.getContext?.("2d"), coverCanvas, coverCtx: coverCanvas.getContext?.("2d") }; this.metrics.allocations++;
        }
        Object.assign(item, { texture: null, crop: null, dirty: true, coverageDirty: true, surfaceReady: false, coverClosed: false, cleared: false, lastDust: -Infinity, seed: hash(card.id) });
        this.items.set(card.id, item);
      }
      const guard = this.guards.get(card.id);
      if (item.group.parentNode !== guard.group) guard.group.insertBefore(item.group, guard.frame); item.card = card; item.frame = guard.frame;
      const transition = this.controller.transitions.get(card.id);
      const open = this.controller.isOpen(card.id);
      item.foreign.classList.toggle("graphite-card-texture", !open && !transition);
      // Dirty means a repaint is wanted, not that the existing pixels vanished.
      // Only a transparent/reused/resized or geometrically stale surface needs
      // the opaque guard. Preserve a valid colored cover during refresh/Undo.
      if (!open && !transition && !item.coverClosed) item.surfaceReady = false;
      if (item.open !== open || item.transition !== transition) {
        item.dirty = true;
        if (!open || item.cleared) item.coverageDirty = true;
        item.open = open; item.transition = transition;
      }
      style(item.group, "opacity", (transition?.kind === "appear" || transition?.kind === "hide" && !transition.from) ? String(progress(transition, this.win.performance.now()).eased) : "1");
      if (!item.ctx) { this.controller.finishTransition(card.id); item.dirty = false; }
      const previousTexture = item.texture;
      if (refresh || !item.texture) {
        if (item.ctx) {
          item.texture ||= this.cache.get(card.id) || this.placeholder(card);
          item.textureTask = this.textureTask(card);
        } else item.texture = this.texture(card);
      }
      this.cache.delete(card.id);
      if (previousTexture !== item.texture) item.dirty = item.coverageDirty = true;
      const view = viewport, box = card.box;
      const wanted = { minX: Math.max(box.minX, view.minX), minY: Math.max(box.minY, view.minY), maxX: Math.min(box.maxX, view.maxX), maxY: Math.min(box.maxY, view.maxY) };
      // Retain a document-space overscan band while the camera moves inside it.
      // Small cards allocate once even if only a sliver has entered the screen.
      const margin = 96 / this.view.zoom, old = item.crop, geometry = card.polygon.map(p => `${p.x},${p.y}`).join(" ");
      if (!old || old.minX > wanted.minX || old.minY > wanted.minY || old.maxX < wanted.maxX || old.maxY < wanted.maxY || item.geometry !== geometry) {
        item.crop = { minX: Math.max(box.minX, Math.floor((wanted.minX - margin) / 64) * 64), minY: Math.max(box.minY, Math.floor((wanted.minY - margin) / 64) * 64),
          maxX: Math.min(box.maxX, Math.ceil((wanted.maxX + margin) / 64) * 64), maxY: Math.min(box.maxY, Math.ceil((wanted.maxY + margin) / 64) * 64) };
        item.dirty = item.coverageDirty = true; item.surfaceReady = false;
      }
      item.geometry = geometry;
      const width = Math.max(.01, item.crop.maxX - item.crop.minX), height = Math.max(.01, item.crop.maxY - item.crop.minY);
      // The SVG already scales both surfaces together during a smooth zoom.
      // Reallocate only for a substantial change, then use the exact final
      // scale on commit. Keep the requested scale distinct from the pixel cap.
      let desired = this.view.zoom * Math.min(this.win.devicePixelRatio || 1, 1.5);
      if (this.view.zoomPreview && old && desired >= item.zoom * .65 && desired <= item.zoom * 1.4) desired = item.zoom;
      const nextScale = item.zoom === desired && item.scale > 0 ? item.scale : desired;
      item.zoom = desired;
      plans.push({ item, width, height, scale: nextScale, open: open && !transition });
    }
    // Retain existing resolution while there is room. A newly visible small
    // card must not resize every other surface merely by changing the count.
    // Under pressure leave 10% headroom to avoid repeated edge-entry resizing.
    const total = plans.reduce((sum, p) => sum + (p.open ? 1 : Math.max(1, Math.floor(p.width * p.scale)) * Math.max(1, Math.floor(p.height * p.scale))), 0);
    const available = Math.floor(MAX_PIXELS / 2 * .9), pressure = total > MAX_PIXELS / 2;
    for (const plan of plans) {
      const { item, width, height } = plan, { card, crop } = item, box = card.box;
      let scale = plan.scale;
      if (pressure && !plan.open) {
        const pixels = Math.max(1, Math.floor(width * scale)) * Math.max(1, Math.floor(height * scale));
        const limit = Math.max(1, Math.floor((available - plans.length) * pixels / total) + 1);
        scale = Math.min(scale, Math.sqrt(limit / (width * height)), limit / Math.max(width, height));
      }
      item.scale = scale;
      const w = plan.open ? 1 : Math.max(1, Math.floor(width * scale)), h = plan.open ? 1 : Math.max(1, Math.floor(height * scale));
      for (const surface of [item.canvas, item.coverCanvas]) {
        if (surface.width !== w) { surface.width = w; this.metrics.resizes++; item.dirty = item.coverageDirty = true; item.surfaceReady = false; }
        if (surface.height !== h) { surface.height = h; this.metrics.resizes++; item.dirty = item.coverageDirty = true; item.surfaceReady = false; }
      }
      for (const [key, value] of Object.entries({ x: item.crop.minX, y: item.crop.minY, width, height })) attribute(item.foreign, key, value);
      const outline = `M${card.polygon.map(p => `${p.x},${p.y}`).join("L")}Z`;
      // Opaque coverage outside the allocated canvas also protects newly exposed
      // edges during compositor scrolling, before the scroll callback catches up.
      item.outline = outline;
      item.fallbackHole = `M${crop.minX},${crop.minY}H${crop.maxX}V${crop.maxY}H${crop.minX}Z`;
      attribute(item.fallback, "d", outline + (item.ctx && item.surfaceReady ? item.fallbackHole : ""));
      style(item.fallback, "clipPath", `polygon(${card.polygon.map(p => `${(p.x - box.minX) / Math.max(.01, box.maxX - box.minX) * 100}% ${(p.y - box.minY) / Math.max(.01, box.maxY - box.minY) * 100}%`).join(",")}) fill-box`);
      attribute(item.fallback, "fill", item.texture.base);
      item.fallback.classList.toggle("graphite-card-uncovered", item.open && (!item.transition || item.surfaceReady));
      // A pooled/resized surface must never show its previous pixels (or a
      // transparent hole) before its first scheduled paint finishes.
      item.foreign.classList.toggle("graphite-card-suspended", plan.open || !item.surfaceReady);
      // A cached coarse texture can restore coverage immediately after resize,
      // history geometry replacement or pool reuse. No palette/particle work is
      // needed, and a suspended view must not wait for a future animation frame.
      if (item.ctx && !item.surfaceReady && item.texture.canvas && !item.open && !item.transition) this.restoreCoverage(item);
      if (!item.ctx) item.dirty = item.coverageDirty = false;
    }
    this.schedule();
    this.prepareIdle();
  }
  prepareIdle() {
    if (this.idle !== undefined || !this.win.requestIdleCallback || this.controller.suspended || this.doc.hidden) return;
    const candidates = [...this.items.values()].filter(item => item.ctx && !item.texture.placeholder && !this.controller.isOpen(item.card.id)).slice(0, 4);
    const item = candidates.find(item => !item.texture.mask && !item.texture.maskUnavailable); if (!item) return;
    const id = item.card.id, texture = item.texture;
    this.idle = this.win.requestIdleCallback(deadline => {
      this.idle = undefined;
      if (this.controller.suspended || this.doc.hidden) return;
      if (this.items.get(id) !== item || item.texture !== texture || this.controller.isOpen(id)) { this.prepareIdle(); return; }
      texture.contour ||= revealContour(item.card.id);
      texture.maskJob ||= createMaskJob(this.doc, item.card.id, texture.contour);
      if (!texture.maskJob) texture.maskUnavailable = true;
      else {
        const start = this.win.performance.now();
        do {
          if (texture.maskJob.step(4)) { texture.mask = texture.maskJob.result; texture.maskJob = null; break; }
        } while (deadline.timeRemaining() > 1 && this.win.performance.now() - start < 2);
      }
      this.prepareIdle();
    });
  }
  invalidate() {
    for (const item of this.items.values()) if (item.ctx) item.dirty = item.coverageDirty = true;
    this.schedule();
  }
  paintCoverage(item, transition, value) {
    const { card, crop, texture, scale } = item, box = card.box, coverage = item.coverCtx || item.ctx;
    const width = box.maxX - box.minX, height = box.maxY - box.minY, radial = transition?.kind === "reveal" || transition?.from;
    coverage.setTransform(1, 0, 0, 1, 0, 0); coverage.clearRect(0, 0, item.coverCanvas.width, item.coverCanvas.height);
    coverage.save(); coverage.setTransform(scale, 0, 0, scale, -crop.minX * scale, -crop.minY * scale);
    pathPolygon(coverage, card.polygon); coverage.clip();
    coverage.fillStyle = texture.base; coverage.fillRect(box.minX, box.minY, width, height);
    if (texture.canvas) coverage.drawImage(texture.canvas, box.minX, box.minY, width, height);
    this.metrics.coveragePaints++;
    // Both layers use the same exact contour/feather, 45ms apart.
    if (radial) {
      texture.contour ||= revealContour(card.id);
      const aperture = transition.from || transition, radius = transition.from ? aperture.radius : aperture.radius * value.eased;
      if (radius > 0) {
        if (!texture.mask && texture.maskJob) {
          while (!texture.maskJob.step(512)) { /* Drain the synchronous fallback. */ }
          texture.mask = texture.maskJob.result; texture.maskJob = null;
        }
        texture.mask ||= createRevealMask(this.doc, card.id, texture.contour);
        if (texture.mask) {
          const size = radius * texture.mask.factor;
          coverage.globalAlpha = transition.from ? 1 - value.eased : 1;
          coverage.globalCompositeOperation = "destination-out";
          coverage.drawImage(texture.mask.canvas, aperture.point.x - size, aperture.point.y - size, size * 2, size * 2);
          coverage.globalCompositeOperation = "source-over"; coverage.globalAlpha = 1;
        }
      }
    }
    coverage.restore(); item.coverageDirty = false; item.wasRadial = !!radial;
    item.surfaceReady = true; item.coverClosed = !radial;
    attribute(item.fallback, "d", item.outline + item.fallbackHole);
    item.foreign.classList.toggle("graphite-card-suspended", false);
    item.fallback.classList.toggle("graphite-card-uncovered", this.controller.isOpen(card.id));
  }
  settle() {
    // Blur must leave a colored, fully closed card before rAF is suspended.
    // Reuse its texture; do not rebuild palettes or start an animation here.
    for (const item of this.items.values()) if (item.ctx && !item.surfaceReady && !this.controller.isOpen(item.card.id) && !this.controller.transitions.has(item.card.id)) {
      this.restoreCoverage(item);
    }
  }
  restoreCoverage(item) {
    this.paintCoverage(item);
    if (item.coverCtx) { item.ctx.setTransform(1, 0, 0, 1, 0, 0); item.ctx.clearRect(0, 0, item.canvas.width, item.canvas.height); }
  }
  paint(now, scheduled = false) {
    this.metrics.paints++;
    this.prepareTextures();
    // The combined working set matters too: several individually small cards
    // can otherwise thrash the same bounded tile cache on every idle frame.
    let tiles = 0;
    for (const item of this.items.values()) if (!this.controller.isOpen(item.card.id) || this.controller.transitions.has(item.card.id)) {
      const halo = this.controller.transitions.has(item.card.id) ? 200 : 32, crop = item.crop, box = item.card.box;
      tiles += (Math.ceil((crop.maxX - box.minX + halo) / 128) - Math.floor((crop.minX - box.minX - halo) / 128)) *
        (Math.ceil((crop.maxY - box.minY + halo) / 128) - Math.floor((crop.minY - box.minY - halo) / 128));
    }
    const particleCache = tiles <= this.particles.limit ? this.particles : this.uncachedParticles;
    const skipped = new Set();
    let budget = MAX_PARTICLES;
    for (const item of this.items.values()) if (item.ctx && !this.controller.isOpen(item.card.id) && scheduled && !this.controller.transitions.has(item.card.id) && !item.dirty &&
      (this.view.motionQuery?.matches || now - item.lastDust < 1000 / 30 - .5)) {
      skipped.add(item); budget -= item.particleCount || 0;
    }
    for (const item of this.items.values()) {
      const { ctx, canvas, card, crop, texture, scale } = item;
      const transition = this.controller.transitions.get(card.id), value = transition && progress(transition, now);
      // Fade the entire coverage layer, including the compositor-scroll guard
      // outside its Canvas crop. The frame is a sibling and stays fully visible.
      style(item.group, "opacity", ctx && (transition?.kind === "appear" || transition?.kind === "hide" && !transition.from) ? String(value.eased) : "1");
      if (!ctx) { item.dirty = item.coverageDirty = false; this.controller.finishTransition(card.id); continue; }
      if (this.controller.isOpen(card.id) && !transition) {
        if (!item.cleared) for (const [context, surface] of [[ctx, canvas], [item.coverCtx, item.coverCanvas]]) {
          context?.setTransform(1, 0, 0, 1, 0, 0); context?.clearRect(0, 0, surface.width, surface.height);
        }
        item.fallback.classList.toggle("graphite-card-uncovered", true); item.foreign.classList.toggle("graphite-card-suspended", true);
        item.cleared = true; item.surfaceReady = item.coverClosed = false; item.dirty = item.coverageDirty = false; continue;
      }
      if (skipped.has(item)) continue;
      item.cleared = false; item.lastDust = now; this.metrics.dustPaints++;
      const box = card.box;
      const coverage = item.coverCtx || ctx;
      const radial = transition?.kind === "reveal" || transition?.from;
      if (item.coverageDirty || radial || item.wasRadial || coverage === ctx) {
        this.paintCoverage(item, transition, value);
      }
      if (coverage !== ctx) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); }
      ctx.save(); ctx.setTransform(scale, 0, 0, scale, -crop.minX * scale, -crop.minY * scale); pathPolygon(ctx, card.polygon); ctx.clip();
      const palette = texture.palette, total = palette.accents.reduce((sum, color) => sum + color.weight, 0);
      const seconds = this.view.motionQuery?.matches ? 0 : now / 1000;
      // Sample in card/document units, just like the coverage and reveal mask.
      // Zoom only changes the Canvas resolution and SVG camera transform; it
      // must not regenerate the lattice, its radii or its motion in screen units.
      const visible = { minX: crop.minX - box.minX, minY: crop.minY - box.minY,
        maxX: crop.maxX - box.minX, maxY: crop.maxY - box.minY };
      const aperture = transition?.from || transition, dust = transition?.from?.dust;
      const dustRadius = transition?.kind === "reveal" ? dustMaskRadius(transition, now) : dust?.maskRadius || 0;
      const dustAlpha = dust ? 1 - value.eased : 1;
      const effect = !this.view.motionQuery?.matches && (transition?.kind === "reveal" || dust) ? {
        point: { x: aperture.point.x - box.minX, y: aperture.point.y - box.minY },
        reach: Math.max(72, Math.min(240, (dust?.radius ?? transition.radius) * .56 * .45)),
        progress: dust ? dust.t : value.t, strength: dust ? 1 - value.eased : 1
      } : null;
      item.particleCount = 0;
      for (const p of particlesInRect(item.seed, visible, seconds, Math.max(0, budget), effect, particleCache)) {
        budget--;
        item.particleCount++;
        const opacity = dustRadius > 0 ? 1 - maskOpacity(texture.contour,
          (box.minX + p.x - aperture.point.x) / dustRadius, (box.minY + p.y - aperture.point.y) / dustRadius) * dustAlpha : 1;
        if (opacity <= 0) continue;
        let color;
        if (p.color < .7) color = palette.dominant[Math.floor(p.shade * 3)];
        else if (!total) color = palette.light[Math.floor(p.shade * 3)];
        else { let weight = (p.color - .7) / .3 * total; color = palette.accents.at(-1).color;
          for (const accent of palette.accents) { weight -= accent.weight; if (weight <= 0) { color = accent.color; break; } } }
        ctx.globalAlpha = p.opacity * opacity; ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(box.minX + p.x, box.minY + p.y, p.radius, 0, Math.PI * 2); ctx.fill(); this.metrics.draws++;
      }
      ctx.globalAlpha = 1;
      if (value?.t === 1) this.controller.finishTransition(card.id);
      ctx.restore();
      item.dirty = false;
    }
    if (this.controller.transitions.size || this.hadTransitions) this.view.markdownEmbeds?.syncVisibility();
    this.hadTransitions = this.controller.transitions.size > 0;
    this.prepareIdle();
  }
  schedule() {
    if (this.frame !== null || !this.view.ready || this.view.closing || this.doc.hidden) return;
    // The ink window shares this frame. A visible pane can scroll without
    // regaining focus, even while its flashcard animations are suspended.
    if (!this.controller.viewportPending) {
      if (this.controller.suspended) return;
      if (![...this.items.values()].some(item => item.textureTask || item.dirty || this.controller.transitions.has(item.card.id) || item.ctx && !this.controller.isOpen(item.card.id) && !this.view.motionQuery?.matches)) return;
    }
    const draw = now => {
      try {
        if (this.controller.viewportPending) this.controller.updateViewport(false,null,this.view.cameraLayout?.());
        if (this.controller.suspended) this.settle();
        else this.paint(now, true);
      } finally { this.frame = null; }
      this.schedule();
    };
    this.frame = this.view.renderFrames?.request('viewport',draw) ?? this.win.requestAnimationFrame(draw);
  }
  renderDetached(parent, targetBox) {
    for (const card of this.controller.cards) {
      if (this.controller.isOpen(card.id) || !overlaps(card.box, targetBox)) continue;
      const group = this.svg("g"), polygon = this.svg("polygon", { points: card.polygon.map(p => `${p.x},${p.y}`).join(" "), fill: this.background() });
      group.appendChild(polygon);
      // Detached previews use static coarse coverage; they never clone the
      // answer above it, nor animate a second set of particles.
      const label = this.svg("text", { x: Math.max(card.box.minX, targetBox.minX) + 8, y: Math.max(card.box.minY, targetBox.minY) + 18,
        fill: "var(--text-muted)", "font-size": 11 }); label.textContent = tr("Ответ скрыт", "Answer hidden"); group.appendChild(label); parent.appendChild(group);
    }
  }
  suspend() {
    if (this.frame !== null) {
      if (this.view.renderFrames) this.view.renderFrames.cancel(this.frame);
      else this.win.cancelAnimationFrame(this.frame);
      this.frame = null;
    }
    if (this.idle !== undefined) this.win.cancelIdleCallback?.(this.idle); this.idle = undefined;
  }
  destroy() {
    this.suspend(); this.layer.remove();
    for (const item of [...this.items.values(), ...this.pool]) for (const canvas of [item.canvas, item.coverCanvas]) canvas.width = canvas.height = 1;
    this.items.clear(); this.pool.length = 0; this.guards.clear(); this.cache.clear(); this.colors.clear(); this.particles.clear(); this.uncachedParticles.clear(); this.content = null;
    if (this.sampleCanvas) this.sampleCanvas.width = this.sampleCanvas.height = 1;
    this.highlightSamples = null;
  }
}
module.exports = { FlashcardRenderer, pathPolygon };
