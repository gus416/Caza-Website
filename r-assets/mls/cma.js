/**
 * mls/cma.js — Subject Property + Suggested Value Range math (V2-PLAN §2.3). PURE: no DOM, no chrome.*.
 *
 *  Comp basis: closed comps (closed/leased). Fewer than 3 → add pending/contingent, then active/coming soon, and say
 *  so in `basis_note`. Fewer than 3 usable comps in total → no range ('insufficient'). A manual include/exclude list
 *  (`comps_used`) overrides the automatic basis.
 *  Adjusted price = price + that comp's net adjustment (cma.adjustments).
 *  Percentiles: ≥ 4 comps → P25 / median / P75 (Excel PERCENTILE.INC); exactly 3 → min / median / max.
 *  Rounding: nearest $1,000 below $1M, nearest $5,000 at or above.
 *
 *  SFR:          $/SqFt × subject sqft.
 *  Multifamily:  $/Unit × units · $/SqFt × building sqft · cap rate (NOI ÷ P75/median/P25 cap; needs subject NOI) ·
 *                GRM (GSI × GRM percentiles; only when NOI is missing). Weights below, renormalized over the
 *                indicators that exist. Every indicator row is returned so the broker sees the spread.
 *  Precedence for the suggested price: manual (broker typed over it) → printed (from the MLS CMA) → caza_computed.
 */
import { deriveMetrics, unitsOf } from './derive.js';
import { classifyListing, detectPropertyMode } from './property-mode.js';

export const CMA_DISCLAIMER = 'Suggested range based on the comparables shown. Not an appraisal.';
export const WEAK_COMP_SQFT_DIFF = 0.25;
export const MIN_COMPS = 3;

/** Reconciliation weights (one place). Keys: available-data case → basis → weight. */
export const MF_WEIGHTS = Object.freeze({
  with_noi: Object.freeze({ cap: 0.5, ppu: 0.3, ppsf: 0.2 }),
  with_gsi: Object.freeze({ grm: 0.4, ppu: 0.4, ppsf: 0.2 }),
  neither: Object.freeze({ ppu: 0.6, ppsf: 0.4 }),
});

export const BASIS_LABELS = Object.freeze({ ppsf: '$/SqFt', ppu: '$/Unit', cap: 'Cap rate', grm: 'GRM' });
export const BASIS_NOTES = Object.freeze({
  closed_only: 'Based on closed sales.',
  includes_pending: 'Includes pending sales (contract prices are not yet final).',
  includes_active: 'Includes active listings, so the range leans on asking prices.',
  insufficient: 'Fewer than 3 usable comparables, so no range is shown.',
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const CLOSED = new Set(['closed', 'leased']);
const PENDING = new Set(['pending', 'contingent']);
const ACTIVE = new Set(['active', 'coming_soon']);

/** Excel PERCENTILE.INC on a numeric array. */
export function percentile(values, p) {
  const v = values.filter(isNum).sort((a, b) => a - b);
  if (!v.length) return null;
  const rank = (v.length - 1) * p;
  const lo = Math.floor(rank), hi = Math.ceil(rank);
  return v[lo] + (v[hi] - v[lo]) * (rank - lo);
}

/** [low, mid, high] spread: P25/median/P75 with ≥ 4 values, min/median/max with exactly 3. */
export function spread(values) {
  const v = values.filter(isNum);
  if (v.length < MIN_COMPS) return null;
  if (v.length === 3) { const s = [...v].sort((a, b) => a - b); return [s[0], s[1], s[2]]; }
  return [percentile(v, 0.25), percentile(v, 0.5), percentile(v, 0.75)];
}

/** Nearest $1,000 below $1M, nearest $5,000 at or above. */
export function roundPrice(v) {
  if (!isNum(v)) return null;
  const step = Math.abs(v) >= 1000000 ? 5000 : 1000;
  return Math.round(v / step) * step;
}

/** Net adjustment for a comp from cma.adjustments (sum of items, or net_adjustment). */
export function netAdjustment(adjustments, uid) {
  const a = (adjustments || []).find((x) => x && x.comp_uid === uid);
  if (!a) return 0;
  if (isNum(a.net_adjustment)) return a.net_adjustment;
  return (a.items || []).reduce((s, it) => s + (isNum(it.amount) ? it.amount : 0), 0);
}

/** Automatic comp basis: closed; < 3 → + pending; still < 3 → + active. */
export function autoComps(comps) {
  const closed = comps.filter((l) => CLOSED.has(l.status));
  if (closed.length >= MIN_COMPS) return { list: closed, note: 'closed_only' };
  const withPending = [...closed, ...comps.filter((l) => PENDING.has(l.status))];
  if (withPending.length >= MIN_COMPS) return { list: withPending, note: withPending.length > closed.length ? 'includes_pending' : 'closed_only' };
  const all = [...withPending, ...comps.filter((l) => ACTIVE.has(l.status))];
  return { list: all, note: all.length > withPending.length ? 'includes_active' : withPending.length > closed.length ? 'includes_pending' : 'closed_only' };
}

function noteFor(list) {
  if (list.some((l) => ACTIVE.has(l.status))) return 'includes_active';
  if (list.some((l) => PENDING.has(l.status))) return 'includes_pending';
  return 'closed_only';
}

/** Subject facts used by the math. */
export function subjectFacts(subject) {
  if (!subject) return null;
  const inc = subject.income || {};
  return {
    sqft: isNum(subject.sqft) && subject.sqft > 0 ? subject.sqft : null,
    units: unitsOf(subject),
    noi: isNum(inc.noi) ? inc.noi : (isNum(inc.goi) || isNum(inc.gsi)) && isNum(inc.op_exp) ? (isNum(inc.goi) ? inc.goi : inc.gsi) - inc.op_exp : null,
    gsi: isNum(inc.gsi) ? inc.gsi : null,
  };
}

/**
 * Compute the suggested range.
 * @param {object[]} listings all report listings (subject included or not; subject is found by role)
 * @param {{compsUsed?:string[]|null, adjustments?:object[], mode?:'sfr'|'multifamily'|null}} [opts]
 */
export function computeCma(listings, opts = {}) {
  const all = listings || [];
  const subject = all.find((l) => l.role === 'subject') || null;
  const comps = all.filter((l) => l.role !== 'subject');
  const mode = opts.mode || (subject && classifyListing(subject)) || detectPropertyMode(comps).mode;
  const out = { mode, subject_uid: subject ? subject.uid : null, comps_used: [], basis_note: 'insufficient', indicators: [], suggested: null, weak_comps: [], subject_metrics: null, comp_medians: {}, reason: null };
  if (!subject) { out.reason = 'no_subject'; return out; }
  let basis;
  if (Array.isArray(opts.compsUsed)) {
    const set = new Set(opts.compsUsed);
    const list = comps.filter((l) => set.has(l.uid));
    basis = { list, note: noteFor(list) };
  } else basis = autoComps(comps);
  const s = subjectFacts(subject);
  // Adjusted metrics per comp (price + net adjustment)
  const rows = basis.list.map((l) => {
    const d = deriveMetrics(l);
    const adj = netAdjustment(opts.adjustments, l.uid);
    const price = isNum(d.price_basis) ? d.price_basis + adj : null;
    const units = d.units;
    const inc = l.income || {};
    return {
      uid: l.uid, price,
      ppsf: isNum(price) && isNum(l.sqft) && l.sqft > 0 ? price / l.sqft : null,
      ppu: isNum(price) && isNum(units) && units > 0 ? price / units : null,
      cap: isNum(price) && price > 0 && isNum(inc.noi) ? inc.noi / price : null,
      grm: isNum(price) && isNum(inc.gsi) && inc.gsi > 0 ? price / inc.gsi : null,
      sqft: l.sqft,
    };
  }).filter((r) => isNum(r.price));
  out.comps_used = rows.map((r) => r.uid);
  // Weak-comp flags cover every comp (included or not) so the picker can warn before the broker adds one back.
  if (s.sqft) out.weak_comps = comps.filter((l) => isNum(l.sqft) && Math.abs(l.sqft - s.sqft) / s.sqft > WEAK_COMP_SQFT_DIFF).map((l) => l.uid);
  const med = (k) => percentile(rows.map((r) => r[k]), 0.5);
  out.comp_medians = { ppsf: med('ppsf'), ppu: med('ppu'), cap: med('cap'), grm: med('grm'), price: med('price') };
  if (rows.length < MIN_COMPS) { out.basis_note = 'insufficient'; out.reason = 'too_few_comps'; return out; }
  out.basis_note = basis.note;

  const ind = [];
  const add = (basisKey, triple, n) => { if (triple && triple.every(isNum)) ind.push({ basis: basisKey, low: triple[0], mid: triple[1], high: triple[2], n, weight: 0 }); };
  const times = (k, factor) => { const sp = spread(rows.map((r) => r[k])); return sp && isNum(factor) ? sp.map((x) => x * factor) : null; };
  const count = (k) => rows.filter((r) => isNum(r[k])).length;
  if (mode === 'multifamily') {
    if (s.noi != null) {
      const caps = spread(rows.map((r) => r.cap).filter((c) => c > 0));
      // Higher cap → lower value: low uses P75 cap, high uses P25 cap.
      if (caps) add('cap', [s.noi / caps[2], s.noi / caps[1], s.noi / caps[0]], count('cap'));
    } else if (s.gsi != null) add('grm', times('grm', s.gsi), count('grm'));
    if (s.units) add('ppu', times('ppu', s.units), count('ppu'));
    if (s.sqft) add('ppsf', times('ppsf', s.sqft), count('ppsf'));
    const table = s.noi != null ? MF_WEIGHTS.with_noi : s.gsi != null ? MF_WEIGHTS.with_gsi : MF_WEIGHTS.neither;
    const total = ind.reduce((t, i) => t + (table[i.basis] || 0), 0);
    for (const i of ind) i.weight = total > 0 ? (table[i.basis] || 0) / total : 0;
  } else {
    if (s.sqft) add('ppsf', times('ppsf', s.sqft), count('ppsf'));
    for (const i of ind) i.weight = 1;
  }
  out.indicators = ind.map((i) => ({ ...i, low: Math.round(i.low), mid: Math.round(i.mid), high: Math.round(i.high), weight: Math.round(i.weight * 1000) / 1000 }));
  if (!ind.length || ind.every((i) => i.weight === 0)) { out.basis_note = 'insufficient'; out.reason = 'missing_subject_facts'; return out; }
  const w = (k) => ind.reduce((t, i) => t + i[k] * i.weight, 0);
  const low = roundPrice(w('low')), mid = roundPrice(w('mid')), high = roundPrice(w('high'));
  out.suggested = { low: Math.min(low, mid), mid, high: Math.max(high, mid) };
  out.subject_metrics = {
    ppsf: s.sqft ? mid / s.sqft : null,
    ppu: s.units ? mid / s.units : null,
    cap: s.noi != null && mid > 0 ? s.noi / mid : null,
  };
  return out;
}

export const MANUAL_RANGE_MESSAGE = 'Please enter Low, Mid and High in order, from the lowest price to the highest.';

/**
 * Check a range the agent typed: every value present is a price above 0, and low <= mid <= high for the values given.
 * @returns {string|null} a message for the agent, or null when the range is fine (or empty)
 */
export function validateManualRange(p) {
  if (!p) return null;
  const vals = [p.low, p.mid, p.high];
  if (!vals.every((v) => v == null || (Number.isFinite(v) && v > 0))) return 'Please enter prices as numbers.';
  const given = vals.filter((v) => v != null);
  for (let i = 1; i < given.length; i++) if (given[i] < given[i - 1]) return MANUAL_RANGE_MESSAGE;
  return null;
}

/** Suggested price with precedence manual → printed → caza_computed. */
export function effectiveSuggested(cma, computed) {
  const ok = (p) => p && [p.low, p.mid, p.high].some(isNum);
  if (cma && ok(cma.manual_price)) return { ...pickPrice(cma.manual_price), source: 'manual' };
  if (cma && ok(cma.printed_price)) return { ...pickPrice(cma.printed_price), source: 'printed' };
  if (cma && cma.suggested_price && cma.suggested_price.source === 'printed' && ok(cma.suggested_price)) return { ...pickPrice(cma.suggested_price), source: 'printed' };
  if (computed && computed.suggested) return { ...computed.suggested, source: 'caza_computed' };
  return null;
}
const pickPrice = (p) => ({ low: isNum(p.low) ? p.low : null, mid: isNum(p.mid) ? p.mid : null, high: isNum(p.high) ? p.high : null });

/**
 * Recompute report.cma from the current listings (keeps adjustments, prepared_for, manual/printed prices).
 * Returns the new CmaBlock (or null when there is no subject).
 */
export function buildCmaBlock(report) {
  const subject = (report.listings || []).find((l) => l.role === 'subject');
  if (!subject) return report.cma && report.cma.suggested_price && report.cma.suggested_price.source === 'printed' ? report.cma : null;
  const prev = report.cma || {};
  const computed = computeCma(report.listings, { compsUsed: Array.isArray(prev.comps_selected) ? prev.comps_selected : null, adjustments: prev.adjustments });
  const printed = prev.printed_price || (prev.suggested_price && prev.suggested_price.source === 'printed' ? pickPrice(prev.suggested_price) : null);
  const block = {
    subject_uid: subject.uid,
    suggested_price: null,
    adjustments: prev.adjustments || [],
    prepared_for: prev.prepared_for ?? null,
    indicators: computed.indicators,
    comps_used: computed.comps_used,
    comps_selected: Array.isArray(prev.comps_selected) ? prev.comps_selected : null,
    basis_note: computed.basis_note,
    weak_comps: computed.weak_comps,
    comp_medians: computed.comp_medians,
    subject_metrics: computed.subject_metrics,
    mode: computed.mode,
    manual_price: prev.manual_price || null,
    printed_price: printed || null,
  };
  block.suggested_price = effectiveSuggested(block, computed);
  return block;
}
