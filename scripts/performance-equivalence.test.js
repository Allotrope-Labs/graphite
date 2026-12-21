const {test,expect}=require('bun:test');
require('../engine/i18n').setLanguage('ru');
const {GraphiteEngine}=require('../engine');
const {stressDocument,contact}=require('./document-fixture');
const {drain}=require('../engine/cooperative');

test('sliced page reader preserves native JSON semantics across array and escape boundaries',()=>{
  const {parseSteps}=require('../engine/serialization');
  const tricky={nodes:[{s:'[},"\\"',a:[[],{},'\\']},null,false,-0,1.2e-16,{},'🥕ж'],wetStrokes:[true],
    unknown:{nodes:[1,2,3],s:'"nodes":[},]'},end:42};
  const valid=[JSON.stringify(tricky),JSON.stringify(tricky,null,2),' {"nodes":[1,2],"nodes":[],"wetStrokes":[1]}',
    '{"nodes":[2],"n\\u006fdes":[3,4],"__proto__":true}', '{"nodes":[],"wetStrokes":[],"strokes":[{}]}',
    '[{"nodes":[123,0]}]', '{"nodes":[1,2],"wetStrokes":null}'];
  const invalid=['[1,]','[1,,2]','[,2]','[1,  ]','[1} ', '[{"x":2]]','[1,{} 2]','["bad\\q"]','[1e+,2]', '[0,1]false'];
  for(const budget of [1,2,4,11,31]) {
    for(const raw of valid) {
      const expected=JSON.parse(raw), deferred=new Map();
      expect(drain(parseSteps(raw,budget))).toEqual(expected);
      const page=drain(parseSteps(raw,budget,deferred));
      for(const [key,items] of deferred) page[key]=items.map(text=>JSON.parse(text));
      expect(page).toEqual(expected);
    }
    for(const value of invalid) expect(()=>drain(parseSteps(`{"nodes":${value}}`,budget))).toThrow();
  }
});

test('large staged pages honor duplicate keys and only use legacy ink when both final arrays are empty',()=>{
  const {GraphiteDocument}=require('../engine/document');
  const ink=JSON.stringify({id:'ink',points:[[4,3],[8,7]],createdAt:12});
  const node=`{"id":"field","createdAt":13,"strokes":[${ink}]}`;
  const extra={nodes:[{text:'\\"},] 🥕'.repeat(20000)}],wetStrokes:[null]};
  for(const [fields,id] of [
    [`"nodes":[${node}],"wetStrokes":[]`,'ink'],
    [`"nodes":[],"wetStrokes":[${ink}]`,'ink'],
    [`"nodes":[${node}],"n\\u006fdes":[],"wetStrokes":[${ink}],"wetStrokes":[]`,'legacy'],
    [`"nodes":[],"wetStrokes":[]`,'legacy']
  ]) {
    const raw=`{"future":${JSON.stringify(extra)},${fields},"strokes":[${ink.replace('ink','legacy')}]}`;
    const direct=GraphiteDocument.fromJSON(raw), staged=drain(GraphiteDocument.readSteps(raw,{sliced:true}));
    expect(staged.serialize()).toBe(direct.serialize());
    expect(staged.extraData.future).toEqual(extra);
    expect(staged.getContentStrokes().map(s=>s.id)).toEqual([id]);
  }
});

test('late JSON errors and cancellation during normalization leave the live page and undo/redo intact',()=>{
  const engine=new GraphiteEngine();
  engine.addStroke(...contact(0));engine.addStroke(...contact(1));engine.undo();
  const live=engine.document, before=engine.serialize();
  const check=()=>{
    expect(engine.document).toBe(live);expect(engine.serialize()).toBe(before);
    expect([engine.history.undoCount,engine.history.redoCount]).toEqual([1,1]);
  };
  for(const key of ['nodes','wetStrokes']) {
    const rows=Array.from({length:40},(_,i)=>{
      const stroke={id:`s${i}`,points:contact(i,{length:64})[0],createdAt:100+i};
      return JSON.stringify(key==='nodes'?{id:`n${i}`,strokes:[stroke]}:stroke);
    });
    const raw=`{"${key}":[${rows.join(',')},{"id":"late","bad":1e+}]}`;
    expect(raw.length).toBeGreaterThan(131072);
    const load=engine.prepareLoadSteps(raw);
    for(let i=0;i<20;i++)expect(load.next().done).toBe(false);
    load.return();check();
    expect(()=>drain(engine.prepareLoadSteps(raw))).toThrow('Повреждённый JSON Graphite');check();
    expect(()=>drain(engine.prepareLoadSteps(raw.slice(0,-1)+`,"${key}":[]}`))).toThrow('Повреждённый JSON Graphite');check();
  }
});

test('a staged open keeps both history branches live until committing a complete equivalent page',()=>{
  const page=stressDocument(459,{wet:4});
  page.unknownFuture={complex:['}],\\',true,null]};page.recognitionProfile={automaticFormatting:true,lineSensitivity:23};
  const raw=JSON.stringify(page),sync=new GraphiteEngine(),e=new GraphiteEngine();
  const info=sync.load(raw);
  e.addStroke(...contact(0));e.addStroke(...contact(1));e.undo();
  const before=e.serialize(),live=e.document, oldPipeline=e.pipeline;
  const untouched=()=>{
    expect(e.document).toBe(live);expect(e.pipeline).toBe(oldPipeline);expect(e.serialize()).toBe(before);
    expect([e.history.undoCount,e.history.redoCount]).toEqual([1,1]);
  };
  const aborted=e.prepareLoadSteps(raw);
  for(let i=0;i<80;i++)expect(aborted.next().done).toBe(false);
  aborted.return();untouched();
  expect(()=>drain(e.prepareLoadSteps(raw+'!'))).toThrow();untouched();
  const prepared=drain(e.prepareLoadSteps(raw));untouched();
  expect(e.installDocument(prepared)).toEqual(info);
  expect(e.serialize()).toBe(sync.serialize());
  expect([...e.document.grid.cells]).toEqual([...sync.document.grid.cells]);
  expect(e.document.grid.owners).toEqual(sync.document.grid.owners);
  expect(e.document.content.query({minX:0,minY:0,maxX:900,maxY:1200}).map(s=>s.id)).toEqual(
    sync.document.content.query({minX:0,minY:0,maxX:900,maxY:1200}).map(s=>s.id));
  expect([e.history.undoCount,e.history.redoCount]).toEqual([0,0]);
  e.addStroke(...contact(700));sync.addStroke(...contact(700));expect(e.serialize()).toBe(sync.serialize());
});

test('overlapping grid owners detach only at crossings, including after a worker transfer',()=>{
  const {VDBGrid}=require('../engine/vdb-grid');
  const grid=new VDBGrid(16);
  const keys=Array.from({length:1024},(_,x)=>`${x},0`);
  grid.registerCells('row',keys);
  expect(new Set(grid.cells.values()).size).toBe(1);
  const copy=Object.assign(new VDBGrid(16),structuredClone(grid));
  copy.registerCells('a',['0,0','1,0','1,1']);
  copy.registerCells('b',['0,0','1,1','2,0']);
  const bucket=key=>[...copy.cells.get(key)];
  expect(bucket('0,0')).toEqual(['row','a','b']);
  expect(bucket('1,0')).toEqual(['row','a']);
  expect(bucket('2,0')).toEqual(['row','b']);
  expect(bucket('3,0')).toEqual(['row']);
  copy.unregisterOwner('a');
  copy.registerCells('b',['1,0','1,1']);
  copy.unregisterOwner('row');
  expect([...copy.cells.keys()]).toEqual(['0,0','1,0','2,0','1,1']);
  expect([...copy.queryOwnersInCellRange(0,0,3,1)]).toEqual(['b']);
  copy.unregisterOwner('b');
  expect(copy.cells.size).toBe(0);
  expect(grid.getOwnerCells('row')).toEqual(new Set(keys));
});

test('local closing matches sparse dilation and erosion in insertion order, including distant and negative cells',()=>{
  const {closeCellSet,dilateCellSet,erodeCellSet}=require('../engine/geometry');
  let seed=184;
  const rand=n=>Math.floor(((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)*n);
  const cases=[[],['1,2'],['-3,-8','4,7','-1,0'],['-100000,0','100000,2'],['9007199254740990,3'],['-5,-5','244,244']];
  for(let i=0;i<48;i++)cases.push(Array.from({length:8+rand(64)},()=>`${rand(16)-9},${rand(12)-7}`));
  for(const row of cases)for(const radius of [0,.4,1,2.5,5]) {
    const cells=new Set(row);
    const expected=erodeCellSet(dilateCellSet(cells,radius),radius);
    expect([...closeCellSet(cells,radius)]).toEqual([...expected]);
    expect([...cells]).toEqual([...new Set(row)]);
  }
});

test('owned JSON ink preserves canonical samples and normalizes imported points without aliasing external inputs',()=>{
  const {normalizeStroke}=require('../engine/geometry');
  const {GraphiteDocument}=require('../engine/document');
  const points=[{x:20,y:40,pressure:.54,t:6},{x:21,y:44,pressure:.2,t:7,move:true}];
  const imported=[{y:20,x:14,t:0,pressure:0,move:false},{x:'4',y:21,pressure:5,extra:'discard'},null,[17,31,-1,24]];
  const strokes=[points,imported].map((samples,i)=>({id:'p'+i,points:samples,createdAt:12,originalStrokes:[{id:'original',points,createdAt:12}]}));
  const expected=strokes.map(normalizeStroke);
  const d=GraphiteDocument.fromJSON(JSON.stringify({nodes:[{id:'n',strokes}],wetStrokes:[]}));
  expect(JSON.stringify(d.nodes[0].strokes)).toBe(JSON.stringify(expected));
  points[0].x=700;
  expect(expected[0].points[0].x).toBe(20);
  expect(expected[1].originalStrokes[0].points[0].x).toBe(20);
});

test('indexed wave inheritance follows transitive contacts beyond the strip, excludes sketch bridges and honors ink order',()=>{
  const {inheritWaveColor} = require('../engine/alternative-targets');
  const e=new GraphiteEngine(),d=e.document;
  const line=(id,x,end,attrs={})=>({...d.createStroke([{x,y:60},{x:end,y:60}],{id}),...attrs});
  const wave={...d.createStroke([{x:20,y:80},{x:50,y:80}],{id:'w'}),primitive:'wave'};
  const bridge=line('bridge',80,190);
  for(const s of [line('remote',190,220,{color:'#007700'}),line('near',40,80,{color:'#ff8800'}),bridge,wave])d.addWetStroke(s);
  for (const sketch of [false,true]) {
    bridge.sketch=sketch;
    const full={...wave},indexed={...wave};
    inheritWaveColor(full,{strokes:d.getContentStrokes(),cellSize:16});
    inheritWaveColor(indexed,{index:d.content,cellSize:16});
    expect(indexed.color).toBe(full.color);expect(indexed.color).toBe(sketch?'#ff8800':'#007700');
  }
});

test('logical indexes follow live wet order, ambiguous aliases, history and replacement',()=>{
  const e=new GraphiteEngine(), d=e.document;
  const make=id=>({...d.createStroke([{x:10,y:20},{x:50,y:30}],{id}),originIds:['shared']});
  const saved=make('saved');
  d.addNode({id:'field',kind:'drawing',bbox:saved.bbox,strokes:[saved]});
  expect(e.links.resolve(['shared'])).toEqual([saved]);
  const wet=make('wet'); d.addWetStroke(wet);
  expect(e.links.resolve(['saved','shared','wet'])).toEqual([wet,saved]);
  expect(d.content.owner.get(saved)).toBe(d.nodes[0]);
  expect(d.content.query(wet.bbox)).toEqual([wet,saved]);
  const state=d.captureHistoryState();d.removeWetStroke('wet');
  expect(e.links.resolve(['shared'])).toEqual([saved]);
  d.restoreState(state);
  expect(e.links.resolve(['shared'])).toEqual(d.getContentStrokes());
  expect(d.content.find('saved')).not.toBe(saved);
});

test('retained pruning preserves alias order, ambiguous owners and references to unloaded reserves',()=>{
  const d=new GraphiteEngine().document;
  const make=id=>({...d.createStroke([{x:0,y:0},{x:50,y:0},{x:50,y:50},{x:0,y:50},{x:0,y:0}],{id}),
    primitive:'rectangle',originIds:['shared'],color:'#ff9900'});
  const wet=make('wet'),saved=make('saved'),reserved=make('reserved');
  d.addNode({id:'f',strokes:[saved],bbox:saved.bbox,primitive:'rectangle'});d.addWetStroke(wet);
  d.contentReserves=[{id:'r',nodes:[{id:'rf',strokes:[reserved]}],wetStrokes:[]}];d.retainedStrokeIds=['remote'];
  const {retainedIndex,retainedStrokes}=require('../engine/retained-content');
  const index=retainedIndex(d),ids=['reserved','shared','saved','remote'];
  expect(index.resolve(ids)).toEqual(retainedStrokes(d).filter(s=>require('../engine/stroke-identity').resolvesStroke(s,new Set(ids))));
  d.strokeColorGroups=[{id:'g',strokeIds:ids},{id:'claimed',strokeIds:['wet']}];
  d.flashcards=[{id:'ambiguous',ownerStrokeIds:['shared']},{id:'single',ownerStrokeIds:['reserved']}];
  d.strokeTags=[{id:'t',strokeIds:['remote','missing','reserved'],tags:['#ink']}];
  require('../engine/stroke-links').pruneStrokeLinks(d);
  expect(d.strokeColorGroups).toEqual([{id:'g',strokeIds:['wet','shared','saved','reserved','remote']}]);
  expect(d.flashcards.map(x=>x.id)).toEqual(['single']);
  expect(d.strokeTags[0].strokeIds).toEqual(['remote','reserved']);
  expect(d.content.resolve(['shared'])).toEqual([wet,saved]);
});

test('saved contact lookup preserves ties, future contacts and source order',()=>{
  const d=new GraphiteEngine().document;
  const make=(id,createdAt,sketch=false)=>d.createStroke([{x:20,y:10},{x:50,y:30}],{id,createdAt,sketch});
  const strokes=[make('older',10),make('a',60),make('b',60),make('newer',90,true)];
  strokes[2].originalStrokes=[make('o1',32),make('o2',52),make('o3',60)];
  d.addNode({id:'f',strokes,bbox:strokes[0].bbox});
  expect(d.content.savedContacts.map(x=>x.item.id)).toEqual(['b','newer']);
  const wet=make('wet',60);d.addWetStroke(wet);
  for (const time of [5,10,20,60,89,99]) {
    const latest=d.getContentStrokes().filter(x=>!x.sketch&&x.createdAt<=time).sort((a,b)=>b.createdAt-a.createdAt)[0]||null;
    expect(d.content.latestInkAt(time)).toBe(latest);
  }
  strokes[2].originalStrokes=[make('future',120)];d.invalidateContent();
  expect(d.content.savedContacts).toBeNull();
});

test('indexed enclosure selection agrees with full VDB and ink coverage including explicit owners',()=>{
  const {expandEllipseToStrokes}=require('../engine/primitives');
  const e=new GraphiteEngine(),d=e.document;
  const shape={cx:200,cy:200,rx:64,ry:31,rotation:.47};
  const loop={...d.createStroke([{x:136,y:200},{x:264,y:200}],{id:'loop'}),primitive:'ellipse',ellipse:shape};
  d.addWetStroke(loop);
  for(let i=0;i<60;i++) {
    const x=50+i*21, s=d.createStroke([{x,y:201},{x:x+16,y:229}],{id:`s${i}`});
    if(i===21)s.ellipseId=loop.id;
    d.addNode({id:`field-${i}`,kind:'drawing',bbox:s.bbox,strokes:[s]});
  }
  const groups=d.getEllipseContentGroups();
  const full=expandEllipseToStrokes(shape,groups.flatMap(g=>g.strokes).filter(s=>s!==loop),{baseEllipse:shape,ellipseId:loop.id,groups});
  expect(e.adaptEllipses()).toBe(1);
  expect(loop.ellipse).toEqual(full.ellipse);
  expect(loop.points).toEqual(full.points);
});

test('stress contacts reproduce the document through history, grid rebuild and cooperative save',()=>{
  const e=new GraphiteEngine({cellSize:16,paddingCells:1,smoothingCells:3,blockingMaxGapCells:16,deferPrimitives:true});
  const raw=JSON.stringify(stressDocument(0));e.load(raw);e.setCanvas({mode:'free-dots'});
  const initial=e.serialize();
  for(let i=0;i<16;i++)e.addStroke(...contact(i,{handwriting:true}));
  const d=e.document, written=e.serialize(),owners=structuredClone(d.grid.owners);
  expect(drain(d.serializeSteps())).toBe(written);
  for(let i=0;i<16;i++)e.undo();expect(e.serialize()).toBe(initial);
  for(let i=0;i<16;i++)e.redo();expect(e.serialize()).toBe(written);
  expect(d.grid.owners).toEqual(owners);
  d.rebuildIndexesAndGrid();expect(d.grid.owners).toEqual(owners);
});

test('non-adjacent field patches, speculative append and rename preserve the redo branch and retention',()=>{
  const e=new GraphiteEngine({automaticFormatting:false}), d=e.document;
  e.setCanvas({mode:'free-dots'});
  for(let i=0;i<12;i++) {
    const s=d.createStroke([{x:i*80,y:100},{x:i*80+16,y:117}],{id:`s${i}`});
    d.addNode({id:`n${i}`,kind:'drawing',bbox:s.bbox,strokes:[s],createdAt:10+i});
  }
  d.fileLinks=[{id:'g',sourceStrokeIds:['s3'],targets:[{id:'target',linkText:'Path',alias:''}]}];
  const start=e.serialize();
  e.tools.mergeFields(['n2','n7']);
  const end=e.serialize();
  expect(e.history.entries[0].before.nodes.length).toBeLessThan(12);
  e.undo(); expect(e.serialize()).toBe(start);
  const checkpoint=e.history.checkpoint(), bytes=e.history.bytes;
  e.addStroke([{x:20,y:20}],{preserveInk:true});
  const entry=e.history.entries.at(-1);
  expect(e.history.rollback(checkpoint,entry)).toBe(true);
  expect(d.retractWetAppend(entry.before,entry.after)).toBe(true);
  expect(e.history.bytes).toBe(bytes);
  e.files.rebase(()=>({linkText:'Moved'}));
  e.redo();expect(e.serialize()).toBe(end.replace('Path','Moved'));
  e.undo();expect(e.serialize()).toBe(start.replace('Path','Moved'));
  e.addStroke([{x:50,y:40}],{preserveInk:true});
  const recounted=new (require('../engine/history').HistoryStack)();
  for (const item of e.history.entries) recounted.retain(item);
  expect(recounted.bytes).toBe(e.history.bytes);
  expect(recounted.retained).toEqual(e.history.retained);
});

test('cooperative save tracks field order, replaced geometry, metadata, undo and interrupted output',()=>{
  const e=new GraphiteEngine({automaticFormatting:false}), d=e.document;
  const check=()=>expect(drain(d.serializeSteps())).toBe(d.serialize());
  for(let i=0;i<6;i++) {
    const s=d.createStroke([{x:10+i*60,y:40},{x:15+i*60,y:65}],{id:`s${i}`});
    d.addNode({id:`n${i}`,kind:'drawing',bbox:s.bbox,strokes:[s]});
  }
  check(); check();
  const s=d.nodes[0].strokes[0];s.color='#552288';s.points=s.points.map(p=>({...p,pressure:.345}));
  d.nodes[4].recognizedText='запись ✨';d.nodes.reverse();d.rebuildIndexesAndGrid();check();
  const iterator=d.serializeSteps();iterator.next();iterator.return();
  delete s.color;check();
  e.tools.mergeFields(['n0','n4']);check();e.undo();check();e.redo();check();
});

test('scrolling a large page remounts exact ink, preserves selected fields and lazily displays VDB',()=>{
  const v=require('./view-fixture').makeView(), d=v.engine.document;
  for(let i=0;i<310;i++) {
    const s=d.createStroke([{x:30,y:i*50},{x:55,y:i*50+10}],{id:`i${i}`});
    d.addNode({id:`n${i}`,kind:'drawing',bbox:s.bbox,strokes:[s],createdAt:10+i});
  }
  const first={minX:0,minY:0,maxX:800,maxY:1000},last={...first,minY:14500,maxY:15500};
  v.renderAll();
  const start=v.engine.serialize(),path=v.strokePaths.get('i1').getAttribute('d');
  expect(v.renderedNodes.has('n300')).toBe(false);
  expect(v.debugGroup.querySelector('.graphite-vdb-cell')).toBeNull();
  v.toolHost.selectedIds=['n1']; v.syncNodeWindow(last);
  expect(v.strokePaths.has('i1')).toBe(true);expect(v.strokePaths.has('i2')).toBe(false);
  expect(v.strokePaths.has('i300')).toBe(true);
  v.preferences={showVdb:true}; v.syncVdbVisibility();
  expect(v.debugGroup.querySelector('.graphite-vdb-cell')).toBeTruthy();
  v.toolHost.selectedIds=[];v.syncNodeWindow(first);
  expect(v.strokePaths.get('i1').getAttribute('d')).toBe(path);
  expect(v.engine.serialize()).toBe(start);
  v.engine.configureRecognition({symbols:{enabled:true,mode:'suggest',samples:[]}});
  // Adding long paths changes the visible fraction. Use the same culling
  // policy on both sides of the incremental vs. cold render comparison.
  v.viewportMode='strokes';
  v.renderAll();
  expect(v.engine.symbolMatcher).toBeTruthy();
  const viewport=v.nodeViewport,neighbour=v.strokePaths.get('i1');
  for(let i=0;i<12;i++) {
    const [points,meta]=contact(i,{handwriting:true});
    // The stress contacts normally start outside the camera at x=4500.
    const dx=240+(i%4)*115-points[0].x;
    const s=v.engine.addStroke(points.map(p=>({...p,x:p.x+dx,y:p.y+Math.floor(i/4)*110})),meta);
    v.sketchMode=!!s.sketch;
    if(!s.sketch){v.alternativeMenu.strokeCompleted(s);v.symbolSuggestion.strokeCompleted(s);}
    v.syncStrokeChange();
    const owner=d.content.owner.get(s);
    expect(v.strokePaths.get(s.id)?.parentNode===v.renderedNodes.get(owner.id).nodeLayer).toBe(true);
    expect(v.nodeViewport===viewport && v.strokePaths.get('i1')===neighbour).toBe(true);
  }
  expect(d.wetStrokes).toHaveLength(0);
  const paths=()=>[...v.strokePaths].map(([id,el])=>[id,el.getAttribute('d'),el.getAttribute('class')]).sort((a,b)=>a[0].localeCompare(b[0]));
  const incremental=paths();v.renderAll();expect(paths()).toEqual(incremental);
});

test('a live join moves paths to the first layer without invalidating viewport indexes or neighbouring ink',()=>{
  for(const mode of ['full','nodes','strokes']){
    const v=require('./view-fixture').makeView(),d=v.engine.document;
    v.viewportMode=mode;
    for(const [id,x,y] of [['right',260,80],['middle',200,300],['left',20,80],['far',30,6000]]){
      const s=d.createStroke([{x,y},{x:x+10,y:y+1}],{id:`s-${id}`});
      d.addNode({id,kind:'text',strokes:[s],bbox:s.bbox,createdAt:10});
    }
    v.renderAll();
    const camera=v.viewportScheduler,stationary=v.strokePaths.get('s-middle');
    const fresh=v.engine.addStroke([{x:25,y:81},{x:270,y:81}],{id:'bridge',preserveInk:true});
    expect(v.engine.lastStrokeChange.field?.removed.map(n=>n.id)).toEqual(['left']);
    v.syncStrokeChange();
    expect(v.viewportScheduler===camera && v.strokePaths.get('s-middle')===stationary).toBe(true);
    expect(v.renderedNodes.has('left')).toBe(false);
    const owner=v.renderedNodes.get('right');
    expect(owner.entries.map(e=>e.stroke.id)).toEqual(['s-right','s-left',fresh.id]);
    for(const e of owner.entries)expect(v.strokePaths.get(e.stroke.id).parentNode===owner.nodeLayer).toBe(true);
    if(camera.ink)expect(camera.ink.records.get('s-left').node===d.getNode('right')).toBe(true);
    v.syncNodeWindow({minX:0,minY:5800,maxX:800,maxY:6600});
    v.syncNodeWindow({minX:0,minY:0,maxX:800,maxY:800});
    const paths=()=>[...v.nodeGroup.children].map(g=>[...g.children].map(p=>p.getAttribute('d')));
    const local=paths();v.renderAll();expect(paths()).toEqual(local);
  }
});

for(const mode of ['full','nodes','strokes','auto'])test(`recognition in ${mode} preserves unrelated SVG and replaces split and reused owners`,async()=>{
  for(const split of [true,false]){
    const v=require('./view-fixture').makeView(),e=v.engine,d=e.document;
    v.viewportMode=mode;v.preferences={...v.preferences,showVdb:true};
    e.configure({geometrySnap:false,gridSnap:false,automaticFormatting:true,arrowGestures:false});
    for(const [id,x,y] of [['old',34,110],['middle',60,500],['far',200,9000]]){
      if(id==='old'&&!split)continue;
      // Keep enough points offscreen for the same auto policy on a fresh
      // scheduler and on one that just returned from a long scroll.
      const points=Array.from({length:id==='far'?64:2},(_,i)=>({x:x+i,y:y+i}));
      const s=d.createStroke(points,{id,createdAt:10});
      if(id==='middle')s.comment=true;
      d.addNode({id:'n-'+id,strokes:[s],bbox:s.bbox,createdAt:10,kind:'text'});
    }
    d.rebuildIndexesAndGrid();
    const raw=e.addStroke([{x:20,y:100},{x:300,y:100}],{id:'fit'});
    const source=d.content.owner.get(raw);
    v.renderAll();
    const camera=v.viewportScheduler,stationary=v.strokePaths.get('middle');
    expect(stationary).toBeDefined();
    const result=await v.runFallback('settle');v.applyRecognitionPreview(result);
    expect(camera===v.viewportScheduler && v.strokePaths.get('middle')===stationary).toBe(true);
    const fitted=d.content.find('fit'),owner=d.content.owner.get(fitted);
    expect(fitted.primitive).toBe('line');expect(owner.id===source.id).toBe(!split);
    const verify=()=>{
      const rendered=v.renderedNodes.get(owner.id),path=v.strokePaths.get('fit');
      expect(rendered.entries[0].stroke===fitted && path.parentNode===rendered.nodeLayer).toBe(true);
      expect(v.pathCache.get('fit')?.path===path).toBe(true);
      if(split)expect(v.renderedNodes.get(source.id).entries.map(e=>e.stroke.id)).toEqual(['old']);
      if(camera.nodes)expect(camera.nodes.order.has(source)).toBe(false);
      if(camera.ink){
        expect(camera.ink.records.get('fit').node===owner).toBe(true);
        expect(camera.ink.index.query(fitted.bbox).filter(r=>r.stroke.id==='fit').map(r=>r.stroke)).toEqual([fitted]);
        expect(camera.ink.points).toBe(d.getContentStrokes().reduce((sum,s)=>sum+s.points.length,0));
      }
    };
    verify();
    v.syncNodeWindow({minX:0,minY:8900,maxX:800,maxY:9600});
    v.syncNodeWindow({minX:0,minY:0,maxX:800,maxY:800});verify();
    const svg=()=>[...v.nodeGroup.children].map(g=>[...g.children].map(p=>[p.getAttribute('d'),p.getAttribute('class')]));
    const local=svg();v.renderAll();expect(svg()).toEqual(local);
  }
});

test('incremental wet components agree with the full directed grid test after bridges, removals and grid changes',()=>{
  const {clusterStrokes}=require('../engine/clustering');
  const d=new GraphiteEngine({cellSize:16}).document,appendCache={};
  const check=()=>{
    const options={grid:d.grid,canvas:d.canvas,cellSize:d.cellSize,xRadiusFast:76,xRadiusSlow:34,yRadius:12};
    const ids=groups=>groups.map(group=>group.map(s=>s.id));
    expect(ids(clusterStrokes(d.wetStrokes,{...options,appendCache}))).toEqual(ids(clusterStrokes(d.wetStrokes,options)));
  };
  for (let i=0;i<32;i++) {
    const [points,meta]=contact(i,{dense:true,length:15});
    d.addWetStroke(d.createStroke(points,{...meta,sketch:false}));check();
  }
  d.removeWetStroke('contact-5');check();
  d.canvas=require('../engine/paper').normalizeCanvas({...d.canvas,mode:'a4-grid',widthCells:15});check();
  d.wetStrokes.reverse();d.rebuildIndexesAndGrid();check();
});

test('wet components notice owner extensions, changed timestamps and grids without an owner map',()=>{
  const {clusterStrokes}=require('../engine/clustering');
  const d=new GraphiteEngine({cellSize:16}).document,appendCache={},grid=d.grid;
  const stroke=(id,x,t)=>d.createStroke([{x,y:20,t},{x:x+8,y:22,t:t+2}],{id,createdAt:t});
  const a=stroke('early',10,10),b=stroke('later',65,150),strokes=[a,b];
  const count=()=>clusterStrokes(strokes,{grid,appendCache,xRadiusFast:76,xRadiusSlow:34,yRadius:12,fastTimeGapMs:400}).length;
  grid.registerCells('early',['0,1']);grid.registerCells('later',['100,100']);expect(count()).toBe(2);
  grid.registerCells('later',['4,1']);expect(count()).toBe(1);
  b.points[0].t=900;b.points[1].t=902;expect(count()).toBe(2);
  b.points[0].t=160;b.points[1].t=162;expect(count()).toBe(1);
  const queryOnly={queryOwnersInBBox:()=>new Set()};
  expect(clusterStrokes(strokes,{grid:queryOnly,appendCache})).toHaveLength(2);
  expect(clusterStrokes([],{grid,appendCache})).toEqual([]);
});

test('raw enclosure cells follow plain, mixed and composite fields through edits and paper changes',()=>{
  const e=new GraphiteEngine({cellSize:16,blockingMaxGapCells:12}),d=e.document;
  const {bboxOfStrokes,cellPairs}=require('../engine/geometry');
  const ink=(x,y,id)=>d.createStroke([{x,y},{x:x+10,y:y+17}],{id});
  const a=ink(49,50,'a'), b=ink(154,50,'b'), c=ink(216,50,'c');
  d.addNode({id:'f',kind:'drawing',strokes:[a,b],bbox:bboxOfStrokes([a,b])});
  d.addNode({id:'g',kind:'drawing',strokes:[c],bbox:c.bbox});
  const check=()=>{
    const groups=d.getEllipseContentGroups([],d.nodes);
    d.nodeCellCache=new WeakMap();
    const reference=d.nodes.flatMap(node=>{
      const strokes=node.strokes.filter(s=>!s.sketch);
      if(!strokes.length)return [];
      const input=strokes.length===node.strokes.length?node:{strokes};
      return [cellPairs(d.computeNodeCells(input,{applyBarriers:false,applyEllipseClip:false}))];
    });
    expect(groups.map(x=>x.vdb.cells)).toEqual(reference);
  };
  d.rebuildIndexesAndGrid();
  const g=d.getNode('g');
  expect(d.enclosureCells(g,g.strokes)).toBe(g.vdb.cells);
  const original=structuredClone(g.vdb.cells);
  c.points=c.points.map(p=>({...p,x:p.x+160}));
  expect(d.enclosureCells(g,g.strokes)).not.toEqual(original);
  expect(g.vdb.cells).toEqual(original);
  c.points=c.points.map(p=>({...p,x:p.x-160}));
  check(); b.sketch=true;check();delete b.sketch;check();
  a.points=a.points.map(p=>({...p,y:p.y+97}));check();
  d.canvas=require('../engine/paper').normalizeCanvas({...d.canvas,mode:'a4-grid',widthCells:10});check();
  d.smoothingCells=0;d.blockingMaxGapCells=0;check();
  e.tools.mergeFields(['f','g']);check();e.undo();check();e.redo();check();
});

test('replayed plain ink keeps exact VDB without a second recognition rebuild',()=>{
  const e=new GraphiteEngine({deferPrimitives:true,scratchErase:false}),d=e.document;
  const raw=d.createStroke(...contact(0));raw.pendingPrimitive=true;d.addWetStroke(raw);
  const original=d.rebuildGridSteps;
  let rebuilds=0;
  d.rebuildGridSteps=function*(){rebuilds++;return yield* original.call(this);};
  e.preparePrimitiveStrokes();
  expect(rebuilds).toBe(1);
  const before=e.serialize(),owners=structuredClone(d.grid.owners),cells=structuredClone(d.grid.cells);
  d.rebuildIndexesAndGrid();
  expect(d.grid.owners).toEqual(owners);expect(d.grid.cells).toEqual(cells);expect(e.serialize()).toBe(before);
});

test('a fitted wet barrier and a saved ellipse growing in the same pass use current cells and owners',()=>{
  const e=new GraphiteEngine({deferPrimitives:true,scratchErase:false,cellSize:16}),d=e.document;
  e.setCanvas({mode:'free-dots'});
  const shape={cx:180,cy:140,rx:50,ry:40,rotation:0};
  const points=Array.from({length:65},(_,i)=>({x:180+50*Math.cos(Math.PI*i/32),y:140+40*Math.sin(Math.PI*i/32)}));
  const attrs={primitive:'ellipse',ellipse:shape,ellipseBase:{...shape},barrier:true};
  const loop=Object.assign(d.createStroke(points,{id:'loop'}),attrs);
  d.addNode({id:'saved',kind:'shape',bbox:loop.bbox,strokes:[loop],...attrs});
  const tail=d.createStroke([{x:180,y:140},{x:310,y:150}],{id:'tail',preserveInk:true});
  tail.ellipseId=loop.id;d.addWetStroke(tail);
  const line=d.createStroke(Array.from({length:121},(_,i)=>({x:600+i*2.5,y:250+6*Math.sin(i/120*Math.PI),t:9000+i*16})),{id:'line'});
  d.addWetStroke(line);d.rebuildIndexesAndGrid();e.preparePrimitiveStrokes();
  expect(loop.ellipse.rx).toBeGreaterThan(50);expect(d.getWetStroke('line').primitive).toBe('line');
  const snapshot=()=>[e.serialize(),[...d.barrierCells].sort(),[...d.grid.owners].map(([id,v])=>[id,[...v]]),
    [...d.grid.cells].map(([id,v])=>[id,[...v]]).sort(([a],[b])=>a.localeCompare(b))];
  const actual=snapshot();d.nodeFieldCache=new WeakMap();d.nodeCellCache=new WeakMap();d.enclosureCellCache=new WeakMap();
  d.rebuildIndexesAndGrid();expect(snapshot()).toEqual(actual);
});

test('blocked and smoothed field caches agree with fresh geometry in either request order',()=>{
  const e=new GraphiteEngine({cellSize:16,smoothingCells:1,blockingMaxGapCells:16}),d=e.document;
  const strokes=[16,160].map(x=>d.createStroke([{x,y:20},{x:x+3,y:37}]));
  const node={id:'field',strokes,kind:'drawing',bbox:require('../engine/geometry').bboxOfStrokes(strokes)};
  const cells=applyBlocking=>[...d.computeNodeCells(node,{applyBlocking})];
  const expected=cells(true);d.nodeCellCache=new WeakMap();const raw=cells(false);
  expect(expected.length).toBeGreaterThan(raw.length);
  for (const first of [true,false]) {
    d.nodeCellCache=new WeakMap();
    for (const value of [first,!first,first])expect(cells(value)).toEqual(value?expected:raw);
  }
});

test('appending to a dense wet cluster reuses only the unmodified raster before field processing',()=>{
  const d=new GraphiteEngine({cellSize:8,smoothingCells:1,blockingMaxGapCells:3}).document;
  const node={strokes:[]};
  const compare=()=>{
    const raw={applyBarriers:false,applyEllipseClip:false};
    const expected=d.computeNodeCells(node,raw,{});
    expect([...d.computeNodeCells(node,{...raw,wetCluster:true},{})]).toEqual([...expected]);
  };
  for(let i=0;i<12;i++){
    const [points,meta]=contact(i,{dense:true,handwriting:true});
    node.strokes.push(d.createStroke(points,{...meta,sketch:false}));compare();
  }
  node.strokes[0].sketch=true;compare();
  node.strokes[2].points=node.strokes[2].points.map(p=>({...p,x:p.x+.25,y:p.y-54}));compare();
  d.configure({cellSize:16,smoothingCells:0,blockingMaxGapCells:0});compare();
});

test('reused ellipse measurements track the original loop, displayed paths, groups and explicit ownership',()=>{
  const {expandEllipseToStrokes}=require('../engine/primitives');
  const loop={cx:0,cy:0,rx:30,ry:20,rotation:0}, cache=new WeakMap();
  const line=(x,y)=>[{x,y},{x:x+5,y:y+1}], stroke={id:'ink',points:line(34,0)};
  const group={strokes:[stroke],vdb:{cells:[[25,25]],cellSize:4}};
  const options={baseEllipse:loop,ellipseId:'loop',maxExpansionScale:2,clearancePx:1,groups:[group]};
  const check=()=>{
    const reference=expandEllipseToStrokes(loop,[stroke],options);
    for(let i=0;i<2;i++)expect(expandEllipseToStrokes(loop,[stroke],{...options,coverageCache:cache})).toEqual(reference);
    return JSON.stringify(reference);
  };
  const outside=check();group.vdb={cells:[[0,0]],cellSize:4};expect(check()).not.toBe(outside);
  stroke.ellipseExclusions=['loop'];expect(check()).toBe(outside);delete stroke.ellipseExclusions;
  group.strokes=[];expect(check()).toBe(outside);
  options.enclosurePoints=[{x:0,y:-8},{x:50,y:-8},{x:50,y:8},{x:0,y:8}];expect(check()).not.toBe(outside);
  options.enclosurePoints=[];expect(check()).toBe(outside);
  stroke.points=line(29,0);expect(check()).not.toBe(outside);
  stroke.symbol={paths:[line(90,0)]};expect(check()).toBe(outside);
  delete stroke.symbol;stroke.arrow={shaft:line(0,18),head:line(2,21)};expect(check()).not.toBe(outside);
  stroke.arrow={shaft:line(90,0),head:line(92,1)};expect(check()).toBe(outside);
  stroke.ellipseId='loop';expect(check()).not.toBe(outside);delete stroke.ellipseId;
  delete stroke.arrow;check();loop.rotation=Math.PI/2;check();loop.cx=12;loop.rx=22;check();
});

test('same-pass ellipse growth includes new overlaps without scanning distant fields',()=>{
  const {EllipseGroups}=require('../engine/content-index');
  const ring={id:'ring',ellipse:{cx:0,cy:0,rx:30,ry:20,rotation:0}};
  const field=(id,x)=>({strokes:[{id,ellipse:{cx:x,cy:0,rx:5,ry:5,rotation:0},points:[{x:x-5,y:0},{x:x+5,y:0}]}],vdb:{cells:[],cellSize:8}});
  const old=field('old',10), far=field('far',1000), next=field('next',50), owned=field('owned',300), vdb=field('vdb',80);
  owned.strokes[0].ellipseId=ring.id;
  vdb.vdb.cells=[[2,1]];
  const groups=new EllipseGroups([old,far,next,owned,vdb]);
  const query=grown=>groups.query(ring,grown).map(group=>group.strokes[0].id);
  expect(query([])).toEqual(['old','owned','vdb']);
  next.strokes[0].points=[{x:25,y:0},{x:55,y:0}];
  expect(query([far.strokes[0],next.strokes[0]])).toEqual(['old','next','owned','vdb']);
});

test('growing an ellipse after refocus stays local and restores clipped fields, barriers and paths through undo and redo',()=>{
  const v=require('./view-fixture').makeView(),e=v.engine,d=e.document;
  e.setCanvas({mode:'free-dots'});
  const shape={cx:180,cy:140,rx:50,ry:40,rotation:0};
  const loop=Array.from({length:65},(_,i)=>({x:180+50*Math.cos(Math.PI*i/32),y:140+40*Math.sin(Math.PI*i/32)}));
  const field=(id,points,attrs={})=>{
    const s={...d.createStroke(points,{id}),...attrs};
    d.addNode({id:`n-${id}`,kind:attrs.primitive?'shape':'drawing',bbox:s.bbox,strokes:[s],...attrs});
  };
  field('loop',loop,{primitive:'ellipse',ellipse:shape,ellipseBase:{...shape},barrier:true});
  field('barrier',[{x:230,y:70},{x:230,y:260}],{primitive:'line',barrier:true});
  for(let i=0;i<270;i++)field(`ink-${i}`,[{x:215,y:140+i*40},{x:245,y:144+i*40}]);
  d.rebuildIndexesAndGrid();v.renderAll();
  const viewport=v.nodeViewport;
  v.onWindowBlur();v.flashcards.resume();
  const start=e.serialize(), grid=()=>[...d.grid.owners.keys()].map(id=>[id,[...d.grid.owners.get(id)]]);
  const cells=()=>[...d.grid.cells].map(([k,ids])=>[k,[...ids]]).sort(([a],[b])=>a.localeCompare(b));
  const s=e.addStroke([{x:180,y:140},{x:310,y:150}],{id:'tail',preserveInk:true});
  expect(s.ellipseId).toBe('loop');expect(e.lastStrokeChange.grownFields.size).toBeLessThan(30);
  expect(e.history.entries[0].before.nodes.map(node=>node.id)).toEqual(['n-loop','n-ink-0']);
  expect(d.content.owner.get(s).id).toBe('n-ink-0');
  const sync=v.syncNodeWindow.bind(v),updates=[];
  v.syncNodeWindow=(...args)=>{updates.push(args[3]);return sync(...args);};
  v.syncStrokeChange();const path=v.strokePaths.get('loop').getAttribute('d');
  expect(v.nodeViewport===viewport).toBe(true);
  expect(updates).toHaveLength(1);
  for(const node of e.lastStrokeChange.grownFields)expect(updates[0].has(node)).toBe(true);
  const end=e.serialize(), owners=grid(), buckets=cells(), barriers=[...d.barrierCells].sort();
  expect(d.content.query({minX:300,maxX:330,minY:135,maxY:165}).map(s=>s.id)).toContain('loop');
  d.nodeFieldCache=new WeakMap();d.rebuildIndexesAndGrid();v.renderAll();
  expect(v.strokePaths.get('loop').getAttribute('d')).toBe(path);
  expect(grid()).toEqual(owners);expect(cells()).toEqual(buckets);expect([...d.barrierCells].sort()).toEqual(barriers);
  expect(e.serialize()).toBe(end);e.undo();expect(e.serialize()).toBe(start);e.redo();expect(e.serialize()).toBe(end);
  expect(grid()).toEqual(owners);expect(cells()).toEqual(buckets);
});

test('one contact grows two non-adjacent ellipses without scanning unrelated fields and round-trips their order',()=>{
  const e=new GraphiteEngine({cellSize:8,smoothingCells:0}),d=e.document;
  e.setCanvas({mode:'free-dots'});
  const loop=(id,cx)=>{
    const ellipse={cx,cy:140,rx:50,ry:40,rotation:0};
    const points=Array.from({length:65},(_,i)=>({x:cx+50*Math.cos(Math.PI*i/32),y:140+40*Math.sin(Math.PI*i/32)}));
    const attrs={primitive:'ellipse',ellipse,ellipseBase:{...ellipse},barrier:true};
    const s={...d.createStroke(points,{id}),...attrs};
    d.addNode({id:`n-${id}`,kind:'shape',strokes:[s],bbox:s.bbox,...attrs});
  };
  let reads=0;
  loop('left',180);
  const remote=d.createStroke([{x:800,y:400},{x:840,y:405}],{id:'remote'});
  d.addNode({get id(){reads++;return 'middle';},kind:'drawing',strokes:[remote],bbox:remote.bbox});
  loop('right',210);
  d.rebuildIndexesAndGrid();e.adaptEllipses(null,true);
  const start=e.serialize();
  reads=0;
  e.addStroke([{x:195,y:140},{x:195,y:192}],{id:'tail',preserveInk:true});
  expect(reads).toBe(0);
  expect(d.nodes[0].ellipse.ry).toBeGreaterThan(40);
  expect(d.nodes[2].ellipse.ry).toBeGreaterThan(40);
  const owners=structuredClone(d.grid).owners, end=e.serialize();
  expect([...owners.keys()]).toEqual(['tail','n-left','middle','n-right']);
  e.undo();expect(e.serialize()).toBe(start);
  e.redo();expect(e.serialize()).toBe(end);
  expect([...d.grid.owners]).toEqual([...owners]);
});

test('wet preview retains ordered SVG runs across insertions, removals, scale and visibility changes',()=>{
  const v=require('./view-fixture').makeView();
  v.preferences={showVdb:true};v.syncVdbVisibility();
  const {cellPairs,pairsToCellSet,mergeCellRuns}=require('../engine/geometry');
  const render=(cells,cellSize=8)=>{
    const boundary=cellPairs(new Set(cells));
    v.engine.getWetVdbPreview=()=>({boundary,cellSize});v.renderWetVdbPreview();
    const rects=Array.from(v.wetPreviewLayer?.children||[]);
    const expected=mergeCellRuns(pairsToCellSet(boundary)).map(({start,end,cy})=>
      [start*cellSize,cy*cellSize,(end-start+1)*cellSize,cellSize,'4 3'].map(String));
    expect(rects.map(r=>['x','y','width','height','stroke-dasharray'].map(k=>String(r.getAttribute(k))))).toEqual(expected);
    return rects;
  };
  const first=render(['-1,0','0,0','3,0','1,2']);
  const second=render(['-1,0','0,0','2,0','3,0','5,-2','1,2']);
  expect(second[1]).toBe(first[0]);expect(second[3]).toBe(first[2]);expect(second[2]).not.toBe(first[1]);
  expect(render(['1,2'],16)[0]).not.toBe(first[2]);
  v.preferences.showVdb=false;v.syncVdbVisibility();v.renderWetVdbPreview();expect(v.wetPreviewLayer).toBeNull();
  v.preferences.showVdb=true;v.syncVdbVisibility();expect(v.wetPreviewLayer.children).toHaveLength(1);
  render([]);expect(v.wetPreviewLayer).toBeNull();
});

test('renderer sections stop after the last active transition and clear all timing marks',async()=>{
  const {pacedFrames}=require('./renderer-frames'),previous=globalThis.window;
  let time=0;
  try {
    globalThis.window={document:new EventTarget(),requestAnimationFrame(fn){queueMicrotask(()=>fn(time+=7));}};
    const steps=[];
    const {intervals,label}=await pacedFrames('transition-test',360,i=>steps.push(i),()=>time>=28);
    expect(steps).toEqual([0,1,2]);expect(intervals).toEqual([7,7,7]);
    expect(performance.getEntriesByType('mark').some(e=>e.name.startsWith(label))).toBe(false);
  } finally { if(previous===undefined)delete globalThis.window;else globalThis.window=previous; }
});

test('chunked UTF-8 exactly preserves repeated fields, Unicode and JSON escapes',()=>{
  const {encodeUtf8}=require('../engine/serialization'),e=new GraphiteEngine(),d=e.document;
  d.extraData.audit='Сохранение ✨ 🗒️ \ud800\n'.repeat(5000);
  for(let i=0;i<12;i++) {
    const s=d.createStroke(...contact(i,{handwriting:true}));
    d.addNode({id:`案-${i}`,kind:'drawing',bbox:s.bbox,strokes:[s]});
  }
  for (let i=0;i<2;i++) {
    const blocks=[],raw=drain(d.serializeSteps(blocks));expect(blocks.length).toBeGreaterThan(1);
    const bytes=drain(encodeUtf8(blocks));
    expect(new TextDecoder().decode(bytes)).toBe(d.serialize());expect(raw).toBe(d.serialize());
    d.nodes.reverse();
  }
});
