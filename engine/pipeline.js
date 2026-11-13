const { clusterStrokes, summarizeCluster } = require("./clustering");
const { classifyWetStrokes } = require("./classify");
const { bindStructuralItem } = require("./binding");

const EMPTY_RECORD = { nodes: [], strokes: [] };

class CompilePipeline {
  constructor(options = {}) {
    this.document = options.document;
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

    const classified = this.structuralModifiersEnabled
      ? classifyWetStrokes(wetStrokes, this.classifierOptions)
      : { textStrokes: wetStrokes, structural: [] };
    const clusters =
      classified.textStrokes.length > 0
        ? clusterStrokes(classified.textStrokes, {
            ...this.clusterOptions,
            grid: this.document.grid
          })
        : [];

    const textDescriptors = clusters.map((strokes) => {
      const summary = summarizeCluster(strokes, this.lineOptions);
      return {
        strokes,
        kind: "text",
        meta: {
          lines: summary.lines,
          angle: summary.angle,
          baseline: summary.baseline
        }
      };
    });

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
      lineTolerancePx: this.options.lineTolerancePx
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
