const { createId } = require("./geometry");
const { strokeIdentityIds, resolvesStroke } = require("./stroke-identity");
const { rectanglePolygon } = require("./flashcard-geometry");

function normalizeFlashcards(raw) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).flatMap(card => {
    if (!card || typeof card.id !== "string" || !card.id || seen.has(card.id)) return [];
    const ownerStrokeIds = [...new Set((Array.isArray(card.ownerStrokeIds) ? card.ownerStrokeIds : []).filter(id => typeof id === "string" && id))];
    if (!ownerStrokeIds.length) return [];
    seen.add(card.id);
    return [{ id: card.id, ownerStrokeIds, createdAt: Number.isFinite(card.createdAt) ? card.createdAt : 0 }];
  });
}

function resolveOwner(card, strokes) {
  const ids = new Set(card?.ownerStrokeIds || []), owners = strokes.filter(stroke => resolvesStroke(stroke, ids) && rectanglePolygon(stroke));
  return owners.length === 1 ? owners[0] : null;
}

function pruneFlashcards(document, index) {
  if (!document.flashcards?.length) return;
  index ||= require("./retained-content").retainedIndex(document);
  const claimed = new Set();
  document.flashcards = normalizeFlashcards(document.flashcards).filter(card => {
    const owner = resolveOwner(card, index.resolve(card.ownerStrokeIds));
    if (!owner) return card.ownerStrokeIds.some(id => document.retainedStrokeIds?.includes(id));
    if (claimed.has(owner.id)) return false;
    claimed.add(owner.id); return true;
  });
}

class Flashcards {
  constructor(engine) { this.engine = engine; }
  get all() { return this.engine.document.flashcards; }
  get(id) { return this.all.find(card => card.id === id) || null; }
  owner(card) { return resolveOwner(card, this.engine.document.content.resolve(card?.ownerStrokeIds)); }
  owners() {
    // A sync needs every owner. Index aliases once rather than searching every
    // stroke for every card; ambiguous aliases still resolve to no owner.
    const byAlias = new Map(), result = new Map();
    for (const card of this.all) for (const id of card.ownerStrokeIds) {
      let records = byAlias.get(id); if (!records) byAlias.set(id, records = []); records.push(card);
    }
    if (!byAlias.size) return result;
    for (const stroke of this.engine.document.content.resolve(byAlias.keys())) {
      if (stroke.primitive !== "rectangle") continue;
      const matches = new Set(strokeIdentityIds(stroke).flatMap(id => byAlias.get(id) || []));
      if (!matches.size || !rectanglePolygon(stroke)) continue;
      for (const card of matches) result.set(card.id, result.has(card.id) ? null : stroke);
    }
    return result;
  }
  forStroke(stroke) { return this.engine.document.content.groups(stroke,this.all,'ownerStrokeIds')[0] || null; }
  record(label, before) {
    this.engine.recentGestureStrokes = [];
    this.engine.history.record({ label, before, after: this.engine.document.captureHistoryState() });
  }
  create(strokeId) {
    const stroke = this.engine.getContentStrokes().find(item => item.id === strokeId);
    if (!rectanglePolygon(stroke) || this.forStroke(stroke)) return false;
    const document = this.engine.document, before = document.captureHistoryState();
    const card = { id: createId("flashcard"), ownerStrokeIds: strokeIdentityIds(stroke), createdAt: Date.now() };
    document.flashcards = [...this.all, card];
    this.record("flashcard-create", before); return card;
  }
  remove(id) {
    if (!this.get(id)) return false;
    const document = this.engine.document, before = document.captureHistoryState();
    document.flashcards = this.all.filter(card => card.id !== id);
    this.record("flashcard-remove", before); return true;
  }
}

module.exports = { Flashcards, normalizeFlashcards, resolveOwner, pruneFlashcards };
