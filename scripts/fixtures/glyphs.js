const { path } = require('./contours');
const { digits, infinity } = require('../ink-negative-fixtures');
const vectors = require('../../engine/symbol-vectors.json').templates;
const glyph = (symbol, scale=1) => vectors.find(t => t.symbol===symbol).strokes
  .map(stroke => path(stroke.map(([x,y]) => [x*scale,y*scale])));

function loop(size, filled=false) {
  const ring = (count,r,step) => Array.from({length:count}, (_,i) =>
    [size/2*(1+r*Math.cos(i*step)),size/2*(1+r*Math.sin(i*step))]);
  const outline = ring(49,1,Math.PI/24);
  return filled ? outline.concat(ring(32,.75,Math.PI/8)) : outline;
}

function brace(i,height,width,right) {
  const points=glyph(right ? '}' : '{')[0].map(([x,y]) => [x*width/50,y*height/100]);
  return {id:`brace-${i}`,symbol:right ? '}' : '{',origin:[100+150*(i%6),100+520*Math.floor(i/6)],points};
}
const braces = {
  samples: ['{','}'].map(symbol => ({symbol,strokes:glyph(symbol,.75)})),
  examples: Array.from({length:16},(_,i) => brace(i,70+2*i,30+i%7,i%2))
};
const tallBraces = Array.from({length:7},(_,i) => brace(16+i,240+i*30,48+i*2,true));

const calibration = {
  '⇒': [[[0,18],[42,18]],[[0,34],[42,34]],[[33,4],[54,26]],[[54,26],[33,48]]].map(v=>path(v)),
  '#':glyph('#',.65), '∑':glyph('∑',.8), '!':glyph('!',.7), '•':[loop(28,true)], '∞':infinity
};
const variants = [
  {id:'asterisk',symbol:'*',strokes:[path([[31,71],[38,4],[52,67],[22,33],[56,25]])]},
  {id:'root',symbol:'√',strokes:[path([[0,42],[12,38],[24,66],[34,0],[77,0]])]},
  {id:'infinity',symbol:'∞',strokes:infinity}
];

// Distinct raw events and matcher paths let tests check restoration of timing,
// pressure, identity and pen lifts as well as the resulting glyph.
function sample(id,label,strokes,negative=false) {
  const source={canvas:{mode:'free-dots',cellSize:16,width:1200,height:1600},
    strokes:strokes.map((stroke,index) => ({id:`${id}-${index}`,startedAt:1000+500*index,createdAt:1400+500*index,
      points:stroke.map(([x,y],j) => ({x:240+x,y:180+y,t:j*3,pressure:.35+(j%7)*.04}))}))};
  return {id,label,strokes,negative,source,cellSize:16};
}
const checkbox = [path([[0,0],[16,1],[17,34],[0,33],[0,0]])];
const templates = [
  sample('left-brace','{',glyph('{',.85)), sample('integral','∫',glyph('∫',.85)),
  sample('not-equal','≠',glyph('≠',.65)), sample('narrow-box','□',checkbox),
  ...[12,20,23].flatMap(size => [sample(`ring-${size}`,'◦',[loop(size)]),sample(`dot-${size}`,'•',[loop(size,true)])]),
  ...['0','2','3'].map(n=>sample('digit-'+n,n,digits[n],true)),
  sample('letter-zh','ж',[[[0,0],[15,16],[0,32]],[[15,0],[15,32]],[[30,0],[15,16],[30,32]]],true),
  sample('letter-i','i',[[[0,12],[1,35]],[[0,0],[1,1]]],true),
  sample('incomplete','angle',[[[0,0],[58,2],[47,-8]]],true)
];
const test = [
  sample('short-arrow','→',[[[0,25],[40,35]],[[28,0],[40,25],[28,50]]]),
  sample('small-ring','◦',[loop(15)]),sample('open-box','□',[path([[0,0],[22,1],[23,24],[0,23],[0,0]])]),
  sample('loop-word','o',[[...loop(30),[38,15],[42,1],[46,28]]],true),
  sample('joined-word','a',[[...loop(27),[29,0],[30,31],[38,27]]],true),
  sample('letter-s','s',[path([[18,2],[6,0],[0,8],[17,18],[15,29],[3,30],[0,25]])],true)
];
module.exports = { braces, tallBraces, calibration, variants, templates, test };
