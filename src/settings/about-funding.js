import support from '../../docs/assets/support-allotrope.svg' with { type: 'text' };
import supportLight from '../../docs/assets/support-allotrope-light.svg' with { type: 'text' };
const {tr}=require('../../engine/i18n');
const {drawChart}=require('./funding-chart');

export function mountFunding(modal,body,catalog,link,artwork){
  const funding = modal.el('div',body,'graphite-about-funding');
  const chart = modal.ownerDoc.createElementNS('http://www.w3.org/2000/svg','svg');
  chart.setAttribute('class','graphite-funding');
  chart.setAttribute('viewBox','0 0 270 320');
  chart.setAttribute('role','img');
  chart.setAttribute('fill','none');
  chart.setAttribute('stroke-linecap','round');
  chart.setAttribute('stroke-linejoin','round');
  funding.appendChild(chart);
  modal.disposables.push({destroy:modal.plugin.funding.subscribe(feed => drawChart(chart,feed))});
  const callout = modal.el('div',funding,'graphite-about-callout');
  modal.el('p',callout,'',tr('Graphite бесплатный. Ваша поддержка помогает покупать устройства для тестирования и адаптировать рисование пером для Android и iPad.',
    'Graphite is free. Your support helps fund test devices and bring responsive pen input to Android and iPad.'));
  const donate = link(modal,callout,catalog.support.href,null,'graphite-about-support');
  donate.setAttribute('aria-label',tr('Поддержать Allotrope на Lava.top','Support Allotrope on Lava.top'));
  artwork(modal,donate,support,'','graphite-about-dark');
  artwork(modal,donate,supportLight,'','graphite-about-light');
  modal.el('p',callout,'graphite-about-hint',tr('В комментарии к переводу укажите, что хотите поддержать: #Core, #Android или #iPad.',
    'Add #Core, #Android or #iPad to your donation comment to choose what to support.'));
}
