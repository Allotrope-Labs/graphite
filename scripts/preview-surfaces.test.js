const { test, expect } = require("bun:test");
require('../engine/i18n').setLanguage('ru');
const { GraphiteEngine } = require("../engine");
const { createStroke } = require("../engine/geometry");
const { ContentReservePanel } = require("../src/content-reserves/panel");
const { StrokeLinkPreview } = require("../src/stroke-links/preview");
const { staticPreview, renderPreviewSnapshot } = require("../src/obsidian-files/static-preview");
const { BacklinksAdapter } = require("../src/obsidian-files/backlinks-adapter");
const { readPreview, readPreviewSnapshot } = require("../src/storage/source");
const { protectedView } = require("../src/storage/protected-view");
const { encodeDocument } = require("../engine/storage/writer");
const { fakeVault } = require("./fixtures/storage/vault");
const { prepareStrokePath, inkPaintedBounds } = require("../src/ink-outline");
const { highlightCoverage, visiblePolygons } = require("../src/preview-ink");
const { HIGHLIGHT_COLOR, HIGHLIGHT_OPACITY, containsPoint, polygonsBounds, signedArea } = require("../engine/highlight-geometry");

class Element {
  constructor(doc, tag) {
    this.ownerDocument = doc; this.tagName = tag; this.children = []; this.attributes = {}; this.style = {}; this.dataset = {}; this.className = ""; this.classes = new Set();
    this.classList = { add: name => this.classes.add(name), remove: name => this.classes.delete(name), contains: name => this.classes.has(name), toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name) };
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name]; }
  get isConnected() { return this === this.ownerDocument.body || !!this.parentNode?.isConnected; }
  appendChild(child) { child.remove(); this.children.push(child); child.parentNode = this; return child; }
  append(...children) { for (const child of children) this.appendChild(child); }
  replaceChildren(...children) { for (const old of [...this.children]) old.remove(); this.append(...children); }
  insertBefore(child, before) { child.remove(); const index = this.children.indexOf(before); this.children.splice(index < 0 ? this.children.length : index, 0, child); child.parentNode = this; return child; }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this); this.parentNode = null; }
  addEventListener() {}
  querySelector() { return null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }; }
}
function harness(engine) {
  const defaultView = { getComputedStyle: () => ({ color: 'rgb(34, 34, 34)', getPropertyValue: () => '' }) };
  const doc = { createElement: tag => new Element(doc, tag), createElementNS: (_, tag) => new Element(doc, tag), defaultView, addEventListener() {}, removeEventListener() {} };
  doc.body = doc.createElement("body");
  const svg = doc.createElementNS("svg", "svg"), highlightGroup = doc.createElementNS("svg", "g"), nodeGroup = doc.createElementNS("svg", "g"), toolGroup = doc.createElementNS("svg", "g");
  for (const child of [highlightGroup, nodeGroup, toolGroup]) svg.appendChild(child);
  const path = doc.createElementNS("svg", "path"); highlightGroup.appendChild(path); path.style.visibility = "visible";
  let reservedBox;
  const view = { engine, svg, highlightGroup, nodeGroup, toolGroup, contentEl: doc.body, scrollEl: doc.createElement("div"), zoom: 1,
    highlightRenderer: { path }, commentsVisible: false, isStrokeVisible(stroke) { return !stroke.comment || this.commentsVisible; },
    strokeWidth: stroke => engine.widths.width(stroke), flashcards: { selectable: strokes=>strokes, concealedPolygons: () => [], renderer: { renderDetached() {} } },
    strokeLinks: { navigation: { reserve: box => { reservedBox = box; } } } };
  return { view, doc, getReservedBox: () => reservedBox };
}
function drawPanel(view, preview) {
  const panel = Object.create(ContentReservePanel.prototype); panel.view = view; panel.doc = view.svg.ownerDocument; panel.drawPreview(preview); return panel;
}
const frame = (id, size = 100) => ({ ...createStroke([[0,0],[size,0],[size,size],[0,size],[0,0]].map(([x,y]) => ({x,y})), { id }), primitive: "rectangle" });
const handwriting = (id, extra = {}) => createStroke([{ x: 20, y: 20 }, { x: 80, y: 20 }], { id,
  ink: { version: 1, penType: "handwriting", width: 3.25, color: "#2255aa" },
  inkDynamics: { version: 1, profile: "handwriting-v1", source: "pressure", factors: [.15, 1] }, ...extra });
const makeEngine = () => new GraphiteEngine({ cellSize: 16, smoothingCells: 0, blockingMaxGapCells: 0, symbols: { enabled: false } });
const allElements = root => [root, ...root.children.flatMap(allElements)];

async function loadPreviews(tree, scope) {
  const vault = fakeVault(), raw = JSON.stringify(tree);
  const json = await vault.create('json.gph',raw), binary = await vault.createBinary('binary.gph',(await encodeDocument(raw)).bytes);
  return Promise.all([json,binary].map(file => readPreview(vault,file,null,null,scope)));
}

test('GRPH backlink range includes the card owner and never exposes a concealed answer',async()=>{
  const {doc}=harness(makeEngine()),tree=makeEngine().document.serializationData();
  tree.wetStrokes=[frame('cover'),handwriting('answer'),handwriting('unrelated')];
  tree.flashcards=[{id:'card',ownerStrokeIds:['cover']}];
  const [full,partial]=await loadPreviews(tree,{sourceStrokeIds:['answer']});
  expect(partial.wetStrokes.map(s=>s.id)).toEqual(['cover','answer']);
  for(const t of [full,partial])expect(allElements(staticPreview(doc,t,['answer'],{protectedView:true})).filter(el=>el.tagName==='path')).toHaveLength(0);
});

test('protected JSON and GRPH previews reject missing, malformed and ambiguous card frames, even across placements',async()=>{
  const {doc}=harness(makeEngine()),tree=makeEngine().document.serializationData();
  tree.flashcards=[{id:'card',ownerStrokeIds:['cover']}];
  const alias={...frame('alias'),originIds:['cover']};
  for(const [owners,archived] of [[[]],[[handwriting('cover')]],[[{...handwriting('cover'),primitive:'rectangle'}]],[[frame('cover'),alias]],[[frame('cover')],alias]]){
    tree.wetStrokes=[handwriting('answer'),...owners];
    tree.contentReserves=archived?[{id:'r',wetStrokes:[archived],nodes:[],placement:{polygon:frame('p').points.slice(0,4)}}]:[];
    const [full,partial]=await loadPreviews(tree,{sourceStrokeIds:['answer']});
    expect(()=>staticPreview(doc,full,['answer'],{protectedView:true})).toThrow('маску карточки');
    expect(()=>staticPreview(doc,partial,['answer'])).toThrow('маску карточки');
  }
});

test('archived frames mask only their own placement, including logical aliases and hidden comment frames',async()=>{
  const {doc}=harness(makeEngine()),tree=makeEngine().document.serializationData();
  tree.wetStrokes=[handwriting('public')];
  tree.flashcards=[{id:'card',ownerStrokeIds:['original']}];
  const cover={...frame('cover'),primitiveSources:[handwriting('original')],comment:true};
  tree.contentReserves=[{id:'r',wetStrokes:[handwriting('answer'),handwriting('other')],nodes:[{id:'n',strokes:[cover]}],placement:{polygon:cover.points.slice(0,4)}}];
  const ids=['answer','public'];
  for(const reserveId of [undefined,'r']){
    const previews=await loadPreviews(tree,{sourceStrokeIds:ids,reserveId});
    expect(previews[1].contentReserves[0].nodes[0].strokes[0].id).toBe('cover');
    expect(previews[1].contentReserves[0].wetStrokes.map(s=>s.id)).toEqual(reserveId?['answer']:[]);
    for(const t of previews)for(const commentsVisible of [false,true]){
      const svg=staticPreview(doc,t,ids,{reserveId,commentsVisible,protectedView:true});
      expect(svg.children.filter(el=>el.tagName==='path')).toHaveLength(reserveId?0:1);
    }
  }
});

test('protected highlights preserve free ink but never reveal unresolved or hidden comment anchors',async()=>{
  const engine=makeEngine(),{doc}=harness(engine);
  engine.addHighlight([{x:20,y:20},{x:80,y:20}]);
  const tree=JSON.parse(engine.serialize()),fragment=tree.highlights[0].fragments[0];
  tree.wetStrokes=[handwriting('comment',{comment:true,originIds:['alias']})];
  for(const id of [null,'missing','alias']){
    fragment.anchor=id?{kind:'source',strokeIds:[id]}:null;
    for(const t of await loadPreviews(tree))for(const commentsVisible of [false,true]){
      const svg=staticPreview(doc,t,null,{commentsVisible,protectedView:true});
      expect(svg.children.some(el=>el.attributes.fill===HIGHLIGHT_COLOR)).toBe(!id||id==='alias'&&commentsVisible);
    }
  }
});

test('reserve restoration refuses ambiguous frames before attaching any paths or changing highlight visibility',()=>{
  const engine=makeEngine(),{view,doc}=harness(engine),owner=frame('owner');
  engine.document.addWetStroke(owner);engine.document.addWetStroke(handwriting('answer'));engine.embeds.attach(owner.id,'Source');
  const preview=engine.reserves.preview(engine.reserves.all[0].id,{mode:'beside'});
  engine.document.flashcards=[{id:'closed',ownerStrokeIds:['alias']}];
  preview.wetStrokes.push({...frame('a'),originIds:['alias']},{...frame('b'),originIds:['alias']});
  const before=view.svg.children.slice(),panel=Object.create(ContentReservePanel.prototype);
  Object.assign(panel,{view,doc,status:doc.createElement('p')});panel.drawPreview(preview);
  expect(panel.status.textContent).toBe('Предпросмотр недоступен');
  expect(view.svg.children).toEqual(before);expect(view.highlightRenderer.path.style.visibility).toBe('visible');
});

test('reusing a preview never shares live SVG masks or crosses revisions, placements, selections, comments or palettes',async()=>{
  const {doc}=harness(makeEngine()),vault=fakeVault(),tree=makeEngine().document.serializationData();
  const line=createStroke([{x:-10,y:20},{x:120,y:20}],{id:'line'});
  tree.wetStrokes=[line,frame('cover'),handwriting('note',{comment:true})];
  tree.wetStrokes[2].points.forEach(p=>p.x+=150);
  tree.flashcards=[{id:'card',ownerStrokeIds:['cover']}];
  tree.contentReserves=[{id:'r',wetStrokes:[handwriting('inside')],nodes:[],placement:{polygon:frame('p').points.slice(0,4)}}];
  const paths=svg=>svg.children.filter(el=>el.tagName==='path');
  for(const binary of [true,false]){
    const encode=async()=>binary?(await encodeDocument(tree)).bytes:new TextEncoder().encode(JSON.stringify(tree));
    const file=await vault.createBinary(String(binary)+'.graphite',await encode());
    const read=(sourceStrokeIds,reserveId)=>readPreviewSnapshot(vault,file,null,null,{sourceStrokeIds,reserveId});
    const snap=await read(['note','line']),render=(s,baseInk='#334455',commentsVisible=false)=>renderPreviewSnapshot(doc,s,{baseInk,commentsVisible});
    const first=paths(render(snap)),second=paths(render(await read(['line','note'])));
    expect(first).toHaveLength(1);expect(first[0].attributes.stroke).toBe('#334455');
    expect(second[0]).not.toBe(first[0]);expect(first[0].attributes.mask).toBeTruthy();
    expect(second[0].attributes.mask).not.toBe(first[0].attributes.mask);
    expect(paths(render(snap,'#887766',true))).toHaveLength(2);
    expect(paths(render(snap,'#887766'))[0].attributes.stroke).toBe('#887766');
    expect(paths(render(await read(['inside'])))).toHaveLength(0);
    expect(paths(render(await read(['inside'],'r')))).toHaveLength(1);
    expect(render(await read()).classList.contains('is-file-preview')).toBe(true);
    const saved=tree.wetStrokes[0];tree.wetStrokes[0]=handwriting('line');
    await vault.modifyBinary(file,await encode());tree.wetStrokes[0]=saved;
    const updated=await read(['note','line']);expect(updated.fingerprint).not.toBe(snap.fingerprint);
    expect(paths(render(updated))).toHaveLength(0);
    if(binary){
      const opened=await require('../engine/storage/reader').openDocument(file.data);
      const [blockId]=opened.tree.wetStrokes[1].points.$points[0];
      file.data[opened.entries.get(blockId).offset]^=1;
      await expect(read(['note','line'])).rejects.toThrow('HASH');
    }
  }
});

test('a geometry-only edit clears a displayed backlink immediately and closing the pane releases its listener',async()=>{
  const {doc}=harness(makeEngine()),vault=fakeVault(),tree=makeEngine().document.serializationData();
  tree.wetStrokes=[handwriting('source')];
  const file=await vault.create('drawing.graphite',JSON.stringify(tree)),target={path:'note.md'};
  const ref={link:'note',graphite:{sourceStrokeIds:['source']}};
  const index={entries:new Map([[file.path,{file,path:file.path,cache:{links:[ref]}}]])};
  const events=new Set();
  vault.on=(name,callback)=>{const event={name,callback};events.add(event);return event;};
  vault.offref=event=>events.delete(event);
  const modify=changed=>{for(const event of events)if(event.name==='modify')event.callback(changed);};
  const adapter=new BacklinksAdapter({vault,metadataCache:{getFirstLinkpathDest:()=>target}},index);
  const contentEl=doc.body.appendChild(doc.createElement('div')),backlink={recomputeBacklink(){}};
  adapter.attach({backlink,contentEl,containerEl:contentEl});
  await adapter.render(backlink,target);
  const ink=allElements(contentEl).find(el=>el.tagName==='path');
  expect(ink?.isConnected).toBe(true);
  modify(target);expect(ink.isConnected).toBe(true);
  const render=adapter.render.bind(adapter);
  let finish,refresh;
  adapter.render=(...args)=>refresh=render(...args);
  vault.readBinary=()=>new Promise(resolve=>{finish=resolve;});
  modify(file);expect(ink.isConnected).toBe(false);
  const state=adapter.items.get(backlink),signal=state.controller.signal;
  expect(signal.aborted).toBe(false);
  adapter.release(backlink);expect(signal.aborted).toBe(true);expect(events.size).toBe(0);
  finish(file.data);await refresh;
  expect(allElements(state.host).some(el=>el.tagName==='svg')).toBe(false);
  expect(contentEl.children).toHaveLength(0);
});

for(const format of ['json','grph'])test(`disputed web sources in ${format} allow protected ink and verified original copy only`,async()=>{
  const {view}=harness(makeEngine()),tree=view.engine.document.serializationData(),vault=fakeVault();
  const {openDocument}=require('../engine/storage/reader'),{BlockWriter}=require('../engine/storage/container');
  const {image,coordinatorFor}=require('../src/storage/session');
  tree.wetStrokes=[handwriting('ink')];tree.version=7;
  tree.webLinks=[{id:'g',sourceStrokeIds:['missing'],targets:[{id:'t',kind:'web',url:'https://example.org/',alias:''}]}];
  const raw=new TextEncoder().encode(JSON.stringify(tree)),data=format==='json'?raw:(await new BlockWriter().finish(raw,7)).bytes;
  await expect(openDocument(data)).rejects.toMatchObject({code:'WEB_LINKS'});
  const opened=await openDocument(data,{protectedInkOnly:true});
  await expect(opened.materialize()).rejects.toMatchObject({code:'PARTIAL'});
  const subset=await opened.materialize({select:()=>true});expect(subset.webLinks).toBeUndefined();
  await expect(image(subset,format)).rejects.toMatchObject({code:'PARTIAL'});
  const file=await vault.createBinary('disputed.gph',data);view.app={vault};view.plugin={};
  const controller=new AbortController();await protectedView(view,file,controller.signal,'WEB_LINKS');
  const [status,,,content,copy]=view.protectedPanel.children;expect(status.textContent).toContain('Переходы отключены');
  expect(content.children[0].children.length).toBeGreaterThan(0);await copy.onclick();
  const history=coordinatorFor(vault).history,[entry]=await history.list();expect(entry.kind).toBe('unsaved');
  expect(await history.read(entry)).toEqual(data);expect(vault.writes).toEqual([]);
});

test('protected paging loads a frame outside the page, rechecks the file and drops late work on close',async()=>{
  const {view}=harness(makeEngine()),tree=view.engine.document.serializationData(),vault=fakeVault();
  tree.wetStrokes=[handwriting('answer'),...Array.from({length:127},(_,i)=>handwriting(`c-${i}`,{comment:true})),frame('cover')];
  tree.wetStrokes[1]=createStroke([{x:150,y:10},{x:175,y:10}],{id:'outside',comment:true});
  tree.flashcards=[{id:'card',ownerStrokeIds:['cover']}];
  const file=await vault.createBinary('pages.graphite',(await encodeDocument(tree)).bytes);
  view.app={vault};view.plugin={commentPreferences:{get:()=>false}};view.commentsVisible=true;
  const controller=new AbortController();await protectedView(view,file,controller.signal);
  const [status,prev,next,content]=view.protectedPanel.children;
  expect(status.textContent).toContain('1 из 2');expect(next.disabled).toBe(false);
  expect(content.children[0].children).toHaveLength(0);
  view.plugin.commentPreferences.get=()=>true;await view.refreshProtectedView();
  expect(status.textContent).toContain('1 из 2');
  expect(content.children[0].children).toHaveLength(1);
  expect(content.children[0].children[0].attributes.opacity).toBe('0.5');
  view.plugin.commentPreferences.get=()=>false;await view.refreshProtectedView();
  expect(content.children[0].children).toHaveLength(0);
  await next.onclick();expect(status.textContent).toContain('2 из 2');expect(prev.disabled).toBe(false);
  await prev.onclick();expect(status.textContent).toContain('1 из 2');expect(prev.disabled).toBe(true);
  tree.wetStrokes[0].points[0].x+=1;await vault.modifyBinary(file,(await encodeDocument(tree)).bytes);
  const refresh=view.refreshProtectedView();expect(content.children).toHaveLength(0);
  await refresh;expect(content.children).toHaveLength(0);expect(status.textContent).toContain('Файл изменился');
  let finish;vault.readBinary=()=>new Promise(resolve=>{finish=resolve;});
  const pending=protectedView(view,file,controller.signal),panel=view.protectedPanel;
  controller.abort();panel.remove();finish(file.data);await pending;
  expect(panel.children[3].children).toHaveLength(0);expect(panel.children[0].textContent).toContain('Подготовка');
  expect(vault.writes).toEqual(['binary']);
});

test("convex concealment removes marker interiors and updates bounds without losing winding or mutating geometry", () => {
  const polygon = [{x:0,y:0},{x:100,y:0},{x:100,y:20},{x:0,y:20}], hole = [{x:40,y:-10},{x:110,y:-10},{x:110,y:30},{x:40,y:30}];
  const before = structuredClone([polygon, hole]);
  for (const concealed of [hole, hole.slice().reverse()]) {
    const visible = visiblePolygons([polygon], [concealed]);
    expect(polygonsBounds(visible)).toEqual({minX:0,minY:0,maxX:40,maxY:20});
    expect(visible.some(piece => containsPoint({x:20,y:10}, piece))).toBe(true);
    expect(visible.some(piece => containsPoint({x:60,y:10}, piece))).toBe(false);
    expect(visible.every(piece => signedArea(piece) > 0)).toBe(true);
  }
  expect([polygon, hole]).toEqual(before);
});

test("reserve preview preserves actual handwriting/base width and combines restored and active marks into one opacity pass", () => {
  const engine = makeEngine(), owner = frame("frame"), ink = handwriting("ink");
  engine.document.addWetStroke(owner); engine.document.addWetStroke(ink); engine.widths.set([ink.id], 50);
  engine.addHighlight([{ x: 20, y: 20 }, { x: 80, y: 20 }]);
  engine.embeds.attach(owner.id, "Source"); const reserve = engine.reserves.all[0];
  // A free active pass coincides with the archived one after restoration.
  engine.addHighlight([{ x: 20, y: 20 }, { x: 80, y: 20 }]);
  const h = harness(engine), before = engine.serialize(), history = engine.history.undoCount, preview = engine.reserves.preview(reserve.id), panel = drawPanel(h.view, preview);
  const paths = panel.previewLayer.children[1].children;
  expect(paths).toHaveLength(1);
  expect(paths[0].attributes).toMatchObject({ d: prepareStrokePath(preview.wetStrokes[0], 4.875).d, fill: "#2255aa", stroke: "none", "stroke-width": "4.875", "fill-rule": "nonzero" });
  expect(panel.previewHighlights.children).toHaveLength(1);
  const markPath = panel.previewHighlights.children[0];
  expect(markPath.attributes).toMatchObject({ fill: HIGHLIGHT_COLOR, opacity: String(HIGHLIGHT_OPACITY), stroke: "none" });
  expect(markPath.attributes.d).toBe(highlightCoverage(engine.highlights.all, { includeReserves: true }).d);
  expect(h.view.highlightRenderer.path.classList.contains("graphite-preview-source")).toBe(true);
  expect(h.view.highlightRenderer.path.style.visibility).toBe("visible");
  expect(h.view.svg.children.indexOf(h.view.highlightGroup)).toBeLessThan(h.view.svg.children.indexOf(h.view.nodeGroup));
  expect(engine.serialize()).toBe(before); expect(engine.history.undoCount).toBe(history);
  panel.clearPreview(); expect(h.view.highlightRenderer.path.style.visibility).toBe("visible"); expect(h.view.highlightGroup.children).toEqual([h.view.highlightRenderer.path]);
  expect(h.view.highlightRenderer.path.classList.contains("graphite-preview-source")).toBe(false);
});

test("reserve preview transforms its full marker footprint once, respects other placements and closed archived answers", () => {
  const engine = makeEngine(), owner = frame("frame"), ink = handwriting("ink");
  engine.document.addWetStroke(owner); engine.document.addWetStroke(ink); engine.addHighlight([{ x: 20, y: 20 }, { x: 80, y: 20 }]);
  engine.embeds.attach(owner.id, "Source"); const reserve = engine.reserves.all[0], h = harness(engine);
  const preview = engine.reserves.preview(reserve.id, { mode: "beside" }), panel = drawPanel(h.view, preview);
  const expected = highlightCoverage(engine.highlights.all, { reserveId: reserve.id, fragmentIds: new Set(preview.highlights.flatMap(item => item.fragments.map(fragment => fragment.id))), transform: preview.transform });
  expect(panel.previewHighlights.children[0].attributes.d).toBe(expected.d);
  expect(h.getReservedBox().maxX).toBeGreaterThanOrEqual(expected.bounds.maxX);
  panel.clearPreview();
  const hiddenFrame = frame("hidden", 100), hiddenInk = handwriting("hidden-ink");
  preview.wetStrokes = [hiddenFrame, hiddenInk]; engine.document.flashcards = [{ id: "closed", ownerStrokeIds: [hiddenFrame.id] }];
  const hidden = drawPanel(h.view, { ...preview, transform: {dx:0,dy:0}, mode: "replace" });
  const coverage = hidden.previewHighlights?.children[0]?.attributes.d || "";
  expect(coverage).toBe(""); hidden.clearPreview();
});

test("reserve comment-only highlights obey visibility and keep comment opacity on the complete outline", () => {
  const engine = makeEngine(), owner = frame("frame"), ink = handwriting("comment", {comment:true,color:"#557799"});
  engine.document.addWetStroke(owner); engine.document.addWetStroke(ink); engine.addHighlight([{ x: 20, y: 20 }, { x: 80, y: 20 }]);
  engine.embeds.attach(owner.id, "Source"); const reserve = engine.reserves.all[0], h = harness(engine);
  const hidden = drawPanel(h.view, engine.reserves.preview(reserve.id)); expect(hidden.previewLayer.children[1].children).toHaveLength(0); expect(hidden.previewHighlights).toBeUndefined(); hidden.clearPreview();
  h.view.commentsVisible = true;
  const shown = drawPanel(h.view, engine.reserves.preview(reserve.id));
  expect(shown.previewLayer.children[1].children[0].attributes).toMatchObject({ fill:"#557799",stroke:"none",opacity:"0.5" });
  expect(shown.previewHighlights.children[0].attributes.opacity).toBe(String(HIGHLIGHT_OPACITY)); shown.clearPreview();
});

test("stroke-link preview renders styled target outlines above owned marker coverage and includes nib extents in its viewport", () => {
  const engine = makeEngine(), source = createStroke([{x:200,y:0},{x:220,y:0}],{id:"source"}), target = handwriting("target");
  engine.document.addWetStroke(source); engine.document.addWetStroke(target); engine.widths.set([target.id], 50);
  engine.addHighlight([{x:20,y:20},{x:80,y:20}]); const link = engine.links.create([source.id],[target.id]);
  const h = harness(engine), preview = new StrokeLinkPreview({view:h.view}), before = engine.serialize();
  preview.open(link, {left:200,right:220,top:100,bottom:120});
  const svg = allElements(preview.element).find(element => element.tagName === "svg"), paths = svg.children.filter(element => element.tagName === "path");
  expect(paths).toHaveLength(2); expect(paths[0].attributes.fill).toBe(HIGHLIGHT_COLOR);
  expect(paths[1].attributes).toMatchObject({d:prepareStrokePath(target,4.875).d,fill:"#2255aa",stroke:"none"});
  const [x,y,width,height] = svg.attributes.viewBox.split(" ").map(Number), box = highlightCoverage(engine.highlights.all).bounds, ink = inkPaintedBounds(target,4.875);
  expect(x).toBeLessThanOrEqual(Math.min(box.minX,ink.minX)); expect(y).toBeLessThanOrEqual(Math.min(box.minY,ink.minY));
  expect(x+width).toBeGreaterThanOrEqual(Math.max(box.maxX,ink.maxX)); expect(y+height).toBeGreaterThanOrEqual(Math.max(box.maxY,ink.maxY));
  expect(engine.serialize()).toBe(before); preview.close();
  h.view.flashcards.concealedPolygons = () => [[{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100}]];
  preview.open(link, {left:200,right:220,top:100,bottom:120});
  expect(allElements(preview.element).some(element => element.tagName === "svg")).toBe(false);
  expect(preview.element.children.at(-1).textContent).toContain("Цель скрыта"); preview.close();
});
