/**
 * mls/market-stats.js — Market Stats math (v2.16.3). PURE: no DOM, no chrome.*.
 *
 * Everything is computed from the listings in the report (never "the market"), and nothing is ever invented: every
 * stat is `{ value, n }` or `{ value: null, n, reason }`, and the views show "Not enough data" with the reason.
 *
 * Rules:
 *  - comps = listings that are not the subject. Groups from statusGroup(): active (incl. coming soon), pending (incl.
 *    contingent), closed (sold; leased counts here but is excluded from price stats), other.
 *  - A median or an average needs at least 3 valid values. Counts always show (0 is a real count).
 *  - Sold prices and list prices are never blended into one number.
 *  - List-to-sale: median of close / list over closed rows with both > 0 and a ratio within 0.5..1.5 (n ≥ 3).
 *  - Months of inventory: ≥ 1 active and ≥ 3 closed rows whose close dates span ≥ 30 days. Window = earliest close
 *    date → asOf (the compile date when it is within 90 days of the latest close, else the latest close); months = days / 30.4375; rate = closed in window / months;
 *    MOI = active / rate (1 decimal). Labeled as an estimate from this report's listings.
 *  - Price distribution: sold prices when n ≥ 5, else list prices when n ≥ 5. 4 to 6 bins, step from
 *    {1, 2, 2.5, 5} × 10^k.
 *  - Days on market buckets (0-30, 31-60, 61-90, 91+): n ≥ 5.
 *  - Sold by month: only with ≥ 3 calendar months that each have ≥ 2 sales.
 */
import { xlMedian, xlAverage, unitsOf, daysBetween } from './derive.js';
import { statusGroup } from './status-style.js';
import { detectPropertyMode } from './property-mode.js';

export const MIN_STAT_N = 3;
export const MIN_CHART_N = 5;
export const DAYS_PER_MONTH = 30.4375;
export const ASOF_MAX_GAP_DAYS = 90;
export const DOM_BUCKETS = Object.freeze([[0, 30, '0 to 30'], [31, 60, '31 to 60'], [61, 90, '61 to 90'], [91, Infinity, '91+']]);

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const pos = (v) => isNum(v) && v > 0;
const GROUP_WORD = { closed: 'sold', active: 'active', pending: 'pending', all: '' };

/** "Needs 3 sold listings, this report has 1" */
export function needsReason(min, n, word, unit = 'listings') {
  const w = word ? `${word} ` : '';
  return `Needs ${min} ${w}${unit}, this report has ${n}`;
}

/** Stat helper: median / average of values with the n ≥ 3 rule. */
function stat(values, kind, word, min = MIN_STAT_N, unit = 'listings') {
  const v = values.filter(isNum);
  if (v.length < min) return { value: null, n: v.length, reason: needsReason(min, v.length, word, unit) };
  return { value: kind === 'avg' ? xlAverage(v) : xlMedian(v), n: v.length };
}

const closePrice = (l) => (pos(l.prices && l.prices.close) ? l.prices.close : null);
const listPrice = (l) => (pos(l.prices && l.prices.list) ? l.prices.list : null);
const ppsf = (price, l) => (pos(price) && pos(l.sqft) ? price / l.sqft : null);

/** Per-group block: price, $/SqFt, DOM medians (+ average price, $/Unit, cap for income). */
function groupBlock(rows, priceOf, word) {
  const prices = rows.map(priceOf);
  return {
    count: rows.length,
    median_price: stat(prices, 'median', word),
    avg_price: stat(prices, 'avg', word),
    median_ppsf: stat(rows.map((l) => ppsf(priceOf(l), l)), 'median', word),
    median_dom: stat(rows.map((l) => (isNum(l.dom) && l.dom >= 0 ? l.dom : null)), 'median', word),
    median_ppu: stat(rows.map((l) => { const u = unitsOf(l); const p = priceOf(l); return pos(p) && pos(u) ? p / u : null; }), 'median', word),
    median_cap: stat(rows.map((l) => { const p = priceOf(l); const noi = l.income && l.income.noi; return pos(p) && isNum(noi) && noi > 0 ? noi / p : null; }), 'median', word),
  };
}

/** Nice bin step: smallest {1, 2, 2.5, 5} × 10^k giving ≤ 6 bins (and ≥ 4 when the spread allows). */
export function binStep(min, max) {
  const span = Math.max(0, max - min);
  if (span === 0) return Math.max(1, Math.pow(10, Math.floor(Math.log10(Math.max(1, Math.abs(max)))) - 1));
  const steps = [];
  for (let k = Math.floor(Math.log10(span / 6)) - 1; k <= Math.ceil(Math.log10(span)) + 1; k++) for (const m of [1, 2, 2.5, 5]) steps.push(m * Math.pow(10, k));
  steps.sort((a, b) => a - b);
  const count = (s) => Math.floor(max / s) - Math.floor(min / s) + 1;
  const ok = steps.filter((s) => count(s) <= 6);
  return ok.find((s) => count(s) >= 4) || ok[0] || steps[steps.length - 1];
}

/** "$2.5K", "$12K", "$900K", "$1.0M", "$1.25M". v2.16.4 (N10): 999,600 → "$1.0M" (never "$1000K"); under 10K keeps one decimal. */
export function fmtShortUSD(v) {
  if (!isNum(v)) return '';
  const a = Math.abs(v);
  const toM = (x) => { const m = x / 1e6; return `$${m.toFixed(Math.round(m * 100) % 10 === 0 ? 1 : 2)}M`; };
  if (a >= 1e6 || Math.round(a / 1e3) >= 1000) return toM(a);
  if (a >= 1e3) {
    const k1 = Math.round(a / 100) / 10;
    return k1 < 10 && k1 % 1 ? `$${k1.toFixed(1)}K` : `$${Math.round(a / 1e3)}K`;
  }
  return `$${Math.round(a)}`;
}

/** Histogram bins [lo, hi) with the top bin closed on the right. Bin counts always sum to values.length. */
export function histogramBins(values) {
  const v = values.filter(isNum).sort((a, b) => a - b);
  if (!v.length) return [];
  const step = binStep(v[0], v[v.length - 1]);
  const start = Math.floor(v[0] / step) * step;
  const nb = Math.max(1, Math.floor(v[v.length - 1] / step) - Math.floor(v[0] / step) + 1);
  const bins = Array.from({ length: nb }, (_, i) => ({ lo: start + i * step, hi: start + (i + 1) * step, count: 0 }));
  for (const x of v) bins[Math.min(nb - 1, Math.floor((x - start) / step))].count++;
  for (const b of bins) b.label = `${fmtShortUSD(b.lo)} to ${fmtShortUSD(b.hi)}`;
  return bins;
}

/**
 * @param {object[]} listings report listings (the subject, if any, is excluded)
 * @param {{asOf?:string}} [opts] asOf = the report's compile date (YYYY-MM-DD)
 */
export function computeMarketStats(listings, opts = {}) {
  const comps = (listings || []).filter((l) => l && l.role !== 'subject');
  const by = { active: [], pending: [], closed: [], other: [] };
  for (const l of comps) by[statusGroup(l)]?.push(l);
  const counts = { total: comps.length, active: by.active.length, pending: by.pending.length, closed: by.closed.length, other: by.other.length,
    leased: by.closed.filter((l) => l.status === 'leased').length };
  const soldRows = by.closed.filter((l) => l.status !== 'leased');
  const mode = detectPropertyMode(comps).mode;
  const notes = [];

  const sold = groupBlock(soldRows, closePrice, GROUP_WORD.closed);
  const active = groupBlock(by.active, listPrice, GROUP_WORD.active);
  const pending = groupBlock(by.pending, listPrice, GROUP_WORD.pending);
  if (counts.leased) notes.push(`${counts.leased} leased listing${counts.leased === 1 ? '' : 's'} counted under Sold but left out of price figures.`);

  // List-to-sale (sold rows only)
  const ratio = (den) => soldRows.map((l) => { const c = closePrice(l), d = den(l); const r = pos(c) && pos(d) ? c / d : null; return r != null && r >= 0.5 && r <= 1.5 ? r : null; });
  const ltsRaw = soldRows.filter((l) => pos(closePrice(l)) && pos(listPrice(l))).length;
  const list_to_sale = stat(ratio(listPrice), 'median', GROUP_WORD.closed);
  const lts_vals = ratio(listPrice).filter(isNum).length;
  if (ltsRaw > lts_vals) notes.push(`${ltsRaw - lts_vals} sale-to-list ratio${ltsRaw - lts_vals === 1 ? '' : 's'} outside 50% to 150% left out as likely data errors.`);
  const list_to_orig = stat(ratio((l) => (pos(l.prices && l.prices.orig_list) ? l.prices.orig_list : null)), 'median', GROUP_WORD.closed);

  // Months of inventory
  let moi;
  const closeDates = soldRows.map((l) => l.dates && l.dates.close).filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (!counts.active) moi = { value: null, n: closeDates.length, reason: 'Needs at least 1 active listing, this report has 0' };
  else if (closeDates.length < MIN_STAT_N) moi = { value: null, n: closeDates.length, reason: needsReason(MIN_STAT_N, closeDates.length, 'sold', 'listings with a close date') };
  else {
    const first = closeDates[0], last = closeDates[closeDates.length - 1];
    // The window runs to the compile date only for a recent export (≤ 90 days after the latest sale); an old export
    // would otherwise count months with no data in it and overstate inventory.
    const recent = typeof opts.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(opts.asOf) && opts.asOf > last && daysBetween(last, opts.asOf) <= ASOF_MAX_GAP_DAYS;
    const asOf = recent ? opts.asOf : last;
    const span = daysBetween(first, last);
    const days = daysBetween(first, asOf);
    if (span < 30 || !(days > 0)) moi = { value: null, n: closeDates.length, reason: 'Needs sold dates spread over at least 30 days' };
    else {
      const months = days / DAYS_PER_MONTH;
      const rate = closeDates.length / months;
      moi = { value: Math.round((counts.active / rate) * 10) / 10, n: closeDates.length, active: counts.active, months: Math.round(months * 10) / 10, rate, from: first, to: asOf, estimate: true };
    }
  }

  // Price distribution
  const soldPrices = soldRows.map(closePrice).filter(isNum);
  const listPrices = comps.filter((l) => statusGroup(l) !== 'closed').map(listPrice).filter(isNum);
  let histogram;
  if (soldPrices.length >= MIN_CHART_N) histogram = { basis: 'sold', n: soldPrices.length, bins: histogramBins(soldPrices) };
  else if (listPrices.length >= MIN_CHART_N) histogram = { basis: 'list', n: listPrices.length, bins: histogramBins(listPrices) };
  else histogram = { basis: null, n: Math.max(soldPrices.length, listPrices.length), bins: [], reason: needsReason(MIN_CHART_N, Math.max(soldPrices.length, listPrices.length), 'priced') };

  // Days on market buckets (every listing with a DOM)
  const doms = comps.map((l) => l.dom).filter((d) => isNum(d) && d >= 0);
  const dom_buckets = doms.length >= MIN_CHART_N
    ? { n: doms.length, buckets: DOM_BUCKETS.map(([lo, hi, label]) => ({ label, lo, hi: Number.isFinite(hi) ? hi : null, count: doms.filter((d) => d >= lo && d <= hi).length })) }
    : { n: doms.length, buckets: [], reason: needsReason(MIN_CHART_N, doms.length, '', 'listings with days on market') };

  // Sold by month (≥ 3 months that each have ≥ 2 sales)
  const byMonth = new Map();
  for (const l of soldRows) {
    const d = l.dates && l.dates.close; const p = closePrice(l);
    if (typeof d !== 'string' || !/^\d{4}-\d{2}/.test(d) || !isNum(p)) continue;
    const k = d.slice(0, 7);
    if (!byMonth.has(k)) byMonth.set(k, []);
    byMonth.get(k).push(p);
  }
  const months = [...byMonth.entries()].filter(([, v]) => v.length >= 2).sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([month, v]) => ({ month, count: v.length, median: xlMedian(v) }));
  const monthly = months.length >= 3 ? { months } : null;

  // Headline: sold figures, falling back to active list figures (labeled as list figures).
  const pick = (k) => (sold[k].value != null ? { ...sold[k], basis: 'sold' } : active[k].value != null ? { ...active[k], basis: 'list' } : { ...sold[k], basis: 'sold' });
  const headline = {
    median_price: pick('median_price'), avg_price: pick('avg_price'), median_ppsf: pick('median_ppsf'), median_dom: pick('median_dom'),
    median_ppu: pick('median_ppu'), median_cap: sold.median_cap.value != null ? { ...sold.median_cap, basis: 'sold' } : { ...sold.median_cap, basis: 'sold' },
  };

  return { counts, sold, active, pending, list_to_sale, list_to_orig, moi, histogram, dom_buckets, monthly, mode, headline, notes };
}
