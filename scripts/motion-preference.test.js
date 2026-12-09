const { test, expect } = require("bun:test");
const { MotionPreference } = require("../src/motion-preference");
const { playMenuEntrance, playMenuPageTransition, finishMenuMotion } = require("../src/menu-motion");

function host(initial=false) {
  const listeners=new Set(),timers=new Map();let sequence=0;
  const query={matches:initial,addEventListener:(type,listener)=>listeners.add(listener),removeEventListener:(type,listener)=>listeners.delete(listener)};
  const win={matchMedia:()=>query,setTimeout:fn=>{timers.set(++sequence,fn);return sequence;},clearTimeout:id=>timers.delete(id)};
  return {win,listeners,timers,set(value){query.matches=value;for(const listener of [...listeners])listener({matches:value});}};
}

test("animation toggle and live system preference compose and window rebinding detaches the old query",()=>{
  const first=host(),second=host(true),preference=new MotionPreference(first.win),changes=[];
  const listener=event=>changes.push(event.matches);preference.addEventListener("change",listener);
  expect(preference.matches).toBe(false);preference.setEnabled(false);expect(changes).toEqual([true]);
  preference.setEnabled(false);expect(changes).toHaveLength(1);preference.setEnabled(true);expect(preference.matches).toBe(false);
  first.set(true);expect(preference.matches).toBe(true);preference.setEnabled(false);first.set(false);expect(preference.matches).toBe(true);
  preference.setEnabled(true);preference.setWindow(second.win);expect(preference.matches).toBe(true);
  expect(first.listeners.size).toBe(0);expect(second.listeners.size).toBe(1);first.set(true);expect(preference.matches).toBe(true);
  second.set(false);expect(preference.matches).toBe(false);preference.removeEventListener("change",listener);
  const count=changes.length;second.set(true);expect(changes).toHaveLength(count);preference.destroy();expect(second.listeners.size).toBe(0);expect(preference.listeners.size).toBe(0);
});

test("disabling motion or enabling system reduced motion retires active Web Animations and their timers",()=>{
  for(const reduce of [h=>h.preference.setEnabled(false),h=>h.system.set(true)]){
    const system=host(),preference=new MotionPreference(system.win),animations=[];
    const doc={defaultView:system.win,visibilityState:"visible"};
    const element={ownerDocument:doc,animate:()=>{const animation={cancelled:false,cancel(){this.cancelled=true;}};animations.push(animation);return animation;}};
    const view={motionQuery:preference};let cleanups=0;
    playMenuEntrance(view,element);playMenuPageTransition(view,element,[{element,keyframes:[{opacity:0},{opacity:1}]}],()=>cleanups++);
    expect(animations).toHaveLength(2);expect(system.timers.size).toBe(2);expect(preference.listeners.size).toBe(2);
    reduce({system,preference});expect(animations.every(animation=>animation.cancelled)).toBe(true);expect(cleanups).toBe(1);
    expect(system.timers.size).toBe(0);expect(preference.listeners.size).toBe(0);finishMenuMotion(element);expect(cleanups).toBe(1);
    playMenuEntrance(view,element);playMenuPageTransition(view,element,[{element,keyframes:[]}],()=>cleanups++);
    expect(animations).toHaveLength(2);expect(cleanups).toBe(2);preference.destroy();expect(system.listeners.size).toBe(0);
  }
});
