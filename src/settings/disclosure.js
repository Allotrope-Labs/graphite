const { playMenuPageTransition, finishMenuPageTransition } = require("../menu-motion");

// Measure the painted height before finishing a previous transition. The
// caller then measures the new content in normal flow, even on reversal.
function animateHeight(modal,element,before,after,settle) {
  if(modal.motionQuery.matches||!element.animate||before===after){settle();return;}
  element.classList.add("graphite-height-transition");
  playMenuPageTransition(modal,element,[{element,keyframes:[{height:`${before}px`},{height:`${after}px`}]}],()=>{
    element.classList.remove("graphite-height-transition");settle();
  });
}

// Keep real content in normal flow. Height and clipping share one timeline,
// including a reversal halfway through a collapse.
class SettingsCollapse {
  constructor(modal,element,{details=false}={}) {
    Object.assign(this,{modal,element,details,expanded:details?!!element.open:!element.hidden});
    if(details){
      this.summary=element.querySelector("summary");this.click=event=>{event.preventDefault();this.setExpanded(!this.expanded);};
      this.summary.addEventListener("click",this.click);
    }
  }
  setExpanded(expanded,{animate=true}={}) {
    if(this.expanded===expanded)return;
    const {modal,element,details}=this,before=element.getBoundingClientRect?.().height||0;
    this.expanded=expanded;finishMenuPageTransition(element);
    if(details)element.open=expanded;else element.hidden=false;
    const after=expanded||details?element.getBoundingClientRect?.().height||0:0;
    if(details)element.open=true;
    if(!expanded&&!details)for(const entry of modal.controls.values())if(element.contains(entry.row)){if(entry.editing)entry.cancel();entry.component.close?.(false);}
    if(!expanded&&element.contains(element.ownerDocument.activeElement)){
      (this.summary||modal.controls.get("automaticFormatting")?.focusEl)?.focus({preventScroll:true});
    }
    if(!details){element.inert=!expanded;element.setAttribute("aria-hidden",String(!expanded));}
    const settle=()=>{if(details)element.open=this.expanded;else element.hidden=!this.expanded;};
    if(animate)animateHeight(modal,element,before,after,settle);else settle();
  }
  finish() { finishMenuPageTransition(this.element); }
  destroy() { this.finish();this.summary?.removeEventListener("click",this.click); }
}

function animateDetails(modal,root) {
  for(const element of root.querySelectorAll("details")){
    if(element.dataset.graphiteDisclosure)continue;
    element.dataset.graphiteDisclosure="true";modal.disposables.push(new SettingsCollapse(modal,element,{details:true}));
  }
}
module.exports={SettingsCollapse,animateDetails,animateHeight};
