const { visualInk } = require("../../engine/stroke-selection");
const { strokeIdentityIds } = require("../../engine/stroke-identity");

// One complete visual bounding box per binding, even across wet/compiled nodes.
// Equal tag names never join independent bindings into a document-wide rectangle.
function tagBoxes(strokes, groups = null, { movingIds, transform = {}, widthFor } = {}) {
  const owners = new Map(), boxes = new Map();
  if (groups) for (const group of groups) for (const id of group.strokeIds) {
    if (!owners.has(id)) owners.set(id, []);
    owners.get(id).push(group.id);
  }
  for (const stroke of strokes) {
    const bindings = groups ? new Set(strokeIdentityIds(stroke).flatMap(id => owners.get(id) || [])) : new Set(["all"]);
    if (!bindings.size && groups) continue;
    let box = visualInk(stroke).bbox;
    const radius = widthFor ? Math.max(0, widthFor(stroke) - 2) / 2 : 0;
    if (radius) box = { minX: box.minX - radius, minY: box.minY - radius, maxX: box.maxX + radius, maxY: box.maxY + radius };
    if (movingIds?.has(stroke.id)) {
      const { scale = 1, dx = 0, dy = 0, origin = { x: 0, y: 0 } } = transform;
      box = { minX: origin.x + (box.minX - origin.x) * scale + dx, minY: origin.y + (box.minY - origin.y) * scale + dy,
        maxX: origin.x + (box.maxX - origin.x) * scale + dx, maxY: origin.y + (box.maxY - origin.y) * scale + dy };
    }
    for (const id of bindings) {
      const previous = boxes.get(id);
      if (previous) { previous.minX = Math.min(previous.minX, box.minX); previous.minY = Math.min(previous.minY, box.minY);
        previous.maxX = Math.max(previous.maxX, box.maxX); previous.maxY = Math.max(previous.maxY, box.maxY); }
      else boxes.set(id, { ...box });
    }
  }
  return [...boxes.values()];
}

function renderBackdrops(parent, strokes, createSvg, groups = null, preview) {
  const boxes = tagBoxes(strokes, groups, preview);
  if (!boxes.length) return;
  const layer = createSvg("g", { class: "graphite-tag-backdrops", "pointer-events": "none", "aria-hidden": "true" });
  // Node and hover-preview layers can still be detached when this runs.
  const doc = parent.ownerDocument;
  const style = doc?.defaultView?.getComputedStyle?.(parent.isConnected ? parent : doc.body);
  const radius = style?.getPropertyValue?.("--tag-radius")?.trim() || "4px";
  const parsedRadius = parseFloat(radius);
  const themeRadius = Number.isFinite(parsedRadius) ? parsedRadius * (/em$/.test(radius) ? parseFloat(style.fontSize) || 16 : 1) : 4;
  // A single paint unions overlapping bindings without increasing opacity.
  const d = boxes.map(box => {
    const x = box.minX - 4, y = box.minY - 4, right = box.maxX + 4, bottom = box.maxY + 4;
    const r = Math.max(0, Math.min(themeRadius, (right-x)/2, (bottom-y)/2));
    return `M${x+r} ${y}H${right-r}Q${right} ${y} ${right} ${y+r}V${bottom-r}Q${right} ${bottom} ${right-r} ${bottom}H${x+r}Q${x} ${bottom} ${x} ${bottom-r}V${y+r}Q${x} ${y} ${x+r} ${y}Z`;
  }).join(" ");
  layer.appendChild(createSvg("path", { d, "fill-rule": "nonzero" }));
  parent.appendChild(layer);
  return layer;
}
module.exports = { tagBoxes, renderBackdrops };
