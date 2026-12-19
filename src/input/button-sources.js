// The second stream may arrive entirely after the first up. Only suppress
// unlike sources; two real presses on the same stream remain independent.
class ButtonSources {
  constructor(clock) { this.clock=clock;this.reset(); }
  reset() { this.sources=0; this.last=0; this.at=-Infinity; }
  press(source) {
    const now=this.clock.performance.now();
    if (this.sources) { this.sources|=source;return false; }
    if (now-this.at<=80 && !(this.last & source)) { this.last|=source;return false; }
    this.sources=source;
    return true;
  }
  finish() {
    if (!this.sources) return;
    this.last=this.sources;this.at=this.clock.performance.now();this.sources=0;
  }
}
module.exports={ButtonSources,KEY:1,BARREL:2};
