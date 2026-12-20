const { tr } = require("./i18n");
const { createId } = require("./geometry");
const { strokeIdentityIds } = require("./stroke-identity");
const { fragmentHighlightSteps,ownedFragmentIds,sourceIndex,reconcileHighlights } = require("./highlight-anchors");
const { HIGHLIGHT_COLOR,HIGHLIGHT_OPACITY,IDENTITY,highlightSnapshot,normalizePoints,normalizeNib,matrixOf,multiplyMatrices,
  fragmentPolygons,polygonsBounds,containsPoint } = require("./highlight-geometry");

const HIGHLIGHT_LAYER = Object.freeze({ version:1,color:HIGHLIGHT_COLOR,opacity:HIGHLIGHT_OPACITY });
const freeze = value => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
};

function normalizeHighlights(raw) {
  if (raw === undefined) return [];
  const invalid = () => { throw new Error(tr("Повреждена подсветка Graphite: исходный файл не изменён", "The highlights in this drawing are damaged. The original file is intact.")); };
  if (!Array.isArray(raw)) invalid();
  const markIds = new Set(), fragmentIds = new Set();
  return raw.map(value => {
    if (!value || typeof value.id !== "string" || !value.id || markIds.has(value.id) || value.geometryVersion !== 1 ||
      !Array.isArray(value.points) || !value.points.length || value.points.some(p => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y))) invalid();
    markIds.add(value.id);
    if (!value.nib || ![value.nib.width,value.nib.height,value.nib.angle].every(Number.isFinite) || value.nib.width <= 0 || value.nib.height <= 0) invalid();
    if (!Array.isArray(value.fragments) || !value.fragments.length) invalid();
    const points = normalizePoints(value.points);
    const fragments = value.fragments.map(fragment => {
      if (!fragment || typeof fragment.id !== "string" || !fragment.id || fragmentIds.has(fragment.id) ||
        !Array.isArray(fragment.interval) || fragment.interval.length !== 2 || !fragment.interval.every(Number.isFinite) ||
        fragment.interval[0] < 0 || fragment.interval[1] < fragment.interval[0] || fragment.interval[1] > points.length-1 ||
        !Array.isArray(fragment.transform) || fragment.transform.length !== 6 || !fragment.transform.every(Number.isFinite) ||
        Math.abs(fragment.transform[0]*fragment.transform[3]-fragment.transform[1]*fragment.transform[2]) < 1e-12) invalid();
      const anchor = fragment.anchor;
      if (anchor !== null && (!anchor || anchor.kind !== "source" || !Array.isArray(anchor.strokeIds) || !anchor.strokeIds.length ||
        anchor.strokeIds.some(id => typeof id !== "string" || !id))) invalid();
      if (!fragment.placement || !["active","reserve"].includes(fragment.placement.kind) ||
        fragment.placement.kind === "reserve" && (typeof fragment.placement.reserveId !== "string" || !fragment.placement.reserveId)) invalid();
      fragmentIds.add(fragment.id);
      return { id:fragment.id,interval:fragment.interval.slice(),transform:fragment.transform.slice(),anchor:anchor ?
        {kind:"source",strokeIds:[...new Set(anchor.strokeIds)]} : null,
      placement:fragment.placement.kind === "reserve" ? {kind:"reserve",reserveId:fragment.placement.reserveId} : {kind:"active"} };
    });
    return freeze({ id:value.id,markId:value.id,geometryVersion:1,createdAt:Number.isFinite(value.createdAt) ? value.createdAt : 0,
      ...(value.sketch === true ? { sketch:true } : {}),points,nib:normalizeNib(value.nib),fragments });
  });
}

function transformHighlights(marks,fragmentIds,transform) {
  const ids = fragmentIds instanceof Set ? fragmentIds : new Set(fragmentIds), matrix = matrixOf(transform);
  return marks.map(mark => {
    if (!mark.fragments.some(fragment => ids.has(fragment.id))) return mark;
    return freeze({ ...mark,fragments:mark.fragments.map(fragment => ids.has(fragment.id)
      ? { ...fragment,transform:multiplyMatrices(matrix,fragment.transform) } : fragment) });
  });
}

function fragmentVisible(fragment,{ reserveId = null,includeReserves = false } = {}) {
  return includeReserves || (reserveId ? fragment.placement.kind === "reserve" && fragment.placement.reserveId === reserveId : fragment.placement.kind === "active");
}

class HighlightTransformSession {
  constructor(highlights,ids,options = {}) {
    this.highlights = highlights; this.engine = highlights.engine; this.document = this.engine.document;
    this.highlightOriginals = this.document.highlights; this.before = this.document.captureHistoryState();
    this.history = this.engine.history; this.historyIndex = this.history.index; this.historyHead = this.history.entries.at(-1);
    this.highlightIds = [...new Set(ids)].filter(id => highlights.get(id));
    if (!this.highlightIds.length) throw new Error(tr("Нет пометок для трансформации", "There are no highlights to transform."));
    if (this.highlightIds.some(id => !highlights.canTransform(highlights.get(id)))) throw new Error(tr("Пометка защищена от трансформации", "This highlight is locked and can’t be transformed."));
    const selected = new Set(this.highlightIds);
    this.highlightFragmentIds = new Set(this.highlightOriginals.filter(mark => selected.has(mark.id)).flatMap(mark => mark.fragments.map(fragment => fragment.id)));
    this.selection = {kind:"highlight",highlightIds:this.highlightIds,nodeIds:[],strokeIds:[],bbox:highlights.bounds(this.highlightIds)};
    this.originals = []; this.wetOriginals = []; this.nodeIds = []; this.deferred = options.deferred === true;
    this.closed = false; this.changed = false; this.applied = false; this.transform = {scale:1,dx:0,dy:0,origin:{x:0,y:0}};
  }
  update(transform = {}) {
    if (this.closed) return false;
    const {scale = 1,dx = 0,dy = 0,origin = {x:0,y:0}} = transform;
    if (![scale,dx,dy,origin.x,origin.y].every(Number.isFinite) || scale < .01 || scale > 100) return false;
    this.transform = {scale,dx,dy,origin:{...origin}};
    this.changed = Math.abs(scale-1)>1e-8 || Math.abs(dx)>1e-8 || Math.abs(dy)>1e-8;
    if (!this.deferred) this.apply();
    return true;
  }
  apply() {
    this.document.highlights = transformHighlights(this.highlightOriginals,this.highlightFragmentIds,this.transform);
    this.document.highlightRevision++; this.applied = true;
  }
  commit() {
    if (this.closed) return false;
    this.closed = true;
    if (!this.changed) { if (this.applied) this.document.restoreState(this.before); return false; }
    if (this.engine.document !== this.document || this.deferred && (this.document.highlights !== this.highlightOriginals ||
      this.engine.history !== this.history || this.history.index !== this.historyIndex || this.history.entries.at(-1) !== this.historyHead)) return false;
    if (this.highlightIds.some(id => !this.highlights.canTransform(this.highlights.get(id)))) {
      if (this.applied) this.document.restoreState(this.before);
      return false;
    }
    if (this.deferred) this.apply();
    this.engine.history.record({label:"highlight-transform",before:this.before,after:this.document.captureHistoryState()});
    return true;
  }
  cancel() { if (this.closed) return; this.closed = true; if (this.applied) this.document.restoreState(this.before); }
}

class Highlights {
  constructor(engine) { this.engine = engine; }
  get all() { return this.engine.document.highlights; }
  get revision() { return this.engine.document.highlightRevision; }
  get(id) { return this.all.find(mark => mark.id === id) || null; }
  add(rawPoints,options = {}) {
    return require("./cooperative").drain(this.addSteps(rawPoints,options));
  }
  *addSteps(rawPoints,options = {}) {
    const input = Array.isArray(rawPoints) ? rawPoints.slice() : [];
    if (!input.length) return null;
    const document = this.engine.document, before = options.recordHistory === false ? null : document.captureHistoryState();
    const history = this.engine.history, historyIndex = history.index, historyHead = history.entries.at(-1);
    const id = typeof options.id === "string" && options.id ? options.id : createId("highlight");
    if (this.get(id)) return null;
    const ordinary = document.getContentStrokes(), references = ordinary.map(stroke=>stroke.points), revision = document.highlightRevision;
    // Empty canvases need cancellation checkpoints too. Normalize/freeze dense
    // contacts in bounded chunks before publishing even a free, ownerless mark.
    const points = [];
    for (let i = 0; i < input.length; i += 256) {
      for (const point of normalizePoints(input.slice(i,i+256))) points.push(Object.freeze(point));
      yield;
    }
    if (!points.length) return null;
    Object.freeze(points);
    // v1 deliberately has one snapshot. Preferences and ordinary pen roles
    // cannot alter a mark halfway through a contact or during later reloads.
    const snapshot = highlightSnapshot(), nib = normalizeNib(options.snapshot?.nib || snapshot.nib);
    const fragments = yield* fragmentHighlightSteps(points,document,nib,options.sketch === true);
    // A cooperative pointer-up must not overwrite edits or attach against a
    // different document while its ownership walk yielded to the event loop.
    const current = document.getContentStrokes();
    if (this.engine.document !== document || document.highlightRevision !== revision || this.engine.history !== history ||
      history.index !== historyIndex || history.entries.at(-1) !== historyHead || ordinary.length !== current.length ||
      ordinary.some((stroke,i)=>stroke!==current[i] || references[i]!==current[i].points)) return null;
    const mark = freeze({ id,markId:id,geometryVersion:1,createdAt:Number.isFinite(options.createdAt) ? options.createdAt : Date.now(),
      ...(options.sketch === true ? { sketch:true } : {}),points,nib,fragments });
    document.highlights = [...document.highlights,mark]; document.highlightRevision++;
    document.canvasModeStored = true;
    if (before) this.engine.history.record({label:"highlight",before,after:document.captureHistoryState()});
    return mark;
  }
  delete(ids,options = {}) {
    const selected = new Set(Array.isArray(ids) ? ids : [ids]);
    const document = this.engine.document, next = this.all.filter(mark => !selected.has(mark.id));
    if (next.length === this.all.length) return false;
    const before = options.recordHistory === false ? null : document.captureHistoryState();
    // All placements belong to the root; no reserve payload retains a second
    // mark that could resurrect when archived ordinary content is restored.
    document.highlights = next; document.highlightRevision++;
    if (before) this.engine.history.record({label:"highlight-delete",before,after:document.captureHistoryState()});
    return true;
  }
  visibleFragments(mark,options = {}) {
    const filters = [this.engine.highlightVisibilityFilter,options.isFragmentVisible];
    if (options.interactive) filters.push(this.engine.highlightInteractionFilter,options.isFragmentInteractive);
    return mark.fragments.filter(fragment => fragmentVisible(fragment,options) && filters.every(filter => !filter || filter(fragment,mark) !== false));
  }
  polygons(mark,options = {}) { return this.visibleFragments(mark,options).flatMap(fragment => fragmentPolygons(mark,fragment,options.transform)); }
  bounds(ids = null,options = {}) {
    const selected = ids && new Set(Array.isArray(ids) ? ids : [ids]);
    return polygonsBounds(this.all.filter(mark => !selected || selected.has(mark.id)).flatMap(mark => this.polygons(mark,options)));
  }
  canTransform(mark,options = {}) {
    if (!mark) return false;
    const visible = this.visibleFragments(mark,options);
    return visible.length > 0 && visible.every(fragment => this.engine.highlightInteractionFilter?.(fragment,mark) !== false &&
      options.isFragmentInteractive?.(fragment,mark) !== false);
  }
  at(point,radius = 0,options = {}) {
    return this.all.filter(mark => (!options.transformableOnly || this.canTransform(mark,options)) &&
      this.polygons(mark,{...options,interactive:true}).some(polygon => containsPoint(point,polygon,radius)))
      .slice().reverse().map(mark => ({kind:"highlight",id:mark.id}));
  }
  fragmentIdsForStrokes(ids,{ source = this.all,reserves = this.engine.document.contentReserves } = {}) {
    const selected = new Set(ids), moved = new Set(); let changed = true;
    while (changed) { changed = false; for (const reserve of reserves) if (!moved.has(reserve.id) && reserve.ownerStrokeIds.some(id => selected.has(id))) {
      moved.add(reserve.id); changed = true;
      for (const stroke of reserve.wetStrokes.concat(reserve.nodes.flatMap(node => node.strokes))) for (const id of strokeIdentityIds(stroke)) selected.add(id);
    } }
    return ownedFragmentIds(source,selected,sourceIndex(this.engine.document));
  }
  transformOwned(ids,transform,source = this.all) {
    const fragments = this.fragmentIdsForStrokes(ids,{source});
    if (!fragments.size) return false;
    this.engine.document.highlights = transformHighlights(source,fragments,transform); this.engine.document.highlightRevision++;
    return true;
  }
  reconcile() { return reconcileHighlights(this.engine.document); }
  beginTransform(ids,options) { return new HighlightTransformSession(this,Array.isArray(ids) ? ids : [ids],options); }
}

module.exports = { Highlights,HighlightTransformSession,HIGHLIGHT_LAYER,normalizeHighlights,transformHighlights,fragmentVisible,highlightSnapshot };
