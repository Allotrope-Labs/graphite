const { tr } = require("../../engine/i18n");
const { alternativeTargets } = require("../alternative-targets");
const { strokeIdentityIds } = require("../../engine/stroke-identity");
const { StrokeWidthControl } = require("./stroke-width-control");
const { contextAllowed, candidates } = require("./menu-scope");
const { COMMON_ACTIONS } = require("../alternative-layout");

const ALTERNATIVE_TOOL_GROUP = "alternative-menu";
const TEST_TEXT_COLOR = "#e05252";

// Alternative tools are one-shot actions on resolved strokes. Keep their
// definitions separate from the persistent modes exposed by Pie-menu.
const ALTERNATIVE_TOOL_DEFINITIONS = Object.freeze([
  Object.freeze({ id: "quick-highlight", group: ALTERNATIVE_TOOL_GROUP, get label() { return tr("Быстро выделить", "Quick highlight"); }, icon: "highlighter",
    feedback: "text-color", resolveTargets: alternativeTargets,
    run({ engine, view, targets, consumeStrokeId }) {
      const preferences = require("../appearance").normalizeAppearance(view?.plugin?.settings?.appearance).quickHighlight;
      return engine.quickHighlightStrokes(targets.map(stroke => stroke.id), { consumeStrokeId, ...preferences });
    }
  }),
  Object.freeze({ id: "stroke-width", group: ALTERNATIVE_TOOL_GROUP, get label() { return tr("Толщина штрихов", "Stroke width"); }, session: true, keepMenuOpen: true,
    run() { return false; },
    createControl({ view, stroke, scope }) {
      if (!view || !contextAllowed("stroke-width",stroke?.primitive)) return null;
      const session = scope?.allows("stroke-width") ? scope : null;
      return session ? new StrokeWidthControl(view, session) : null;
    }
  }),
  Object.freeze({ id: "flashcard", group: ALTERNATIVE_TOOL_GROUP, get label() { return tr("Создать флеш-карточку", "Create flashcard"); }, icon: "layers",
    labelFor({ view, stroke }) { return view.engine.flashcards.forStroke(stroke) ? tr("Меню флеш-карточки", "Flashcard options") : tr("Создать флеш-карточку", "Create flashcard"); },
    run({ engine, stroke }) { return engine.flashcards.create(stroke.id); }
  }),
  Object.freeze({ id: "callout", group: ALTERNATIVE_TOOL_GROUP, get label() { return tr("Добавить заливку", "Add fill"); }, icon: "paint-bucket", session: true, keepMenuOpen: true,
    labelFor({ stroke }) { return stroke.callout ? tr("Изменить заливку", "Change fill") : tr("Добавить заливку", "Add fill"); },
    run({ view, stroke }) { return view.colorPicker?.openCallout(stroke.id, view.alternativeMenu?.menuEl) || false; }
  }),
  Object.freeze({ id: "markdown-embed", group: ALTERNATIVE_TOOL_GROUP, get label() { return tr("Встроить заметку", "Embeds"); }, icon: "file-text", session: true, keepMenuOpen: true,
    labelFor({ view, stroke }) { return view.engine.embeds.forStroke(stroke) ? tr("Изменить встраивание", "Edit embed") : tr("Встроить заметку", "Embed a note"); },
    run({ view, stroke, keyboard = false }) {
      const picker = view.embedPicker, parent = view.alternativeMenu?.menuEl;
      if (picker?.session?.parent === parent && picker.session.strokeId === stroke.id) { picker.close(false); return true; }
      return picker?.open(stroke.id, parent, { keyboard }) || false;
    }
  }),
  Object.freeze({ id: "stroke-tags", group: ALTERNATIVE_TOOL_GROUP, get label() { return tr("Привязать к #tag", "Add tags"); }, icon: "tag", session: true, keepMenuOpen: true,
    labelFor({view, stroke, scope = view.alternativeMenu?.scope}) {
      const selected = scope?.sourceIds || alternativeTargets(stroke,{strokes:candidates(view),cellSize:view.engine.document.cellSize}).flatMap(strokeIdentityIds);
      return view.engine.tags.selection(selected).length ? tr("Изменить #tag", "Edit tags") : tr("Привязать к #tag", "Add tags");
    },
    run({view, targets, consumeStrokeId}) {
      if (view.tagPicker?.session) {
        view.tagPicker.close(false); return true;
      }
      return view.tagPicker?.open(targets.flatMap(strokeIdentityIds),{ellipseId:consumeStrokeId,parent:view.alternativeMenu?.menuEl}) || false;
    }}),
  Object.freeze({id:"stroke-files",group:ALTERNATIVE_TOOL_GROUP,get label() { return tr("Ссылка на заметку/файл", "Link to a note or file"); },icon:"file-symlink",session:true,keepMenuOpen:true,
    run({view,targets,consumeStrokeId}) { return view.filePicker?.open(targets.flatMap(strokeIdentityIds),{ellipseId:consumeStrokeId,parent:view.alternativeMenu?.menuEl}) || false; }}),
  Object.freeze({id:"stroke-link",group:ALTERNATIVE_TOOL_GROUP,get label() { return tr("Ссылка на штрих", "Stroke links"); },icon:"link",session:true,keepMenuOpen:true,
    run({view,targets,consumeStrokeId}) {
      const existing=targets.map(stroke=>view.engine.links.sourceLink(stroke)).find(Boolean);
      if(existing){view.strokeLinks?.openMenu(existing.id);return false;}
      return view.activateTool("stroke-link",{sourceIds:targets.flatMap(strokeIdentityIds),ellipseId:consumeStrokeId});
    }}),
  Object.freeze({
    id: "text-color",
    group: ALTERNATIVE_TOOL_GROUP,
    get label() { return tr("Изменить цвет", "Change color"); },
    session: true, keepMenuOpen: true,
    icon: "palette",
    color: TEST_TEXT_COLOR,
    feedback: "text-color",
    resolveTargets: alternativeTargets,
    run({ engine, targets, slot, consumeStrokeId }) {
      return engine.setStrokeColor(targets.map(stroke => stroke.id), slot?.color || TEST_TEXT_COLOR, { consumeStrokeId });
    }
  })
]);

function registerAlternativeTools(registry) {
  for (const tool of ALTERNATIVE_TOOL_DEFINITIONS) registry.registerTool(tool);
  return registry;
}

function runAlternativeTool(tool, context) {
  const { engine, view } = context, id=tool?.id, scope=context.scope;
  // Permission precedes every early picker/session branch. A stale or foreign
  // scope is never a substitute for a permitted live invocation.
  if (!engine || !contextAllowed(id,context.stroke?.primitive)) return false;
  if (scope && (scope.view!==view || scope.owner!==view?.alternativeMenu || scope.shapeId!==context.stroke.id || !scope.allows(id))) return false;
  const strokes = engine.getContentStrokes(),live=strokes.find(item=>item.id===context.stroke?.id);
  const stroke=live || (scope?.consumed ? context.stroke : null);
  if (!stroke || view?.isStrokeVisible?.(stroke)===false) return false;
  const common=COMMON_ACTIONS.includes(id);
  const targets=common ? scope?.targets || alternativeTargets(stroke,{strokes:view?candidates(view):strokes,cellSize:engine.document.cellSize}) : [stroke];
  if (!targets.length) return false;
  const consumeStrokeId=scope ? scope.waveId : stroke.primitive==="rectangle" ? null : stroke.id;
  const next={...context,stroke,targets,consumeStrokeId};
  if (id==="text-color" && view?.colorPicker) return scope ? view.colorPicker.openInk(scope,view.alternativeMenu?.menuEl) : view.colorPicker.fromWave(stroke);
  if (view?.colorPicker?.session) view.colorPicker.close(false);
  if (view?.embedPicker?.session && id!=="markdown-embed") view.embedPicker.close(false);
  if (scope && ["stroke-tags","stroke-files"].includes(id)) {
    const picker=id==="stroke-tags"?view.tagPicker:view.filePicker;
    if(picker?.session?.scope===scope){picker.close(false);return true;}
    if(!picker)return false;
    return picker.open(scope.sourceIds,{ellipseId:scope.waveId,parent:view.alternativeMenu.menuEl,scope,actionId:id});
  }
  if(scope && id==="stroke-link") {
    const existing=targets.map(stroke=>engine.links.sourceLink(stroke)).find(Boolean);
    if(existing){view.strokeLinks?.openMenu(existing.id);return false;}
    return view.activateTool("stroke-link",scope.linkContext());
  }
  if (tool.id === "flashcard") {
    const card = engine.flashcards.forStroke(stroke);
    if (card) { view?.flashcards?.openMenu(card.id); return false; }
  }
  if(tool.session && id !== "text-color") {
    view?.cancelPreviewWork();const result=view?tool.run(next):false;
    if(result && scope) {
      const picker=id==="callout"?view.colorPicker:id==="markdown-embed"?view.embedPicker:null;
      if(picker?.session)Object.assign(picker.session,{alternativeScope:scope,alternativeAction:id});
    }
    return result;
  }
  view?.cancelPreviewWork();
  // The menu retains the original shape for later edits. Fade only the live
  // gesture that this action will remove, not the menu's saved copy.
  const feedback = tool.feedback === "text-color" ? view?.captureColorFeedback(consumeStrokeId ? live : null, targets) : null;
  const changed = tool.run(next);
  if(changed)scope?.didCommit();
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
