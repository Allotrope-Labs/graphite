const { normalizeColor, colorCSS } = require("../engine/color-values");
const PIE_COLOR_KEYS = Object.freeze(["selection","separator","cursor"]);
const APPEARANCE_DEFAULTS = Object.freeze({
  pie: Object.freeze({ main:Object.freeze({selection:null,separator:null,cursor:null}), alternative:Object.freeze({selection:null,separator:null,cursor:null}) }),
  accent:null, baseInk:null, accentInk:Object.freeze({kind:"theme",role:"red"}),
  quickHighlight:Object.freeze({color:Object.freeze({kind:"theme",role:"red"}),increase:75})
});
const PIE_FALLBACKS = Object.freeze({selection:"var(--interactive-accent)",separator:"color-mix(in srgb, var(--graphite-text, var(--text-normal)) 20%, var(--graphite-surface, var(--background-primary)))",cursor:"var(--interactive-accent)"});
function normalizeAppearance(raw) {
  const page=name=>Object.fromEntries(PIE_COLOR_KEYS.map(key=>[key,normalizeColor(raw?.pie?.[name]?.[key])]));
  return {pie:{main:page("main"),alternative:page("alternative")},accent:normalizeColor(raw?.accent),baseInk:normalizeColor(raw?.baseInk),
    accentInk:normalizeColor(raw?.accentInk)||{...APPEARANCE_DEFAULTS.accentInk},
    quickHighlight:{color:normalizeColor(raw?.quickHighlight?.color)||{...APPEARANCE_DEFAULTS.quickHighlight.color},
      increase:Number.isFinite(raw?.quickHighlight?.increase)?Math.max(0,Math.min(150,Math.round(raw.quickHighlight.increase))):75}};
}
function pieColor(appearance,page,key) { return (page==="alternative"?appearance.pie.alternative[key]||appearance.pie.main[key]:appearance.pie.main[key]) || (key==="selection"?appearance.accent:null); }
const applied = new WeakMap();
function applyAppearanceCSS(element,raw) {
  if(!element?.style)return;
  const previous=applied.get(element);
  if(previous&&previous.raw===raw)return;
  const value=normalizeAppearance(raw);
  const properties={"--graphite-ui-accent":colorCSS(value.accent)||"var(--interactive-accent)"};
  for(const page of ["main","alternative"])for(const key of PIE_COLOR_KEYS)
    properties[`--graphite-pie-${page}-${key}`]=colorCSS(pieColor(value,page,key))||PIE_FALLBACKS[key];
  properties["--graphite-base-ink"]=colorCSS(value.baseInk)||"var(--text-normal)";
  properties["--graphite-accent-ink"]=colorCSS(value.accentInk);
  for(const [name,css]of Object.entries(properties))if(previous?.properties[name]!==css)element.style.setProperty(name,css);
  applied.set(element,{raw,properties});
}
const appliedAccents=new WeakMap();
function applyUIAccent(element,raw) {
  if(!element?.style)return;
  const accent=raw?.accent?.role==="accent"?null:colorCSS(raw?.accent);
  if(appliedAccents.has(element)&&appliedAccents.get(element)===accent)return;
  appliedAccents.set(element,accent);
  // Override host controls only inside Graphite's own surfaces. Clearing the
  // property restores the active Obsidian theme without a circular CSS alias.
  for(const name of ["--interactive-accent","--interactive-accent-hover","--text-accent"]) {
    if(accent)element.style.setProperty(name,accent);else element.style.removeProperty?.(name);
  }
}
const documents = new WeakMap();
function retainDocumentAppearance(doc,owner,raw) {
  const body=doc?.body;if(!body?.style)return;
  let entry=documents.get(doc);
  if(!entry){entry={owners:new Map()};documents.set(doc,entry);}
  entry.owners.set(owner,raw);
  if(entry.applied&&entry.raw===raw)return;
  entry.applied=true;entry.raw=raw;
  const value=normalizeAppearance(raw),accent=value.accent?.role==="accent"?null:colorCSS(value.accent);
  // Menus can be mounted outside the view. Only publish Graphite variables
  // here; the host's own accent is overridden inside Graphite surfaces only.
  if(entry.accent!==accent){
    entry.accent=accent;
    if(accent)body.style.setProperty("--graphite-document-accent",accent);
    else body.style.removeProperty?.("--graphite-document-accent");
    body.classList.toggle("graphite-custom-accent",!!accent);
  }
  const ink=value.accentInk?.role==="accent"&&accent?accent:colorCSS(value.accentInk);
  if(entry.ink!==ink){entry.ink=ink;body.style.setProperty("--graphite-accent-ink",ink);}
}
function releaseDocumentAppearance(doc,owner) {
  const entry=documents.get(doc);if(!entry)return;
  entry.owners.delete(owner);
  if(entry.owners.size){const [other,value]=[...entry.owners].at(-1);retainDocumentAppearance(doc,other,value);return;}
  doc.body.classList.remove("graphite-custom-accent");
  doc.body.style.removeProperty?.("--graphite-document-accent");
  doc.body.style.removeProperty?.("--graphite-accent-ink");
  documents.delete(doc);
}
module.exports={APPEARANCE_DEFAULTS,PIE_COLOR_KEYS,PIE_FALLBACKS,normalizeAppearance,pieColor,applyAppearanceCSS,applyUIAccent,retainDocumentAppearance,releaseDocumentAppearance};
