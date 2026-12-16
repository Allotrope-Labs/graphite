const { createId } = require("./geometry");
const { strokeIdentityIds, resolvesStroke } = require("./stroke-identity");
const { pruneStrokeTags } = require("./stroke-tags");
const { pruneStrokeWidthModifiers } = require("./stroke-width-modifiers");
const { pruneFlashcards } = require("./flashcards");
const { pruneFileLinks } = require("./file-links");
const { pruneStrokeColorGroups } = require("./stroke-color-groups");
const { retainedIndexSteps } = require("./retained-content");

const stringIds = value => [...new Set((Array.isArray(value)?value:[]).filter(id=>typeof id==="string"&&id))];
function normalizeStrokeLinks(raw) {
  const seen=new Set();
  return (Array.isArray(raw)?raw:[]).flatMap(item=>{
    if(!item||typeof item.id!=="string"||!item.id||seen.has(item.id))return [];
    const sourceStrokeIds=stringIds(item.sourceStrokeIds),source=new Set(sourceStrokeIds);
    if(!source.size)return [];
    seen.add(item.id);
    const targetStrokeIds=stringIds(item.targetStrokeIds).filter(id=>!source.has(id));
    return [{id:item.id,sourceStrokeIds,targetStrokeIds,
      primaryTargetStrokeId:targetStrokeIds.includes(item.primaryTargetStrokeId)?item.primaryTargetStrokeId:targetStrokeIds[0]||null,
      createdAt:Number.isFinite(item.createdAt)?item.createdAt:0}];
  });
}

class StrokeLinks {
  constructor(engine) { this.engine=engine; }
  get all() { return this.engine.document.strokeLinks; }
  get(id) { return this.all.find(link=>link.id===id)||null; }
  resolve(ids) { return this.engine.document.content.resolve(ids); }
  sources(link) { return this.resolve(link?.sourceStrokeIds||[]); }
  targets(link) { return this.resolve(link?.targetStrokeIds||[]); }
  sourceLink(stroke) { return this.engine.document.content.groups(stroke,this.all,'sourceStrokeIds')[0] || null; }
  visibleStrokes(subset) {
    const document = this.engine.document;
    const textOwner = stroke => document.content.owner.get(stroke)?.renderMode === 'text';
    if (subset && !subset.some(textOwner)) return subset;
    const referenced=new Set(this.all.flatMap(link=>link.sourceStrokeIds.concat(link.targetStrokeIds))
      .concat((this.engine.document.fileLinks || []).flatMap(group => group.sourceStrokeIds))
      .concat((this.engine.document.webLinks || []).flatMap(group => group.sourceStrokeIds))
      .concat((this.engine.document.strokeTags || []).flatMap(group => group.strokeIds))
      .concat((this.engine.document.strokeWidthModifiers || []).flatMap(group => group.strokeIds),
        (this.engine.document.strokeColorGroups || []).flatMap(group => group.strokeIds), this.engine.editingInkIds || []));
    if (subset) return subset.filter(stroke=>!textOwner(stroke) ||
      document.content.owner.get(stroke).strokes.some(member=>resolvesStroke(member,referenced)));
    return this.engine.getWetStrokes().concat(this.engine.getNodes().flatMap(node=>
      node.renderMode!=="text"||node.strokes.some(stroke=>resolvesStroke(stroke,referenced))?node.strokes:[]));
  }
  record(label,before) {
    this.engine.recentGestureStrokes=[];
    this.engine.history.record({label,before,after:this.engine.document.captureHistoryState()});
  }
  create(sourceIds,targetIds,{consumeStrokeId}={}) {
    const source=this.resolve(sourceIds),sourceSet=new Set(source.map(stroke=>stroke.id));
    if(!source.length||source.some(stroke=>this.sourceLink(stroke)))return null;
    const targets=this.resolve(targetIds).filter(stroke=>!sourceSet.has(stroke.id)&&stroke.id!==consumeStrokeId);
    if(!targets.length)return null;
    const document=this.engine.document,before=document.captureHistoryState();
    const link={id:createId("stroke-link"),sourceStrokeIds:stringIds(source.flatMap(strokeIdentityIds)),
      targetStrokeIds:stringIds(targets.flatMap(strokeIdentityIds)),primaryTargetStrokeId:targets[0].id,createdAt:Date.now()};
    document.strokeLinks=[...document.strokeLinks,link];
    if(consumeStrokeId) {
      document.removeStrokes([consumeStrokeId]);
      for(const stroke of document.getContentStrokes())if(stroke.ellipseId===consumeStrokeId)delete stroke.ellipseId;
    }
    this.record("stroke-link-create",before);return link;
  }
  append(id,targetIds) {
    const link=this.get(id);if(!link)return false;
    const source=new Set(this.sources(link).map(stroke=>stroke.id)),old=new Set(this.targets(link).map(stroke=>stroke.id));
    const additions=this.resolve(targetIds).filter(stroke=>!source.has(stroke.id)&&!old.has(stroke.id));
    if(!additions.length)return false;
    const document=this.engine.document,before=document.captureHistoryState();
    const ids=stringIds(link.targetStrokeIds.concat(additions.flatMap(strokeIdentityIds)));
    document.strokeLinks=this.all.map(item=>item===link?{...link,targetStrokeIds:ids,
      primaryTargetStrokeId:link.primaryTargetStrokeId||additions[0].id}:item);
    this.record("stroke-link-append",before);return true;
  }
  remove(id) {
    if(!this.get(id))return false;
    const document=this.engine.document,before=document.captureHistoryState();
    document.strokeLinks=this.all.filter(link=>link.id!==id);
    this.record("stroke-link-remove",before);return true;
  }
}

// Run only at completed semantic edits, never at temporary wet->node transfers.
function pruneStrokeLinks(document) {
  return require('./cooperative').drain(pruneLinkSteps(document));
}
function* pruneLinkSteps(document) {
  const keys=['strokeLinks','fileLinks','webLinks','strokeTags','strokeWidthModifiers','flashcards','strokeColorGroups','markdownEmbeds'];
  if (!keys.some(key=>document[key]?.length)) return;
  const available=yield* retainedIndexSteps(document);
  for (const prune of [pruneFileLinks,require('./web-links').pruneWebLinks,pruneStrokeTags,pruneStrokeWidthModifiers,pruneFlashcards,
    pruneStrokeColorGroups,require('./markdown-embeds').pruneMarkdownEmbeds]) {
    yield;
    prune(document,available);
  }
  if(!document.strokeLinks.length)return;
  const claimed=new Set();
  document.strokeLinks=normalizeStrokeLinks(document.strokeLinks).flatMap(link=>{
    const sourceStrokeIds=link.sourceStrokeIds.filter(id=>available.has(id)&&!claimed.has(id));
    if(!sourceStrokeIds.length)return [];
    for(const id of sourceStrokeIds)claimed.add(id);
    const targetStrokeIds=link.targetStrokeIds.filter(id=>available.has(id));
    return [{...link,sourceStrokeIds,targetStrokeIds,
      primaryTargetStrokeId:targetStrokeIds.includes(link.primaryTargetStrokeId)?link.primaryTargetStrokeId:targetStrokeIds[0]||null}];
  });
}

module.exports={StrokeLinks,normalizeStrokeLinks,pruneStrokeLinks,pruneLinkSteps};
