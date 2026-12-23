const {test,expect}=require('bun:test');
const {resetPatch}=require('../src/quick-setup/modal');
const {migrateSettings}=require('../src/settings/migrations');
const {available}=require('../src/quick-setup/button');
const {QuickSetupTip}=require('../src/quick-setup/tip');
const {HudButtonInput}=require('../src/hud-button-input');

test('quick reset touches only applicable visible settings',()=>{
  const two=migrateSettings({onboardingState:'completed'}),one=migrateSettings({onboardingState:'completed',input:{profile:'single'}});
  const native=resetPatch(two,true),portable=resetPatch(two,false),single=resetPatch(one,false);
  expect(native.pressureSource).toBe('pointer');expect(portable).not.toHaveProperty('pressureSource');
  expect(portable['input.lower']).toBe('F9');expect(single['input.lower']).toBeUndefined();
  expect(Object.keys(native).sort()).toEqual(['beginnerMode','canvasCursorStyle','input.lower','input.upper','menuSide','pressureSource','quickEditEnabled']);
  expect(native).not.toHaveProperty('appearance');expect(native).not.toHaveProperty('newCanvasMode');
});

test('quick setup requires a loaded editable canvas without another surface',()=>{
  const view={ready:true,closing:false,file:{},loadedFile:null,documentLoaded:true,plugin:{settings:{onboardingState:'completed',quickSetupEnabled:true}}};
  expect(available(view)).toBe(false);view.loadedFile=view.file;expect(available(view)).toBe(true);
  view.splashScreen={blocksInput:true};expect(available(view)).toBe(false);view.splashScreen.blocksInput=false;
  view.setupScreen={};expect(available(view)).toBe(false);view.setupScreen=null;
  view.plugin.settingsStore={readOnly:true};expect(available(view)).toBe(false);view.plugin.settingsStore.readOnly=false;
  view.svg={ownerDocument:{}};view.plugin.settingsInputGates=new Set([view.svg.ownerDocument]);
  expect(available(view)).toBe(false);view.plugin.settingsInputGates.clear();expect(available(view)).toBe(true);
  view.storageBusy=true;expect(available(view)).toBe(false);view.storageBusy=false;
  view.session={conflict:true};expect(available(view)).toBe(false);
});

test('a delayed local write cannot restore a dismissed tip after restart',async()=>{
  let release,stored;
  const gate=new Promise(resolve=>{release=resolve;}),writes=[];
  const app={loadLocalStorage:()=>stored,async saveLocalStorage(key,value){
    writes.push(value);if(value)await gate;stored=value;
  }};
  const tip=new QuickSetupTip(app);
  tip.setPending(true);tip.setPending(false);await Promise.resolve();
  expect(writes).toEqual([true]);release();await tip.writes;
  expect(writes).toEqual([true,null]);
  const restart=new QuickSetupTip(app);await restart.initialize();expect(restart.pending).toBe(false);
});

test('the first active drawing consumes the saved tip only when the button is visible and usable',async()=>{
  let stored=true,blocked=false,visible=false,frame,shown=0,removed=0;
  const doc=new EventTarget(),leaf={},file={},classes=new Set();
  doc.defaultView={requestAnimationFrame(fn){frame=fn;return 1;},cancelAnimationFrame(){frame=null;}};
  const app={workspace:{activeLeaf:leaf,getMostRecentLeaf(){return this.activeLeaf;}},loadLocalStorage:()=>stored,saveLocalStorage:(key,value)=>{stored=value;}};
  const tip=new QuickSetupTip(app);await tip.initialize();
  const element={ownerDocument:doc,getClientRects:()=>visible?[{}]:[],classList:{add:s=>classes.add(s),remove:s=>classes.delete(s)}};
  const button={element},view={app,leaf,file,loadedFile:file,documentLoaded:true,ready:true,quickButton:button,
    inputBlocked:()=>blocked,plugin:{settings:{onboardingState:'completed',quickSetupEnabled:true}},
    hudEl:{createDiv(){shown++;return {setAttribute(){},createEl(){},createSpan(){},remove(){removed++;}};}}};
  app.workspace.activeLeaf={};tip.sync(view,button);expect(frame).toBeUndefined();
  app.workspace.activeLeaf=leaf;tip.sync(view,button);doc.hidden=true;frame();
  expect(tip.pending).toBe(true);doc.hidden=false;
  tip.sync(view,button);frame();expect(tip.pending).toBe(true);visible=true;
  tip.sync(view,button);blocked=true;frame();expect(shown).toBe(0);blocked=false;
  tip.sync(view,button);button.cancelTip();expect(frame).toBeNull();expect(tip.pending).toBe(true);
  tip.sync(view,button);frame();await tip.writes;
  expect(classes.has('is-pointed')).toBe(true);expect(stored).toBeNull();
  doc.dispatchEvent(new Event('keydown'));doc.dispatchEvent(new Event('pointerdown'));
  expect(classes.size).toBe(0);expect(removed).toBe(1);
  view.file=view.loadedFile={};frame=null;tip.sync(view,button);expect(frame).toBeNull();expect(shown).toBe(1);
});

test('one pen release plus its synthetic clicks cannot confirm twice, but a fresh tap or key can',()=>{
  const button=new EventTarget(),doc=button.ownerDocument=new EventTarget();
  doc.defaultView=Object.assign(new EventTarget(),{performance:{now:()=>100}});
  button.getBoundingClientRect=()=>({left:0,top:0,right:100,bottom:40});
  let count=0;
  const control=new HudButtonInput(button,{guardPenClick:true,activate:()=>count++});
  const send=(target,type,props)=>target.dispatchEvent(Object.assign(new Event(type,{cancelable:true}),props));
  const pen={pointerType:'pen',pointerId:7,button:0,clientX:10,clientY:10};
  const tap=()=>{send(button,'pointerdown',{...pen,buttons:1});send(doc,'pointerup',{...pen,buttons:0});};
  tap();send(button,'click',{...pen,detail:1});send(button,'click',{detail:0});
  expect(count).toBe(1);tap();expect(count).toBe(2);
  send(button,'keydown',{key:'Enter',repeat:true});send(button,'click',{detail:0});expect(count).toBe(2);
  send(button,'keydown',{key:'Enter',repeat:false});send(button,'click',{detail:0});expect(count).toBe(3);
  control.destroy();tap();expect(count).toBe(3);
});
