// Drive the same view/virtual clock as the gesture suite. No renderer, helper,
// real waits or access to an Obsidian vault. Time of delivery and time of input
// intentionally differ (queued raw/move copies and late timers).
const {normalizeInput}=require('../src/input/input-profile');
function replay(h, report, {lower, settle=500, onStep}={}) {
  const {view,advance,tick,timers}=h;
  const events=Array.isArray(report)?report:report.events;
  if (!Array.isArray(events) || report.overflow) throw Error('Expected a complete event trace');
  view.input=normalizeInput({...report.input, profile:report.profile||report.input?.profile,
    lower:lower||report.lower||report.input?.lower||(report.version===3?'Space':'F9'),upper:report.upper||report.input?.upper});
  if(view.pieMenu) view.pieMenu.input=view.input;
  let now=0;
  function until(t,late) {
    if (!Number.isFinite(t) || t<now || t>120000) throw Error('Invalid delivery time');
    if (!late) while(now<t) {
      let step=Math.min(now+16,t);
      for(const timer of timers.values()) if(timer.at>now) step=Math.min(step,timer.at);
      advance(step-now); now=step; tick();
    }
    else {tick(t-now); now=t;}
  }
  for(const item of events) {
    const [t,type,pointerId,x,y,button,buttons,pressure]=Array.isArray(item)?item:[];
    const row=Array.isArray(item)?{t,type,pointerId,x,y,button,buttons,pressure}:item;
    until(row.received ?? row.t, row.delayTimers);
    const code=row.upperKey?view.input.upper:row.code||view.input.lower;
    const event={...h.event(row.x??300,row.y??300,row.type),timeStamp:row.timeStamp??row.t,
      target:row.target==='scroll'?view.scrollEl:view.svg,code,key:code==='Space'?' ':code,repeat:!!row.repeat,
      pointerType:row.pointerType||'pen',pointerId:row.pointerId??1,isPrimary:row.isPrimary!==false,
      buttons:row.buttons??0,button:row.button??-1,pressure:row.pressure??0,width:row.width,height:row.height,
      cancelable:true,stopPropagation(){},stopImmediatePropagation(){},preventDefault(){this.defaultPrevented=true;}};
    switch(row.type) {
      case 'blur': view.onWindowBlur();break;
      case 'keydown': view.onKeyDown(event);break;
      case 'keyup': view.onKeyUp(event);break;
      case 'contextmenu': view.onContextMenu(event);break;
      case 'pointerdown': case 'pointermove': case 'pointerrawupdate': case 'pointerup':
      case 'pointercancel': case 'lostpointercapture': case 'pointerout':
        if(row.type==='lostpointercapture' && row.reason!=='capture-transfer') event.target.releasePointerCapture(event.pointerId);
        if(row.type==='pointerout' && row.leftWindow!=null) event.relatedTarget=row.leftWindow?null:view.svg;
        if(view.routeInput(event) || row.type!=='pointerout' && view.handleSketchPointer(event)) break;
        if(row.type==='pointerdown')view.onPointerDown(event);
        else if(row.type==='pointermove')view.onPointerMove(event);
        else if(row.type==='pointerrawupdate')view.onPointerRawUpdate(event);
        else if(row.type!=='pointerout'||view.panState||view.panContact||view.alternativeButton.press||view.pieMenu?.isOpen)view.onPointerEnd(event);
        break;
    }
    onStep?.(view,row);
  }
  until(now+settle);
  return {strokes:view.engine.getContentStrokes().length,history:view.engine.history.undoCount,
    sketch:view.sketchMode,tool:view.toolHost?.mode??null,pie:view.pieMenu?.section,open:!!view.pieMenu?.isOpen,
    zoom:view.zoom,left:view.scrollEl.scrollLeft,top:view.scrollEl.scrollTop,active:!!(view.drawing||view.panState||view.touch.busy||view.hardwareEraser.active||view.singleButton.busy||view.upperButton.press||view.lowerKeyHeld)};
}
module.exports={replay};
if (require.main===module) {
  const path=require('node:path');
  const result=require('node:child_process').spawnSync(process.execPath,['test',path.join(__dirname,'view-gestures.test.js'),'-t','offline input replay'],
    {stdio:'inherit',env:{...process.env,GRAPHITE_REPLAY:process.argv[2]?path.resolve(process.argv[2]):'',GRAPHITE_LOWER:process.argv[3]||''}});
  process.exitCode=result.status??1;
}
