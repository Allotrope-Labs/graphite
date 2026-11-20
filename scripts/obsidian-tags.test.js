const { test, expect } = require("bun:test");
const { tagProjection, normalizeTag, VaultTagIndex } = require("../src/obsidian-tags/vault-index");
const { NativeTagBridge } = require("../src/obsidian-tags/native-bridge");

test("tag projection deduplicates Unicode tags and supplies UTF-16 native search positions", () => {
  const projection = tagProjection({ wetStrokes: [{id:"a"}], strokeTags: [{ id: "group", strokeIds: ["a"], tags: ["#Работа/😀", "#РАБОТА/😀", "#two", "#123", "#bad tag"] }] });
  expect(projection.text).toBe("#Работа/😀\n#two");
  for (const entry of projection.cache.tags) expect(projection.text.slice(entry.position.start.offset, entry.position.end.offset)).toBe(entry.tag);
  expect(normalizeTag("123")).toBeNull(); expect(normalizeTag("😀")).toBe("#😀");
  expect(normalizeTag("123/456")).toBe("#123/456"); expect(normalizeTag("a\u200bz")).toBeNull();
  expect(normalizeTag("a§z")).toBe("#a§z");
  expect(tagProjection({wetStrokes:[],strokeTags:[{id:"gone",strokeIds:["a"],tags:["#ghost"]}]}).text).toBe("");
  expect(tagProjection("invalid JSON").cache).toEqual({});
});

test("Vault index rejects stale reads, indexes closed files, and releases event handlers", async () => {
  const file = { path: "closed.gph", extension: "gph" }, events = new Map(), pending = [], changes = [];
  const app = { vault: { on: (key, fn) => { events.set(key, fn); return key; }, offref: key => events.delete(key),
    getFiles: () => [file], getAbstractFileByPath: path => path === file.path ? file : null,
    cachedRead: () => new Promise(resolve => pending.push(resolve)) } };
  const raw = tag => JSON.stringify({ wetStrokes:[{id:"a"}], strokeTags: [{ id:"group", strokeIds: ["a"], tags: [tag] }] });
  const index = new VaultTagIndex(app, (f, entry) => changes.push(entry?.text));
  const start = index.start(), newer = index.read(file);
  pending[1](raw("#new")); await newer; pending[0](raw("#old")); await start;
  expect(index.get(file.path).text).toBe("#new"); expect(changes).toEqual(["#new"]);
  const last = index.read(file); events.get("delete")(file); pending[2](raw("#resurrect")); await last;
  expect(index.get(file.path)).toBeUndefined(); index.close(); expect(events.size).toBe(0);
});

test("native bridge scopes matcher inputs, keeps real result files and restores hooks", () => {
  const real = { path: "note.gph", name: "note.gph", extension: "gph" }, markdown = { path: "md.md", extension: "md" };
  const entry = tagProjection({ wetStrokes:[{id:"a"}], strokeTags: [{ id:"group", strokeIds: ["a"], tags: ["#work"] }] });
  const cache = { getCache: () => ({ original: true }), getFileCache: () => ({ original: true }),
    iterateFileCache: cb => cb("md.md", {}), isUserIgnored: () => false, trigger() {} };
  const index = { entries: new Map([[real.path, entry]]), get(path) { return this.entries.get(path); } };
  let output;
  class Query { constructor(app) { this.app = app; } _match() {} match(file, text) { return { file, text, cache: this.app.metadataCache.getFileCache(file) }; } }
  const view = { startSearch() { this.searchQuery = new Query(app); }, dom: { addResult: (...args) => { output = args; } } };
  const app = { metadataCache: cache, viewRegistry: { viewByType: { search: () => view } }, workspace: {
    getLeavesOfType: () => [{ view }], on: () => ({}), offref() {} } };
  const original = Query.prototype.match, bridge = new NativeTagBridge(app, index);
  bridge.start(); view.startSearch(); const result = view.searchQuery.match(real, "JSON");
  expect(real.extension).toBe("gph"); expect(result.file.path).toBe(real.path); expect(result.text).toBe("#work"); expect(result.cache).toEqual(entry.cache);
  view.dom.addResult(real, {}, "JSON"); expect(output[0]).toBe(real); expect(output[2]).toBe("#work");
  expect(view.searchQuery.match(markdown, "markdown").text).toBe("markdown");
  bridge.close(); expect(Query.prototype.match).toBe(original); expect(cache.getCache(real.path)).toEqual({ original: true });
});

test("native tag pane gets one finished event after an index batch and no delayed event after unload", async () => {
  const events = [], app = { metadataCache:{trigger:(...args)=>events.push(args)}, workspace:{getLeavesOfType:()=>[]} };
  const bridge = new NativeTagBridge(app, {});
  bridge.changed({path:"a.gph"},{text:"#one",cache:{}}); bridge.changed({path:"b.gph"},{text:"#two",cache:{}});
  await new Promise(resolve=>setTimeout(resolve,70));
  expect(events.filter(([name])=>name==="finished")).toHaveLength(1);
  bridge.changed({path:"c.gph"},null);bridge.close();const count=events.length;
  await new Promise(resolve=>setTimeout(resolve,70));expect(events.length).toBe(count);
});
