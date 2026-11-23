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
