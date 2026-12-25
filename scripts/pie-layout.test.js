const {test,expect}=require("bun:test");
require('../engine/i18n').setLanguage('ru');
const {normalizePieLayout,layoutSectors,DEFAULT_LAYOUT}=require("../src/pie-layout");
const {PressurePieMenu,PIE_GEOMETRY,PIE_DEFAULTS}=require("../src/pie-menu");
function menu(layout){
  const timers=new Map();let id=0;
  const schedule=fn=>{timers.set(++id,fn);return id;},cancel=id=>timers.delete(id);
  const win={performance:{now:()=>0},setTimeout:schedule,clearTimeout:cancel,requestAnimationFrame:schedule,cancelAnimationFrame:cancel};
  const element=()=>({style:{setProperty(key,value){this[key]=value;}},classList:{toggle(){}},setAttribute(){},appendChild(){},remove(){},offsetWidth:120,offsetHeight:40});
  const doc={defaultView:win,body:element(),createElement:element,createElementNS:element};
  win.innerWidth=win.innerHeight=600;
  const pie=new PressurePieMenu({ownerDocument:doc},{layout,getPenSettings:()=>({width:4,smoothing:80,color:"#ff0000"})});
  const open=()=>{pie.arm({clientX:300,clientY:300,pressure:0,pointerId:1,pointerType:"mouse"});pie.menuCenter={x:300,y:300};pie.state="open";};
  const point=(angle,radius=70)=>({x:300+radius*Math.cos(angle*Math.PI/180),y:300+radius*Math.sin(angle*Math.PI/180)});
  open();return {pie,point,open};
}
test("Pie profiles preserve repeated assignments and fixed empty slots while rejecting forbidden actions",()=>{
  const raw={count:8,profiles:{6:{tools:[null,"scissors",null,null,null,null]},8:{tools:["transform","transform","stroke-link","flashcard","comment-pen",null,null,null],settings:["width","scissors",null,"width",null,null,null,null]}}};
  const normalized=normalizePieLayout(raw);expect(normalized.profiles[6].tools).toEqual(raw.profiles[6].tools);
  expect(normalized.profiles[8].tools).toEqual(["transform","transform",null,null,"comment-pen",null,null,null]);expect(normalized.profiles[8].settings).toEqual(["width","scissors",null,"width",null,null,null,null]);
  expect(normalizePieLayout(normalized)).toEqual(normalized);expect(layoutSectors(normalized)).toHaveLength(8);
});
test("repeated actions release independently from every slot in both profiles and pages",()=>{
  for(const count of [6,8])for(const page of ["tools","settings"])for(const id of ["scissors","width","smoothing"]){
    const layout=normalizePieLayout({count,profiles:{[count]:{[page]:Array(count).fill(id)}}});
    for(let index=0;index<count;index++){const {pie,point}=menu(layout);pie.section=page;const sample=point(-90+index*360/count),result=pie.release({clientX:sample.x,clientY:sample.y});expect(result.item.actionId).toBe(id);expect(result.item.id).toBe(layoutSectors(layout,page)[index].id);pie.destroy();}
  }
});
test("six and eight sector centers and both sides of every boundary match their action slots",()=>{
  for(const count of [6,8]){
    const {pie,point}=menu({...DEFAULT_LAYOUT,count});const step=360/count;
    for(const page of ["tools","settings"]){pie.section=page;const sectors=layoutSectors(pie.layout,page);
      sectors.forEach((sector,index)=>{expect(sector.angle).toBe(-90+index*step);expect(sector.halfAngle).toBe(step/2);
        expect(pie.hitTest(point(sector.angle)).id).toBe(sector.id);expect(pie.hitTest(point(sector.angle+step/2-.001)).id).toBe(sector.id);
        expect(pie.hitTest(point(sector.angle+step/2+.001)).id).toBe(sectors[(index+1)%count].id);
      });expect(pie.hitTest(point(0,10))).toBeNull();
    }pie.destroy();
  }
});
test("empty eight-sector slots release without an action and zero pressure never closes an opened Pie",()=>{
  const {pie,point}=menu({...DEFAULT_LAYOUT,count:8});pie.moveSample({clientX:point(0).x,clientY:point(0).y,pressure:0});expect(pie.isOpen).toBe(true);
  const result=pie.release({clientX:point(0).x,clientY:point(0).y});expect(result.item.reserved).toBe(true);expect(result.action).toBeNull();expect(result.selection).toBeNull();pie.destroy();
});
test("external reset directions and their gutters stay independent of the six/eight assignments",()=>{
  for(const count of [6,8]){
    const layout=normalizePieLayout({count,profiles:{[count]:{settings:Array(count).fill(null)}}}),{pie,point}=menu(layout);pie.section="settings";
    for(const [resetId,angle]of [["width",-90],["smoothing",-30],["color",30]])pie.resetBadgeEls.set(resetId,{available:true,wasAvailable:true,target:{resetId,angle}});
    const radius=(PIE_GEOMETRY.resetInnerRadius+8)*PIE_GEOMETRY.scale;
    for(const [resetId,angle]of [["width",-90],["smoothing",-30],["color",30]])expect(pie.hitTest(point(angle,radius)).resetId).toBe(resetId);
    for(const angle of [-60,0,60])expect(pie.hitTest(point(angle,radius))).toBeNull();pie.destroy();
  }
});
test("active gestures freeze layout/settings; reverting a queued layout cancels it and next open begins on tools",()=>{
  const {pie,open}=menu(DEFAULT_LAYOUT),old=JSON.stringify(pie.layout);pie.setLayout({...DEFAULT_LAYOUT,count:8});pie.setSettings({...PIE_DEFAULTS,holdDelayMs:900});
  expect(JSON.stringify(pie.layout)).toBe(old);expect(pie.settings.holdDelayMs).toBe(PIE_DEFAULTS.holdDelayMs);pie.setLayout(DEFAULT_LAYOUT);expect(pie.nextLayout).toBeNull();
  pie.section="settings";pie.cancel();open();expect(pie.section).toBe("tools");expect(pie.settings.holdDelayMs).toBe(900);expect(pie.layout.count).toBe(6);
  pie.setLayout({...DEFAULT_LAYOUT,count:8});pie.cancel();open();expect(pie.layout.count).toBe(8);pie.destroy();
});

test("sandbox status follows the displayed layout through active contacts and pending releases",()=>{
  const {pie,open}=menu(DEFAULT_LAYOUT),Panel=require("../src/pie-settings").createPieSettingsModal(class {}),panel=new Panel({},{});
  panel.testPie=pie;panel.layoutStatusEl={};pie.onLayoutApplied=()=>panel.refreshLayoutStatus();
  panel.setLayout({...DEFAULT_LAYOUT,count:8},{draft:true});expect(pie.layout.count).toBe(6);expect(panel.layoutStatusEl.textContent).toContain("со следующего жеста");
  pie.cancel();pie.pendingRelease={passive:true};panel.setLayout({...DEFAULT_LAYOUT,count:8},{draft:true});expect(pie.layout.count).toBe(6);expect(panel.layoutStatusEl.textContent).toContain("со следующего жеста");
  pie.pendingRelease=null;open();expect(pie.layout.count).toBe(8);expect(panel.layoutStatusEl.textContent).toBe("Проверяется черновик · не применён");
  panel.setLayout({...DEFAULT_LAYOUT,count:8});expect(pie.nextLayout).toBeNull();expect(panel.layoutStatusEl.textContent).toBe("Проверяется сохранённая раскладка");pie.destroy();
});
test("active pens offer primary pen in either layout without changing their stored assignment",()=>{
  for(const count of [6,8]){const {pie,point}=menu({...DEFAULT_LAYOUT,count});pie.getPenId=()=>"comment-pen";const sector=pie.sectors().find(s=>s.penId==="comment-pen");
    expect(pie.hitTest(point(sector.angle)).penId).toBe("primary-pen");expect(pie.sectors().find(s=>s.id===sector.id).penId).toBe("comment-pen");pie.destroy();}
});

test("every Pie tool, pen and setting can be assigned, previewed and released on either page",()=>{
  const {PIE_ACTIONS}=require("../src/pie-layout");
  for(const count of [6,8])for(const page of ["tools","settings"])for(const [id,action]of Object.entries(PIE_ACTIONS)){
    const assignments=Array(count).fill(null);assignments[0]=id;
    const layout={count,profiles:{[count]:{[page]:assignments}}},normalized=normalizePieLayout(layout);
    expect(normalized.profiles[count][page][0]).toBe(id);
    const {pie,point}=menu(layout),previews=[];pie.section=page;pie.onSettingPreview=sector=>previews.push(sector?.settingId||null);
    const {x:clientX,y:clientY}=point(-90),sample={clientX,clientY,pressure:0};
    pie.moveSample(sample);expect(previews.at(-1)).toBe(action.settingId||null);
    const result=pie.release(sample);expect(result.item.actionId).toBe(id);expect(result.settingId).toBe(action.settingId||null);
    expect(result.action.kind).toBe(action.settingId?"setting":action.toolId?"tool":action.penId?"pen":"noti");pie.destroy();
  }
});

test("Noti uses a separate five percent draw before choosing a line",()=>{
  const {pickNotiText}=require("../src/noti");
  const pick=(chance,index)=>pickNotiText(()=>{const draw=chance;chance=index;return draw;});
  expect(pick(.04999,0)).toBe("Wait, what did the prof say?");
  expect(pick(.05,0)).toBe("Purr...");
  expect(pick(.95,.99999)).toBe("Prrrow!");
});

test("Noti upgrades factory layouts once, preserving edited and deliberately cleared slots",()=>{
  const {migrateSettings}=require("../src/settings/migrations");
  const old=normalizePieLayout();
  old.profiles[6].settings[4]=null;old.profiles[8].settings[5]=null;
  const upgraded=migrateSettings({settingsVersion:3,pieLayout:old});
  for(const count of [6,8]){
    const sectors=layoutSectors({...upgraded.pieLayout,count},"settings");
    expect(sectors.find(s=>s.id==="lower-left").actionId).toBe("noti");
  }
  expect(migrateSettings({...upgraded,pieLayout:old}).pieLayout).toEqual(old);
  old.profiles[6].settings[0]="color";old.profiles[8].settings[5]="scissors";
  expect(migrateSettings({settingsVersion:3,pieLayout:old}).pieLayout).toEqual(old);
});

test("Pie action normalization rejects unknown, inherited and non-string IDs on either page",()=>{
  for(const page of ["tools","settings"]){
    const invalid=["stroke-link","flashcard","__proto__","constructor",["width"],{}];
    expect(normalizePieLayout({profiles:{6:{[page]:invalid}}}).profiles[6][page]).toEqual(Array(6).fill(null));
  }
});
