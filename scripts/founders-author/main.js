// Private author tool. Only the explicit publication action contacts GitHub / Pages.
const {Plugin,Modal,Notice}=require('obsidian');
const {resolve}=require('node:path');
const {authorName,prepareExport}=require('../founders-export');
const {RULE,dividerY}=require('../../src/content/founders');
const {prepareStrokePath}=require('../../src/ink-outline');
const {colorCSS}=require('../../engine/color-values');
const {planPublication,checkPages}=require('./publish');

function renderInk(parent,strokes){
  const doc=parent.ownerDocument,svg=tag=>doc.createElementNS('http://www.w3.org/2000/svg',tag);
  const paper=svg('svg'),bottom=strokes.reduce((y,s)=>Math.max(y,s.bbox.maxY+s.width),0);
  paper.setAttribute('viewBox',`-8 -8 688 ${Math.ceil(bottom)+24}`);
  paper.setAttribute('stroke-linecap','round');paper.setAttribute('stroke-linejoin','round');
  for(const s of strokes){
    const {d,outline}=prepareStrokePath(s,s.width),path=svg('path');
    path.setAttribute('d',d);path.setAttribute('stroke-width',String(s.width));
    path.style.color=colorCSS(s.ink.color)||'var(--text-normal)';
    path.setAttribute('fill',outline?'currentColor':'none');path.setAttribute('stroke',outline?'none':'currentColor');
    paper.appendChild(path);
  }
  parent.replaceChildren(paper);
}

function message(error){
  const reason=error.message;
  if(reason.startsWith('A stroke crosses'))return 'Штрих пересекает разделитель. Исправь его и повтори проверку.';
  if(/divider/i.test(reason))return 'Проверь горизонтальную черту перед Залом славы: она должна оставаться ниже туториала.';
  if(/empty section/.test(reason))return 'Под чертой нет штрихов для экспорта.';
  if(/changed during export/.test(reason))return 'Лист или founders.json изменился. Открой предпросмотр заново.';
  if(/Invalid founders ink|Unexpected founders block/.test(reason))return 'Проверь границы листа, размер блока и лимиты штрихов в инструкции.';
  if(error.code==='ENOENT')return `Файл не найден: ${error.path}`;
  return reason;
}

function authorReady(view){
  return view?.file?.path===authorName&&view.documentLoaded&&view.ready&&!view.closing&&
    view.engine?.document?.extraData?.graphiteFoundersAuthor===1&&!view.session?.readOnly&&!view.session?.conflict;
}

class Preview extends Modal {
  constructor(plugin,view){super(plugin.app);this.plugin=plugin;this.view=view;}
  onOpen(){
    this.modalEl.addClass('graphite-author');this.titleEl.setText('Зал славы · проверка снимка');
    this.contentEl.createDiv({text:'Проверяю сохранённый лист и локальный founders.json…'});
    this.loadReview().catch(error=>{if(!this.closed)this.fail(error);});
  }
  fail(error){
    this.contentEl.empty();this.contentEl.createDiv({cls:'ga-error',text:message(error)});
    this.contentEl.createEl('button',{text:'Закрыть'}).onclick=()=>this.close();
  }
  async loadReview(){
    const v=this.view,doc=v.engine.document,el=this.contentEl;
    const valid=()=>authorReady(v)&&v.engine.document===doc&&!v.recognitionPaused;
    if(!valid())throw Error('Заверши текущий инструмент и останови прокрутку листа.');
    await v.saveNow();
    if(this.closed)return;
    const version=v.changeVersion;
    const saved=()=>valid()&&!v.dirty&&!v.saveTask&&!v.lastSaveError&&v.changeVersion===version;
    if(!saved())throw Error('Не удалось подтвердить сохранение Founders.graphite. Проверь лист.');
    const dir=this.app.vault.adapter.getBasePath();
    const repo=resolve(dir,'../Allotrope/Graphite-Resources'),out=resolve(repo,'data/founders.json');
    const review=await prepareExport(dir,out,GRAPHITE_AUTHOR_TEMPLATE);
    if(this.closed)return;
    const {summary,before,strokes}=review,{revision,bytes,changed}=summary;
    const points=strokes.reduce((n,s)=>n+s.points.length,0);
    el.empty();
    el.createDiv({text:changed?`Ревизия ${revision-1} → ${revision} · штрихов ${before.length} → ${strokes.length}`:
      `Локальная ревизия ${revision} · штрихов ${strokes.length}`});
    el.createDiv({cls:'ga-meta',text:`${points.toLocaleString('ru')} / 150 000 точек · ${(bytes/1024).toFixed(1)} КиБ · только рукопись под чертой`});
    const paper=el.createDiv({cls:'ga-paper'});renderInk(paper,strokes);
    const status=el.createDiv({cls:'ga-meta',text:changed?`Будет заменён весь блок в локальном файле: ${out}`:'Сохранённый лист совпадает с локальным founders.json.'});
    const actions=el.createDiv({cls:'ga-actions'});
    actions.createEl('button',{text:'Закрыть'}).onclick=()=>this.close();
    const verify=()=>{
      if(this.closed||!saved())throw Error('Лист изменился. Повтори проверку перед публикацией.');
    };
    const publish=actions.createEl('button',{cls:'mod-cta',text:'Опубликовать…'});
    publish.onclick=()=>{
      if(publish.disabled||this.closed)return;
      this.publish({review,repo,verify,actions,status}).catch(error=>{if(!this.closed)this.fail(error);});
    };
    if(!changed)return;
    const compare=actions.createEl('button',{text:'Показать прежний'});
    const commit=actions.createEl('button',{text:'Только экспорт'});
    actions.appendChild(publish);
    let old=false;
    compare.onclick=()=>{
      old=!old;renderInk(paper,old?before:strokes);commit.disabled=publish.disabled=old;
      compare.setText(old?'Показать новый':'Показать прежний');
      this.titleEl.setText(old?'Зал славы · прежний снимок':'Зал славы · новый снимок');
    };
    commit.onclick=()=>{
      if(old||this.closed||commit.disabled)return;
      commit.disabled=true;
      try{
        if(!saved())throw Error('Лист изменился. Повтори проверку перед экспортом.');
        review.write();
        compare.remove();commit.remove();this.titleEl.setText('Зал славы · экспорт готов');
        status.setText(`Ревизия ${revision} записана в ${out}. Можно опубликовать её сейчас или позже.`);
      }catch(error){this.fail(error);}
    };
  }
  async publish({review,repo,verify,actions,status}){
    const {revision}=review.summary;
    verify();review.verify();
    actions.empty();actions.createEl('button',{text:'Закрыть'}).onclick=()=>this.close();
    status.setText('Сверяю снимок с GitHub → DM-13-Prod/Graphite-Resources · main…');
    const plan=await planPublication(repo,review);
    if(this.closed)return;
    verify();review.verify();
    if(plan.published)return this.delivery(plan.feed,plan.head,status,actions);
    this.titleEl.setText(`Опубликовать ревизию ${revision}?`);
    status.setText(`${plan.retry?'Повторная отправка готового коммита':'Публичный коммит'} в DM-13-Prod/Graphite-Resources → main: ${plan.files.join(', ')}.`);
    if(plan.first){
      const help=this.contentEl.createDiv({cls:'ga-meta',text:'Один раз в Cloudflare Pages задай команду сборки '});
      help.createEl('code',{text:'node generator/build-pages.mjs'});
      help.createEl('span',{text:' · каталог public · ветка main.'});
    }
    const send=actions.createEl('button',{cls:'mod-cta',text:plan.retry?'Повторить отправку':'Подтвердить публикацию'});
    send.onclick=async()=>{
      if(send.disabled||this.closed||this.plugin.sending)return;
      send.disabled=true;this.plugin.sending=true;
      try{
        status.setText('Проверяю состояние main…');
        const head=await plan.send(verify,text=>status.setText(text));
        if(this.closed){new Notice(`Зал славы · ревизия ${revision} отправлена в GitHub.`);return;}
        send.remove();await this.delivery(plan.feed,head,status,actions);
      }catch(error){if(!this.closed)this.fail(error);else new Notice(message(error));}
      finally{this.plugin.sending=false;}
    };
  }
  async delivery(feed,head,status,actions){
    this.titleEl.setText(`GitHub · ревизия ${feed.revision} в main`);
    const prefix=`GitHub ${head.slice(0,7)} · `;
    const check=async()=>{
      for(let i=1;i<=9&&!this.closed;i++){
        status.setText(`${prefix}проверяю Cloudflare Pages (${i}/9)…`);
        this.controller=new AbortController();
        const timer=setTimeout(()=>this.controller.abort(),7000);
        try{
          if(await checkPages(feed,this.controller.signal)){
            if(!this.closed){
              this.titleEl.setText(`Опубликовано · ревизия ${feed.revision}`);
              status.setText(`${prefix}снимок на Cloudflare совпадает. При разрешённом доступе к сети Graphite проверяет Зал славы при запуске и каждые 24 часа.`);
            }
            return;
          }
        }catch{/* Pages may be deploying or temporarily unreachable. */}
        finally{clearTimeout(timer);}
        if(i<9&&!this.closed)await new Promise(done=>{this.resume=done;this.delay=setTimeout(done,6500);});
      }
      if(this.closed)return;
      status.setText(`${prefix}Cloudflare пока не подтверждён. Проверь сборку Pages или повтори проверку позже. Новый коммит не нужен.`);
      const again=actions.createEl('button',{text:'Проверить Cloudflare'});
      again.onclick=()=>{again.remove();void check();};
    };
    await check();
  }
  onClose(){
    this.closed=true;this.controller?.abort();clearTimeout(this.delay);this.resume?.();
    this.contentEl.empty();if(this.plugin.preview===this)this.plugin.preview=null;
  }
}

module.exports=class FoundersAuthor extends Plugin {
  onload(){
    const jump=()=>this.jump().catch(e=>new Notice(message(e)));
    this.addCommand({id:'open-list',name:'Перейти к списку',callback:jump});
    this.addRibbonIcon('list-ordered','Зал славы · перейти к списку',jump);
    const preview=()=>{
      if(this.sending)return new Notice('Дождись завершения отправки.');
      const v=this.app.workspace.activeLeaf?.view;
      if(!authorReady(v))return new Notice('Открой редактируемый лист Founders.graphite.');
      this.preview?.close();this.preview=new Preview(this,v);this.preview.open();
    };
    this.addCommand({id:'review',name:'Проверить и опубликовать',callback:preview});
    this.addRibbonIcon('file-output','Зал славы · проверить и опубликовать',preview);
  }
  async jump(){
    const {vault,workspace}=this.app,file=vault.getAbstractFileByPath(authorName);
    if(!file)throw Error('В корне хранилища нет Founders.graphite.');
    let leaf=workspace.getLeavesOfType('graphite-canvas').find(l=>l.view.file===file&&!l.view.session?.readOnly);
    if(!leaf){leaf=workspace.getLeaf('tab');await leaf.openFile(file);}
    await workspace.revealLeaf(leaf);
    const v=leaf.view;
    if(!authorReady(v))throw Error('Дождись открытия авторского листа в Graphite и повтори переход.');
    if(v.drawing||v.toolHost?.busy||v.storageBusy)throw Error('Сначала заверши редактирование.');
    const y=dividerY(v.engine.document.content.find(RULE));
    if(y==null)throw Error('Не найден разделитель перед Залом славы.');
    v.stopSmoothNavigation();v.stopPanInertia();
    const box=v.flashcards.viewport(),scroll=v.scrollEl;
    const left=scroll.scrollLeft-v.cameraOffset.x+(v.surfaceWidth-box.minX-box.maxX)*v.zoom/2;
    const top=scroll.scrollTop-v.cameraOffset.y+(y-box.minY)*v.zoom-32;
    v.setCameraScroll(left,top);scroll.focus({preventScroll:true});
  }
  onunload(){this.preview?.close();}
};
