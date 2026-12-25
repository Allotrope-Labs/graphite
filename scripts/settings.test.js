const { describe, test, expect } = require("bun:test");
require('../engine/i18n').setLanguage('ru');
const { SettingsStore } = require("../src/settings/store");
const { migrateSettings } = require("../src/settings/migrations");
const { SCHEMA_VERSION, applyPatch, clone } = require("../src/settings/normalize");
const { createDeviceStorage, rootKey, LOCAL_KEY, vaultLocalStorage } = require("../src/settings/storage");

describe('interface language',()=>{
  const {setLanguage,locale,tr}=require('../engine/i18n');
  test('switching language keeps vault data literal and handles reordered values and English plurals',()=>{
    const path='Заметки/{0} · $& · {1:one|many}.md';
    const message=count=>tr('{0}: штрихов — {1}', '{1} {1:stroke|strokes} in {0}',path,count);
    try {
      expect(migrateSettings({}).language).toBe('en');
      expect(migrateSettings({language:'invalid'}).language).toBe('en');
      expect(migrateSettings({language:'invalid'},'ru').language).toBe('ru');
      expect(migrateSettings({language:'en'},'ru').language).toBe('en');
      setLanguage(undefined);expect(locale()).toBe('en-US');
      setLanguage('en');expect(locale()).toBe('en-US');
      expect(message(1)).toBe(`1 stroke in ${path}`);
      expect(message(0)).toBe(`0 strokes in ${path}`);
      expect(message(21)).toBe(`21 strokes in ${path}`);
      setLanguage('ru');expect(locale()).toBe('ru-RU');
      expect(message(2)).toBe(`${path}: штрихов — 2`);
    } finally {setLanguage('ru');}
  });
  test('catalogs loaded before vault preferences follow the current language without changing option IDs',()=>{
    const schema=require('../src/settings/schema'),{presentation}=require('../src/settings/presentation');
    const {SYMBOL_CATEGORIES}=require('../engine/symbol-catalog'),{formats}=require('../src/storage/formats');
    const setup=require('../src/onboarding/pages'),{PROFILES}=require('../src/input/input-profile');
    const registry=require('../src/alternative-actions').createAlternativeActionRegistry();
    const labels=()=>[setup.pages[0][0],PROFILES.single,formats[0].label,SYMBOL_CATEGORIES[0].title,
      registry.tools.get('markdown-embed').label,presentation(schema.SETTINGS_BY_ID.get('language')).label];
    const options=()=>schema.SETTINGS.map(({id,options})=>[id,Object.keys(options||{})]);
    const russian=labels(),ids=options();
    try {
      setLanguage('en');
      expect(labels()).toEqual(['Let’s set up your pen','Single-button pen','Full JSON','Basics','Embeds','Interface language']);
      expect(registry.tools.get('stroke-link').label).toBe('Stroke links');
      expect(registry.tools.get('markdown-embed').labelFor({view:{engine:{embeds:{forStroke:()=>null}}},stroke:{primitive:'rectangle'}})).toBe('Embed a note');
      expect(options()).toEqual(ids);
      setLanguage('ru');expect(labels()).toEqual(russian);
    } finally {setLanguage('ru');}
  });
});

describe('pen keyboard learning',()=>{
  const {BindingLearner}=require('../src/input/binding-learner');
  const {bindingLabel}=require('../src/input/binding-codes');
  const {mapped,lowerKey}=require('../src/input/key-bindings');
  const {normalizeInput}=require('../src/input/input-profile');
  test('only matching releases advance, including long holds, swapped keys and physical codes across layouts',()=>{
    const l=new BindingLearner();
    l.keyDown({code:'F8',repeat:true});l.keyUp({code:'F8'});expect(l.lower).toBeNull();
    l.keyDown({code:'F8'});l.keyDown({code:'F8'});l.keyDown({code:'F8',repeat:true});l.keyUp({code:'F9'});
    expect(l.held).toBe('F8');expect(l.lower).toBeNull();
    l.keyUp({code:'F8'});l.keyDown({code:'F8'});l.keyUp({code:'F8'});
    expect(l.error).toBe('duplicate');expect(l.complete).toBe(false);
    l.keyDown({code:'F9'});l.keyUp({code:'F9'});expect(l.complete).toBe(true);
    expect(normalizeInput(l)).toMatchObject({lower:'F8',upper:'F9'});
    l.back();l.keyDown({code:'KeyA',key:'ф'});l.keyUp({code:'KeyA',key:'a'});
    l.keyDown({key:' '});l.keyUp({code:'Space'});
    expect(normalizeInput(l)).toMatchObject({lower:'KeyA',upper:'Space'});
    expect(['KeyA','Digit5','Numpad2','Backslash','Space','F24'].map(bindingLabel)).toEqual(['A','5','Num 2','\\','Пробел','F24']);
  });
  test('reject chords, IME and reserved or unknown codes; reset on blur loses only the interrupted step',()=>{
    const l=new BindingLearner();
    for(const event of [{code:'KeyA',shiftKey:true},{code:'KeyA',keyCode:229},{code:'KeyZ',ctrlKey:true},
      {code:'Quote',key:'Dead'},{code:'KeyA',isComposing:true},{key:'a'},
      ...['ControlLeft','AltRight','Escape','Tab','Enter','Delete','ArrowUp','PageUp','Backspace','F25','__proto__'].map(code=>({code}))]){
      l.keyDown(event);l.keyUp(event);expect(l.lower).toBeNull();
    }
    l.keyDown({code:'Digit1'});l.keyDown({code:'KeyA'});l.keyUp({code:'Digit1'});l.keyUp({code:'KeyA'});
    expect(l.lower).toBeNull();expect(l.error).toBe('overlap');
    l.keyDown({code:'Comma'});l.keyUp({code:'Comma'});l.keyDown({code:'KeyA'});l.resetPress();l.keyUp({code:'KeyA'});
    expect(l.lower).toBe('Comma');expect(l.complete).toBe(false);
  });
  test('Num Lock navigation does not start gestures or training but releases a held keypad key',()=>{
    const l=new BindingLearner(),input=normalizeInput({lower:'Numpad2'});
    const off={code:'Numpad2',key:'ArrowDown',getModifierState:()=>false};
    const on={code:'Numpad2',key:'2',getModifierState:()=>true};
    l.keyDown(off);l.keyUp(off);expect(l.error).toBe('numLock');expect(lowerKey(off,input)).toBe(false);
    l.keyDown(on);l.keyUp(on);expect(l.lower).toBe('Numpad2');expect(lowerKey(on,input)).toBe(true);
    expect(mapped({...off,type:'keyup'},input.lower)).toBe(true);
  });
});

describe('pen edits on a shared settings file', () => {
  async function fixture() {
    const {PenFile} = require('../src/settings/pen-file');
    const seed = clone(migrateSettings({},'ru'));
    seed.penSettings.extension = {keep:true, message:'},\"width\":5', nested:[1, {value:'\\'}]};
    seed.penSettings.smoothing = 47;
    const disk = {text:JSON.stringify({note:'🖊', nested:{penSettings:{width:5}}, ...seed}, null, 2)
      .replace(/("smoothing": 47,\s*)"width": 2/,'$1"w\\u0069dth": 2'), writes:0, reads:0, full:0};
    const adapter = {
      async read() { disk.reads++; return disk.text; },
      async process(path, edit) {
        const next = edit(disk.text);
        if (disk.fail === 'before') throw Error('disk full');
        disk.writes++; disk.text = next;
        if (disk.fail === 'after') throw Error('late error');
        return next;
      }
    };
    const penFile = new PenFile(adapter, 'data.json');
    const store = new SettingsStore({initial:await penFile.load(),penFile,
      write:data=>{disk.full++;disk.text=JSON.stringify(data);}});
    await store.initialize();
    return {store, disk, adapter};
  }
  test('only the requested token changes, including escaped keys, nested data and offsets after several edits', async () => {
    const {store,disk}=await fixture(), before=disk.text, symbols=store.confirmed.symbols;
    await store.update({'penSettings.width':3.25});
    expect(disk.text).toBe(before.replace('"w\\u0069dth": 2','"w\\u0069dth": 3.25'));
    await store.update({'penSettings.penType':'handwriting','penSettings.color':'#abcdef'});
    await store.update({'penSettings.width':2});
    expect(disk).toMatchObject({reads:1,writes:3,full:0});
    expect(store.confirmed.symbols).toBe(symbols);
    await store.update({smoothZoom:false});
    expect(JSON.parse(disk.text).penSettings).toEqual({...JSON.parse(before).penSettings,penType:'handwriting',color:'#abcdef'});
  });
  test('large calibration is compacted only at commit, preserving unknown tokens and exact strings',async()=>{
    const {store,disk}=await fixture(), raw=JSON.parse(disk.text);
    raw.symbols.samples=[{id:'🖊',symbol:'*',strokes:[[[0,0,.4,0],[2,5,.6,10]]]}];
    const extra={label:'\t  «тест» 🖊 \\" \\u1234 \n',padding:'x'.repeat(1024*1024+8)};
    const text='\ufeff'+JSON.stringify({extra,...raw},null,2).replace('"extra":','"n": 9007199254740993123, "extra":');
    disk.text=text;await store.reload();expect(disk.text).toBe(text);
    disk.fail='before';await expect(store.update({'penSettings.width':3})).rejects.toThrow('disk full');
    expect(disk.text).toBe(text);disk.fail=null;
    await store.update({'penSettings.width':4.25});await store.update({'penSettings.smoothing':85});
    expect(disk.text.charCodeAt(0)).toBe(0xfeff);
    expect(disk.text.slice(1)).not.toMatch(/[^\x20-\x7e]/);
    expect(disk.text.includes('"n":9007199254740993123')).toBe(true);
    const parsed=JSON.parse(disk.text.slice(1));
    expect(parsed.extra).toEqual(extra);expect(parsed.symbols).toEqual(raw.symbols);
    expect(parsed.penSettings).toEqual({...raw.penSettings,width:4.25,smoothing:85});
    expect(disk.full).toBe(0);
  });
  async function calibratedSetup() {
    const {store,disk}=await fixture(),raw=JSON.parse(disk.text);
    delete raw.input;
    raw.symbols.samples=[{id:'one',symbol:'*',strokes:[[[0,0,.4,0],[2,5,.6,10]]]}];
    raw.appearance.extension={note:'"accent": null',padding:'x'.repeat(256*1024)};
    raw.pressureSource='auto';
    disk.text=JSON.stringify(raw,null,2);
    const writes=[];
    store.deviceStorage={scope:'device',write:data=>writes.push(data.values)};
    await store.reload();
    return {store,disk,writes,raw};
  }
  test('setup saves preserve calibration and device isolation across mixed resets, pen edits and reload',async()=>{
    const {store,disk,writes,raw}=await calibratedSetup();
    const samples=store.confirmed.symbols.samples;
    await store.update({menuSide:'left',beginnerMode:false,pressureSource:'native','appearance.accent':'#abcdef',
      'penDefaults.width':4.75,'input.profile':'wacom',onlineContentEnabled:true});
    await store.update({'penSettings.smoothing':85});
    await store.update(require('../src/quick-setup/modal').resetPatch(store.confirmed));
    await store.update({'appearance.baseInk':'#001122',quickSetupEnabled:true});
    await store.reload();
    expect(disk).toMatchObject({full:0,writes:4});
    const saved=JSON.parse(disk.text);
    expect(saved.symbols).toEqual(raw.symbols);expect(saved.appearance.extension).toEqual(raw.appearance.extension);
    expect(saved).not.toHaveProperty('input');expect(saved.pressureSource).toBe('auto');
    expect(writes.at(-1)).toMatchObject({input:{profile:'wacom'},pressureSource:'pointer'});
    expect(saved).toMatchObject({menuSide:'right',beginnerMode:true,onlineContentEnabled:true,quickSetupEnabled:true,
      appearance:{accent:'#abcdef',baseInk:'#001122'},penDefaults:{width:4.75},penSettings:{width:4.75,smoothing:85}});
    expect(store.confirmed.symbols.samples).toBe(samples);
    expect(store.lastDisk).toEqual(saved);
  });
  test('mixed quick settings roll back locally on a concurrent edit or a failed shared write',async()=>{
    const {store,disk,writes,raw}=await calibratedSetup();
    const patch={menuSide:'left',pressureSource:'native'};
    disk.text=JSON.stringify({...raw,menuSide:'left'});
    await expect(store.update(patch,{expected:{menuSide:'right'}})).rejects.toMatchObject({code:'SETTINGS_CONFLICT'});
    expect(writes.at(-1).pressureSource).toBe('pointer');expect(disk.writes).toBe(0);
    disk.fail='before';
    await expect(store.update({...patch,menuSide:'right'})).rejects.toThrow('disk full');
    expect(writes.at(-1).pressureSource).toBe('pointer');
    expect(store.confirmed).toMatchObject({menuSide:'left',pressureSource:'pointer'});
    disk.fail=null;disk.text=JSON.stringify({...raw,menuSide:'left',smoothZoom:false});
    await store.update({...patch,menuSide:'right'});
    expect(writes.at(-1).pressureSource).toBe('native');
    expect(JSON.parse(disk.text)).toMatchObject({smoothZoom:false,pressureSource:'auto',menuSide:'right'});
  });
  test('a second window changes the same length text before commit, guarded edits reject, independent edits rebase',async()=>{
    const {store,disk}=await fixture();
    const external=JSON.parse(disk.text);external.penSettings.width=4;external.penSettings.smoothing=35;
    disk.text=JSON.stringify(external);
    await expect(store.update({'penSettings.width':3},{expected:{'penSettings.width':2}})).rejects.toMatchObject({code:'SETTINGS_CONFLICT'});
    expect(disk.writes).toBe(0);
    disk.text=disk.text.replace('"smoothing":35','"smoothing":60');
    await store.update({'penSettings.width':5});
    expect(store.confirmed.penSettings.smoothing).toBe(60);
    expect(JSON.parse(disk.text).penSettings).toMatchObject({width:5,smoothing:60});
  });
  test('a full save primes calibrated pen edits only when the host reread matches, even across a race or a failed read',async()=>{
    const {store,disk,adapter}=await fixture();
    const sample={id:'one',symbol:'*',strokes:[[[0,0,.4,0],[2,5,.6,10]]]};
    await store.update({'symbols.samples':[sample]});
    const reads=disk.reads;
    await store.update({'penSettings.width':4});
    expect(disk.reads).toBe(reads);expect(disk.writes).toBe(1);
    const write=store.write, read=adapter.read;
    store.write=data=>{write(data);disk.text=disk.text.replace('"width":4','"width":5');};
    await store.update({beginnerMode:false});
    await expect(store.update({'penSettings.width':3},{expected:{'penSettings.width':4}})).rejects.toMatchObject({code:'SETTINGS_CONFLICT'});
    expect(store.confirmed.penSettings.width).toBe(5);
    store.write=data=>{write(data);adapter.read=async()=>{throw Error('offline');};};
    await store.update({beginnerMode:true});
    await expect(store.update({'penSettings.smoothing':50})).rejects.toThrow('offline');
    adapter.read=read;await store.update({'penSettings.smoothing':30});
    expect(JSON.parse(disk.text)).toMatchObject({beginnerMode:true,penSettings:{width:5,smoothing:30}});
    expect(JSON.parse(disk.text).symbols.samples).toEqual(store.confirmed.symbols.samples);
  });
  test('external canvas preferences reach the live view before rebasing a pen-only notification',async()=>{
    const {store,disk}=await fixture(),changes=[];
    const view={applyCanvasPreferences:({beginnerMode,canvasCursorStyle})=>changes.push([beginnerMode,canvasCursorStyle])};
    const plugin={settings:store.confirmed,app:{workspace:{getLeavesOfType:()=>[{view}]}}};
    store.onChange=(settings,store,paths)=>require('../src/settings/apply').applySettings(plugin,settings,paths);
    disk.text=JSON.stringify({...JSON.parse(disk.text),canvasCursorStyle:'none',beginnerMode:false});
    await store.update({'penSettings.width':3});
    expect(changes).toEqual([[false,'none']]);expect(plugin.penSettings.width).toBe(3);
    expect(JSON.parse(disk.text)).toMatchObject({canvasCursorStyle:'none',beginnerMode:false});
  });
  test('lost acknowledgement is verified, failed write is not replayed by the next edit',async()=>{
    const {store,disk}=await fixture(); disk.fail='before';
    await expect(store.update({'penSettings.width':5})).rejects.toThrow('disk full');
    expect(store.confirmed.penSettings.width).toBe(2);
    disk.fail='after'; await store.update({'penSettings.smoothing':25});
    expect(disk.writes).toBe(1);expect(store.confirmed.penSettings).toMatchObject({width:2,smoothing:25});
    expect(JSON.parse(disk.text).penSettings.width).toBe(2);
  });
  test('an unverifiable acknowledgement blocks further writes until a successful reread',async()=>{
    const {store,disk,adapter}=await fixture();
    const read=adapter.read;disk.fail='after';adapter.read=async()=>{throw Error('offline');};
    await expect(store.update({'penSettings.width':4})).rejects.toMatchObject({code:'SETTINGS_UNVERIFIED'});
    expect(store.confirmed.penSettings.width).toBe(2);
    disk.fail=null;
    await expect(store.update({'penSettings.smoothing':20})).rejects.toThrow('offline');
    expect(disk.writes).toBe(1);
    adapter.read=read;await store.update({'penSettings.smoothing':25});
    expect(disk.writes).toBe(2);
    expect(store.confirmed.penSettings).toMatchObject({width:4,smoothing:25});
  });
  for(const text of ['{','{"settingsVersion":99}', '{"penSettings":{"width":2,"w\\u0069dth":3}}'])
    test(`external invalid settings are never overwritten — ${text}`,async()=>{
      const {store,disk}=await fixture();disk.text=text;
      await expect(store.update({'penSettings.width':3})).rejects.toThrow();
      expect(disk.text).toBe(text); expect(store.confirmed.penSettings.width).toBe(2);
    });
});

const deferred = () => { let resolve,reject; const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject}; };
const turn = async () => { for(let i=0;i<32;i++)await Promise.resolve(); };
function memory(initial={}) {
  let disk=migrateSettings(initial);const writes=[],applied=[];
  const store=new SettingsStore({initial:disk,read:async()=>clone(disk),write:async data=>{writes.push(clone(data));disk=clone(data);},
    onChange:value=>applied.push(clone(value))});
  return {store,writes,applied,setDisk:value=>{disk=clone(value);},disk:()=>disk};
}

describe("settings normalization and migration",()=>{
  test("permanent VDB display is opt-in after upgrade and persists across restarts",async()=>{
    expect(migrateSettings({}).showVdb).toBe(false);
    let disk={...migrateSettings({}),settingsVersion:2,showVdb:true};
    const open=()=>new SettingsStore({initial:disk,read:async()=>disk,write:async value=>{disk=clone(value);}});
    const store=open();await store.initialize();
    expect(disk).toMatchObject({settingsVersion:SCHEMA_VERSION,showVdb:false});
    await store.update({showVdb:true});
    const reopened=open();await reopened.initialize();expect(reopened.confirmed.showVdb).toBe(true);
  });
  test("symbol-pack migration distinguishes first run, legacy storage and explicitly disabled v2 packs",async()=>{
    const {PACKS}=require("../engine/symbol-catalog"),ids=PACKS.map(pack=>pack.id);
    expect(migrateSettings(null).symbols).toMatchObject({version:2,packs:[]});
    for(const raw of [{symbols:{packs:[]}},{settingsVersion:1,symbols:{version:1,packs:["math"]}}]){
      const migrated=migrateSettings(raw);expect(migrated).toMatchObject({settingsVersion:SCHEMA_VERSION,symbols:{version:2,packs:ids}});expect(migrateSettings(migrated)).toEqual(migrated);
      expect(applyPatch(migrated,{"symbols.packs":[]}).symbols.packs).toEqual([]);
    }
    expect(migrateSettings({settingsVersion:2,symbols:{version:2,packs:[]}}).symbols.packs).toEqual([]);
    let disk={...migrateSettings({}),settingsVersion:1,symbols:{version:1,packs:[]}},writes=0;
    const store=new SettingsStore({initial:disk,read:async()=>disk,write:async value=>{disk=clone(value);writes++;}});
    await store.initialize();expect(writes).toBe(1);expect(disk.symbols.packs).toEqual(ids);expect(disk.settingsVersion).toBe(SCHEMA_VERSION);
    await store.initialize();expect(writes).toBe(1);
  });
  test("older settings default to standard gesture recognition and clamp imported sensitivity",()=>{
    const older=migrateSettings({settingsVersion:4,scratchErase:false});
    expect(older).toMatchObject({scratchErase:false,scratchSensitivity:27});
    expect(applyPatch(older,{scratchSensitivity:-5}).scratchSensitivity).toBe(0);
    expect(applyPatch(older,{scratchSensitivity:125}).scratchSensitivity).toBe(100);
    expect(migrateSettings({scratchSensitivity:"0"}).scratchSensitivity).toBe(27);
  });
  test("all descriptors have presentation groups, distinct help and valid application labels",()=>{
    const {SETTINGS}=require("../src/settings/schema"),{GROUPS,COPY,APPLY_LABELS}=require("../src/settings/presentation");
    expect(SETTINGS).toHaveLength(92);expect(Object.keys(COPY)).toHaveLength(SETTINGS.length);
    for(const d of SETTINGS){expect(GROUPS[d.category].some(([id])=>id===COPY[d.id].group)).toBe(true);expect(COPY[d.id].help.length).toBeGreaterThan(30);expect(APPLY_LABELS[d.apply]).toBeTruthy();}
  });
  test('canvas preferences survive upgrades and stay independent of splash hints',async()=>{
    const model=memory({settingsVersion:3,showHints:false,canvasCursorStyle:'unexpected'});
    expect(model.store.value).toMatchObject({beginnerMode:true,canvasCursorStyle:'crosshair',showHints:false});
    expect(memory({settingsVersion:4,canvasCursorStyle:'outlined-dot'}).store.value.canvasCursorStyle).toBe('filled-dot');
    for(const style of ['hollow-dot','filled-dot','none','crosshair']) {
      await model.store.update({canvasCursorStyle:style,beginnerMode:false,showHints:true});
      expect(memory(model.disk()).store.value).toMatchObject({canvasCursorStyle:style,beginnerMode:false,showHints:true});
    }
  });
  test("symbol category and per-sign exclusions normalize, persist and preserve every personal sample",async()=>{
    const {SYMBOL_CATEGORIES}=require("../engine/symbol-catalog"),{cleanSample}=require("../engine/symbol-templates");
    const sample=cleanSample(require("../default_templates.json").templates[0]),model=memory({symbols:{version:2,samples:[sample],debugSamples:[sample]}});
    await model.store.update({"symbols.disabledCategories":["core","core","math","unknown"],"symbols.disabledSymbols":["★","★","≈","unknown"],"symbols.packs":["math"]});
    expect(model.disk().symbols).toMatchObject({disabledCategories:["core"],disabledSymbols:["★","≈"],packs:["math"]});
    await model.store.reload();const resumed=memory(model.disk());expect(resumed.store.confirmed.symbols).toEqual(model.store.confirmed.symbols);
    expect(resumed.store.confirmed.symbols.samples).toHaveLength(1);expect(resumed.store.confirmed.symbols.debugSamples).toHaveLength(1);
    expect(migrateSettings({}).symbols.disabledCategories).toEqual([]);expect(SYMBOL_CATEGORIES.map(category=>category.id)).toEqual(["core","math","arrows","logic"]);
  });
  test("first-run factory preferences reproduce the configured writing experience with native and Huion recovery off",()=>{
    const value=migrateSettings({});
    expect(value).toMatchObject({cellSize:16,paddingCells:0,smoothingCells:3,blockingMaxGapCells:16,
      clusterXRadiusFast:76,clusterXRadiusSlow:34,clusterYRadius:28,fastTimeGapMs:400,lineTolerancePx:16,
      lineMinVoxels:6,lineSensitivity:1,ellipseSensitivity:1.3,scratchErase:true,scratchSensitivity:27,arrowGestures:true,
      smoothZoom:true,smoothScroll:true,quickEditEnabled:true,recognitionLanguage:"auto",pressureSource:"pointer"});
    expect(value.penSettings).toEqual({smoothing:50,width:2,color:null,penType:"standard"});expect(value.penDefaults).toEqual(value.penSettings);
    expect(value.pieMenu).toEqual({minPressure:.38,intentMinPressure:0,intentPacketLimit:4,maxPressure:.95,slowMs:160,fastMs:110,holdDelayMs:180,
      loadDeadZonePx:12,holdDeadZonePx:4.6,menuDeadZonePx:27,huionFix:false,mousePressure:.85});
    expect(value.symbols).toMatchObject({mode:"off",enabled:false,sensitivity:.75,gestureMode:"veto",standaloneBullets:false,packs:[],greek:[],samples:[],debugSamples:[]});
    expect(value.commentVisibility).toEqual({});
    // New-document preferences must not rewrite the version-pinned fallback
    // used to reconstruct an unconfigured legacy document.
    expect(value.legacyFieldDefaults).toMatchObject({cellSize:32,paddingCells:0,smoothingCells:2,clusterXRadiusFast:64,clusterXRadiusSlow:24,clusterYRadius:20});
    const changed=applyPatch(value,{cellSize:96,"penSettings.smoothing":0,"pieMenu.minPressure":.8});
    expect(changed.cellSize).toBe(96);expect(migrateSettings({})).toEqual(value);
  });
  test("upgrading preserves explicit old preferences and device choices instead of imposing new defaults",async()=>{
    const initial={cellSize:24,paddingCells:1,clusterYRadius:12,smoothingCells:0,ellipseSensitivity:.6,lineMinVoxels:12,scratchErase:false,symbols:{mode:"auto"},
      pressureSource:"native",pieMenu:{huionFix:true,minPressure:.7},penSettings:{smoothing:0,width:3},commentVisibility:{"existing.graphite":false}};
    const value=migrateSettings(initial);
    expect(value).toMatchObject(initial);expect(value.legacyFieldDefaults).toMatchObject({cellSize:24,paddingCells:1,clusterYRadius:12,smoothingCells:0});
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
    expect(edited.legacyFieldDefaults).toEqual(migrated.legacyFieldDefaults);expect(edited.settingsVersion).toBe(SCHEMA_VERSION);expect({}.polluted).toBeUndefined();
    expect(raw.legacyFieldDefaults).toBeUndefined();
  });
  test("legacy baseline uses document bounds before UI bounds and malformed schemas are rejected",()=>{
    const value=migrateSettings({cellSize:128,clusterYRadius:100,smoothingCells:20});
    expect(value.cellSize).toBe(96);expect(value.clusterYRadius).toBe(40);expect(value.smoothingCells).toBe(4);
    expect(value.legacyFieldDefaults).toMatchObject({cellSize:128,clusterYRadius:100,smoothingCells:20});
    for(const raw of [[],"bad",{settingsVersion:SCHEMA_VERSION+1},{settingsVersion:"1"},{settingsVersion:-1}])expect(()=>migrateSettings(raw)).toThrow();
  });
});

describe("confirmed settings coordinator",()=>{
  test("normalized branches and sample geometry remain immutable while unrelated patches reuse them",()=>{
    const sample=require("../engine/symbol-templates").cleanSample(require("../default_templates.json").templates[0]);
    const base=migrateSettings({symbols:{version:2,samples:[sample],debugSamples:[sample]}}),before=clone(base);
    const next=applyPatch(base,{"appearance.accent":"#123456"});
    for(const key of ["symbols","penSettings","penDefaults","pieMenu","pieLayout","alternativeMenus","commentVisibility","legacyFieldDefaults"])expect(next[key]).toBe(base[key]);
    expect(next.appearance).not.toBe(base.appearance);
    expect(Reflect.set(base.appearance,"baseInk","bad")).toBe(false);
    expect(Reflect.set(base.symbols.samples[0].strokes[0][0],0,NaN)).toBe(false);
    expect(()=>base.symbols.samples.push(sample)).toThrow();expect(base).toEqual(before);
    const changed=applyPatch(next,{"symbols.sensitivity":.9});expect(changed.symbols).not.toBe(base.symbols);
    expect(changed.symbols.samples).toBe(base.symbols.samples);expect(changed.symbols.debugSamples).toBe(base.symbols.debugSamples);
    const replacement=clone(changed.symbols.samples);replacement[0].strokes[0][0][0]=NaN;
    expect(applyPatch(changed,{"symbols.samples":replacement}).symbols.samples).toHaveLength(0);
    const {normalizeSymbolSettings}=require("../engine/symbol-templates"),mutable=normalizeSymbolSettings({samples:[sample]});
    mutable.samples=[{symbol:"invalid",strokes:[]}];expect(normalizeSymbolSettings(mutable,mutable).samples).toHaveLength(0);
  });
  test("optimistic cache invalidates on failure, confirmation and external reload without duplicate runtime apply",async()=>{
    const model=memory(),store=model.store;await store.initialize();const applied=model.applied.length,baseline=store.value,gate=deferred();
    store.write=async value=>{await gate.promise;model.setDisk(value);};
    const failed=store.update({"appearance.accent":"#123456"}).catch(error=>error),first=store.value;
    expect(first).toBe(store.value);expect(first).not.toBe(baseline);expect(model.applied).toHaveLength(applied);
    const later=store.update({zoomSpeed:2}),second=store.value;
    expect(second).toBe(store.value);expect(second).not.toBe(first);expect(second.appearance.accent).toBe("#123456");
    gate.reject(new Error("offline"));await failed;await later.catch(()=>{});
    expect(store.value).toBe(store.confirmed);expect(store.value.appearance.accent).toBeNull();expect(model.applied).toHaveLength(applied);
    store.write=async value=>model.setDisk(value);await store.update({zoomSpeed:2});
    expect(model.applied).toHaveLength(applied+1);expect(store.value.zoomSpeed).toBe(2);
    const confirmed=store.value;model.setDisk({...model.disk(),zoomSpeed:3});await store.reload();
    expect(store.value).not.toBe(confirmed);expect(store.value.zoomSpeed).toBe(3);expect(model.applied).toHaveLength(applied+2);
    model.setDisk({...model.disk(),settingsVersion:SCHEMA_VERSION+1});await store.reload().catch(()=>{});
    expect(store.readOnly).toBe(true);expect(store.value.zoomSpeed).toBe(3);expect(model.applied).toHaveLength(applied+2);
  });
  test("persistence consumers receive detached nested data and base-only changes refresh reset targets",async()=>{
    const {applySettings}=require("../src/settings/apply"),initial=migrateSettings({},'ru'),calls={presentation:0,recognition:0,pen:0};
    const plugin={settings:initial,app:{workspace:{getLeavesOfType:()=>[{view:{applyPreferences(){calls.presentation++;},engine:{configureRecognition(){calls.recognition++;}}}}]}},runtimeSymbolSettings:()=>{throw Error("cosmetic edits rebuilt symbols");},refreshPenSettings(){calls.pen++;}};
    const store=new SettingsStore({initial,write:async data=>{data.appearance.baseInk="#badbad";data.penDefaults.width=6;},onChange:value=>applySettings(plugin,value)});
    await store.initialize();await store.update({"appearance.accent":"#123456"});
    expect(store.confirmed.appearance.baseInk).toBeNull();expect(store.confirmed.penDefaults.width).toBe(2);
    expect(calls).toEqual({presentation:1,recognition:0,pen:0});
    await store.update({"penSettings.width":4});await store.update({"penDefaults.width":4});
    expect(store.confirmed.penSettings.width).toBe(4);expect(store.confirmed.penDefaults.width).toBe(4);
    expect(calls).toEqual({presentation:1,recognition:0,pen:2});
    await store.update({quickEditEnabled:false});
    expect(plugin.settings.quickEditEnabled).toBe(false);
    expect(calls).toEqual({presentation:2,recognition:0,pen:2});
  });
  test("full settings replacement preserves explicit current pen overrides independently from the reset base",async()=>{
    const model=memory(),value=clone(model.store.confirmed);value.penDefaults.width=3;value.penDefaults.smoothing=65;value.penSettings.width=5;value.penSettings.smoothing=20;
    await model.store.update(value);expect(model.store.confirmed.penDefaults).toMatchObject({width:3,smoothing:65});expect(model.store.confirmed.penSettings).toMatchObject({width:5,smoothing:20});
    await model.store.update({penDefaults:{width:4,smoothing:35}});expect(model.store.confirmed.penSettings).toMatchObject({width:4,smoothing:35});
  });
  test("appearance migrates legacy files and independently inherits, overrides and forgets alternative colors",async()=>{
    const {pieColor,PIE_COLOR_KEYS}=require("../src/appearance"),model=memory({settingsVersion:2,penSettings:{color:"#123456"}});
    expect(model.store.confirmed.appearance).toMatchObject({baseInk:null,accentInk:{kind:"theme",role:"red"},quickHighlight:{color:{kind:"theme",role:"red"},increase:75}});
    await model.store.update({"appearance.pie.main.selection":"#ABCDEF","appearance.pie.main.separator":{kind:"theme",role:"cyan"},"appearance.pie.main.cursor":"#224466"});
    for(const key of PIE_COLOR_KEYS)expect(pieColor(model.store.value.appearance,"alternative",key)).toEqual(model.store.value.appearance.pie.main[key]);
    await model.store.update({"appearance.pie.alternative.selection":"#765432"});await model.store.update({"appearance.pie.main.selection":"#010203"});
    expect(pieColor(model.store.value.appearance,"alternative","selection")).toBe("#765432");
    expect(model.store.confirmed.appearance.pie.alternative).toMatchObject({separator:null,cursor:null});
    await model.store.update({"appearance.pie.alternative.selection":null});await model.store.update({"appearance.pie.main.selection":"#aabbcc"});
    await model.store.reload();const reopened=memory(model.disk());
    expect(pieColor(reopened.store.value.appearance,"alternative","selection")).toBe("#aabbcc");
    expect(reopened.store.confirmed.appearance.pie.alternative.selection).toBeNull();expect(reopened.store.confirmed.penSettings.color).toBe("#123456");
    const invalid=applyPatch(reopened.store.value,{"appearance.baseInk":"url(file)","appearance.accentInk":{kind:"theme",role:"invalid"},"appearance.quickHighlight.increase":999});
    expect(invalid.appearance).toMatchObject({baseInk:null,accentInk:{kind:"theme",role:"red"},quickHighlight:{increase:150}});
    expect(migrateSettings(invalid)).toEqual(invalid);
  });
  test("failed inherited-color edits never leak into confirmed appearance or later unrelated saves",async()=>{
    const model=memory(),gate=deferred();let attempts=0;
    model.store.write=async value=>{if(++attempts===1)await gate.promise;model.setDisk(value);};
    const failed=model.store.update({"appearance.pie.alternative.cursor":"#112233"}).catch(error=>error);
    const queued=model.store.update({"appearance.baseInk":"#abcdef"});gate.reject(new Error("offline"));await failed;await queued;
    expect(model.disk().appearance).toMatchObject({baseInk:"#abcdef",pie:{alternative:{cursor:null}}});
  });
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
    const model=memory();model.setDisk({...model.disk(),settingsVersion:SCHEMA_VERSION+1});
    const first=model.store.update({smoothZoom:false}).catch(error=>error),second=model.store.update({scrollSpeed:2}).catch(error=>error);
    await first;await second;expect(model.store.readOnly).toBe(true);expect(model.writes).toHaveLength(0);expect(model.disk().settingsVersion).toBe(SCHEMA_VERSION+1);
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
  test('Intent Hold upgrades local profiles without replacing tuned pressure or syncing device edits',async()=>{
    let disk={},local={version:1,initialized:true,values:{pressureSource:'native',pieMenu:{minPressure:.6,holdDelayMs:350}}};
    const open=async()=>{
      const store=new SettingsStore({initial:clone(disk),read:async()=>clone(disk),write:async value=>{disk=clone(value);},
        deviceStorage:{scope:'device',read:async()=>clone(local),write:async value=>{local=clone(value);}}});
      await store.initialize();return store;
    };
    const store=await open();
    expect(store.confirmed).toMatchObject({pressureSource:'native',pieMenu:{minPressure:.6,holdDelayMs:350,intentPacketLimit:4,intentMinPressure:0}});
    await store.update({pressureSource:'pointer','pieMenu.intentMinPressure':.07,'pieMenu.intentPacketLimit':3.7});
    await store.update({pressureSource:'native',scrollSpeed:2});
    expect((await open()).confirmed.pieMenu).toMatchObject({intentMinPressure:.07,intentPacketLimit:4});
    expect(disk.pieMenu?.intentMinPressure).toBeUndefined();expect(disk.pieMenu?.intentPacketLimit).toBeUndefined();
    for(const [input,expected] of [[25,20],[3.3,3],[0,0]]) {
      await store.update({'pieMenu.intentPacketLimit':input});
      expect((await open()).confirmed.pieMenu.intentPacketLimit).toBe(expected);
    }
  });
  test('tablet mappings stay local on initial migration, mixed shared edits, reload and duplicate conflicts',async()=>{
    const old={version:1,initialized:true,values:{pieMenu:{huionFix:true},pressureSource:'pointer'}};
    let disk={},local=old;
    const open=async()=>{
      const store=new SettingsStore({initial:clone(disk),read:async()=>clone(disk),write:async value=>{disk=clone(value);},
        deviceStorage:{scope:'device',read:async()=>clone(local),write:async value=>{local=clone(value);}}});
      await store.initialize();return store;
    };
    const store=await open();expect(store.confirmed.input).toMatchObject({lower:'F9',upper:'F8',profile:'dual',nativeDiagnostics:false});
    expect(disk.input).toBeUndefined();expect(store.confirmed.pieMenu.huionFix).toBe(true);
    const input={profile:'surface',lower:'Space',upper:'F12',pinch:false,nativeDiagnostics:true};
    await store.update({input,smoothScroll:false});expect(local.values.input).toMatchObject(input);expect(disk.input).toBeUndefined();
    expect(disk.smoothScroll).toBe(false);const next=await open();expect(next.confirmed.input).toMatchObject(input);
    await expect(next.update({'input.lower':'F12'})).rejects.toThrow('разные клавиши');
    expect(next.confirmed.input).toMatchObject(input);expect(disk.input).toBeUndefined();
    const expected={'input.lower':'Space','input.upper':'F12'};
    await next.update({'input.lower':'KeyA','input.upper':'Numpad2'},{expected});
    await expect(next.update({'input.lower':'F13','input.upper':'F14'},{expected})).rejects.toMatchObject({code:'SETTINGS_CONFLICT'});
    const restored=await open();
    expect(restored.confirmed.input).toMatchObject({...input,lower:'KeyA',upper:'Numpad2'});
    expect(restored.confirmed.pieMenu.huionFix).toBe(true);expect(disk.input).toBeUndefined();
  });
  const app=base=>({vault:{adapter:{getBasePath:()=>base}}});
  function host() { const values=new Map();return {values,localStorage:{getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)}}; }
  test('without local storage tablet mappings stay in the session across shared edits and external reloads',async()=>{
    const deviceStorage=createDeviceStorage(app('relative/vault'),host());
    let disk={},writes=0;
    const open=async()=>{
      const store=new SettingsStore({initial:clone(disk),deviceStorage,read:async()=>clone(disk),write:async data=>{writes++;disk=clone(data);}});
      await store.initialize();return store;
    };
    const store=await open(),initial=writes;
    expect(disk.input).toBeUndefined();
    await store.update({'input.profile':'surface','input.nativeDiagnostics':true});expect(writes).toBe(initial);
    await store.update({'input.upper':'F13',scrollSpeed:2});expect(disk.scrollSpeed).toBe(2);expect(disk.input).toBeUndefined();
    disk.scrollSpeed=1.5;await store.reload();
    expect(store.confirmed.input).toMatchObject({profile:'surface',upper:'F13',nativeDiagnostics:true});
    disk.input={lower:'F19',nativeDiagnostics:true};
    expect((await open()).confirmed.input).toMatchObject({profile:'dual',upper:'F8',nativeDiagnostics:false});
  });
  test("keys hash absolute public roots and relative roots never become a local scope",()=>{
    const first=app(require("path").resolve("vault-a")),second=app(require("path").resolve("vault-b"));
    expect(rootKey(first)).toMatch(/^graphite:device-prefs:v1:[a-f0-9]{64}$/);expect(rootKey(first)).not.toBe(rootKey(second));
    expect(rootKey(app("relative/vault"))).toBeNull();expect(createDeviceStorage(app("relative/vault"),host()).scope).toBe("vault");
    expect(createDeviceStorage({vault:{getName:()=>"Same name"}},host()).label).toBe("Общее для этого хранилища");
  });
  test('the ID change imports device preferences once and never revives cleared drafts',async()=>{
    const prefs={version:1,initialized:true,values:{pressureSource:'pointer'}},draft={version:1,step:'hardware'};
    const saved=new Map([['graphite-files:device-prefs:v1',prefs],['graphite-files:onboarding-draft:v1',draft]]);
    const instance={loadLocalStorage:key=>saved.get(key),saveLocalStorage:(key,value)=>saved.set(key,value)};
    const device=createDeviceStorage(instance);
    expect(await device.read()).toEqual(prefs);expect(saved.get('graphite:device-prefs:v1')).toEqual(prefs);
    await device.write({...prefs,values:{pressureSource:'auto'}});
    expect((await device.read()).values.pressureSource).toBe('auto');
    const open=()=>vaultLocalStorage(instance,'graphite:onboarding-draft:v1');
    expect(await open().read()).toEqual(draft);expect(saved.get('graphite:onboarding-draft:v1')).toEqual(draft);
    await open().write(null);expect(await open().read()).toBeNull();
  });
  test('legacy path-scoped preferences stay isolated by vault after the ID change',()=>{
    const first=app(require('path').resolve('first')),second=app(require('path').resolve('second')),storage=host();
    const previous={version:1,initialized:true,values:{input:{upper:'F13'}}};
    storage.values.set(rootKey(first).replace('graphite:', 'graphite-files:'),JSON.stringify(previous));
    expect(createDeviceStorage(second,storage).read()).toBeNull();
    expect(createDeviceStorage(first,storage).read()).toEqual(previous);
    expect(JSON.parse(storage.values.get(rootKey(first)))).toEqual(previous);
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
