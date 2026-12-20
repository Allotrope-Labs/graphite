const { tr } = require("../../engine/i18n");
const {SetupHost}=require('../settings/setup-host');
const onboarding=require('./pages');
const {playMenuPageTransition,finishMenuPageTransition,playMenuEntrance,finishMenuEntrance}=require('../menu-motion');

function illustration(parent,d,cls) {
  const doc=parent.ownerDocument,make=tag=>doc.createElementNS('http://www.w3.org/2000/svg',tag);
  const svg=make('svg');svg.setAttribute('class',cls);svg.setAttribute('viewBox','0 0 120 76');svg.setAttribute('aria-hidden','true');
  const parts=d.split(/(?=M)/);
  parts.forEach((part,i)=>{const path=make('path');path.setAttribute('d',part);path.setAttribute('pathLength','1');
    path.setAttribute('stroke-width',d===onboarding.pages[2][3]?1+2*i:2.5);svg.appendChild(path);});
  parent.appendChild(svg);return svg;
}

class SetupScreen extends SetupHost {
  constructor(view,coordinator,owner){
    super(view,coordinator.ui,coordinator);
    view.contentEl.classList.add('has-graphite-setup');
    this.contentEl.setAttribute('aria-label',tr("Первая настройка Graphite", "Welcome to Graphite"));
    if(!owner){
      this.contentEl.classList.add('is-waiting');this.el('h3',this.contentEl,'',tr("Первая настройка Graphite", "Welcome to Graphite"));
      this.button(this.contentEl,tr("Продолжить настройку", "Continue setup"),()=>coordinator.transfer(view),'graphite-setup-primary');return;
    }
    const banner=this.banner=this.el('header',this.contentEl,'graphite-splash-banner graphite-setup-banner');
    const line=this.el('div',banner,'graphite-setup-line');
    this.el('strong',line,'',`Graphite · ${view.file.basename||view.file.name||view.file.path}`);
    const button=(parent,label,activate,cls)=>this.button(parent,label,activate,cls,this.persistent);
    this.recommend=button(line,tr("Продолжить с рекомендациями", "Finish with recommended settings"),()=>this.finish(true),'graphite-recommend');
    const icon=this.el('span',this.recommend);this.setIcon(icon,'list-checks');this.recommend.prepend(icon);
    this.setIcon(this.el('span',this.recommend),'arrow-right');
    this.recommend.title=tr("Сохраним ваши изменения и подберём остальные настройки.", "We’ll keep your choices and take care of the rest.")+(!this.draft.replay&&this.plugin.isWindowsNativeAvailable()?tr(" Если вы не выбрали источник давления, включится Windows Native.", " If you haven’t picked a pressure source, we’ll use Windows Native."):'');
    const hero=this.el('div',banner,'graphite-setup-hero');
    // All titles contribute to the same track, including when large fonts wrap.
    this.slides=onboarding.pages.map(([title,caption,,path])=>{
      const slide=this.el('div',hero,'graphite-setup-slide');
      const copy=this.el('div',slide,'graphite-setup-copy');
      const heading=this.el('h2',copy,'',title);heading.tabIndex=-1;
      this.el('p',copy,'graphite-setup-caption',caption);
      const art=illustration(slide,path,'graphite-setup-art');
      return {slide,heading,copy,art};
    });
    const progress=this.el('nav',banner,'graphite-setup-progress');progress.setAttribute('aria-label',tr("Шаги настройки", "Setup steps"));
    this.dots=onboarding.pages.map(([title],i)=>{const dot=button(progress,'',()=>this.navigate(i));dot.setAttribute('aria-label',`${i+1}. ${title}`);return dot;});
    this.stepText=this.el('span',progress);this.stepText.setAttribute('aria-live','polite');
    this.viewport=this.el('div',this.contentEl,'graphite-setup-viewport');
    this.local=this.el('div',this.contentEl,'graphite-setup-status');
    this.message=this.el('div',this.contentEl,'graphite-setup-status');this.message.setAttribute('role','alert');
    const footer=this.el('footer',this.contentEl,'graphite-setup-actions');
    this.back=button(footer,tr("Назад", "Back"),()=>this.draft.step?this.navigate(this.draft.step-1):this.escape());
    this.reset=this.resetButton(footer,tr("Вернуть заводские значения на всех пяти шагах? Изменения применятся только после завершения настройки.", "Reset all five steps to their defaults? Your changes will take effect when you finish setup."),()=>{
      this.draft.reset(this.plugin.isWindowsNativeAvailable());this.coordinator.persist();this.render();
      this.announce(tr("Параметры мастера сброшены.", "Setup is back to its defaults."));
    },this.persistent);
    this.next=button(footer,tr("Далее", "Next"),()=>this.retry!=null?this.finish(this.retry):this.draft.step===4?this.finish(false):this.navigate(this.draft.step+1),'graphite-setup-primary');
    this.render();playMenuEntrance(this,this.contentEl);
  }
  warnLocal(){if(this.local)this.local.textContent=tr("Черновик доступен только до перезапуска Obsidian.", "This draft will be lost when you restart Obsidian.");}
  busy(value){
    this.contentEl.inert=value;this.contentEl.setAttribute('aria-busy',String(value));
    if(value && this.next){this.settle();this.next.textContent=tr("Сохраняем…", "Saving…");}
  }
  escape(){this.coordinator.cancel(this.view);}
  valid(){
    for(const entry of this.controls.values())if(entry.editing){
      if(entry.number?.getAttribute('aria-invalid')==='true'){this.announce(tr("Проверьте числовое значение.", "Check the number you entered."));entry.number.focus();return false;}
      entry.number?.blur();if(entry.editing)return false;
    }
    return !this.closed && !this.resetDialog && !this.coordinator.commitPromise && !this.overlays.active;
  }
  finish(recommended){if(this.valid())return this.coordinator.finish(this.view,recommended);}
  navigate(step){
    if(this.draft.step===step || !onboarding.pages[step] || !this.valid())return;
    const direction=Math.sign(step-this.draft.step);
    this.draft.step=step;this.draft.visited=Math.max(step,this.draft.visited);this.coordinator.persist();this.render(direction);
  }
  render(direction){
    this.settle();
    this.clearPage();this.page?.remove();this.retry=null;this.announce('');
    const {step,visited,replay}=this.draft,[,,build]=onboarding.pages[step];
    const current=this.current=this.slides[step];
    this.title=current.heading;
    for(const slide of this.slides){
      slide.slide.setAttribute('aria-hidden',String(slide!==current));
      slide.slide.classList.toggle('is-active',slide===current);
    }
    this.stepText.textContent=tr("Шаг {0} из 5", "Step {0} of 5", step+1);
    this.dots.forEach((dot,i)=>{dot.disabled=i>visited;dot.setAttribute('aria-current',i===step?'step':'false');dot.classList.toggle('is-past',i<step);});
    this.back.disabled=!step&&!replay;this.back.textContent=!step&&replay?tr("Отменить", "Cancel"):tr("Назад", "Back");
    this.next.textContent=step===4?tr("Погнали!", "Let’s go!"):tr("Далее", "Next");
    this.page=this.el('div',this.viewport,'graphite-setup-page');this.page.dataset.step=String(step);
    build(this);this.refresh();
    if(direction || this.plugin.app.workspace.activeLeaf===this.view.leaf)this.title.focus({preventScroll:true});
    this.contentEl.scrollTop=0;
    // Retire the previous step before animating. Never put an outgoing clone
    // of its text, preview menus or form fields over the new controls.
    if(direction){
      playMenuPageTransition(this,this.viewport,[
        ...[current.copy,this.page].map(element=>({element,keyframes:[{opacity:0,translate:`${direction*12}px 0`},{opacity:1,translate:'0 0'}]})),
        {element:current.art,keyframes:[{opacity:0,translate:`${direction*16}px 0`,rotate:`${direction*4}deg`},{opacity:1,translate:'0 0',rotate:'0deg'}]}
      ],()=>{});
    }
  }
  settle(){
    finishMenuEntrance(this.contentEl);finishMenuPageTransition(this.viewport);
    this.controls.get('menuSide')?.component.finish();
  }
  failure(error,recommended){
    this.stopFlourish?.();this.refresh();this.retry=recommended;this.next.textContent=tr("Повторить", "Try again");
    this.announce(error.code==='SETTINGS_CONFLICT'?tr("Настройки изменились извне. Проверьте выбор и подтвердите повторно.", "Your settings changed elsewhere. Review your choices and confirm again."):tr("Не удалось сохранить настройки. Ваши изменения остались в черновике.", "Couldn’t save your settings. Your choices are still here in the draft."));
  }
  flourish(){
    if(this.closed)return;
    // leave() hid the card. Keep the wizard's backdrop for the entire flourish.
    const stage=this.el('div',this.containerEl,'graphite-setup-success');
    stage.setAttribute('role','status');
    const art=illustration(stage,'M7 50C25 49 54 7 44 14C26 24 11 73 41 46Q58 29 50 46C38 69 83 8 68 37S88 37 95 40Q105 44 111 33M21 64Q63 51 99 56M94 14v10M101 26l8-6M84 17l4 7','graphite-setup-sign');
    this.el('h2',stage,'',tr("Всё готово!", "You’re all set!"));
    this.contentEl.setAttribute('aria-busy','false');
    const animations=this.motionQuery.matches || !art.animate?[]:[...art.children].map((part,i)=>
      part.animate([{strokeDashoffset:1},{strokeDashoffset:0}],{duration:i?170:490,
        delay:i===0?50:i===1?490:580+22*(i-2),easing:'ease-out',fill:'both'}));
    if(animations.length)animations.push(stage.animate([{opacity:0,translate:'0 6px'},{opacity:1,translate:'0 0'}],{duration:160,easing:'ease-out'}));
    return new Promise(resolve=>{
      const stopDrawing=()=>{for(const animation of animations)animation.cancel();};
      const finish=this.stopFlourish=()=>{
        this.ownerWin.clearTimeout(timer);this.motionQuery.removeEventListener('change',stopDrawing);
        stopDrawing();this.stopFlourish=null;resolve();
      };
      const timer=this.ownerWin.setTimeout(finish,1400);this.motionQuery.addEventListener('change',stopDrawing);
    });
  }
  leave(){
    this.settleOverlays();
    return new Promise(resolve=>playMenuPageTransition(this,this.contentEl,[
      {element:this.contentEl,keyframes:[{opacity:1,translate:'0 0'},{opacity:0,translate:'0 -14px'}]}
    ],()=>{this.contentEl.hidden=true;resolve();}));
  }
  destroy(){this.stopFlourish?.();super.destroy();this.view.contentEl.classList.remove('has-graphite-setup');}
}
module.exports={mountScreen:(...args)=>new SetupScreen(...args)};
