const { WaveEditSession } = require("./wave-edit-session");
const { alternativeTargets } = require("../../engine/alternative-targets");
const { strokeIdentityIds } = require("../../engine/stroke-identity");
const { selectableInk } = require("../comments/visibility");
const { actionAllowed, COMMON_ACTIONS, RECTANGLE_ACTIONS, DEFAULT_ALTERNATIVE_MENUS } = require("../alternative-layout");

let invocation = 0;
const geometry = stroke => JSON.stringify([stroke.points,stroke.symbol?.paths,stroke.arrow]);

function candidates(view) {
  const visible = view.engine.links?.visibleStrokes?.() || view.engine.getContentStrokes();
  const selectable = selectableInk(view,visible), allowed = new Set(selectable);
  // Identity-based mutations resolve all restored paths, including hidden ones.
  // Exclude the entire logical member if any of its paths is not selectable.
  const hiddenIds = new Set(view.engine.getContentStrokes().filter(stroke => !allowed.has(stroke)).flatMap(strokeIdentityIds));
  return selectable.filter(stroke => !strokeIdentityIds(stroke).some(id => hiddenIds.has(id)));
}
function actionApplicable(id, shape, context = {}) {
  if (!contextAllowed(id,shape?.primitive)) return false;
  if (!COMMON_ACTIONS.includes(id)) return true;
  return alternativeTargets(shape,context).length > 0;
}
function contextAllowed(id,primitive) {
  return actionAllowed(id,primitive) || Boolean(id && primitive && !Object.hasOwn(DEFAULT_ALTERNATIVE_MENUS,primitive) &&
    !COMMON_ACTIONS.includes(id) && !RECTANGLE_ACTIONS.includes(id));
}

// The invocation, rather than a particular control, owns selection and the
// document-work lock. Children borrow it; Back never disposes the selection.
class AlternativeMenuScope extends WaveEditSession {
  static create(owner,view,shape) {
    const source = view.engine.getContentStrokes().find(stroke => stroke.id === shape?.id);
    if (!source || view.isStrokeVisible?.(source) === false) return null;
    const targets = alternativeTargets(source,{strokes:candidates(view),cellSize:view.engine.document.cellSize});
    return new AlternativeMenuScope(owner,view,source,targets);
  }
  constructor(owner,view,shape,targets) {
    super(view,targets.flatMap(strokeIdentityIds),{waveId:shape.primitive === "rectangle" ? null : shape.id,anchor:shape.bbox});
    this.owner=owner;this.invocation=++invocation;this.primitive=shape.primitive;this.shapeId=shape.id;
    this.shapeGeometry=geometry(shape);this.consumed=false;
    this.frozenMembers=targets.map(stroke=>({ids:strokeIdentityIds(stroke),geometry:geometry(stroke)}));
  }
  validate({detached=false}={}) {
    if ((!detached && (this.closed || this.owner.scope !== this)) || this.view.engine.document !== this.document) return false;
    const all=this.view.engine.getContentStrokes(),shape=all.find(stroke=>stroke.id===this.shapeId);
    if (!this.consumed && (!shape || shape.primitive!==this.primitive || geometry(shape)!==this.shapeGeometry || this.view.isStrokeVisible?.(shape)===false)) return false;
    if (this.consumed && shape) return false;
    const targets=this.targets,visible=new Set(candidates(this.view));
    return targets.length===this.frozenMembers.length && targets.every(stroke=>visible.has(stroke) &&
      strokeIdentityIds(stroke).every(id=>this.selected.has(id)) && this.frozenMembers.some(member=>
        member.ids.some(id=>strokeIdentityIds(stroke).includes(id)) && geometry(stroke)===member.geometry));
  }
  get valid() { return this.validate(); }
  allows(id,options) { return contextAllowed(id,this.primitive) && this.validate(options) && (!COMMON_ACTIONS.includes(id) || this.targets.length>0); }
  didCommit() {
    if (this.primitive!=="rectangle" && !this.view.engine.getContentStrokes().some(stroke=>stroke.id===this.shapeId)) {this.waveId=null;this.consumed=true;}
  }
  update(value) { return this.allows("stroke-width") && super.update(value); }
  commit(value) { if (!this.allows("stroke-width")) {this.cancel();return false;}const changed=super.commit(value);if(changed)this.didCommit();return changed; }
  linkContext() {
    return {sourceIds:[...this.sourceIds],ellipseId:this.waveId,
      alternativeGuard:()=>this.allows("stroke-link",{detached:true})};
  }
}
module.exports={AlternativeMenuScope,actionApplicable,contextAllowed,candidates};
