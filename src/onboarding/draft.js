const {applyPatch,get,normalizeSettings} = require('../settings/normalize');
const {vaultLocalStorage} = require('../settings/storage');

const STEPS = ['hardware','basics','appearance','handedness','online'];
// The welcome page precedes the five numbered steps. Keep v1 step names so
// an existing draft (including one on the pen page) resumes where it left off.
const WELCOME = -1;
const PATHS = ['input.profile','input.lower','input.upper','pieMenu.huionFix','pressureSource',
  'beginnerMode','quickEditEnabled','newCanvasMode','canvasCursorStyle','appearance.accent',
  'appearance.baseInk','penDefaults.width','penDefaults.smoothing','menuSide','onlineContentEnabled','tutorialSheetsAutoUpdate'];
const KEY = 'graphite-files:onboarding-draft:v1';

// Only explicit choices belong in the local draft. Unedited values follow confirmed
// preferences, including changes made before the first drawing was selected.
class SetupDraft {
  constructor(base, saved, replay=false) {
    this.base=base; this.replay=replay; this.values={}; this.step=WELCOME; this.visited=0;
    if(!replay && saved?.version===1) {
      this.step=saved.step==='welcome'?WELCOME:Math.max(0,STEPS.indexOf(saved.step));
      this.visited=Math.max(0,this.step,STEPS.indexOf(saved.visited));
      this.edit(saved.values || {});
    } else this.edit({});
  }
  edit(patch) {
    for(const path of PATHS) if(Object.hasOwn(patch,path)) this.values[path]=patch[path];
    const normalized=applyPatch(this.base,this.values);
    for(const path of Object.keys(this.values)) this.values[path]=get(normalized,path);
    this.value=applyPatch(this.base,this.patch());
  }
  reset(windows){
    const defaults=normalizeSettings({});this.values={};
    for(const path of PATHS){
      if(path==='pressureSource'&&!windows || path==='pieMenu.huionFix')continue;
      const value=get(defaults,path);
      if(JSON.stringify(value)!==JSON.stringify(get(this.base,path)))this.values[path]=value;
    }
    this.edit({});
  }
  patch(recommended=false, windows=false) {
    const patch={...this.values}, profile=patch['input.profile'] ?? this.base.input.profile;
    if(profile!=='huion') delete patch['pieMenu.huionFix'];
    else if(!this.replay || this.base.input.profile!=='huion') patch['pieMenu.huionFix'] ??= true;
    if(recommended && windows && !this.replay) patch.pressureSource ??= 'native';
    if(recommended) patch.onlineContentEnabled=true;
    return patch;
  }
  commit(recommended,windows) {
    const patch=this.patch(recommended,windows);
    if(!this.replay) Object.assign(patch,{onboardingState:'completed',tutorialOffer:'waiting',quickSetupEnabled:true});
    const expected={};
    for(const path of Object.keys(patch)) {
      expected[path]=get(this.base,path);
      if(path.startsWith('penDefaults.')) {
        const current=path.replace('penDefaults.','penSettings.');
        expected[current]=get(this.base,current);
      }
    }
    if('input.lower' in patch || 'pieMenu.huionFix' in patch) expected['input.profile']=this.base.input.profile;
    return {patch,expected};
  }
  serialize() {return {version:1,step:this.step===WELCOME?'welcome':STEPS[this.step],visited:STEPS[this.visited],values:{...this.values}};}
}

function draftStorage(app) {
  return vaultLocalStorage(app,KEY);
}
module.exports={SetupDraft,draftStorage,STEPS,WELCOME};
