const { describe, test, expect } = require("bun:test");
const { SettingsStore } = require("../src/settings/store");
const { migrateSettings } = require("../src/settings/migrations");
const { applyPatch, clone } = require("../src/settings/normalize");
const { createDeviceStorage, rootKey, LOCAL_KEY } = require("../src/settings/storage");

const deferred = () => { let resolve,reject; const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject}; };
const turn = async () => { for(let i=0;i<32;i++)await Promise.resolve(); };
function memory(initial={}) {
  let disk=migrateSettings(initial);const writes=[],applied=[];
  const store=new SettingsStore({initial:disk,read:async()=>clone(disk),write:async data=>{writes.push(clone(data));disk=clone(data);},
    onChange:value=>applied.push(clone(value))});
  return {store,writes,applied,setDisk:value=>{disk=clone(value);},disk:()=>disk};
}

describe("settings normalization and migration",()=>{
  test("symbol-pack migration distinguishes first run, legacy storage and explicitly disabled v2 packs",async()=>{
    const {PACKS}=require("../engine/symbol-catalog"),ids=PACKS.map(pack=>pack.id);
    expect(migrateSettings(null).symbols).toMatchObject({version:2,packs:[]});
    for(const raw of [{symbols:{packs:[]}},{settingsVersion:1,symbols:{version:1,packs:["math"]}}]){
      const migrated=migrateSettings(raw);expect(migrated).toMatchObject({settingsVersion:2,symbols:{version:2,packs:ids}});expect(migrateSettings(migrated)).toEqual(migrated);
      expect(applyPatch(migrated,{"symbols.packs":[]}).symbols.packs).toEqual([]);
    }
    expect(migrateSettings({settingsVersion:2,symbols:{version:2,packs:[]}}).symbols.packs).toEqual([]);
    let disk={...migrateSettings({}),settingsVersion:1,symbols:{version:1,packs:[]}},writes=0;
    const store=new SettingsStore({initial:disk,read:async()=>disk,write:async value=>{disk=clone(value);writes++;}});
    await store.initialize();expect(writes).toBe(1);expect(disk.symbols.packs).toEqual(ids);expect(disk.settingsVersion).toBe(2);
    await store.initialize();expect(writes).toBe(1);
  });
  test("all descriptors have presentation groups, distinct help and valid application labels",()=>{
    const {SETTINGS}=require("../src/settings/schema"),{GROUPS,COPY,APPLY_LABELS}=require("../src/settings/presentation");
    expect(SETTINGS).toHaveLength(48);expect(Object.keys(COPY)).toHaveLength(48);
    for(const d of SETTINGS){expect(GROUPS[d.category].some(([id])=>id===COPY[d.id].group)).toBe(true);expect(COPY[d.id].help.length).toBeGreaterThan(30);expect(APPLY_LABELS[d.apply]).toBeTruthy();}
  });
  test("symbol category and per-sign exclusions normalize, persist and preserve every personal sample",async()=>{
    const {SYMBOL_CATEGORIES}=require("../engine/symbol-catalog"),{cleanSample}=require("../engine/symbol-templates");
    const sample=cleanSample(require("../default_templates.json").templates[0]),model=memory({symbols:{version:2,samples:[sample],debugSamples:[sample]}});
    await model.store.update({"symbols.disabledCategories":["core","core","math","unknown"],"symbols.disabledSymbols":["✓","✓","≈","unknown"],"symbols.packs":["math"]});
    expect(model.disk().symbols).toMatchObject({disabledCategories:["core"],disabledSymbols:["✓","≈"],packs:["math"]});
    await model.store.reload();const resumed=memory(model.disk());expect(resumed.store.confirmed.symbols).toEqual(model.store.confirmed.symbols);
    expect(resumed.store.confirmed.symbols.samples).toHaveLength(1);expect(resumed.store.confirmed.symbols.debugSamples).toHaveLength(1);
    expect(migrateSettings({}).symbols.disabledCategories).toEqual([]);expect(SYMBOL_CATEGORIES.map(category=>category.id)).toEqual(["core","math","arrows","logic"]);
  });
  test("first-run factory preferences reproduce the configured writing experience with native and Huion recovery off",()=>{
    const value=migrateSettings({});
    expect(value).toMatchObject({cellSize:16,paddingCells:1,smoothingCells:3,blockingMaxGapCells:16,
      clusterXRadiusFast:76,clusterXRadiusSlow:34,clusterYRadius:12,fastTimeGapMs:400,lineTolerancePx:16,
      lineMinVoxels:6,lineSensitivity:1,ellipseSensitivity:1.3,scratchErase:true,arrowGestures:true,
      smoothZoom:true,smoothScroll:true,recognitionLanguage:"auto",pressureSource:"pointer"});
    expect(value.penSettings).toEqual({smoothing:100,width:2,color:null,penType:"standard"});
    expect(value.pieMenu).toEqual({minPressure:.4,maxPressure:.95,slowMs:160,fastMs:110,holdDelayMs:180,
      loadDeadZonePx:12,holdDeadZonePx:4.4,menuDeadZonePx:27,huionFix:false});
    expect(value.symbols).toMatchObject({mode:"auto",enabled:true,sensitivity:.75,gestureMode:"veto",standaloneBullets:false,packs:[],greek:[],samples:[],debugSamples:[]});
    expect(value.commentVisibility).toEqual({});
    // New-document preferences must not rewrite the version-pinned fallback
    // used to reconstruct an unconfigured legacy document.
    expect(value.legacyFieldDefaults).toMatchObject({cellSize:32,paddingCells:0,smoothingCells:2,clusterXRadiusFast:64,clusterXRadiusSlow:24,clusterYRadius:20});
    const changed=applyPatch(value,{cellSize:96,"penSettings.smoothing":0,"pieMenu.minPressure":.8});
    expect(changed.cellSize).toBe(96);expect(migrateSettings({})).toEqual(value);
  });
  test("upgrading preserves explicit old preferences and device choices instead of imposing new defaults",async()=>{
    const initial={cellSize:24,paddingCells:0,smoothingCells:0,ellipseSensitivity:.6,lineMinVoxels:12,scratchErase:false,
      pressureSource:"native",pieMenu:{huionFix:true,minPressure:.7},penSettings:{smoothing:0,width:3},commentVisibility:{"existing.graphite":false}};
    const value=migrateSettings(initial);
    expect(value).toMatchObject(initial);expect(value.legacyFieldDefaults).toMatchObject({cellSize:24,paddingCells:0,smoothingCells:0});
    let disk=clone(initial),local={version:1,initialized:true,values:{pressureSource:"auto",pieMenu:{huionFix:true}}};
    const store=new SettingsStore({initial,read:async()=>disk,write:async data=>{disk=clone(data);},
      deviceStorage:{scope:"device",read:async()=>clone(local),write:async data=>{local=clone(data);}}});
    await store.initialize();expect(store.confirmed.pressureSource).toBe("auto");expect(store.confirmed.pieMenu.huionFix).toBe(true);
    expect(disk.pressureSource).toBe("native");expect(disk.pieMenu.huionFix).toBe(true);
  });
  test("migration preserves intentional false, zero, null slots, unknown data and a pinned legacy baseline",()=>{
    const raw={smoothZoom:false,paddingPx:128,cellSize:16,smoothingCells:0,pieMenu:{holdDelayMs:0,huionFix:false},
      pieLayout:{count:8,profiles:{8:{tools:[null,null,null,null,null,null,null,null]}}},alternativeMenus:{wave:[null,null,null]},
      symbols:{samples:[]},commentVisibility:{"a.graphite":false,"b.graphite":true},custom:{value:null}};
    const migrated=migrateSettings(raw);
    expect(migrated.smoothZoom).toBe(false);expect(migrated.pieMenu.holdDelayMs).toBe(0);expect(migrated.smoothingCells).toBe(0);
    expect(migrated.alternativeMenus.wave).toEqual([null,null,null]);expect(migrated.pieLayout.profiles[8].tools).toEqual(Array(8).fill(null));
    expect(migrated.legacyFieldDefaults).toMatchObject({cellSize:16,paddingCells:8,smoothingCells:0});expect(migrated.custom).toEqual({value:null});
    expect(migrateSettings(migrated)).toEqual(migrated);
    const edited=applyPatch(migrated,{cellSize:96,"legacyFieldDefaults.cellSize":96,legacyFieldDefaults:{},settingsVersion:100,"__proto__.polluted":true});
    expect(edited.legacyFieldDefaults).toEqual(migrated.legacyFieldDefaults);expect(edited.settingsVersion).toBe(2);expect({}.polluted).toBeUndefined();
    expect(raw.legacyFieldDefaults).toBeUndefined();
  });
  test("legacy baseline uses document bounds before UI bounds and malformed schemas are rejected",()=>{
    const value=migrateSettings({cellSize:128,clusterYRadius:100,smoothingCells:20});
    expect(value.cellSize).toBe(96);expect(value.clusterYRadius).toBe(40);expect(value.smoothingCells).toBe(4);
    expect(value.legacyFieldDefaults).toMatchObject({cellSize:128,clusterYRadius:100,smoothingCells:20});
    for(const raw of [[],"bad",{settingsVersion:3},{settingsVersion:"1"},{settingsVersion:-1}])expect(()=>migrateSettings(raw)).toThrow();
  });
});

describe("confirmed settings coordinator",()=>{
  test("repeated layout assignments round-trip through migration, Apply, disk reload and a new store",async()=>{
    const model=memory(),layout=clone(model.store.confirmed.pieLayout);
    for(const count of [6,8])for(const page of ["tools","settings"])layout.profiles[count][page]=Array(count).fill(page==="tools"?"scissors":"smoothing");
    const alternativeMenus=Object.fromEntries(["ellipse","wave","rectangle"].map(primitive=>[primitive,Array(3).fill("stroke-width")]));
    await model.store.update({pieLayout:layout,alternativeMenus});await model.store.reload();const reopened=memory(model.disk());
    for(const store of [model.store,reopened.store]){expect(store.confirmed.pieLayout).toEqual(layout);expect(store.confirmed.alternativeMenus).toEqual(alternativeMenus);}
    expect(migrateSettings(model.disk())).toEqual(model.disk());
  });
  test("failed edits never reach runtime or resurrect when a queued disjoint edit succeeds",async()=>{
    const model=memory(),gate=deferred();let count=0;
    model.store.write=async data=>{if(++count===1)await gate.promise;model.setDisk(data);model.writes.push(clone(data));};
    const first=model.store.update({smoothZoom:false}).catch(error=>error);
    const second=model.store.update({scrollSpeed:2});await turn();
    expect(model.store.value.smoothZoom).toBe(false);expect(model.store.confirmed.smoothZoom).toBe(true);
    expect(model.applied.every(value=>value.smoothZoom===true)).toBe(true);
    gate.reject(new Error("disk full"));expect((await first).message).toBe("disk full");await second;
    expect(model.disk()).toMatchObject({smoothZoom:true,scrollSpeed:2});expect(model.store.status).toBe("saved");
  });
  test("reread rebases disjoint edits and conditional draft writes reject a second external change",async()=>{
    const model=memory(),base=clone(model.store.confirmed.alternativeMenus.wave);
    model.setDisk({...model.disk(),smoothZoom:false,custom:"external"});await model.store.update({scrollSpeed:1.5});
    expect(model.disk()).toMatchObject({smoothZoom:false,scrollSpeed:1.5,custom:"external"});
    model.setDisk({...model.disk(),alternativeMenus:{...model.disk().alternativeMenus,wave:["stroke-tags",null,null]}});
    await expect(model.store.update({"alternativeMenus.wave":["text-color",null,null]},{expected:{"alternativeMenus.wave":base}})).rejects.toMatchObject({code:"SETTINGS_CONFLICT"});
    expect(model.disk().alternativeMenus.wave).toEqual(["stroke-tags",null,null]);
    await model.store.update({"alternativeMenus.wave":["text-color",null,null]},{expected:{"alternativeMenus.wave":model.store.confirmed.alternativeMenus.wave}});
    expect(model.disk().alternativeMenus.wave).toEqual(["text-color",null,null]);
  });
  test("external reload cannot race a slow confirmed write",async()=>{
    const model=memory(),gate=deferred();model.store.write=async data=>{await gate.promise;model.setDisk(data);};
    const update=model.store.update({zoomSpeed:2});await turn();const reload=model.store.reload();
    gate.resolve();await update;await reload;
    expect(model.store.confirmed.zoomSpeed).toBe(2);expect(model.store.pending).toHaveLength(0);
  });
  test("newer external schemas stop all queued writes",async()=>{
    const model=memory();model.setDisk({...model.disk(),settingsVersion:3});
    const first=model.store.update({smoothZoom:false}).catch(error=>error),second=model.store.update({scrollSpeed:2}).catch(error=>error);
    await first;await second;expect(model.store.readOnly).toBe(true);expect(model.writes).toHaveLength(0);expect(model.disk().settingsVersion).toBe(3);
  });
  test("failed baseline initialization retries with the original captured profile",async()=>{
    let disk={cellSize:128,paddingPx:256},fail=true;
    const store=new SettingsStore({initial:disk,read:async()=>disk,write:async value=>{if(fail)throw new Error("offline");disk=clone(value);}});
    await store.initialize();expect(store.migrationPending).toBe(true);expect(store.confirmed.legacyFieldDefaults.paddingCells).toBe(2);
    fail=false;await store.update({cellSize:32});expect(disk.legacyFieldDefaults).toMatchObject({cellSize:128,paddingCells:2});
    expect(store.migrationPending).toBe(false);
  });
  test("local hardware stays out of shared writes and rolls back a failed mixed patch",async()=>{
    const model=memory({pressureSource:"auto"}),local=[];model.store.deviceStorage={scope:"device",read:async()=>null,write:async data=>local.push(clone(data))};
    await model.store.update({pressureSource:"pointer"});expect(model.writes).toHaveLength(0);expect(local.at(-1).values.pressureSource).toBe("pointer");
    await model.store.update({scrollSpeed:2});expect(model.disk().pressureSource).toBe("auto");
    model.store.write=async()=>{throw new Error("shared failure");};
    await expect(model.store.update({pressureSource:"native",smoothZoom:false})).rejects.toThrow("shared failure");
    expect(local.at(-1).values.pressureSource).toBe("pointer");expect(model.store.confirmed).toMatchObject({pressureSource:"pointer",smoothZoom:true});
  });
});

describe("compatible device storage",()=>{
  const app=base=>({vault:{adapter:{getBasePath:()=>base}}});
  function host() { const values=new Map();return {values,localStorage:{getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)}}; }
  test("keys hash absolute public roots and relative roots never become a local scope",()=>{
    const first=app(require("path").resolve("vault-a")),second=app(require("path").resolve("vault-b"));
    expect(rootKey(first)).toMatch(/^graphite-files:device-prefs:v1:[a-f0-9]{64}$/);expect(rootKey(first)).not.toBe(rootKey(second));
    expect(rootKey(app("relative/vault"))).toBeNull();expect(createDeviceStorage(app("relative/vault"),host()).scope).toBe("vault");
    expect(createDeviceStorage({vault:{getName:()=>"Same name"}},host()).label).toBe("Общее для этого хранилища");
  });
  test("both public host methods are required; initialized reset values supersede fallback",async()=>{
    const instance=app(require("path").resolve("vault")),storage=host(),previous={version:1,initialized:true,values:{pressureSource:"native"}};
    storage.localStorage.setItem(rootKey(instance),JSON.stringify(previous));instance.loadLocalStorage=()=>null;
    expect(createDeviceStorage(instance,storage).scope).toBe("device");
    let saved=null;instance.saveLocalStorage=async(key,value)=>{expect(key).toBe(LOCAL_KEY);saved=value;};instance.loadLocalStorage=()=>saved;
    const adapter=createDeviceStorage(instance,storage);expect(await adapter.read()).toEqual(previous);expect(saved).toEqual(previous);
    await adapter.write({version:1,initialized:true,values:{pressureSource:"auto"}});expect((await adapter.read()).values.pressureSource).toBe("auto");
  });
  test("corrupt JSON, future wrappers, quota failures and failed host migration stay visible",async()=>{
    const instance=app(require("path").resolve("vault")),storage=host(),key=rootKey(instance);
    storage.values.set(key,"{");await expect(Promise.resolve().then(()=>createDeviceStorage(instance,storage).read())).rejects.toThrow();
    storage.values.set(key,JSON.stringify({version:2,initialized:true,values:{}}));expect(()=>createDeviceStorage(instance,storage).read()).toThrow();
    const previous={version:1,initialized:true,values:{pressureSource:"pointer"}};storage.values.set(key,JSON.stringify(previous));
    instance.loadLocalStorage=()=>null;instance.saveLocalStorage=async()=>{throw new Error("quota");};
    await expect(createDeviceStorage(instance,storage).read()).rejects.toThrow("quota");expect(JSON.parse(storage.values.get(key))).toEqual(previous);
  });
  test("a host that silently drops a local write cannot confirm migration or a hardware edit",async()=>{
    const instance=app(require("path").resolve("vault")),storage=host(),previous={version:1,initialized:true,values:{pressureSource:"pointer"}};
    storage.values.set(rootKey(instance),JSON.stringify(previous));let local=null,fail=true;
    instance.loadLocalStorage=()=>local;instance.saveLocalStorage=(_,value)=>{if(!fail)local=clone(value);};
    const device=createDeviceStorage(instance,storage);await expect(device.read()).rejects.toThrow("Не удалось подтвердить");
    expect(local).toBeNull();expect(JSON.parse(storage.values.get(rootKey(instance)))).toEqual(previous);
    fail=false;expect(await device.read()).toEqual(previous);
    const model=memory();model.store.deviceStorage=device;fail=true;
    await expect(model.store.update({pressureSource:"native"})).rejects.toThrow("Не удалось подтвердить");
    expect(model.store.confirmed.pressureSource).toBe("pointer");expect(local).toEqual(previous);expect(model.writes).toHaveLength(0);
    fail=false;await model.store.update({pressureSource:"native"});expect(local.values.pressureSource).toBe("native");
  });
});
