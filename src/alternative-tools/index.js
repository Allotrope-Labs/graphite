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
  Object.freeze({ id: "quick-highlight", group: ALTERNATIVE_TOOL_GROUP, label: "Быстро выделить", icon: "highlighter",
    feedback: "text-color", resolveTargets: waveTargets,
    run({ engine, stroke, targets }) {
      return engine.quickHighlightStrokes(targets.map(stroke => stroke.id), { consumeStrokeId: stroke.id });
    }
  }),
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
  Object.freeze({ id: "callout", group: ALTERNATIVE_TOOL_GROUP, label: "Добавить заливку", icon: "paint-bucket", session: true, keepMenuOpen: true,
    labelFor({ stroke }) { return stroke.callout ? "Изменить заливку" : "Добавить заливку"; },
    run({ view, stroke }) { return view.colorPicker?.openCallout(stroke.id, view.alternativeMenu?.menuEl) || false; }
  }),
  Object.freeze({ id: "markdown-embed", group: ALTERNATIVE_TOOL_GROUP, label: "Встроить заметку", icon: "file-text", session: true, keepMenuOpen: true,
    labelFor({ view, stroke }) { return view.engine.embeds.forStroke(stroke) ? "Изменить встраивание" : "Встроить заметку"; },
    run({ view, stroke, keyboard = false }) {
      const picker = view.embedPicker, parent = view.alternativeMenu?.menuEl;
      if (picker?.session?.parent === parent && picker.session.strokeId === stroke.id) { picker.close(false); return true; }
      return picker?.open(stroke.id, parent, { keyboard }) || false;
    }
  }),
  Object.freeze({ id: "stroke-tags", group: ALTERNATIVE_TOOL_GROUP, label: "Привязать к #tag", icon: "tag", session: true, keepMenuOpen: true,
    labelFor({view, stroke}) {
      if (view.tagPicker?.session || view.alternativeMenu?.pickerContext) return "Привязать к #tag";
      const selected = ellipseSelection(view, stroke);
      return view.engine.tags.selection(selected).length ? "Удалить #tag" : "Привязать к #tag";
    },
    run({view, stroke}) {
      if (view.tagPicker?.session) {
        closePicker(view, view.tagPicker); return true;
      }
      return view.tagPicker?.fromEllipse(stroke) || false;
    }}),
  Object.freeze({id:"stroke-files",group:ALTERNATIVE_TOOL_GROUP,label:"Ссылка на заметку/файл",icon:"file-symlink",session:true,keepMenuOpen:true,
    run({view,stroke}) { return view.filePicker?.fromEllipse(stroke) || false; }}),
  Object.freeze({id:"stroke-link",group:ALTERNATIVE_TOOL_GROUP,label:"Ссылка на штрих",icon:"link",session:true,keepMenuOpen:true,
    run({view,stroke}) {
      const context=StrokeLinkTool.context(view,stroke);
      return context?view.activateTool("stroke-link",context):false;
    }}),
  Object.freeze({
    id: "text-color",
    group: ALTERNATIVE_TOOL_GROUP,
    label: "Изменить цвет",
    session: true, keepMenuOpen: true,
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

function closePicker(view, picker) {
  const session = picker.session, menu = view.alternativeMenu;
  picker.close(false);
  // The first assignment may already have consumed the ellipse. Keep its
  // frozen source selection for a subsequent press on the same launcher.
  if (menu && session?.parent === menu.menuEl) {
    menu.pickerContext = { ...session, sourceIds: [...session.sourceIds] }; menu.pinned = true;
  }
}

function runAlternativeTool(tool, context) {
  const { engine, view } = context;
  if (tool.id === "text-color" && view?.colorPicker) return view.colorPicker.fromWave(context.stroke, view.widthSession);
  if (tool.id === "callout" && view?.colorPicker?.session?.strokeId === context.stroke?.id) { view.colorPicker.close(); return true; }
  if (view?.colorPicker?.session) view.colorPicker.close(false);
  if (view?.embedPicker?.session && tool.id !== "markdown-embed") view.embedPicker.close(false);
  if (["stroke-link", "stroke-files", "stroke-tags"].includes(tool.id) && view?.filePicker?.session) {
    const { sourceIds, ellipseId, parent } = view.filePicker.session;
    if (tool.id === "stroke-files") { closePicker(view, view.filePicker); return true; }
    view.filePicker.close(false);
    if (tool.id === "stroke-link") { view.alternativeMenu?.close(); return view.activateTool("stroke-link", { sourceIds, ellipseId }); }
    return view.tagPicker.open(sourceIds, { ellipseId, parent });
  }
  if (tool.id === "stroke-files" && view?.tagPicker?.session) {
    const { sourceIds, ellipseId, parent } = view.tagPicker.session;
    view.tagPicker.close(false); return view.filePicker.open(sourceIds, { ellipseId, parent });
  }
  // Only this scoped wave session may survive consumption of its source. Keep
  // the normal stale-source guard for all other dispatches.
  const edit = context.editContext;
  if (["text-color", "quick-highlight"].includes(tool.id) && edit?.document === engine.document) {
    const targets = engine.widths.resolve(edit.sourceIds), wave = engine.getContentStrokes().find(stroke => stroke.id === edit.waveId);
    if (!targets.length) return false;
    view?.cancelPreviewWork();
    const feedback = wave ? view?.captureColorFeedback(wave, targets) : null;
    const changed = tool.run({ ...context, stroke: wave || context.stroke, targets });
    if (changed && view) { view.renderAll(); if (feedback) view.playColorFeedback(feedback); view.markDirty(); view.saveNow(); }
    return changed;
  }
  if (tool.id === "stroke-tags" && view?.tagPicker?.session) return tool.run(context);
  if (tool.id === "stroke-link" && view?.tagPicker?.session) {
    const {sourceIds,ellipseId} = view.tagPicker.session;
    view.tagPicker.close();
    return view.activateTool("stroke-link", {sourceIds,ellipseId});
  }
  const pickerContext = view?.alternativeMenu?.pickerContext;
  if (pickerContext && tool.id === "stroke-link") {
    const { sourceIds, ellipseId } = pickerContext;
    view.alternativeMenu.close(); return view.activateTool("stroke-link", { sourceIds, ellipseId });
  }
  if (pickerContext && ["stroke-files", "stroke-tags"].includes(tool.id)) {
    const picker = tool.id === "stroke-files" ? view.filePicker : view.tagPicker;
    return picker.open(pickerContext.sourceIds, { ellipseId: pickerContext.ellipseId, parent: pickerContext.parent });
  }
  // Recognition and compilation may have replaced the menu's stroke object.
  const strokes = engine.getContentStrokes();
  const stroke = strokes.find(item => item.id === context.stroke?.id);
  if (!stroke) return false;
  if (tool.id === "flashcard") {
    const card = engine.flashcards.forStroke(stroke);
    if (card) { view?.flashcards?.openMenu(card.id); return false; }
  }
  if(tool.session && (view || tool.id !== "text-color")) {view?.cancelPreviewWork();return view?tool.run({...context,stroke}):false;}
  const targets = tool.resolveTargets ? tool.resolveTargets(stroke, {
    strokes: view ? require("../comments/visibility").selectableInk(view, strokes) : strokes, cellSize: engine.document.cellSize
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
