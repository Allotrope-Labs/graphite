const { rectanglePolygon, encloses, transformPolygon } = require("../../engine/flashcard-geometry");
const { CALLOUT_OPACITY } = require("../../engine/callouts");
const { themeCSS } = require("../colors/theme-palette");
let maskSequence = 0;

// Kahn ordering gives nesting precedence without a non-transitive comparator.
function orderedCallouts(strokes, preview) {
  const items = strokes.flatMap(owner => {
    const polygon = rectanglePolygon(owner);
    if (!polygon || !owner.callout) return [];
    return [{ owner, polygon: preview?.movingIds?.has(owner.id) ? transformPolygon(polygon, preview.transform) : polygon }];
  });
  const earlier = (a, b) => (a.owner.createdAt || 0) - (b.owner.createdAt || 0) || a.owner.id.localeCompare(b.owner.id);
  const pending = new Set(items), result = [], parents = new Map(items.map(child => [child, new Set(items.filter(parent => parent !== child &&
    encloses(parent.polygon, child.polygon) && !encloses(child.polygon, parent.polygon)))]));
  while (pending.size) {
    const ready = [...pending].filter(child => !parents.get(child).size).sort(earlier);
    const item = ready[0]; result.push(item); pending.delete(item);
    for (const child of pending) parents.get(child).delete(item);
  }
  return result;
}
function renderCallouts(parent, strokes, svg, { preview, colorFor, concealed = [], box, context = parent.ownerDocument?.body } = {}) {
  const items = orderedCallouts(strokes, preview);
  if (!items.length) return null;
  const group = svg("g", { class: "graphite-callouts", opacity: String(CALLOUT_OPACITY), "pointer-events": "none", "aria-hidden": "true", style: "isolation:isolate" });
  group.style?.setProperty?.("--graphite-callout-opacity", String(CALLOUT_OPACITY));
  for (const { owner, polygon } of items) group.appendChild(svg("polygon", {
    points: polygon.map(p => `${p.x},${p.y}`).join(" "), fill: themeCSS(context, colorFor ? colorFor(owner) : owner.callout.color) || "var(--text-normal)", "data-callout-owner": owner.id
  }));
  if (concealed.length) {
    const points = items.flatMap(item => item.polygon), b = box || { minX: Math.min(...points.map(p => p.x)) - 1, minY: Math.min(...points.map(p => p.y)) - 1,
      maxX: Math.max(...points.map(p => p.x)) + 1, maxY: Math.max(...points.map(p => p.y)) + 1 };
    const id = `graphite-callout-mask-${++maskSequence}`, defs = svg("defs"), mask = svg("mask", { id, maskUnits: "userSpaceOnUse", x: b.minX, y: b.minY, width: b.maxX - b.minX, height: b.maxY - b.minY });
    mask.appendChild(svg("rect", { x: b.minX, y: b.minY, width: b.maxX - b.minX, height: b.maxY - b.minY, fill: "white" }));
    for (const polygon of concealed) mask.appendChild(svg("polygon", { points: polygon.map(p => `${p.x},${p.y}`).join(" "), fill: "black" }));
    defs.appendChild(mask); group.appendChild(defs); group.setAttribute("mask", `url(#${id})`);
  }
  parent.appendChild(group); return group;
}
module.exports = { orderedCallouts, renderCallouts };
