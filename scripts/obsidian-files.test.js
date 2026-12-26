const { test, expect } = require("bun:test");
const { tagProjection, VaultTagIndex } = require("../src/obsidian-tags/vault-index");
const { updateJSON, ReferenceUpdater } = require("../src/obsidian-files/reference-updater");
const { GraphiteEngine } = require("../engine");
const { createStroke } = require("../engine/geometry");
const { staticPreview } = require("../src/obsidian-files/static-preview");
const { BacklinksAdapter } = require("../src/obsidian-files/backlinks-adapter");
const { markdownSnippet } = require("../src/stroke-links/preview");
const { prepareStrokePath } = require("../src/ink-outline");
const { highlightCoverage } = require("../src/preview-ink");
const { HIGHLIGHT_COLOR, HIGHLIGHT_OPACITY } = require("../engine/highlight-geometry");
const raw = linkText => ({ format: "graphite", version: 3, wetStrokes: [{ id: "ink" }], nodes: [],
  fileLinks: [{ id: "group", sourceStrokeIds: ["ink"], targets: [{ id: "target", linkText, alias: "Label" }] }], unknown: { untouched: true } });

test("metadata references carry stable semantic IDs and valid UTF-16 projection positions", () => {
  const projection = tagProjection(raw("Папка/😀#Section")), reference = projection.cache.links[0];
  expect(reference.graphite).toMatchObject({ groupId: "group", targetId: "target" });
  expect(projection.text.slice(reference.position.start.offset, reference.position.end.offset)).toBe(reference.original);
  expect(tagProjection({ ...raw("Target"), wetStrokes: [] }).cache.links).toBeUndefined();
  expect(tagProjection({ ...raw("Target"), version: 99 }).valid).toBe(false);
});
test('website URLs stay out of Graph and backlinks and survive renames with identical group and target IDs',()=>{
  const data=raw('Old'),url='https://example.org/Old#Section';data.version=7;
  data.webLinks=[{id:'group',sourceStrokeIds:['ink'],targets:[{id:'target',kind:'web',url,alias:'Hidden site'}]}];
  const projection=tagProjection(data);expect(projection.cache.links.map(t=>t.link)).toEqual(['Old']);
  expect(JSON.stringify(projection.cache)).not.toContain('example.org');expect(projection.text).not.toContain('Hidden site');
  const changed=JSON.parse(updateJSON(JSON.stringify(data),[{groupId:'group',targetId:'target',oldLink:'Old',linkText:'New'}]));
  expect(changed.fileLinks[0].targets[0].linkText).toBe('New');expect(changed.webLinks).toEqual(data.webLinks);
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
test('switching backlink modes keeps a queued rename and restores the legacy cache method', async () => {
  const source={path:'Drawing.gph',extension:'gph'},target={path:'Old.md'};
  let disk=JSON.stringify(raw('Old'));
  const entry={...tagProjection(JSON.parse(disk)),file:source,path:source.path};
  const cache=Object.assign(Object.create({getBacklinksForFile:()=>new Set()}),{
    resolvedLinks:{[source.path]:{'Old.md':1}},getFirstLinkpathDest:()=>target,
    queueFileForLinkResolution(file){this.queued=file;}
  });
  const vault={on(){},offref(){},async process(file,update){disk=update(disk);}};
  const fileManager={linkUpdaters:{}},index={entries:new Map([[source.path,entry]]),read:async()=>{}};
  const updater=new ReferenceUpdater({vault,metadataCache:cache,fileManager},index,()=>[]);
  updater.start();
  expect(cache.getBacklinksForFile(target).has(source.path)).toBe(true);
  const pending=fileManager.linkUpdaters.gph.applyUpdates(source,[{reference:entry.cache.links[0],change:'[[New]]'}]);
  updater.configureLinks({backlinks:false,local:true});
  expect(Object.hasOwn(cache,'getBacklinksForFile')).toBe(false);
  expect(cache.resolvedLinks).toEqual({});
  await pending;
  expect(JSON.parse(disk).fileLinks[0].targets[0].linkText).toBe('New');
  updater.configureLinks({backlinks:true,local:false});
  expect(cache.queued).toBe(source);
  updater.close();
  expect(Object.hasOwn(cache,'getBacklinksForFile')).toBe(false);
});
test('a tab reused during a pending save cannot receive the previous drawing’s rename', async () => {
  const source = {path:'Original.gph', extension:'gph'}, copy = {path:'Copy.gph', extension:'gph'};
  const engine = new GraphiteEngine();
  engine.document.addWetStroke(createStroke([{x:5,y:10},{x:30,y:40}], {id:'ink'}));
  engine.files.add(['ink'], 'Old');
  const reference = tagProjection(engine.document).cache.links[0];
  let disk = engine.serialize();
  const duplicate = new GraphiteEngine(); duplicate.load(disk);
  const view = {file:source, engine, markDirty(){this.dirty=true;}, renderAll(){}, async saveNow(){},
    cancelPreviewWork(){
      this.saveTask = Promise.resolve().then(()=>{ this.file=copy; this.engine=duplicate; this.saveTask=null; });
    }};
  const vault = {async process(file, update){ expect(file).toBe(source); disk=update(disk); }};
  const updater = new ReferenceUpdater({vault}, {read:async()=>{}}, ()=>[view]);
  await updater.applyUpdates(source, [{reference, change:'[[New]]'}]);
  expect(duplicate.files.selection(['ink'])[0].linkText).toBe('Old');
  expect(view.dirty).toBeFalsy();
  expect(JSON.parse(disk).fileLinks[0].targets[0].linkText).toBe('New');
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
test("compact field history keeps removed links and redo-only embeds eligible for rename, without publishing backlinks", async () => {
  const engine = new GraphiteEngine({ liveFields: true, automaticFormatting: false });
  engine.addStroke([{ x: 10, y: 20 }, { x: 30, y: 40 }], { id: 'ink', preserveInk: true });
  const frame = createStroke([[80,10],[320,10],[320,190],[80,190],[80,10]].map(([x,y]) => ({x,y})), { id: 'frame' });
  frame.primitive = 'rectangle';
  engine.document.addNode({ id: 'box', kind: 'shape', primitive: 'rectangle', bbox: frame.bbox, strokes: [frame] });
  engine.files.add(['ink'], '[[Before#Section|Label]]');
  engine.files.remove(['ink'], engine.files.selection(['ink'])[0]);
  engine.embeds.attach('frame', 'Before#^block'); engine.undo();
  expect(engine.history.entries.at(-1).after.nodes).toHaveLength(0);
  const source = { path: 'Sketch.graphite', extension: 'graphite' }, target = { path: 'Before.md' };
  const view = { file: source, engine, cancelPreviewWork() {}, markDirty() {}, renderAll() {}, saveNow: async () => {} };
  const updater = new ReferenceUpdater({ vault: { getAbstractFileByPath: () => source }, metadataCache: { getLinkpathDest: () => [target] } },
    { entries: new Map(), read: async () => {} }, () => [view]);
  const live = [], refs = [], undo = engine.history.undoCount;
  updater.iterateReferences('graphite', (_, ref) => live.push(ref));
  updater.appendHistoryReferences(refs);
  expect(live).toEqual([]);
  expect(refs.map(r => r.reference.link)).toEqual(['Before#Section', 'Before#^block']);
  await updater.applyUpdates(source, refs.map(({reference}) => ({reference, change:reference.original.replace('Before', 'After')})));
  expect(engine.history.undoCount).toBe(undo); expect(engine.history.redoCount).toBe(1);
  engine.undo(); expect(engine.files.selection(['ink'])[0]).toMatchObject({linkText:'After#Section', alias:'Label'});
  engine.redo(); engine.redo();
  expect(engine.embeds.all[0].target).toMatchObject({linkText:'After#^block', locator:{kind:'block', id:'block'}});
});
test('direct vault renames use the native update decision once, with the original file identity and path', async () => {
  const source = { path:'Art/Source.gph', extension:'gph' }, target = { path:'Notes/Before.md', extension:'md' };
  const other = { path:'Elsewhere/Before.md', extension:'md' }, calls = [];
  const data = raw('Before#Section');
  data.fileLinks[0].targets.push({id:'different', linkText:'Elsewhere/Before'});
  data.markdownEmbeds = [{id:'embed',ownerStrokeIds:['ink'],target:{linkText:'Before#^block'}}];
  const entry = {...tagProjection(data), file:source, path:source.path};
  const cache = { linkUpdaters:{}, resolvedLinks:{}, unresolvedLinks:{}, getLinkpathDest(link) {
    if (link === 'Elsewhere/Before') return [other];
    return target.path === 'Notes/Before.md' ? [target,other] : [other];
  }};
  const rename = async (file, path) => { file.path = path; file.extension = path.split('.').at(-1); };
  const vault = {rename, on() {}, offref() {}, getAbstractFileByPath:path=>[source,target,other].find(f=>f.path===path)};
  const manager = {runAsyncLinkUpdate: async op => op([]), async updateAllLinks(refs) {
    calls.push(refs.map(r=>[r.sourceFile.path,r.reference.original,r.resolvedFile.path,r.resolvedPaths]));
    // Simulate declining the host's update prompt.
  }};
  const updater = new ReferenceUpdater({vault,metadataCache:cache,fileManager:manager}, {entries:new Map([[source.path,entry]])}, ()=>[]);
  updater.start();
  await vault.rename(target, 'New.md');
  const originals = ['[[Before#Section|Label]]','![[Before#^block]]'];
  expect(calls).toEqual([originals.map(text=>[source.path,text,'New.md',['Notes/Before.md',other.path]])]);
  expect(entry.cache.links[0].link).toBe('Before#Section');
  await manager.runAsyncLinkUpdate(async () => { await Promise.resolve(); await vault.rename(other, 'Elsewhere/After.md'); });
  expect(calls).toHaveLength(1);
  await vault.rename(source,'Moved/Source.gph');
  expect(calls).toHaveLength(2); expect(calls[1].every(row=>row[0]==='Moved/Source.gph')).toBe(true);
  entry.path = source.path;
  await vault.rename(source,'Moved/Source.bak');
  expect(calls).toHaveLength(2);
  updater.close(); expect(vault.rename).toBe(rename);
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
  const doc = { createElement: tag => element(tag), createElementNS: (_, tag) => element(tag) };
  const element = tag => ({ tagName: tag, ownerDocument: doc, children: [], attributes: {}, classList: { add() {} },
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
  const path = crossing.children.find(child => child.tagName === "path"), mask = crossing.children.find(child => child.tagName === "defs").children[0];
  expect(path.attributes.d).toBe(prepareStrokePath(engine.document.getWetStroke("crossing")).d);
  expect(path.attributes.mask).toBe(`url(#${mask.attributes.id})`);
  expect(mask.children[1].attributes).toMatchObject({ points: "0,0 100,0 100,100 0,100", fill: "black" });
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
  const coarse=JSON.parse(engine.serialize());coarse.canvas.cellSize=78;
  expect(staticPreview(doc,coarse).attributes.viewBox).toBe("0 0 640 360");
  expect(Number(top.attributes.width)/Number(top.attributes.height)).toBeCloseTo(16/9);
  const free=JSON.parse(engine.serialize());free.canvas.mode="free-dots";const center=staticPreview(doc,JSON.stringify(free));
  expect(center.attributes.viewBox).toBe("-320 -180 640 360");expect(center.children).toHaveLength(1);
  const source=staticPreview(doc,engine.serialize(),["far"]);expect(source.attributes.viewBox).toBe("9993 19993 34 24");
});
test("v5 references and tags survive closed rename with ink, dynamics, marks and reserves untouched", () => {
  const data = raw("Old"); data.version = 5;
  Object.assign(data.wetStrokes[0], { points: [{ x: 1, y: 2 }], ink: { version: 1, penType: "handwriting", width: 3.25, color: "#123456" },
    inkDynamics: { version: 1, profile: "handwriting-v1", source: "pressure", factors: [.6] } });
  data.strokeTags = [{ id: "tag", strokeIds: ["ink"], tags: ["#kept"] }];
  data.highlights = [{ arbitrary: "preserved byte values" }]; data.highlightLayer = { version: 1, color: HIGHLIGHT_COLOR, opacity: HIGHLIGHT_OPACITY };
  data.contentReserves = [{ id: "reserve", wetStrokes: [{ id: "archived" }], nodes: [] }];
  const before = structuredClone(data), projection = tagProjection(JSON.stringify(data));
  expect(projection.valid).toBe(true); expect(projection.cache.tags[0].tag).toBe("#kept"); expect(projection.cache.links[0].link).toBe("Old");
  const updated = JSON.parse(updateJSON(JSON.stringify(data), [{ groupId: "group", targetId: "target", linkText: "New" }]));
  before.fileLinks[0].targets[0].linkText = "New"; expect(updated).toEqual(before);
  expect(tagProjection({ ...data, format: "foreign" }).valid).toBe(false);
  expect(() => staticPreview(previewDocument(), { ...data, version: 6 })).toThrow();
});
test("static styles keep saved base width, modifier factors, semantic colors and the actual handwriting outline", () => {
  const doc = previewDocument(), stroke = (id, x, extra = {}) => createStroke([{ x, y: 10 }, { x: x + 20, y: 20 }], { id, ...extra });
  const standard = stroke("base", 10, { ink: { version: 1, width: 3.25, color: "#224466" } });
  const handwriting = stroke("hand", 50, { ink: { version: 1, penType: "handwriting", width: 4, color: "#335577" }, inkDynamics: { version: 1, profile: "handwriting-v1", source: "pressure", factors: [.15, 1] } });
  const accent = stroke("accent", 90, { color: "#ff2222", ink: { version: 1, width: 2.5, color: "#000000" } });
  const comment = stroke("comment", 130, { comment: true });
  const tagged = stroke("tagged", 170), linked = stroke("linked", 210), ordinary = stroke("ordinary", 250);
  const data = { version: 5, wetStrokes: [standard, handwriting, accent, comment, tagged, linked, ordinary], strokeWidthModifiers: [{ id: "width", strokeIds: ["base"], increase: 50 }],
    strokeTags: [{ id: "tags", strokeIds: ["tagged", "base"], tags: ["#x"] }], fileLinks: [{ id: "files", sourceStrokeIds: ["linked", "base", "accent"], targets: [{ id: "target", linkText: "Note" }] }] };
  const before = structuredClone(data), ids = ["base", "hand", "accent", "comment", "tagged", "linked", "ordinary"];
  const paths = staticPreview(doc, data, ids, { commentsVisible: true, baseInk: "#6688aa" }).children;
  expect(paths[0].attributes).toMatchObject({ "stroke-width": "4.875", stroke: paths[5].attributes.stroke });
  const unlinked = staticPreview(doc, { ...data, fileLinks: [] }, ["base"]).children[0];
  expect(unlinked.attributes.stroke).toBe("#224466");
  expect(paths[1].attributes).toMatchObject({ d: prepareStrokePath(handwriting, 4).d, fill: "#335577", stroke: "none", "fill-rule": "nonzero" });
  expect(paths[2].attributes).toMatchObject({ stroke: "#ff2222", "stroke-width": "2.5" });
  expect(paths[3].attributes).toMatchObject({ stroke: "var(--text-muted, var(--text-normal))", opacity: "0.5" });
  expect(paths[4].attributes.stroke).toBe("var(--tag-color, var(--text-accent))");
  expect(paths[5].attributes.stroke).toBe("var(--graphite-link-color, var(--link-color, var(--text-accent)))");
  expect(paths[6].attributes.stroke).toBe("#6688aa");
  expect(staticPreview(doc, data, ["ordinary"], { baseInk: { kind: "theme", role: "blue" } }).children[0].attributes.stroke).toBe("var(--color-blue, var(--text-normal))");
  expect(data).toEqual(before);
});
test("highlighter-only static files render one compound fill and source bounds include the whole transformed nib", () => {
  const engine = new GraphiteEngine({ symbols: { enabled: false } });
  const mark = engine.addHighlight([{ x: 12.5, y: 20.25 }, { x: 90.5, y: 20.25 }]);
  const data = JSON.parse(engine.serialize()), doc = previewDocument();
  data.highlights.push({ ...structuredClone(mark), id: "repeat", fragments: mark.fragments.map(fragment => ({ ...fragment, id: `repeat-${fragment.id}` })) });
  const preview = staticPreview(doc, data), path = preview.children[0];
  expect(preview.children).toHaveLength(1);
  expect(path.attributes).toMatchObject({ fill: HIGHLIGHT_COLOR, opacity: String(HIGHLIGHT_OPACITY), stroke: "none", "fill-rule": "nonzero" });
  expect(path.attributes.d).toBe(highlightCoverage([mark]).d);
  const ink = createStroke([{ x: 20, y: 20 }, { x: 30, y: 20 }], { id: "owner" }); data.wetStrokes = [ink];
  for (const value of data.highlights) for (const fragment of value.fragments) { fragment.anchor = { kind: "source", strokeIds: ["owner"] }; fragment.transform = [2, 0, 0, 2, 300, 100]; }
  const framed = staticPreview(doc, data, ["owner"]), [x, y, width, height] = framed.attributes.viewBox.split(" ").map(Number), box = highlightCoverage(data.highlights).bounds;
  expect(x).toBeLessThanOrEqual(box.minX); expect(y).toBeLessThanOrEqual(box.minY); expect(x + width).toBeGreaterThanOrEqual(box.maxX); expect(y + height).toBeGreaterThanOrEqual(box.maxY);
});
test("static marker coverage respects reserve placements, hidden comments and closed flashcard footprints", () => {
  const engine = new GraphiteEngine({ symbols: { enabled: false }, cellSize: 16, smoothingCells: 0, blockingMaxGapCells: 0 });
  const frame = createStroke([[0,0],[100,0],[100,100],[0,100],[0,0]].map(([x,y]) => ({ x,y })), { id: "frame" }); frame.primitive = "rectangle";
  engine.document.addWetStroke(frame);
  const owner = createStroke([{ x: 20, y: 20 }, { x: 80, y: 20 }], { id: "owner", comment: true }); engine.document.addWetStroke(owner);
  const mark = engine.addHighlight([{ x: 20, y: 20 }, { x: 80, y: 20 }]);
  const data = JSON.parse(engine.serialize());
  for (const fragment of data.highlights[0].fragments) fragment.anchor = { kind: "source", strokeIds: ["owner"] };
  expect(staticPreview(previewDocument(), data, ["owner"]).children).toEqual([]);
  expect(staticPreview(previewDocument(), data, ["owner"], { commentsVisible: true }).children[0].attributes.fill).toBe(HIGHLIGHT_COLOR);
  data.flashcards = [{ id: "card", ownerStrokeIds: ["frame"] }];
  expect(staticPreview(previewDocument(), data, ["owner"], { commentsVisible: true }).children).toEqual([]);
  delete data.flashcards; data.wetStrokes = [frame]; data.contentReserves = [{ id: "r", wetStrokes: [owner], nodes: [] }];
  for (const fragment of data.highlights[0].fragments) fragment.placement = { kind: "reserve", reserveId: "r" };
  expect(staticPreview(previewDocument(), data, ["owner"], { commentsVisible: true }).children).toEqual([]);
  const reserved = staticPreview(previewDocument(), data, ["owner"], { reserveId: "r", commentsVisible: true });
  expect(reserved.children[0].attributes.d).toBe(highlightCoverage([mark]).d);
  expect(staticPreview(previewDocument(), data, ["owner"], { reserveId: "missing", commentsVisible: true }).children).toEqual([]);
});
test("loading the static reader does not import editable engine or document modules", () => {
  const result = Bun.spawnSync([process.execPath, "-e", `require('./src/obsidian-files/static-preview'); const forbidden=Object.keys(require.cache).filter(p=>/[\\\\/]engine[\\\\/](index|document)\\.js$/.test(p)); if(forbidden.length)throw Error(forbidden.join(','));`], { cwd: require("path").resolve(__dirname, ".."), stdout: "pipe", stderr: "pipe" });
  expect(result.exitCode).toBe(0);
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
test('a later plugin can keep both backlink hooks across pane reuse and unload without retaining Graphite work', () => {
  const doc = previewDocument(), contentEl = doc.createElement('div'), listeners = new Set();
  const backlinks = { recomputeBacklink(file) { return this === backlinks && file; } };
  const view = { backlink: backlinks, containerEl: contentEl, contentEl };
  const registry = { backlink(arg) { if (this !== registry || arg !== 'pane') throw Error('lost factory arguments');return view; } };
  const bus = { on(name, fn) { const event = {name,fn};listeners.add(event);return event; }, offref: ref => listeners.delete(ref) };
  const app = { workspace: {...bus,getLeavesOfType:()=>[]}, vault: bus, viewRegistry: {viewByType:registry} };
  const adapter = new BacklinksAdapter(app, {entries:new Map()}).start();
  const factory = registry.backlink;
  const outer = registry.backlink = function(...args) { return factory.apply(this,args); };
  expect(registry.backlink('pane')).toBe(view);
  const recompute = backlinks.recomputeBacklink;
  const other = backlinks.recomputeBacklink = function(...args) { return recompute.apply(this,args); };
  adapter.discover(); // The pane left the workspace. Its native object can be reused.
  expect(contentEl.children).toHaveLength(0);
  registry.backlink('pane');
  const state = adapter.items.get(backlinks), revision = state.revision, file = {};
  expect(backlinks.recomputeBacklink(file)).toBe(file);
  expect(state.revision).toBe(revision+1);
  expect([...listeners].map(event=>event.name)).toEqual(['layout-change','modify']);
  adapter.close();adapter.close();
  expect(registry.backlink).toBe(outer);expect(backlinks.recomputeBacklink).toBe(other);
  expect(registry.backlink('pane')).toBe(view);expect(backlinks.recomputeBacklink(file)).toBe(file);
  expect(listeners.size).toBe(0);expect(adapter.items.size).toBe(0);expect(contentEl.children).toHaveLength(0);
});
