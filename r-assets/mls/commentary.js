/**
 * mls/commentary.js — Broker's Take model + fact sheet (V2-PLAN §2.5). PURE: no DOM, no chrome.*.
 *
 *  - `buildFactSheet(projection)` takes the CLIENT projection (toClientProjection output) and returns numbers and
 *    enum labels ONLY: counts by status, min/median/max of price, $/SqFt, $/Unit, cap rate and DOM, subject metrics,
 *    the suggested range and precomputed differences. No remarks, no addresses, no names, no free text — so prompt
 *    injection from listing text is impossible and agent_only can never reach the model on this path.
 *  - `draftTake(sheet)` is the deterministic, offline draft: three bullets written ONLY from fact-sheet values, so
 *    every figure passes the grounding check by construction. The optional AI draft (mls-extract `draft_take`) receives
 *    the same fact sheet.
 *  - `normalizeCommentary()` cleans the stored block: max 3 bullets × 220 chars, plain text.
 */
import { deriveMetrics } from './derive.js';
import { statusGroup } from './status-style.js';
import { fmtUSD, fmtPct } from './format.js';
import { checkGrounding } from './grounding.js';

export const MAX_BULLETS = 3;
export const MAX_BULLET_CHARS = 220;
export const COMMENTARY_SOURCES = ['manual', 'ai_draft', 'ai_edited', 'auto_draft'];

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const sorted = (a) => a.filter(isNum).sort((x, y) => x - y);
const median = (a) => { const v = sorted(a); if (!v.length) return null; const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const r0 = (v) => (isNum(v) ? Math.round(v) : null);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r4 = (v) => (isNum(v) ? Math.round(v * 10000) / 10000 : null);
function mmm(values, round = r0) {
  const v = sorted(values);
  if (!v.length) return null;
  return { min: round(v[0]), median: round(median(v)), max: round(v[v.length - 1]), n: v.length };
}

/** Clean a stored commentary block. */
export function normalizeCommentary(c) {
  if (!c || typeof c !== 'object') return null;
  const bullets = (Array.isArray(c.bullets) ? c.bullets : []).slice(0, MAX_BULLETS)
    .map((b) => (typeof b === 'string' ? b.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_BULLET_CHARS) : ''));
  while (bullets.length < MAX_BULLETS) bullets.push('');
  return {
    bullets,
    source: COMMENTARY_SOURCES.includes(c.source) ? c.source : 'manual',
    updated_at: typeof c.updated_at === 'string' ? c.updated_at.slice(0, 40) : null,
    grounded: c.grounded === true,
  };
}

/** True when the block has at least one non-empty bullet (empty blocks are hidden everywhere). */
export function hasCommentary(c) {
  return !!(c && Array.isArray(c.bullets) && c.bullets.some((b) => typeof b === 'string' && b.trim()));
}

/**
 * Fact sheet from a CLIENT projection. Numbers and enums only (validated again on the server).
 * @param {object} projection toClientProjection(report)
 */
export function buildFactSheet(projection) {
  const listings = (projection && projection.listings) || [];
  const comps = listings.filter((l) => l.role !== 'subject');
  const subject = listings.find((l) => l.role === 'subject') || null;
  const counts = { total: comps.length, active: 0, pending: 0, closed: 0, other: 0 };
  for (const l of comps) counts[statusGroup(l)]++;
  const d = comps.map((l) => ({ l, m: deriveMetrics(l) }));
  const pick = (f) => d.map(({ l, m }) => f(l, m));
  const closed = d.filter(({ l }) => statusGroup(l) === 'closed');
  const active = d.filter(({ l }) => statusGroup(l) === 'active');
  const stats = {
    price: mmm(pick((l, m) => m.price_basis)),
    ppsf: mmm(pick((l, m) => m.price_per_sqft)),
    ppu: mmm(pick((l, m) => m.price_per_unit)),
    cap_rate: mmm(pick((l, m) => m.implied_cap_rate), r4),
    dom: mmm(pick((l) => l.dom)),
    sale_to_list: mmm(pick((l, m) => m.sale_to_list), r4),
    closed_price: mmm(closed.map(({ m }) => m.price_basis)),
    active_price: mmm(active.map(({ m }) => m.price_basis)),
    closed_ppsf: mmm(closed.map(({ m }) => m.price_per_sqft)),
    active_ppsf: mmm(active.map(({ m }) => m.price_per_sqft)),
  };
  for (const k of Object.keys(stats)) if (!stats[k]) delete stats[k];
  const cma = projection.cma || null;
  const sp = cma && cma.suggested_price && isNum(cma.suggested_price.mid) ? cma.suggested_price : null;
  const range = sp ? { low: r0(sp.low), mid: r0(sp.mid), high: r0(sp.high), source: sp.source || 'caza_computed', basis_note: cma.basis_note || 'closed_only', comps: (cma.comps_used || []).length } : null;
  let subj = null;
  if (subject) {
    const units = subject.income && isNum(subject.income.units_total) ? subject.income.units_total : null;
    const noi = subject.income && isNum(subject.income.noi) ? subject.income.noi : null;
    subj = {
      property_type: subject.property_type, beds: subject.beds ?? null, baths: subject.baths_total ?? null,
      sqft: subject.sqft ?? null, units, year_built: subject.year_built ?? null,
      ppsf_at_mid: range && subject.sqft ? r0(range.mid / subject.sqft) : null,
      ppu_at_mid: range && units ? r0(range.mid / units) : null,
      cap_at_mid: range && noi != null && range.mid > 0 ? r4(noi / range.mid) : null,
    };
  }
  const diffs = [];
  const diff = (key, a, b) => { if (isNum(a) && isNum(b) && b !== 0) diffs.push({ key, a: r2(a), b: r2(b), diff: r2(a - b), pct: r4((a - b) / b) }); };
  if (subj && stats.ppsf) diff('subject_ppsf_at_mid_vs_median_ppsf', subj.ppsf_at_mid, stats.ppsf.median);
  if (range && stats.price) diff('range_mid_vs_median_price', range.mid, stats.price.median);
  if (stats.active_price && stats.closed_price) diff('active_median_vs_closed_median_price', stats.active_price.median, stats.closed_price.median);
  if (stats.active_ppsf && stats.closed_ppsf) diff('active_median_vs_closed_median_ppsf', stats.active_ppsf.median, stats.closed_ppsf.median);
  if (subj && subj.cap_at_mid != null && stats.cap_rate) diff('subject_cap_at_mid_vs_median_cap', subj.cap_at_mid, stats.cap_rate.median);
  return {
    v: 1,
    property_mode: comps.some((l) => l.income && isNum(l.income.noi)) || (subject && subject.income) ? 'multifamily' : 'sfr',
    counts, stats, subject: subj, range, diffs,
  };
}

/** Every number in a fact sheet (used by the grounding check). */
export function factNumbers(sheet) {
  const out = [];
  const walk = (o) => {
    if (isNum(o)) { out.push(o); return; }
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (o && typeof o === 'object') for (const v of Object.values(o)) walk(v);
  };
  walk(sheet);
  return out;
}

const money = (v) => fmtUSD(v); // exact figures: every digit shown is a fact-sheet value
const pct1 = (v) => fmtPct(v, 1);

/**
 * Deterministic draft (no model): up to 3 bullets, every figure taken from the fact sheet.
 * Wording is neutral: no predictions, no guarantees, no neighborhood characterizations.
 */
export function draftTake(sheet) {
  const b = [];
  const c = sheet.counts || {};
  const st = sheet.stats || {};
  const parts = [c.closed ? `${c.closed} sold` : '', c.pending ? `${c.pending} pending` : '', c.active ? `${c.active} active` : ''].filter(Boolean);
  if (st.price && parts.length) {
    b.push(`This report covers ${c.total} ${c.total === 1 ? 'property' : 'properties'} (${parts.join(', ')}), priced from ${money(st.price.min)} to ${money(st.price.max)} with a median of ${money(st.price.median)}.`);
  }
  if (sheet.range) {
    const r = sheet.range;
    const ppsf = sheet.subject && sheet.subject.ppsf_at_mid != null ? ` (${fmtUSD(sheet.subject.ppsf_at_mid)}/SqFt at the midpoint)` : '';
    b.push(`Suggested range ${money(r.low)} to ${money(r.high)}, midpoint ${money(r.mid)}${ppsf}, based on ${r.comps} comparable${r.comps === 1 ? '' : 's'}.`);
  } else if (st.ppsf) {
    b.push(`Price per square foot runs from ${fmtUSD(st.ppsf.min)} to ${fmtUSD(st.ppsf.max)}, with a median of ${fmtUSD(st.ppsf.median)}.`);
  }
  const ac = (sheet.diffs || []).find((x) => x.key === 'active_median_vs_closed_median_price');
  if (ac) {
    b.push(`Active listings have a median asking price of ${money(ac.a)}, ${ac.pct >= 0 ? 'above' : 'below'} the median sold price of ${money(ac.b)} by ${pct1(Math.abs(ac.pct))}.`);
  } else if (st.cap_rate && st.cap_rate.n >= 2) {
    b.push(`Cap rates range from ${pct1(st.cap_rate.min)} to ${pct1(st.cap_rate.max)}, with a median of ${pct1(st.cap_rate.median)}.`);
  } else if (st.dom) {
    b.push(`Days on market range from ${st.dom.min} to ${st.dom.max}, with a median of ${st.dom.median}.`);
  } else if (st.sale_to_list) {
    b.push(`The median sale-to-list ratio is ${pct1(st.sale_to_list.median)}.`);
  }
  const bullets = b.slice(0, MAX_BULLETS).map((x) => x.slice(0, MAX_BULLET_CHARS));
  const g = checkGrounding(bullets, sheet);
  return { bullets: g.ok ? bullets : bullets.filter((x, i) => g.perBullet[i].ok), grounded: true };
}
