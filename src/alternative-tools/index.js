const { waveTargets } = require("../alternative-targets");
const { StrokeLinkTool } = require("../tools/stroke-link");
const { ellipseSelection } = require("../stroke-tags/picker");
const { WaveEditSession } = require("./wave-edit-session");
const { StrokeWidthControl } = require("./stroke-width-control");

const ALTERNATIVE_TOOL_GROUP = "alternative-menu";
const TEST_TEXT_COLOR = "#e05252";

// Alternative tools are one-shot actions on resolved strokes. Keep their
// definitions separate from the persistent modes exposed by Pie-menu.
const ALTERNATIVE_TOOL_DEFINITIONS = Object.freeze([
  Object.freeze({ id: "stroke-width", group: ALTERNATIVE_TOOL_GROUP, label: "Толщина штрихов", session: true, keepMenuOpen: true,
    run() { return false; },
    createControl({ view, stroke }) {
      if (!view) return null;
      const session = WaveEditSession.fromWave(view, stroke);
      return session ? new StrokeWidthControl(view, session) : null;
    }
  }),
  Object.freeze({ id: "flashcard", group: ALTERNATIVE_TOOL_GROUP, label: "Создать флеш-карточку", icon: "layers",
    labelFor({ view, stroke }) { return view.engine.flashcards.forStroke(stroke) ? "Меню флеш-карточки" : "Создать флеш-карточку"; },
    run({ engine, stroke }) { return engine.flashcards.create(stroke.id); }
  }),
  Object.freeze({ id: "stroke-tags", group: ALTERNATIVE_TOOL_GROUP, label: "Привязать к #tag", icon: "tag", session: true, keepMenuOpen: true,
    labelFor({view, stroke}) {
      const selected = view.tagPicker?.session?.sourceIds || ellipseSelection(view, stroke);
      return view.engine.tags.selection(selected).length ? "Удалить #tag" : "Привязать к #tag";
    },
    run({view, stroke}) {
      if (view.tagPicker?.session) {
        const session = view.tagPicker.session;
        const fade = view.captureStrokeFade(session.ellipseId);
        const changed = view.engine.tags.remove(session.sourceIds, null, { consumeStrokeId: session.ellipseId });
        view.tagPicker.close(); if (changed) { view.renderAll(); view.playStrokeFade(fade); view.markDirty(); view.saveNow(); } return changed;
      }
      return view.tagPicker?.fromEllipse(stroke) || false;
    }}),
  Object.freeze({id:"stroke-link",group:ALTERNATIVE_TOOL_GROUP,label:"Ссылка на штрихи",icon:"link",session:true,keepMenuOpen:true,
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
  // Only this scoped wave session may survive consumption of its source. Keep
  // the normal stale-source guard for all other dispatches.
  const edit = context.editContext;
  if (tool.id === "text-color" && edit?.document === engine.document) {
    const targets = engine.widths.resolve(edit.sourceIds), wave = engine.getContentStrokes().find(stroke => stroke.id === edit.waveId);
    if (!targets.length) return false;
    view?.cancelPreviewWork();
    const feedback = wave ? view?.captureColorFeedback(wave, targets) : null;
    const changed = engine.setStrokeColor(targets.map(stroke => stroke.id), context.slot?.color || TEST_TEXT_COLOR, { consumeStrokeId: wave?.id });
    if (changed && view) { view.renderAll(); if (feedback) view.playColorFeedback(feedback); view.markDirty(); view.saveNow(); }
    return changed;
  }
  if (tool.id === "stroke-tags" && view?.tagPicker?.session) return tool.run(context);
  if (tool.id === "stroke-link" && view?.tagPicker?.session) {
    const {sourceIds,ellipseId} = view.tagPicker.session;
    view.tagPicker.close();
    return view.activateTool("stroke-link", {sourceIds,ellipseId});
  }
  // Recognition and compilation may have replaced the menu's stroke object.
  const strokes = engine.getContentStrokes();
  const stroke = strokes.find(item => item.id === context.stroke?.id);
  if (!stroke) return false;
  if (tool.id === "flashcard") {
    const card = engine.flashcards.forStroke(stroke);
    if (card) { view?.flashcards?.openMenu(card.id); return false; }
  }
  if(tool.session) {view?.cancelPreviewWork();return view?tool.run({...context,stroke}):false;}
  const targets = tool.resolveTargets ? tool.resolveTargets(stroke, {
    strokes: view?.flashcards ? view.flashcards.selectable(strokes) : strokes, cellSize: engine.document.cellSize
  }) : [stroke];
  if (!targets.length) return false;
  view?.cancelPreviewWork();
  const feedback = tool.feedback === "text-color" ? view?.captureColorFeedback(stroke, targets) : null;
  const changed = tool.run({ ...context, stroke, targets });
  if (changed && view) {
    if (tool.id === "flashcard") view.flashcards?.appear(changed.id);
    view.renderAll();
    if (feedback) view.playColorFeedback(feedback);
    view.markDirty(); view.saveNow();
  }
  return changed;
}

module.exports = { ALTERNATIVE_TOOL_GROUP, ALTERNATIVE_TOOL_DEFINITIONS, TEST_TEXT_COLOR,
  registerAlternativeTools, runAlternativeTool };
