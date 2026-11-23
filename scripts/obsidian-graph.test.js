const { test, expect } = require("bun:test");
const { buildGraph, localGraph, removeOrphans } = require("../src/obsidian-graph/graph-data");
const { NodeDecorator } = require("../src/obsidian-graph/node-decorator");
const { NativeGraphAdapter } = require("../src/obsidian-graph/native-graph-adapter");
const { GraphCompatibility } = require("../src/obsidian-graph/compatibility");
function cache() {
  const paths = ["Source.md", "Drawing.gph", "Other.graphite", "Target.md", "Attachment.pdf", "Orphan.gph"];
  return { vault: { getFiles: () => paths.map(path => ({ path })), getAbstractFileByPath: () => ({ stat: { ctime: 1, mtime: 1 } }) },
    getCachedFiles: () => paths, isUserIgnored: () => false, getTags: () => ({ "#tag": 1 }), getCache: () => ({}),
    resolvedLinks: { "Source.md": { "Drawing.gph": 1 }, "Drawing.gph": { "Target.md": 2, "Other.graphite": 1, "Attachment.pdf": 1 } },
    unresolvedLinks: { "Other.graphite": { Missing: 1 } } };
}
test("drawing classification precedes local depth and orphan filtering with one node per real path", () => {
  const options = { showAttachments: false, showOrphans: false }, data = buildGraph(cache(), options);
  removeOrphans(data);expect(Object.keys(data.nodes).sort()).toEqual(["Drawing.gph", "Missing", "Other.graphite", "Source.md", "Target.md"]);
  expect(data.nodes["Drawing.gph"].type).toBe("");expect(data.nodes["Attachment.pdf"]).toBeUndefined();
  const local = localGraph(data, { localFile: "Source.md", localJumps: 2, localForelinks: true, localBacklinks: false });
  expect(Object.keys(local.nodes).sort()).toEqual(["Drawing.gph", "Other.graphite", "Source.md", "Target.md"]);
});
test("search exclusions, group color and unresolved visibility survive graph assembly", () => {
  const color = { rgb: 12345, a: 1 }, data = buildGraph(cache(), { showOrphans: true, hideUnresolved: true }, path => path === "Other.graphite" ? false : path === "Drawing.gph" ? color : true);
  expect(data.nodes["Drawing.gph"].color).toBe(color);expect(data.nodes.Missing).toBeUndefined();expect(data.nodes["Other.graphite"]).toBeUndefined();
  expect(data.nodes["Drawing.gph"].links["Other.graphite"]).toBeUndefined();
  expect(localGraph(data, { localFile: "Drawing.gph", localJumps: 1, localForelinks: true }).nodes["Drawing.gph"].color).toBe(color);
});
test("decorator keeps native identity and weight, updates theme background color and releases filtered nodes", () => {
  const decorator = new NodeDecorator(), node = { id: "Drawing.gph", weight: 41, initGraphics() {}, render() {}, clearGraphics() {} };
  const render = node.render;decorator.reconcile([node]);expect(node.render).not.toBe(render);expect(node.weight).toBe(41);
  const graphic = { tint: 0, destroy() {} };decorator.nodes.get(node).graphic = graphic;
  decorator.setColor(0x282828);expect(graphic.tint).toBe(0x282828);decorator.setColor(0xfafafa);expect(graphic.tint).toBe(0xfafafa);
  decorator.reconcile([]);expect(node.render).toBe(render);expect(decorator.nodes.size).toBe(0);decorator.close();
});
test("destroyed graph renderers release native wrappers immediately", () => {
  const adapter = new NativeGraphAdapter({}, {}, null);adapter.render = () => 0;
  const engine = { render() {}, setQuery() {}, options: {} }, original = engine.render;
  const renderer = { setData() {}, destroy() { return "destroyed"; }, nodes: [] }, destroy = renderer.destroy;
  adapter.attach({ dataEngine: engine, renderer });expect(engine.render).not.toBe(original);
  expect(renderer.destroy()).toBe("destroyed");expect(engine.render).toBe(original);expect(renderer.destroy).toBe(destroy);
  expect(adapter.engines.size).toBe(0);expect(adapter.restore).toEqual([]);adapter.close();
});
test("legacy Breadcrumbs loading sees its Markdown-only count while per-file links remain intact", async () => {
  const links = { "Source.md": { "Drawing.gph": 1 }, "Drawing.gph": { "Source.md": 1 } };
  let finish;
  const app = { metadataCache: { resolvedLinks: links }, plugins: { manifests: { breadcrumbs: { version: "3.6.11" } },
    loadPlugin: async () => { expect(Object.keys(app.metadataCache.resolvedLinks)).toEqual(["Source.md"]);
      expect(app.metadataCache.resolvedLinks["Drawing.gph"]).toBe(links["Drawing.gph"]);
      app.metadataCache.resolvedLinks["Other.graphite"] = {};await new Promise(resolve => { finish = resolve; });throw new Error("loader failed"); } } };
  const original = app.plugins.loadPlugin, compatibility = new GraphCompatibility(app).start();
  const loading = app.plugins.loadPlugin("breadcrumbs");finish();await expect(loading).rejects.toThrow("loader failed");
  expect(app.metadataCache.resolvedLinks).toBe(links);expect(Object.keys(links)).toHaveLength(3);
  compatibility.close();expect(app.plugins.loadPlugin).toBe(original);
});
