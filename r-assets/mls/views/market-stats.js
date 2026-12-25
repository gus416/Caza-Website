/**
 * mls/views/market-stats.js — Market Stats view (v2.16.3). Screen, Branded PDF and share viewer.
 * masthead · Agent Notes · headline tiles · Activity (status mix) · Price distribution · Time on market ·
 * optional Sold price by month · By status table · method note · footer. No map.
 * Every number comes from mls/market-stats.js; a figure without enough data shows "Not enough data" and why.
 * DOM-safe: el()/svgEl()/textContent only.
 */
import { el } from './dom.js';
import { brandHeader, brandFooter } from './common.js';
import { commentaryBlock } from './commentary.js';
import { computeMarketStats } from '../market-stats.js';
import { statusPalette } from '../status-style.js';
import { fmtUSD, fmtNum, fmtPct, localDateISO } from '../format.js';
import { resolveView } from '../property-mode.js';
import { statusBar, histogram, domBuckets, monthlyTrend } from './charts.js';

export const NOT_ENOUGH = 'Not enough data';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function tile(doc, label, stat, fmt, sub, { primary = false } = {}) {
  const ok = stat && isNum(stat.value);
  return el(doc, 'div', { class: `stat-tile${ok ? '' : ' empty'}${primary ? ' primary' : ''}` },
    el(doc, 'div', { class: 'stat-label', text: label }),
    el(doc, 'div', { class: 'stat-value', text: ok ? fmt(stat.value) : NOT_ENOUGH }),
    el(doc, 'div', { class: 'stat-sub', text: ok ? sub || '' : (stat && stat.reason) || '' }));
}

function panel(doc, title, sub, body, cls = '') {
  return el(doc, 'section', { class: `stat-panel ${cls}`.trim() },
    el(doc, 'div', { class: 'stat-panel-head' }, el(doc, 'h3', { class: 'stat-panel-title', text: title }), sub ? el(doc, 'div', { class: 'stat-panel-sub', text: sub }) : null),
    body);
}

function emptyChart(doc, reason) {
  return el(doc, 'div', { class: 'chart-empty' }, el(doc, 'div', { class: 'chart-empty-title', text: NOT_ENOUGH }), el(doc, 'div', { class: 'chart-empty-text', text: reason || '' }));
}

const fmtDom = (v) => `${fmtNum(v, v % 1 ? 1 : 0)} days`;
const cell = (doc, stat, fmt) => (stat && isNum(stat.value) ? el(doc, 'td', { class: 'num', text: fmt(stat.value) }) : el(doc, 'td', { class: 'num na', title: (stat && stat.reason) || NOT_ENOUGH, text: '–' }));

function statusTable(doc, s, mf) {
  const rows = [['closed', 'Sold', 'Sale price', s.sold], ['active', 'Active', 'List price', s.active], ['pending', 'Pending', 'List price', s.pending]].filter(([g]) => s.counts[g] > 0);
  if (s.counts.other) rows.push(['other', 'Other', '', null]);
  const head = ['Status', 'Listings', 'Price basis', 'Median price', 'Average price', 'Median $/SqFt', mf ? 'Median $/Unit' : null, 'Median DOM'].filter(Boolean);
  return el(doc, 'table', { class: 'stat-table' },
    el(doc, 'thead', {}, el(doc, 'tr', {}, head.map((h, i) => el(doc, 'th', { scope: 'col', class: i === 1 || i > 2 ? 'num' : null, text: h })))),
    el(doc, 'tbody', {}, rows.map(([g, label, basis, b]) => el(doc, 'tr', { class: `st-${g}` },
      el(doc, 'th', { scope: 'row' }, el(doc, 'span', { class: `st-dot dot-${g}`, 'aria-hidden': 'true' }), label),
      el(doc, 'td', { class: 'num', text: String(s.counts[g]) }),
      el(doc, 'td', { class: 'basis', text: basis }),
      b ? cell(doc, b.median_price, (v) => fmtUSD(v)) : el(doc, 'td', { class: 'num na', text: '–' }),
      b ? cell(doc, b.avg_price, (v) => fmtUSD(v)) : el(doc, 'td', { class: 'num na', text: '–' }),
      b ? cell(doc, b.median_ppsf, (v) => fmtUSD(v)) : el(doc, 'td', { class: 'num na', text: '–' }),
      mf ? (b ? cell(doc, b.median_ppu, (v) => fmtUSD(v)) : el(doc, 'td', { class: 'num na', text: '–' })) : null,
      b ? cell(doc, b.median_dom, (v) => fmtNum(v, v % 1 ? 1 : 0)) : el(doc, 'td', { class: 'num na', text: '–' })))));
}

/**
 * @param {Document} doc
 * @param {object} report projection (client or agent)
 * @param {object} ctx {mode, branding, print, compiledDate, palette, take, onViewListings, view}
 */
export function renderMarketStats(doc, report, ctx0) {
  const ctx = { ...ctx0, view: ctx0.view || resolveView(report) };
  const asOf = localDateISO(ctx.compiledDate || report.created_at || undefined);
  const s = computeMarketStats(report.listings, { asOf });
  const mf = s.mode === 'multifamily' || ctx.view.propertyMode === 'multifamily';
  const pal = ctx.palette || statusPalette();
  const h = s.headline;
  const listWord = (st) => (st.basis === 'list' ? 'list' : 'sold');
  const subN = (st) => (st.basis === 'list' ? `from ${plural(st.n, 'active listing')}` : `from ${plural(st.n, 'sale')}`);
  const tiles = [
    tile(doc, 'Listings', { value: s.counts.total }, (v) => String(v), [s.counts.closed ? `${s.counts.closed} sold` : '', s.counts.active ? `${s.counts.active} active` : '', s.counts.pending ? `${s.counts.pending} pending` : '', s.counts.other ? `${s.counts.other} other` : ''].filter(Boolean).join(' · ')),
    tile(doc, `Median ${listWord(h.median_price)} price`, h.median_price, (v) => fmtUSD(v), subN(h.median_price), { primary: true }),
    tile(doc, h.median_ppsf.basis === 'list' ? 'Median list $/SqFt' : 'Median $/SqFt', h.median_ppsf, (v) => fmtUSD(v), subN(h.median_ppsf), { primary: true }),
    mf ? tile(doc, h.median_ppu.basis === 'list' ? 'Median list $/Unit' : 'Median $/Unit', h.median_ppu, (v) => fmtUSD(v), subN(h.median_ppu)) : null,
    mf ? tile(doc, 'Median cap rate', h.median_cap, (v) => fmtPct(v), `from ${plural(h.median_cap.n, 'sale')} with NOI`) : null,
    tile(doc, 'Median days on market', h.median_dom, fmtDom, h.median_dom.basis === 'list' ? 'active listings' : 'sold listings'),
    tile(doc, 'List-to-sale', s.list_to_sale, (v) => fmtPct(v, 1), `median of ${plural(s.list_to_sale.n, 'sale')}`),
    tile(doc, 'Months of inventory', s.moi, (v) => `${fmtNum(v, 1)} mo`, "Estimated from this report's listings"),
  ].filter(Boolean);

  // v2.16.7: ctx.chartWidth (share viewer on phones) draws the charts at about their shown size, so tick and bar labels
  // stay readable; the compiler and PDF never pass it (560 screen, 340 print).
  const screenW = Number.isFinite(ctx.chartWidth) && ctx.chartWidth >= 280 && ctx.chartWidth < 560 ? Math.round(ctx.chartWidth) : 560;
  const width = ctx.print ? 340 : screenW;
  const chartH = ctx.print ? 170 : screenW < 560 ? 200 : 210;
  const panels = [
    panel(doc, 'Activity', `${plural(s.counts.total, 'listing')} by status`, statusBar(doc, s.counts, pal, { width: ctx.print ? 340 : screenW }), 'panel-activity'),
    panel(doc, 'Price distribution', s.histogram.basis === 'sold' ? `${plural(s.histogram.n, 'sale')}, sale price` : s.histogram.basis === 'list' ? `${plural(s.histogram.n, 'listing')}, list price` : '',
      s.histogram.bins.length ? histogram(doc, s.histogram, { width, height: chartH, print: !!ctx.print }) : emptyChart(doc, s.histogram.reason), 'panel-hist'),
    panel(doc, 'Time on market', s.dom_buckets.buckets.length ? `${plural(s.dom_buckets.n, 'listing')}, days on market` : '',
      s.dom_buckets.buckets.length ? domBuckets(doc, s.dom_buckets, { width, height: chartH, print: !!ctx.print }) : emptyChart(doc, s.dom_buckets.reason), 'panel-dom'),
    s.monthly ? panel(doc, 'Sold price by month', 'Median sale price · number of sales', monthlyTrend(doc, s.monthly, { width, height: chartH, print: !!ctx.print }), 'panel-trend') : null,
  ].filter(Boolean);

  const lts = s.list_to_orig && isNum(s.list_to_orig.value) ? ` Sold listings closed at a median ${fmtPct(s.list_to_sale.value, 1)} of their final list price and ${fmtPct(s.list_to_orig.value, 1)} of their original list price.` : '';
  const moiNote = isNum(s.moi.value) ? ` Months of inventory is an estimate: ${plural(s.moi.active, 'active listing')} against the pace of ${plural(s.moi.n, 'sale')} in this report over ${fmtNum(s.moi.months, 1)} months.` : '';

  return el(doc, 'div', { class: `report-view market-stats mode-${ctx.mode} property-${ctx.view.propertyMode}${mf ? ' stats-mf' : ''}`, dataset: { view: 'market_stats' } },
    brandHeader(doc, report, ctx),
    commentaryBlock(doc, report, { print: ctx.print, brokerName: ctx.branding && ctx.branding.name, ...(ctx.take || {}) }),
    el(doc, 'section', { class: 'stats-section', 'aria-label': 'Market statistics' },
      el(doc, 'div', { class: 'section-head' },
        el(doc, 'div', { class: 'section-heading' },
          el(doc, 'div', { class: 'section-eyebrow', text: 'Market snapshot' }),
          el(doc, 'h2', { class: 'section-title', text: 'Market statistics' }),
          el(doc, 'div', { class: 'section-sub', text: `${plural(s.counts.total, 'listing')} in this report` })),
        !ctx.print && typeof ctx.onViewListings === 'function'
          ? el(doc, 'div', { class: 'section-actions' }, el(doc, 'button', { type: 'button', class: 'btn text small-btn view-listings', text: 'View listings', on: { click: () => ctx.onViewListings() } })) : null),
      el(doc, 'div', { class: `stat-tiles tiles-${tiles.length}` }, tiles),
      el(doc, 'div', { class: `stat-panels panels-${panels.length}` }, panels),
      s.counts.total ? el(doc, 'section', { class: 'stat-panel panel-table' },
        el(doc, 'div', { class: 'stat-panel-head' }, el(doc, 'h3', { class: 'stat-panel-title', text: 'By status' })),
        el(doc, 'div', { class: 'table-wrap' }, statusTable(doc, s, mf))) : null,
      el(doc, 'p', { class: 'stats-method', text: `Figures are computed from the ${plural(s.counts.total, 'listing')} in this report, not the whole market. Sold figures use sale prices; active and pending figures use list prices. A median or average needs at least 3 listings.${lts}${moiNote}` }),
      s.notes.length ? el(doc, 'p', { class: 'stats-method', text: s.notes.join(' ') }) : null),
    brandFooter(doc, report, ctx));
}
