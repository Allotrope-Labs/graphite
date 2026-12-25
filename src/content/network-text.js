const {tr}=require('../../engine/i18n');
module.exports=function networkText(){
  if(require('../features').fundingInterface)return require('./funding').networkText(tr);
  return {
    short:tr('Обновлять новости и Зал славы через Cloudflare Pages, при сбое — через GitHub Raw.', 'Update news and the Hall of Fame via Cloudflare Pages, with GitHub Raw as a fallback.'),
    timing:tr('При включённом доступе Graphite проверяет обновления при запуске, затем новости каждые 6 часов и Зал славы каждые 24 часа.', 'With access enabled, Graphite checks at startup, then every 6 hours for news and every 24 hours for the Hall of Fame.'),
    help:tr('Только news.json и founders.json: Cloudflare Pages, при сбое — GitHub Raw. Без сети доступны встроенные данные или последняя проверенная копия. Welcome встроен; обновляется только слой благодарностей без изменения рисунка.', 'Only news.json and founders.json: Cloudflare Pages, with GitHub Raw as a fallback. Offline, use bundled data or the last verified copy. Welcome is built in; only the acknowledgements layer updates, without changing your drawing.'),
    splash:tr('В «Сетевых настройках» можно включить обновления новостей и Зала славы.', 'Choose whether to update news and the Hall of Fame under Network settings.'),
    about:tr('В разделе «О плагине» доступны лицензии.', 'Open About to read the licences.')
  };
};
