const { test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { createStroke } = require("../engine/geometry");
const { ContentReservePanel } = require("../src/content-reserves/panel");
const { StrokeLinkPreview } = require("../src/stroke-links/preview");
const { prepareStrokePath, inkPaintedBounds } = require("../src/ink-outline");
const { highlightCoverage, visiblePolygons } = require("../src/preview-ink");
const { HIGHLIGHT_COLOR, HIGHLIGHT_OPACITY, containsPoint, polygonsBounds, signedArea } = require("../engine/highlight-geometry");

class Element {
  constructor(doc, tag) {
    this.ownerDocument = doc; this.tagName = tag; this.children = []; this.attributes = {}; this.style = {}; this.dataset = {}; this.className = ""; this.classes = new Set();
    this.classList = { add: name => this.classes.add(name), remove: name => this.classes.delete(name), contains: name => this.classes.has(name), toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name) };
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name]; }
  appendChild(child) { child.remove(); this.children.push(child); child.parentNode = this; return child; }
  insertBefore(child, before) { child.remove(); const index = this.children.indexOf(before); this.children.splice(index < 0 ? this.children.length : index, 0, child); child.parentNode = this; return child; }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this); this.parentNode = null; }
  addEventListener() {}
  querySelector() { return null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }; }
}
function harness(engine) {
  const doc = { createElement: tag => new Element(doc, tag), createElementNS: (_, tag) => new Element(doc, tag), defaultView: {}, addEventListener() {}, removeEventListener() {} };
  doc.body = doc.createElement("body");
  const svg = doc.createElementNS("svg", "svg"), highlightGroup = doc.createElementNS("svg", "g"), nodeGroup = doc.createElementNS("svg", "g"), toolGroup = doc.createElementNS("svg", "g");
  for (const child of [highlightGroup, nodeGroup, toolGroup]) svg.appendChild(child);
  const path = doc.createElementNS("svg", "path"); highlightGroup.appendChild(path); path.style.visibility = "visible";
  let reservedBox;
  const view = { engine, svg, highlightGroup, nodeGroup, toolGroup, contentEl: doc.body, scrollEl: doc.createElement("div"), zoom: 1,
    highlightRenderer: { path }, commentsVisible: false, isStrokeVisible(stroke) { return !stroke.comment || this.commentsVisible; },
    strokeWidth: stroke => engine.widths.width(stroke), flashcards: { concealedPolygons: () => [], renderer: { renderDetached() {} } },
    strokeLinks: { navigation: { reserve: box => { reservedBox = box; } } } };
  return { view, doc, getReservedBox: () => reservedBox };
}
function drawPanel(view, preview) {
  const panel = Object.create(ContentReservePanel.prototype); panel.view = view; panel.doc = view.svg.ownerDocument; panel.drawPreview(preview); return panel;
}
const frame = (id, size = 100) => ({ ...createStroke([[0,0],[size,0],[size,size],[0,size],[0,0]].map(([x,y]) => ({x,y})), { id }), primitive: "rectangle" });
const handwriting = (id, extra = {}) => createStroke([{ x: 20, y: 20 }, { x: 80, y: 20 }], { id,
  ink: { version: 1, penType: "handwriting", width: 3.25, color: "#2255aa" },
  inkDynamics: { version: 1, profile: "handwriting-v1", source: "pressure", factors: [.15, 1] }, ...extra });
const makeEngine = () => new GraphiteEngine({ cellSize: 16, smoothingCells: 0, blockingMaxGapCells: 0, symbols: { enabled: false } });
const allElements = root => [root, ...root.children.flatMap(allElements)];

test("convex concealment removes marker interiors and updates bounds without losing winding or mutating geometry", () => {
  const polygon = [{x:0,y:0},{x:100,y:0},{x:100,y:20},{x:0,y:20}], hole = [{x:40,y:-10},{x:110,y:-10},{x:110,y:30},{x:40,y:30}];
  const before = structuredClone([polygon, hole]);
  for (const concealed of [hole, hole.slice().reverse()]) {
    const visible = visiblePolygons([polygon], [concealed]);
    expect(polygonsBounds(visible)).toEqual({minX:0,minY:0,maxX:40,maxY:20});
    expect(visible.some(piece => containsPoint({x:20,y:10}, piece))).toBe(true);
    expect(visible.some(piece => containsPoint({x:60,y:10}, piece))).toBe(false);
    expect(visible.every(piece => signedArea(piece) > 0)).toBe(true);
  }
  expect([polygon, hole]).toEqual(before);
});

test("reserve preview preserves actual handwriting/base width and combines restored and active marks into one opacity pass", () => {
  const engine = makeEngine(), owner = frame("frame"), ink = handwriting("ink");
  engine.document.addWetStroke(owner); engine.document.addWetStroke(ink); engine.widths.set([ink.id], 50);
  engine.addHighlight([{ x: 20, y: 20 }, { x: 80, y: 20 }]);
  engine.embeds.attach(owner.id, "Source"); const reserve = engine.reserves.all[0];
  // A free active pass coincides with the archived one after restoration.
  engine.addHighlight([{ x: 20, y: 20 }, { x: 80, y: 20 }]);
  const h = harness(engine), before = engine.serialize(), history = engine.history.undoCount, preview = engine.reserves.preview(reserve.id), panel = drawPanel(h.view, preview);
  const paths = panel.previewLayer.children[1].children;
  expect(paths).toHaveLength(1);
  expect(paths[0].attributes).toMatchObject({ d: prepareStrokePath(preview.wetStrokes[0], 4.875).d, fill: "#2255aa", stroke: "none", "stroke-width": "4.875", "fill-rule": "nonzero" });
  expect(panel.previewHighlights.children).toHaveLength(1);
  const markPath = panel.previewHighlights.children[0];
  expect(markPath.attributes).toMatchObject({ fill: HIGHLIGHT_COLOR, opacity: String(HIGHLIGHT_OPACITY), stroke: "none" });
  expect(markPath.attributes.d).toBe(highlightCoverage(engine.highlights.all, { includeReserves: true }).d);
  expect(h.view.highlightRenderer.path.style.visibility).toBe("hidden");
  expect(h.view.svg.children.indexOf(h.view.highlightGroup)).toBeLessThan(h.view.svg.children.indexOf(h.view.nodeGroup));
  expect(engine.serialize()).toBe(before); expect(engine.history.undoCount).toBe(history);
  panel.clearPreview(); expect(h.view.highlightRenderer.path.style.visibility).toBe("visible"); expect(h.view.highlightGroup.children).toEqual([h.view.highlightRenderer.path]);
});

test("reserve preview transforms its full marker footprint once, respects other placements and closed archived answers", () => {
  const engine = makeEngine(), owner = frame("frame"), ink = handwriting("ink");
  engine.document.addWetStroke(owner); engine.document.addWetStroke(ink); engine.addHighlight([{ x: 20, y: 20 }, { x: 80, y: 20 }]);
  engine.embeds.attach(owner.id, "Source"); const reserve = engine.reserves.all[0], h = harness(engine);
  const preview = engine.reserves.preview(reserve.id, { mode: "beside" }), panel = drawPanel(h.view, preview);
  const expected = highlightCoverage(engine.highlights.all, { reserveId: reserve.id, fragmentIds: new Set(preview.highlights.flatMap(item => item.fragments.map(fragment => fragment.id))), transform: preview.transform });
  expect(panel.previewHighlights.children[0].attributes.d).toBe(expected.d);
  expect(h.getReservedBox().maxX).toBeGreaterThanOrEqual(expected.bounds.maxX);
  panel.clearPreview();
  const hiddenFrame = frame("hidden", 100), hiddenInk = handwriting("hidden-ink");
  preview.wetStrokes = [hiddenFrame, hiddenInk]; engine.document.flashcards = [{ id: "closed", ownerStrokeIds: [hiddenFrame.id] }];
  const hidden = drawPanel(h.view, { ...preview, transform: {dx:0,dy:0}, mode: "replace" });
  const coverage = hidden.previewHighlights?.children[0]?.attributes.d || "";
  expect(coverage).toBe(""); hidden.clearPreview();
});

test("reserve comment-only highlights obey visibility and keep comment opacity on the complete outline", () => {
  const engine = makeEngine(), owner = frame("frame"), ink = handwriting("comment", {comment:true,color:"#557799"});
  engine.document.addWetStroke(owner); engine.document.addWetStroke(ink); engine.addHighlight([{ x: 20, y: 20 }, { x: 80, y: 20 }]);
  engine.embeds.attach(owner.id, "Source"); const reserve = engine.reserves.all[0], h = harness(engine);
  const hidden = drawPanel(h.view, engine.reserves.preview(reserve.id)); expect(hidden.previewLayer.children[1].children).toHaveLength(0); expect(hidden.previewHighlights).toBeUndefined(); hidden.clearPreview();
  h.view.commentsVisible = true;
  const shown = drawPanel(h.view, engine.reserves.preview(reserve.id));
  expect(shown.previewLayer.children[1].children[0].attributes).toMatchObject({ fill:"#557799",stroke:"none",opacity:"0.5" });
  expect(shown.previewHighlights.children[0].attributes.opacity).toBe(String(HIGHLIGHT_OPACITY)); shown.clearPreview();
});

test("stroke-link preview renders styled target outlines above owned marker coverage and includes nib extents in its viewport", () => {
  const engine = makeEngine(), source = createStroke([{x:200,y:0},{x:220,y:0}],{id:"source"}), target = handwriting("target");
  engine.document.addWetStroke(source); engine.document.addWetStroke(target); engine.widths.set([target.id], 50);
  engine.addHighlight([{x:20,y:20},{x:80,y:20}]); const link = engine.links.create([source.id],[target.id]);
  const h = harness(engine), preview = new StrokeLinkPreview({view:h.view}), before = engine.serialize();
  preview.open(link, {left:200,right:220,top:100,bottom:120});
  const svg = allElements(preview.element).find(element => element.tagName === "svg"), paths = svg.children.filter(element => element.tagName === "path");
  expect(paths).toHaveLength(2); expect(paths[0].attributes.fill).toBe(HIGHLIGHT_COLOR);
  expect(paths[1].attributes).toMatchObject({d:prepareStrokePath(target,4.875).d,fill:"#2255aa",stroke:"none"});
  const [x,y,width,height] = svg.attributes.viewBox.split(" ").map(Number), box = highlightCoverage(engine.highlights.all).bounds, ink = inkPaintedBounds(target,4.875);
  expect(x).toBeLessThanOrEqual(Math.min(box.minX,ink.minX)); expect(y).toBeLessThanOrEqual(Math.min(box.minY,ink.minY));
  expect(x+width).toBeGreaterThanOrEqual(Math.max(box.maxX,ink.maxX)); expect(y+height).toBeGreaterThanOrEqual(Math.max(box.maxY,ink.maxY));
  expect(engine.serialize()).toBe(before); preview.close();
  h.view.flashcards.concealedPolygons = () => [[{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100}]];
  preview.open(link, {left:200,right:220,top:100,bottom:120});
  expect(allElements(preview.element).some(element => element.tagName === "svg")).toBe(false);
  expect(preview.element.children.at(-1).textContent).toContain("Цель скрыта"); preview.close();
});
