import wordmark from '../../docs/assets/allotrope-wordmark.svg' with { type: 'text' };
import mark from '../../docs/assets/graphite-mark.svg' with { type: 'text' };
import markLight from '../../docs/assets/graphite-mark-inverted.svg' with { type: 'text' };
import support from '../../docs/assets/support-allotrope.svg' with { type: 'text' };
import supportLight from '../../docs/assets/support-allotrope-light.svg' with { type: 'text' };
import license from '../../LICENSE' with { type: 'text' };
import notices from '../../docs/THIRD_PARTY_NOTICES.md' with { type: 'text' };
import detexify from '../../DETEXIFY-ODbL.txt' with { type: 'text' };
import feather from '../../FEATHER-LICENSE.txt' with { type: 'text' };

const {tr} = require('../../engine/i18n');
const {drawChart} = require('../onboarding/funding');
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

  const funding = modal.el('div',body,'graphite-about-funding');
  const chart = modal.ownerDoc.createElementNS('http://www.w3.org/2000/svg','svg');
  chart.setAttribute('class','graphite-funding');
  chart.setAttribute('viewBox','0 0 270 320');
  chart.setAttribute('role','img');
  chart.setAttribute('fill','none');
  chart.setAttribute('stroke-linecap','round');
  chart.setAttribute('stroke-linejoin','round');
  funding.appendChild(chart);
  modal.disposables.push({destroy:plugin.funding.subscribe(feed => drawChart(chart,feed))});

  const callout = modal.el('div',funding,'graphite-about-callout');
  modal.el('p',callout,'',tr('Graphite бесплатный. Ваша поддержка помогает покупать устройства для тестирования и адаптировать рисование пером для Android и iPad.',
    'Graphite is free. Your support helps fund test devices and bring responsive pen input to Android and iPad.'));
  const donate = link(modal,callout,catalog.support.href,null,'graphite-about-support');
  donate.setAttribute('aria-label',tr('Поддержать Allotrope на Lava.top','Support Allotrope on Lava.top'));
  artwork(modal,donate,support,'','graphite-about-dark');
  artwork(modal,donate,supportLight,'','graphite-about-light');
  modal.el('p',callout,'graphite-about-hint',tr('В комментарии к переводу укажите, что хотите поддержать: #Core, #Android или #iPad.',
    'Add #Core, #Android or #iPad to your donation comment to choose what to support.'));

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
  const github = catalog.community.find(item => item.id === 'github');
  link(modal,footer,github.href,tr('Исходный код на GitHub','Source on GitHub'));
}
