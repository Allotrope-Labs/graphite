const { tr } = require("../../engine/i18n");
const {staticPreview}=require('../obsidian-files/static-preview');
const {withSource,GeometryReader}=require('./source');
const {openDocument}=require('../../engine/storage/reader');
const {check}=require('../../engine/storage/primitives');

// This reader does not install a document, own a save session or pass a
// partially materialized tree to the editing engine. Ranges are reopened for
// each page so a closed tab never holds the user's file open on Windows.
async function protectedView(view,file,signal,reason){
  const vault=view.app.vault,local=view.plugin.tagIndex?.local,doc=view.contentEl.ownerDocument;
  const container=doc.createElement('section');container.className='graphite-protected-view';
  const status=doc.createElement('p'),content=doc.createElement('div');
  const prev=doc.createElement('button'),next=doc.createElement('button');
  container.append(status,prev,next,content);
  const disputed=reason==='WEB_LINKS';
  const copy=disputed ? doc.createElement('button') : null;
  let copyId;
  function updateLabels(){
    prev.textContent=tr("Назад", "Back");next.textContent=tr("Далее", "Next");
    if(copy)copy.textContent=copyId==null ? tr("Сохранить копию исходного файла", "Save a copy of the original file")
      : tr("Копия проверена · {0}", "Copy verified · {0}", copyId);
  }
  if(copy){
    copy.onclick=async()=>{
      copy.disabled=true;
      try{
        const bytes=await require('./source').readBytes(vault,file,signal);
        const {fingerprint}=await require('../../engine/storage/container').openContainer(bytes,{signal,fingerprint:true});
        check(identity && fingerprint===identity,tr("Файл изменился. Откройте его заново.", "The file has changed. Reopen it to continue."));
        signal.throwIfAborted();
        const record=await require('./session').coordinatorFor(vault).history.prepare(file,bytes,null,'unsaved');
        if(signal.aborted)return;
        copyId=record.id;updateLabels();
      }catch(error){copy.disabled=false;status.textContent=error.message;}
    };
    container.appendChild(copy);
  }
  let page=0,revision=0,identity;
  const show=async target=>{
    if(signal.aborted)return;
    updateLabels();
    const request=++revision;prev.disabled=next.disabled=true;content.replaceChildren();
    status.textContent=tr("Подготовка защищённого просмотра…", "Preparing read-only preview…");
    try{
      const {tree,ids,count}=await withSource(vault,file,local,async source=>{
        const opened=await openDocument(source,{signal,protectedInkOnly:disputed,fingerprint:disputed});
        check(disputed||opened.format==='grph',tr("Для этого документа доступен автономный экспорт JSON", "You can export this drawing to JSON with the standalone tool."));
        identity??=opened.fingerprint;check(identity===opened.fingerprint,tr("Файл изменился. Откройте его заново.", "The file has changed. Reopen it to continue."));
        const strokes=[...opened.tree.wetStrokes,...opened.tree.nodes.flatMap(n=>n.strokes)];
        const ids=strokes.slice(128*target,128*(target+1)).map(s=>s.id);
        const tree=await new GeometryReader(opened).ensureGeometry({sourceStrokeIds:ids},signal);
        return {tree,ids,count:strokes.length};
      },signal);
      if(request!==revision||signal.aborted)return;
      const commentsVisible=view.plugin.commentPreferences?.get(file.path)??false;
      const svg=staticPreview(doc,tree,ids,{protectedView:true,commentsVisible,baseInk:view.preferences?.appearance?.baseInk});
      content.replaceChildren(svg);page=target;prev.disabled=!page;next.disabled=(page+1)*128>=count;
      status.textContent=tr("Только чтение · часть {0} из {1} · ", "Read-only · Part {0} of {1} · ", page+1, Math.max(1,Math.ceil(count/128)))+
        (disputed?tr("Не удалось проверить привязки сайтов. Переходы отключены.", "Graphite couldn’t verify the web links in this drawing. Links are disabled."):tr("Превышен лимит редактора. Полный экспорт доступен через graphite.py.", "This drawing exceeds the editor’s limits. Use graphite.py to export it in full."));
    }catch(error){if(request===revision&&!signal.aborted)status.textContent=error.message;}
  };
  prev.onclick=()=>show(page-1);next.onclick=()=>show(page+1);
  view.refreshProtectedView=()=>show(page);
  view.contentEl.appendChild(container);view.protectedPanel=container;
  await show(0);
}
module.exports={protectedView};
