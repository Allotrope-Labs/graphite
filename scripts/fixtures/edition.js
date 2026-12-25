// Bundle the same entry points twice, without mocking the process-wide module
// cache. In a standalone checkout the Full implementations do not exist.
const {resolve}=require('node:path');
const {exclusions,profile}=require('../profiles');
const root=resolve(__dirname,'../..');
async function runtime(name='community',clock={}){
  const build=await Bun.build({root,target:'node',format:'cjs',write:false,external:['obsidian'],
    entrypoints:[resolve(__dirname,'edition-runtime.js')],plugins:[exclusions(root,profile(name),name)]});
  if(!build.success)throw new AggregateError(build.logs);
  const mod={exports:{}};
  const load=id=>id==='obsidian'?{Modal:class{},Notice:class{}}:require(id);
  const execute=new Function('module','require','setTimeout','clearTimeout',await build.outputs[0].text());
  execute(mod,load,clock.setTimeout||setTimeout,clock.clearTimeout||clearTimeout);
  return mod.exports;
}
module.exports={runtime};
