import wordmark from '../../docs/assets/allotrope-wordmark.svg' with { type: 'text' };
import mark from '../../docs/assets/graphite-mark.svg' with { type: 'text' };
import markLight from '../../docs/assets/graphite-mark-inverted.svg' with { type: 'text' };
import license from '../../LICENSE' with { type: 'text' };
import notices from '../../docs/THIRD_PARTY_NOTICES.md' with { type: 'text' };
import detexify from '../../DETEXIFY-ODbL.txt' with { type: 'text' };
import feather from '../../FEATHER-LICENSE.txt' with { type: 'text' };

const {tr} = require('../../engine/i18n');
const splash = require('../splash/catalog');

function link(modal,parent,href,label,cls) {
  const anchor = modal.el('a',parent,cls,label);
  anchor.href = href;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}

function artwork(modal,parent,svg,alt,cls) {
  const img = modal.el('img',parent,cls);
  img.alt = alt;
  img.draggable = false;
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

export function mountAbout(modal,panel) {
  const {plugin} = modal, catalog = splash.SPLASH_CATALOG;
  const body = modal.el('div',panel,'graphite-about');
  const brand = modal.el('header',body,'graphite-about-brand');
  artwork(modal,brand,wordmark,'Allotrope','graphite-about-wordmark');
  artwork(modal,brand,mark,'','graphite-about-mark graphite-about-dark');
  artwork(modal,brand,markLight,'','graphite-about-mark graphite-about-light');
  const title = modal.el('h3',brand,'','Graphite');
  modal.el('span',title,'graphite-settings-version',plugin.manifest.version);
  if(require('../edition')==='community')modal.el('span',brand,'graphite-settings-version','Community Edition');

  if(require('../features').fundingInterface)require('./about-funding').mountFunding(modal,body,catalog,link,artwork);

  const legal = modal.el('section',body,'graphite-about-legal');
  modal.el('h4',legal,'',tr('Лицензии и сторонние компоненты','Licenses and third-party notices'));
  for (const [label,text] of [
    ['Graphite · AGPL-3.0-only',license],
    [tr('Сторонние компоненты · $P+, Detexify, Hershey, Feather','Third-party notices · $P+, Detexify, Hershey, Feather'),notices],
    ['Detexify · ODbL 1.0',detexify],
    ['Feather Icons · MIT',feather]
  ]) {
    const details = modal.el('details',legal);
    modal.el('summary',details,'',label);
    const content = modal.el('div',details,'graphite-about-text',text.trim());
    content.lang = 'en';
    content.tabIndex = 0;
  }
  const footer = modal.el('footer',body,'graphite-about-credits');
  modal.el('span',footer,'',tr('Автор Graphite, CubePen и Noti — Allotrope','Graphite, CubePen and Noti by Allotrope'));
  for (const item of catalog.community) {
    if (item.href) link(modal,footer,item.href,item.id === 'github' ? tr('Исходный код на GitHub','Source on GitHub') : item.label);
  }
}
