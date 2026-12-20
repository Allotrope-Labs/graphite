// Screen-space layout only. A local edge flip never changes the preference.
const direction = view => view?.preferences?.menuSide === 'left' ? -1 : 1;
const clamp = (x,width,v) => Math.max(v.left+8,Math.min(x,v.right-width-8));
function indicatorX(box,origin,zoom,size,side) {
  return side===-1 ? (box.minX-origin.x)*zoom : (box.maxX-origin.x)*zoom-size;
}
function rootPlacement(anchor,width,v,side) {
  const right=anchor.right+6, left=anchor.left-width-6;
  if(!Number.isFinite(left)) side=1;
  else if(side===1 && right+width>v.right-8 && left>=v.left+8) side=-1;
  else if(side===-1 && left<v.left+8 && right+width<=v.right-8) side=1;
  return {left:clamp(side===1?right:left,width,v),side};
}
function childPlacement(rect,width,v,side,compact) {
  if(!rect) return {left:v.left+8,offset:0};
  const desired=compact ? (side===1?rect.left:rect.right-width) : (side===1?rect.right+6:rect.left-width-6);
  const left=clamp(desired,width,v);
  return {left,offset:compact?0:left-desired};
}
function alignChild(owner,rect,width,viewport,compact) {
  const parent=owner.session.parent,side=parent?.graphiteSide || direction(owner.view);
  const {left,offset}=childPlacement(rect,width,viewport,side,compact);
  if(parent && !compact) parent.style.translate=`${offset}px 0px`;
  const back=owner.backButton || owner.back;
  if(back) back.textContent=side===-1?'→':'←';
  owner.element.graphiteSide=parent ? side : undefined;
  owner.element.graphiteChild=!!parent;
  owner.element.graphiteOverlap=!!compact;
  return left;
}
function childMotion(element) {
  if(!element?.graphiteChild) return '0 5px';
  return `${element.graphiteSide*(element.graphiteOverlap?22:-9)}px 0`;
}
module.exports={direction,indicatorX,rootPlacement,childPlacement,alignChild,childMotion};
