const { waveTargets } = require("../alternative-targets");
const { StrokeLinkTool } = require("../tools/stroke-link");

const ALTERNATIVE_TOOL_GROUP = "alternative-menu";
const TEST_TEXT_COLOR = "#e05252";

// Alternative tools are one-shot actions on resolved strokes. Keep their
// definitions separate from the persistent modes exposed by Pie-menu.
const ALTERNATIVE_TOOL_DEFINITIONS = Object.freeze([
  Object.freeze({id:"stroke-link",group:ALTERNATIVE_TOOL_GROUP,label:"Ссылка на штрихи",icon:"link",session:true,
    run({view,stroke}) {
      const context=StrokeLinkTool.context(view,stroke);
      return context?view.activateTool("stroke-link",context):false;
    }}),
  Object.freeze({
    id: "text-color",
    group: ALTERNATIVE_TOOL_GROUP,
    label: "Изменить цвет текста",
    icon: "palette",
    color: TEST_TEXT_COLOR,
    feedback: "text-color",
    resolveTargets: waveTargets,
    run({ engine, stroke, targets, slot }) {
      return engine.setStrokeColor(targets.map(stroke => stroke.id), slot?.color || TEST_TEXT_COLOR, { consumeStrokeId: stroke.id });
    }
  })
]);

function registerAlternativeTools(registry) {
  for (const tool of ALTERNATIVE_TOOL_DEFINITIONS) registry.registerTool(tool);
  return registry;
}

function runAlternativeTool(tool, context) {
  const { engine, view } = context;
  // Recognition and compilation may have replaced the menu's stroke object.
  const strokes = engine.getContentStrokes();
  const stroke = strokes.find(item => item.id === context.stroke?.id);
  if (!stroke) return false;
  if(tool.session) {view?.cancelPreviewWork();return view?tool.run({...context,stroke}):false;}
  const targets = tool.resolveTargets ? tool.resolveTargets(stroke, {
    strokes, cellSize: engine.document.cellSize
  }) : [stroke];
  if (!targets.length) return false;
  view?.cancelPreviewWork();
  const feedback = tool.feedback === "text-color" ? view?.captureColorFeedback(stroke, targets) : null;
  const changed = tool.run({ ...context, stroke, targets });
  if (changed && view) {
    view.renderAll();
    if (feedback) view.playColorFeedback(feedback);
    view.markDirty(); view.saveNow();
  }
  return changed;
}

module.exports = { ALTERNATIVE_TOOL_GROUP, ALTERNATIVE_TOOL_DEFINITIONS, TEST_TEXT_COLOR,
  registerAlternativeTools, runAlternativeTool };
