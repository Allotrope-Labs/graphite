const { tr } = require("../../engine/i18n");
const { ellipseTargets, selectGestureTargets } = require("../../engine/stroke-selection");
const { strokeIdentityIds } = require("../../engine/stroke-identity");
const { selectableInk } = require("../comments/visibility");

const STROKE_LINK_TOOL = Object.freeze({id:"stroke-link",get title() { return tr("Ссылка на штрихи", "Stroke link"); },
  get hint() { return tr("Подчеркните, обведите или зачеркните цель", "Underline, circle, or cross out the strokes you want to link to"); }});

class StrokeLinkTool {
  constructor(host,{sourceIds,ellipseId,linkId,alternativeGuard}) {
    this.host=host;this.view=host.view;
    this.sourceIds=sourceIds;this.ellipseId=ellipseId;this.linkId=linkId||null;
    this.alternativeGuard=alternativeGuard;
    this.defersDocumentWork=!this.linkId;
  }
  static context(view,shape) {
    const candidates=view.engine.links.visibleStrokes().filter(stroke=>stroke.id!==shape.id &&
      !(shape.primitiveSources||[]).some(source=>source.id===stroke.id));
    const sources=ellipseTargets(shape.ellipseBase||shape.ellipse,selectableInk(view,candidates));
    if(!sources.length)return null;
    const existing=sources.map(stroke=>view.engine.links.sourceLink(stroke)).find(Boolean);
    if(existing) {view.strokeLinks?.openMenu(existing.id);return null;}
    return {sourceIds:sources.flatMap(strokeIdentityIds),ellipseId:shape.id};
  }
  pointerDown(event) {
    if(this.alternativeGuard && !this.alternativeGuard()){this.host.deactivate();return true;}
    if(event.button!==0||!event.isPrimary)return false;
    if(this.host.gesture)return true;
    if(this.linkId&&!this.view.engine.links.get(this.linkId)){this.host.deactivate();return true;}
    this.view.resetLowerTaps();event.preventDefault();this.view.pauseRecognition();
    this.host.gesture={pointerId:event.pointerId,points:[this.view.getPoint(event)]};
    try {this.view.svg.setPointerCapture(event.pointerId);}catch {this.cancelGesture();}
    this.render();return true;
  }
  pointerMove(event) {
    const gesture=this.host.gesture;
    if(!gesture||gesture.pointerId!==event.pointerId)return true;
    event.preventDefault();
    for(const sample of [...(event.getCoalescedEvents?.()||[]),event]) {
      const point=this.view.getPoint(sample),last=gesture.points.at(-1);
      if(Math.hypot(point.x-last.x,point.y-last.y)*this.view.zoom>=.5)gesture.points.push(point);
    }
    if(this.host.frame===null)this.host.frame=this.host.requestFrame(()=>{this.host.frame=null;this.render();});
    return true;
  }
  pointerUp(event) {
    const gesture=this.host.gesture;
    if(!gesture||gesture.pointerId!==event.pointerId)return true;
    if(event.type!=="pointerup"){this.cancelGesture();return true;}
    this.pointerMove(event);
    const points=gesture.points;
    this.cancelGesture();
    if(this.alternativeGuard && !this.alternativeGuard()){this.host.deactivate();return true;}
    const engine=this.view.engine,sourceIds=new Set(engine.links.resolve(this.sourceIds).map(stroke=>stroke.id));
    const candidates=engine.links.visibleStrokes().filter(stroke=>stroke.id!==this.ellipseId&&!sourceIds.has(stroke.id));
    const result=selectGestureTargets(points,selectableInk(this.view,candidates),{cellSize:engine.document.cellSize});
    if(!result.strokes.length){this.host.status(tr("Штрихи не найдены · повторите выделение", "No strokes found · Try selecting them again"));this.host.resumeRecognition();return true;}
    this.view.cancelPreviewWork();
    const targets=result.strokes.map(stroke=>stroke.id);
    const fade=this.linkId?null:this.view.captureStrokeFade(this.ellipseId);
    const changed=this.linkId?engine.links.append(this.linkId,targets):engine.links.create(this.sourceIds,targets,{consumeStrokeId:this.ellipseId});
    if(!changed){this.host.status(tr("Эти штрихи уже добавлены · выберите другие", "Already added · Choose other strokes"));this.host.resumeRecognition();return true;}
    if(!this.linkId)this.host.deactivate();
    else this.host.status(tr("Добавлено штрихов: {0} · можно выделить ещё · выход вручную", "Strokes added: {0} · Select more or exit when you’re done", result.strokes.length));
    this.view.renderAll();this.view.playStrokeFade(fade);this.view.markDirty();this.view.saveNow();this.host.resumeRecognition();return true;
  }
  cancelGesture({releasePointer=true}={}) {
    if(this.host.frame!==null)this.host.cancelFrame(this.host.frame);
    this.host.frame=null;
    const gesture=this.host.gesture;this.host.gesture=null;
    if(releasePointer&&gesture)this.host.release(gesture.pointerId);
    this.render();this.host.resumeRecognition();
  }
  render() {
    const layer=this.view.toolGroup;if(!layer)return;
    while(layer.firstChild)layer.removeChild(layer.firstChild);
    const points=this.host.gesture?.points;
    if(points?.length)layer.appendChild(this.host.svg("path",{class:"graphite-stroke graphite-link-gesture",
      d:this.view.pathData(points,true),"pointer-events":"none"}));
  }
  destroy() {this.cancelGesture();}
}

module.exports={StrokeLinkTool,STROKE_LINK_TOOL};
