const {tr}=require('../../engine/i18n');
const {playMenuPageTransition}=require('../menu-motion');

// An open notebook, from the first light of day to the last stroke at night.
function notebook(parent){
  const make=tag=>parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg',tag);
  const svg=make('svg');
  svg.setAttribute('viewBox','0 0 420 180');svg.setAttribute('class','graphite-welcome-art');svg.setAttribute('aria-hidden','true');
  const draw=(cls,d)=>{
    const path=make('path');path.setAttribute('class',cls);path.setAttribute('d',d);svg.appendChild(path);return path;
  };
  draw('sky','M59 94Q96 77 123 94M135 41Q197 -9 279 39M302 80Q326 60 362 75');
  draw('sun','M101 56a15 15 0 1 0 30 0 15 15 0 1 0-30 0M116 28v6M96 36l5 5M88 56h6M95 75l5-5M137 36l-5 5M144 56h-6');
  draw('moon','M278 24a17 17 0 1 0 18 24 19 19 0 0 1-18-24Z');
  draw('spark','M204 23q1 14 13 15-12 2-13 16-2-14-14-16 12-1 14-15ZM69 57v11M64 62h10M354 94v16M346 102h16M248 52v8M244 56h8');
  draw('cover','M105 89 91 153Q149 145 202 164Q250 147 313 155L301 88Q246 81 202 100Q164 82 105 89Z');
  draw('paper','M111 80Q159 74 202 91Q243 72 295 80L306 146Q252 139 202 158Q157 139 98 145ZM202 91V158');
  draw('rules','M126 98q32-1 58 9M123 111q29-1 52 7M120 124q17-1 33 3M221 101q16-6 32-7');
  draw('trail','M27 132C70 97 73 150 59 144C45 138 67 120 88 126M318 136q38 16 75-14');
  draw('ink','M218 133C234 129 252 103 239 108C226 113 218 146 239 129Q257 113 250 126C245 136 265 116 269 120').setAttribute('pathLength','1');
  draw('pen','M269 120l7-18 53-64q5-5 12 1 7 5 3 11l-54 64-21 6ZM276 102l14 12M322 47l15 12M314 56l15 12M270 119l9-4-5-4Z');
  draw('glint','M303 82l10-12');
  parent.appendChild(svg);
}

function showWelcome(h){
  const welcome=h.welcome=h.el('div',h.contentEl,'graphite-setup-welcome');
  h.contentEl.prepend(welcome);
  notebook(welcome);
  h.title=h.el('h2',welcome,'',tr('Приветствуем в Graphite!','Welcome to Graphite!'));h.title.tabIndex=-1;
  const copy=h.el('div',welcome,'graphite-welcome-copy');
  h.el('p',copy,'',tr('Впереди — уютные вечера за конспектами, утренние заметки и неожиданные открытия в середине дня.',
    'Here’s to cozy evenings with your notebooks, early morning notes, and unexpected discoveries in the middle of the day.'));
  const invitation=h.el('p',copy,'',tr('А пока уделите нам минуту. Настроим всё так, чтобы Graphite работал на вас, а не вы на него',
    'Before we begin, give us a minute to set things up so Graphite works for you, not the other way around'));
  h.el('span',invitation,'graphite-welcome-wink','\u00a0;;)');
  const actions=h.el('div',welcome,'graphite-welcome-actions');
  h.start=h.button(actions,tr('Начать настройку','Start setup'),()=>h.navigate(0),'graphite-setup-primary');
  h.setIcon(h.el('span',h.start),'arrow-right');
  actions.appendChild(h.recommendGroup);
  if(h.draft.replay){
    const cancel=h.button(welcome,'',()=>h.escape(),'graphite-welcome-close is-quiet');
    cancel.setAttribute('aria-label',tr('Отменить настройку','Cancel setup'));h.setIcon(cancel,'x');
  }
}

// Both layouts occupy the same grid cell. Keep the frame still while the
// notebook lifts away and the header, controls and actions arrive in sequence.
function playWelcomeTransition(h,previous){
  const old=previous.element;
  h.containerEl.appendChild(old);previous.restoreScroll();
  // A second tap must neither hit an incoming control nor blur its heading.
  const keepFocus=event=>event.preventDefault();
  h.containerEl.addEventListener('pointerdown',keepFocus);
  h.contentEl.classList.add('is-switching');
  const enter=(element,offset,translate)=>({element,keyframes:[
    {opacity:0,translate},{opacity:0,translate,offset,easing:'cubic-bezier(.2,.7,.2,1)'},
    {opacity:1,translate:'0 0'}
  ]});
  const effects=[{element:old,keyframes:[{opacity:1,easing:'ease-in-out'},{opacity:0,offset:.5},{opacity:0}]}];
  if(h.welcome)effects.push(enter(h.welcome,.32,'0 -14px'));
  else effects.push(
    {element:old.querySelector('.graphite-setup-welcome'),keyframes:[{translate:'0 0'},{translate:'0 -14px',offset:.5},{translate:'0 -14px'}]},
    enter(h.banner,.24,'0 10px'),enter(h.viewport,.36,'0 16px'),enter(h.footer,.44,'0 0')
  );
  playMenuPageTransition(h,h.viewport,effects,()=>{
    h.containerEl.removeEventListener('pointerdown',keepFocus);
    old.remove();h.contentEl.classList.remove('is-switching');
  },{duration:320,easing:'linear',fill:'both'});
}
module.exports={showWelcome,playWelcomeTransition};
