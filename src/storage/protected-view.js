const {staticPreview}=require('../obsidian-files/static-preview');
const {withSource,GeometryReader}=require('./source');
const {openDocument}=require('../../engine/storage/reader');
const {check}=require('../../engine/storage/primitives');

// This reader does not install a document, own a save session or pass a
// partially materialized tree to the editing engine. Ranges are reopened for
// each page so a closed tab never holds the user's file open on Windows.
async function protectedView(view,file,signal){
  const vault=view.app.vault,local=view.plugin.tagIndex?.local,doc=view.contentEl.ownerDocument;
  const container=doc.createElement('section');container.className='graphite-protected-view';
  const status=doc.createElement('p'),content=doc.createElement('div');
  const prev=doc.createElement('button'),next=doc.createElement('button');
  prev.textContent='Назад';next.textContent='Далее';
  container.append(status,prev,next,content);
  let page=0,revision=0,identity;
  const show=async target=>{
    if(signal.aborted)return;
    const request=++revision;prev.disabled=next.disabled=true;content.replaceChildren();
    status.textContent='Подготовка защищённого просмотра…';
    try{
      const {tree,ids,count}=await withSource(vault,file,local,async source=>{
        const opened=await openDocument(source,{signal});
        check(opened.format==='grph','Для этого документа доступен автономный экспорт JSON');
        identity??=opened.fingerprint;check(identity===opened.fingerprint,'Файл изменился. Откройте его заново.');
        const strokes=[...opened.tree.wetStrokes,...opened.tree.nodes.flatMap(n=>n.strokes)];
        const ids=strokes.slice(128*target,128*(target+1)).map(s=>s.id);
        const tree=await new GeometryReader(opened).ensureGeometry({sourceStrokeIds:ids},signal);
        return {tree,ids,count:strokes.length};
      },signal);
      if(request!==revision||signal.aborted)return;
      const commentsVisible=view.plugin.commentPreferences?.get(file.path)??false;
      const svg=staticPreview(doc,tree,ids,{protectedView:true,commentsVisible,baseInk:view.preferences?.appearance?.baseInk});
      content.replaceChildren(svg);page=target;prev.disabled=!page;next.disabled=(page+1)*128>=count;
      status.textContent=`Только чтение · часть ${page+1} из ${Math.max(1,Math.ceil(count/128))} · превышен лимит редактора. Полный экспорт доступен через graphite.py.`;
    }catch(error){if(request===revision&&!signal.aborted)status.textContent=error.message;}
  };
  prev.onclick=()=>show(page-1);next.onclick=()=>show(page+1);
  view.refreshProtectedView=()=>show(page);
  view.contentEl.appendChild(container);view.protectedPanel=container;
  await show(0);
}
module.exports={protectedView};
