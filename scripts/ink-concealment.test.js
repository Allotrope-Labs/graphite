const { test, expect } = require("bun:test");
require('../engine/i18n').setLanguage('ru');
const { GraphiteEngine } = require("../engine");
const { createStroke } = require("../engine/geometry");
const { bounds } = require("../engine/flashcard-geometry");
const { FlashcardController } = require("../src/flashcards/controller");
const { FlashcardRenderer } = require("../src/flashcards/renderer");
const { MarkdownEmbedRenderer } = require("../src/markdown-embeds/renderer");
const { highlightsPath } = require("../src/highlights/renderer");

class Element {
  constructor(tag = "g") { this.tagName = tag; this.children = []; this.attributes = new Map(); this.style = {}; }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  appendChild(child) { child.remove(); child.parentNode = this; this.children.push(child); return child; }
  insertBefore(child, before) {
    if (before && before.parentNode !== this) throw new Error("Invalid sibling");
    child.remove(); child.parentNode = this; this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child); return child;
  }
  removeChild(child) { this.children.splice(this.children.indexOf(child), 1); child.parentNode = null; }
  remove() { this.parentNode?.removeChild(this); }
}
const svg = (tag, attrs = {}) => {
  const element = new Element(tag); for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value); return element;
};

function protectionFixture(polygon = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]) {
  const engine = new GraphiteEngine({ cellSize: 16, smoothingCells: 0, blockingMaxGapCells: 0, symbols: { enabled: false }, arrowGestures: false });
  const owner = createStroke(polygon.concat(polygon[0]), { id: "card-owner" }); owner.primitive = "rectangle";
  engine.document.addWetStroke(owner);
  const card = { id: "card", owner, polygon, box: bounds(polygon) }, open = new Set();
  const view = { engine, isStrokeVisible: () => true };
  const controller = Object.assign(Object.create(FlashcardController.prototype), {
    view, cards: [card], transitions: new Map(), revealed: open
  });
  const renderer = Object.assign(Object.create(FlashcardRenderer.prototype), { view, controller });
  const mark = (points = [{ x: 20, y: 50 }, { x: 80, y: 50 }], transform = [1, 0, 0, 1, 0, 0], anchor = null) => ({
    id: "mark", points, nib: { width: 12, height: 4, angle: 0 },
    fragments: [{ id: "fragment", interval: [0, points.length - 1], transform, anchor, placement: { kind: "active" } }]
  });
  return { engine, view, controller, renderer, card, open, mark };
}

test("closed cards protect full transformed highlighter footprints, pen lifts and fractional intervals", () => {
  const { renderer, mark } = protectionFixture();
  for (const candidate of [
    mark([{ x: -5, y: 50 }]), // Nib crosses the card, centerline stays outside.
    mark([{ x: -50, y: 0 }, { x: -20, y: 0 }], [0, 1, -1, 0, 50, 80]),
    mark([{ x: 110, y: 50 }], [-1, 0, 0, 1, 115, 0])
  ]) expect(renderer.fragmentProtected(candidate.fragments[0], candidate)).toBe(true);
  const split = mark([{ x: -100, y: 50 }, { x: 200, y: 50 }]); split.fragments[0].interval = [0, .1];
  expect(renderer.fragmentProtected(split.fragments[0], split)).toBe(false);
  const lifted = mark([{ x: -20, y: 50 }, { x: 120, y: 50, move: true }]);
  expect(renderer.fragmentProtected(lifted.fragments[0], lifted)).toBe(false);
});

test("rotated clockwise cards protect the real polygon and stay protected throughout reveal transitions", () => {
  const polygon = [{ x: 50, y: 0 }, { x: 0, y: 50 }, { x: 50, y: 100 }, { x: 100, y: 50 }];
  const { renderer, controller, card, open, mark } = protectionFixture(polygon), inside = mark([{ x: 50, y: 50 }]), outside = mark([{ x: 2, y: 2 }]);
  expect(renderer.fragmentProtected(inside.fragments[0], inside)).toBe(true);
  expect(renderer.fragmentProtected(outside.fragments[0], outside)).toBe(false);
  open.add(card.id); controller.transitions.set(card.id, { kind: "reveal" });
  expect(renderer.fragmentProtected(inside.fragments[0], inside)).toBe(true);
  controller.transitions.clear(); expect(renderer.fragmentProtected(inside.fragments[0], inside)).toBe(false);
});

test("source lineage protects protruding highlight fragments without hiding their paint", () => {
  const { renderer, engine, view, controller, card, open, mark } = protectionFixture();
  const answer = createStroke([{ x: 20, y: 20 }, { x: 40, y: 40 }], { id: "compiled-answer" }); answer.originIds = ["answer-source"];
  engine.document.addWetStroke(answer);
  const candidate = mark([{ x: 160, y: 50 }, { x: 200, y: 50 }], undefined, { kind: "source", strokeIds: ["answer-source"] });
  engine.document.highlights = [candidate];
  expect(renderer.fragmentProtected(candidate.fragments[0], candidate)).toBe(true);
  engine.highlightVisibilityFilter = () => true;
  engine.highlightInteractionFilter = (fragment, owner) => !renderer.fragmentProtected(fragment, owner);
  expect(engine.highlights.at({ x: 180, y: 50 })).toEqual([]);
  expect(highlightsPath(engine.document.highlights)).not.toBe("");
  view.flashcards = controller; open.add(card.id);
  expect(engine.highlights.at({ x: 180, y: 50 })).toEqual([{ kind: "highlight", id: candidate.id }]);
});

function readingFixture() {
  const parent = svg("svg"), view = {};
  for (const name of ["highlightGroup", "nodeGroup", "wetGroup", "activeGroup", "toolGroup"]) { view[name] = svg("g", { id: name }); parent.appendChild(view[name]); }
  const renderer = Object.assign(Object.create(MarkdownEmbedRenderer.prototype), { view, svg, maskId: "reading-mask" });
  return { parent, view, renderer };
}

test("Markdown reading masks cover highlighter and ink while preserving existing masks and DOM order", () => {
  const { parent, view, renderer } = readingFixture(), original = parent.children.slice();
  view.highlightGroup.setAttribute("mask", "url(#highlight-coverage)");
  view.nodeGroup.setAttribute("mask", "url(#ordinary-coverage)");
  renderer.maskReadingInk();
  expect(renderer.masked).toHaveLength(4);
  for (const group of [view.highlightGroup, view.nodeGroup]) {
    expect(group.parentNode.getAttribute("mask")).toBe("url(#reading-mask)");
    expect(group.getAttribute("mask")).toContain("coverage");
  }
  expect(view.wetGroup.getAttribute("mask")).toBe("url(#reading-mask)");
  view.highlightGroup.setAttribute("mask", "url(#updated-coverage)");
  renderer.maskReadingInk(); expect(renderer.masked).toHaveLength(4);
  renderer.restoreReadingInk();
  expect(parent.children).toEqual(original);
  expect(view.highlightGroup.getAttribute("mask")).toBe("url(#updated-coverage)");
  expect(view.nodeGroup.getAttribute("mask")).toBe("url(#ordinary-coverage)");
  expect(view.wetGroup.getAttribute("mask")).toBeNull();
});

test("Markdown reading enrolls a late highlight group and does not overwrite another owner's mask on exit", () => {
  const { parent, view, renderer } = readingFixture(), highlight = view.highlightGroup;
  view.highlightGroup = null; renderer.maskReadingInk();
  view.highlightGroup = highlight; renderer.maskReadingInk();
  expect(highlight.getAttribute("mask")).toBe("url(#reading-mask)");
  view.activeGroup.setAttribute("mask", "url(#new-owner)");
  renderer.restoreReadingInk();
  expect(view.activeGroup.getAttribute("mask")).toBe("url(#new-owner)");
  expect(highlight.parentNode).toBe(parent); expect(highlight.getAttribute("mask")).toBeNull();
});

test("detached flashcard previews leave opaque answer coverage above earlier highlighter paint", () => {
  const { renderer, card } = protectionFixture(), parent = svg("svg"), coverage = svg("path", { class: "highlight" });
  renderer.svg = svg; renderer.background = () => "#282828"; parent.appendChild(coverage);
  renderer.renderDetached(parent, card.box);
  expect(parent.children[0]).toBe(coverage);
  expect(parent.children[1].children[0].getAttribute("fill")).toBe("#282828");
  expect(parent.children[1].children[1].textContent).toBe("Ответ скрыт");
});
