// Synthetic pen and keyboard streams for the virtual clock. Exercise a new
// contact, reused pointer IDs, hover packets, and either order of the key edges.
function pen(t,type,id=1,pressure=0) {
  const down = type==='pointerdown';
  return [t,type,id,320,240,down || type==='pointerup' ? 0 : -1,down ? 1 : 0,pressure];
}
const contacts = [125,180,250,340].map((gap,i) => ({name:`context-${gap}`,events:[
  pen(0,'pointerup',i+1),pen(8,'contextmenu',i+1),pen(40,'pointerrawupdate',i+1),pen(gap,'pointerdown',i+1,.2)
]}));
const interrupted = [0,.05,.1,.2].map((force,i) => ({source:`weak-${i}`,lastTapAt:0,events:[
  pen(600,'pointerup'),[620,'keydown'],[680,'keyup'],pen(690+i*10,'pointerdown',1,force)
]}));
const continuations = [1,2].map(id => ({events:[pen(0,'pointerup'),pen(20,'pointerrawupdate'),pen(240,'pointerdown',id,.3)]}));
const switches = [1500,2000,2500,3000].flatMap(t => [
  pen(t,'pointerup',36),[t+15,'keydown'],[t+65,'keyup'],pen(t+80,'pointerdown',36,.25)
]);
const independentContacts = [160,210,260,310].map((t,i) => ({
  up:[0,320,240],hover:[[20,321,239],[80,322,240]],context:i%2 ? [4,1,320,240] : null,
  down:[t,325,242,.05+i*.05]
}));
module.exports={contacts,interrupted,continuations,switches,independentContacts};
