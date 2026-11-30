const { mergeCellRuns, pairsToCellSet } = require("../../engine/geometry");

function renderJoins(node, layer, svg) {
  for (const join of node.topology?.joins || []) layer.appendChild(svg("line", {
    class: `graphite-field-join is-${join.kind}`, x1: join.a.x, y1: join.a.y, x2: join.b.x, y2: join.b.y,
    "aria-hidden": "true", "data-join-id": join.id
  }));
}

function corners(bbox) {
  return [{ x: bbox.minX, y: bbox.minY }, { x: bbox.maxX, y: bbox.minY },
    { x: bbox.maxX, y: bbox.maxY }, { x: bbox.minX, y: bbox.maxY }];
}

function renderOverlay(host) {
  const { view, svg } = host, layer = view.toolGroup;
  if (!layer) return;
  const session = host.gesture?.session;
  if (session?.deferred) {
    let overlay = host.transformOverlay;
    if (!overlay || overlay.session !== session || !overlay.fieldLayer.parentNode) {
      while (layer.firstChild) layer.removeChild(layer.firstChild);
      const fieldLayer = svg("g",{});
      for (const source of host.transformPreview.nodes) {
        const node = view.engine.tools.resolver.interactionNode(source);
        if (!node?.vdb) continue;
        for (const run of mergeCellRuns(pairsToCellSet(node.vdb.boundary))) fieldLayer.appendChild(svg("rect", {
          class:"graphite-tool-field", x:run.start * node.vdb.cellSize, y:run.cy * node.vdb.cellSize,
          width:(run.end - run.start + 1) * node.vdb.cellSize, height:node.vdb.cellSize
        }));
      }
      layer.appendChild(fieldLayer);
      const frame = svg("rect",{ class:"graphite-tool-frame" });layer.appendChild(frame);
      const handles = corners(host.bbox).map(() => { const handle = svg("rect",{class:"graphite-tool-handle"});layer.appendChild(handle);return handle; });
      overlay = host.transformOverlay = { session,fieldLayer,frame,handles };
    }
    const { scale = 1, dx = 0, dy = 0, origin = { x:0, y:0 } } = session.transform || {};
    overlay.fieldLayer.setAttribute("transform",`matrix(${scale} 0 0 ${scale} ${dx + origin.x * (1 - scale)} ${dy + origin.y * (1 - scale)})`);
    const box = host.bbox;
    for (const [key,value] of Object.entries({x:box.minX,y:box.minY,width:Math.max(.1,box.maxX-box.minX),height:Math.max(.1,box.maxY-box.minY)})) overlay.frame.setAttribute(key,value);
    const size = 9 / view.zoom;
    corners(box).forEach((p,i) => {
      for (const [key,value] of Object.entries({x:p.x-size/2,y:p.y-size/2,width:size,height:size})) overlay.handles[i].setAttribute(key,value);
    });
    return;
  }
  host.transformOverlay = null;
  const nodes = host.selectedIds.map(id => view.engine.document.getNode(id)).filter(Boolean)
    .map(node => view.engine.tools.resolver.interactionNode(node)).filter(Boolean);
  const fields = [host.mode, ...nodes.flatMap(node => [node.id, node.vdb])];
  const cached = host.overlayFields;
  let rectangles;
  if (cached && fields.length === cached.fields.length && fields.every((value,index) => value === cached.fields[index])) {
    rectangles = cached.rectangles;
  } else {
    rectangles = [];
    for (const node of nodes) {
      if (!node.vdb) continue;
      for (const run of mergeCellRuns(pairsToCellSet(node.vdb.boundary))) rectangles.push(svg("rect", {
        class: "graphite-tool-field", x: run.start * node.vdb.cellSize, y: run.cy * node.vdb.cellSize,
        width: (run.end - run.start + 1) * node.vdb.cellSize, height: node.vdb.cellSize
      }));
    }
    host.overlayFields = { fields, rectangles };
  }
  while (layer.firstChild) layer.removeChild(layer.firstChild);
  if (!host.mode) return;
  for (const rectangle of rectangles) layer.appendChild(rectangle);
  if (host.mode === "transform" && host.bbox) {
    const box = host.bbox;
    layer.appendChild(svg("rect", { class: "graphite-tool-frame", x: box.minX, y: box.minY,
      width: Math.max(0.1, box.maxX - box.minX), height: Math.max(0.1, box.maxY - box.minY) }));
    const size = 9 / view.zoom;
    for (const point of corners(box)) layer.appendChild(svg("rect", { class: "graphite-tool-handle",
      x: point.x - size / 2, y: point.y - size / 2, width: size, height: size }));
  }
  const points = host.gesture?.points;
  if (points?.length) layer.appendChild(svg("path", { class: `graphite-tool-gesture is-${host.mode}`,
    d: points.map((point, i) => `${i ? "L" : "M"} ${point.x} ${point.y}`).join(" ") }));
}

module.exports = { renderJoins, renderOverlay, corners };
