const { ALTERNATIVE_TOOL_GROUP, registerAlternativeTools } = require("./alternative-tools");
const { normalizeAlternativeMenus } = require("./alternative-layout");
const { actionApplicable, contextAllowed } = require("./alternative-tools/menu-scope");

// Menus contain slots, slots refer to tools, and bindings choose a menu for a
// shape. Neither the renderer nor the input gesture needs to know tool IDs.
class AlternativeActionRegistry {
  constructor() {
    this.tools = new Map();
    this.menus = new Map();
    this.bindings = new Map();
  }

  registerTool(tool) {
    if (!tool?.id || typeof tool.run !== "function") throw new TypeError("An alternative tool needs an id and run(context)");
    const guarded={...tool,group:ALTERNATIVE_TOOL_GROUP};
    for(const key of ["run","labelFor","createControl"]) if(tool[key]) guarded[key]=context=>
      contextAllowed(tool.id,context.stroke?.primitive) && (!context.scope || context.scope.allows(tool.id)) ? tool[key](context) : key==="labelFor" ? "" : false;
    this.tools.set(tool.id, guarded);
    return this;
  }

  registerMenu(menu) {
    if (!menu?.id || !Array.isArray(menu.slots)) throw new TypeError("An alternative menu needs an id and slots");
    this.menus.set(menu.id, { ...menu, slots: menu.slots.map(slot => ({ ...slot })) });
    return this;
  }

  bindPrimitive(primitive, menuId, options = {}) {
    return this.registerBinding({ ...options, id: `primitive:${primitive}`, menuId, matches: shape => shape.primitive === primitive });
  }

  registerBinding(binding) {
    if (!binding?.id || typeof binding.matches !== "function") throw new TypeError("An alternative binding needs an id and matches(shape)");
    this.bindings.set(binding.id, { ...binding });
    return this;
  }

  resolve(shape, context = {}) {
    for (const binding of this.bindings.values()) {
      const menu = this.menus.get(binding.menuId);
      if (menu?.slots.length && binding.matches(shape, context) &&
          (!binding.hasTargets || binding.hasTargets(shape, context)) && menu.slots.some(slot=>
            this.toolFor(slot,shape) && actionApplicable(slot.toolId,shape,context))) return menu;
    }
    return null;
  }

  toolFor(slot,shape) { return (!shape || contextAllowed(slot?.toolId,shape.primitive)) ? this.tools.get(slot?.toolId) || null : null; }

  configure(raw) {
    const layouts=normalizeAlternativeMenus(raw);
    for(const [id,slots] of Object.entries(layouts)) this.registerMenu({id,slots:slots.map((toolId,i)=>({id:["first","second","third"][i],toolId}))});
    return this;
  }
}

function createAlternativeActionRegistry() {
  const registry = registerAlternativeTools(new AlternativeActionRegistry());
  registry.registerMenu({ id: "primitive", slots: [
    { id: "first", toolId: null },
    { id: "second", toolId: null },
    { id: "third", toolId: null }
  ] });
  registry.registerMenu({id:"ellipse",slots:[
     {id:"first",toolId:"stroke-link"},{id:"second",toolId:"stroke-files"},{id:"third",toolId:"stroke-tags"}
  ]});
  registry.bindPrimitive("ellipse", "ellipse");
  registry.registerMenu({ id: "wave", slots: [
    { id: "first", toolId: "quick-highlight" },
    { id: "second", toolId: "text-color" },
    { id: "third", toolId: "stroke-width" }
  ] });
  registry.bindPrimitive("wave", "wave");
  registry.registerMenu({ id: "rectangle", slots: [
    { id: "first", toolId: "flashcard" }, { id: "second", toolId: "callout" }, { id: "third", toolId: "markdown-embed" }
  ] });
  registry.bindPrimitive("rectangle", "rectangle");
  return registry;
}

module.exports = { AlternativeActionRegistry, createAlternativeActionRegistry };
