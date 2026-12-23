const {tr}=require('../../engine/i18n');
const {openDocument}=require('../../engine/storage/reader');
const {check}=require('../../engine/storage/primitives');
const {coordinatorFor}=require('../storage/session');
const {readBytes,currentFile,imageHash}=require('../storage/source');
const {createCopy}=require('../storage/migration');
const {NAME,isTutorial,bundledTutorial}=require('./tutorial-asset');

// Names narrow the search to installation slots in the root, never identify
// a drawing. A damaged file or an unsupported version still occupies its slot.
const slot=/^Welcome to Graphite!(?: \(([1-9]\d*)\))?\.graphite$/i;
const changed=()=>tr('Файл изменился. Проверьте путь и повторите действие.','The file changed. Check the path and try again.');
async function inspect(vault,file){
  const path=file.path,data=await readBytes(vault,file);
  const opened=await openDocument(data);
  if(opened.format!=='grph'||!isTutorial(opened.tree))return null;
  // Check every block, including the ink, before allowing replacement.
  await opened.materialize();
  const hash=await imageHash(data);
  currentFile(vault,file,path);
  return {file,path,hash};
}
async function occupied(vault,path){
  return !!(vault.getAbstractFileByPath(path)||vault.getAbstractFileByPathInsensitive?.(path)||
    await vault.adapter?.exists?.(path,false));
}
async function findTarget(vault){
  const files=(vault.getRoot?.().children ?? vault.getFiles()).filter(f=>!f.children&&slot.test(f.path));
  const index=f=>Number(slot.exec(f.path)[1]||0);
  files.sort((a,b)=>index(a)-index(b));
  for(const file of files){
    try{const target=await inspect(vault,file);if(target)return target;}
    catch{ /* Unreadable or invalid: never use it as a replacement target. */ }
  }
  const taken=new Set(files.map(f=>f.path.toLowerCase()));
  for(let i=0;;i++){
    const path=i?NAME.replace('.graphite',` (${i}).graphite`):NAME;
    if(!taken.has(path.toLowerCase())&&!await occupied(vault,path))return {path};
  }
}

class TutorialFiles {
  constructor(plugin,asset=bundledTutorial){this.plugin=plugin;this.asset=asset;this.vault=plugin.app.vault;}
  async once(action){
    check(!this.busy&&!this.plugin.unloading,tr('Дождитесь окончания операции.','Wait for the current operation to finish.'));
    this.busy=true;
    try{return await action();}finally{this.busy=false;}
  }
  async create(path){
    const data=this.asset();
    check(!await occupied(this.vault,path)&&!this.plugin.unloading,changed(),'CONFLICT');
    // createCopy rechecks the vault index, uses createBinary (no overwrite)
    // and verifies the resulting bytes. Do not fall back to modifyBinary.
    return createCopy(this.vault,path,data);
  }
  async open(file){
    const {workspace}=this.plugin.app;
    currentFile(this.vault,file);
    check(!this.plugin.unloading,changed());
    const leaf=workspace.getLeavesOfType('graphite-canvas').find(l=>l.view?.file===file);
    if(leaf)await workspace.revealLeaf(leaf);
    else await workspace.getLeaf('tab').openFile(file);
  }
  // The first-run action can only open or create. Even a changed target
  // cannot promote a continuation or installation into a replacement.
  async offer(){
    const {path,file,hash}=await findTarget(this.vault);
    return {path,existing:!!file,accept:()=>this.once(async()=>{
      if(file){
        currentFile(this.vault,file,path);
        check(await imageHash(await readBytes(this.vault,file))===hash,changed(),'CONFLICT');
        currentFile(this.vault,file,path);
      }
      await this.open(file||await this.create(path));
    })};
  }
  // Only the settings confirmation button receives this single-use callback.
  async settingsAction(){
    const {path,file,hash}=await findTarget(this.vault);
    let used=false;
    return {path,existing:!!file,confirm:()=>this.once(async()=>{
      check(!used,changed());used=true;
      if(!file)return this.create(path);
      const queue=coordinatorFor(this.vault);
      return queue.run(file,async()=>{
        currentFile(this.vault,file,path);
        const current=()=>!this.plugin.unloading&&file.path===path&&
          !this.plugin.app.workspace.getLeavesOfType('graphite-canvas').some(l=>l.view?.file===file);
        check(current()&&!queue.owners.has(file),tr('Сначала закройте вкладки туториала и повторите действие.','Close the tutorial tabs first, then try again.'));
        // publish compares the verified snapshot hash again after preparing
        // recovery, and checks the file identity and editor owner at write time.
        await queue.publish(file,hash,this.asset(),{kind:'tutorial',current});
        return file;
      });
    })};
  }
}
module.exports={TutorialFiles};
