const {resolve,dirname,relative,extname}=require('path');
const full=require('../src/features');
const community=require('../editions/community/profile');
const {ids,names}=require('../src/edition-ids');
const standalone=require('../package.json').graphiteEdition==='community';
const profiles=standalone?{community}:{
  full,community,
  offline:{...full,networkSettings:false,onlineNews:false,remoteFounders:false},
  minimal:Object.fromEntries(Object.keys(full).map(key=>[key,false]))
};

// Resolve before Bun reads the file. A disabled dependency has no transitive
// imports; shared UI can still destructure optional exports at module scope.
const modules={
  nativePenPressure:['src/native-pen-pressure.js','src/pen-pressure-helper.js','src/settings/native-pressure.js'],
  onlineNews:['src/content/news.js'],
  fundingInterface:['src/content/funding.js','src/settings/about-funding.js','src/settings/funding-chart.js','src/splash/support-feedback.js','src/splash/support-link.js','resources/data/funding.json'],
  remoteFounders:['src/content/founders.js','src/onboarding/founders.js','resources/data/founders.json'],
  networkSettings:['src/content/resource.js','src/settings/network.js','resources/cdn.json'],
  breadcrumbsCompatibility:['src/obsidian-graph/legacy-breadcrumbs.js'],
  developerTools:['src/developer-tools.js','src/input-diagnostics.js','src/settings/network.js'],
  nativeGraph:['src/obsidian-graph/native-graph-adapter.js','src/obsidian-graph/graph-data.js','src/obsidian-graph/node-decorator.js','src/obsidian-graph/drawing-links.js'],
  nativeBacklinks:['src/obsidian-files/backlinks-adapter.js'],
  nativeSearch:['src/obsidian-tags/native-search.js'],
  nativeTags:['src/obsidian-tags/native-bridge.js'],
  interactiveTutorial:['src/onboarding/tutorial-files.js','src/onboarding/tutorial-offer.js']
};
function validateFlags(flags){
  for(const key of new Set([...Object.keys(modules),...Object.keys(full),...Object.keys(flags)])){
    if(!Object.hasOwn(modules,key)||!Object.hasOwn(full,key)||typeof flags[key]!=='boolean')throw Error(`Undeclared or missing flag: ${key}`);
  }
  if(!flags.networkSettings&&(flags.onlineNews||flags.remoteFounders))throw Error('Remote feeds require network settings');
  return flags;
}
function profile(name){
  if(!Object.hasOwn(profiles,name))throw Error(`Unknown profile: ${name}`);
  return validateFlags(profiles[name]);
}
function disabledFiles(flags){
  const skipped=new Set(Object.entries(modules).flatMap(([flag,paths])=>flags[flag]?[]:paths));
  if(!flags.nativeGraph&&!flags.nativeSearch)skipped.add('src/obsidian-tags/query-matchers.js');
  if(!flags.interactiveTutorial&&!flags.remoteFounders)skipped.add('src/onboarding/tutorial-asset.js');
  return skipped;
}
function exclusions(root,flags,name){
  const skipped=disabledFiles(flags);
  return {name:'graphite-profile',setup(build){
    build.onResolve({filter:/^\./},args=>{
      const path=resolve(dirname(args.importer),args.path);
      const id=relative(root,extname(path)?path:path+'.js').replaceAll('\\','/');
      if(skipped.has(id))return {path:'excluded',namespace:'graphite'};
      if(id==='src/features.js')return {path:'flags',namespace:'graphite'};
      if(id==='src/edition.js')return {path:'edition',namespace:'graphite'};
      if(id==='resources/data/news.json'&&(name==='community'||!flags.interactiveTutorial))return {path:'local-news',namespace:'graphite'};
    });
    build.onLoad({filter:/.*/,namespace:'graphite'},({path})=>{
      if(path==='local-news'){
        const feed=structuredClone(require('../resources/data/news.json'));
        if(name==='community')feed.news=require('../src/content/news-actions').communityNews(feed.news);
        if(!flags.interactiveTutorial){
          feed.news=feed.news.filter(item=>item.action.releaseId!=='wizard-cat');
          delete feed.releases['wizard-cat'];
        }
        return {contents:JSON.stringify(feed),loader:'json'};
      }
      const value=path==='flags'?flags:path==='edition'?name:{};
      return {contents:`module.exports=Object.freeze(${JSON.stringify(value)});`,loader:'js'};
    });
  }};
}

function verifyComposition(text,flags){
  const markers={nativePenPressure:'const GRAPHITE_PEN_PRESSURE_SOURCE =',onlineNews:'function readNews(',
    fundingInterface:'app.lava.top/allotrope',remoteFounders:'function readFounders(',networkSettings:'function fetchSnapshot(',
    breadcrumbsCompatibility:'function needsLocalLinks(',developerTools:'function captureInputDiagnostics(',
    nativeGraph:'class NativeGraphAdapter ',nativeBacklinks:'class BacklinksAdapter ',nativeSearch:'class NativeSearch ',
    nativeTags:'class NativeTagBridge ',interactiveTutorial:'const GRAPHITE_TUTORIAL_BASE64 ='};
  for(const key of Object.keys(validateFlags(flags))){
    const marker=markers[key];
    if(!marker||text.includes(marker)!==flags[key])throw Error(`Unexpected ${key} content (${marker})`);
  }
  if(!flags.nativePenPressure&&/powershell|RegisterRawInputDevices|GRAPHITE_PEN_PRESSURE_LIFETIME_SOURCE|windows (?:native|raw input|helper)|graphite-pie-native-status|\bHID\b|child_process/i.test(text))throw Error('Native helper or labels leaked');
  if(!flags.fundingInterface&&/funding\.json|lava\.top|1-Click Support|funding (?:totals|progress)|graphite-(?:splash-support|about-support|funding)|сумм[аы] сборов|диаграмма сборов/i.test(text))throw Error('Funding content leaked');
  if(!flags.networkSettings&&text.includes(require('../resources/cdn.json').origin))throw Error('CDN origin leaked');
  if(!flags.developerTools&&/diagnose-pen-input|trace-input|record-default-symbols|Record the built-in Graphite symbol library|graphite-diagnostics-modal/.test(text))throw Error('Diagnostic commands leaked');
  if(!flags.interactiveTutorial&&text.includes('class TutorialFiles '))throw Error('Tutorial installer leaked');
  if(!flags.interactiveTutorial && !flags.remoteFounders && text.includes('GRAPHITE_TUTORIAL_BASE64'))throw Error('Tutorial asset reader leaked');
}
function identity(name){
  const id=name==='community'?ids.community:ids.full;
  return {id,name:names[id],minAppVersion:id===ids.community?'1.5.3':'1.5.0'};
}
function manifestFor(name,source){
  const manifest={...source,...identity(name)};
  if(name==='minimal')delete manifest.fundingUrl;
  // Pin the reviewed URL without putting a second copy in the Community tree.
  if(name==='community'&&require('node:crypto').createHash('sha256').update(manifest.fundingUrl??'').digest('hex')!==
    '8253fbea5800b5ab4a321cace404fd8e5144b34025b721d8bc97f043b1cd6c2a')throw Error('Community requires the original manifest fundingUrl');
  return manifest;
}

// Paired CSS comments work in selector lists as well as around entire rules.
function stylesFor(name,source){
  if(name!=='community')return source;
  const begin='/* graphite:full */',end='/* graphite:end */';
  const parts=source.replace(/\r\n?/g,'\n').split(begin);
  let css=parts.shift();
  if(css.includes(end))throw Error('Unexpected CSS section end');
  for(const part of parts){
    const pair=part.split(end);
    if(pair.length!==2)throw Error('Unbalanced CSS section');
    css+=pair[1];
  }
  if(/graphite-(?:about-(?:funding|callout|support)|funding|splash-(?:support|lava)|support-|development-label|diagnostics-modal|pie-native-status)/.test(css))throw Error('Full-only stylesheet content');
  return css;
}
module.exports={profile,validateFlags,disabledFiles,exclusions,verifyComposition,identity,manifestFor,stylesFor,standalone};
