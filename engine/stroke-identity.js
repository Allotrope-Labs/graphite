// Logical ink identities survive many-to-one recognition and node regrouping.
// Originals remain addressable after restoring a symbol's handwritten paths.
function strokeIdentityIds(stroke) {
  const ids = new Set([stroke.id, ...(stroke.originIds || [])]);
  for (const source of [...(stroke.primitiveSources || []), ...(stroke.originalStrokes || []), ...(stroke.symbol?.originalStrokes || [])]) {
    for (const id of strokeIdentityIds(source)) ids.add(id);
  }
  return [...ids].filter(id => typeof id === "string" && id);
}

function originIds(strokes) {
  return [...new Set(strokes.flatMap(strokeIdentityIds))];
}

function resolvesStroke(stroke, ids) {
  return strokeIdentityIds(stroke).some(id => ids.has(id));
}

function canCombineSources(strokes, links = [], tags = [], flashcards = [], widths = [], files = [], colors = [], embeds = [], reserves = [], web = []) {
  if (strokes.length < 2) return true;
  if (strokes.some(stroke => !require("./comment-ink").sameInkKind(stroke, strokes[0]))) return false;
  const { sameColor } = require("./color-values");
  if (strokes.some(stroke => !sameColor(stroke.color, strokes[0].color) || stroke.callout)) return false;
  if (!links.length && !tags.length && !flashcards.length && !widths.length && !files.length && !colors.length && !embeds.length && !reserves.length && !web.length) return true;
  // Both roles are fixed selections. Combining selected ink with new/unselected
  // ink would silently enlarge a link's visible source or target after recognition.
  const memberships=links.flatMap(link=>[
    {key:`source:${link.id}`,ids:new Set(link.sourceStrokeIds)},
    {key:`target:${link.id}`,ids:new Set(link.targetStrokeIds)}])
    .concat(tags.map(group => ({key:`tags:${group.id}`,ids:new Set(group.strokeIds)})))
    .concat(flashcards.map(card => ({key:`flashcard:${card.id}`,ids:new Set(card.ownerStrokeIds)})))
    .concat(widths.map(group => ({key:`width:${group.id}`,ids:new Set(group.strokeIds)})))
    .concat(files.map(group => ({key:`file:${group.id}`,ids:new Set(group.sourceStrokeIds)})))
    .concat(web.map(group => ({key:`web:${group.id}`,ids:new Set(group.sourceStrokeIds)})))
    .concat(colors.map(group => ({key:`color:${group.id}`,ids:new Set(group.strokeIds)})))
    .concat(embeds.map(group => ({key:`embed:${group.id}`,ids:new Set(group.ownerStrokeIds)})))
    .concat(reserves.map(group => ({key:`reserve:${group.id}`,ids:new Set(group.ownerStrokeIds)})));
  const signature = stroke => memberships.filter(item=>resolvesStroke(stroke,item.ids)).map(item=>item.key).sort().join("\n");
  const first = signature(strokes[0]);
  return strokes.every(stroke => signature(stroke) === first);
}

module.exports = { strokeIdentityIds, originIds, resolvesStroke, canCombineSources };
