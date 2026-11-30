const { test, expect } = require("bun:test");
const { tagProjection, VaultTagIndex } = require("../src/obsidian-tags/vault-index");
const { updateJSON, ReferenceUpdater } = require("../src/obsidian-files/reference-updater");
const { GraphiteEngine } = require("../engine");
const { createStroke } = require("../engine/geometry");
const { staticPreview } = require("../src/obsidian-files/static-preview");
const { BacklinksAdapter } = require("../src/obsidian-files/backlinks-adapter");
const { markdownSnippet } = require("../src/stroke-links/preview");
const raw = linkText => ({ format: "graphite", version: 3, wetStrokes: [{ id: "ink" }], nodes: [],
  fileLinks: [{ id: "group", sourceStrokeIds: ["ink"], targets: [{ id: "target", linkText, alias: "Label" }] }], unknown: { untouched: true } });

test("metadata references carry stable semantic IDs and valid UTF-16 projection positions", () => {
  const projection = tagProjection(raw("Папка/😀#Section")), reference = projection.cache.links[0];
  expect(reference.graphite).toMatchObject({ groupId: "group", targetId: "target" });
  expect(projection.text.slice(reference.position.start.offset, reference.position.end.offset)).toBe(reference.original);
  expect(tagProjection({ ...raw("Target"), wetStrokes: [] }).cache.links).toBeUndefined();
  expect(tagProjection({ ...raw("Target"), version: 99 }).valid).toBe(false);
});
test("closed-file updates preserve arbitrary JSON fields, aliases, ink and unrelated targets", () => {
  const data = raw("Old#Heading");data.fileLinks[0].targets.push({ id: "other", linkText: "Other" });
  const changed = JSON.parse(updateJSON(JSON.stringify(data), [{ groupId: "group", targetId: "target", oldLink: "Old#Heading", linkText: "New#Heading" }]));
  expect(changed).toEqual({ ...data, fileLinks: [{ ...data.fileLinks[0], targets: [{ id: "target", linkText: "New#Heading", alias: "Label" }, data.fileLinks[0].targets[1]] }] });
  const original = JSON.stringify(data);expect(updateJSON(original, [{ groupId: "group", targetId: "target", oldLink: "stale", linkText: "Bad" }])).toBe(original);
  for (const invalid of ["broken JSON", "null", "[]", JSON.stringify({ ...data, version: 99 })]) expect(() => updateJSON(invalid, [])).toThrow();
});
test("link-only changes and source ownership changes invalidate the shared metadata index", async () => {
  const file = { path: "Drawing.gph", extension: "gph" }, changes = [];let data = raw("Old");
  const app = { vault: { cachedRead: async () => JSON.stringify(data), getAbstractFileByPath: () => file } };
  const index = new VaultTagIndex(app, (_, entry) => changes.push(entry));
  await index.read(file);data.fileLinks[0].targets[0].linkText = "New";await index.read(file);
  data.fileLinks[0].id = "new-group";await index.read(file);await index.read(file);
  expect(changes).toHaveLength(3);
});
test("open rename invalidates background work, waits for save, and rebases split undo groups", async () => {
  const engine = new GraphiteEngine({ symbols: { enabled: false } });
  for (const id of ["a", "b"]) engine.document.addWetStroke(createStroke([{ x: 0, y: 0 }, { x: 20, y: 10 }], { id }));
  engine.files.add(["a", "b"], "Old");engine.files.add(["a"], "Other");
  const row = engine.files.selection(["a"])[0], group = engine.files.all.find(group => group.sourceStrokeIds.includes("a"));
  const file = { path: "Drawing.gph", extension: "gph" }, calls = [];
  const view = { file, engine, savePromise: Promise.resolve(), cancelPreviewWork: () => calls.push("cancel"), toolHost: { deactivate() {} },
    markDirty: () => calls.push("dirty"), renderAll() {}, saveNow: async () => calls.push("save") };
  const updater = new ReferenceUpdater({}, { read: async () => calls.push("read") }, () => [view]);
  await updater.applyUpdates(file, [{ reference: { link: "Old", graphite: { groupId: group.id, targetId: row.id } }, change: "[[New]]" }]);
  expect(calls).toEqual(["cancel", "dirty", "save", "read"]);
  engine.undo();expect(engine.files.selection(["a", "b"])[0].linkText).toBe("New");engine.redo();
  expect(engine.files.selection(["a"])[0].linkText).toBe("New");
});
test("native rename enumerates history-only references without exposing them as live backlinks", async () => {
  const engine = new GraphiteEngine({ symbols: { enabled: false } });
  engine.document.addWetStroke(createStroke([{ x: 0, y: 0 }, { x: 20, y: 10 }], { id: "a" }));
  engine.files.add(["a"], "[[Old#Heading|Label]]");
  const original = tagProjection(engine.document).cache.links[0];
  engine.files.remove(["a"], engine.files.selection(["a"])[0]);
  const file = { path: "Drawing.gph", extension: "gph" }, closed = { path: "Closed.graphite", extension: "graphite" };
  const stale = { ...tagProjection(raw("Stale")), file, path: file.path };
  const index = { entries: new Map([[file.path, stale], [closed.path, { ...tagProjection(raw("Closed")), file: closed, path: closed.path }]]),
    get: () => tagProjection(engine.document), read: async () => {} };
  const destination = { path: "Old.md" };
  const app = { metadataCache: { linkUpdaters: {}, getLinkpathDest: () => [destination] },
    fileManager: { runAsyncLinkUpdate: operation => operation([]) }, vault: { on() {}, getAbstractFileByPath: path => path === file.path ? file : closed } };
  const view = { file, engine, cancelPreviewWork() {}, markDirty() {}, renderAll() {}, saveNow: async () => {} };
  const updater = new ReferenceUpdater(app, index, () => [view]);updater.start();
  const refs = [], live = [], other = [];
  app.metadataCache.linkUpdaters.gph.iterateReferences((path, reference) => refs.push({ path, reference }));
  app.metadataCache.linkUpdaters.gph.iterateReferencesForFile(file.path, ref => live.push(ref));
  app.metadataCache.linkUpdaters.graphite.iterateReferences((path, reference) => other.push({ path, reference }));
  expect(refs).toEqual([]);expect(live).toEqual([]);
  expect(other.map(item => item.path)).toEqual([closed.path]);
  const captured = await app.fileManager.runAsyncLinkUpdate(references => references);
  const historical = captured.filter(item => item.sourceFile === file);
  expect(historical).toEqual([{ sourceFile: file, reference: original, resolvedFile: destination, resolvedPaths: [destination.path] }]);
  await updater.applyUpdates(file, [{ reference: historical[0].reference, change: "[[New#Heading]]" }]);
  expect(engine.files.all).toEqual([]);expect(engine.history.undoCount).toBe(2);
  engine.undo();expect(engine.files.selection(["a"])[0]).toMatchObject({ linkText: "New#Heading", alias: "Label" });
  engine.redo();expect(engine.files.all).toEqual([]);
});
test("heading and block renames rebase references held only in redo snapshots", async () => {
  for (const [oldPath, newPath] of [["Heading", "New Heading"], ["^block", "^renamed"]]) {
    const engine = new GraphiteEngine({ symbols: { enabled: false } });
    engine.document.addWetStroke(createStroke([{ x: 0, y: 0 }, { x: 20, y: 10 }], { id: "a" }));
    engine.files.add(["a"], `[[Target#${oldPath}|Label]]`);engine.undo();
    const file = { path: "Drawing.gph", extension: "gph" }, target = { path: "Target.md" };
    const view = { file, engine, cancelPreviewWork() {}, markDirty() {}, renderAll() {}, saveNow: async () => {} };
    const updater = new ReferenceUpdater({ metadataCache: { getFirstLinkpathDest: () => target },
      vault: { getAbstractFileByPath: path => path === file.path ? file : null } },
      { entries: new Map(), read: async () => {} }, () => [view]);
    await updater.renameSubpath(target, `#${oldPath}`, `#${newPath}`);
    expect(engine.files.all).toEqual([]);engine.redo();
    expect(engine.files.selection(["a"])[0]).toMatchObject({ linkText: `Target#${newPath}`, alias: "Label" });
    engine.undo();engine.redo();expect(engine.files.selection(["a"])[0].linkText).toBe(`Target#${newPath}`);
  }
});
test("a failed load preserves the previous live document and history", () => {
  const engine = new GraphiteEngine();engine.document.addWetStroke(createStroke([{ x: 0, y: 0 }], { id: "a" }));engine.files.add(["a"], "Target");
  const before = engine.serialize();expect(() => engine.load("{broken")).toThrow();
  expect(engine.serialize()).toBe(before);expect(engine.history.undoCount).toBe(1);
});
test("v4 projects active and reserved embeds without indexing Markdown body links, and closed rename keeps locators", () => {
  const frame = { id: "frame" }, archived = { id: "inner" }, target = { linkText: "Old#Child", locator: { kind: "heading", heading: "Child", ancestry: ["Parent"], line: 5, occurrence: 0, duplicates: 1 } };
  const data = { format: "graphite", version: 4, wetStrokes: [frame], nodes: [],
    contentReserves: [{ id: "reserve", wetStrokes: [archived], nodes: [] }],
    markdownEmbeds: [{ id: "active", ownerStrokeIds: ["frame"], target }, { id: "reserved", ownerStrokeIds: ["inner"], target: { linkText: "Old#^block", locator: { kind: "block", id: "block" } } }] };
  const refs = tagProjection(data).cache.links; expect(refs).toHaveLength(2); expect(refs[0].original).toBe("![[Old#Child]]"); expect(refs[1].graphite.reserveId).toBe("reserve");
  const renamed = JSON.parse(updateJSON(JSON.stringify(data), [{ embedId: "active", oldLink: "Old#Child", linkText: "New#Child" }, { embedId: "reserved", linkText: "New#^renamed" }]));
  expect(renamed.markdownEmbeds[0].target.locator).toEqual(target.locator); expect(renamed.markdownEmbeds[1].target.locator).toEqual({ kind: "block", id: "renamed" });
});
test("native heading and parent renames rebase embeds in live, reserve and redo-only states", async () => {
  const engine = new GraphiteEngine({ symbols: { enabled: false } }), frame = createStroke([[0,0],[100,0],[100,100],[0,100],[0,0]].map(([x,y]) => ({x,y})), { id: "frame" }); frame.primitive = "rectangle";
  engine.document.addWetStroke(frame); engine.embeds.attach(frame.id, { linkText: "Target#Child", locator: { kind: "heading", heading: "Child", ancestry: ["Parent"], line: 3 } }); engine.undo();
  const file = { path: "Drawing.gph", extension: "gph" }, target = { path: "Target.md" }, view = { file, engine, cancelPreviewWork() {}, markDirty() {}, renderAll() {}, saveNow: async () => {} };
  const updater = new ReferenceUpdater({ vault: { getAbstractFileByPath: () => file }, metadataCache: { getFirstLinkpathDest: () => target } }, { entries: new Map(), read: async () => {} }, () => [view]);
  await updater.renameSubpath(target, "#Parent", "#Renamed Parent"); await updater.renameSubpath(target, "#Child", "#Renamed Child"); engine.redo();
  expect(engine.embeds.all[0].target).toMatchObject({ linkText: "Target#Renamed Child", locator: { heading: "Renamed Child", ancestry: ["Renamed Parent"] } });
  engine.undo(); engine.redo(); expect(engine.embeds.all[0].target.locator.ancestry).toEqual(["Renamed Parent"]);
});
test("reserved backlink thumbnails use archived ink without exposing it in whole-file previews", () => {
  const engine = new GraphiteEngine({ symbols: { enabled: false } }), frame = createStroke([[0,0],[100,0],[100,100],[0,100],[0,0]].map(([x,y]) => ({x,y})), { id: "frame" }); frame.primitive = "rectangle";
  engine.document.addWetStroke(frame); engine.document.addWetStroke(createStroke([{x:20,y:20},{x:40,y:40}], {id:"inner"})); engine.embeds.attach(frame.id, "Source");
  const doc = previewDocument(), raw = engine.serialize(), reserveId = engine.reserves.all[0].id;
  expect(staticPreview(doc, raw, ["inner"]).children).toEqual([]); expect(staticPreview(doc, raw, ["inner"], { reserveId }).children).toHaveLength(1);
});
function previewDocument() {
  const doc = { createElement: () => element(), createElementNS: () => element() };
  const element = () => ({ ownerDocument: doc, children: [], attributes: {}, classList: { add() {} },
    setAttribute(name, value) { this.attributes[name] = value; }, appendChild(child) { this.children.push(child);child.parent = this;return child; },
    append(...children) { children.forEach(child => this.appendChild(child)); }, replaceChildren() { this.children = []; },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); } });
  return doc;
}
test("static source previews clip concealed flashcard ink, including sparse crossings and logical aliases", () => {
  const engine = new GraphiteEngine({ symbols: { enabled: false } });
  const frame = createStroke([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }, { x: 0, y: 0 }], { id: "frame" });
  frame.primitive = "rectangle";engine.document.addWetStroke(frame);engine.flashcards.create(frame.id);
  const secret = createStroke([{ x: 20, y: 20 }, { x: 80, y: 80 }], { id: "secret" });secret.originIds = ["logical-secret"];
  engine.document.addWetStroke(secret);
  engine.document.addWetStroke(createStroke([{ x: -20, y: 50 }, { x: 120, y: 50 }], { id: "crossing" }));
  const doc = previewDocument();
  expect(staticPreview(doc, engine.serialize(), ["logical-secret"]).children).toEqual([]);
  const crossing = staticPreview(doc, engine.serialize(), ["crossing"]);
  expect(crossing.children[0].attributes.d).toBe("M -20 50 L 0 50 M 100 50 L 120 50");
  expect(staticPreview(doc, engine.serialize(), ["missing"]).children).toEqual([]);
});
test("static comment previews obey per-file visibility and half-opacity without exposing a hidden owner's closed answer", () => {
  const engine = new GraphiteEngine({ symbols: { enabled: false } });
  const frame = createStroke([[0,0],[100,0],[100,100],[0,100],[0,0]].map(([x,y]) => ({ x, y })), { id: "frame", comment: true });
  frame.primitive = "rectangle"; engine.document.addWetStroke(frame); engine.flashcards.create(frame.id);
  engine.document.addWetStroke(createStroke([{ x: 20, y: 20 }, { x: 80, y: 80 }], { id: "answer" }));
  engine.document.addWetStroke(createStroke([{ x: 120, y: 20 }, { x: 140, y: 40 }], { id: "comment", comment: true, color: "#13579b" }));
  const doc = previewDocument(), raw = engine.serialize();
  expect(staticPreview(doc, raw, ["comment"]).children).toHaveLength(0);
  const shown = staticPreview(doc, raw, ["comment"], { commentsVisible: true });
  expect(shown.children).toHaveLength(1); expect(shown.children[0].attributes).toMatchObject({ opacity: "0.5", stroke: "#13579b" });
  for (const commentsVisible of [false, true]) expect(staticPreview(doc, raw, ["answer"], { commentsVisible }).children).toHaveLength(0);
});
test("Markdown previews locate cached headings and block ranges instead of incidental text", () => {
  const raw = "Introduction mentions Section\n# Section\nHeading text\nBlock text ^block\nUnrelated";
  const start = raw.indexOf("# Section"), block = raw.indexOf("Block text"), end = raw.indexOf("\nUnrelated");
  const cache = { headings: [{ heading: "Section", position: { start: { offset: start } } }],
    blocks: { block: { position: { start: { offset: block }, end: { offset: end } } } } };
  expect(markdownSnippet(raw, "Target# section ", cache)).toBe(raw.slice(start));
  expect(markdownSnippet(raw, "Target#^block", cache)).toBe("Block text ^block");
});
test("whole-file previews crop the A4 top and absolute free-canvas origin independently of distant ink", () => {
  const engine = new GraphiteEngine({ symbols: { enabled: false }, cellSize:16 });
  engine.setCanvas({mode:"a4-grid",widthCells:40,cellSize:16});
  engine.document.addWetStroke(createStroke([{x:10,y:10},{x:30,y:20}],{id:"near"}));
  engine.document.addWetStroke(createStroke([{x:10000,y:20000},{x:10020,y:20010}],{id:"far"}));
  const doc=previewDocument();
  const top=staticPreview(doc,engine.serialize());expect(top.attributes.viewBox).toBe("0 0 640 360");expect(top.children).toHaveLength(1);
  expect(Number(top.attributes.width)/Number(top.attributes.height)).toBeCloseTo(16/9);
  const free=JSON.parse(engine.serialize());free.canvas.mode="free-dots";const center=staticPreview(doc,JSON.stringify(free));
  expect(center.attributes.viewBox).toBe("-320 -180 640 360");expect(center.children).toHaveLength(1);
  const source=staticPreview(doc,engine.serialize(),["far"]);expect(source.attributes.viewBox).toBe("9994 19994 32 22");
});
test("closing backlinks panes restores native methods and releases their retained DOM", () => {
  const doc = previewDocument(), contentEl = doc.createElement("div"), original = () => 42;
  const backlinks = { recomputeBacklink: original }, view = { backlink: backlinks, containerEl: contentEl, contentEl };
  let leaves = [{ view }];
  const adapter = new BacklinksAdapter({ workspace: { getLeavesOfType: () => leaves } }, { entries: new Map() });
  adapter.discover();expect(adapter.items.size).toBe(1);expect(contentEl.children).toHaveLength(1);
  expect(backlinks.recomputeBacklink()).toBe(42);
  leaves = [];adapter.discover();expect(adapter.items.size).toBe(0);expect(contentEl.children).toHaveLength(0);
  expect(backlinks.recomputeBacklink).toBe(original);adapter.close();
});
