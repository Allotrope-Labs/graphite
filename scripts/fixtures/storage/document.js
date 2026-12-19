// Deterministic, synthetic and independent of vault content or user settings.
const {GraphiteDocument}=require('../../../engine/document');
function documentFixture(count=4101){
  const tree=new GraphiteDocument().serializationData();
  const stroke=(id,n=5)=>({id,createdAt:10,points:Array.from({length:n},(_,i)=>({
    x:i/3-10,y:-i*.127+2,pressure:(i%101)/100,t:i/2,...(i%21===1?{move:true}:{})
  }))});
  const field=stroke('field');field.originIds=['before'];field.comment=true;
  const atypical=stroke('inline');atypical.points[0].move=false;atypical.points[0].custom=null;
  return {...tree,note:'Чернила 🌍',extension:{$points:[[999,0,1]]},wetStrokes:[stroke('wet',count),atypical],
    nodes:[{id:'n',strokes:[field,stroke('next')]}],
    strokeTags:[{id:'g',tags:['#sample'],strokeIds:['before','archived']}],
    fileLinks:[{id:'link',sourceStrokeIds:['archived'],targets:[{id:'t',linkText:'Example#Title'}]}],
    contentReserves:[{id:'reserve',ownerStrokeIds:['wet'],placement:{polygon:[{x:0,y:0},{x:20,y:0},{x:20,y:10},{x:0,y:10}]},
      wetStrokes:[stroke('archived')],nodes:[{id:'r',strokes:[stroke('other')]}]}],
    recognitionProfile:{symbols:{samples:Array.from({length:33},(_,id)=>({id,strokes:[stroke('source')]}))}}};
}
function compactFixture(){
  const doc=documentFixture(8);
  const stroke=doc.nodes[0].strokes[1];
  stroke.points=Array.from({length:600},(_,i)=>({x:100+Math.sin(i/9)*13+i*.2,y:20+Math.sin(i/12)*23,
    pressure:(i%1024)/1024,t:100-i/4}));
  stroke.ink={version:1,penType:'handwriting',width:2};
  stroke.inkDynamics={version:1,profile:'handwriting-v1',source:'pressure',factors:stroke.points.map(p=>.2+p.pressure)};
  return doc;
}
module.exports={documentFixture,compactFixture};
