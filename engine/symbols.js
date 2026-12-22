const { SymbolMatcher } = require("./symbol-matcher");
const { DEFAULT_TEMPLATES } = require("./symbol-catalog");
const { computeBBox, bboxOfStrokes, boxesWithinDistance } = require("./geometry");
const { marginX, samePaperRegion } = require("./paper");
const { featherPaths, fitSymbolPaths } = require("./feather");
const { originIds, canCombineSources } = require("./stroke-identity");
const { sameInkKind, isComment } = require("./comment-ink");
const { replacementAllowed } = require("./symbol-admissibility");
const { bulletMotion, MAX_BULLET_SIZE_PX } = require("./bullet-guard");

// Longer than the 1.5s preview delay so a deliberate pause between pen paths
// does not permanently split a multi-stroke marker.
const MAX_GAP_MS = 4000;

function cleanSymbolPaths(symbol, bbox, cellSize) {
  const feather = featherPaths(symbol, bbox);
  if (feather) return feather;
  const template = DEFAULT_TEMPLATES.templates.find((item) => item.symbol === symbol);
  const size = Math.max(Math.min(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY) * .9, cellSize * .13);
  const cx = (bbox.minX + bbox.maxX) / 2, cy = (bbox.minY + bbox.maxY) / 2;
  if (symbol === "•") return [Array.from({ length: 17 }, (_, i) => ({
    x: cx + size / 2 * Math.cos(i * Math.PI / 8), y: cy + size / 2 * Math.sin(i * Math.PI / 8)
  }))];
  return fitSymbolPaths(template.strokes,bbox,!["{","}"].includes(symbol));
}

function symbolReplacement(strokes, match, box, cellSize) {
  const paths = cleanSymbolPaths(match.symbol, box, cellSize);
  const points = paths.flatMap((path, pathIndex) => path.map((point, index) => ({
    ...point, pressure: .5, t: 0, ...(pathIndex && !index ? { move: true } : {})
  })));
  const originals = require("./ink-sources").inkSources(strokes).map(stroke => ({ id: stroke.id, createdAt: stroke.createdAt,
    ...(stroke.originIds ? { originIds:stroke.originIds } : {}),
    ...(stroke.color ? { color: stroke.color } : {}),
    ...(stroke.ink ? { ink: stroke.ink } : {}),
    ...(stroke.inkDynamics ? { inkDynamics: stroke.inkDynamics } : {}),
    ...(isComment(stroke) ? { comment: true } : {}),
    startedAt: stroke.startedAt ?? stroke.createdAt - Math.max(0, (stroke.points.at(-1)?.t || 0) - (stroke.points[0]?.t || 0)),
    points: stroke.points.map(point => ({ ...point })) }));
  return require("./ink-style").inheritCanonicalInk({ id: strokes[0].id, originIds:originIds(strokes), createdAt: strokes.at(-1).createdAt, points, bbox: computeBBox(points),
    ...(strokes[0].ellipseId&&strokes.every(stroke=>stroke.ellipseId===strokes[0].ellipseId)?{ellipseId:strokes[0].ellipseId,
      ...(strokes.every(stroke=>stroke.ellipseGrowthBound)?{ellipseGrowthBound:true}:{})}:{}),
    ...(strokes[0].color ? { color: strokes[0].color } : {}),
    ...(isComment(strokes[0]) ? { comment: true } : {}),
    primitive: "symbol", symbol: { value: match.symbol, paths, originalStrokes: originals,
      confidence: match.confidence, source: match.source } }, strokes);
}

function recognizeSymbolStrokes(document, matcher, options = {}) {
  return require("./cooperative").drain(recognizeSymbolSteps(document,matcher,options));
}
function* recognizeSymbolSteps(document, matcher, options = {}) {
  const proposeOnly = options.proposeOnly ?? matcher.settings.mode === "suggest";
  const cellSize = document.cellSize;
  const maxSize = Math.max(cellSize * 5, matcher.calibratedMaxSize);
  const startedAt = (stroke) => stroke.startedAt ?? stroke.createdAt - Math.max(0,
    (stroke.points.at(-1)?.t || 0) - (stroke.points[0]?.t || 0));
  // Creation is the ownership boundary, not the presence of retained samples.
  // Drafts may be extended by snapping, never reclassified as glyphs.
  const raw = document.wetStrokes.filter(stroke => !stroke.primitive && !stroke.preserveInk);
  if (!raw.length) return 0;
  matcher.scanStates ||= new WeakMap();
  const metadata=[proposeOnly,document.separations,document.retainedStrokeIds,
    document.strokeLinks,document.strokeTags,document.flashcards,document.strokeWidthModifiers,
    document.fileLinks,document.strokeColorGroups,document.markdownEmbeds,document.contentReserves,document.webLinks];
  const scanKey=`${cellSize}:${document.canvas.mode}:${marginX(document.canvas)}:${!!options.final}`;
  const previousScan=matcher.scanStates.get(document);
  const scanWetIds=new Set(document.wetStrokes.map(stroke=>stroke.id));
  const signature=stroke=>[stroke.points,stroke.primitive,stroke.preserveInk,stroke.writingText,stroke.pendingPrimitive,stroke.color,stroke.comment,
    stroke.createdAt,stroke.startedAt,stroke.originIds,scanWetIds.has(stroke.id),options.protectedStrokeIds?.has(stroke.id)];
  const content=document.getContentStrokes();
  const current=new Map(content.map(stroke=>[stroke.id,{refs:signature(stroke),box:stroke.bbox}]));
  let dirty=null;
  if(previousScan?.key===scanKey&&metadata.every((v,i)=>v===previousScan.metadata[i])){
    dirty=[];
    for(const [id,item] of current){const old=previousScan.strokes.get(id);if(!old||item.refs.some((v,i)=>v!==old.refs[i]))dirty.push(item.box,...(old?[old.box]:[]));}
    for(const [id,item] of previousScan.strokes)if(!current.has(id))dirty.push(item.box);
    if(!dirty.length){
      for(const id of previousScan.deferred)options.deferredBulletIds?.add(id);
      options.suggestions?.push(...previousScan.suggestions);return 0;
    }
    options.suggestions?.push(...previousScan.suggestions.filter(item=>!dirty.some(box=>boxesWithinDistance(box,item.bbox,maxSize+cellSize*2))));
  }
  // Converted symbols are final. Originals are retained only for explicit
  // restoration/undo, never fed back into automatic recognition.
  // Tall structural braces are single-stroke exceptions, never permission to
  // enlarge ordinary glyph groups or match an entire word as one symbol.
  const tallBraces=new Set(raw.filter(stroke=>
    Math.max(stroke.bbox.maxX-stroke.bbox.minX,stroke.bbox.maxY-stroke.bbox.minY)>maxSize&&
    matcher.isTallBrace([stroke],cellSize)).map(stroke=>stroke.id));
  const eligible = raw.filter((stroke) => !options.protectedStrokeIds?.has(stroke.id) &&
    (Math.max(stroke.bbox.maxX - stroke.bbox.minX, stroke.bbox.maxY - stroke.bbox.minY) <= maxSize||tallBraces.has(stroke.id)))
    .sort((a, b) => a.createdAt - b.createdAt);
  if (!eligible.length) return 0;
  const buckets = new Map(), large = [], bucketSize = cellSize * 2;
  const range = (box, margin = 0) => [Math.floor((box.minX - margin) / bucketSize), Math.floor((box.minY - margin) / bucketSize),
    Math.floor((box.maxX + margin) / bucketSize), Math.floor((box.maxY + margin) / bucketSize)];
  const wetIds = new Set(raw.map(stroke => stroke.id));
  const contextInk = raw.concat(document.getContentStrokes().filter(stroke => (!stroke.primitive||stroke.symbol||stroke.primitive==="wave") && !wetIds.has(stroke.id)));
  for (const ink of contextInk) {
    const [x0, y0, x1, y1] = range(ink.bbox);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 1024) { large.push(ink); continue; }
    for (let x = x0; x <= x1; x += 1) for (let y = y0; y <= y1; y += 1) {
      const key = `${x},${y}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(ink);
    }
  }
  const nearby = (box) => {
    const [x0, y0, x1, y1] = range(box, cellSize * 2);
    const found = new Set(large);
    for (let x = x0; x <= x1; x += 1) for (let y = y0; y <= y1; y += 1) {
      for (const stroke of buckets.get(`${x},${y}`) || []) found.add(stroke);
    }
    return [...found];
  };
  // A connected run wider than any allowed symbol is a word/line, not dozens
  // of overlapping symbol suffixes. Reject it once instead of matching every
  // suffix repeatedly on each pause in a large handwritten page.
  const parents = new Map(eligible.map((stroke) => [stroke, stroke]));
  const root = (stroke) => {
    let current = stroke;
    while (parents.get(current) !== current) current = parents.get(current);
    while (parents.get(stroke) !== stroke) { const next = parents.get(stroke); parents.set(stroke, current); stroke = next; }
    return current;
  };
  for (const stroke of eligible) for (const other of nearby(stroke.bbox)) {
    if(tallBraces.has(stroke.id)||tallBraces.has(other.id))continue;
    if (!parents.has(other) || stroke === other || !sameInkKind(stroke, other) || !boxesWithinDistance(stroke.bbox, other.bbox, cellSize * 0.4)) continue;
    if (Math.abs(stroke.createdAt - other.createdAt) > 4000 || !samePaperRegion(stroke, other, document.canvas)) continue;
    const a = root(stroke), b = root(other); if (a !== b) parents.set(a, b);
  }
  const components = new Map();
  for (const stroke of eligible) {
    const key = root(stroke), box = components.get(key);
    components.set(key, box ? { minX: Math.min(box.minX, stroke.bbox.minX), minY: Math.min(box.minY, stroke.bbox.minY),
      maxX: Math.max(box.maxX, stroke.bbox.maxX), maxY: Math.max(box.maxY, stroke.bbox.maxY) } : stroke.bbox);
  }
  const consumed = new Set();
  const context = group => {
    const box=bboxOfStrokes(group),ids=new Set(group.map(stroke=>stroke.id));
    const neighbours=nearby(box).filter(item=>!ids.has(item.id)&&sameInkKind(group[0],item)&&samePaperRegion(group[0],item,document.canvas));
    const inWord=neighbours.some(item=>boxesWithinDistance(box,item.bbox,cellSize*.4));
    const centerY=(box.minY+box.maxY)/2;
    const sameLine=item=>centerY>=item.bbox.minY-cellSize*.5&&centerY<=item.bbox.maxY+cellSize*.5;
    const isolated=!neighbours.some(item=>boxesWithinDistance(box,item.bbox,cellSize*2));
    const small=Math.max(box.maxX-box.minX,box.maxY-box.minY);
    const groupWriting=group.some(stroke=>stroke.writingText);
    if(small>MAX_BULLET_SIZE_PX)return {cellSize,inWord,groupWriting,isolated,bulletIntent:false,standaloneBullet:false,bulletLead:false};
    const bulletLead=!neighbours.some(item=>sameLine(item)&&
      ((item.bbox.maxX>=box.minX&&item.bbox.minX<=box.maxX)||
        (item.bbox.maxX<=box.minX&&box.minX-item.bbox.maxX<cellSize*2)))&&
      ((document.canvas.mode==="a4-grid"&&box.minX>=0&&box.maxX<=cellSize*3)||
        (isolated&&small>=cellSize*.18)||
        neighbours.some(item=>item.bbox.minX>=box.maxX+Math.max(1,cellSize*.12)&&
          item.bbox.minX-box.maxX<cellSize*2&&sameLine(item)));
    // Repeated punctuation or the dot of i is not a leading list marker.
    // Do not infer a bullet just because every tiny isolated tap is "alone".
    const listText=neighbours.some(item=>item.bbox.minX>=box.maxX+Math.max(2,cellSize*.25)&&
      item.bbox.minX-box.maxX<cellSize*2&&sameLine(item)&&
      Math.max(item.bbox.maxX-item.bbox.minX,item.bbox.maxY-item.bbox.minY)>=Math.max(cellSize*.6,small*.75));
    const punctuationRun=neighbours.some(item=>sameLine(item)&&
      Math.max(item.bbox.maxX-item.bbox.minX,item.bbox.maxY-item.bbox.minY)<cellSize*.45&&
      boxesWithinDistance(box,item.bbox,cellSize*1.2));
    const standaloneBullet=matcher.settings.standaloneBullets===true&&isolated&&!inWord;
    const right=neighbours.filter(item=>item.bbox.minX>box.maxX&&sameLine(item));
    const rightHeight=Math.max(cellSize*.6,...right.map(item=>item.bbox.maxY-item.bbox.minY));
    const motion=bulletMotion(group,cellSize);
    const attached=neighbours.some(item=>item.bbox.minX<=box.maxX+small*.3&&item.bbox.maxX>=box.minX-small*.3&&
      Math.max(0,item.bbox.minY-box.maxY,box.minY-item.bbox.maxY)<Math.max(cellSize*.75,small));
    // A list marker occupies the leading edge, is spatially separated from the
    // word, and is appreciably smaller than the writing (or an actual tap).
    // Writing-classified loops get no exception merely for having ink to their right.
    const bulletIntent=standaloneBullet||listText&&bulletLead&&!punctuationRun&&!attached&&
      (motion.tap||motion.loop&&small<=rightHeight*1.35)&&
      right.some(item=>item.bbox.minX-box.maxX>=Math.max(cellSize*.25,small*.3));
    return {cellSize,inWord,groupWriting,bulletIntent,standaloneBullet,inferredBullet:!listText&&!(document.canvas.mode==="a4-grid"&&box.maxX<=cellSize*3&&small<cellSize*.18),bulletLead:(listText||standaloneBullet)&&(bulletLead||standaloneBullet)&&!punctuationRun&&(small>=cellSize*.18||standaloneBullet||
      (document.canvas.mode==="a4-grid"&&box.maxX<=cellSize*3)||
      neighbours.some(item=>item.bbox.minX>box.maxX&&sameLine(item))),isolated};
  };
  let changed = 0;
  for (let end = eligible.length - 1; end >= 0; end -= 1) {
    yield;
    if(dirty&&!dirty.some(box=>boxesWithinDistance(box,eligible[end].bbox,maxSize+cellSize*2)))continue;
    if (consumed.has(eligible[end].id)) continue;
    const component = components.get(root(eligible[end]));
    let group = [], best = null;
    // A list marker is independent of the adjacent word, even if that word
    // makes the connected component too wide for general glyph recognition.
    const single=[eligible[end]],singleContext=context(single);
    if (eligible[end].writingText && !singleContext.bulletIntent) continue;
    // An undecided isolated marker remains RAW wet ink across compile/save.
    // This lets text written after a long pause supply context, without ever
    // reopening finalized nodes or borrowing originals from a primitive.
    if(!singleContext.bulletLead&&singleContext.isolated&&
      matcher.recognizeLegacy(single,{cellSize,bulletLead:true,standaloneBullet:true,geometryOnly:true})?.source==="geometry"){
      options.deferredBulletIds?.add(eligible[end].id);
    }
    if (singleContext.bulletLead) {
      const match=matcher.recognizeCandidate(single,{...singleContext,bulletOnly:true});
      if (match) best={strokes:single,match,box:eligible[end].bbox};
    }
    if(tallBraces.has(eligible[end].id)){
      const match=matcher.recognizeCandidate(single,singleContext);
      if(match&&["{","}"].includes(match.symbol))best={strokes:single,match,box:eligible[end].bbox};
      else continue;
    }
    if (!best && Math.max(component.maxX - component.minX, component.maxY - component.minY) > maxSize) continue;
    for (let start = best ? -1 : end; start >= 0 && group.length < 12; start -= 1) {
      yield;
      const stroke = eligible[start];
      if (!sameInkKind(stroke, eligible[end])) continue;
      if(tallBraces.has(stroke.id))continue;
      if (consumed.has(stroke.id) || (group.length && startedAt(group[0]) - stroke.createdAt > MAX_GAP_MS)) break;
      if (group.length && (!boxesWithinDistance(stroke.bbox, bboxOfStrokes(group), Math.max(cellSize * 1.2, matcher.calibratedGap)) ||
        !samePaperRegion(stroke, group[0], document.canvas))) break;
      group.unshift(stroke);
      const box = bboxOfStrokes(group);
      if (Math.max(box.maxX - box.minX, box.maxY - box.minY) > maxSize) break;
      const groupContext=context(group);
      if (groupContext.groupWriting && !groupContext.bulletIntent) continue;
      let match = matcher.recognizeCandidate(group, groupContext);
      // Two bars inside a three-bar run are not an approximation sign. Keep
      // the complete run available to ordinary geometry/text processing.
       if(match?.symbol==="≈"&&nearby(box).some(other=>sameInkKind(group[0],other)&&!group.includes(other)&&!consumed.has(other.id)&&
        other.bbox.maxX-other.bbox.minX>(box.maxX-box.minX)*.55&&
        other.bbox.maxY-other.bbox.minY<(other.bbox.maxX-other.bbox.minX)*.6&&
        Math.min(box.maxX,other.bbox.maxX)-Math.max(box.minX,other.bbox.minX)>(box.maxX-box.minX)*.5&&
        boxesWithinDistance(box,other.bbox,Math.max(cellSize,box.maxY-box.minY))))match=null;
      if (match && !options.final && matcher.isPendingGroup(group, match)) {
        continue;
      }
      if (match && (!best || (!match.nearThreshold && best.match.nearThreshold) ||
        (Boolean(match.nearThreshold) === Boolean(best.match.nearThreshold) &&
          ((match.symbol==="∬"&&best.match.symbol==="∫") || match.distance < best.match.distance - 0.004 ||
          (Math.abs(match.distance - best.match.distance) <= 0.004 && group.length > best.strokes.length))))) {
        best = { strokes: group.slice(), match, box };
      }
    }
    if (!best) continue;
    if (!replacementAllowed(best.strokes, best.match, context(best.strokes))) continue;
    if (!canCombineSources(best.strokes, document.strokeLinks, document.strokeTags, document.flashcards, document.strokeWidthModifiers, document.fileLinks, document.strokeColorGroups, document.markdownEmbeds, document.contentReserves, document.webLinks)) continue;
    if (best.match.nearThreshold || proposeOnly) {
      options.suggestions?.push({ strokeIds: best.strokes.map(stroke => stroke.id), bbox: { ...best.box },
        match: best.match });
      for (const stroke of best.strokes) consumed.add(stroke.id);
      continue;
    }
    const replacement = symbolReplacement(best.strokes, best.match, best.box, cellSize);
    const ids = best.strokes.map((stroke) => stroke.id);
    for (const id of ids) {document.removeWetStroke(id, { preserveHighlights: true });options.deferredBulletIds?.delete(id);}
    document.addWetStroke(replacement);
    for (const stroke of best.strokes) consumed.add(stroke.id);
    changed += 1;
  }
  matcher.scanStates.set(document,{key:scanKey,metadata,strokes:new Map(document.getContentStrokes().map(stroke=>
    [stroke.id,{refs:signature(stroke),box:stroke.bbox}])),suggestions:(options.suggestions||[]).slice(),deferred:new Set(options.deferredBulletIds)});
  return changed;
}

module.exports = { SymbolMatcher, recognizeSymbolStrokes, recognizeSymbolSteps, cleanSymbolPaths, symbolReplacement, MAX_GAP_MS };
