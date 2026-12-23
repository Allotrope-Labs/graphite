const {tr} = require('../../engine/i18n');
const {progress} = require('../content/funding');
const {widgetDocument} = require('./tutorial-asset');
const splash = require('../splash/catalog');

// Persistent ink anchors in the published Welcome drawing, independent of its
// name, vault path, camera and trailing blank paper. Never edit the drawing.
const ANCHORS = [
  ['node_mxyjvzhn_8gr_o8b1on','stroke_mxyjvzhk_8gq_9qc2z7'],
  ['node_mxyjxzn6_8hv_g1uno2','stroke_mxyjxzmy_8hu_uxzxzg'],
  ['node_mxyk2p2t_8zg_wy05b1','stroke_mxyk2p2l_8zf_j2txfi']
];
function slot(doc) {
  if (!widgetDocument(doc)) return null;
  const [top,title,bottom] = ANCHORS.map(([id,stroke]) => {
    const node = doc.getNode?.(id);
    return node?.strokes.some(s => s.id === stroke) ? node.bbox : null;
  });
  if (!top || !title || !bottom || title.minY < top.maxY) return null;
  // The heading spans both columns. The following section (founders) starts
  // below the lower rule. Leave the right half of the writing area free.
  const width = (doc.canvas.widthPx - doc.canvas.marginPx) / 2;
  const available = bottom.minY - title.maxY;
  const scale = Math.min(1, (available - 24) / 320, (width - 24) / 270);
  if (!(scale >= .5) || top.minX > 12 || bottom.minX > 12 || Math.min(top.maxX,bottom.maxX) < width) return null;
  const y=title.maxY+(available-320*scale)/2;
  return {top:y,bottom:y+320*scale,transform:`translate(${(width-270*scale)/2} ${y}) scale(${scale})`};
}
function placement(doc){return slot(doc)?.transform??null;}

// Pen lettering traced from the widget sketch. Paths keep the same handwriting
// at every zoom, including machines without a handwriting font installed.
const lettering = [
  'M14 1 5 35M21 1 14 30M23 14Q11 14 0 16M21 21 0 24M47 4C38 -1 26 13 29 23Q33 34 43 25M58 19C52 14 48 29 54 26Q57 24 56 19M63 14 61 27Q66 12 69 18M69 25C81 20 78 11 73 18Q67 30 77 28',
  'M19 4 13 29M26 5 18 29M26 13 0 16M24 21 4 21M25 30 35 3Q35 19 38 25M41 18 27 16M44 13 40 25Q47 6 46 25M58 19C52 14 48 30 52 27Q56 23 59 5Q53 28 59 27M67 14 64 28Q70 11 72 16M81 18C75 11 74 31 79 24Q82 20 81 18M85 30 87 19M89 14 89 13M97 20C93 11 88 32 93 30Q99 25 102 -1Q96 29 102 29',
  'M15 9 9 31M25 8 18 30M30 16 0 15M26 23 1 21M36 16Q32 33 39 26M39 9 40 8M51 0 45 32M49 5C67 -6 63 13 48 16M71 18C63 10 57 36 66 28L71 18Q69 29 73 28M84 18C78 13 72 31 79 29Q85 27 88 1Q82 30 88 29',
  'M16 0 5 26M23 0 12 26M27 9 2 6M25 17 0 15M51 6C46 -11 26 18 34 31Q41 37 45 22L40 22M57 15 53 30Q60 10 62 19M75 20C71 12 62 33 71 30L76 22Q74 33 80 31M92 14 85 37Q91 8 96 18Q97 23 90 24M105 5 100 28Q108 10 109 26M116 20C132 10 118 3 116 21Q116 28 123 24M133 10 129 30Q141 3 138 26M145 22C165 17 153 6 149 19Q146 30 156 25',
  'M19 0 7 31M29 0 16 30M32 14 2 14M28 27 0 23M56 7C47 0 36 26 44 31Q49 33 54 27M69 16C63 13 56 30 64 28L69 19Q65 30 71 28M80 12 77 29Q85 8 86 17M92 22Q104 9 100 5Q93 8 93 25C94 34 103 24 93 22M105 13Q101 26 111 15Q100 45 97 37Q98 31 117 19M127 10 121 24Q134 2 129 22M135 21Q146 14 140 15Q131 31 143 26'
];
const digits = {
  0:'M6 1C1 -1 -1 11 3 11C7 12 10 1 5 1',1:'M2 4 6 1 4 11',2:'M1 4C4 -2 11 1 4 7L1 11 7 10',
  3:'M2 2Q10 -1 4 5Q10 7 4 11Q2 12 1 10',4:'M5 1 1 7 8 7M7 3 5 11',5:'M8 1 3 1 2 6C10 3 7 14 1 10',
  6:'M7 1Q1 3 1 9C2 14 9 10 6 6Q4 5 1 8',7:'M2 1 8 1 2 11',8:'M4 6C-1 2 8 -2 7 3C6 6 0 6 1 10C4 14 10 9 4 6',
  9:'M7 3C5 -2 -1 5 3 6Q6 7 7 2Q6 9 2 11', '$':'M8 3C7 -1 0 3 3 5S9 8 5 10Q2 11 1 9M6 0 3 12',
  '/':'M7 0 1 12', '%':'M9 1 1 11M4 3C4 0 0 1 1 4Q3 6 4 3M10 9C11 6 6 7 7 10Q9 12 10 9',',':'M2 10 1 13','.':'M1 10 1 11'
};
function add(parent,tag,attrs) {
  const el = parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg',tag);
  for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v);
  parent.appendChild(el);
  return el;
}
const path = (parent,d,width,stroke='currentColor',transform='') => add(parent,'path',{d,stroke,'stroke-width':width,transform});
function number(parent,text,y,limit,size) {
  let x = 0;
  const group = add(parent,'g',{'aria-label':text});
  for (const char of text) {
    if (digits[char]) path(group,digits[char],1.6,'currentColor',`translate(${x} 0)`);
    x += char === '%' ? 12 : '., '.includes(char) ? 4 : 9;
  }
  group.setAttribute('transform',`translate(0 ${y}) scale(${Math.min(size,limit/x)} ${size}) translate(${-x/2} -6)`);
}
function badge(parent,i,x,y,w,tilt) {
  const g = add(parent,'g',{transform:`translate(${x} ${y}) rotate(${tilt})`});
  let strokes = '';
  for (let a = -w/2+1; a < w/2+13; a+=3.2) {
    const start = Math.max(-12, (a-w/2)*1.55-12), end = Math.min(12,(a+w/2)*1.55-12);
    const j = Math.sin(a*2.3);
    strokes += `M${a-(start+12)*.64} ${start+j}Q${a-(start+end+24)*.32+j} ${(start+end)/2} ${a-(end+12)*.64} ${end+j*1.4}`;
  }
  path(g,strokes,3.35);
  const [width,height] = [[77,35],[102,30],[88,31],[156,37],[143,38]][i];
  const s = Math.min(.53,(w-12)/width,18/height);
  path(g,lettering[i],3.35,'var(--funding-paper)',`scale(${s}) translate(${-width/2} ${-height/2})`);
}
function knot(parent,x,y,complete) {
  const g = add(parent,'g',{transform:`translate(${x} ${y})`});
  path(g,'M2 -10C-11 -12 -14 5 -5 9C6 14 15 0 8 -7Q5 -10 0 -10',1.8);
  path(g,'M-9 1 -2 -8 -7 6 3 -8 -3 8 7 -5 2 8 8 1',2.45,complete?'var(--funding-gold)':'var(--funding-muted)');
}
// Hard line breaks keep the note aligned with the diagram at every zoom.
const accent = text => ({text,attrs:{fill:'var(--funding-gold)'}});
const thanks = text => ({text,attrs:{fill:'var(--color-yellow, var(--funding-gold))','font-weight':700}});
const note = [
  ['Graphite is 100% free and', 'licensed under AGPL-3.0-only.'],
  [['To bring native ',accent('high-frequency')], [accent('pen performance'),' to mobile devices,'],
    'I need dedicated testing hardware', 'and focused dev-sprint time.'],
  [[{text:'Toss a coin',link:true},' and add a platform'], 'tag to your donation comment',
    ['to ',accent('help accelerate'),' the feature'], 'you care about.'],
  [thanks('Every contribution matters.'), thanks('Thank you for staying with us. ::)')]
];
function drawNote(parent) {
  const text = add(parent,'text',{class:'graphite-funding-note',fill:'currentColor',lang:'en'});
  let y = 20;
  for (const lines of note) {
    for (const line of lines) {
      const row = add(text,'tspan',{x:295,y});
      const parts = Array.isArray(line) ? line : [line];
      parts.forEach((part,i) => {
        const span = part.link === true ? add(row,'a',{
          href:splash.SPLASH_CATALOG.support.href,target:'_blank',rel:'noopener noreferrer',
          class:'graphite-funding-link','data-graphite-ui':'true',tabindex:0
        }) : add(row,'tspan',part.attrs || {});
        span.textContent = (part.text ?? part) + (i === parts.length-1 ? ' ' : '');
      });
      y += 23;
    }
    y += 9;
  }
}
function drawChart(parent,feed) {
  const rows = feed.tracks.map(progress), unlocked = rows.every(t => t.fraction === 1);
  const label = feed.tracks.map((t,i) => `${t.tag} ${rows[i].amount} (${rows[i].percent}%)`).join(' · ');
  parent.setAttribute('aria-label',label + ' · #Graphene & #Carbyne: ' + (unlocked ? tr('цели достигнуты','unlocked') : tr('нужны все три цели','all three goals required')));
  parent.replaceChildren();
  path(parent,'M47 195Q86 226 128 242M135 195Q134 217 135 238M223 195Q179 222 142 242M135 257Q137 283 134 294',1.6,unlocked?'var(--funding-gold)':'currentColor');
  rows.forEach(({fraction,percent,amount},i) => {
    const x = 47+88*i, g = add(parent,'g',{transform:`translate(${x} 0)`});
    badge(g,i,0,17,[65,79,66][i],[-3,1.3,-1.5][i]);
    number(g,amount,44,81,1);
    path(g,'M0 54C-23 53 -26 87 -3 91C22 95 26 53 -1 54',1.75);
    number(g,percent+'%',72,30,1.02);
    path(g,'M0 92Q-1 137 0 175',1.5);
    let blank = '', ink = '';
    for (let y=96; y<=170; y+=5) blank += `M-6 ${y+3}l12 -6`;
    const end = 94+fraction*78;
    for (let y=94; y<end; y+=4) {
      const r = 7+Math.sin(y*3.1+i)*1.4;
      ink += `M${-r} ${y}Q${r*2} ${y-1} ${r} ${Math.min(end,y+2)}L${-r} ${Math.min(end,y+4)}`;
    }
    path(g,blank,1.2,'var(--funding-muted)');
    if (ink) path(g,ink,2.6,'var(--funding-gold)');
    knot(g,0,185,fraction===1);
  });
  knot(parent,135,247,unlocked); badge(parent,3,205,247,100,-2);
  knot(parent,134,304,unlocked); badge(parent,4,201,302,94,1);
}
function draw(parent,feed) {
  drawChart(parent,feed);
  drawNote(parent);
}

class FundingWidget {
  constructor(layer,resource,virtual=false) { this.layer=layer; this.resource=resource; this.virtual=virtual; }
  sync(doc) {
    this.slot=slot(doc);
    if (!this.slot) return this.clear();
    this.paint(this.box,this.zoom);
  }
  paint(box,zoom=1) {
    this.box=box;this.zoom=zoom;
    if(!this.slot)return;
    const {top,bottom,transform}=this.slot;
    // Keep the lettering out of the zoomed SVG until the section approaches.
    // Reuse it across reversals, but never redraw detached paths on feed updates.
    const margin=256/zoom;
    if(this.virtual&&(!box||box.maxY<=box.minY||box.maxY+margin<top||box.minY-margin>bottom)){
      if(this.unsubscribe){this.unsubscribe();this.unsubscribe=null;this.group.remove();}
      return;
    }
    if (!this.group) {
      this.group = add(this.layer,'g',{class:'graphite-funding',role:'group',fill:'none','stroke-linecap':'round','stroke-linejoin':'round','pointer-events':'none'});
    }
    if(!this.unsubscribe){
      this.layer.prepend(this.group);
      this.unsubscribe = this.resource.subscribe(feed => {
        if(this.feed!==feed)draw(this.group,feed);
        this.feed=feed;
      });
    }
    if (this.group.getAttribute('transform') !== transform) this.group.setAttribute('transform',transform);
  }
  refreshLanguage() { if (this.unsubscribe) draw(this.group,this.resource.value); else this.feed=null; }
  clear() { this.unsubscribe?.(); this.unsubscribe=null; this.group?.remove(); this.group=this.feed=this.slot=null; }
}
module.exports = {FundingWidget,placement,draw,drawChart};
