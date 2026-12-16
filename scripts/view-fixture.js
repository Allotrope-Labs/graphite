// Use the same DOM shim and event bindings as view-gestures.test.js, without
// registering the test suite a second time.
const fs=require('fs'),path=require('path');
function makeView(options){
  const code=fs.readFileSync(path.join(__dirname,'view-gestures.test.js'),'utf8');
  const end=code.indexOf('\n}',code.indexOf('function harness('));
  if(end<0)throw Error('Gesture harness not found');
  const harness=new Function('require','__dirname',code.slice(0,end+2)+'\nreturn harness;')(
    id=>id==='bun:test'?{describe(){},test(){}}:require(id),__dirname);
  const h=harness(null,options);h.attachLinks();h.attachFlashcards();h.attachSuggestion();h.attachAlternative();
  return h.view;
}
module.exports={makeView};
