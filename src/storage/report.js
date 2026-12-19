const {names}=require('./formats');
const labels={
  planned:'В плане',prepared:'Копия готова',writing:'Запись',verified:'Готово',skipped:'Без изменений',
  conflict:'Конфликт',failed:'Ошибка',restored:'Восстановлено',unchanged:'Без изменений',
  save:'Сохранение',unsaved:'Локальная версия',migration:'Перенос',rollback:'Откат',
  'web-upgrade':'До первого сохранения сайта',...names,export:'Экспорт в JSON'
};
const resumable=e=>e.before&&['planned','prepared','writing','failed'].includes(e.status);
const number=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
function size(bytes){
  if(bytes==null)return '—';
  const unit=bytes>=1e9?3:bytes>=1e6?2:bytes>=1e3?1:0;
  return `${number.format(bytes/1000**unit)} ${['Б','КБ','МБ','ГБ'][unit]}`;
}

const problem=e=>e.status==='conflict'||e.status==='failed';
const canRevert=e=>e.backup&&e.status!=='restored';

function describe(entry){
  const target=entry.target||labels[entry.to];
  return [entry.path,entry.open?'открыт':'',target?`${labels[entry.from]} → ${target}`:'',
    entry.bytes!=null?`${size(entry.bytes)} → ${size(entry.targetBytes)}`:'',
    labels[entry.status]||entry.status,entry.error].filter(Boolean).join(' · ');
}

function showReport(el,host,batch){
  host.replaceChildren();host.hidden=!batch;
  if(!batch)return;
  const rows=batch.entries,work=rows.filter(resumable);
  if(!rows.length){el('p',host,'graphite-settings-help','В выбранной области нет конспектов Graphite.');return;}
  const estimates=rows.filter(e=>e.sizes);
  if(estimates.length){
    const current=estimates.reduce((n,e)=>n+e.bytes,0);
    el('div',host,'',`На диске: ${size(current)} · файлов: ${estimates.length}`);
    for(const mode of Object.keys(names)){
      if(estimates.some(e=>e.sizes[mode]==null))continue;
      const total=estimates.reduce((n,e)=>n+e.sizes[mode],0),delta=total-current;
      const change=delta?`${delta>0?'+':'−'}${number.format(Math.abs(delta)*100/current)}%`:'без изменений';
      el('div',host,mode===batch.to?'':'setting-item-description',`${labels[mode]}: ${size(total)} (${change})`);
    }
    if(batch.to==='compact'&&!estimates.some(e=>e.compacted))el('div',host,'setting-item-description','Округление не дало выигрыша. Координаты сохранены точно.');
  }
  if(rows.length===1){
    const e=rows[0];
    el('div',host,problem(e)?'graphite-storage-error':'',describe(e));
  }else{
    const counts=new Map();
    for(const e of rows)counts.set(e.status,(counts.get(e.status)||0)+1);
    el('div',host,'',[`Файлов — ${rows.length}`,...Array.from(counts,([key,count])=>`${labels[key]||key} — ${count}`)].join(' · '));
  }
  if(work.length){
    let from=0,to=0,max=0;
    for(const entry of work){from+=entry.bytes;to+=entry.targetBytes;max=Math.max(max,entry.bytes,entry.targetBytes);}
    const storage=batch.to==='export'?`Копии займут ${size(to)}.`:`Резервные копии займут до ${size(from)}. С учётом временного файла нужно около ${size(from+max)}.`;
    el('div',host,'setting-item-description',`${rows.length>1?`${size(from)} → ${size(to)}. `:''}${storage} Проверьте свободное место на диске.`);
  }
  if(rows.length>1){
    const details=el('details',host,'graphite-setting-details');
    el('summary',details,'','Список файлов');
    const list=el('pre',details,'graphite-settings-diagnostics',rows.map(describe).join('\n'));
    list.tabIndex=0;details.open=rows.some(problem);
  }
}
module.exports={labels,size,resumable,problem,canRevert,showReport};
