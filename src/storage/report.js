const { tr, locale, localized } = require("../../engine/i18n");
const {names}=require('./formats');
const labels={
  get planned() { return tr("В плане", "Planned"); },get prepared() { return tr("Копия готова", "Backup ready"); },get writing() { return tr("Запись", "Writing"); },get verified() { return tr("Готово", "Done"); },get skipped() { return tr("Без изменений", "Unchanged"); },
  get conflict() { return tr("Конфликт", "Conflict"); },get failed() { return tr("Ошибка", "Error"); },get restored() { return tr("Восстановлено", "Restored"); },get unchanged() { return tr("Без изменений", "Unchanged"); },
  get save() { return tr("Сохранение", "Save"); },get unsaved() { return tr("Локальная версия", "Local version"); },get migration() { return tr("Перенос", "Transfer"); },get rollback() { return tr("Откат", "Rollback"); },
  get 'web-upgrade'() { return tr("До первого сохранения сайта", "Before the first web link was saved"); },get export() { return tr("Экспорт в JSON", "Export to JSON"); }
};
Object.defineProperties(labels,Object.getOwnPropertyDescriptors(names));
const resumable=e=>e.before&&['planned','prepared','writing','failed'].includes(e.status);
const number=localized(()=>new Intl.NumberFormat(locale(),{maximumFractionDigits:2}));
function size(bytes){
  if(bytes==null)return '—';
  const unit=bytes>=1e9?3:bytes>=1e6?2:bytes>=1e3?1:0;
  return `${number().format(bytes/1000**unit)} ${[tr("Б", "B"),tr("КБ", "KB"),tr("МБ", "MB"),tr("ГБ", "GB")][unit]}`;
}

const problem=e=>e.status==='conflict'||e.status==='failed';
const canRevert=e=>e.backup&&e.status!=='restored';

function describe(entry){
  const target=entry.target||labels[entry.to];
  return [entry.path,entry.open?tr("открыт", "open"):'',target?`${labels[entry.from]} → ${target}`:'',
    entry.bytes!=null?`${size(entry.bytes)} → ${size(entry.targetBytes)}`:'',
    labels[entry.status]||entry.status,entry.error].filter(Boolean).join(' · ');
}

function showReport(el,host,batch){
  host.replaceChildren();host.hidden=!batch;
  if(!batch)return;
  const rows=batch.entries,work=rows.filter(resumable);
  if(!rows.length){el('p',host,'graphite-settings-help',tr("В выбранной области нет конспектов Graphite.", "No Graphite drawings found in the selected location."));return;}
  const estimates=rows.filter(e=>e.sizes);
  if(estimates.length){
    const current=estimates.reduce((n,e)=>n+e.bytes,0);
    el('div',host,'',tr("На диске: {0} · файлов: {1}", "On disk: {0} · Files: {1}", size(current), estimates.length));
    for(const mode of Object.keys(names)){
      if(estimates.some(e=>e.sizes[mode]==null))continue;
      const total=estimates.reduce((n,e)=>n+e.sizes[mode],0),delta=total-current;
      const change=delta?`${delta>0?'+':'−'}${number().format(Math.abs(delta)*100/current)}%`:tr("без изменений", "no change");
      el('div',host,mode===batch.to?'':'setting-item-description',`${labels[mode]}: ${size(total)} (${change})`);
    }
    if(batch.to==='compact'&&!estimates.some(e=>e.compacted))el('div',host,'setting-item-description',tr("Округление не дало выигрыша. Координаты сохранены точно.", "Rounding didn’t reduce the file size, so Graphite kept the exact coordinates."));
  }
  if(rows.length===1){
    const e=rows[0];
    el('div',host,problem(e)?'graphite-storage-error':'',describe(e));
  }else{
    const counts=new Map();
    for(const e of rows)counts.set(e.status,(counts.get(e.status)||0)+1);
    el('div',host,'',[tr("Файлов — {0}", "Files: {0}", rows.length),...Array.from(counts,([key,count])=>`${labels[key]||key} — ${count}`)].join(' · '));
  }
  if(work.length){
    let from=0,to=0,max=0;
    for(const entry of work){from+=entry.bytes;to+=entry.targetBytes;max=Math.max(max,entry.bytes,entry.targetBytes);}
    const storage=batch.to==='export'?tr("Копии займут {0}.", "The copies will take up {0}.", size(to)):tr("Резервные копии займут до {0}. С учётом временного файла нужно около {1}.", "Backups will take up to {0}. Allow about {1} in total for the backups and temporary file.", size(from), size(from+max));
    el('div',host,'setting-item-description',tr("{0}{1} Проверьте свободное место на диске.", "{0}{1} Check how much free space you have on disk.", rows.length>1?`${size(from)} → ${size(to)}. `:'', storage));
  }
  if(rows.length>1){
    const details=el('details',host,'graphite-setting-details');
    el('summary',details,'',tr("Список файлов", "File list"));
    const list=el('pre',details,'graphite-settings-diagnostics',rows.map(describe).join('\n'));
    list.tabIndex=0;details.open=rows.some(problem);
  }
}
module.exports={labels,size,resumable,problem,canRevert,showReport};
