/**
 * mls/views/charts.js — small inline SVG charts for the Market Stats view (v2.16.3). Screen, PDF and share viewer.
 * CSP-safe: built with createElementNS through svgEl(); presentation by attributes and classes only (no style
 * attributes, no gradients, no drop shadows). Every chart has role="img" + an aria-label that states the numbers,
 * and direct value labels instead of a legend. Fixed viewBox, so print scales it cleanly.
 */
import { el, svgEl } from './dom.js';
import { GROUP_LABELS } from '../status-style.js';
import { fmtShortUSD } from '../market-stats.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r1 = (v) => Math.round(v * 10) / 10;

/**
 * Status mix: one stacked horizontal bar + a labeled count list (color is never the only signal).
 * @param {{active:number,pending:number,closed:number,other:number}} counts
 * @param {object} palette statusPalette()
 */
export function statusBar(doc, counts, palette, { width = 560, height = 18 } = {}) {
  const groups = ['active', 'pending', 'closed', 'other'].filter((g) => (counts[g] || 0) > 0);
  const total = groups.reduce((t, g) => t + counts[g], 0);
  const summary = groups.map((g) => `${GROUP_LABELS[g]} ${counts[g]}`).join(', ');
  const svg = svgEl(doc, 'svg', { class: 'chart chart-status', viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': total ? `Listings by status: ${summary}` : 'No listings' });
  if (!total) svg.appendChild(svgEl(doc, 'rect', { class: 'chart-track', x: '0', y: '0', width: String(width), height: String(height), rx: '4' }));
  let x = 0;
  groups.forEach((g, i) => {
    const w = (counts[g] / total) * width;
    svg.appendChild(svgEl(doc, 'rect', { class: `chart-seg seg-${g}`, x: String(r1(x)), y: '0', width: String(r1(Math.max(0, w - (i < groups.length - 1 ? 2 : 0)))), height: String(height), rx: '3', fill: palette ? palette[g] : null }));
    x += w;
  });
  const list = el(doc, 'ul', { class: 'status-counts' }, ['active', 'pending', 'closed', 'other'].filter((g) => g !== 'other' || counts.other).map((g) => el(doc, 'li', { class: `status-count sc-${g}${counts[g] ? '' : ' zero'}` },
    el(doc, 'span', { class: 'sc-dot', 'aria-hidden': 'true' }, svgEl(doc, 'svg', { viewBox: '0 0 10 10', width: '10', height: '10' }, svgEl(doc, 'circle', { cx: '5', cy: '5', r: '5', fill: palette ? palette[g] : null }))),
    el(doc, 'span', { class: 'sc-label', text: GROUP_LABELS[g] }),
    el(doc, 'span', { class: 'sc-num', text: String(counts[g] || 0) }),
    total ? el(doc, 'span', { class: 'sc-pct', text: `${Math.round(((counts[g] || 0) / total) * 100)}%` }) : null)));
  return el(doc, 'div', { class: 'chart-wrap status-chart' }, svg, list);
}

/**
 * Vertical bar chart (one brand hue) with the count on each bar and a category label under it.
 * @param {{label:string, count:number}[]} items
 * @param {{width?:number, height?:number, ariaLabel:string, unit?:string, cls?:string}} opts
 */
export function barChart(doc, items, { width = 560, height = 210, ariaLabel = '', cls = '' } = {}) {
  const padT = 22, padB = 34, padX = 6;
  const max = Math.max(1, ...items.map((i) => i.count));
  const n = Math.max(1, items.length);
  const slot = (width - padX * 2) / n;
  const bw = Math.min(64, slot * 0.68);
  const plotH = height - padT - padB;
  const svg = svgEl(doc, 'svg', { class: `chart chart-bars ${cls}`.trim(), viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': ariaLabel });
  svg.appendChild(svgEl(doc, 'line', { class: 'chart-base', x1: String(padX), x2: String(width - padX), y1: String(height - padB + 0.5), y2: String(height - padB + 0.5) }));
  items.forEach((it, i) => {
    const h = it.count ? Math.max(3, (it.count / max) * plotH) : 0;
    const cx = padX + slot * i + slot / 2;
    const y = height - padB - h;
    if (h) svg.appendChild(svgEl(doc, 'rect', { class: `chart-bar${it.count === max ? ' is-max' : ''}`, x: String(r1(cx - bw / 2)), y: String(r1(y)), width: String(r1(bw)), height: String(r1(h)), rx: '3' }));
    svg.appendChild(svgEl(doc, 'text', { class: `chart-value${it.count ? '' : ' zero'}`, x: String(r1(cx)), y: String(r1((h ? y : height - padB) - 7)), 'text-anchor': 'middle' }, String(it.count)));
    svg.appendChild(svgEl(doc, 'text', { class: 'chart-label', x: String(r1(cx)), y: String(height - padB + 18), 'text-anchor': 'middle' }, it.label));
  });
  return svg;
}

/** Price distribution histogram from computeMarketStats().histogram. */
export function histogram(doc, h, opts = {}) {
  const items = (h.bins || []).map((b) => ({ label: b.label.replace(' to ', '–'), count: b.count }));
  const what = h.basis === 'sold' ? 'sold prices' : 'list prices';
  const aria = `Distribution of ${h.n} ${what}: ${(h.bins || []).map((b) => `${b.label}, ${b.count}`).join('; ')}`;
  return barChart(doc, items, { ...opts, ariaLabel: aria, cls: 'chart-hist' });
}

/** Days on market buckets from computeMarketStats().dom_buckets. */
export function domBuckets(doc, d, opts = {}) {
  const items = (d.buckets || []).map((b) => ({ label: `${b.label} days`, count: b.count }));
  const aria = `Days on market for ${d.n} listings: ${(d.buckets || []).map((b) => `${b.label} days, ${b.count}`).join('; ')}`;
  return barChart(doc, items, { ...opts, ariaLabel: aria, cls: 'chart-dom' });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (ym) => { const [y, m] = ym.split('-').map(Number); return `${MONTHS[m - 1]} ${String(y).slice(2)}`; };

/** Median sold price by month (dots + line, value on each dot). Only called when computeMarketStats().monthly exists. */
export function monthlyTrend(doc, monthly, { width = 560, height = 210 } = {}) {
  const pts = (monthly && monthly.months) || [];
  const padL = 14, padR = 14, padT = 28, padB = 34;
  const vals = pts.map((p) => p.median).filter(isNum);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo || Math.max(1, hi * 0.1);
  const xOf = (i) => padL + (pts.length === 1 ? (width - padL - padR) / 2 : (i * (width - padL - padR)) / (pts.length - 1));
  const yOf = (v) => padT + (1 - (v - lo) / span) * (height - padT - padB);
  const aria = `Median sold price by month: ${pts.map((p) => `${monthLabel(p.month)} ${fmtShortUSD(p.median)} (${p.count} sales)`).join('; ')}`;
  const svg = svgEl(doc, 'svg', { class: 'chart chart-trend', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': aria });
  svg.appendChild(svgEl(doc, 'line', { class: 'chart-base', x1: String(padL), x2: String(width - padR), y1: String(height - padB + 0.5), y2: String(height - padB + 0.5) }));
  if (pts.length > 1) svg.appendChild(svgEl(doc, 'path', { class: 'chart-line', d: pts.map((p, i) => `${i ? 'L' : 'M'}${r1(xOf(i))} ${r1(yOf(p.median))}`).join(' '), fill: 'none' }));
  pts.forEach((p, i) => {
    svg.appendChild(svgEl(doc, 'circle', { class: 'chart-dot', cx: String(r1(xOf(i))), cy: String(r1(yOf(p.median))), r: '4' }));
    svg.appendChild(svgEl(doc, 'text', { class: 'chart-value', x: String(r1(xOf(i))), y: String(r1(yOf(p.median) - 10)), 'text-anchor': 'middle' }, fmtShortUSD(p.median)));
    svg.appendChild(svgEl(doc, 'text', { class: 'chart-label', x: String(r1(xOf(i))), y: String(height - padB + 18), 'text-anchor': 'middle' }, `${monthLabel(p.month)} · ${p.count}`));
  });
  return svg;
}
