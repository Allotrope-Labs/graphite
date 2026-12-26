const { test, expect } = require("bun:test");
require('../engine/i18n').setLanguage('ru');
const { SplashScreen, SPLASH_EXIT_MS } = require("../src/splash/screen");
const { SplashInputGate } = require("../src/splash/input-gate");
const { SPLASH_CATALOG, normalizeCatalog } = require("../src/splash/catalog");
const { splashIcon } = require("../src/splash/icons");
const { createReleaseModal, RELEASE_EXIT_MS } = require("../src/splash/release-modal");
const { fixture } = require("./splash-fixture");
const { SUPPORT_BEAT_MS, SUPPORT_PAUSE_MS, supportSessionFor } = require("../src/splash/support-feedback");
function harness(options = {}) {
  const h = fixture(), actions = [], errors = [], motion = new (require("../src/motion-preference").MotionPreference)(h.win);
  const screen = new SplashScreen(h.parent, { onAction: (action, source) => actions.push({ action, source }), motionQuery: motion, onError: error => errors.push(error), ...options });
  screen.update({ visible: true, selectedMode: "a4-grid" });
  return { ...h, screen, actions, errors, motion };
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

test('founders: author-only export, independent cache, virtual ink, local edits and real Split Down',async()=>{
  const {GraphiteEngine}=require('../engine'),{createStroke}=require('../engine/geometry');
  const {readDocument}=require('../engine/storage/reader'),{NAME}=require('../src/onboarding/tutorial-asset');
  const {pack,templateIds}=require('./founders'),{readFounders,founderStrokes,RULE,dividerY}=require('../src/content/founders');
  const {FoundersLayer,origin}=require('../src/onboarding/founders'),{Resource}=require('../src/content/resource');
  const snapshot=require('../resources/data/founders.json');
  const tree=await readDocument(require('fs').readFileSync(require('path').join(__dirname,'../resources/data',NAME)));
  const author=structuredClone(tree),ids=new Set(templateIds(tree).original);
  const top=dividerY(tree.nodes.flatMap(n=>n.strokes).find(s=>s.id===RULE));
  expect(top).toBeGreaterThan(0);
  expect(()=>require('./founders').project(author,ids)).toThrow();
  delete author.graphiteTutorial;author.graphiteFoundersAuthor=1;
  const stroke=(id,x,y)=>createStroke([{x,y},{x:x+23,y:y+14}],{id});
  author.wetStrokes.push(stroke('private-upper',45,top-20),stroke('first-name',51,top+191),stroke('second-name',323,top+191),stroke('later',70,top+1201));
  const next=await pack(author,ids,2),decoded=await founderStrokes(next);
  expect(decoded.length).toBe(52);expect(decoded.some(s=>s.id==='private-upper'||s.id===RULE||s.id==='first-name')).toBe(false);
  const bad={...next,revision:3,grph:'R1JQSA=='};
  let saved={feed:bad};const calls=[];
  const r=new Resource('founders',snapshot,readFounders,{validate:founderStrokes,storage:{read:()=>saved,write:v=>{saved=v;}},
    request:async url=>{calls.push(url);return calls.length===1?bad:next;}});
  const engine=new GraphiteEngine();engine.load({verifiedGraphiteTree:tree});
  const d=engine.document,box={minX:0,maxX:640,minY:top+1,maxY:top+431};
  expect(origin(d)).toBeCloseTo(top,3);
  const view={zoom:1,zoomGroup:fixture().parent,strokePaths:new Map(),strokeWidth:s=>engine.widths.width(s),flashcards:{viewport:()=>box}};
  const layer=new FoundersLayer(view,r);
  try{
    await r.ready;expect(r.value.revision).toBe(1);expect(calls).toHaveLength(0);
    const before=engine.serialize();layer.sync(d);expect(layer.paths.size).toBe(0);
    r.enabled=true;await r.refresh();await layer.ready;
    expect(calls).toHaveLength(2);expect(saved.feed).toEqual(next);expect(layer.plan.hidden.size).toBe(0);
    expect(layer.paths.size).toBe(2);expect(engine.serialize()===before).toBe(true);
    layer.paint({...box,minY:top+1000,maxY:top+1400});expect(layer.paths.size).toBe(1);
    layer.paint(box);const path=[...layer.paths.values()][0],start=origin(d);
    const split=engine.tools.beginSpacing({x:100,y:top+6});split.update({direction:'down',distance:96});
    layer.preview(split);expect(path.getAttribute('transform')).toBe(`translate(0 ${start+96})`);
    expect(split.commit()).toBe(true);layer.preview(null);layer.sync(engine.document);
    expect(origin(engine.document)).toBe(start);expect(layer.paths.size).toBe(2);
    expect([...layer.plan.items].every(item=>Math.abs(item.dy-start-96)<.002)).toBe(true);
    engine.document.addWetStroke(stroke('local',55,top+289));layer.sync(engine.document);
    expect(layer.paths.size).toBe(1);expect(engine.document.content.find('local')).toBeTruthy();
    layer.sync({extraData:{}});expect(layer.paths.size).toBe(0);expect(r.listeners.size).toBe(0);
  }finally{layer.clear();r.close();}
},15000);

test('founders: only the reviewed revision can be written, and identical ink is a no-op',async()=>{
  const fs=require('node:fs'),path=require('node:path');
  const {authorName,templateIds,prepareExport}=require('./founders-export');
  const {readDocument}=require('../engine/storage/reader'),{NAME}=require('../src/onboarding/tutorial-asset');
  const {founderStrokes}=require('../src/content/founders');
  const tree=await readDocument(fs.readFileSync(path.join(__dirname,'../resources/data',NAME)));
  const template=templateIds(tree);
  delete tree.graphiteTutorial;tree.graphiteFoundersAuthor=1;
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'graphite-founders-'));
  const file=path.join(dir,authorName),out=path.join(dir,'founders.json');
  try{
    fs.copyFileSync(path.join(__dirname,'../resources/data/founders.json'),out);
    const baseline=fs.readFileSync(out,'utf8');
    fs.writeFileSync(file,JSON.stringify(tree));
    expect((await prepareExport(dir,out,template)).summary.changed).toBe(false);
    const {RULE,dividerY}=require('../src/content/founders');
    const y=dividerY(tree.nodes.flatMap(n=>n.strokes).find(s=>s.id===RULE))+500;
    tree.wetStrokes.push(require('../engine/geometry').createStroke([{x:45,y},{x:58,y:y+5}],{id:'author-local-id'}));
    const sheet=JSON.stringify(tree);fs.writeFileSync(file,sheet);
    const review=await prepareExport(dir,out,template);
    expect(review.summary).toMatchObject({changed:true,revision:2,strokes:50});
    expect(fs.readFileSync(out,'utf8')).toBe(baseline);
    fs.appendFileSync(file,' ');expect(review.write).toThrow('Author sheet changed');
    fs.writeFileSync(file,sheet);fs.appendFileSync(out,' ');
    expect(review.write).toThrow('Snapshot changed');expect(fs.existsSync(out+'.tmp')).toBe(false);
    expect(fs.readFileSync(out,'utf8')).toBe(baseline+' ');
    const accepted=await prepareExport(dir,out,template);expect(accepted.write()).toBe(true);
    const next=JSON.parse(fs.readFileSync(out,'utf8'));expect(next.revision).toBe(2);
    expect(await founderStrokes(next)).toEqual(accepted.strokes);
    expect((await prepareExport(dir,out,template)).write()).toBe(false);
    expect(fs.readFileSync(file,'utf8')===sheet).toBe(true);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
},15000);

const communityUrls = ['https://discord.gg/YRmB8wxTX', 'https://t.me/AllotropeLabs'];
test("offline catalog preserves mode IDs, ordered actionable news and community destinations", () => {
  const catalog = normalizeCatalog();
  expect(catalog.choices.map(item => item.id)).toEqual(["a4-grid", "free-dots"]);
  expect(catalog.news.map(item => item.action.type)).toEqual(["release", "release", "release"]);
  for (const item of catalog.news) expect(catalog.releases[item.action.releaseId].intro).toBeTruthy();
  expect(catalog.releases[catalog.news[2].action.releaseId].intro).toContain('котика-мага');
  const version = require("../manifest.json").version;
  expect(catalog.releases[version].sections.length).toBeGreaterThan(0);
  expect(catalog.community.slice(1).map(item => item.href)).toEqual(communityUrls);
  expect(catalog.releases["0.19.5"].sections.length).toBeGreaterThan(0);
  expect(catalog.newsTitle).toBe("Новости Allotrope");
});

test("invalid optional entries and empty news cannot prevent paper selection", () => {
  for (const news of [[], [null, {}, { id: "bad", title: "broken", action: { type: "release", releaseId: "missing" } }]]) {
    const h = harness({ catalog: { news } });
    expect(h.screen.element.querySelector(".graphite-splash-news")).toBeNull();
    expect(h.screen.canvasButtons.size).toBe(2);
    h.screen.canvasButtons.get("free-dots").click();
    expect(h.actions[0].action).toEqual({ type: "canvas", mode: "free-dots" }); h.screen.destroy();
  }
});

test("news normalization skips unknown actions, deduplicates IDs and caps the explicit valid order", () => {
  const item = (id, action = { type: "settings", category: "pie" }) => ({ id, title: id, action });
  const catalog = normalizeCatalog({ news: [item("bad", { type: "settings", category: "missing" }), item("a"), ...Array.from('abcdefghij',id => item(id))] });
  expect(catalog.news.map(item => item.id)).toEqual(["a", "b", "c", "d", "e", "f", "g", "h", "i"]);
});

test('live news keeps the canvas controls and keyboard focus, and activates the ninth entry once', () => {
  const {screen,doc,actions,tap} = harness(), paper = screen.canvasButtons.get('a4-grid');
  const original = screen.catalog.news[0];
  screen.newsButton(original.id).focus();
  const news = [...Array.from('abcdefgh',id=>({...original,id})),original,{...original,id:'last'}];
  screen.updateNews({...screen.catalog,news});
  const buttons = screen.element.querySelectorAll('.graphite-splash-news-entry');
  expect(buttons).toHaveLength(9);
  expect(doc.activeElement).toBe(buttons[8]);
  expect(screen.canvasButtons.get('a4-grid')).toBe(paper);
  tap(buttons[8],'pen'); expect(actions).toHaveLength(1);
  screen.destroy();
});

test('cached news remains bilingual and invalid replacements are rejected before publication', () => {
  const {readNews,catalog} = require('../src/content/news'), raw = require('../resources/data/news.json');
  const {getLanguage,setLanguage} = require('../engine/i18n'), previous = getLanguage();
  const record = {id:'example',title:{en:'Hello',ru:'Привет'},action:{type:'release',releaseId:'demo'}};
  const data = {...raw,news:[record],releases:{demo:{title:record.title,sections:[{title:'Info',items:[record.title]}]}}};
  try {
    setLanguage('ru'); const saved = JSON.stringify(readNews(data));
    setLanguage('en'); const restored = readNews(JSON.parse(saved));
    expect(catalog(restored).releases.demo.sections[0].items).toEqual(['Hello']);
    setLanguage('ru'); expect(catalog(restored).news[0].title).toBe('Привет');
    for (const news of [[],[record,record],[{...record,id:'bad"'}],...[{type:'release',releaseId:'missing'},
      {type:'unknown'},{type:'external',href:'javascript:void(0)'},{type:'settings',category:'missing'}].map(action=>[{...record,action}])])
      expect(readNews({...data,news})).toBeNull();
  } finally { setLanguage(previous); }
});

test('Full skips future news actions between supported cards and keeps HTTPS links', () => {
  const {readNews} = require('../src/content/news'), raw = require('../resources/data/news.json');
  const future = {id:'future',title:'Future',action:{type:'future-action'}};
  const link = {id:'link',title:'Link',action:{type:'external',href:'https://example.org/'}};
  const feed = readNews({...raw,news:[raw.news[0],future,link]});
  expect(feed.news.map(item=>item.id)).toEqual([raw.news[0].id,'link']);
  expect(feed.news[1].action).toEqual(link.action);
  expect(readNews({...raw,news:[future]})).toBeNull();
});

test('vault cache survives disabling and ignores stale, invalid and cancelled requests', async () => {
  const {Resource} = require('../src/content/resource'), {readNews} = require('../src/content/news');
  const snapshot = require('../resources/data/news.json'), revision = snapshot.revision+1;
  let saved = {feed:{...snapshot,revision}}, calls=0, finish, signal;
  const storage = {read:()=>saved,write:v=>{saved=v;}};
  const resource = new Resource('news',snapshot,readNews,{base:'https://example.pages.dev',storage,
    request:(_,s)=>{calls++;signal=s;return new Promise(resolve=>{finish=resolve;});}});
  try {
    resource.subscribe(()=>{}); await resource.ready; expect(calls).toBe(0);
    expect(resource.value.revision).toBe(revision);
    for (const response of [snapshot,{...snapshot,revision:revision+1,news:[]},{...snapshot,revision:revision+1}]) {
      resource.next=0; resource.setEnabled(true); await resource.refresh();
      finish(response); await flush();
    }
    expect(calls).toBe(3); expect(saved.feed.revision).toBe(revision+1);
    resource.next=0; void resource.refresh(); await flush(); resource.setEnabled(false);
    expect(signal.aborted).toBe(true); finish({...snapshot,revision:revision+2}); await flush();
    expect(saved.feed.revision).toBe(revision+1); expect(resource.value.revision).toBe(revision+1);
  } finally { resource.close(); }
});

test('each feed checks on startup even with a fresh cache, then waits for its own interval',async()=>{
  const {Resource}=require('../src/content/resource');
  for(const [name,hours] of [['news',6],['funding',6],['founders',24]]){
    const saved={revision:2},interval=hours*3600000;
    let calls=0;
    const resource=new Resource(name,{revision:1},raw=>raw,{
      storage:{read:()=>({feed:saved,checked:Date.now()}),write:()=>{}},
      request:async()=>{calls++;return saved;}
    });
    try{
      resource.enabled=true;
      await resource.refresh();
      expect(resource.value).toBe(saved);
      expect(calls).toBe(1);
      expect(resource.next-Date.now()).toBeWithin(interval-1000,interval+1);
      await resource.refresh();expect(calls).toBe(1);
    }finally{resource.close();}
  }
});

test('a numbered correction supersedes test totals and a stale CDN cannot restore them', async () => {
  const {Resource} = require('../src/content/resource'), {readFunding} = require('../src/content/funding');
  const {origin,fallback} = require('../resources/cdn.json');
  const corrected = {schemaVersion:1,currency:'USD',revision:1,
    tracks:['#Core','#Android','#iPad'].map(tag=>({tag,raised:0,goal:350}))};
  const legacy = {...corrected,revision:0,tracks:corrected.tracks.map(t=>({...t,raised:101}))};
  const next = structuredClone(corrected); next.revision++; next.tracks[0].raised=12;
  let saved = {feed:legacy}, primary = legacy;
  const calls = [];
  const resource = new Resource('funding',corrected,readFunding,{
    storage:{read:()=>saved,write:v=>{saved=v;}},
    request:async url=>{calls.push(url);return url.startsWith(origin) ? primary : next;}
  });
  try {
    await resource.ready;
    expect(resource.value).toEqual(corrected);
    resource.setEnabled(true); await flush();
    expect(calls).toEqual([origin+'/data/funding.json',fallback+'/data/funding.json']);
    expect(saved.feed).toEqual(next);
    primary=next; resource.next=0; await resource.refresh();
    expect(calls.slice(2)).toEqual([origin+'/data/funding.json']);
  } finally { resource.close(); }
});

test('opting out during an outage cancels the active CDN without starting another request', async () => {
  const {Resource} = require('../src/content/resource'), {readNews} = require('../src/content/news');
  for (const failPrimary of [false,true]) {
    const signals=[];
    const resource = new Resource('news',require('../resources/data/news.json'),readNews,{
      storage:{read:()=>null},request:async (_,signal)=>{
        signals.push(signal);
        if (failPrimary && signals.length===1) throw Error('Offline');
        return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('Cancelled'))));
      }
    });
    try {
      resource.setEnabled(true); await flush();
      resource.setEnabled(false); await flush();
      expect(signals).toHaveLength(failPrimary ? 2 : 1);
      expect(signals.at(-1).aborted).toBe(true);
    } finally { resource.close(); }
  }
});

test('funding keeps bundled progress over a zero cache and updates the About chart after an outage', async () => {
  const {Resource} = require('../src/content/resource'), {readFunding} = require('../src/content/funding');
  const {drawChart} = require('../src/settings/funding-chart'), {parent} = fixture();
  const snapshot = {schemaVersion:1,currency:'USD',revision:0,
    tracks:['#Core','#Android','#iPad'].map(tag=>({tag,raised:101,goal:350}))};
  const zeros = {...snapshot,tracks:snapshot.tracks.map(t=>({...t,raised:0}))};
  const latest = structuredClone(snapshot);
  latest.tracks[0].raised = latest.tracks[0].goal;
  latest.revision = snapshot.revision+1;
  let saved = {checked:Date.now(),feed:zeros}, calls = 0;
  const resource = new Resource('funding',snapshot,readFunding,{
    base:'https://example.pages.dev',
    storage:{read:()=>saved,write:v=>{saved=v;}},
    request:async()=>{ if (++calls===1) throw Error('Offline'); return latest; }
  });
  try {
    await resource.ready;
    expect(calls).toBe(0);
    resource.setEnabled(true); await flush();
    expect(calls).toBe(1);
    expect(resource.next-Date.now()).toBeWithin(59000,60001);
    expect(resource.value.tracks).toEqual(snapshot.tracks);
    resource.subscribe(feed=>drawChart(parent,feed));
    expect(parent.getAttribute('aria-label')).toContain('#Core $101 / $350 (28%)');
    await resource.refresh(); expect(calls).toBe(1);
    resource.next=0; await resource.refresh();
    expect(parent.getAttribute('aria-label')).toContain('#Core $350 / $350 (100%)');
    expect(saved.feed).toEqual(latest);
    expect(resource.next-Date.now()).toBeWithin(6*3600000-1000,6*3600000+1);
  } finally { resource.close(); }
});

test('funding respects legacy increases and caps progress at the goal', () => {
  const {readFunding,progress} = require('../src/content/funding');
  const {newer} = require('../src/content/resource');
  const feed = readFunding({schemaVersion:1,currency:'USD',tracks:['#Core','#Android','#iPad'].map(tag=>({tag,raised:0,goal:100}))});
  const updated = structuredClone(feed); updated.tracks[0].raised=75;
  expect(newer(updated,feed)).toBe(true); expect(newer(feed,updated)).toBe(false);
  expect(progress({raised:120,goal:100}).percent).toBe(100);
});

test("compact news executes its catalog action and keeps versions only in the catalog", () => {
  const settings = {id:'appearance', title:'Appearance', version:'0.18.7', action:{type:'settings',category:'appearance'}};
  const h = harness({catalog:{...SPLASH_CATALOG,news:[SPLASH_CATALOG.news[0],settings]}});
  const buttons = h.screen.element.querySelectorAll(".graphite-splash-news-entry");
  buttons[1].click(); expect(h.actions[0]).toEqual({ action: { type: "settings", category: "appearance" }, source: buttons[1] });
  expect(buttons[1].textContent).not.toContain("0.18.7");
  expect(h.screen.catalog.news[1].version).toBe("0.18.7");
  for (const button of buttons) {
    expect(button.querySelector(".graphite-splash-version")).toBeNull();
    expect(button.querySelector(".graphite-splash-row-summary")).toBeNull();
  }
  h.screen.destroy();
});

test('Discord and Telegram open only on activation, once per pen, mouse or keyboard action',()=>{
  for(const type of ['pen','mouse','keyboard']){
    const h=harness();
    const links=Array.from(h.screen.element.querySelectorAll('.graphite-splash-social-link')).slice(1);
    expect(links.map(link=>link.dataset.communityId)).toEqual(['discord','telegram']);
    expect(h.doc.opened).toEqual([]);
    for(const link of links){
      expect(link.tagName).toBe('A');expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(link.querySelector('.graphite-splash-soon')).toBeNull();
      if(type==='keyboard')link.click();else h.tap(link,type);
    }
    expect(h.doc.opened).toEqual(communityUrls);h.screen.destroy();
  }
});

test("mouse, keyboard and pen activate paper and release buttons once and ignore pen click copies", async () => {
  for (const type of ["mouse", "pen", "keyboard"]) {
    const h = harness(), targets = [h.screen.canvasButtons.get("free-dots"), h.screen.element.querySelector(".graphite-splash-news-entry")];
    for (const button of targets) {
      if (type === "keyboard") button.click(); else h.tap(button, type);
      await flush();
    }
    expect(h.actions.map(item => item.action.type)).toEqual(["canvas", "release"]);
    h.screen.destroy();
  }
});

test("external news retains real links and opens once with pen, mouse and keyboard", () => {
  const catalog = { ...SPLASH_CATALOG, news: [{ id: "docs", title: "Docs", action: { type: "external", href: "https://example.com/docs" } }] };
  for (const type of ["pen", "mouse", "keyboard"]) {
    const h = harness({ catalog }), link = h.screen.element.querySelector(".graphite-splash-news-entry");
    expect(link.tagName).toBe("A"); expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    if (type === "keyboard") link.click(); else h.tap(link, type);
    expect(h.doc.opened).toEqual(["https://example.com/docs"]); expect(h.actions).toHaveLength(0); h.screen.destroy();
  }
});

test("support preserves the Lava top wordmark, accessible label and catalog destination", () => {
  const h = harness(), support = h.screen.element.querySelector(".graphite-splash-support");
  expect(support.querySelector(".graphite-splash-lava").textContent).toBe("Lava");
  expect(support.querySelector(".graphite-splash-top").textContent).toBe("top");
  expect(support.getAttribute("aria-label")).toBe("Поддержать · Lava top");
  expect(support.querySelector(".graphite-splash-support-label").textContent).toBe("Поддержать");
  expect(support.querySelector(".graphite-splash-support-label").querySelector("svg")).toBeTruthy();
  h.tap(support, "pen"); h.advance(SUPPORT_BEAT_MS + SUPPORT_PAUSE_MS);
  expect(h.doc.opened).toEqual([SPLASH_CATALOG.support.href]); h.screen.destroy();
});

test("support opens once only after its heart beat, curved sparks and short pause for mouse, pen and keyboard", () => {
  for (const type of ["mouse", "pen", "keyboard"]) {
    const h = harness(), link = h.screen.element.querySelector(".graphite-splash-support");
    if (type === "keyboard") link.click(); else h.tap(link, type);
    expect(h.doc.opened).toEqual([]); expect(link.classList.contains("is-celebrating")).toBe(true);
    expect(link.querySelector(".graphite-splash-support-sparks").querySelectorAll("path")).toHaveLength(6);
    link.click(); h.advance(SUPPORT_BEAT_MS - 1); expect(h.doc.opened).toEqual([]);
    h.advance(1); expect(link.classList.contains("is-celebrating")).toBe(false);
    h.advance(SUPPORT_PAUSE_MS - 1); expect(h.doc.opened).toEqual([]);
    h.advance(1); expect(h.doc.opened).toEqual([SPLASH_CATALOG.support.href]);
    expect(link.getAttribute("aria-busy")).toBeNull(); expect(h.timers.size).toBe(0); h.screen.destroy();
  }
});

test("support skips motion when disabled, and a live preference change finishes the beat without duplicate navigation", () => {
  for (const live of [false, true]) {
    const h = harness(), link = h.screen.element.querySelector(".graphite-splash-support");
    if (!live) h.motion.setEnabled(false);
    link.click(); if (live) { h.advance(100); h.motion.setEnabled(false); }
    expect(link.classList.contains("is-celebrating")).toBe(false);
    h.advance(SUPPORT_PAUSE_MS - 1); expect(h.doc.opened).toEqual([]);
    h.advance(1); expect(h.doc.opened).toHaveLength(1); h.advance(1000);
    expect(h.doc.opened).toHaveLength(1); h.screen.destroy();
  }
});

test("support keeps the accepted heart filled across sheets and new screens for this app session only", () => {
  const app = {}, session = supportSessionFor(app), first = harness({ supportSession: session }), second = harness({ supportSession: session });
  const link = first.screen.supportFeedback.link, other = second.screen.supportFeedback.link;
  expect(link.classList.contains("is-supported")).toBe(false);
  const press = first.pointer(link); first.doc.emit("pointercancel", { pointerId: press.pointerId }); first.release(link, press);
  expect(session.supported).toBe(false);
  link.click();
  expect(link.classList.contains("is-supported")).toBe(true); expect(other.classList.contains("is-supported")).toBe(true);
  first.advance(SUPPORT_BEAT_MS + SUPPORT_PAUSE_MS);
  expect(first.doc.opened).toHaveLength(1); expect(link.classList.contains("is-support-active")).toBe(false);
  expect(link.classList.contains("is-supported")).toBe(true);
  first.screen.update({ visible: false }); first.screen.update({ visible: true });
  expect(link.classList.contains("is-supported")).toBe(true);
  first.screen.destroy(); second.screen.destroy(); expect(session.listeners.size).toBe(0);
  const reopened = harness({ supportSession: supportSessionFor(app) }), fresh = harness({ supportSession: supportSessionFor({}) });
  expect(reopened.screen.supportFeedback.link.classList.contains("is-supported")).toBe(true);
  expect(fresh.screen.supportFeedback.link.classList.contains("is-supported")).toBe(false);
  reopened.screen.destroy(); fresh.screen.destroy(); expect(session.listeners.size).toBe(0);
});

test("support never follows a delayed link after hiding, destroying, disconnecting or moving the screen", () => {
  for (const cancel of [
    h => h.screen.update({ visible: false }),
    h => h.screen.destroy(),
    h => h.screen.element.remove(),
    h => {
      const next = fixture(), adopt = el => { el.ownerDocument = next.doc; for (const child of el.children) adopt(child); };
      adopt(h.screen.element); h.screen.syncDocument();
    }
  ]) {
    const h = harness(), link = h.screen.element.querySelector(".graphite-splash-support"); link.click();
    cancel(h); h.advance(SUPPORT_BEAT_MS + SUPPORT_PAUSE_MS + 100);
    expect(h.doc.opened).toEqual([]); expect(link.classList.contains("is-celebrating")).toBe(false);
    h.screen.destroy(); expect(h.timers.size).toBe(0);
  }
});

test("movement, barrel buttons, cancellation, blur and hiding cancel a pending pen press", () => {
  for (const cancel of [
    h => h.doc.emit("pointermove", { pointerId: 1, buttons: 1, clientX: 40, clientY: 20 }),
    h => h.doc.emit("pointermove", { pointerId: 1, buttons: 3, clientX: 20, clientY: 20 }),
    h => h.doc.emit("pointercancel", { pointerId: 1 }),
    h => h.win.emit("blur"),
    h => { h.screen.update({ visible: false }); h.screen.update({ visible: true }); }
  ]) {
    const h = harness(), button = h.screen.canvasButtons.get("a4-grid"), event = h.pointer(button);
    cancel(h); h.release(button, event); expect(h.actions).toHaveLength(0); h.screen.destroy();
  }
});

test("hiding releases controls immediately but fades before hiding and restoring canvas focus", () => {
  let focused = 0; const h = harness({ onHideFocus: () => focused++ }), button = h.screen.canvasButtons.get("a4-grid");
  button.focus(); h.pointer(button);
  h.screen.update({ visible: false, selectedMode: "free-dots" });
  expect(h.screen.element.hidden).toBe(false); expect(h.screen.element.inert).toBe(true);
  expect(h.screen.element.classList.contains("is-leaving")).toBe(true); expect(h.screen.blocksInput).toBe(true);
  expect(button.hasPointerCapture(1)).toBe(false); expect(h.doc.listenerCount()).toBe(0); expect(h.win.listenerCount()).toBe(0); expect(focused).toBe(0);
  h.advance(SPLASH_EXIT_MS); expect(h.screen.element.hidden).toBe(true); expect(h.screen.blocksInput).toBe(false); expect(focused).toBe(1);
  expect(button.getAttribute("aria-pressed")).toBe("false"); h.screen.destroy();
});

test("splash entrance stays armed after completion, without replaying during routine hint or tab notifications", () => {
  const h = harness(), screen = h.screen, documentKey = {};
  expect(screen.element.classList.contains("is-entering")).toBe(true); expect(screen.blocksInput).toBe(true);
  screen.update({ visible: true, documentKey });
  screen.canvasButtons.get("a4-grid").focus();
  screen.element.emit("animationend", { target: screen.canvasButtons.get("a4-grid"), animationName: "graphite-splash-enter" });
  expect(screen.element.classList.contains("is-entering")).toBe(true);
  screen.element.emit("animationend", { animationName: "graphite-splash-enter" });
  expect(screen.enterWindow).toBeNull();
  const animations = [], animation = { animationName: "graphite-splash-enter", cancel: () => animations.push("cancel") };
  screen.element.getAnimations = () => [animation];
  screen.update({ visible: true, documentKey, selectedMode: "free-dots" });
  screen.enter(); expect(animations).toEqual([]);
  expect(screen.element.classList.contains("is-entering")).toBe(true);
  screen.update({ visible: true, documentKey: {} });
  expect(animations).toEqual(["cancel"]);
  expect(screen.element.classList.contains("is-entering")).toBe(true);
  expect(h.doc.activeElement).toBe(screen.canvasButtons.get("a4-grid"));
  screen.update({ visible: false }); expect(screen.element.classList.contains("is-entering")).toBe(false);
  screen.update({ visible: true }); expect(screen.element.classList.contains("is-entering")).toBe(true);
  screen.destroy(); expect(h.timers.size).toBe(0);
});

test("reduced motion and document migration finish a splash entrance without hiding or replaying it", () => {
  const h = harness(); h.motion.setEnabled(false);
  expect(h.screen.element.classList.contains("is-entering")).toBe(false); expect(h.screen.visible).toBe(true);
  h.screen.enter(); expect(h.screen.element.classList.contains("is-entering")).toBe(false);
  h.motion.setEnabled(true); expect(h.screen.element.classList.contains("is-entering")).toBe(true);
  h.screen.finishEnter();
  h.screen.enter(); expect(h.screen.element.classList.contains("is-entering")).toBe(true);
  const next = fixture(), adopt = element => { element.ownerDocument = next.doc; for (const child of element.children) adopt(child); };
  adopt(h.screen.element); h.screen.syncDocument();
  expect(h.screen.element.classList.contains("is-entering")).toBe(false); expect(h.screen.visible).toBe(true);
  h.screen.destroy(); expect(h.doc.listenerCount()).toBe(0); expect(next.doc.listenerCount()).toBe(0);
});

test("reopening cancels an exit, while disabling motion or destroying finishes it and frees its timer", () => {
  for (const finish of [h => h.motion.setEnabled(false), h => h.screen.destroy()]) {
    const h = harness(); h.screen.update({ visible: false }); h.advance(60);
    h.screen.update({ visible: true }); h.advance(SPLASH_EXIT_MS);
    expect(h.screen.element.hidden).toBe(false); expect(h.screen.visible).toBe(true); expect(h.timers.size).toBe(0);
    h.screen.update({ visible: false }); finish(h);
    expect(h.screen.element.hidden).toBe(true); expect(h.screen.blocksInput).toBe(false); expect(h.timers.size).toBe(0);
    h.screen.destroy();
  }
});

test("splash blocks wheel, canvas keys, HUD and the complete first mouse/right/pen contact through its fade", () => {
  for (const [pointerType, button] of [["mouse", 0], ["mouse", 2], ["pen", 0]]) {
    let gate; const h = harness({ onStateChange: () => gate?.sync() }), canvas = h.parent.appendChild(h.doc.createElement("div"));
    gate = new SplashInputGate(h.parent, h.screen, { targets: () => [canvas], onDismiss: () => h.screen.update({ visible: false }) });
    expect(canvas.inert).toBe(true); expect(gate.veil.hidden).toBe(false);
    expect(h.parent.emit("wheel", { target: gate.veil, deltaY: 40 }).defaultPrevented).toBe(true);
    expect(h.win.emit("keydown", { target: h.doc.body, key: " ", code: "Space" }).defaultPrevented).toBe(true);
    expect(h.win.emit("keydown", { target: h.doc.body, key: "Tab" }).defaultPrevented).toBeUndefined();
    const source = h.screen.canvasButtons.get("a4-grid");
    expect(h.win.emit("keydown", { target: source, key: " " }).defaultPrevented).toBeUndefined();
    const pointer = { target: gate.veil, pointerId: 17, pointerType, button, buttons: button === 2 ? 2 : 1, isPrimary: true };
    expect(h.win.emit("pointerdown", pointer).defaultPrevented).toBe(true);
    expect(h.screen.visible).toBe(false); expect(h.screen.leaving).toBe(true);
    h.advance(SPLASH_EXIT_MS + 10); expect(h.screen.element.hidden).toBe(true); expect(gate.blocked).toBe(true);
    expect(h.win.emit("pointermove", { ...pointer, clientX: 80 }).defaultPrevented).toBe(true);
    expect(h.win.emit("pointerup", { ...pointer, buttons: 0 }).defaultPrevented).toBe(true);
    expect(gate.blocked).toBe(false); expect(canvas.inert).toBeUndefined(); expect(gate.veil.hidden).toBe(true);
    expect(h.parent.emit("wheel", { target: canvas, deltaY: 40 }).defaultPrevented).toBeUndefined();
    expect(h.win.emit(button === 2 ? "contextmenu" : "click", pointer).defaultPrevented).toBe(true);
    expect(h.win.emit("pointerdown", { ...pointer, target: canvas }).defaultPrevented).toBeUndefined();
    expect(h.actions).toHaveLength(0); gate.destroy(); h.screen.destroy();
    expect(h.win.listenerCount()).toBe(0); expect(h.doc.listenerCount()).toBe(0); expect(h.timers.size).toBe(0);
  }
});

test("input gate stays local to its pane, leaves modals usable and releases the old window after moving", () => {
  const h = harness(), canvas = h.parent.appendChild(h.doc.createElement("div")); let dismissed = 0;
  const gate = new SplashInputGate(h.parent, h.screen, { targets: () => [canvas], canDismiss: () => false, onDismiss: () => dismissed++ });
  expect(h.win.emit("wheel", { target: h.doc.body }).defaultPrevented).toBeUndefined();
  h.win.emit("pointerdown", { target: gate.veil, pointerId: 2, button: 0 }); expect(dismissed).toBe(0);
  h.win.emit("pointerup", { target: gate.veil, pointerId: 2 });
  const modal = h.doc.body.appendChild(h.doc.createElement("div")); modal.className = "modal-container";
  expect(h.win.emit("keydown", { target: modal, key: "Escape" }).defaultPrevented).toBeUndefined();
  const next = fixture(), adopt = el => { el.ownerDocument = next.doc; for (const child of el.children) adopt(child); };
  adopt(h.parent); gate.syncDocument(); h.screen.syncDocument();
  expect(h.win.listenerCount()).toBe(0); expect(h.doc.listenerCount()).toBe(0);
  expect(next.win.listeners.get("wheel")?.size || 0).toBe(0);
  expect(h.parent.emit("wheel", { target: gate.veil }).defaultPrevented).toBe(true);
  gate.destroy(); h.screen.destroy(); expect(next.win.listenerCount()).toBe(0); expect(next.doc.listenerCount()).toBe(0);
  expect(h.parent.listenerCount()).toBe(0);
});

test("element blur cannot release a dismissing contact; actual window blur or hidden document does", () => {
  for (const release of [h => h.win.emit("blur"), h => { h.doc.hidden = true; h.doc.emit("visibilitychange"); }]) {
    let gate, focused = 0; const h = harness({ onStateChange: () => gate?.sync() });
    gate = new SplashInputGate(h.parent, h.screen, { onDismiss: () => h.screen.update({ visible: false }), onUnblock: () => focused++ });
    h.win.emit("pointerdown", { target: gate.veil, pointerId: 9, button: 0 }); h.advance(SPLASH_EXIT_MS);
    h.win.emit("blur", { target: h.screen.element }); expect(gate.blocked).toBe(true); expect(focused).toBe(0);
    release(h); expect(gate.blocked).toBe(false); expect(focused).toBe(1);
    gate.destroy(); h.screen.destroy(); expect(h.win.listenerCount()).toBe(0); expect(h.doc.listenerCount()).toBe(0);
  }
});

test("arrow and Home/End navigation changes only local focus while Tab and Space remain native", () => {
  const h = harness(), buttons = [...h.screen.canvasButtons.values()]; buttons[0].focus();
  const key = value => h.screen.element.emit("keydown", { target: h.doc.activeElement, key: value });
  key("End"); expect(h.doc.activeElement).toBe(buttons[1]); key("ArrowDown"); expect(h.doc.activeElement).toBe(buttons[0]);
  key("ArrowUp"); expect(h.doc.activeElement).toBe(buttons[1]); key("Home"); expect(h.doc.activeElement).toBe(buttons[0]);
  expect(key("Tab").defaultPrevented).toBeUndefined(); expect(key(" ").defaultPrevented).toBeUndefined(); expect(h.actions).toHaveLength(0); h.screen.destroy();
});

test("adopting a view rebinds all pen ownership to its new document and destroy releases everything", () => {
  const h = harness(), next = fixture();
  const adopt = element => { element.ownerDocument = next.doc; for (const child of element.children) adopt(child); };
  adopt(h.screen.element); h.screen.syncDocument();
  expect(h.doc.listenerCount()).toBe(0); expect(h.win.listenerCount()).toBe(0);
  next.tap(h.screen.canvasButtons.get("free-dots")); expect(h.actions).toHaveLength(1);
  h.screen.destroy(); expect(next.doc.listenerCount()).toBe(0); expect(next.win.listenerCount()).toBe(0); expect(h.motion.listeners.size).toBe(0);
});

test("unknown host icons fall back to semantic outlines; dot canvas and brand icons stay distinct", () => {
  const h = fixture();
  for (const render of [undefined, () => {}, () => { throw new Error("old icon API"); }]) {
    expect(splashIcon(h.parent, "canvas.notebook", render).querySelector("path")).toBeTruthy();
  }
  expect(splashIcon(h.parent, "canvas.free").querySelectorAll("circle")).toHaveLength(9);
  expect(splashIcon(h.parent, "brand.discord").classList.contains("graphite-splash-brand-icon")).toBe(true);
});

function releaseHarness(id='0.19.5') {
  const h = fixture(), source = h.parent.appendChild(h.doc.createElement("button")); let closed = 0;
  const motion = new (require("../src/motion-preference").MotionPreference)(h.win);
  class Modal {
    constructor() {
      this.containerEl = h.parent.appendChild(h.doc.createElement("div")); this.modalEl = this.containerEl.appendChild(h.doc.createElement("div"));
      this.contentEl = this.modalEl.appendChild(h.doc.createElement("div"));
    }
    close() { this.onClose(); this.containerEl.remove(); }
  }
  const Release = createReleaseModal(Modal), modal = new Release({}, { release: normalizeCatalog().releases[id], source, motionQuery: motion, onClose: () => closed++ });
  modal.onOpen();
  return { ...h, modal, motion, source, closed: () => closed };
}

test('only the wizard cat story offers community links; Intent Hold renders four bullets and a closing note',()=>{
  for(const id of ['intent-hold','wizard-cat','launch']){
    const {modal}=releaseHarness(id);
    expect(Array.from(modal.contentEl.querySelectorAll('a'),a=>a.getAttribute('href'))).toEqual(id==='wizard-cat'?communityUrls:[]);
    if(id==='intent-hold'){
      expect(modal.contentEl.querySelectorAll('li')).toHaveLength(4);
      expect(Array.from(modal.contentEl.querySelectorAll('p')).at(-1).textContent).toContain('Pointer Events');
    }
    modal.forceClose();
  }
});

test("release modal fades before releasing ownership and source focus, then frees its handlers", () => {
  const h = releaseHarness(), { modal, source } = h;
  expect(modal.canAnimate()).toBe(false); expect(modal.motionEl.classList.contains("is-entering")).toBe(true);
  expect(modal.contentEl.textContent).toContain("0.19.5"); expect(modal.contentEl.querySelectorAll("li").length).toBeGreaterThan(0);
  modal.motionEl.emit("animationend", { animationName: "graphite-release-enter" });
  expect(modal.motionEl.classList.contains("is-entering")).toBe(false);
  modal.close(); modal.close();
  expect(modal.modalEl.inert).toBe(true); expect(modal.motionEl.classList.contains("is-leaving")).toBe(true);
  expect(h.closed()).toBe(0); expect(h.doc.activeElement === source).toBe(false); expect(modal.modalEl.isConnected).toBe(true);
  h.advance(RELEASE_EXIT_MS - 1); expect(h.closed()).toBe(0);
  h.advance(1); expect(h.doc.activeElement === source).toBe(true); expect(h.closed()).toBe(1); expect(modal.modalEl.isConnected).toBe(false);
  expect(h.doc.listenerCount()).toBe(0); expect(h.win.listenerCount()).toBe(0); expect(h.motion.listeners.size).toBe(0); expect(h.timers.size).toBe(0);
  modal.onClose(); modal.forceClose(); expect(h.closed()).toBe(1);
});

test("release reduced motion skips or finishes transitions and forced teardown cancels timers without restoring stale focus", () => {
  for (const finish of ["disabled", "live", "force", "pagehide"]) {
    const h = releaseHarness(), { modal } = h;
    if (finish === "disabled") h.motion.setEnabled(false);
    modal.close();
    if (finish === "live") { h.advance(30); h.motion.setEnabled(false); }
    if (finish === "force") modal.forceClose({ restoreFocus: false });
    if (finish === "pagehide") h.win.emit("pagehide");
    expect(h.closed()).toBe(1); expect(h.timers.size).toBe(0); expect(h.motion.listeners.size).toBe(0);
    expect(h.doc.activeElement === h.source).toBe(!["force", "pagehide"].includes(finish));
    h.advance(RELEASE_EXIT_MS + 1); expect(h.closed()).toBe(1);
  }
});

test("failed asynchronous actions are reported and can be retried without stuck pending state", async () => {
  let calls = 0; const h = harness({ onAction: async () => { calls++; throw new Error("failed"); } }), button = h.screen.canvasButtons.get("a4-grid");
  button.click(); button.click(); expect(calls).toBe(1); await flush(); expect(h.errors).toHaveLength(1);
  button.click(); await flush(); expect(calls).toBe(2); h.screen.destroy();
});
