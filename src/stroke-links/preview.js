const { tr } = require("../../engine/i18n");
const { renderPreviewSnapshot } = require("../obsidian-files/static-preview");
const { visibleInk, selectableInk } = require("../comments/visibility");
const { strokeIdentityIds, resolvesStroke } = require("../../engine/stroke-identity");
const { previewStroke, previewInkBounds, mergeBounds, highlightCoverage, renderHighlightCoverage,
  concealmentMask, highlightFilter } = require("../preview-ink");

function markdownSnippet(raw, linkText, cache) {
  const subpath = linkText.slice(linkText.indexOf("#") + 1);
  let position;
  if (linkText.includes("#") && subpath.startsWith("^")) position = cache?.blocks?.[subpath.slice(1)]?.position;
  else if (linkText.includes("#")) {
    const normalize = value => value.trim().replace(/\s+/g, " ").toLowerCase();
    position = cache?.headings?.find(item => normalize(item.heading) === normalize(subpath))?.position;
  }
  const start = position?.start?.offset || 0, end = position?.end?.offset;
  // Keep complete Markdown blocks where practical; the viewport limits height.
  const limit = start + 2400, boundary = raw.indexOf("\n\n", limit);
  return raw.slice(start, subpath.startsWith("^") && end ? Math.min(end, limit) : boundary >= 0 && boundary < limit + 600 ? boundary : limit);
}

class StrokeLinkPreview {
  constructor(controller) {this.controller=controller;this.view=controller.view;this.element=null;}
  open(link,sourceBox) {
    this.close();
    const view=this.view,doc=view.svg.ownerDocument,allTargets=link.tagOnly||link.fileOnly?[]:view.engine.links.targets(link),concealed=view.flashcards?.concealedPolygons() || [];
    const targets=visibleInk(view,allTargets).map(stroke=>({stroke,width:view.strokeWidth?.(stroke) ?? view.engine.widths.width(stroke)}))
      .map(item=>({...item,box:previewInkBounds(item.stroke,item.width,concealed)})).filter(item=>item.box);
    const element=doc.createElement("div");element.className="graphite-link-preview";
    element.setAttribute("role","tooltip");element.setAttribute("aria-label",tr("Предпросмотр ссылки", "Link preview"));
    const tags=view.engine.tags?.selection(link.sourceStrokeIds)||[];
    const exposed=link.hitId===undefined ? selectableInk(view,view.engine.links.resolve(link.sourceStrokeIds)).flatMap(strokeIdentityIds)
      : this.controller.exposedSources(link,link.hitId);
    const files=link.tagOnly ? [] : view.engine.destinations.selection(exposed);
    const reads=[],destinations=new Set();
    if(files.length) {
      const list=doc.createElement("div");list.className="graphite-preview-files";
      for(const target of files) {
        if(target.kind==='web'){
          const {host,path}=require('../../engine/web-links').webLabel(target);
          const row=doc.createElement('button');row.type='button';row.className='graphite-preview-site';row.dir='ltr';
          row.textContent=tr("↗ {0} · {1} · Внешняя ссылка", "↗ {0} · {1} · External link", host, path);
          row.setAttribute('aria-label',tr("Открыть {0} в браузере · {1}", "Open {0} in your browser · {1}", host, path));
          const open=this.controller.webAction(link.id,target,link.hitId);
          row.addEventListener('click',()=>{if(this.element===element)open();});list.appendChild(row);continue;
        }
        const row=doc.createElement("a");row.href="#";row.textContent=target.alias?`${target.alias} · ${target.linkText}`:target.linkText;
        const exists=view.app.metadataCache.getFirstLinkpathDest(target.linkText.split("#")[0],view.file?.path||"");
        row.title=exists?target.linkText:tr("Файл не найден", "File not found");
        row.addEventListener("click",event=>{event.preventDefault();void view.app.workspace.openLinkText(target.linkText,view.file?.path||"",event.ctrlKey||event.metaKey);});list.appendChild(row);
        const slot=doc.createElement("div");slot.className="graphite-preview-destination";list.appendChild(slot);
        if(exists&&/^(gph|graphite)$/i.test(exists.extension)) {
          destinations.add(exists);
          this.readController??=new AbortController();
          const {signal}=this.readController;
          reads.push(require('../storage/source').readPreviewSnapshot(view.app.vault,exists,view.plugin?.tagIndex?.local,signal).then(snapshot=>{
            if(signal.aborted||this.element!==element)return;
            slot.appendChild(renderPreviewSnapshot(doc,snapshot,{commentsVisible:view.plugin?.commentPreferences?.get(exists.path),baseInk:view.plugin?.settings?.appearance?.baseInk}));
            this.position();
          }).catch(()=>{if(!signal.aborted&&this.element===element)slot.textContent=tr("Предпросмотр недоступен", "Preview unavailable");}));
        } else if(exists?.extension==='md') {
          void view.app.vault.cachedRead(exists).then(async raw=>{
            if(this.element!==element)return;
            const snippet=doc.createElement("div");snippet.className="graphite-file-snippet markdown-rendered";slot.appendChild(snippet);
            const text=markdownSnippet(raw,target.linkText,view.app.metadataCache.getFileCache(exists));
            const renderer=view.createMarkdownPreview?.();
            if(renderer) {
              const renderers=this.renderers;renderers.add(renderer);
              try { await renderer.render(text,snippet,exists.path); }
              finally { if(this.element!==element&&renderers.delete(renderer))renderer.close(); }
            } else snippet.textContent=text;
            if(this.element===element)this.position();
          }).catch(()=>{});
        }
      }
      element.appendChild(list);
    }
    if(tags.length) {
      const header=doc.createElement("div");header.className="graphite-preview-tags";
      for(const {tag} of tags) {
        const chip=doc.createElement("span");chip.className="graphite-tag-chip";chip.textContent=tag;header.appendChild(chip);
      }
      element.appendChild(header);
    }
    const content=doc.createElement("div");content.className="graphite-link-preview-content";element.appendChild(content);
    const viewport=view.scrollEl.getBoundingClientRect();
    const maxWidth=Math.max(80,Math.min(480,viewport.right-viewport.left-40)),maxHeight=Math.max(60,Math.min(320,(viewport.bottom-viewport.top)*.55));
    if(targets.length) {
      const selectedIds=targets.flatMap(item=>strokeIdentityIds(item.stroke)),semantic=highlightFilter(view.engine.getContentStrokes(),{sourceIds:selectedIds,isStrokeVisible:stroke=>view.isStrokeVisible?.(stroke)!==false});
      const filter=view.isHighlightFragmentVisible?.bind(view)||view.engine.highlightVisibilityFilter;
      const coverage=highlightCoverage(view.engine.document.highlights||[],{concealed,isFragmentVisible:(fragment,mark)=>semantic(fragment,mark)&&filter?.(fragment,mark)!==false});
      const box=mergeBounds(...targets.map(item=>item.box),coverage.bounds),pad=6/view.zoom;
      const width=Math.max(1,box.maxX-box.minX+pad*2),height=Math.max(1,box.maxY-box.minY+pad*2);
      // Shrink uniformly, then scroll very large targets instead of making ink illegible.
      const scale=Math.max(view.zoom*.35,Math.min(view.zoom,maxWidth/width,maxHeight/height));
      const svg=doc.createElementNS("http://www.w3.org/2000/svg","svg");
      svg.setAttribute("viewBox",`${box.minX-pad} ${box.minY-pad} ${width} ${height}`);
      svg.setAttribute("width",String(Math.max(16,width*scale)));svg.setAttribute("height",String(Math.max(16,height*scale)));
      const create=(tag,attributes={})=>{const element=doc.createElementNS("http://www.w3.org/2000/svg",tag);for(const [key,value]of Object.entries(attributes))element.setAttribute(key,String(value));return element;};
      const strokes=targets.map(item=>item.stroke);
      view.renderCallouts?.(svg,strokes,{concealed,box});
      view.renderTagBackdrops?.(svg,strokes);
      renderHighlightCoverage(svg,coverage,create);
      const mask=concealmentMask(svg,concealed,create,{minX:box.minX-pad,minY:box.minY-pad,maxX:box.maxX+pad,maxY:box.maxY+pad});
      for(const {stroke,width}of targets) {
        const path=create("path",previewStroke(stroke,width,view.contentEl,{tagged:view.engine.tags?.tags(stroke).length>0,
          linked:!!view.linkVisualIds?.has(stroke.id)||view.engine.links.all.concat(view.engine.files?.all||[],view.engine.document.webLinks||[]).some(group=>resolvesStroke(stroke,new Set(group.sourceStrokeIds))),override:view.colorPicker?.colorFor(stroke)}));
        if(mask)path.setAttribute("mask",mask);svg.appendChild(path);
      }
      view.flashcards?.renderer.renderDetached(svg,box);
      content.appendChild(svg);
    } else if(!link.tagOnly&&!link.fileOnly) {
      content.textContent=allTargets.length ? tr("Цель скрыта · покажите комментарии или откройте флеш-карточку", "Destination hidden · Show Whisper Ink or reveal the flashcard answer") : tr("Цель удалена · двойной тап: дополнить или удалить ссылку", "Destination deleted · Double-tap to add strokes or remove the link");
      if (!allTargets.length) element.classList.add("is-broken");
    }
    else content.hidden=true;
    doc.body.appendChild(element);this.element=element;
    element.style.maxWidth=`${maxWidth+20}px`;content.style.maxWidth=`${maxWidth}px`;content.style.maxHeight=`${maxHeight}px`;
    listBounds(element,maxHeight);
    this.sourceBox=sourceBox;this.viewport=viewport;this.position();
    element.classList.add("is-visible");
    this.linkId=link.id;
    this.readTask=reads.length?Promise.all(reads):null;
    if(destinations.size&&view.app.vault.on){
      const vault=view.app.vault,changed=file=>{if(destinations.has(file))this.controller.hideHover();};
      const events=['modify','rename','delete'].map(name=>vault.on(name,changed));
      this.readController.signal.addEventListener('abort',()=>{for(const event of events)vault.offref(event);},{once:true});
    }
  }
  position() {
    const element=this.element,sourceBox=this.sourceBox,viewport=this.viewport;if(!element||!sourceBox||!viewport)return;
    const rect=element.getBoundingClientRect(),width=rect.width||160,height=rect.height||60;
    const center=(sourceBox.left+sourceBox.right)/2;
    const left=Math.max(viewport.left+8,Math.min(viewport.right-width-8,center-width/2));
    const below=sourceBox.top-height-16<viewport.top+8;
    let top=below?sourceBox.bottom+16:sourceBox.top-height-16;
    top=Math.max(viewport.top+8,Math.min(viewport.bottom-height-8,top));
    element.style.left=`${left}px`;element.style.top=`${top}px`;element.classList.toggle("is-below",below);
    this.bounds={left,top,right:left+width,bottom:top+height};
  }
  contains(point) {
    if(!this.element)return false;
    const rect=this.element.getBoundingClientRect(),box=rect.width?rect:this.bounds;
    if(point.x>=box.left-4&&point.x<=box.right+4&&point.y>=box.top-4&&point.y<=box.bottom+4)return true;
    const source=this.sourceBox;
    const left=Math.max(source.left-6,box.left),right=Math.min(source.right+6,box.right);
    const top=Math.min(source.bottom,box.bottom),bottom=Math.max(source.top,box.top);
    return point.x>=left-8&&point.x<=right+8&&point.y>=top&&point.y<=bottom;
  }
  close() {
    this.readController?.abort();this.readController=null;this.readTask=null;
    this.element?.remove();this.element=null;this.linkId=null;
    for(const renderer of this.renderers||[])renderer.close();
    this.renderers?.clear();
    this.renderers=new Set();
  }
}

function listBounds(element,maxHeight) {
  const list=element.querySelector?.(".graphite-preview-files");if(!list)return;
  list.style.maxHeight=`${maxHeight}px`;list.style.overflow="auto";
}

module.exports={StrokeLinkPreview,markdownSnippet};
