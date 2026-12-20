const {test,expect}=require('bun:test');
const {indicatorX,rootPlacement,childPlacement,childMotion}=require('../src/menu-placement');
const v={left:60,right:960};
test('both edges use screen-space gaps and preserve the requested side when possible',()=>{
  const anchor={left:420,right:500};
  expect(rootPlacement(anchor,250,v,1)).toEqual({left:506,side:1});
  expect(rootPlacement(anchor,250,v,-1)).toEqual({left:164,side:-1});
  expect(rootPlacement({left:75,right:100},250,v,-1)).toEqual({left:106,side:1});
  expect(rootPlacement({left:800,right:949},250,v,1)).toEqual({left:544,side:-1});
  expect(indicatorX({minX:80,maxX:140},{x:10},2,24,-1)).toBe(140);
  expect(indicatorX({minX:80,maxX:140},{x:10},2,24,1)).toBe(236);
});
test('nested panels move as a pair until compact overlap takes over',()=>{
  for(const side of [-1,1]){
    const rect=side===1?{left:680,right:940}:{left:80,right:340};
    const {left,offset}=childPlacement(rect,320,v,side,false);
    expect(side===1?left-rect.right-offset:rect.left+offset-left-320).toBe(6);
    expect(left).toBeGreaterThanOrEqual(68);expect(left+320).toBeLessThanOrEqual(952);
    expect(childPlacement(rect,240,{left:60,right:316},side,true)).toEqual({left:68,offset:0});
    expect(childMotion({graphiteChild:true,graphiteSide:side,graphiteOverlap:true})).toBe(`${side*22}px 0`);
  }
});
