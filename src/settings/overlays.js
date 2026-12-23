// One owner for child surfaces. Escape closes the top child before the Modal.
class SettingsOverlays {
  constructor(host,beforeOpen) { this.host=host;this.beforeOpen=beforeOpen;this.entries=[]; }
  open(entry) { this.close(false);this.beforeOpen?.();this.entries.push(entry); }
  close(restore=true) { const entry=this.entries.pop();if(!entry)return false;entry.close(restore);return true; }
  get active() { return this.entries.length>0; }
  destroy() { while(this.close(false)) { /* Close overlays from the top down. */ } }
}
function isSettingsControl(target) {
  return !!target?.closest?.("button,input,textarea,select,summary,[role=combobox],[role=listbox],[role=option],[role=switch],[data-settings-keys],[contenteditable=true]");
}
module.exports={SettingsOverlays,isSettingsControl};
