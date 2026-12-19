const { BINDING_CODES, physicalCode, modified, composing, numpadNavigation } = require('./binding-codes');

// Only keyboard edges advance a step. In particular, a driver may release the
// tip, change pointerId, or queue contextmenu while the key is still held.
class BindingLearner {
  constructor() { this.back(); }
  get complete() { return this.upper != null; }
  back() {
    this.lower=this.upper=null;
    this.resetPress();
  }
  resetPress() {
    this.held=null;
    this.down=new Set();
    this.error=null;
  }
  keyDown(event) {
    const code=physicalCode(event);
    if (this.complete || event.repeat || this.down.has(code)) return false;
    if (code) this.down.add(code);
    const overlap=this.held!=null || this.down.size>1;
    this.held=null;
    if (modified(event) || /^(Control|Shift|Alt|Meta)(Left|Right)$/.test(code)) this.error='modifier';
    else if (overlap) this.error='overlap';
    else if (composing(event) || !Object.hasOwn(BINDING_CODES,code)) this.error='unsupported';
    else if (numpadNavigation(event)) this.error='numLock';
    else if (code===this.lower) this.error='duplicate';
    else { this.held=code; this.error=null; }
    return true;
  }
  keyUp(event) {
    const code=physicalCode(event);
    if (!this.down.delete(code)) return false;
    // An invalid chord also has a last release: stop waiting for missing ups
    // without committing either key or dismissing the validation message.
    if (this.held!==code) return this.down.size===0;
    this.held=null;
    if (modified(event)) this.error='modifier';
    else if (composing(event)) this.error='unsupported';
    else if (this.lower==null) this.lower=code;
    else this.upper=code;
    return true;
  }
}
module.exports={BindingLearner};
