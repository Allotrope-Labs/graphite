const { describe, test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { createStroke } = require("../engine/geometry");
const { parseFileLink } = require("../engine/file-links");
const { canCombineSources } = require("../engine/stroke-identity");
const { packState, unpackState } = require("../engine/background-state");
function setup() {
  const e = new GraphiteEngine({ cellSize: 16, smoothingCells: 0, blockingMaxGapCells: 0, symbols: { enabled: false } });
  for (const [i, id] of ["a", "b", "ellipse"].entries()) {
    const stroke = createStroke([{ x: i * 100, y: 0 }, { x: i * 100 + 20, y: 10 }], { id, createdAt: 1000 });
    stroke.preserveInk = true; e.document.addWetStroke(stroke);
  }
  return e;
}
describe('web destinations',()=>{
  const {webQuery}=require('../engine/web-links');
  const {readDocument}=require('../engine/storage/reader');
  const {encodeDocument}=require('../engine/storage/writer');
  const url='https://example.org/A%2FB?One=1#Intro';
  test('classifies input before file parsing and preserves all significant URL components',()=>{
    expect(webQuery('example.org')).toBeNull();expect(webQuery('[A](note.md)')).toBeNull();
    expect(webQuery(` [A](HTTPS://EXAMPLE.ORG:443/A%2FB?One=1#Intro) `)).toEqual({kind:'web',url,alias:'A'});
    for(const bad of ['http://','http:///a','file:///test','javascript:alert(1)','//site','http://@a','http://user:pass@host','http://host:65536','http://a:','https://a/a b','https://a/\\b','https://a/\nfoo','https://a/\u202E','![alt](http://a)','[a](https://a/x(y))',url+'a'.repeat(8192),url+'я'.repeat(1600)]){
      expect(webQuery(bad)?.error).toBeTruthy();expect(setup().destinations.add(['a'],bad)).toBe(false);
    }
  });
  test('mixed partial edits consume an ellipse once, coexist with tags, and rebase only internal destinations',()=>{
    const e=setup(),d=e.destinations,ids=['a','b'];
    expect(d.add(['a'],url,{consumeStrokeId:'ellipse'})).toBe(true);expect(e.history.undoCount).toBe(1);
    expect(e.document.serializationData().version).toBe(7);e.undo();expect(e.document.serializationData().version).toBe(6);
    expect(e.getContentStrokes().some(s=>s.id==='ellipse')).toBe(true);e.redo();
    expect(d.selection(ids)[0]).toMatchObject({url,count:1,total:2});
    expect(d.add(ids,url)).toBe(true);expect(d.add(ids,url)).toBe(false);
    expect(d.add(ids,url.toLowerCase())).toBe(true);expect(d.selection(ids)).toHaveLength(2);
    e.tags.add(['a'],'#keep');const before=e.serialize();
    expect(d.replace(['a'],d.selection(ids)[0],'Note')).toBe(true);
    expect(d.selection(['b'])[0].url).toBe(url);expect(e.files.selection(['a'])[0].linkText).toBe('Note');
    e.files.rebase(()=>({linkText:'Moved'}));e.undo();expect(e.serialize()).toBe(before);e.redo();
    expect(e.files.selection(['a'])[0].linkText).toBe('Moved');expect(e.tags.selection(['a'])[0].tag).toBe('#keep');
    expect(d.replace(ids,d.selection(ids)[0],url.toLowerCase())).toBe(true);expect(e.files.all).toHaveLength(0);
    expect(d.selection(['a'])).toHaveLength(1);expect(d.selection(['b'])).toHaveLength(2);
    expect(JSON.stringify(require('../engine/tag-projection').tagProjection(e.document.serializationData()))).not.toContain('example.org');
    expect(unpackState(packState(e.document.captureState())).webLinks).toEqual(e.document.webLinks);
  });
  test('v6 extensions remain opaque and malformed or ambiguous v7 sources never reach pruning',async()=>{
    const e=setup();e.destinations.add(['a'],url);const doc=JSON.parse(e.serialize());
    const old=new GraphiteEngine();old.load(JSON.stringify({...doc,version:6}));
    expect(old.destinations.selection(['a'])).toEqual([]);expect(old.destinations.add(['b'],url)).toBe(false);
    expect(JSON.parse(old.serialize()).webLinks).toEqual(doc.webLinks);
    for(const change of [x=>x.webLinks[0].sourceStrokeIds.push('missing'),x=>x.wetStrokes[0].originIds=['a','b'],x=>x.webLinks[0].targets[0].url='file:///x',x=>x.webLinks.push(x.webLinks[0])]){
      const bad=structuredClone(doc);change(bad);
      expect(()=>new GraphiteEngine().load(JSON.stringify(bad))).toThrow();await expect(encodeDocument(bad)).rejects.toThrow();
    }
    for(const binary of [false,true]){
      const bytes=binary?(await encodeDocument(doc,{verify:true})).bytes:e.serialize();
      if(binary)expect([bytes[8],bytes[10]]).toEqual([2,0]);
      const loaded=new GraphiteEngine();loaded.load({verifiedGraphiteTree:await readDocument(bytes)});
      expect(loaded.destinations.remove(['a'],loaded.destinations.selection(['a'])[0])).toBe(true);
      const empty=JSON.parse(loaded.serialize());expect(empty.version).toBe(7);expect(empty.webLinks).toBeUndefined();
    }
  });
});
describe("file links", () => {
  test("parses internal destinations, aliases and subpaths without accepting external schemes", () => {
    expect(parseFileLink("[[Folder/Note#Heading|Label]]")).toEqual({ linkText: "Folder/Note#Heading", alias: "Label" });
    expect(parseFileLink("[Label](Folder/My%20Note.md#^block)")).toEqual({ linkText: "Folder/My Note.md#^block", alias: "Label" });
    for (const value of ["https://example.org", "javascript:alert(1)", "", "a\nb"]) expect(parseFileLink(value)).toBeNull();
  });
  test("first assignment consumes the ellipse in one undo and later assignments are independent", () => {
    const e = setup();
    expect(e.files.add(["a"], "[[Target#Heading|Label]]", { consumeStrokeId: "ellipse" })).toBe(true);
    expect(e.history.undoCount).toBe(1); expect(e.getContentStrokes().map(s => s.id)).toEqual(["a", "b"]);
    expect(e.files.add(["a"], "Target#Heading")).toBe(false);
    expect(e.files.add(["a"], "Other.gph")).toBe(true);
    e.undo(); expect(e.files.selection(["a"])).toHaveLength(1);
    e.undo(); expect(e.files.all).toHaveLength(0); expect(e.getContentStrokes().map(s => s.id)).toContain("ellipse");
    e.redo(); e.redo(); expect(e.files.selection(["a"])).toHaveLength(2);
  });
  test("partial replacement splits the source and preserves unrelated facets and targets", () => {
    const e = setup(); e.files.add(["a", "b"], "Target"); e.files.add(["a", "b"], "Other");
    const internal = e.links.create(["a"], ["b"]); e.tags.add(["a"], "#tag");
    const target = e.files.selection(["a"])[0];
    expect(e.files.replace(["a"], target, "Replacement")).toBe(true);
    expect(e.files.selection(["a"]).map(t => t.linkText)).toEqual(["Replacement", "Other"]);
    expect(e.files.selection(["b"]).map(t => t.linkText)).toEqual(["Target", "Other"]);
    expect(e.links.get(internal.id)).toEqual(internal); expect(e.tags.selection(["a"])[0].tag).toBe("#tag");
    e.files.remove(["a"], e.files.selection(["a"])[0]);
    expect(e.files.selection(["a"]).map(t => t.linkText)).toEqual(["Other"]);
  });
  test("a merged editor row edits all selected occurrences, not just the first target ID", () => {
    const e = setup(); e.files.add(["a"], "Target"); e.files.add(["b"], "Target");
    const row = e.files.selection(["a", "b"])[0]; expect(row.targetIds).toHaveLength(2); expect(row.count).toBe(2);
    expect(e.files.remove(["a", "b"], row)).toBe(true); expect(e.files.all).toHaveLength(0);
    e.undo(); e.files.replace(["a", "b"], e.files.selection(["a", "b"])[0], "Renamed");
    expect(e.files.selection(["a", "b"])[0]).toMatchObject({ linkText: "Renamed", count: 2 });
  });
  test("compilation, serialization, pruning and background worker preserve logical sources", async () => {
    const e = setup(); e.files.add(["a"], "Target");
    expect(canCombineSources(e.getContentStrokes().slice(0, 2), [], [], [], [], e.files.all)).toBe(false);
    const state = { ...e.document.captureState(), canvas: e.document.canvas };
    expect(unpackState(packState(state)).fileLinks).toEqual(e.files.all);
    const { BackgroundEngine } = require("../engine/background");
    const background = new BackgroundEngine(require("path").resolve(__dirname, "../engine/worker.js"));
    try { e.applyBackgroundResult(await background.run("compile", e.options, state), "compile"); }
    finally { background.close(); }
    const loaded = setup(); loaded.load(e.serialize()); expect(loaded.files.all).toEqual(e.files.all);
    loaded.document.removeStrokes(["a"]); expect(loaded.files.all).toHaveLength(0);
  });
  test("external rename rebases undo and redo without adding an edit", () => {
    const e = setup(); e.files.add(["a"], "Target"); e.files.add(["a"], "Other");
    e.files.rebase(target => target.linkText === "Target" ? { linkText: "Renamed" } : {});
    expect(e.history.undoCount).toBe(2); e.undo(); expect(e.files.selection(["a"])[0].linkText).toBe("Renamed");
    e.redo(); expect(e.files.selection(["a"]).map(t => t.linkText)).toEqual(["Renamed", "Other"]);
    const data = JSON.parse(e.serialize()); data.futureField = { untouched: [1, 2] };
    e.load(JSON.stringify(data)); expect(JSON.parse(e.serialize()).futureField).toEqual(data.futureField);
  });
});
