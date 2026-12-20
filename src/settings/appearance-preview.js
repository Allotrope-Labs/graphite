const { tr } = require("../../engine/i18n");
const { PenSmoothing } = require("../pen-smoothing");
const { strokePathData } = require("../stroke-path");
const { themeCSS } = require("../colors/theme-palette");

const NS="http://www.w3.org/2000/svg";
// One fixed cursive "ink" sample. Settings change its rendering, never its
// source coordinates; timestamps and the input filter match real pen contacts.
const WORD=[
  [[28,91],[39,86],[48,56],[44,87],[48,100],[58,92],[67,57],[63,89],[71,60],[84,54],[88,64],[81,93],[88,100],[101,88],[118,29],[124,24],[123,42],[102,99],[115,75],[130,65],[119,82],[123,99],[139,88],[152,80],[162,87],[156,100],[143,99],[140,91]],
  [[50,39],[51,37],[53,38]]
];
const STROKES=[
  Array.from({length:81},(_,i)=>[22+i*2.2,42+Math.sin(i/6)*13]),
  Array.from({length:81},(_,i)=>[22+i*2.2,92+Math.sin(i/4)*7])
];
function samples(path) {
  const result=[];
  for(let i=0;i<path.length-1;i++){
    const [x,y]=path[i],[nx,ny]=path[i+1],count=Math.max(1,Math.ceil(Math.hypot(nx-x,ny-y)/2));
    for(let j=0;j<count;j++){const t=j/count,n=result.length;result.push({x:x+(nx-x)*t+Math.sin(n*2.1)*.65,y:y+(ny-y)*t+Math.cos(n*1.7)*.65,t:n*8});}
  }
  const [x,y]=path.at(-1);result.push({x,y,t:result.length*8});return result;
}
const WORD_SAMPLES=WORD.map(samples),STROKE_SAMPLES=STROKES.map(samples);
class AppearanceInkPreview {
  constructor(modal,parent,kind) {
    this.modal=modal;this.kind=kind;
    const el=this.element=modal.el("div",parent,"graphite-settings-ink-preview");
    const svg=this.svg=modal.ownerDoc.createElementNS(NS,"svg");svg.setAttribute("viewBox","0 0 220 144");svg.setAttribute("role","img");
    svg.setAttribute("aria-label",kind==="base-ink"?tr("Пример базовых штрихов", "Sample strokes in your default ink"):kind==="quick-highlight"?tr("Рукописное слово ink: быстрое выделение", "The handwritten word “ink” with Quick highlight applied"):tr("Рукописное слово ink: акцентная ручка", "The word “ink” written with the accent pen"));el.appendChild(svg);
    this.paths=(kind==="base-ink"?STROKE_SAMPLES:WORD_SAMPLES).map(()=>{const path=modal.ownerDoc.createElementNS(NS,"path");for(const [name,value]of Object.entries({fill:"none","stroke-linecap":"round","stroke-linejoin":"round"}))path.setAttribute(name,value);svg.appendChild(path);return path;});
  }
  update(settings) {
    const {appearance:a,penDefaults:pen}=settings,highlight=this.kind==="quick-highlight";
    const color=highlight?a.quickHighlight.color:this.kind==="accent-ink"?a.accentInk:a.baseInk;
    const width=pen.width*(highlight?1+a.quickHighlight.increase/100:1);
    const css=themeCSS(this.modal.contentEl,color)||"var(--text-normal)";
    if(this.color!==css){this.color=css;this.svg.style.color=css;}
    if(this.smoothing!==pen.smoothing){
      this.smoothing=pen.smoothing;
      this.svg.setAttribute("data-smoothing",String(pen.smoothing));
      const source=this.kind==="base-ink"?STROKE_SAMPLES:WORD_SAMPLES;
      source.forEach((points,i)=>{const filter=new PenSmoothing(pen.smoothing);this.paths[i].setAttribute("d",strokePathData(points.map(p=>filter.update(p)).filter(Boolean),true));});
    }
    if(this.width!==width){this.width=width;this.svg.setAttribute("data-width",String(width));for(const path of this.paths){path.setAttribute("stroke","currentColor");path.setAttribute("stroke-width",String(width));}}
  }
  destroy(){this.element.remove();}
}
module.exports={AppearanceInkPreview};
