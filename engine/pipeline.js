const { clusterStrokes, summarizeCluster } = require("./clustering");
const { classifyWetStrokes } = require("./classify");
const { bindStructuralItem } = require("./binding");
const { expandEllipseToStrokes, extractPrimitives } = require("./primitives");
const { computeBBox, bboxOfStrokes, rasterizeStroke } = require("./geometry");
const { paperRegion } = require("./paper");

const EMPTY_RECORD = { nodes: [], strokes: [] };

class CompilePipeline {
  constructor(options = {}) {
    this.document = options.document;
    this.primitiveCache = options.primitiveCache || null;
    this.options = options.options || options;
    this.paddingCells = Number.isFinite(this.options.paddingCells)
      ? Math.max(0, Math.round(this.options.paddingCells))
      : 0;
    this.structuralModifiersEnabled = this.options.structuralModifiers === true;
    this.classifierOptions = this.options.classifier || {};
    this.bindingOptions = this.options.binding || {};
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
    const wetStrokes = this.document.getWetStrokes();
    if (wetStrokes.length === 0) {
      return null;
    }

    const primitive = extractPrimitives(wetStrokes, {
      cellSize: this.options.cellSize,
      lineMinVoxels: this.options.lineMinVoxels,
      lineSensitivity: this.options.lineSensitivity,
      ellipseSensitivity: this.options.ellipseSensitivity,
      arrowGestures: this.options.arrowGestures,
      canvas: this.document.canvas
    }, this.primitiveCache);
    const ellipseGroups = primitive.shapes.some((item) => item.shape.kind === "ellipse")
      ? this.document.getEllipseContentGroups(primitive.textStrokes.concat(
          primitive.lines.concat(primitive.shapes).map((item) => item.stroke)
        ))
      : [];
    const ellipseContent = ellipseGroups.flatMap((group) => group.strokes);
    for (const item of primitive.shapes) {
      if (item.shape.kind !== "ellipse" || !item.shape.ellipse) {
        continue;
      }
      const content = ellipseContent.filter((stroke) => stroke.id !== item.stroke.id);
      const expanded = expandEllipseToStrokes(item.shape.ellipse, content, {
        baseEllipse: item.stroke.ellipseBase || item.shape.ellipse,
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
      for (const key of rasterizeStroke(item.stroke.points, this.document.cellSize)) {
        barrierCells.add(key);
      }
    }
    const classified = this.structuralModifiersEnabled
      ? classifyWetStrokes(primitive.textStrokes, this.classifierOptions)
      : { textStrokes: primitive.textStrokes, structural: [] };
    const clusters =
      classified.textStrokes.length > 0
        ? clusterStrokes(classified.textStrokes, {
            ...this.clusterOptions,
            grid: this.document.grid,
            barrierCells,
            canvas: this.document.canvas,
            cellSize: this.document.cellSize
          })
        : [];

    const lineDescriptors = primitive.lines.map(({ stroke, line }) => ({
      strokes: [stroke],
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
      strokes: [stroke],
      kind: "shape",
      meta: {
        primitive: shape.kind,
        barrier: true,
        closed: shape.closed,
        speed: shape.speed,
        speedFactor: shape.speedFactor,
        ellipse: shape.ellipse || null,
        wave: shape.wave || null,
        arrow: shape.arrow || null,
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
    if (textRecord.nodes.length > 0) {
      this.document.applyBake(textRecord);
    }
    this.document.mergeContentNodesByFieldOverlap({
      lineTolerancePx: this.options.lineTolerancePx,
      bridgeXRadiusPx: this.options.clusterXRadiusFast,
      bridgeYRadiusPx: this.options.clusterYRadius,
      bridgeTimeGapMs: this.options.fastTimeGapMs
    });

    const structuralDescriptors = [];
    for (const item of classified.structural) {
      const bound = bindStructuralItem(item, {
        document: this.document,
        options: this.bindingOptions
      });
      if (!bound) {
        const summary = summarizeCluster(item.strokes, this.lineOptions);
        structuralDescriptors.push({
          strokes: item.strokes,
          kind: "text",
          meta: {
            lines: summary.lines,
            angle: summary.angle,
            baseline: summary.baseline
          }
        });
        continue;
      }
      structuralDescriptors.push({
        strokes: item.strokes,
        kind: bound.kind,
        meta: bound.meta
      });
    }

    const structuralRecord =
      structuralDescriptors.length > 0
        ? this.document.createBakeRecord(structuralDescriptors, {
            paddingCells: this.paddingCells
          })
        : EMPTY_RECORD;
    if (structuralRecord.nodes.length > 0) {
      this.document.applyBake(structuralRecord);
    }

    const nodes = textRecord.nodes.concat(structuralRecord.nodes);
    if (nodes.length === 0) {
      return null;
    }
    return {
      nodes,
      strokes: textRecord.strokes.concat(structuralRecord.strokes)
    };
  }
}

module.exports = { CompilePipeline };

