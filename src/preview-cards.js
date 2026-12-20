const { tr } = require("../engine/i18n");
const { normalizeStroke } = require("../engine/geometry");
const { strokeIdentityIds } = require("../engine/stroke-identity");
const { normalizeFlashcards, resolveOwner } = require("../engine/flashcards");
const { rectanglePolygon } = require("../engine/flashcard-geometry");

function areaStrokes(area) {
  const wet = Array.isArray(area.wetStrokes) ? area.wetStrokes : [];
  const nodes = Array.isArray(area.nodes) ? area.nodes : [];
  return [...wet, ...nodes.flatMap(node => Array.isArray(node?.strokes) ? node.strokes : [])];
}

// Use the transformed strokes for a restoration preview. A frame in a different
// placement can explain an absent owner, but never masks ink in this placement.
function previewCardPolygons(data, payload, strokes, protectedView = true) {
  const cards = normalizeFlashcards(data.flashcards), polygons = [];
  if (protectedView && data.flashcards !== undefined && (!Array.isArray(data.flashcards) || cards.length !== data.flashcards.length))
    throw Error(tr("Не удалось проверить карточки", "Couldn’t verify the flashcards"));
  if (!cards.length) return polygons;
  const byAlias = new Map(), matches = new Map();
  for (const card of cards) {
    matches.set(card, { local: [], other: [] });
    for (const id of card.ownerStrokeIds) {
      if (!byAlias.has(id)) byAlias.set(id, []);
      byAlias.get(id).push(card);
    }
  }
  function collect(stroke, local) {
    const affected = new Set(strokeIdentityIds(stroke).flatMap(id => byAlias.get(id) || []));
    if (!affected.size) return;
    const candidate = local ? stroke : normalizeStroke(stroke);
    if (!candidate || protectedView && candidate.primitive === "rectangle" && !rectanglePolygon(candidate))
      throw Error(tr("Не удалось проверить маску карточки", "Couldn’t verify which part of the flashcard to hide"));
    for (const card of affected) matches.get(card)[local ? "local" : "other"].push(candidate);
  }
  for (const stroke of strokes) collect(stroke, true);
  if (protectedView) for (const area of [data, ...(data.contentReserves || [])]) {
    if (area !== payload) for (const stroke of areaStrokes(area)) collect(stroke, false);
  }
  for (const [card, { local, other }] of matches) {
    const owner = resolveOwner(card, local.concat(other));
    if (owner && local.includes(owner)) polygons.push(rectanglePolygon(owner));
    else if (protectedView && (!owner || local.length)) throw Error(tr("Не удалось проверить маску карточки", "Couldn’t verify which part of the flashcard to hide"));
  }
  return polygons;
}

module.exports = { areaStrokes, previewCardPolygons };
