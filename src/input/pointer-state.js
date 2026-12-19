// `button` describes one edge, `buttons` the current chord. Pressure alone
// is not contact: Windows may synthesize 0.5 for a pressed barrel in hover.
function buttonsOf(e) {
  if (e.type === 'pointercancel') return 0;
  let mask = e.buttons | 0;
  if (e.type === 'pointerdown') mask |= e.button === 5 ? 32 : e.button === 2 ? 2 : e.button === 1 ? 4 : e.button === 0 ? 1 : 0;
  return mask;
}
class PointerState {
  constructor() { this.reset(); }
  reset() { this.id = null; this.buttons = this.pressed = this.released = 0; this.at = this.raw = -Infinity; }
  update(e, keepCoalescedMove=false) {
    if (e.pointerId !== this.id) { this.reset(); this.id=e.pointerId; }
    const t = e.timeStamp;
    const mask=buttonsOf(e);
    if (e.type !== 'pointercancel' && (t < this.at || (!keepCoalescedMove && e.type === 'pointermove' && t <= this.raw && mask===this.buttons))) return false;
    if (Number.isFinite(t)) { this.at=t; if (e.type==='pointerrawupdate') this.raw=t; }
    this.pressed=mask & ~this.buttons; this.released=this.buttons & ~mask; this.buttons=mask;
    return true;
  }
}
module.exports = {buttonsOf,PointerState};
