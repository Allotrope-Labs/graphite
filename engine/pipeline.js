const { clusterStrokes, summarizeCluster } = require("./clustering");
const { expandEllipseToStrokes, extractPrimitives } = require("./primitives");
const { computeBBox, bboxOfStrokes, rasterizeStroke } = require("./geometry");
const { paperRegion } = require("./paper");
const { inheritWaveColor } = require("./alternative-targets");
const { isFieldBarrier } = require("./field-policy");

const EMPTY_RECORD = { nodes: [], strokes: [] };

class CompilePipeline {
  constructor(options = {}) {
    this.document = options.document;
    this.primitiveCache = options.primitiveCache || null;
    this.options = options.options || options;
    this.paddingCells = Number.isFinite(this.options.paddingCells)
      ? Math.max(0, Math.round(this.options.paddingCells))
      : 0;
    this.prepareSymbols = options.prepareSymbols || null;
    this.deferStroke = options.deferStroke || null;
    this.rawSymbolStrokeIds = options.rawSymbolStrokeIds || null;
    this.clusterOptions = {
      xRadiusFast: this.options.clusterXRadiusFast,
      xRadiusSlow: this.options.clusterXRadiusSlow,
      yRadius: this.options.clusterYRadius,
      fastTimeGapMs: this.options.fastTimeGapMs
    };
    this.lineOptions = {
      lineTolerancePx: this.options.lineTolerancePx
    };
  }

  run() {
    return require("./cooperative").drain(this.steps());
  }

  *steps({prepare=true} = {}) {
    if(prepare)this.prepareSymbols?.();
    yield;
    const wetStrokes = this.document.getWetStrokes().filter(stroke=>!this.deferStroke?.(stroke));
    if (wetStrokes.length === 0) {
      return null;
    }

    const primitive = extractPrimitives(wetStrokes, {
      ...this.options,
      cellSize: this.options.cellSize,
      lineMinVoxels: this.options.lineMinVoxels,
      lineSensitivity: this.options.lineSensitivity,
      ellipseSensitivity: this.options.ellipseSensitivity,
      arrowGestures: this.options.arrowGestures,
      rawStrokeIds: this.rawSymbolStrokeIds?.(),
      canvas: this.document.canvas
    }, this.primitiveCache);
    const content = this.document.getContentStrokes().concat(primitive.textStrokes,
      primitive.lines.concat(primitive.shapes).map(item => item.stroke));
    for (const item of primitive.shapes) inheritWaveColor(item.stroke, { strokes: content, cellSize: this.document.cellSize });
    const ellipseGroups = primitive.shapes.some((item) => item.shape.kind === "ellipse")
      ? this.document.getEllipseContentGroups(primitive.textStrokes.concat(
          primitive.lines.concat(primitive.shapes).map((item) => item.stroke)
        ))
      : [];
    const ellipseContent = ellipseGroups.flatMap((group) => group.strokes);
    for (const item of primitive.shapes) {
      yield;
      if (item.shape.kind !== "ellipse" || !item.shape.ellipse) {
        continue;
      }
      const content = ellipseContent.filter((stroke) => stroke.id !== item.stroke.id);
      if (item.stroke.manualTransform) continue;
      const expanded = expandEllipseToStrokes(item.shape.ellipse, content, {
        baseEllipse: item.stroke.ellipseBase || item.shape.ellipse,
        ellipseId: item.stroke.id,
        enclosurePoints: item.stroke.originalStrokes?.[0]?.points,
        groups: ellipseGroups
      });
      if (
        expanded.ellipse.rx <= item.shape.ellipse.rx + 0.01 &&
        expanded.ellipse.ry <= item.shape.ellipse.ry + 0.01
      ) {
        continue;
      }
      item.shape = {
        ...item.shape,
        ellipse: expanded.ellipse,
        points: expanded.points,
        bbox: computeBBox(expanded.points)
      };
      item.stroke = {
        ...item.stroke,
        points: expanded.points,
        bbox: item.shape.bbox,
        ellipse: expanded.ellipse
      };
    }

    const barrierCells = new Set(this.document.barrierCells);
    for (const item of primitive.lines.concat(primitive.shapes)) {
      yield;
      if (!isFieldBarrier(item.stroke)) continue;
      for (const key of rasterizeStroke(item.stroke.points, this.document.cellSize)) {
        barrierCells.add(key);
      }
    }
    const clusters =
      primitive.textStrokes.length > 0
        ? clusterStrokes(primitive.textStrokes, {
            ...this.clusterOptions,
            grid: this.document.grid,
            barrierCells,
            canvas: this.document.canvas,
            cellSize: this.document.cellSize
          })
        : [];

    const lineDescriptors = primitive.lines.map(({ stroke, line }) => ({
      strokes: [{ ...stroke, primitiveDraft: undefined, primitiveSources: undefined }],
      kind: "line",
      meta: {
        primitive: "line",
        angle: line.angle,
        barrier: true,
        length: line.length,
        straightness: line.straightness
      }
    }));
    const shapeDescriptors = primitive.shapes.map(({ stroke, shape }) => ({
      strokes: [{ ...stroke, primitiveDraft: undefined, primitiveSources: undefined }],
      kind: shape.kind === "symbol" ? "symbol" : "shape",
      meta: {
        primitive: shape.kind,
        barrier: isFieldBarrier({ primitive: shape.kind }),
        closed: shape.closed,
        speed: shape.speed,
        speedFactor: shape.speedFactor,
        ellipse: shape.ellipse || null,
        wave: shape.wave || null,
        arrow: shape.arrow || null,
        symbol: shape.symbol || null,
        angle: shape.angle
      }
    }));
    const textDescriptors = lineDescriptors
      .concat(shapeDescriptors)
      .concat(
        clusters.map((strokes) => {
          const summary = summarizeCluster(strokes, this.lineOptions);
          return {
            strokes,
            kind: "text",
            meta: {
              lines: summary.lines,
              angle: summary.angle,
              baseline: summary.baseline,
              paperRegion: paperRegion({ bbox: bboxOfStrokes(strokes) }, this.document.canvas)
            }
          };
        })
      );

    const textRecord =
      textDescriptors.length > 0
        ? this.document.createBakeRecord(textDescriptors, {
            paddingCells: this.paddingCells
          })
         : EMPTY_RECORD;
    yield;
    if (textRecord.nodes.length > 0) {
      this.document.applyBake(textRecord);
    }
    this.document.mergeContentNodesByFieldOverlap({
      newNodeIds: new Set(textRecord.nodes.map(node => node.id)),
      lineTolerancePx: this.options.lineTolerancePx,
      bridgeXRadiusPx: this.options.clusterXRadiusFast,
      bridgeXRadiusSlowPx: this.options.clusterXRadiusSlow,
      bridgeYRadiusPx: this.options.clusterYRadius,
      bridgeTimeGapMs: this.options.fastTimeGapMs
    });

    const nodes = textRecord.nodes;
    if (nodes.length === 0) {
      return null;
    }
    return {
      nodes,
      strokes: textRecord.strokes
    };
  }
}

module.exports = { CompilePipeline };

