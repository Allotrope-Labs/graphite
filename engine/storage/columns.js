// GRPH column transforms. All transforms, including the grid with exceptions,
// are reversible. The decision to change a coordinate belongs to the writer.
const {check,join}=require('./primitives');
const {packable}=require('./points');
const FIELDS=['x','y','pressure','t'], SCALE=[2,2,1024,1];
const maskSize=n=>Math.ceil(n/8);
const sign=x=>x<0?-2*x-1:2*x;
const signed=x=>x%2?-(x+1)/2:x/2;
const fits=d=>Number.isInteger(d)&&Math.abs(d)<=0x7fffffff;

function put(out,v){
  while(v>=128){out.push((v&127)|128);v>>>=7;}
  out.push(v);
}
function take(data,cursor){
  let value=0;
  for(let i=0;i<5;i++){
    const b=data[cursor.at++];
    check(b!==undefined&&(i<4||b<16),'Invalid column integer');
    value+=(b&127)*2**(7*i);
    if(b<128){check(!i||b,'Non-minimal column integer');return value;}
  }
}

// The 64-bit difference is taken modulo 2^64, never as a JS Number. Carry
// the low-word borrow and shift across the word boundary for ZigZag.
function floats(values,mode){
  const n=values.length,out=new Uint8Array(8*n),word=new DataView(new ArrayBuffer(8));
  let lo=0,hi=0;
  for(let i=0;i<n;i++){
    word.setFloat64(0,values[i],true);
    if(mode===1){
      const a=word.getUint32(0,true),b=word.getUint32(4,true);
      const l=a-lo,h=b-hi-(a<lo?1:0),neg=h>>31;
      word.setUint32(0,(l<<1)^neg,true);word.setUint32(4,((h<<1)|(l>>>31))^neg,true);
      lo=a;hi=b;
    }
    for(let j=0;j<8;j++)out[j*n+i]=word.getUint8(j);
  }
  if(mode===0)for(let j=0;j<8;j++)for(let i=(j+1)*n-1;i>j*n;i--)out[i]-=out[i-1];
  return out;
}
function readFloats(data,n,mode){
  check(data.length===8*n,'Invalid Float64 column');
  const values=new Float64Array(n),word=new DataView(new ArrayBuffer(8));
  let lo=0,hi=0;
  for(let i=0;i<n;i++){
    for(let j=0;j<8;j++)word.setUint8(j,data[j*n+i]+(mode===0?word.getUint8(j):0));
    if(mode===1){
      const a=word.getUint32(0,true),b=word.getUint32(4,true),neg=-(a&1);
      const sum=lo+((((a>>>1)|(b<<31))^neg)>>>0);
      lo=sum>>>0;hi=(hi+((b>>>1)^neg)+(sum>0xffffffff?1:0))>>>0;
      word.setUint32(0,lo,true);word.setUint32(4,hi,true);
    }
    values[i]=word.getFloat64(0,true);
    check(Number.isFinite(values[i]),'Invalid Float64 value');
  }
  return values;
}

function predicted(values,c,grid=false){
  const codes=[],exceptions=[],mask=new Uint8Array(grid?maskSize(values.length):0);
  let last=0,before=0;
  for(let i=0;i<values.length;i++){
    const x=values[i],pred=c===2?2*last-before:last;
    if(grid){
      const value=x*4096,d=value-last;
      if(Number.isSafeInteger(value)&&fits(d)&&Object.is((last+d)/4096,x)){
        put(codes,sign(d));last=value;
      }else{mask[i>>3]|=1<<(i&7);exceptions.push(x);}
    }else{
      const d=Math.round((x-pred)*SCALE[c]);
      if(fits(d)&&Object.is(pred+d/SCALE[c],x))put(codes,sign(d)+1);
      else{codes.push(0);exceptions.push(x);}
      before=last;last=x;
    }
    if(exceptions.length>values.length*.3)return null;
  }
  return join([mask,Uint8Array.from(codes),floats(exceptions)]);
}
function readMask(data,n){
  const mask=data.subarray(0,maskSize(n));
  check(mask.length===maskSize(n)&&(!(n%8)||!(mask.at(-1)>>(n%8))),'Invalid bit mask');
  return mask;
}
function readPredicted(data,n,c,grid){
  const mask=grid?readMask(data,n):null,cursor={at:mask?.length||0},values=new Float64Array(n);
  let count=0;
  for(let i=0;i<n;i++){
    const code=grid?(mask[i>>3]&(1<<(i&7))?0:take(data,cursor)+1):take(data,cursor);
    if(!code)count++;
    values[i]=code;
  }
  const exceptions=readFloats(data.subarray(cursor.at),count);
  let pos=0,last=0,before=0;
  for(let i=0;i<n;i++){
    const code=values[i];
    if(grid){
      if(code)last+=signed(code-1);
      values[i]=code?last/4096:exceptions[pos++];
    }else{
      values[i]=code?(c===2?2*last-before:last)+signed(code-1)/SCALE[c]:exceptions[pos++];
      before=last;last=values[i];
    }
  }
  return values;
}

function dictionary(values,time){
  const dict=[],index=new Map(),ids=[],codes=[];
  let last=0;
  for(const x of values){
    const base=time?Math.round(x):last,d=x-base;
    if(!Object.is(base+d,x)||Object.is(d,-0))return null;
    if(time){if(!fits(base-last))return null;put(codes,sign(base-last));}
    last=time?base:x;
    if(!index.has(d)){
      index.set(d,dict.length);dict.push(d);
      if(dict.length>values.length*.55)return null;
    }
    ids.push(index.get(d));
  }
  const n=dict.length,indices=new Uint8Array(ids.length*(n<=256?1:2));
  if(n<=256)indices.set(ids);
  else ids.forEach((id,i)=>{indices[2*i]=id;indices[2*i+1]=id>>8;});
  return join([Uint8Array.of(n,n>>8),floats(dict),Uint8Array.from(codes),indices]);
}
function readDictionary(data,n,time){
  const count=data[0]+256*data[1],cursor={at:2+8*count};
  check(count>0&&count<=n,'Invalid dictionary length');
  const dict=readFloats(data.subarray(2,cursor.at),count),values=new Float64Array(n);
  let last=0;
  if(time)for(let i=0;i<n;i++)values[i]=last+=signed(take(data,cursor));
  check(data.length===cursor.at+n*(count<=256?1:2),'Invalid dictionary indices');
  for(let i=0;i<n;i++){
    const id=data[cursor.at++]+(count>256?256*data[cursor.at++]:0);
    check(id<count,'Dictionary index out of bounds');
    values[i]=(time?values[i]:last)+dict[id];last=values[i];
  }
  return values;
}
function column(values,c){
  const scaled=predicted(values,c);
  if(c<2){
    const steps=dictionary(values,false);
    if(steps&&(!scaled||steps.length<scaled.length))return [3,steps];
    if(!scaled){const grid=predicted(values,c,true);if(grid)return [5,grid];}
  }else if(c===3){
    const time=dictionary(values,true);
    if(time&&(!scaled||time.length<scaled.length))return [4,time];
  }
  if(scaled)return [2,scaled];
  const mode=c<2?1:0;return [mode,floats(values,mode)];
}
function encodeColumns(points){
  const n=points.length,header=new Uint8Array(18),mask=new Uint8Array(maskSize(n)),parts=[header];
  check(n>0&&n<=4096,'Invalid point count');header[0]=n;header[1]=n>>8;
  for(let c=0;c<4;c++){
    const [mode,data]=column(points.map(p=>p[FIELDS[c]]),c),len=data.length;
    header.set([mode,len,len>>8,len>>16],2+4*c);parts.push(data);
  }
  for(let i=0;i<n;i++)if(points[i].move)mask[i>>3]|=1<<(i&7);
  return join([...parts,mask]);
}
function decodeColumns(data,n){
  check(n>0&&n<=4096&&data.length>=18&&data[0]+256*data[1]===n,'Invalid column header');
  const cols=[];let pos=18;
  for(let c=0;c<4;c++){
    const p=2+4*c,mode=data[p],length=data[p+1]+256*data[p+2]+65536*data[p+3];
    check(length>0&&pos+length<=data.length,'Invalid column size');
    const bytes=data.subarray(pos,pos+length);pos+=length;
    if(mode<=1)cols.push(readFloats(bytes,n,mode));
    else if(mode===2||mode===5&&c<2)cols.push(readPredicted(bytes,n,c,mode===5));
    else if(mode===3&&c<2||mode===4&&c===3)cols.push(readDictionary(bytes,n,mode===4));
    else check(false,'Unsupported column transform','UNSUPPORTED');
  }
  check(pos+maskSize(n)===data.length,'Invalid column tail');
  const mask=readMask(data.subarray(pos),n),points=[];
  for(let i=0;i<n;i++){
    const p={x:cols[0][i],y:cols[1][i],pressure:cols[2][i],t:cols[3][i]};
    if(mask[i>>3]&(1<<(i&7)))p.move=true;
    check(packable(p),'Invalid decoded point');points.push(p);
  }
  return points;
}
module.exports={encodeColumns,decodeColumns};
