const names=Object.freeze({json:'Полный JSON',grph:'Полный GRPH',compact:'Компактный GRPH'});
const hints={
  json:'Читаемый текст для экспорта, сравнения изменений и Git.',
  grph:'Сжимает данные без потери точности. Все координаты сохраняются точно.',
  compact:'Сохраняет все точки. Может слегка округлить координаты, только если вид штрихов совпадает и файл становится меньше. Для возврата исходной точности нужна резервная копия.'
};
const formats=Object.entries(names).map(([value,label])=>({value,label}));
const modeOf=source=>source?.profile==='compact'?'compact':source?.format;
module.exports={names,hints,formats,modeOf};
