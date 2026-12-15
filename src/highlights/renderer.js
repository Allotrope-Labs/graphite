const { HIGHLIGHT_COLOR,HIGHLIGHT_OPACITY,HIGHLIGHT_NIB,IDENTITY,fragmentPolygons,sweepPolygons,polygonPath,compoundPath,
  matrixOf,multiplyMatrices } = require("../../engine/highlight-geometry");
const { fragmentVisible } = require("../../engine/highlights");
const { ownedFragmentIds,sourceIndex } = require("../../engine/highlight-anchors");

function movingFragmentIds(marks,moving,document) {
  if (!moving) return new Set();
  if (moving.highlightFragmentIds || moving.fragmentIds) return new Set(moving.highlightFragmentIds || moving.fragmentIds);
  const marksSelected = new Set(moving.highlightIds || moving.selection?.highlightIds || []);
  const result = new Set(marks.filter(mark => marksSelected.has(mark.id)).flatMap(mark => mark.fragments.map(fragment => fragment.id)));
  const strokes = moving.movingIds || moving.selection?.strokeIds;
  if (strokes) for (const id of ownedFragmentIds(marks,strokes,document && sourceIndex(document))) result.add(id);
  return result;
}

function coverageRuns(mark,options = {}) {
  const visible = options.isFragmentVisible, moving = options.fragmentIds || new Set(), runs = [];
  for (const fragment of mark.fragments) {
    if (!fragmentVisible(fragment,options) || visible?.(fragment,mark) === false) continue;
    const transform = moving.has(fragment.id) && options.transform ? multiplyMatrices(matrixOf(options.transform),fragment.transform) : fragment.transform;
    const previous = runs.at(-1);
    // Preserve the original sweep until ownership actually diverges. Besides
    // avoiding internal seams, live→final then uses identical rasterizer input.
    if (previous && previous.interval[1] === fragment.interval[0] && transform.every((value,i)=>value===previous.transform[i]))
      previous.interval[1] = fragment.interval[1];
    else runs.push({interval:fragment.interval.slice(),transform});
  }
  return runs;
}

function highlightPolygons(mark,options = {}) {
  return coverageRuns(mark,options).flatMap(run => fragmentPolygons(mark,run));
}

function highlightPath(mark,options = {}) { return compoundPath(highlightPolygons(mark,options)); }

function highlightsPath(marks,{live = null,moving = null,document = null,...options} = {}) {
  const fragmentIds = movingFragmentIds(marks,moving,document);
  const polygons = marks.flatMap(mark => highlightPolygons(mark,{...options,fragmentIds,transform:moving?.transform}));
  if (live?.points?.length) polygons.push(...sweepPolygons(live.points,live.nib || live.snapshot?.nib || HIGHLIGHT_NIB));
  return compoundPath(polygons);
}

// Apply marker opacity once, after combining saved, wet and moving coverage.
// With sketches, two opaque fills share that pass so overlaps stay uniform.
class HighlightRenderer {
  constructor(view,{group,isFragmentVisible} = {}) {
    this.view = view; this.isFragmentVisible = isFragmentVisible; this.marks = new WeakMap();
    const doc = view.svg?.ownerDocument || view.contentEl?.ownerDocument;
    if (!doc) throw new Error("Highlighter renderer needs the view's ownerDocument");
    this.group = group || view.highlightGroup;
    if (!this.group) {
      this.group = doc.createElementNS("http://www.w3.org/2000/svg","g");
      this.group.setAttribute("class","graphite-highlight-layer");
      const before = view.nodeGroup || view.wetGroup || view.activeGroup;
      (before?.parentNode || view.svg).insertBefore(this.group,before || null);
      this.ownsGroup = true;
    }
    this.path = doc.createElementNS("http://www.w3.org/2000/svg","path");
    for (const [key,value] of Object.entries({class:"graphite-highlights",fill:HIGHLIGHT_COLOR,opacity:HIGHLIGHT_OPACITY,
      "fill-rule":"nonzero",stroke:"none","pointer-events":"none","aria-hidden":"true"})) this.path.setAttribute(key,value);
    this.group.appendChild(this.path);
  }
  setSplit(split) {
    if (split === !!this.composite) return;
    if (split) {
      const create = tag => this.path.ownerDocument.createElementNS("http://www.w3.org/2000/svg",tag);
      this.composite = create("g");
      this.composite.setAttribute("opacity",String(HIGHLIGHT_OPACITY));
      this.sketchPath = create("path");
      this.sketchPath.setAttribute("class","graphite-highlights graphite-sketch-ink");
      this.sketchPath.setAttribute("fill",HIGHLIGHT_COLOR);
      this.sketchPath.setAttribute("stroke","none");
      this.group.insertBefore(this.composite,this.path);
      this.composite.appendChild(this.path);
      this.composite.appendChild(this.sketchPath);
    } else {
      this.group.insertBefore(this.path,this.composite);
      this.composite.remove();
      this.composite = this.sketchPath = this.sketchD = null;
    }
    this.path.style?.setProperty("opacity",split ? "1" : String(HIGHLIGHT_OPACITY));
  }
  markPaths(mark,ids,transform,visible) {
    const flags = mark.fragments.map(fragment => fragmentVisible(fragment) && visible?.(fragment,mark) !== false);
    const key = flags.map((flag,i)=>flag ? ids.has(mark.fragments[i].id) ? "m" : "s" : "-").join("")+
      (mark.fragments.some(fragment=>ids.has(fragment.id)) ? JSON.stringify(transform) : "");
    let cache = this.marks.get(mark);
    if (!cache || cache.key !== key) {
      const shown = new Set(mark.fragments.filter((fragment,i)=>flags[i]));
      cache = {key,paths:highlightPolygons(mark,{fragmentIds:ids,transform,isFragmentVisible:fragment=>shown.has(fragment)}).map(polygonPath)};
      this.marks.set(mark,cache);
    }
    return cache.paths;
  }
  livePaths(live) {
    if (!live?.points?.length) { this.liveCache = null; return []; }
    const points = live.points, nib = live.nib || live.snapshot?.nib || HIGHLIGHT_NIB;
    let cache = this.liveCache;
    if (!cache || cache.points !== points || cache.nib !== nib || cache.count > points.length || cache.first !== points[0] ||
      cache.last !== points[cache.count-1]) cache = {points,nib,count:0,paths:[],first:points[0],tapStart:null};
    for (let i = cache.count; i < points.length; i++) {
      if (!i || points[i].move) {
        cache.tapStart = cache.paths.length;
        cache.paths.push(...sweepPolygons([points[i]],nib).map(polygonPath));
      } else {
        // A subpath's initial tap becomes part of its first sweep. Retaining
        // that coincident edge changes AA input at pen-up after a move break.
        if (cache.tapStart !== null) {cache.paths.length=cache.tapStart;cache.tapStart=null;}
        cache.paths.push(...sweepPolygons(points,nib,[i-1,i],IDENTITY).map(polygonPath));
      }
    }
    cache.count = points.length; cache.last = points.at(-1); this.liveCache = cache;
    return cache.paths;
  }
  sync({live = null,moving = null,isFragmentVisible} = {}) {
    const document = this.view.engine.document;
    // Deferred snapshots are not a second model. After load/delete/Undo/commit
    // discard a stale preview rather than resurrecting its old coverage.
    if (moving?.closed || moving?.document && moving.document !== document ||
      moving?.highlightOriginals && moving.highlightOriginals !== document.highlights) moving = null;
    const marks = moving?.highlightOriginals || document.highlights || [];
    const ids = movingFragmentIds(marks,moving,document), parts = [], sketches = [];
    const visible = isFragmentVisible || this.isFragmentVisible || this.view.isHighlightFragmentVisible?.bind(this.view) || this.view.engine.highlightVisibilityFilter;
    for (const mark of marks) (mark.sketch ? sketches : parts).push(this.markPaths(mark,ids,moving?.transform,visible));
    this.setSplit(!!(sketches.length || live?.sketch));
    const tail = this.livePaths(live);
    const d = this.coverage("settled",parts,live?.sketch ? [] : tail);
    if (d !== this.d) { this.path.setAttribute("d",d); this.d = d; }
    this.path.style?.setProperty("fill",HIGHLIGHT_COLOR);
    if (this.sketchPath) {
      const sketchD = this.coverage("sketchSettled",sketches,live?.sketch ? tail : []);
      if (sketchD !== this.sketchD) { this.sketchPath.setAttribute("d",sketchD); this.sketchD = sketchD; }
    } else this.sketchSettled = null;
    return d;
  }
  coverage(key,parts,live) {
    let settled = this[key];
    if (!settled || settled.parts.length !== parts.length || parts.some((part,i)=>part!==settled.parts[i])) {
      const paths = new Set(parts.flat());
      this[key] = settled = {parts,paths,d:[...paths].join("")};
    }
    // Static coverage is assembled only after a document/visibility/transform
    // change. A live sample appends its cached tail without walking saved paths.
    return live.length ? settled.d + [...new Set(live)].filter(path=>!settled.paths.has(path)).join("") : settled.d;
  }
  clear() {
    this.setSplit(false); this.sketchSettled = null;
    this.marks = new WeakMap(); this.liveCache = null; this.settled = null;
    this.d = ""; this.path.setAttribute("d", "");
  }
  destroy() { this.clear(); this.path.remove?.(); if (this.ownsGroup) this.group.remove?.(); }
}

module.exports = { HighlightRenderer,highlightPath,highlightsPath,highlightPolygons,movingFragmentIds,coverageRuns };
