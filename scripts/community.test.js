const {test,expect,beforeAll}=require('bun:test');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {fixture}=require('./splash-fixture');
const {runtime}=require('./fixtures/edition');
const snapshot=require('../resources/data/news.json');
const {origin,fallback}=require('../resources/cdn.json');
const other={id:'outside',title:'Outside',action:{type:'external',href:'https://example.com/'}};
const future={id:'future',title:'Future',action:{type:'future-action'}};
const mixed={...snapshot,revision:snapshot.revision+1,news:[other,...snapshot.news,future,{id:'setup',title:'Setup',action:{type:'settings',category:'pie'}}]};
let api;
beforeAll(async()=>{api=await runtime();});

test('the embedded Intent Hold release wins over both previous offline caches',async()=>{
  const old={...snapshot,revision:4,news:[{id:'allotrope-community',title:'Join our communities!',action:{type:'release',releaseId:'launch'}}]};
  const resource=new api.Resource('news',snapshot,api.readNews,{app:{loadLocalStorage:()=>({feed:old})}});
  try{
    await resource.ready;
    expect(resource.value.revision).toBeGreaterThan(old.revision);
    for(const lang of ['ru','en']){
      api.setLanguage(lang);
      const {news,releases}=api.catalog(resource.value);
      expect(news.map(card=>card.id)).toEqual(['intent-hold','graphite-launch','wizard-cat']);
      expect(news[0].title).toBe('Graphite 1.1.0: Intent Hold');
      expect(news[0].action.type).toBe('release');
      const release=releases[news[0].action.releaseId];
      expect(release.version).toBe('1.1.0');
      expect(release.intro).toContain(lang==='ru'?'Понимаем не только нажим':'Understanding not just pressure');
      expect(release.intro).toContain('Windows, macOS');
    }
  }finally{resource.close();}
});

test('unsupported cards are skipped in bundled and parsed news without accepting a broken replacement',()=>{
  const {communityNews}=require('../src/content/news-actions');
  const expected=[...snapshot.news.filter(item=>['release','settings'].includes(item.action.type)).map(item=>item.id),'setup'];
  expect(communityNews(mixed.news).map(item=>item.id)).toEqual(expected);
  expect(()=>communityNews([other,future])).toThrow('No supported');
  expect(api.readNews(mixed).news.map(item=>item.id)).toEqual(expected);
  expect(api.readNews({...mixed,news:[other,future]})).toBeNull();
  expect(api.readNews({...mixed,news:[...mixed.news,{...future,action:{type:'release',releaseId:'missing'}}]})).toBeNull();
});

test('saved preferences are distinct from contact policy, visible settings and draft edits',()=>{
  const base=api.normalizeSettings({pressureSource:'native',input:{nativeDiagnostics:true}});
  expect(base.pressureSource).toBe('native');expect(base.input.nativeDiagnostics).toBe(true);
  expect(base.pieMenu).toMatchObject({minPressure:.38,intentMinPressure:0,intentPacketLimit:4,holdDelayMs:180,holdDeadZonePx:4.6});
  for(const source of ['auto','pointer','native']){
    expect(api.effectivePressureSource(source)).toBe('pointer');expect(api.supportsIntentHold(source)).toBe(true);
  }
  for(const key of ['pressureSource','input.nativeDiagnostics','tutorialSheetsAutoUpdate'])expect(api.schema.SETTINGS_BY_ID.has(key)).toBe(false);
  for(const key of ['pieMenu.huionFix','pieMenu.intentPacketLimit','input.eraser','input.profile','input.upper','input.lower'])expect(api.schema.SETTINGS_BY_ID.has(key)).toBe(true);
  const hidden={pressureSource:'auto',tutorialSheetsAutoUpdate:true};
  const draft=new api.SetupDraft(base,{version:1,step:'hardware',values:hidden});
  draft.edit({'input.profile':'huion',pressureSource:'pointer'});
  expect(draft.commit().patch['pieMenu.huionFix']).toBe(true);
  for(const key in hidden)expect(draft.commit().patch).not.toHaveProperty(key);
  expect(draft.serialize().values).toMatchObject(hidden);draft.reset(true);expect(draft.serialize().values).toMatchObject(hidden);
  expect(base.onlineContentEnabled).toBe(false);expect(draft.commit().patch.onlineContentEnabled).toBeUndefined();
  const recorder=new api.SymbolRecorderModal({}, {symbolSettings:base.symbols},{debug:true});
  expect(recorder.sampleKey).toBe('samples');expect(recorder.minimum).toBe(7);
  for(const count of [6,8]){
    const ring=api.layoutSectors({count},'settings');expect(ring).toHaveLength(count);
    expect(api.pieAction(ring.find(s=>s.icon==='noti'))).toEqual({kind:'noti',id:'noti'});
  }
});

function surface(h){
  return {plugin:{manifest:require('../manifest.json')},store:{confirmed:api.normalizeSettings()},
    el(tag,parent,cls,text){const el=parent.appendChild(h.doc.createElement(tag));el.className=cls;if(text)el.textContent=text;return el;},
    button(parent,label,cb){const b=this.el('button',parent,'',label);b.addEventListener('click',cb);return b;}};
}
for(const lang of ['ru','en'])test(`${lang}: offline About, local pads and splash reject external cards at every UI boundary`,async()=>{
  api.setLanguage(lang);
  const expected=[...snapshot.news.filter(n=>['release','settings'].includes(n.action.type)).map(n=>n.id),'setup'];
  for(const href of [other.action.href,'javascript:bad',null]){
    const feed=api.readNews({...mixed,news:[{...other,action:{type:'external',href}},...mixed.news.slice(1)]});
    expect(feed.news.map(n=>n.id)).toEqual(expected);
  }
  expect(api.readNews({...mixed,news:[other]})).toBeNull();
  expect(api.readNews({...mixed,news:[{...other,action:{type:'release',releaseId:'missing'}}]})).toBeNull();
  const catalog=api.catalog(mixed);expect(catalog.news.map(n=>n.id)).toEqual(expected);
  expect(catalog.releases['wizard-cat'].intro).toContain(lang==='ru'?'котика-мага':'wizard cat');
  const network=api.networkText();expect(network.help).toContain('news.json');expect(network.help).toContain('founders.json');
  expect(JSON.stringify([network,catalog,api.schema.SETTINGS])).not.toMatch(/lava\.top|сборов|funding|Windows Native|PowerShell/i);
  const h=fixture(),calls=[],modal=surface(h);
  api.mountAbout(modal,h.parent);expect(h.parent.textContent).toContain('Community Edition');
  expect(h.parent.querySelectorAll('details')).toHaveLength(4);expect(h.parent.querySelectorAll('a').map(a=>a.href)).toEqual(catalog.community.map(c=>c.href));
  const pads=api.mountInputCheck(modal,h.parent),buttons=h.parent.querySelectorAll('button');expect(buttons).toHaveLength(2);
  const pad=h.parent.querySelector('.graphite-input-check-pad');
  for(const [i,kind] of ['pen','touch'].entries()){
    buttons[i].click();expect(pad.hidden).toBe(false);h.pointer(pad,kind,{pressure:.53});pads.suspend();expect(pad.hidden).toBe(true);
  }
  pads.destroy();
  const raw={...catalog,news:[other,...catalog.news],support:{href:other.action.href,label:'Test'}};
  const screen=new api.SplashScreen(h.parent,{catalog:raw,motionQuery:new api.MotionPreference(h.win),onAction:a=>calls.push(a)});
  try{
    screen.update({visible:true,selectedMode:'a4-grid'});screen.updateNews(raw);
    expect(screen.feed.querySelectorAll('a')).toHaveLength(0);expect(screen.feed.querySelectorAll('button')).toHaveLength(expected.length);
    expect(screen.element.querySelectorAll('a')).toHaveLength(3);expect(screen.catalog.support).toBeNull();
    await screen.activate(other.action);expect(calls).toHaveLength(0);
    for(const card of [catalog.news[0],catalog.news.at(-1)])await screen.activate(card.action);
    expect(calls.map(a=>a.type)).toEqual(['release','settings']);expect(h.doc.opened).toEqual([]);
  }finally{screen.destroy();}
});

test('Community reads Full news offline and keeps its own revisions; funding is never requested',async()=>{
  const key='graphite:news:v1',saved=new Map([[key,{feed:structuredClone(mixed)}]]),requests=[];
  const app={loadLocalStorage:k=>saved.get(k),saveLocalStorage:(k,v)=>saved.set(k,v)};
  expect(()=>new api.Resource('funding',{},()=>null,{app})).toThrow('Disabled');
  expect(()=>api.resourceUrl(origin,'funding')).toThrow();expect(()=>api.resourceUrl('https://example.com','news')).toThrow();
  await expect(api.download(origin+'/data/funding.json')).rejects.toThrow('Unexpected feed');
  const fresh={...mixed,revision:mixed.revision+1};
  const resource=new api.Resource('news',snapshot,api.readNews,{app,request:async url=>{
    requests.push(url);return url.startsWith(origin)?snapshot:fresh;
  }});
  try{
    await resource.ready;await resource.refresh();expect(requests).toEqual([]);
    expect(resource.value.revision).toBe(mixed.revision);expect(resource.value.news.some(n=>n.id==='outside'||n.id==='future')).toBe(false);
    resource.enabled=true;await resource.refresh();await resource.refresh();
    expect(requests).toEqual([origin,fallback].map(base=>base+'/data/news.json'));
    expect(resource.next-Date.now()).toBeWithin(6*3600000-1000,6*3600000+1);
    expect(saved.get(key).feed).toEqual(mixed);expect(saved.get('graphite:community:news:v1').feed).toEqual(api.readNews(fresh));
    resource.setEnabled(false);expect(resource.timer).toBeUndefined();
  }finally{resource.close();}
  const reopened=new api.Resource('news',snapshot,api.readNews,{app});await reopened.ready;
  expect(reopened.value.revision).toBe(fresh.revision);reopened.close();
});

test('each attempt times out after 15s, the first retry is 60s and opt-out cancels both timers and I/O',async()=>{
  const h=fixture(),r=await runtime('community',h.win),attempts=[];
  const resource=new r.Resource('founders',{revision:1},v=>v,{storage:{read:()=>null},request:(url,signal)=>{
    attempts.push({url,signal});return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted'))));
  }});
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  try{
    expect(resource.interval).toBe(24*3600000);resource.setEnabled(true);await tick();h.advance(14999);expect(attempts[0].signal.aborted).toBe(false);
    h.advance(1);await tick();expect(attempts.map(a=>a.url)).toEqual([origin,fallback].map(base=>base+'/data/founders.json'));
    h.advance(15000);await tick();expect(resource.next-Date.now()).toBeWithin(59000,60001);
    resource.setEnabled(false);expect(h.timers.size).toBe(0);
    resource.next=0;resource.setEnabled(true);await tick();resource.setEnabled(false);await tick();
    expect(attempts).toHaveLength(3);expect(attempts.at(-1).signal.aborted).toBe(true);expect(h.timers.size).toBe(0);
  }finally{resource.close();}
});

test('Welcome keeps the original handwriting; projected founders yield to local ink',async()=>{
  const {NAME,isTutorial}=require('../src/onboarding/tutorial-asset');
  const bytes=readFileSync(resolve(__dirname,'../resources/data',NAME));
  const tree=await api.readDocument(bytes);expect(isTutorial(tree)).toBe(true);
  const engine=new (require('../engine').GraphiteEngine)();engine.load({verifiedGraphiteTree:tree});
  const {origin,layout}=require('../src/onboarding/founders'),doc=engine.document,y=origin(doc);
  const base=await require('../src/content/founders').founderStrokes(require('../resources/data/founders.json'));
  expect(y).toBeGreaterThan(0);expect(base.length).toBeGreaterThan(0);
  const stroke=(id,y)=>require('../engine/geometry').createStroke([{x:51,y},{x:74,y:y+14}],{id});
  const remote=[...base,{...stroke('new-name',191),width:2}];
  const plan=()=>layout(doc,base,remote,s=>engine.widths.width(s));
  const before=engine.serialize();expect(plan().items.some(item=>item.s.id==='new-name')).toBe(true);expect(engine.serialize()===before).toBe(true);
  doc.addWetStroke(stroke('my-ink',y+191));const edited=engine.serialize();
  expect(plan().items.some(item=>item.s.id==='new-name')).toBe(false);expect(plan().hidden.has('my-ink')).toBe(false);expect(engine.serialize()===edited).toBe(true);
},15000);
