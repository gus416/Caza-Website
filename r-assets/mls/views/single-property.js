/**
 * mls/views/single-property.js — single_property archetype (SPEC §4.1):
 * brand header · hero · investor card · carrying costs · regional chips · highlights/remarks ·
 * locator map · agent footer. Shared by screen and print. DOM-safe: no HTML-string sinks.
 */
import { el } from './dom.js';
import { brandHeader, brandFooter, listingCard } from './common.js';
import { resolveView } from '../property-mode.js';
import { commentaryBlock } from './commentary.js';

export function renderSingleProperty(doc, report, ctx0) {
  const ctx = { ...ctx0, view: ctx0.view || resolveView(report) };
  const l = report.listings.find((x) => x.role !== 'subject') || report.listings[0];
  if (!l) return el(doc, 'div', { class: 'report-view empty', text: 'No listing found in this report.' });
  return el(doc, 'div', { class: `report-view single-property mode-${ctx.mode} property-${ctx.view.propertyMode}${ctx.view.investor ? ' investor-on' : ' investor-off'}`, dataset: { propertyMode: ctx.view.propertyMode, investor: ctx.view.investor ? 'on' : 'off' } },
    brandHeader(doc, report, ctx),
    commentaryBlock(doc, report, { print: ctx.print, brokerName: ctx.branding && ctx.branding.name, ...(ctx.take || {}) }),
    el(doc, 'div', { class: ctx.print ? 'single-print' : 'split' },
      el(doc, 'div', { class: 'split-table' }, listingCard(doc, l, { ...ctx, showFlags: !ctx.print })),
      el(doc, 'div', { class: 'split-map map-slot locator' }, ctx.mapNode || null)),
    brandFooter(doc, report, ctx));
}
