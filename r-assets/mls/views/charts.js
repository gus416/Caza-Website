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

/* ---- text metrics (no DOM measuring: works in print, the share viewer and Node). Inter-ish advance per char, in em. */
const SCREEN_FS = { value: 12, label: 10.5, sub: 9.5, tick: 10 };
const PRINT_FS = { value: 10, label: 8.5, sub: 7.6, tick: 8 };
const ADV = (ch) => (/[0-9$]/.test(ch) ? 0.6 : /[MKWm]/.test(ch) ? 0.78 : /[.,:' ]/.test(ch) ? 0.3 : /[–-]/.test(ch) ? 0.55 : /[A-Z]/.test(ch) ? 0.66 : 0.54);
/** Estimated rendered width of `text` at `fs` px (deliberately generous, so layout errs on the roomy side). */
export function textWidth(text, fs) { let w = 0; for (const ch of String(text)) w += ADV(ch); return w * fs; }
const fsFor = (print) => (print ? PRINT_FS : SCREEN_FS);

/**
 * Vertical bar chart (one brand hue) with the count on each bar and a category label under it.
 * Labels that are wider than their slot wrap to two lines (item.parts = [line1, line2]); the second line is quieter.
 * @param {{label:string, count:number, parts?:string[]}[]} items
 * @param {{width?:number, height?:number, ariaLabel:string, cls?:string, print?:boolean}} opts
 */
export function barChart(doc, items, { width = 560, height = 210, ariaLabel = '', cls = '', print = false } = {}) {
  const fs = fsFor(print);
  const padX = 6;
  const n = Math.max(1, items.length);
  const slot = (width - padX * 2) / n;
  const fits = (t, f) => textWidth(t, f) <= slot - 6;
  const twoLine = items.some((it) => !fits(it.label, fs.label)) && items.every((it) => it.parts && it.parts.length === 2);
  const lineGap = Math.round(fs.label * 1.25);
  const padT = Math.round(fs.value + 10), padB = Math.round(fs.label + 16 + (twoLine ? lineGap : 0));
  const max = Math.max(1, ...items.map((i) => i.count));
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
    const ly = height - padB + Math.round(fs.label + 7);
    if (twoLine) {
      svg.appendChild(svgEl(doc, 'text', { class: 'chart-label', x: String(r1(cx)), y: String(ly), 'text-anchor': 'middle' }, it.parts[0]));
      svg.appendChild(svgEl(doc, 'text', { class: 'chart-label chart-sublabel', x: String(r1(cx)), y: String(ly + lineGap), 'text-anchor': 'middle' }, it.parts[1]));
    } else {
      svg.appendChild(svgEl(doc, 'text', { class: 'chart-label', x: String(r1(cx)), y: String(ly), 'text-anchor': 'middle' }, it.label));
    }
  });
  return svg;
}

/** Price distribution histogram from computeMarketStats().histogram. Narrow slots (the PDF) get "$500K" over "to $600K". */
export function histogram(doc, h, opts = {}) {
  const items = (h.bins || []).map((b) => {
    const [lo, hi] = String(b.label).split(' to ');
    return { label: b.label.replace(' to ', '–'), count: b.count, parts: hi ? [lo, `to ${hi}`] : null };
  });
  const what = h.basis === 'sold' ? 'sold prices' : 'list prices';
  const aria = `Distribution of ${h.n} ${what}: ${(h.bins || []).map((b) => `${b.label}, ${b.count}`).join('; ')}`;
  return barChart(doc, items, { ...opts, ariaLabel: aria, cls: 'chart-hist' });
}

/** Days on market buckets from computeMarketStats().dom_buckets. */
export function domBuckets(doc, d, opts = {}) {
  const items = (d.buckets || []).map((b) => ({ label: `${b.label} days`, count: b.count, parts: [String(b.label), 'days'] }));
  const aria = `Days on market for ${d.n} listings: ${(d.buckets || []).map((b) => `${b.label} days, ${b.count}`).join('; ')}`;
  return barChart(doc, items, { ...opts, ariaLabel: aria, cls: 'chart-dom' });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2024-08" → "Aug 2024" */
export const monthLabel = (ym) => { const [y, m] = String(ym).split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; };
export const salesLabel = (n) => `${n} ${n === 1 ? 'sale' : 'sales'}`;

/**
 * Y domain for prices: headroom above and below (the lowest point never sits on the baseline), rounded to nice ticks
 * (1, 2, 5 × 10^k; at least $1K so fmtShortUSD tick labels are exact). Returns {lo, hi, step, ticks}.
 */
export function niceDomain(values, { targetTicks = 4 } = {}) {
  const v = values.filter(isNum);
  let min = Math.min(...v), max = Math.max(...v);
  if (!v.length) { min = 0; max = 1; }
  const pad = Math.max((max - min) * 0.18, Math.abs(max) * 0.04, 1);
  const lo0 = Math.max(0, min - pad), hi0 = max + pad;
  const raw = (hi0 - lo0) / targetTicks;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  let step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
  if (max >= 1e4) step = Math.max(step, 1000);
  let lo = Math.floor(lo0 / step) * step, hi = Math.ceil(hi0 / step) * step;
  if (lo >= min && lo - step >= 0) lo -= step;
  if (hi <= max) hi += step;
  const ticks = [];
  for (let t = lo; t <= hi + step / 2; t += step) ticks.push(Math.round(t));
  return { lo, hi, step, ticks };
}

const boxHit = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/**
 * Median sold price by month. Only called when computeMarketStats().monthly exists (>= 3 months with >= 2 sales).
 * Clean line + small filled markers with a surface ring; quiet gridlines and y ticks; the latest value (and the high
 * and low when they fit) as direct labels, placed to avoid the line, markers, edges, axis and each other; every point
 * has an SVG <title> tooltip; aria-label states every month. X labels "Aug 2024" over a quieter "5 sales", thinned so
 * they never overlap (the latest month is always labeled).
 */
export function monthlyTrend(doc, monthly, { width = 560, height = 210, print = false } = {}) {
  const fs = fsFor(print);
  const pts = ((monthly && monthly.months) || []).filter((p) => isNum(p.median));
  const n = pts.length;
  const dom = niceDomain(pts.map((p) => p.median));
  const tickText = dom.ticks.map((t) => fmtShortUSD(t));
  const padL = Math.ceil(Math.max(...tickText.map((t) => textWidth(t, fs.tick)), 20) + 10);
  const padR = 4;
  const padT = Math.round(fs.value + 8);
  const lineGap = Math.round(fs.label * 1.2);
  const padB = Math.round(fs.label + lineGap + 12);
  const plotT = padT, plotB = height - padB;
  // Inner inset: the first / last point sits far enough in that its x label (and a value label) never clips.
  const xLabelW = Math.max(...pts.map((p) => Math.max(textWidth(monthLabel(p.month), fs.label), textWidth(salesLabel(p.count), fs.sub))), 0);
  const valW = Math.max(...pts.map((p) => textWidth(fmtShortUSD(p.median), fs.value)), 0);
  const inset = Math.ceil(Math.max(xLabelW, valW) / 2 + 6);
  const x0 = padL + inset, x1 = width - padR - inset;
  const xOf = (i) => (n <= 1 ? (x0 + x1) / 2 : x0 + (i * (x1 - x0)) / (n - 1));
  const yOf = (v) => plotT + (1 - (v - dom.lo) / (dom.hi - dom.lo)) * (plotB - plotT);
  const P = pts.map((p, i) => ({ ...p, x: r1(xOf(i)), y: r1(yOf(p.median)) }));
  const aria = `Median sold price by month: ${pts.map((p) => `${monthLabel(p.month)} ${fmtShortUSD(p.median)} (${salesLabel(p.count)})`).join('; ')}`;
  const svg = svgEl(doc, 'svg', { class: 'chart chart-trend', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': aria });

  // grid + y ticks (recessive); the bottom tick is the baseline
  dom.ticks.forEach((t, i) => {
    const y = r1(yOf(t)) + 0.5;
    svg.appendChild(svgEl(doc, 'line', { class: i === 0 ? 'chart-base' : 'chart-grid', x1: String(padL), x2: String(width - padR), y1: String(y), y2: String(y) }));
    svg.appendChild(svgEl(doc, 'text', { class: 'chart-tick', x: String(padL - 8), y: String(r1(y + fs.tick * 0.35)), 'text-anchor': 'end' }, tickText[i]));
  });

  // area wash + line
  if (n > 1) {
    const line = P.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');
    svg.appendChild(svgEl(doc, 'path', { class: 'chart-area', opacity: '0.06', d: `${line} L${P[n - 1].x} ${r1(plotB)} L${P[0].x} ${r1(plotB)} Z` }));
    svg.appendChild(svgEl(doc, 'path', { class: 'chart-line', d: line, fill: 'none' }));
  }

  // markers with a tooltip each (and a larger invisible hit target). Dense series (many months in a narrow chart)
  // keep only the latest marker visible, so the line stays clean; every point keeps its tooltip.
  const last = n - 1;
  const step = n > 1 ? (x1 - x0) / (n - 1) : Infinity;
  const showDots = step >= 16;
  const hitR = String(r1(Math.max(4, Math.min(11, step / 2))));
  P.forEach((p, i) => {
    const tip = `${monthLabel(p.month)}: median ${fmtShortUSD(p.median)} · ${salesLabel(p.count)}`;
    svg.appendChild(svgEl(doc, 'g', { class: `chart-pt${i === last ? ' is-latest' : ''}` },
      svgEl(doc, 'title', {}, tip),
      svgEl(doc, 'circle', { class: 'chart-hit', fill: 'transparent', cx: String(p.x), cy: String(p.y), r: hitR }),
      showDots || i === last ? svgEl(doc, 'circle', { class: 'chart-dot', cx: String(p.x), cy: String(p.y), r: i === last ? '4' : '3' }) : null));
  });

  // direct value labels: latest always; the high and low too when they find a clear spot
  const obstacles = [];
  for (const p of P) obstacles.push({ x0: p.x - 5, x1: p.x + 5, y0: p.y - 5, y1: p.y + 5 });
  const segs = P.slice(1).map((p, i) => [P[i], p]);
  const hitsLine = (b) => segs.some(([a, c]) => {
    for (let k = 0; k <= 24; k++) { const x = a.x + ((c.x - a.x) * k) / 24, y = a.y + ((c.y - a.y) * k) / 24; if (x > b.x0 - 2 && x < b.x1 + 2 && y > b.y0 - 2 && y < b.y1 + 2) return true; }
    return false;
  });
  const bounds = { x0: 0, x1: width, y0: 0, y1: plotB - 2 };
  const place = (p) => {
    const text = fmtShortUSD(p.median);
    const w = textWidth(text, fs.value), h = fs.value;
    const mk = (anchor, tx, ty) => {
      const bx = anchor === 'middle' ? tx - w / 2 : anchor === 'end' ? tx - w : tx;
      return { anchor, tx, ty, box: { x0: bx, x1: bx + w, y0: ty - h * 0.78, y1: ty + h * 0.18 } };
    };
    // above, below, then beside the point (left first: the latest point sits at the right)
    const order = [mk('middle', p.x, p.y - 10), mk('middle', p.x, p.y + 10 + h * 0.78), mk('end', p.x - 9, p.y + h * 0.3), mk('start', p.x + 9, p.y + h * 0.3)];
    for (const c of order) {
      const b = c.box;
      if (b.x0 < bounds.x0 + 1 || b.x1 > bounds.x1 - 1 || b.y0 < bounds.y0 + 1 || b.y1 > bounds.y1) continue;
      if (b.x0 < padL) continue; // never over the y tick labels
      if (obstacles.some((o) => boxHit(o, b)) || hitsLine(b)) continue;
      obstacles.push(b);
      return c;
    }
    return null;
  };
  const want = [last];
  const hiI = P.reduce((m, p, i) => (p.median > P[m].median ? i : m), 0);
  const loI = P.reduce((m, p, i) => (p.median < P[m].median ? i : m), 0);
  // high / low only when they say something new (a flat series gets just the latest value)
  if (n > 2) for (const i of [hiI, loI]) if (!want.some((j) => fmtShortUSD(P[j].median) === fmtShortUSD(P[i].median))) want.push(i);
  for (const i of want) {
    const c = place(P[i]);
    if (!c) continue;
    svg.appendChild(svgEl(doc, 'text', { class: `chart-value chart-point-value${i === last ? ' is-latest' : ''}`, x: String(r1(c.tx)), y: String(r1(c.ty)), 'text-anchor': c.anchor, 'aria-hidden': 'true' }, fmtShortUSD(P[i].median)));
  }

  // x labels: thinned from the latest month backwards so they never overlap
  const every = Math.max(1, Math.ceil((xLabelW + 10) / step));
  const ly = plotB + Math.round(fs.label + 6);
  P.forEach((p, i) => {
    if ((last - i) % every !== 0) return;
    svg.appendChild(svgEl(doc, 'text', { class: 'chart-label', x: String(p.x), y: String(ly), 'text-anchor': 'middle' }, monthLabel(p.month)));
    svg.appendChild(svgEl(doc, 'text', { class: 'chart-label chart-sublabel', x: String(p.x), y: String(ly + lineGap), 'text-anchor': 'middle' }, salesLabel(p.count)));
  });
  return svg;
}
