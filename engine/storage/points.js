const {check,representable}=require('./primitives');
const FIELDS=['x','y','pressure','t'];
function packable(p){
  return p && typeof p==='object' && !Array.isArray(p) && FIELDS.every(k=>Object.hasOwn(p,k)&&representable(p[k])) &&
    p.pressure>=0 && p.pressure<=1 && (!Object.hasOwn(p,'move')||p.move===true) && Object.keys(p).length===(p.move?5:4);
}
function encodePoints(points){
  const n=points.length, rows=new Uint8Array(n*33), view=new DataView(rows.buffer), result=new Uint8Array(rows.length);
  for(let i=0;i<n;i++){
    const p=points[i];for(let c=0;c<4;c++)view.setFloat64(i*33+c*8,p[FIELDS[c]],true);
    rows[i*33+32]=p.move?1:0;
  }
  for(let c=0;c<33;c++){
    let last=0;for(let i=0;i<n;i++){const v=rows[i*33+c];result[c*n+i]=v-last;last=v;}
  }
  return result;
}
function decodePoints(data){
  const n=data.length/33;check(Number.isInteger(n)&&n>0&&n<=4096,'Invalid point block');
  const rows=new Uint8Array(data.length), view=new DataView(rows.buffer), result=[];
  for(let c=0;c<33;c++){
    let v=0;for(let i=0;i<n;i++)rows[i*33+c]=(v+=data[c*n+i]);
  }
  for(let i=0;i<rows.length;i+=33){
    const p={x:view.getFloat64(i,true),y:view.getFloat64(i+8,true),pressure:view.getFloat64(i+16,true),t:view.getFloat64(i+24,true)};
    check(rows[i+32]<=1 && packable(p),'Invalid pressure, coordinates or move flag');
    if(rows[i+32])p.move=true;result.push(p);
  }
  return result;
}
module.exports={packable,encodePoints,decodePoints};
