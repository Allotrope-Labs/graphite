const {
  bboxOfStrokes,
  bboxGapX,
  bboxGapY,
  strokeGroupAngle,
  preparedMoment,
  createId,
  median,
  parseCellKey,
  strokeSeparation,
  strokeTimeGap,
  strokeStartTime,
  strokeEndTime,
  strokeTimeKnown
} = require("./geometry");
const { marginX, samePaperRegion } = require("./paper");

const CLUSTER_DEFAULTS = {
  xRadiusFast: 64,
  xRadiusSlow: 24,
  yRadius: 20,
  fastTimeGapMs: 400,
  lineTolerancePx: 16
};

function barrierBlocksPair(a, b, options) {
  // Only the note layer produces fitted barriers.
  if (a.sketch) return false;
  const barrierCells = options.barrierCells;
  if (!barrierCells || barrierCells.size === 0) {
    return false;
  }
  const cellSize = Number.isFinite(options.cellSize) ? options.cellSize : 32;
  const minCx = Math.floor(Math.min(a.bbox.minX, b.bbox.minX) / cellSize);
  const minCy = Math.floor(Math.min(a.bbox.minY, b.bbox.minY) / cellSize);
  const maxCx = Math.floor(Math.max(a.bbox.maxX, b.bbox.maxX) / cellSize);
  const maxCy = Math.floor(Math.max(a.bbox.maxY, b.bbox.maxY) / cellSize);
  if ((maxCx-minCx+1)*(maxCy-minCy+1) < barrierCells.size &&
      [minCx,minCy,maxCx,maxCy].every(Number.isSafeInteger)) {
    for (let x=minCx;x<=maxCx;x++) for (let y=minCy;y<=maxCy;y++) {
      if (barrierCells.has(`${x},${y}`)) return true;
    }
    return false;
  }
  for (const key of barrierCells) {
    const [cx, cy] = parseCellKey(key);
    if (cx >= minCx && cx <= maxCx && cy >= minCy && cy <= maxCy) {
      return true;
    }
  }
  return false;
}

function shouldMerge(a, b, options, probe=false) {
  if (!!a.sketch !== !!b.sketch) return false;
  if (!samePaperRegion(a, b, options.canvas)) return false;
  const gap = strokeTimeGap(a, b);
  const scale = a.sketch ? 0.5 : 1;
  const radiusX = (gap <= options.fastTimeGapMs ? options.xRadiusFast : options.xRadiusSlow) * scale;
  const radiusY = options.yRadius * scale;
  const minX = bboxGapX(a.bbox, b.bbox) / radiusX;
  const minY = bboxGapY(a.bbox, b.bbox) / radiusY;
  if (minX * minX + minY * minY > 1 || barrierBlocksPair(a, b, options)) return false;
  // A pair inside the inscribed circle proves that even the closest
  // Euclidean pair, whatever its direction, passes the anisotropic test.
  // Keep a margin for rounding and use the full test near the threshold.
  if(a.points.length>1024 || b.points.length>1024){
    const limit=Math.min(radiusX,radiusY);
    if(limit>=1 && a.points.length && b.points.length){
      const stepsA=Math.min(a.points.length-1,32),stepsB=Math.min(b.points.length-1,32);
      for(let i=0;i<=stepsA;i++){
        const p=a.points[Math.floor(i*(a.points.length-1)/(stepsA||1))];
        for(let j=0;j<=stepsB;j++){
          const q=b.points[Math.floor(j*(b.points.length-1)/(stepsB||1))];
          if(Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(q.x),Math.abs(q.y))<1e9 &&
            Math.hypot(p.x-q.x,p.y-q.y)<limit*.99)return true;
        }
      }
    }
    if(probe)return null;
  }
  const separation = strokeSeparation(a, b);
  const nx = Math.abs(separation.dx) / radiusX;
  const ny = Math.abs(separation.dy) / radiusY;
  return nx * nx + ny * ny <= 1;
}

function clusterStrokes(strokes, options = {}) {
  return require('./cooperative').drain(clusterSteps(strokes,options));
}

function* clusterSteps(strokes, options = {}) {
  const config = {
    xRadiusFast: Number.isFinite(options.xRadiusFast) ? options.xRadiusFast : CLUSTER_DEFAULTS.xRadiusFast,
    xRadiusSlow: Number.isFinite(options.xRadiusSlow) ? options.xRadiusSlow : CLUSTER_DEFAULTS.xRadiusSlow,
    yRadius: Number.isFinite(options.yRadius) ? options.yRadius : CLUSTER_DEFAULTS.yRadius,
    fastTimeGapMs: Number.isFinite(options.fastTimeGapMs)
      ? options.fastTimeGapMs
      : CLUSTER_DEFAULTS.fastTimeGapMs,
    barrierCells: options.barrierCells || null,
    canvas: options.canvas,
    cellSize: Number.isFinite(options.cellSize) ? options.cellSize : 32
  };
  const grid = options.grid || null;
  const indexById = new Map();
  for (let i = 0; i < strokes.length; i += 1) {
    indexById.set(strokes[i].id, i);
  }

  const parent = strokes.map((_, index) => index);

  const find = (index) => {
    let root = index;
    while (parent[root] !== root) {
      root = parent[root];
    }
    while (parent[index] !== index) {
      const next = parent[index];
      parent[index] = root;
      index = next;
    }
    return root;
  };

  const union = (a, b) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) {
      parent[rootB] = rootA;
    }
  };

  const searchRadius = Math.max(config.xRadiusFast, config.xRadiusSlow, config.yRadius);
  // Appending ink can join old components, but cannot split them. Preserve
  // the directed grid test (earlier bbox against later occupied cells), even
  // when a new stroke bridges several previously disjoint groups.
  const owners = grid?.ownerLookup ?? grid?.owners;
  const cache = owners instanceof Map && !config.barrierCells && options.appendCache;
  const settings = cache && [grid,grid.cellSize,config.xRadiusFast,config.xRadiusSlow,config.yRadius,
    config.fastTimeGapMs,config.canvas?.mode,marginX(config.canvas),config.canvas?.cellSize];
  const reuse = cache && cache.refs && cache.refs.length <= strokes.length &&
    settings.every((value,i)=>value===cache.settings[i]) && cache.refs.every((ref,i)=>{
      const s=strokes[i], b=s.bbox, cells=owners.get(s.id);
      return ref.stroke===s && ref.id===s.id && ref.points===s.points && ref.sketch===s.sketch &&
        ref.start===strokeStartTime(s) && ref.end===strokeEndTime(s) && ref.known===strokeTimeKnown(s) &&
        ref.cells===cells && ref.cellCount===cells?.size && ref.minX===b.minX && ref.maxX===b.maxX &&
        ref.minY===b.minY && ref.maxY===b.maxY;
    });
  const prefix = reuse ? cache.refs.length : 0;
  if (prefix) {
    for (let i=0;i<prefix;i++) parent[i]=cache.parent[i];
    for (let j=prefix;j<strokes.length;j++) {
      const stroke=strokes[j];
      for (let i=0;i<prefix;i++) {
        const previous=strokes[i];
        if (find(i)===find(j) || bboxGapX(previous.bbox,stroke.bbox)>searchRadius ||
            bboxGapY(previous.bbox,stroke.bbox)>searchRadius) continue;
        if (grid.queryOwnersInBBox(previous.bbox,searchRadius).has(stroke.id) && shouldMerge(previous,stroke,config)) union(i,j);
      }
    }
  }
  for (let i = prefix; i + 1 < strokes.length; i += 1) {
    yield;
    const stroke = strokes[i];
    if (!grid) {
      for (let j = i + 1; j < strokes.length; j += 1) {
        if (j%64===0) yield;
        if (shouldMerge(stroke, strokes[j], config)) {
          union(i, j);
        }
      }
      continue;
    }

    const candidates = grid.queryOwnersInBBox(stroke.bbox, searchRadius);
    let processed=0;
    for (const ownerId of candidates) {
      if (++processed%64===0) yield;
      const j = indexById.get(ownerId);
      if (j === undefined || j <= i) {
        continue;
      }
      if (find(i)!==find(j) && shouldMerge(stroke, strokes[j], config)) {
        union(i, j);
      }
    }
  }

  const groups = new Map();
  for (let i = 0; i < strokes.length; i += 1) {
    const root = find(i);
    if (!groups.has(root)) {
      groups.set(root, []);
    }
    groups.get(root).push(strokes[i]);
  }
  if (cache) {
    cache.settings=settings;
    cache.parent=parent;
    cache.refs=strokes.map((s,i)=>{
      if (i<prefix) return cache.refs[i];
      const cells=owners.get(s.id);
      return {stroke:s,id:s.id,points:s.points,sketch:s.sketch,start:strokeStartTime(s),end:strokeEndTime(s),
        known:strokeTimeKnown(s),cells,cellCount:cells?.size,...s.bbox};
    });
  }
  return Array.from(groups.values());
}

// Point arrays are immutable. Combine their central moments without visiting
// old pen samples again, even if a new baseline redistributes the strokes.
const moments = new WeakMap();
function accumulate(a,b) {
  if (!b.n) return;
  const n=a.n+b.n, dx=b.x-a.x, dy=b.y-a.y, weight=a.n*b.n/n;
  a.xx+=b.xx+dx*dx*weight; a.yy+=b.yy+dy*dy*weight; a.xy+=b.xy+dx*dy*weight;
  a.x+=dx*b.n/n; a.y+=dy*b.n/n; a.n=n;
}
function lineAngle(strokes) {
  if (strokes.length<16) return strokeGroupAngle(strokes);
  const total={n:0,x:0,y:0,xx:0,yy:0,xy:0};
  for (const {points} of strokes) {
    let m=preparedMoment(points) || moments.get(points);
    if (!m) {
      m={n:0,x:0,y:0,xx:0,yy:0,xy:0};
      for (const {x,y} of points) accumulate(m,{n:1,x,y,xx:0,yy:0,xy:0});
      moments.set(points,m);
    }
    accumulate(total,m);
  }
  const {xx,xy,yy}=total;
  if (Math.abs(xx-yy)+Math.abs(xy)<(xx+yy)*1e-12) return strokeGroupAngle(strokes);
  return .5*Math.atan2(2*xy,xx-yy)*180/Math.PI;
}

function buildLines(strokes, options = {}) {
  const tolerance = Number.isFinite(options.lineTolerancePx)
    ? options.lineTolerancePx
    : CLUSTER_DEFAULTS.lineTolerancePx;
  const sorted = strokes
    .slice()
    .sort((a, b) => a.bbox.maxY - b.bbox.maxY || a.bbox.minX - b.bbox.minX);

  const groups = [];
  for (const stroke of sorted) {
    // Bottoms arrive in ascending order. Once the last line is too far
    // away, every older baseline is also out of range for all later ink.
    let best = groups.at(-1);
    if (!best || stroke.bbox.maxY - best.baselineValue > tolerance) {
      best = { strokes: [], bottoms: [], baselineValue: stroke.bbox.maxY };
      groups.push(best);
    }
    best.strokes.push(stroke);
    best.bottoms.push(stroke.bbox.maxY);
    const middle=best.bottoms.length>>1;
    best.baselineValue = best.bottoms.length%2 ? best.bottoms[middle] : (best.bottoms[middle-1]+best.bottoms[middle])/2;
  }

  const lines = groups.map((group) => {
    return {
      id: createId("line"),
      strokeIds: group.strokes.map((stroke) => stroke.id),
      bbox: bboxOfStrokes(group.strokes),
      baseline: group.baselineValue,
      angle: lineAngle(group.strokes)
    };
  });

  lines.sort((a, b) => a.baseline - b.baseline || a.bbox.minX - b.bbox.minX);
  return lines;
}

function summarizeCluster(strokes, options = {}) {
  const lines = buildLines(strokes, options);
  let angle = 0;
  let weight = 0;
  for (const line of lines) {
    const lineWeight = Math.max(1, line.strokeIds.length);
    angle += line.angle * lineWeight;
    weight += lineWeight;
  }
  if (weight > 0) {
    angle /= weight;
  }
  return {
    lines,
    angle,
    baseline: lines.length > 0 ? median(lines.map((line) => line.baseline)) : 0
  };
}

module.exports = {
  CLUSTER_DEFAULTS,
  barrierBlocksPair,
  buildLines,
  clusterSteps,
  clusterStrokes,
  shouldMerge,
  summarizeCluster
};
