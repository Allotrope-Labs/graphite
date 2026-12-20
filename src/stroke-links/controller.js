const { tr } = require("../../engine/i18n");
const { bboxOfStrokes } = require("../../engine/geometry");
const { distanceToInk,visualInk } = require("../../engine/stroke-selection");
const { StrokeLinkPreview } = require("./preview");
const { StrokeLinkNavigation } = require("./navigation");
const { WaveEditSession } = require("../alternative-tools/wave-edit-session");
const { StrokeWidthControl } = require("../alternative-tools/stroke-width-control");
const { ContextMenu } = require("../context-menu");
const { playMenuExit, finishMenuExits } = require("../menu-motion");
const { colorLabel, colorCSS } = require("../../engine/color-values");
const { selectableInk } = require("../comments/visibility");
const { strokeIdentityIds } = require("../../engine/stroke-identity");
const { webQuery, webLabel } = require('../../engine/web-links');

const TAP_MAX_MS=250,DOUBLE_TAP_MS=350,TAP_DRIFT_PX=5,HIT_PX=6,HOVER_MS=450,HOVER_NOISE_PX=12;

class StrokeLinkController {
  constructor(view,svg) {
    this.view=view;this.doc=view.svg.ownerDocument;this.win=this.doc.defaultView;
    this.preview=new StrokeLinkPreview(this);this.navigation=new StrokeLinkNavigation(view,svg);
    this.contact=null;this.pending=null;this.hover=null;this.hoverTimer=null;this.closeTimer=null;
    this.menu=null;this.pointer=null;this.sourceBoxes=[];this.owners=new Map();
    this.sourceReferences=[];this.editScopes=[];
  }
  sync() {
    const links=this.view.engine.links,source=links.all.flatMap(link=>links.sources(link).map(stroke=>({stroke,link})));
    const {tags,files,widths,colors,document:doc,destinations}=this.view.engine;
    const web=destinations?.web;
    const claimed=new Set(source.map(item=>item.stroke.id));
    for(const group of files?.all||[])for(const stroke of files.sources(group))
      if(!claimed.has(stroke.id)){claimed.add(stroke.id);source.push({stroke,link:{id:`file:${group.id}`,sourceStrokeIds:group.sourceStrokeIds,fileOnly:true}});}
    for(const group of web?.all||[])for(const stroke of web.sources(group))
      if(!claimed.has(stroke.id)){claimed.add(stroke.id);source.push({stroke,link:{id:`web:${group.id}`,sourceStrokeIds:group.sourceStrokeIds,fileOnly:true}});}
    for(const group of tags?.all||[])for(const stroke of tags.strokes(group))
      if(!claimed.has(stroke.id)){claimed.add(stroke.id);source.push({stroke,link:{id:`tag:${group.id}`,sourceStrokeIds:group.strokeIds,tagOnly:true}});}
    const targets=links.all.flatMap(link=>links.targets(link));
    const ink=this.view.engine.getContentStrokes();
    const references=[doc,this.view.commentRevision,doc.flashcards,doc.strokeWidthModifiers,doc.strokeColorGroups,
      this.view.flashcards?.revision,...links.all,...(files?.all||[]),...(tags?.all||[])];
    const remember=stroke=>references.push(stroke,stroke.points,stroke.symbol,stroke.arrow,stroke.color,stroke.comment,stroke.ink,stroke.inkDynamics,stroke.primitive);
    // A stationary hover must be hit-tested again even on unrelated ink edits.
    // At rest, only members of an editable scope, link or standalone colour
    // can change the cached boxes. Include each facet's own membership order.
    const active=!!(this.hover||this.preview.linkId||this.menu||this.pending);
    references.push(active);
    for(const stroke of ink)if(active||stroke.color)remember(stroke);
    for(const item of source){references.push(item.link.id);remember(item.stroke);}
    for(const stroke of targets)remember(stroke);
    for(const groups of [files?.all,web?.all,tags?.all,widths?.all,colors?.all])for(const group of groups||[]){
      references.push(group);
      for(const stroke of links.resolve(group.strokeIds||group.sourceStrokeIds))remember(stroke);
    }
    if(references.length===this.sourceReferences.length&&references.every((value,i)=>value===this.sourceReferences[i]))return;
    this.sourceReferences=references;this.owners=new Map(source.map(item=>[item.stroke.id,item.link]));
    const groups=new Map();
    for(const {stroke,link}of source){const visible=selectableInk(this.view,[stroke])[0];if(!visible)continue;
      if(!groups.has(link.id))groups.set(link.id,{link,strokes:[]});groups.get(link.id).strokes.push(visible);}
    this.sourceBoxes=[...groups.values()].map(group=>({...group,box:bboxOfStrokes(group.strokes.map(visualInk))}));
    this.syncEditScopes(ink);
    if(this.preview.linkId)this.hideHover();
    else if(this.hover) {
      // Compilation can replace source records while a pen is stationary. Re-hit
      // the last screen position instead of leaving a stale one-shot hover timer.
      const event=this.hover.event;this.hideHover();if(event)this.hoverMove(event);
    }
    if(this.menu?.session&&!this.menu.session.valid)this.closeMenu();
    if(this.pending&&!this.semantic(this.pending.id)&&!this.pending.scopes?.some(key=>this.editScopes.some(scope=>scope.key===key)))this.clearPending();
  }
  syncEditScopes(ink=this.view.engine.getContentStrokes()) {
    const engine=this.view.engine, records=[...engine.links.all.map(record=>({key:record.id,kind:"link",record,ids:record.sourceStrokeIds})),
      ...(engine.files?.all||[]).map(record=>({key:`file:${record.id}`,kind:"files",record,ids:record.sourceStrokeIds})),
      ...(engine.document.webLinks||[]).map(record=>({key:`web:${record.id}`,kind:'files',record,ids:record.sourceStrokeIds})),
      ...engine.tags.all.map(record=>({key:`tag:${record.id}`,kind:"tags",record,ids:record.strokeIds})),
      ...engine.widths.all.map(record=>({key:`width:${record.id}`,kind:"width",record,ids:record.strokeIds})),
      ...(engine.colors?.all||[]).map(record=>({key:`color:${record.id}`,kind:"color",record,ids:record.strokeIds})),
      ...ink.filter(stroke=>stroke.color&&!engine.colors?.group(stroke)&&stroke.primitive!=="wave").map(stroke=>({key:`ink:${stroke.id}`,kind:"color",record:stroke,ids:[stroke.id]}))], byMembers=new Map();
    for(const facet of records) {
      const all=engine.links.resolve(facet.ids),signature=all.map(stroke=>stroke.id).sort().join("\n");if(!signature)continue;
      const exposed=selectableInk(this.view,all);if(!exposed.length)continue;
      let scope=byMembers.get(signature);
      if(!scope){scope={key:facet.key,ids:exposed.flatMap(strokeIdentityIds),strokes:exposed,facets:[],box:engine.widths.bounds(exposed)};byMembers.set(signature,scope);}
      scope.facets.push(facet);
    }
    this.editScopes=[...byMembers.values()];
  }
  editCandidates(event) {
    if(!this.editScopes.length)return [];
    const point=this.view.getPoint(event);if(this.view.flashcards?.occludes(point))return [];
    const pad=(event.pointerType==='touch'?10:6)/this.view.zoom;
    return this.editScopes.flatMap(scope=>{
      const b=scope.box;if(point.x<b.minX-pad||point.x>b.maxX+pad||point.y<b.minY-pad||point.y>b.maxY+pad)return [];
      const distance=Math.min(...scope.strokes.map(stroke=>Math.max(0,distanceToInk(point,stroke)-this.view.engine.widths.width(stroke)/2)));
      const legacy=scope.facets.some(facet=>facet.kind!=='width');
      return legacy||distance<=pad?[{scope,distance:distance*this.view.zoom}]:[];
    }).sort((a,b)=>a.distance-b.distance||a.scope.key.localeCompare(b.scope.key));
  }
  semantic(id) {
    if(id?.startsWith('web:')) { const group=this.view.engine.destinations.web.get(id.slice(4)); return group?{id,sourceStrokeIds:group.sourceStrokeIds,fileOnly:true}:null; }
    if(id?.startsWith("file:")) { const group=this.view.engine.files.get(id.slice(5)); return group?{id,sourceStrokeIds:group.sourceStrokeIds,fileOnly:true}:null; }
    if(!id?.startsWith("tag:"))return this.view.engine.links.get(id);
    const group=this.view.engine.tags?.get(id.slice(4));
    return group?{id,sourceStrokeIds:group.strokeIds,tagOnly:true}:null;
  }
  sourceBox(id) {
    const strokes=selectableInk(this.view,this.view.engine.links.resolve(this.semantic(id)?.sourceStrokeIds||[]));if(!strokes.length)return null;
    const box=bboxOfStrokes(strokes.map(visualInk)),v=this.view,rect=v.svg.getBoundingClientRect();
    return {left:rect.left+(box.minX-v.canvasOrigin.x)*v.zoom-3,right:rect.left+(box.maxX-v.canvasOrigin.x)*v.zoom+3,
      top:rect.top+(box.minY-v.canvasOrigin.y)*v.zoom-3,bottom:rect.top+(box.maxY-v.canvasOrigin.y)*v.zoom+3};
  }
  hit(event,extra=0) {return this.boxHit(event,HIT_PX+extra);}
  hoverHit(event,extra=0) {return this.boxHit(event,3+extra);}
  boxHit(event,padding) {
    if(!this.sourceBoxes.length)return null;
    const point=this.view.getPoint(event),pad=padding/this.view.zoom;
    if (this.view.flashcards?.occludes(point)) return null;
    let best=null,distance=Infinity;
    for(const {link,strokes,box}of this.sourceBoxes) {
      if(point.x<box.minX-pad||point.x>box.maxX+pad||point.y<box.minY-pad||point.y>box.maxY+pad)continue;
      // The whole source box is interactive; ink proximity only resolves overlaps.
      for(const stroke of strokes){
        const d=distanceToInk(point,stroke);
        if(d<distance){
          distance=d;
          // A shared file or canvas link may cover letters with different sites.
          best=this.view.engine.document.webLinks?.length ? {...link,hitId:stroke.id} : link;
        }
      }
    }
    return best;
  }
  dismissForPan() {
    const active=Boolean(this.menu||this.view.tagPicker?.session||this.view.filePicker?.session);
    this.view.filePicker?.close();this.view.tagPicker?.close();this.closeMenu();this.contact=null;this.clearPending();this.hideHover();
    return active;
  }
  begin(event) {
    this.hideHover();this.navigation.cancel();
    if(this.view.toolHost?.mode||event.button!==0||(event.buttons&34)!==0||this.view.isPanPointer(event))return;
    const link=this.hit(event),candidates=this.editCandidates(event),keys=candidates.map(item=>item.scope.key);
    const second=Boolean(this.pending&&this.win.performance.now()-this.pending.at<=DOUBLE_TAP_MS&&
      (link&&this.pending.id===link.id||keys.some(key=>this.pending.scopes?.includes(key))));
    this.clearPending();
    if(link||keys.length)this.contact={id:link?.id,scopes:keys,pointerId:event.pointerId,x:event.clientX,y:event.clientY,started:this.win.performance.now(),second,
      hitId:link?.hitId,document:this.view.engine.document,signature:this.destinationSignature(link?.id,link?.hitId)};
  }
  moveContact(event) {
    const contact=this.contact;if(!contact||contact.pointerId!==event.pointerId)return;
    if(this.view.isPanPointer(event)||(event.buttons&34)!==0||[...(event.getCoalescedEvents?.()||[]),event].some(sample=>Math.hypot(sample.clientX-contact.x,sample.clientY-contact.y)>TAP_DRIFT_PX)) {
      this.contact=null;this.clearPending();
    }
  }
  finishContact(event) {
    this.moveContact(event);
    const contact=this.contact;this.contact=null;
    if(!contact||event.type!=="pointerup"||contact.pointerId!==event.pointerId||this.win.performance.now()-contact.started>TAP_MAX_MS)return false;
    const candidates=this.editCandidates(event).filter(item=>contact.scopes.includes(item.scope.key));
    const hit=contact.id&&this.hit(event);
    if(contact.id?hit?.id!==contact.id:!candidates.length)return false;
    if(contact.document!==this.view.engine.document || contact.hitId!==hit?.hitId ||
       contact.signature!==this.destinationSignature(contact.id,contact.hitId))return true;
    if(contact.second){this.openMenu(contact.id,candidates,event);return true;}
    const pending=this.pending={id:contact.id,scopes:contact.scopes,at:this.win.performance.now(),timer:null,paths:[],
      document:contact.document,hitId:contact.hitId,signature:contact.signature};
    // Acknowledge the tap while a second contact can still open the editor.
    // Only touch the mounted paths of the exposed source, never the target.
    if(this.view.engine.links.get(contact.id)) {
      const source=this.sourceBoxes.find(group=>group.link.id===contact.id);
      for(const stroke of source?.strokes||[]) {
        const path=this.view.strokePaths.get(stroke.id);
        if(path){path.classList.add('graphite-link-pending');pending.paths.push(path);}
      }
    }
    pending.timer=this.win.setTimeout(()=>{
      if(this.pending!==pending)return;
      this.clearPending();
      // A tag may cover other strokes with their own links. Only the actual
      // link hit can navigate. Edit-only taps just reserve the second tap.
      if(!hit || hit.tagOnly || pending.document!==this.view.engine.document || pending.signature!==this.destinationSignature(pending.id,pending.hitId))return;
      if(this.view.ready&&!this.view.drawing&&!this.view.toolHost?.mode&&(pending.scopes?.length||this.sourceBoxes.some(group=>group.link.id===pending.id)))
        this.navigate(pending.id,pending.hitId);
    },DOUBLE_TAP_MS);
    return true;
  }
  clearPending() {
    if(!this.pending)return;
    this.win.clearTimeout(this.pending.timer);
    for(const path of this.pending.paths)path.classList.remove('graphite-link-pending');
    this.pending=null;
  }
  hoverMove(event) {
    if(this.menu||this.view.drawing||this.view.panState||this.view.panInertia||this.view.zoomPreview||
      this.view.wheelScroll||this.navigation.motion||this.view.toolHost?.mode||this.view.alternativeButton.press||
      this.view.pieMenu?.isActive||this.view.tagPicker?.session||this.view.filePicker?.session||event.buttons||!this.view.ready||!['mouse','pen'].includes(event.pointerType)) {
      this.hideHover();return;
    }
    const point={x:event.clientX,y:event.clientY};
    if(this.preview.element?.contains(event.target)||this.preview.contains(point)) {this.cancelClose();return;}
    let link=this.hoverHit(event);
    if(!link&&this.hover){const nearby=this.hoverHit(event,3);if(nearby?.id===this.hover.id)link=nearby;}
    if(this.preview.linkId) {
      if(link?.id===this.preview.linkId&&link.hitId===this.hover?.hitId){this.cancelClose();return;}
      if(this.closeTimer===null)this.closeTimer=this.win.setTimeout(()=>{this.closeTimer=null;this.hideHover();},140);
      return;
    }
    if(!link){this.hideHover();return;}
    // Do not retain a dispatched PointerEvent for the delayed hit-test. Keep the
    // latest raw endpoint (the fixed anchor still governs the noise threshold).
    const sample={clientX:point.x,clientY:point.y,pointerType:event.pointerType,buttons:event.buttons,target:this.view.svg};
    if(this.hover?.id===link.id&&this.hover.hitId===link.hitId&&Math.hypot(point.x-this.hover.x,point.y-this.hover.y)<=HOVER_NOISE_PX&&this.hoverTimer!==null) {
      this.hover.event=sample;return;
    }
    this.hideHover();const hover=this.hover={id:link.id,hitId:link.hitId,...point,event:sample};
    this.hoverTimer=this.win.setTimeout(()=>{
      this.hoverTimer=null;
      if(this.hover!==hover)return;
      const current=this.semantic(link.id),box=this.sourceBox(link.id);
      const hit=this.hoverHit(hover.event,3);
      if(current&&box&&!this.view.drawing&&!this.view.toolHost?.mode&&hit?.id===link.id&&hit.hitId===link.hitId)this.preview.open({...current,hitId:link.hitId},box);
      else this.hover=null;
    },HOVER_MS);
  }
  cancelClose() {if(this.closeTimer!==null)this.win.clearTimeout(this.closeTimer);this.closeTimer=null;}
  hideHover() {
    if(this.hoverTimer!==null)this.win.clearTimeout(this.hoverTimer);this.hoverTimer=null;
    this.cancelClose();this.hover=null;this.preview.close();
  }
  openMenu(id,candidates=null,point=null) {
    this.view.colorPicker?.clearExits();
    this.view.filePicker?.close();
    this.view.tagPicker?.close();
    this.clearPending();this.hideHover();this.closeMenu();
    this.navigation.clear();this.view.alternativeMenu?.close();
    const link=this.semantic(id);
    const available=candidates?.map(item=>item.scope)||this.editScopes.filter(scope=>scope.facets.some(facet=>facet.key===id));
    const scope=available.find(scope=>scope.facets.some(facet=>facet.key===id))||available[0];
    const sourceIds=scope?.ids||link?.sourceStrokeIds;if(!sourceIds?.length)return;
    const inkBox=scope?.box||this.view.engine.widths.bounds(this.view.engine.links.resolve(sourceIds)),v=this.view,r=v.svg.getBoundingClientRect();
    const box={left:r.left+(inkBox.minX-v.canvasOrigin.x)*v.zoom,right:r.left+(inkBox.maxX-v.canvasOrigin.x)*v.zoom,bottom:r.top+(inkBox.maxY-v.canvasOrigin.y)*v.zoom};
    const cursorY=Number.isFinite(point?.clientY)?point.clientY:null;
    const shell=new ContextMenu(this.view,{label:tr("Редактирование штрихов", "Edit strokes"),className:"graphite-stroke-editor",unfold:cursorY!==null,
      onAction:(action,target,keyboard)=>this.selectAction(action,this.menu?.linkId,target,keyboard),onClose:()=>this.closeMenu(true),
      onBack:()=>this.closeMenuChildren()});
    const element=shell.element;
    shell.anchor={...box,bottom:cursorY??box.bottom};shell.onPosition=()=>this.positionMenu();
    this.menu={element,shell,linkId:id,sourceIds:[...sourceIds],box,scopes:available,cursorY};
    this.view.beginnerHint?.invalidate();
    Object.defineProperty(this.menu,"buttons",{get:()=>shell.entries});
    if(available.length>1) {
      const chooser=this.doc.createElement("select");chooser.className="graphite-scope-chooser";chooser.setAttribute("aria-label",tr("Группа штрихов", "Stroke group"));
      const tied=candidates?.length>1;
      if(tied){const option=this.doc.createElement("option");option.value="";option.textContent=tr("Выберите группу", "Choose a group");chooser.appendChild(option);}
      for(const item of available){const option=this.doc.createElement("option");option.value=item.key;
         option.textContent=tr("{0} · {1} штр.", "{0} · {1} {1:stroke|strokes}", item.facets.map(facet=>facet.kind==='width'?tr("Толщина +{0}%", "Width +{0}%", facet.record.increase):facet.kind==='color'?tr("Цвет", "Color"):facet.kind==='link'?tr("Ссылка", "Link"):facet.kind==='files'?tr("Файлы", "Files"):tr("Теги", "Tags")).join(' · '), this.view.engine.links.resolve(item.ids).length);chooser.appendChild(option);}
       chooser.value=tied?"":scope.key;this.menu.chooser=chooser;shell.accessory.appendChild(chooser);
      chooser.addEventListener("change",()=>{const selected=available.find(item=>item.key===chooser.value);if(selected){this.mountScope(selected);this.navigation.showHighlight(this.view.engine.links.resolve(selected.ids));}});
       if(tied){shell.setPage("root",{title:tr("Выберите группу", "Choose a group"),subtitle:tr("Выбранные штрихи подсветятся на холсте", "Selected strokes light up on the canvas")});shell.showPage("root",{focus:false});this.positionMenu();chooser.focus?.({preventScroll:true});return;}
    }
    this.mountScope(scope||{ids:sourceIds,facets:[]});
    this.positionMenu();
    shell.showPage("root");
  }
  mountScope(scope) {
    const menu=this.menu;if(!menu)return;
    const previous=menu.session;menu.session=null;
    this.closeMenuChildren();
    menu.control?.destroy();previous?.close(false);
    menu.sourceIds=[...scope.ids];menu.linkId=scope.facets.find(facet=>facet.kind==='link')?.record.id||scope.facets.find(facet=>facet.kind==='tags')?.key||scope.key;
    const link=this.selectionLink(menu.sourceIds);
    if(link)menu.linkId=link.id;
    menu.session=new WaveEditSession(this.view,menu.sourceIds);menu.control=new StrokeWidthControl(this.view,menu.session);
    const box=this.view.engine.widths.bounds(menu.session.targets),r=this.view.svg.getBoundingClientRect();
    menu.box={left:r.left+(box.minX-this.view.canvasOrigin.x)*this.view.zoom,right:r.left+(box.maxX-this.view.canvasOrigin.x)*this.view.zoom,bottom:r.top+(box.maxY-this.view.canvasOrigin.y)*this.view.zoom};
    menu.shell.anchor={...menu.box,bottom:menu.cursorY??menu.box.bottom};
    this.refreshMenu();menu.shell.showPage("root",{focus:false});
  }
  selectionLink(ids) {
    const selected=this.view.engine.links.resolve(ids).map(stroke=>stroke.id).sort().join("\n");
    return this.view.engine.links.all.find(link=>this.view.engine.links.sources(link).map(stroke=>stroke.id).sort().join("\n")===selected);
  }
  refreshFileTargets() {
    this.refreshMenu();
  }
  refreshMenu() {
    const menu=this.menu;if(!menu?.session)return;
    const {shell}=menu,engine=this.view.engine,ids=menu.sourceIds,link=this.selectionLink(ids),targets=engine.destinations.selection(ids),tags=engine.tags.selection(ids),color=engine.colors.selection(ids);
    const linked=!!link||targets.length>0;
    shell.setPage("root",{title:tr("Штрихи · {0}", "Strokes · {0}", engine.links.resolve(ids).length),controls:[menu.control],groups:[
      {label:link||linked||tags.length?tr("Связи и теги", "Links and tags"):"",items:[
        ...(link?[{action:"link-menu",label:tr("Связь на холсте", "Stroke link"),description:tr("Связано: {0} штрихов", "Linked to {0} {0:stroke|strokes}", engine.links.targets(link).length),icon:"link",next:true}]:[]),
        ...(linked?[{action:"files-menu",label:tr("Файлы и сайты", "Files and websites"),description:targets.length?tr("Ссылок: {0}", "Links: {0}", targets.length):tr("Добавить ссылку", "Add link"),icon:"file-symlink",next:true}]:[]),
        ...(tags.length?[{action:"tags",label:tr("Теги", "Tags"),description:tags.map(item=>item.tag).join(", "),icon:"tag",next:true}]:[])
      ]},
      {label:tr("Оформление", "Style"),items:[{action:"color",label:tr("Цвет", "Color"),description:color.mixed?tr("Разные цвета", "Mixed colors"):color.color?colorLabel(color.color):tr("Обычный", "Normal"),color:color.mixed?null:colorCSS(color.color),icon:"palette",next:true},{control:menu.control.element}]}
    ]});
    if(link)shell.setPage("link",{title:tr("Связь на холсте", "Stroke link"),subtitle:tr("Связано: {0} штрихов", "Linked to {0} {0:stroke|strokes}", engine.links.targets(link).length),groups:[
      {items:[{action:"append",label:tr("Добавить штрихи к связи", "Add strokes to link"),description:tr("Выберите ещё штрихи, к которым ведёт связь", "Select more strokes for this link to point to"),icon:"link"}]},
      {separated:true,items:[{action:"remove",label:tr("Убрать связь", "Remove link"),description:tr("Все штрихи останутся на холсте", "All strokes will stay on the canvas"),icon:"unlink",variant:"detach"}]}
    ]});
    const groups=targets.map(target=>({label:target.kind==='web'?webLabel(target).host:target.alias||target.linkText.split("/").pop(),items:[
      {key:`replace:${target.kind}:${target.id}`,action:"replace-file",label:tr("Изменить", "Edit"),description:target.url||target.linkText,target,icon:"pencil",next:true},
      {key:`remove:${target.kind}:${target.id}`,action:"remove-file",label:tr("Убрать", "Remove"),target,icon:"unlink",variant:"detach"}
    ]}));
    shell.setPage("files",{title:tr("Файлы и сайты", "Files and websites"),groups:[...groups,{separated:targets.length>0,items:[{action:"add-file",label:tr("Добавить ссылку", "Add link"),icon:"plus",next:true}]}]});
    menu.fileTargets=shell.pages.get("files").element;
    if(shell.page==="link"&&!link||shell.page==="files"&&!linked)shell.showPage("root",{focus:false});
    menu.control.refresh();this.positionMenu();
  }
  positionMenu() {
    if(!this.menu)return;const {element}=this.menu;this.menu.shell?.position();
    if(this.view.filePicker?.session?.parent===element)this.view.filePicker.alignToParent();
    if(this.view.tagPicker?.session?.parent===element)this.view.tagPicker.alignToParent();
    if(this.view.colorPicker?.session?.parent===element)this.view.colorPicker.alignToParent();
  }
  closeMenuChildren() {
    const menu=this.menu;
    if(menu&&this.view.colorPicker?.session?.parent===menu.element)this.view.colorPicker.close(false);
    if(menu&&this.view.tagPicker?.session?.parent===menu.element)this.view.tagPicker.close(false);
    if(menu&&this.view.filePicker?.session?.parent===menu.element)this.view.filePicker.close(false);
  }
  closeMenu(preserveContact=false,{animate=true}={}) {
    const menu=this.menu;if(animate&&menu?.shell?.opened)playMenuExit(this.view,menu.element,{owner:this});
    this.closeMenuChildren();this.menu=null;
    this.view.beginnerHint?.invalidate();
    menu?.control?.destroy();menu?.session?.close();
    menu?.shell?.destroy({preserveContact,animate:false});
    if(menu?.shell?.pointer)this.menuContact=menu.shell;
    if(!preserveContact){this.menuContact?.releasePointer();this.menuContact=null;}
    menu?.element.remove();
    // Blur resets every inactive pane, even if no menu was ever opened.
    // Focusing that pane here triggers another active-leaf-change.
    if(menu && this.view.app?.workspace?.activeLeaf===this.view.leaf && !this.view.closing)
      this.view.scrollEl.focus?.({preventScroll:true});
  }
  menuPointer(event) {
    if(this.menu&&this.view.colorPicker?.session?.parent===this.menu.element&&!this.menu.element.contains(event.target))return false;
    if(this.menu&&this.view.tagPicker?.session?.parent===this.menu.element&&!this.menu.element.contains(event.target))return false;
    if(this.menu&&this.view.filePicker?.session?.parent===this.menu.element&&!this.menu.element.contains(event.target))return false;
    const shell=this.menuContact||this.menu?.shell;if(!shell)return false;
    const handled=shell.handlePointer(event);this.pointer=shell.pointer;
    if(!shell.pointer&&this.menuContact===shell)this.menuContact=null;return handled;
  }
  selectAction(action,id,target,keyboard=false) {
    const link=this.menu?{...(this.semantic(id)||{id,tagOnly:true}),sourceStrokeIds:this.menu.sourceIds}:this.semantic(id);if(!link)return;
    if(action==='link-menu'||action==='files-menu') {
      this.closeMenuChildren();this.menu.shell.showPage(action==='link-menu'?'link':'files',{launcher:action});return;
    }
    this.menu?.shell?.rememberLauncher(action,target);
    if(action==='color') { this.view.colorPicker?.openInk(this.menu.session,this.menu.element); return; }
    this.view.colorPicker?.close(false);
    if(action==='tags'){
      if(this.view.tagPicker.session?.parent===this.menu.element)this.view.tagPicker.close(false);
      else this.view.tagPicker.open(link.sourceStrokeIds,{parent:this.menu.element});
      return;
    }
    if(action==='add-file'||action==='replace-file'){
      const picker=this.view.filePicker,replacing=action==='replace-file'?target:null;
       if(picker.session?.parent===this.menu.element&&(picker.replacing?.id||null)===(replacing?.id||null)&&picker.replacing?.kind===replacing?.kind)picker.close(false);
       else picker.open(link.sourceStrokeIds,{parent:this.menu.element,target:replacing,keyboard});
      return;
    }
    if(action==='remove-file') {
      this.view.cancelPreviewWork();
      if(this.view.session?.readOnly||this.view.session?.conflict||this.menu?.session?.valid===false)return;
      if(this.view.engine.destinations.remove(link.sourceStrokeIds,target)){
        this.view.renderAll();this.view.markDirty();void this.view.saveNow();this.refreshFileTargets();
        if(this.view.filePicker?.session?.parent===this.menu?.element)this.view.filePicker.refresh();
      }return;
    }
    if(action?.startsWith('navigate:')){const choice=this.menu.choices[Number(action.slice(9))];this.closeMenu();choice?.run();return;}
    const selectedLink=this.menu?this.selectionLink(this.menu.sourceIds):this.view.engine.links.get(id);
    this.view.tagPicker?.close();this.closeMenu();
    this.view.cancelPreviewWork();
    if(action==='append'&&selectedLink)this.view.activateTool("stroke-link",{sourceIds:selectedLink.sourceStrokeIds,linkId:selectedLink.id});
    else if(action==='remove-tags'?this.view.engine.tags.remove(link.sourceStrokeIds):action==='remove'&&selectedLink&&this.view.engine.links.remove(selectedLink.id)){this.view.renderAll();this.view.markDirty();this.view.saveNow();}
    this.view.scrollEl.focus?.({preventScroll:true});
  }
  keyDown(event) {
    if(!this.menu)return false;
    if(this.view.tagPicker?.element?.contains(event.target)||this.view.filePicker?.element?.contains(event.target))return false;
    return this.menu.shell.keyDown(event);
  }
  reset({preserveMenuExit=false}={}) {
    this.view.filePicker?.close(false);
    this.contact=null;this.clearPending();this.hideHover();this.closeMenu(false,{animate:false});if(!preserveMenuExit)finishMenuExits(this.view,this);this.navigation.clear();
    const pointer=this.pointer;this.pointer=null;
    if(pointer?.capture?.hasPointerCapture?.(pointer.id))pointer.capture.releasePointerCapture(pointer.id);
  }
  destroy(){this.reset();this.sourceBoxes=[];this.sourceReferences=[];this.owners.clear();}
  exposedSources(link,hitId) {
    const sources=selectableInk(this.view,this.view.engine.links.resolve(link.sourceStrokeIds));
    return sources.filter(stroke=>hitId===undefined||stroke.id===hitId).flatMap(strokeIdentityIds);
  }
  destinationSignature(id,hitId) {
    const engine=this.view.engine,link=id && this.semantic(id);
    if(!link || !engine.document.webLinks?.length)return null;
    const visible=this.exposedSources(link,hitId);
    if(!visible.length)return null;
    return JSON.stringify([visible,engine.destinations.selection(visible).map(target=>[target.key,target.targetIds,target.count])]);
  }
  webAction(id,target,hitId) {
    const document=this.view.engine.document,signature=this.destinationSignature(id,hitId);
    return ()=>{
      if(!signature || document!==this.view.engine.document || !this.view.ready || this.view.closing ||
          this.view.panState || this.view.drawing || this.view.inputBlocked?.() || signature!==this.destinationSignature(id,hitId))return;
      const current=this.semantic(id);
      if(!current || !this.view.engine.destinations.selection(this.exposedSources(current,hitId)).some(t=>t.url===target.url && t.id===target.id))return;
      const parsed=webQuery(target.url);if(parsed?.kind!=='web' || parsed.url!==target.url)return;
      const anchor=this.doc.createElement('a');
      anchor.href=parsed.url;anchor.target='_blank';anchor.rel='noopener noreferrer';
      anchor.click();
    };
  }
  navigate(id,hitId) {
    const semantic=this.semantic(id);if(!semantic)return false;
    const exposed=this.exposedSources(semantic,hitId);
    if(!exposed.length)return false;
    const choices=[],members=this.view.engine.links.resolve(semantic.sourceStrokeIds).map(s=>s.id).sort().join();
    for(const link of this.view.engine.links.all)if(this.view.engine.links.resolve(link.sourceStrokeIds).map(s=>s.id).sort().join()===members)
      choices.push({label:tr("На этом холсте", "On this canvas"),run:()=>this.navigation.navigate(link.id)});
    for(const target of this.view.engine.destinations.selection(exposed)){
      if(target.kind==='web'){
        const {host,path}=webLabel(target);
        choices.push({label:`${host} · ${path}`,icon:'external-link',run:this.webAction(id,target,hitId)});
      }else choices.push({label:target.alias?`${target.alias} · ${target.linkText}`:target.linkText,
        run:()=>void this.view.app.workspace.openLinkText(target.linkText,this.view.file?.path||"",false)});
    }
    if(!choices.length)return false;
    if(choices.length===1){choices[0].run();return true;}
    this.closeMenu();const box=this.sourceBox(id),shell=new ContextMenu(this.view,{label:tr("Куда перейти", "Go to"),onClose:()=>this.closeMenu(true),onAction:action=>this.selectAction(action,id)});
    this.menu={element:shell.element,shell,choices,linkId:id,sourceIds:semantic.sourceStrokeIds,box:{right:box.right,bottom:box.bottom}};
    this.view.beginnerHint?.invalidate();
    Object.defineProperty(this.menu,"buttons",{get:()=>shell.entries});shell.anchor=this.menu.box;
    shell.setPage("root",{title:tr("Куда перейти", "Go to"),groups:[{items:choices.map((choice,i)=>({action:`navigate:${i}`,label:choice.label,icon:choice.icon}))}]});shell.showPage("root");return true;
  }
}

module.exports={StrokeLinkController,TAP_MAX_MS,DOUBLE_TAP_MS,TAP_DRIFT_PX,HOVER_MS,HOVER_NOISE_PX};
