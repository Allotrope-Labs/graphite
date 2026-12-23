const {resolve,dirname,relative,extname}=require('path');
const full=require('../src/features');
const profiles={
  full,
  offline:{...full,networkSettings:false,onlineNews:false,remoteFounders:false},
  minimal:Object.fromEntries(Object.keys(full).map(key=>[key,false]))
};

// Resolve before Bun reads the file. A disabled dependency has no transitive
// imports; shared UI can still destructure optional exports at module scope.
const modules={
  nativePenPressure:['src/native-pen-pressure.js','src/pen-pressure-helper.js'],
  onlineNews:['src/content/news.js'],
  fundingInterface:['src/content/funding.js','src/settings/about-funding.js','src/settings/funding-chart.js','src/splash/support-feedback.js','src/splash/support-link.js','resources/data/funding.json'],
  remoteFounders:['src/content/founders.js','src/onboarding/founders.js','resources/data/founders.json'],
  networkSettings:['src/content/resource.js','src/settings/network.js','resources/cdn.json'],
  breadcrumbsCompatibility:['src/obsidian-graph/legacy-breadcrumbs.js'],
  developerTools:['src/developer-tools.js','src/input-diagnostics.js'],
  nativeGraph:['src/obsidian-graph/native-graph-adapter.js','src/obsidian-graph/graph-data.js','src/obsidian-graph/node-decorator.js','src/obsidian-graph/drawing-links.js'],
  nativeBacklinks:['src/obsidian-files/backlinks-adapter.js'],
  nativeSearch:['src/obsidian-tags/native-search.js'],
  nativeTags:['src/obsidian-tags/native-bridge.js'],
  interactiveTutorial:['src/onboarding/tutorial-files.js','src/onboarding/tutorial-offer.js']
};
function profile(name){
  if(!Object.hasOwn(profiles,name))throw Error(`Unknown profile: ${name}`);
  const flags=profiles[name];
  for(const key of Object.keys(modules))if(typeof flags[key]!=='boolean')throw Error(`Missing flag: ${key}`);
  if(!flags.networkSettings&&(flags.onlineNews||flags.remoteFounders))throw Error('Remote feeds require network settings');
  return flags;
}
function exclusions(root,flags){
  const skipped=new Set(Object.entries(modules).flatMap(([flag,paths])=>flags[flag]?[]:paths));
  if(!flags.nativeGraph&&!flags.nativeSearch)skipped.add('src/obsidian-tags/query-matchers.js');
  if(!flags.interactiveTutorial&&!flags.remoteFounders)skipped.add('src/onboarding/tutorial-asset.js');
  return {name:'graphite-profile',setup(build){
    build.onResolve({filter:/^\./},args=>{
      const path=resolve(dirname(args.importer),args.path);
      const id=relative(root,extname(path)?path:path+'.js').replaceAll('\\','/');
      if(skipped.has(id))return {path:'excluded',namespace:'graphite'};
      if(id==='src/features.js')return {path:'flags',namespace:'graphite'};
      if(id==='resources/data/news.json'&&!flags.interactiveTutorial)return {path:'local-news',namespace:'graphite'};
    });
    build.onLoad({filter:/.*/,namespace:'graphite'},({path})=>{
      if(path==='local-news'){
        const feed=structuredClone(require('../resources/data/news.json'));
        feed.news=feed.news.filter(item=>item.action.releaseId!=='wizard-cat');
        delete feed.releases['wizard-cat'];
        return {contents:JSON.stringify(feed),loader:'json'};
      }
      return {contents:`module.exports=Object.freeze(${JSON.stringify(path==='flags'?flags:{})});`,loader:'js'};
    });
  }};
}

function verifyComposition(text,flags){
  const markers={nativePenPressure:'const GRAPHITE_PEN_PRESSURE_SOURCE =',onlineNews:'function readNews(',
    fundingInterface:'app.lava.top/allotrope',remoteFounders:'function readFounders(',networkSettings:'function fetchSnapshot(',
    breadcrumbsCompatibility:'function needsLocalLinks(',developerTools:'function captureInputDiagnostics(',
    nativeGraph:'class NativeGraphAdapter ',nativeBacklinks:'class BacklinksAdapter ',nativeSearch:'class NativeSearch ',
    nativeTags:'class NativeTagBridge ',interactiveTutorial:'const GRAPHITE_TUTORIAL_BASE64 ='};
  for(const [key,marker] of Object.entries(markers))if(text.includes(marker)!==flags[key])throw Error(`Unexpected ${key} content (${marker})`);
  if(!flags.nativePenPressure&&/powershell\.exe|RegisterRawInputDevices|GRAPHITE_PEN_PRESSURE_LIFETIME_SOURCE/i.test(text))throw Error('Native helper leaked');
  if(!flags.networkSettings&&text.includes(require('../resources/cdn.json').origin))throw Error('CDN origin leaked');
  if(!flags.developerTools&&text.includes('diagnose-pen-input'))throw Error('Diagnostic commands leaked');
  if(!flags.interactiveTutorial&&text.includes('class TutorialFiles '))throw Error('Tutorial installer leaked');
  if(!flags.interactiveTutorial && !flags.remoteFounders && text.includes('GRAPHITE_TUTORIAL_BASE64'))throw Error('Tutorial asset reader leaked');
}
module.exports={profile,exclusions,verifyComposition};
