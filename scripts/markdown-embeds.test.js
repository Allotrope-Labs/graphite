const { describe, test, expect } = require("bun:test");
require('../engine/i18n').setLanguage('ru');
const { GraphiteEngine } = require("../engine");
const { createStroke, bboxOfStrokes } = require("../engine/geometry");
const { pruneStrokeLinks } = require("../engine/stroke-links");
const { transformStroke } = require("../engine/tools/geometry");

function setup() {
  const engine = new GraphiteEngine({ cellSize: 16, smoothingCells: 0, blockingMaxGapCells: 0, arrowGestures: false });
  const stroke = (id, points) => createStroke(points.map(([x,y]) => ({ x,y,pressure:.7,t:42 })), { id, preserveInk: true });
  const frame = stroke("frame", [[0,0],[300,0],[300,240],[0,240],[0,0]]); frame.primitive = "rectangle";
  engine.document.addWetStroke(frame);
  const add = (id, points) => engine.document.addWetStroke(stroke(id, points));
  return { engine, frame, stroke, add };
}

describe("persistent content reserves and Markdown document v6", () => {
  test("attach archives whole objects and metadata in one undo, survives restart, and restores once", () => {
    const { engine, add, stroke } = setup(), ink = add("ink", [[20,20],[35,30]]);
    ink.originIds = ["original"]; ink.color = { type: "custom", value: "#ff0000" };
    const nodeStroke = stroke("compiled", [[70,60],[85,75]]);
    engine.document.addNode({ id:"node", kind:"text", strokes:[nodeStroke], bbox:bboxOfStrokes([nodeStroke]),
      renderMode:"text", recognizedText:"A", recognition:{provider:"test",candidates:["A"]},
      lines:[{id:"line",strokeIds:[nodeStroke.id],bbox:nodeStroke.bbox,baseline:75}], targetNodeId:"outside", targetLineId:"other-line" });
    engine.tags.add([ink.id], "#kept"); engine.widths.set([ink.id], 60); engine.files.add([ink.id], "Target#Section");
    const links = structuredClone(engine.document.fileLinks), tags = structuredClone(engine.document.strokeTags), count = engine.history.undoCount;
    const embed = engine.embeds.attach("frame", "Source"); expect(embed).toBeTruthy();
    expect(engine.getContentStrokes().map(s=>s.id)).toEqual(["frame"]); expect(engine.reserves.all[0].nodes[0].recognition.candidates).toEqual(["A"]);
    expect(engine.history.undoCount).toBe(count+1); pruneStrokeLinks(engine.document);
    expect(engine.document.fileLinks).toEqual(links); expect(engine.document.strokeTags).toEqual(tags);
    const json = engine.serialize(); expect(JSON.parse(json).version).toBe(6);
    engine.undo(); expect(engine.reserves.all).toHaveLength(0); expect(engine.getContentStrokes().map(s=>s.id).sort()).toEqual(["compiled","frame","ink"]);
    engine.redo(); expect(engine.reserves.all).toHaveLength(1);
    const restart = new GraphiteEngine({cellSize:16,smoothingCells:0,blockingMaxGapCells:0}); restart.load(json);
    const reserve = restart.reserves.all[0]; expect(restart.getContentStrokes()).toHaveLength(1);
    expect(restart.reserves.restore(reserve.id)).toBe(true); expect(restart.reserves.restore(reserve.id)).toBe(false);
    expect(restart.embeds.all).toHaveLength(0); expect(restart.document.getNode("node").targetLineId).toBe("other-line");
    expect(restart.files.all).toEqual(links); expect(restart.tags.all).toEqual(tags); expect(restart.document.getWetStroke("ink").points[0].pressure).toBe(.7);
  });
  test("crossing fields, sparse crossing segments and thick ink stay intact without blocking independent ink", () => {
    const { engine, add, stroke } = setup(); add("inner", [[20,20],[40,40]]); add("crossing", [[-20,90],[350,90]]);
    add("thick", [[1,20],[1,40]]); engine.widths.set(["thick"], 150);
    const a = stroke("a", [[80,80],[100,100]]), b = stroke("b", [[320,100],[340,120]]);
    engine.document.addNode({id:"field",kind:"text",strokes:[a,b],bbox:bboxOfStrokes([a,b])});
    const analysis = engine.reserves.analyze("frame"); expect(analysis.count).toBe(1); expect(analysis.crossingCount).toBe(3);
    engine.embeds.attach("frame", "Source", {analysis});
    expect(engine.document.getNode("field").strokes).toHaveLength(2); expect(engine.document.getWetStroke("crossing")).toBeTruthy();
  });
  test("replacement and removal preserve reserves and annotations; orphan packages survive reload", () => {
    const {engine,add}=setup(); add("old",[[20,20],[30,30]]); engine.embeds.attach("frame","Source");
    const reserve=engine.reserves.all[0], count=engine.history.undoCount; add("annotation",[[45,45],[55,55]]);
    expect(engine.embeds.attach("frame","Source")).toBe(false); expect(engine.history.undoCount).toBe(count);
    engine.embeds.attach("frame","Other#Heading"); expect(engine.reserves.all[0]).toBe(reserve); expect(engine.document.getWetStroke("annotation")).toBeTruthy();
    engine.embeds.remove(engine.embeds.all[0].id); expect(engine.reserves.all).toHaveLength(1);
    engine.document.removeStrokes(["frame"]); const json=engine.serialize(); engine.load(json);
    expect(engine.reserves.all).toHaveLength(1); expect(engine.reserves.restore(reserve.id,{mode:"beside"})).toBe(true);
    expect(engine.document.getWetStroke("old").points[0].x).toBe(336); expect(engine.document.getWetStroke("annotation")).toBeTruthy();
  });
  test("rotated geometry and frozen review are revalidated", () => {
    const {engine,frame,add}=setup(); add("inner",[[30,30],[50,50]]);
    const analysis=engine.reserves.analyze("frame"); add("new",[[80,80],[90,90]]);
    expect(engine.embeds.attach("frame","Source",{analysis})).toBe(false); expect(engine.reserves.all).toHaveLength(0);
    const rotated=transformStroke(frame,{scale:1}); const angle=Math.PI/4;
    rotated.points=frame.points.map(p=>({...p,x:p.x*Math.cos(angle)-p.y*Math.sin(angle),y:p.x*Math.sin(angle)+p.y*Math.cos(angle)}));
    engine.document.wetStrokes=[rotated]; add("outside-aabb",[[-150,5],[-140,5]]); engine.document.rebuildIndexesAndGrid();
    expect(engine.reserves.analyze("frame").count).toBe(0);
  });
  test("nested reserves stay separate and follow frame transforms, with undo", () => {
    const {engine,add,stroke}=setup();
    const nested=stroke("nested",[[30,30],[150,30],[150,150],[30,150],[30,30]]); nested.primitive="rectangle"; engine.document.addWetStroke(nested);
    add("nested-ink",[[50,50],[60,60]]); engine.embeds.attach("nested","Nested"); engine.embeds.attach("frame","Outer");
    expect(engine.reserves.all).toHaveLength(2); expect(engine.reserves.all.flatMap(r=>r.wetStrokes).filter(s=>s.id==="nested-ink")).toHaveLength(1);
    const frame=engine.document.getWetStroke("frame"); engine.document.removeWetStroke(frame.id);
    engine.document.addNode({id:"frame-node",kind:"shape",primitive:"rectangle",strokes:[frame],bbox:frame.bbox});
    expect(engine.tools.transformFields(["frame-node"],{dx:100,dy:20,scale:2})).toBe(true);
    expect(engine.reserves.all.find(r=>r.wetStrokes.some(s=>s.id==="nested-ink")).wetStrokes[0].points[0].x).toBe(200);
    engine.undo(); expect(engine.reserves.all.find(r=>r.wetStrokes.some(s=>s.id==="nested-ink")).wetStrokes[0].points[0].x).toBe(50);
  });
  test("shared logical ownership crossing boundary stays whole, but semantic node references do not capture targets",()=>{
    const {engine,add,stroke}=setup(), inside=add("inside",[[40,40],[50,50]]), outside=add("outside",[[350,50],[360,50]]);
    inside.originIds=["shared"]; outside.originIds=["shared"];
    const s=stroke("reference",[[90,90],[100,100]]); engine.document.addNode({id:"source",kind:"drawing",strokes:[s],bbox:s.bbox,targetNodeId:"external"});
    const analysis=engine.reserves.analyze("frame"); expect(analysis.wetStrokes).toHaveLength(0); expect(analysis.nodes.map(n=>n.id)).toEqual(["source"]);
  });
  test("in-place edits and rendered text changes invalidate frozen capture; node ID collisions never overwrite data", () => {
    const { engine, add, stroke } = setup(), ink = add("inner", [[20,20],[40,40]]), analysis = engine.reserves.analyze("frame");
    ink.points[0].pressure = .2; expect(engine.reserves.valid(analysis)).toBe(false);
    const nodeStroke = stroke("compiled", [[80,80],[90,90]]); engine.document.addNode({ id: "same-node", kind: "drawing", strokes: [nodeStroke], bbox: nodeStroke.bbox });
    engine.embeds.attach("frame", "Source"); const reserve = engine.reserves.all[0], duplicate = stroke("other", [[400,400],[450,450]]);
    engine.document.addNode({ id: "same-node", kind: "drawing", strokes: [duplicate], bbox: duplicate.bbox });
    expect(engine.reserves.restore(reserve.id)).toBe(false); expect(engine.reserves.all).toHaveLength(1);
  });
  test("legacy documents upgrade and malformed reserve geometry fails without losing the live document", () => {
    const { engine, add } = setup(); add("inside", [[20,20],[40,40]]); const legacy = JSON.parse(engine.serialize()); legacy.version = 3;
    engine.load(JSON.stringify(legacy)); engine.embeds.attach("frame", "Source"); const before = engine.serialize(), corrupt = JSON.parse(before);
    corrupt.contentReserves[0].wetStrokes[0].points[0].x = null;
    expect(() => engine.load(JSON.stringify(corrupt))).toThrow("Повреждён резерв"); expect(engine.serialize()).toBe(before); expect(engine.history.undoCount).toBe(1);
    for (const damage of [data => { data.contentReserves = {}; }, data => { data.contentReserves[0].id = ""; },
      data => { data.contentReserves.push(structuredClone(data.contentReserves[0])); }, data => { data.contentReserves[0].placement.polygon[0] = null; },
      data => { delete data.contentReserves[0].wetStrokes; }, data => { data.contentReserves[0].wetStrokes = []; }]) {
      const data = JSON.parse(before); damage(data);
      expect(() => engine.load(JSON.stringify(data))).toThrow("Повреждён резерв"); expect(engine.serialize()).toBe(before);
    }
  });
  test("source and bundled workers retain suspended node/line relations without transferring archived samples", async () => {
    const { BackgroundEngine } = require("../engine/background"), { packState } = require("../engine/background-state"), path = require("path");
    for (const filename of ["../engine/worker.js", "../engine-worker.js"]) {
      const { engine, stroke } = setup(), archived = stroke("archived", [[60,60],[80,80]]), active = stroke("active", [[400,60],[420,80]]);
      engine.document.addNode({ id: "archived-node", kind: "text", strokes: [archived], bbox: archived.bbox, lines: [{ id: "archived-line", strokeIds: [archived.id], bbox: archived.bbox, baseline: 80 }], targetNodeId: "active-node", targetLineId: "active-line" });
      engine.document.addNode({ id: "active-node", kind: "drawing", strokes: [active], bbox: active.bbox, targetNodeId: "archived-node", targetLineId: "archived-line", lines: [{ id: "active-line", strokeIds: [active.id], bbox: active.bbox, baseline: 80 }] });
      engine.files.add([archived.id], "Target"); engine.embeds.attach("frame", "Source"); const reserve = engine.reserves.all[0], payload = reserve.nodes[0].strokes[0].points;
      const embed = engine.embeds.all[0]; engine.embeds.setFold(embed.id, { x: 0, y: 0, width: 180, height: 50 }, { x: -20, y: -20, width: 360, height: 280 });
      const fold = structuredClone(engine.embeds.get(embed.id).fold);
      const state = () => ({ ...engine.document.captureState(), canvas: engine.document.canvas }), packed = packState(state());
      expect(packed.strokes.some(stroke => stroke.id === archived.id)).toBe(false); expect(packed.contentReserves[0].nodes[0].strokes).toEqual([]);
      const background = new BackgroundEngine(path.resolve(__dirname, filename));
      try { engine.applyBackgroundResult(await background.run("compile", engine.options, state()), "compile"); }
      finally { background.close(); }
      expect(engine.reserves.all[0].nodes[0].strokes[0].points).toBe(payload); expect(engine.document.getNode("active-node").targetLineId).toBe("archived-line"); expect(engine.files.all).toHaveLength(1);
      expect(engine.embeds.get(embed.id).fold).toEqual(fold);
      engine.document.removeStrokes([active.id]); expect(engine.reserves.all[0].nodes[0].targetNodeId).toBeNull();
    }
  });
  test("deleting a reserve prunes suspended node and topology references atomically", () => {
    const { engine, stroke } = setup(), archived = stroke("archived", [[60,60],[80,80]]), active = stroke("active", [[400,60],[420,80]]), nested = stroke("nested-reference", [[600,60],[620,80]]);
    engine.document.addNode({ id: "archived-node", kind: "drawing", strokes: [archived], bbox: archived.bbox });
    engine.document.addNode({ id: "active-node", kind: "drawing", strokes: [active], bbox: active.bbox,
      targetNodeId: "archived-node", targetLineId: "archived-line", groupedNodeIds: ["archived-node"],
      topology: { joins: [], parts: [{ id: "active-part", strokeIds: [active.id], descriptor: { kind: "drawing", targetNodeId: "archived-node", targetLineId: "archived-line" } }] } });
    engine.document.addNode({ id: "descriptor-only", kind: "drawing", strokes: [nested], bbox: nested.bbox,
      topology: { joins: [], parts: [{ id: "nested-part", strokeIds: [nested.id], descriptor: { kind: "drawing", targetNodeId: "archived-node" } }] } });
    engine.embeds.attach("frame", "Source"); const before = engine.serialize(), reserve = engine.reserves.all[0];
    expect(engine.document.getNode("active-node").targetNodeId).toBe("archived-node"); engine.reserves.delete(reserve.id);
    const node = engine.document.getNode("active-node"); expect(node.targetNodeId).toBeNull(); expect(node.targetLineId).toBeNull(); expect(node.groupedNodeIds).toEqual([]);
    expect(node.topology.parts[0].descriptor.targetNodeId).toBeNull(); engine.undo(); expect(JSON.parse(engine.serialize())).toEqual(JSON.parse(before));
    engine.redo(); expect(engine.document.getNode("active-node").topology.parts[0].descriptor.targetNodeId).toBeNull();
    expect(engine.document.getNode("descriptor-only").topology.parts[0].descriptor.targetNodeId).toBeNull();
  });
});

describe("upright Markdown geometry", () => {
  const { markdownLayout, uprightMarkdownBox } = require("../engine/markdown-geometry"), { contains } = require("../engine/flashcard-geometry");
  test("all starting corners and winding directions produce the same upright box at every rotation", () => {
    const original = [{ x: -150, y: -100 }, { x: 150, y: -100 }, { x: 150, y: 100 }, { x: -150, y: 100 }];
    for (const angle of [0, .2, Math.PI / 4, Math.PI / 2, 2, Math.PI, 4.5]) {
      const polygon = original.map(p => ({ x: 400 + p.x * Math.cos(angle) - p.y * Math.sin(angle), y: 400 + p.x * Math.sin(angle) + p.y * Math.cos(angle) }));
      const reference = uprightMarkdownBox(polygon, { width: 300, height: 200 }), layout = markdownLayout(polygon);
      for (let start = 0; start < 4; start++) for (const direction of [-1, 1]) {
        const ordered = polygon.map((_, i) => polygon[(start + i * direction + 4) % 4]), next = markdownLayout(ordered);
        expect(next.width).toBeCloseTo(layout.width, 8); expect(next.height).toBeCloseTo(layout.height, 8);
        const box = uprightMarkdownBox(ordered, { width: 300, height: 200 });
        for (const key of ["x", "y", "width", "height", "scale"]) expect(box[key]).toBeCloseTo(reference[key], 8);
        expect(box.scale).toBeGreaterThan(0);
        for (const x of [box.x + 1e-6, box.x + box.width - 1e-6]) for (const y of [box.y + 1e-6, box.y + box.height - 1e-6]) expect(contains({ x, y }, polygon)).toBe(true);
      }
    }
  });
  test("top-to-bottom frame capture stores horizontal width independently of pen traversal", () => {
    const { engine, frame } = setup(); frame.points = [frame.points[0], frame.points[3], frame.points[2], frame.points[1], frame.points[0]];
    expect(engine.embeds.attach(frame.id, "Source").layout).toEqual({ width: 300, height: 240 });
  });
});

describe("collapsible Markdown geometry and document state", () => {
  const { rectOf, rectPolygon, absoluteRect, containsRect, resizeFoldRect, fitExpandedRect } = require("../engine/markdown-fold");
  const { rectanglePolygon } = require("../engine/flashcard-geometry");
  const collapsed = { x: 120, y: 80, width: 180, height: 52 }, expanded = { x: 60, y: 40, width: 500, height: 380 };
  test("conversion, reconfiguration and reversal are atomic and survive serialization and Undo", () => {
    const { engine, frame, add } = setup(); frame.length = 1080; add("archived", [[30,30],[50,50]]); const embed = engine.embeds.attach(frame.id, "Source");
    const original = structuredClone(engine.embeds.owner(embed)), reserves = structuredClone(engine.reserves.all), count = engine.history.undoCount;
    expect(engine.embeds.setFold(embed.id, collapsed, expanded)).toBeTruthy(); expect(engine.history.undoCount).toBe(count + 1);
    const folded = engine.embeds.get(embed.id), owner = engine.embeds.owner(folded);
    expect(rectOf(rectanglePolygon(owner))).toEqual(collapsed); expect(absoluteRect(folded.fold.expanded, collapsed)).toEqual(expanded);
    expect(engine.reserves.all).toEqual(reserves); expect(folded.layout).toEqual(embed.layout);
    const json = engine.serialize(), restarted = new GraphiteEngine(); restarted.load(json);
    expect(restarted.embeds.get(embed.id).fold).toEqual(folded.fold);
    engine.undo(); expect(engine.embeds.get(embed.id).fold).toBeUndefined(); expect(engine.embeds.owner(engine.embeds.get(embed.id))).toEqual(original);
    engine.redo(); expect(engine.embeds.get(embed.id).fold).toEqual(folded.fold);
    expect(engine.embeds.setFold(embed.id, { x: 200, y: 150, width: 210, height: 70 }, { x: 100, y: 100, width: 600, height: 450 })).toBeTruthy();
    expect(engine.embeds.unfold(embed.id)).toBeTruthy(); expect(engine.embeds.get(embed.id).fold).toBeUndefined();
    const restored = engine.embeds.owner(engine.embeds.get(embed.id));
    restored.points.forEach((point, i) => { expect(point.x).toBeCloseTo(original.points[i].x, 8); expect(point.y).toBeCloseTo(original.points[i].y, 8); expect(point.pressure).toBe(original.points[i].pressure); });
    expect(restored.id).toBe(original.id); expect(engine.reserves.all).toEqual(reserves);
    expect(restored.length).toBeCloseTo(original.length, 8);
    engine.undo(); expect(engine.embeds.get(embed.id).fold).toBeTruthy();
  });
  test("invalid bounds and repeated confirmation do not mutate the drawing or history", () => {
    const { engine, frame } = setup(), embed = engine.embeds.attach(frame.id, "Source"), before = engine.serialize(), count = engine.history.undoCount;
    for (const [a,b] of [[{ ...collapsed, width: 0 }, expanded], [collapsed, { ...expanded, x: 200 }], [collapsed, { ...expanded, height: NaN }]])
      expect(engine.embeds.setFold(embed.id, a, b)).toBe(false);
    expect(engine.serialize()).toBe(before); expect(engine.history.undoCount).toBe(count);
    engine.embeds.setFold(embed.id, collapsed, expanded); const saved = engine.serialize();
    expect(engine.embeds.setFold(embed.id, collapsed, expanded)).toBe(false); expect(engine.serialize()).toBe(saved); expect(engine.history.undoCount).toBe(count + 1);
    expect(engine.embeds.unfold("missing")).toBe(false);
  });
  test("every side/corner resizes independently and expanded movement and shrinking always retain the collapsed anchor", () => {
    for (const handle of ["n", "ne", "e", "se", "s", "sw", "w", "nw", "move"]) for (const dx of [-1000, 13, 1000]) for (const dy of [-1000, 27, 1000]) {
      const r = resizeFoldRect(expanded, handle, dx, dy, collapsed);
      expect(containsRect(r, collapsed)).toBe(true); expect(r.width).toBeGreaterThanOrEqual(64); expect(r.height).toBeGreaterThanOrEqual(28);
    }
    expect(resizeFoldRect(collapsed, "e", 40, 200)).toEqual({ ...collapsed, width: collapsed.width + 40 });
    expect(resizeFoldRect(collapsed, "s", 200, 30)).toEqual({ ...collapsed, height: collapsed.height + 30 });
    expect(resizeFoldRect(collapsed, "se", 40, 30)).toEqual({ ...collapsed, width: collapsed.width + 40, height: collapsed.height + 30 });
    const moved = fitExpandedRect(expanded, { ...collapsed, x: 1800, y: -600 });
    expect(containsRect(moved, { ...collapsed, x: 1800, y: -600 })).toBe(true);
    expect([moved.width, moved.height]).toEqual([expanded.width, expanded.height]);
  });
  test("rotated source geometry, annotations and metadata remain reversible after source replacement and compilation", () => {
    const { engine, frame } = setup(); frame.points = frame.points.map(p => ({ ...p, x: p.x * Math.cos(.4) - p.y * Math.sin(.4), y: p.x * Math.sin(.4) + p.y * Math.cos(.4) }));
    frame.bbox = require("../engine/geometry").computeBBox(frame.points);
    engine.files.add([frame.id], "Target"); engine.tags.add([frame.id], "#frame");
    const original = structuredClone(frame), embed = engine.embeds.attach(frame.id, "Source"), tags = structuredClone(engine.tags.all), links = structuredClone(engine.files.all);
    engine.embeds.setFold(embed.id, collapsed, expanded); engine.embeds.attach(frame.id, "Other#Heading");
    engine.compileWetStrokes(); expect(engine.embeds.get(embed.id).fold).toBeTruthy(); expect(engine.tags.all).toEqual(tags); expect(engine.files.all).toEqual(links);
    engine.embeds.unfold(embed.id); const restored = engine.embeds.owner(engine.embeds.get(embed.id));
    restored.points.forEach((p,i) => { expect(p.x).toBeCloseTo(original.points[i].x, 8); expect(p.y).toBeCloseTo(original.points[i].y, 8); });
    expect(engine.embeds.get(embed.id).target.linkText).toBe("Other#Heading");
  });
  test("a transformed compiled owner carries both geometries and restores the original frame relative to its new position", () => {
    const { engine, frame } = setup(); frame.length = 1080;
    const embed = engine.embeds.attach(frame.id, "Source"); engine.embeds.setFold(embed.id, collapsed, expanded);
    const owner = engine.embeds.owner(engine.embeds.get(embed.id)); engine.document.wetStrokes = [];
    engine.document.addNode({ id: "frame-node", kind: "shape", primitive: "rectangle", strokes: [owner], bbox: owner.bbox });
    engine.tools.transformFields(["frame-node"], { dx: 50, dy: 30, scale: 2 });
    const next = engine.embeds.get(embed.id), anchor = rectOf(rectanglePolygon(engine.embeds.owner(next)));
    expect(absoluteRect(next.fold.expanded, anchor)).toEqual({ x: 170, y: 110, width: 1000, height: 760 });
    engine.embeds.unfold(embed.id); const restored = engine.embeds.owner(engine.embeds.get(embed.id));
    expect(restored.bbox).toEqual({ minX: 50, minY: 30, maxX: 650, maxY: 510 });
    expect(restored.length).toBeCloseTo(frame.length * 2, 8);
    expect(rectPolygon(anchor)).toHaveLength(4);
  });
});

describe("Markdown source resolver", () => {
  const { MarkdownResolver, outline, selectContent } = require("../src/markdown-embeds/resolver");
  function vault(sources) {
    const files = Object.fromEntries(Object.keys(sources).map(path => [path, { path, extension: path.split(".").at(-1), stat: { size: sources[path].length, mtime: 1 } }]));
    const app = { vault: { getAbstractFileByPath: path => files[path], cachedRead: async file => sources[file.path] },
      metadataCache: { getFileCache: () => ({}), getFirstLinkpathDest: (link, source) => files[link] || files[require("path").posix.join(require("path").posix.dirname(source), link)] || files[link + ".md"] } };
    return { resolver: new MarkdownResolver(app), app, files };
  }
  test("whole notes are not tooltip-truncated; sections include nested headings and stop at siblings", async () => {
    const text = "# One\n" + "a".repeat(4000) + "\n## Child\nchild\n# Two\nsecond", { resolver } = vault({ "Source.md": text });
    const whole = await resolver.resolve("Source", "Drawing.gph"); expect(whole.text).toBe(text);
    const section = await resolver.resolve("Source#One", "Drawing.gph"); expect(section.text).toContain("## Child\nchild"); expect(section.text).not.toContain("# Two"); expect(section.target.locator.line).toBe(0);
    expect(() => selectContent(text, {}, { kind: "heading", heading: "Missing" })).toThrow("не найден");
  });
  test("duplicate sections require ancestry and exact duplicated position, even when one duplicate disappears", () => {
    const text = "# Parent\n## Same\nfirst\n## Same\nsecond\n# Other\n## Same\nother", headings = outline(text), locator = headings[2].locator;
    expect(selectContent(text, {}, locator).text).toBe("## Same\nsecond");
    expect(() => selectContent(text.replace("## Same\nsecond\n", ""), {}, locator)).toThrow("неоднозначен");
    expect(() => selectContent(text, {}, { kind: "heading", heading: "Same" })).toThrow("неоднозначен");
    expect(selectContent(text, {}, headings[4].locator).text).toBe("## Same\nother");
  });
  test("fallback outline excludes fenced code and frontmatter; cached block positions remain exact", () => {
    const text = "---\n# metadata\n---\n# Real\n```md\n# Code\n```\nBlock ^id\n# Next";
    expect(outline(text).map(item => item.heading)).toEqual(["Real", "Next"]);
    const start = text.indexOf("Block"), end = text.indexOf("\n# Next");
    expect(selectContent(text, { blocks: { id: { position: { start: { offset: start, line: 7 }, end: { offset: end, line: 7 } } } } }, { kind: "block", id: "id" }).text).toBe("Block");
    expect(() => selectContent(text, {}, { kind: "block", id: "missing" })).toThrow("Блок не найден");
    const stale = { headings: [{ heading: "Real", level: 1, position: { start: { line: 3 } } }] };
    expect(() => selectContent(text.replace("# Real", "# Renamed"), stale, { kind: "heading", heading: "Real" })).toThrow("Раздел не найден");
    expect(() => selectContent("Moved\n" + text, { blocks: { id: { position: { start: { offset: start, line: 7 }, end: { offset: end, line: 7 } } } } }, { kind: "block", id: "id" })).toThrow("Блок не найден");
  });
  test("nested wiki and Markdown embeds have bounded cycles, source-relative resources and literal code", async () => {
    const { resolver } = vault({ "Source.md": "![[Folder/Nested.md]]\n`![[Source]]`\n![](Drawing.gph)\n```md\n![[Source]]", "Folder/Nested.md": "Nested ![](../Source.md) ![image](image.png)\n`![literal](image.png)`\n    ![[Source]]", "Folder/image.png": "image", "Drawing.gph": "{}" });
    const result = await resolver.resolve("Source", "Drawing.gph"); expect(result.renderText).toContain("Nested"); expect(result.renderText).toContain("Вложение ограничено: [[Source.md]]");
    expect(result.renderText).toContain("Folder/image.png"); expect(result.renderText).toContain("`![[Source]]`"); expect(result.renderText).not.toContain("![](Drawing.gph)");
    expect(result.renderText).toContain("`![literal](image.png)`"); expect(result.renderText).toContain("    ![[Source]]"); expect(result.renderText).toContain("```md\n![[Source]]");
  });
  test("nested missing resources normalize parent and current segments without desktop path APIs", async () => {
    const { resolver } = vault({ "Source.md": "![[Folder/Sub/Nested.md]]",
      "Folder/Sub/Nested.md": "![up](../missing.png) ![same](./missing.png) ![top](../../missing.png) [note](../Missing.md#section)" });
    const result = await resolver.resolve("Source", "Drawing.gph");
    expect(result.renderText).toContain("![up](Folder/missing.png)");
    expect(result.renderText).toContain("![same](Folder/Sub/missing.png)");
    expect(result.renderText).toContain("![top](missing.png)");
    expect(result.renderText).toContain("[note](Folder/Missing.md#section)");
  });
  test("rename during asynchronous reading and render budgets produce explicit errors", async () => {
    const { resolver, app, files } = vault({ "Source.md": "body" }); app.vault.cachedRead = async () => { files["Source.md"].path = "Renamed.md"; return "body"; };
    await expect(resolver.resolve("Source", "Drawing.gph")).rejects.toThrow("Источник изменился");
    const huge = vault({ "Huge.md": "a".repeat(130000) }); await expect(huge.resolver.resolve("Huge", "Drawing.gph")).rejects.toThrow("слишком велик");
  });
});

describe("Markdown source filename header", () => {
  const { SourceTitle } = require("../src/markdown-embeds/source-title");
  function header(result = { file: { basename: "Заметка" }, path: "Notes/Заметка.md" }, ResizeObserver) {
    const doc = { defaultView: { ResizeObserver }, createElementNS: () => ({
      attributes: {}, children: [], width: 0,
      setAttribute(name, value) { this.attributes[name] = value; },
      append(...children) { this.children.push(...children); },
      getBoundingClientRect() { return { width: this.width }; }
    }) };
    return new SourceTitle(doc, result);
  }
  test("extension requires a measured complete fit, including fractional-width boundaries", () => {
    const title = header(); title.measure.width = 134.625;
    title.refresh(); expect(title.text.textContent).toBe("Заметка");
    for (const width of [200, 134.625, 134.624, 110, 40]) {
      title.element.width = width; title.refresh();
      expect(title.text.textContent).toBe(width >= 134.625 ? "Заметка.md" : "Заметка");
    }
    title.element.width = 200; title.measure.width = 0; title.refresh();
    expect(title.text.textContent).toBe("Заметка");
  });
  test("resize and font metric changes refresh the name, and destruction disconnects observation", () => {
    let observer;
    const title = header(undefined, class {
      constructor(callback) { observer = this; this.callback = callback; this.targets = []; }
      observe(target) { this.targets.push(target); }
      disconnect() { this.disconnected = true; }
    });
    expect(observer.targets).toEqual([title.element, title.measure]);
    title.element.width = 150; title.measure.width = 130; observer.callback();
    expect(title.text.textContent).toBe("Заметка.md");
    title.element.width = 120; observer.callback(); expect(title.text.textContent).toBe("Заметка");
    title.element.width = 150; observer.callback(); expect(title.text.textContent).toBe("Заметка.md");
    title.measure.width = 160; observer.callback(); expect(title.text.textContent).toBe("Заметка");
    title.destroy(); expect(observer.disconnected).toBe(true);
  });
  test("path fallback keeps Unicode and markup literal without a resize observer", () => {
    const title = header({ path: "Notes\\<Заметка & имя>.MD" });
    title.element.width = 300; title.measure.width = 180; title.refresh();
    expect(title.text.textContent).toBe("<Заметка & имя>.md");
    expect(title.element.title).toBeFalsy();
    expect(title.element.attributes["aria-description"]).toBe("Notes\\<Заметка & имя>.MD");
    expect(title.element.attributes["aria-label"]).toBe("Файл: <Заметка & имя>.md");
    expect(title.measure.attributes["aria-hidden"]).toBe("true");
    expect(() => title.destroy()).not.toThrow();
  });
});
