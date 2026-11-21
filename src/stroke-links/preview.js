const { bboxOfStrokes } = require("../../engine/geometry");
const { visualInk } = require("../../engine/stroke-selection");

class StrokeLinkPreview {
  constructor(controller) {this.controller=controller;this.view=controller.view;this.element=null;}
  open(link,sourceBox) {
    this.close();
    const view=this.view,doc=view.svg.ownerDocument,win=doc.defaultView,targets=link.tagOnly?[]:view.engine.links.targets(link);
    const element=doc.createElement("div");element.className="graphite-link-preview";
    element.setAttribute("role","tooltip");element.setAttribute("aria-label","Предпросмотр ссылки на штрихи");
    const tags=view.engine.tags?.selection(link.sourceStrokeIds)||[];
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
      const box=bboxOfStrokes(targets.map(visualInk)),pad=6/view.zoom;
      const width=Math.max(1,box.maxX-box.minX+pad*2),height=Math.max(1,box.maxY-box.minY+pad*2);
      // Shrink uniformly, then scroll very large targets instead of making ink illegible.
      const scale=Math.max(view.zoom*.35,Math.min(view.zoom,maxWidth/width,maxHeight/height));
      const svg=doc.createElementNS("http://www.w3.org/2000/svg","svg");
      svg.setAttribute("viewBox",`${box.minX-pad} ${box.minY-pad} ${width} ${height}`);
      svg.setAttribute("width",String(Math.max(16,width*scale)));svg.setAttribute("height",String(Math.max(16,height*scale)));
      view.renderTagBackdrops?.(svg,targets);
      for(const stroke of targets)svg.appendChild(view.createStrokePath(stroke,true));
      view.flashcards?.renderer.renderDetached(svg,box);
      content.appendChild(svg);
    } else if(!link.tagOnly) {content.textContent="Цель удалена · двойной тап: дополнить или удалить ссылку";element.classList.add("is-broken");}
    else content.hidden=true;
    doc.body.appendChild(element);this.element=element;
    element.style.maxWidth=`${maxWidth+20}px`;content.style.maxWidth=`${maxWidth}px`;content.style.maxHeight=`${maxHeight}px`;
    const rect=element.getBoundingClientRect(),width=rect.width||160,height=rect.height||60;
    const center=(sourceBox.left+sourceBox.right)/2;
    const left=Math.max(viewport.left+8,Math.min(viewport.right-width-8,center-width/2));
    const below=sourceBox.top-height-16<viewport.top+8;
    let top=below?sourceBox.bottom+16:sourceBox.top-height-16;
    top=Math.max(viewport.top+8,Math.min(viewport.bottom-height-8,top));
    element.style.left=`${left}px`;element.style.top=`${top}px`;element.classList.toggle("is-below",below);
    element.classList.add("is-visible");
    this.bounds={left,top,right:left+width,bottom:top+height};this.sourceBox=sourceBox;
    this.linkId=link.id;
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
  close() {this.element?.remove();this.element=null;this.linkId=null;}
}

module.exports={StrokeLinkPreview};
