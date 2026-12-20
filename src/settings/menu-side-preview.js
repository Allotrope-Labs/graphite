const {segmented}=require('./option-picker');
const {createAlternativeIndicator}=require('../alternative-menu');
const {ContextMenu}=require('../context-menu');
const {playMenuPageTransition,finishMenuPageTransition}=require('../menu-motion');

function menuSideControl(host,panel,controls,d,onChange) {
  const options=Object.entries(d.options).map(([value,label])=>({value,label}));
  const control=segmented(controls,{label:d.label,options,value:host.store.value.menuSide,onChange});
  const preview=host.el('div',panel,'graphite-side-preview');
  preview.setAttribute('role','img');
  const scene=host.el('div',preview,'graphite-side-scene');
  scene.inert=true;scene.setAttribute('aria-hidden','true');
  const sample=host.el('div',scene,'graphite-side-sample');
  const svg=tag=>host.ownerDoc.createElementNS('http://www.w3.org/2000/svg',tag);
  const ink=svg('svg'),path=svg('path');
  ink.setAttribute('viewBox','-3 0 134 74');
  path.setAttribute('d','M0 53 Q16 73 37 36 C74 -22 50 90 82 50 S99 63 128 33');
  ink.appendChild(path);sample.appendChild(ink);
  const anchor=host.el('div',sample,'graphite-alternative-anchor is-visible is-open');
  anchor.appendChild(createAlternativeIndicator(host.ownerDoc));

  // Reuse the canvas presentation without a live editor, input scope or resize listeners.
  function menu(title,items) {
    const menu=new ContextMenu({svg:ink,setMenuIcon:host.setIcon},{label:title,mount:scene,preview:true});
    menu.setPage('root',{title,groups:[{items}]});
    return menu;
  }
  const root=menu('Штрих',[
    {action:'color',label:'Цвет',icon:'palette',next:true},
    {action:'links',label:'Связи',icon:'link',next:true}
  ]);
  const child=menu('Цвет',[
    {action:'blue',label:'Синий',color:'var(--color-blue)'},
    {action:'green',label:'Зелёный',color:'var(--color-green)'}
  ]);
  const {setValue,destroy}=control;
  let previous;
  control.finish=()=>finishMenuPageTransition(preview);
  control.setValue=value=>{
    setValue(value);
    if(previous===value)return control;
    control.finish();
    const left=value==='left';
    preview.setAttribute('aria-label',`Индикатор и вложенные меню ${left?'слева':'справа'} от штриха`);
    scene.classList.toggle('graphite-menu-left',left);
    if(previous){
      host.settle?.();
      playMenuPageTransition(host,preview,[{element:scene,keyframes:[
        {opacity:0,translate:`${left?12:-12}px 0`},{opacity:1,translate:'0 0'}
      ]}],()=>{});
    }
    previous=value;return control;
  };
  control.destroy=()=>{
    finishMenuPageTransition(preview);root.destroy();child.destroy();preview.remove();destroy();
  };
  return control;
}
module.exports={menuSideControl};
