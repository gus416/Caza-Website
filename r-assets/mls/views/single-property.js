/**
 * mls/views/single-property.js — single_property archetype (SPEC §4.1):
 * brand header · hero · investor card · carrying costs · regional chips · highlights/remarks ·
 * full-width locator map · single footer. Shared by screen and print. DOM-safe: no HTML-string sinks.
 */
import { el } from './dom.js';
import { brandHeader, brandFooter, listingCard } from './common.js';
import { resolveView } from '../property-mode.js';
import { commentaryBlock } from './commentary.js';

/** The one listing a Single Property report shows (the first comp, else the subject). Also the only map pin (B14). */
export function singlePropertyListing(report) {
  const ls = (report && report.listings) || [];
  return ls.find((x) => x.role !== 'subject') || ls[0] || null;
}

export function renderSingleProperty(doc, report, ctx0) {
  const ctx = { ...ctx0, view: ctx0.view || resolveView(report) };
  const l = singlePropertyListing(report);
  if (!l) return el(doc, 'div', { class: 'report-view empty', text: 'No listing found in this report.' });
  return el(doc, 'div', { class: `report-view single-property mode-${ctx.mode} property-${ctx.view.propertyMode}${ctx.view.investor ? ' investor-on' : ' investor-off'}`, dataset: { propertyMode: ctx.view.propertyMode, investor: ctx.view.investor ? 'on' : 'off' } },
    brandHeader(doc, report, ctx),
    commentaryBlock(doc, report, { print: ctx.print, brokerName: ctx.branding && ctx.branding.name, ...(ctx.take || {}) }),
    el(doc, 'div', { class: ctx.print ? 'single-print' : 'single-screen' },
      el(doc, 'div', { class: 'listings-pane single-pane' }, listingCard(doc, l, { ...ctx, showFlags: !ctx.print })),
      ctx.print && !ctx.mapNode ? null : el(doc, 'div', { class: `map-band locator${ctx.print ? ' print-map' : ''}` }, el(doc, 'div', { class: 'split-map map-slot locator' }, ctx.mapNode || null))),
    brandFooter(doc, report, ctx));
}
