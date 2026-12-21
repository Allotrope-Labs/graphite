const {test,expect}=require('bun:test');
const {SetupDraft,STEPS,WELCOME}=require('../src/onboarding/draft');
const {migrateSettings}=require('../src/settings/migrations');

test('the welcome page precedes setup, preserves progress on Back and never replaces a saved pen step',()=>{
  const base=migrateSettings({onboardingState:'required'}),draft=new SetupDraft(base);
  expect(draft.step).toBe(WELCOME);
  expect(new SetupDraft(base,{version:1,step:'hardware',visited:'hardware',values:{}}).step).toBe(0);
  draft.step=0;draft.visited=3;draft.edit({'input.profile':'wacom'});
  const saved=draft.serialize();
  expect(new SetupDraft(base,saved).step).toBe(0);
  expect(new SetupDraft(base,saved,true).step).toBe(WELCOME);
  draft.step=WELCOME;
  const resumed=new SetupDraft(base,draft.serialize());
  expect([resumed.step,resumed.visited,resumed.value.input.profile]).toEqual([WELCOME,3,'wacom']);
});

test('first run is decided from the raw vault image and only explicit choices enter the draft',()=>{
  expect(migrateSettings(null).onboardingState).toBe('required');
  expect(migrateSettings({}).onboardingState).toBe('required');
  expect(migrateSettings({settingsVersion:4}).onboardingState).toBe('completed');
  const base=migrateSettings({onboardingState:'required'}),draft=new SetupDraft(base,{version:1,step:'appearance',visited:'online',values:{beginnerMode:false,'input.profile':'huion','pieMenu.huionFix':false,evil:true}});
  expect(STEPS).toEqual(['hardware','basics','appearance','handedness','online']);
  expect(draft.step).toBe(2);expect(draft.value.beginnerMode).toBe(false);expect(draft.value.pieMenu.huionFix).toBe(false);
  expect(Object.keys(draft.values).sort()).toEqual(['beginnerMode','input.profile','pieMenu.huionFix']);
  expect(draft.commit(false,false).patch.onboardingState).toBe('completed');
  expect(draft.commit(false,false).patch.quickSetupEnabled).toBe(true);
});

test('recommendation respects selected pressure, Huion Fix and explicit values',()=>{
  const base=migrateSettings({onboardingState:'required'}),draft=new SetupDraft(base);
  expect(draft.commit(true,true).patch.pressureSource).toBe('native');
  expect(draft.commit(true,false).patch.pressureSource).toBeUndefined();
  draft.edit({pressureSource:'pointer','input.profile':'huion'});
  expect(draft.commit(true,true).patch.pressureSource).toBe('pointer');
  expect(draft.commit(true,true).patch['pieMenu.huionFix']).toBe(true);
  draft.edit({'pieMenu.huionFix':false,'input.profile':'wacom'});
  expect(draft.commit(true,true).patch['pieMenu.huionFix']).toBeUndefined();
  draft.edit({'input.profile':'huion'});
  expect(draft.value.pieMenu.huionFix).toBe(false);
  draft.edit({onlineContentEnabled:true});
  expect(draft.commit(true,true).patch.onlineContentEnabled).toBe(true);
  expect(draft.commit(true,true).patch.tutorialSheetsAutoUpdate).toBeUndefined();
});

test('replay has no completion or hardware recommendation side effects',()=>{
  const base=migrateSettings({onboardingState:'completed'}),draft=new SetupDraft(base,null,true);
  draft.edit({'input.profile':'huion'});
  const patch=draft.commit(true,true).patch;
  expect(patch).not.toHaveProperty('onboardingState');expect(patch).not.toHaveProperty('quickSetupEnabled');
  expect(patch.pressureSource).toBeUndefined();expect(patch['pieMenu.huionFix']).toBe(true);
});

test('reset restores wizard defaults in the draft only and survives reopening on the same page',()=>{
  const base=migrateSettings({onboardingState:'required',menuSide:'left',onlineContentEnabled:true,
    tutorialSheetsAutoUpdate:true,penDefaults:{width:4},beginnerMode:false,smoothZoom:false});
  const draft=new SetupDraft(base,{version:1,step:'appearance',visited:'online',
    values:{'input.profile':'huion','pieMenu.huionFix':false,pressureSource:'pointer','penDefaults.width':5}});
  draft.reset(true);
  const restored=new SetupDraft(base,draft.serialize());
  expect([restored.step,restored.visited]).toEqual([2,4]);
  expect(restored.value.input.profile).toBe('dual');
  expect(restored.values).toEqual({menuSide:'right',onlineContentEnabled:false,tutorialSheetsAutoUpdate:false,
    'penDefaults.width':2,beginnerMode:true});
  expect(restored.value.smoothZoom).toBe(false);
  expect(restored.commit(false,true).patch).not.toHaveProperty('pressureSource');
  expect(restored.commit(true,true).patch.pressureSource).toBe('native');
  expect(base.menuSide).toBe('left');expect(base.penDefaults.width).toBe(4);
  expect(base.onboardingState).toBe('required');
});

test('replay reset leaves unavailable pressure controls and the quick shortcut alone',()=>{
  const base=migrateSettings({pressureSource:'native',quickSetupEnabled:false,menuSide:'left'});
  const draft=new SetupDraft(base,null,true);
  draft.reset(false);
  expect(draft.commit(true,false).patch).toEqual({menuSide:'right'});
  draft.reset(true);
  expect(draft.commit(true,true).patch).toEqual({menuSide:'right',pressureSource:'pointer'});
});
