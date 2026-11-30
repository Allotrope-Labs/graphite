// Shared presentation boundary; logical IDs and structural ownership stay intact.
function visibleInk(view, strokes) { return strokes.filter(stroke => view.isStrokeVisible?.(stroke) !== false); }
function selectableInk(view, strokes) {
  const visible = visibleInk(view, strokes);
  return view.flashcards ? view.flashcards.selectable(visible) : visible;
}
module.exports = { visibleInk, selectableInk };
