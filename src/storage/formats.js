const { tr } = require("../../engine/i18n");
const names=Object.freeze({get json() { return tr("Полный JSON", "Full JSON"); },get grph() { return tr("Полный GRPH", "Full GRPH"); },get compact() { return tr("Компактный GRPH", "Compact GRPH"); }});
const hints={
  get json() { return tr("Читаемый текст для экспорта, сравнения изменений и Git.", "Readable text for exporting, comparing changes, and working with Git."); },
  get grph() { return tr("Сжимает данные без потери точности. Все координаты сохраняются точно.", "Lossless compression. Every coordinate is preserved exactly."); },
  get compact() { return tr("Сохраняет все точки. Может слегка округлить координаты, только если вид штрихов совпадает и файл становится меньше. Для возврата исходной точности нужна резервная копия.", "Keeps every point. Graphite may round coordinates slightly, but only if the strokes look the same and the file gets smaller. You’ll need a backup to restore the original precision."); }
};
const formats=Object.keys(names).map(value=>({value,get label(){return names[value];}}));
const modeOf=source=>source?.profile==='compact'?'compact':source?.format;
module.exports={names,hints,formats,modeOf};
