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
import { fmtUSD, fmtPct } from './format.js';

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

const pos = (v) => (isNum(v) && v > 0 ? v : null);
const isMlsListing = (l) => !!l && (l.origin == null || l.origin === 'mls');

/**
 * NOI the cap rate math uses for one listing (v2.16.4). An NOI of 0 or less means "not reported". When an MLS listing
 * prints an NOI at or above its gross income while positive expenses are given, the printed NOI is gross income (an
 * MLS entry slip), so the math uses gross minus expenses; the listing's own displayed data is never rewritten.
 * @param {object} l listing
 * @param {{derive?:boolean, agentTyped?:boolean}} [o] derive: gross minus expenses when no NOI is reported (subject only);
 *        agentTyped: an NOI the agent typed is used as is.
 * @returns {{noi:number|null, how:'reported'|'corrected'|'derived'|null}}
 */
export function noiForMath(l, o = {}) {
  const inc = (l && l.income) || {};
  const gross = pos(inc.goi) ?? pos(inc.gsi);
  const exp = pos(inc.op_exp);
  const parts = gross != null && exp != null && gross - exp > 0 ? gross - exp : null;
  const noi = pos(inc.noi);
  if (noi != null) {
    if (!o.agentTyped && isMlsListing(l) && gross != null && exp != null && noi >= gross) return { noi: parts, how: parts != null ? 'corrected' : null };
    return { noi, how: 'reported' };
  }
  return o.derive && parts != null ? { noi: parts, how: 'derived' } : { noi: null, how: null };
}

/** Subject facts used by the math. */
export function subjectFacts(subject, prefs = null) {
  if (!subject) return null;
  const inc = subject.income || {};
  const typed = prefs && isNum(prefs.agent_noi) && isNum(inc.noi) && inc.noi === prefs.agent_noi;
  return {
    sqft: isNum(subject.sqft) && subject.sqft > 0 ? subject.sqft : null,
    units: unitsOf(subject),
    noi: noiForMath(subject, { derive: true, agentTyped: typed || !isMlsListing(subject) }).noi,
    gsi: pos(inc.gsi),
  };
}

// ---------------------------------------------------------------- weights + sanity check (v2.16.4)

/** A method whose midpoint is more than this far from the median of the other methods' midpoints is an outlier. */
export const SANITY_THRESHOLD = 0.3;
export const SANITY_NOTES = Object.freeze({
  cap: 'Cap rate looks off. Check the subject\u2019s NOI.',
  ppu: '$/Unit looks off. Check the subject\u2019s unit count.',
  ppsf: '$/SqFt looks off. Check the subject\u2019s square footage.',
  grm: 'GRM looks off. Check the subject\u2019s gross income.',
});
const BASES = ['cap', 'grm', 'ppu', 'ppsf'];

/**
 * Agent preferences kept in report.cma.preferences (never projected to client outputs):
 *   weights  {basis: 0..100} relative weights the agent chose (rebalanced when saved), or null for the defaults
 *   off      [basis] methods the agent turned off
 *   accepted [basis] methods kept although the sanity check flagged them ("Use it anyway", or an explicit weight)
 *   agent_noi  NOI the agent typed for an MLS subject (used as is, never corrected)
 * @returns {object|null} normalized preferences, or null when nothing differs from the defaults
 */
export function normalizePrefs(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const list = (v) => [...new Set((Array.isArray(v) ? v : []).filter((b) => BASES.includes(b)))];
  let weights = null;
  if (raw.weights && typeof raw.weights === 'object') {
    for (const b of BASES) {
      const v = raw.weights[b];
      if (isNum(v) && v >= 0 && v <= 100) (weights || (weights = {}))[b] = Math.round(v * 1e4) / 1e4;
    }
  }
  const out = { weights, off: list(raw.off), accepted: list(raw.accepted), agent_noi: isNum(raw.agent_noi) ? raw.agent_noi : null };
  return out.weights || out.off.length || out.accepted.length || out.agent_noi != null ? out : null;
}

/** True when the agent changed weights, turned a method off or kept a flagged one (what Reset clears). */
export function prefsChanged(prefs) {
  const p = normalizePrefs(prefs);
  return !!p && (!!p.weights || p.off.length > 0 || p.accepted.length > 0);
}

/** Integer percentages that sum to exactly 100 (largest remainder; ties go to the earlier method). */
export function percentsOf(fracs) {
  const total = fracs.reduce((t, f) => t + (f > 0 ? f : 0), 0);
  if (!(total > 0)) return fracs.map(() => 0);
  const raw = fracs.map((f) => ((f > 0 ? f : 0) / total) * 100);
  const out = raw.map(Math.floor);
  let left = 100 - out.reduce((t, v) => t + v, 0);
  const order = raw.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0 && k < order.length; k++, left--) out[order[k][1]]++;
  return out;
}

/**
 * Sanity check over every available method (methods turned off included, so turning one off cannot hide an outlier):
 * with at least 3, each midpoint is compared with the median of the others'
 * midpoints. Only the single worst method (largest |ln(mid / median of others)|) can be flagged, and only when it is
 * more than 30% away. A plain "flag everything over 30%" would also flag a method pulled away by the real outlier.
 * @param {{basis:string, mid:number}[]} methods
 * @returns {{basis:string, median:number, off:number}|null} off = mid / median - 1
 */
export function sanityCheck(methods) {
  const m = (methods || []).filter((x) => isNum(x.mid) && x.mid > 0);
  if (m.length < 3) return null;
  let worst = null;
  for (const x of m) {
    const median = percentile(m.filter((y) => y !== x).map((y) => y.mid), 0.5);
    if (!(median > 0)) continue;
    const score = Math.abs(Math.log(x.mid / median));
    if (!worst || score > worst.score) worst = { basis: x.basis, median, off: x.mid / median - 1, score };
  }
  if (!worst || Math.abs(worst.off) <= SANITY_THRESHOLD) return null;
  return { basis: worst.basis, median: worst.median, off: worst.off };
}

/**
 * Final weights for the indicators present. Defaults come from the table; the agent's weights replace them per method;
 * methods turned off and a flagged (not accepted) method get 0; the rest are rescaled to exactly 100 integer percent.
 * @returns {{percents:Object<string,number>, flag:{basis,median,off,accepted:boolean}|null}}
 */
export function resolveWeights(indicators, table, prefs) {
  const p = normalizePrefs(prefs) || { weights: null, off: [], accepted: [] };
  const off = new Set(p.off);
  // The check runs over every available method; a flagged method the agent turned off gets no flag (it is out anyway).
  const check = sanityCheck(indicators);
  let flag = check && !off.has(check.basis) ? { ...check, accepted: p.accepted.includes(check.basis) } : null;
  const live = (i) => !off.has(i.basis) && !(flag && !flag.accepted && flag.basis === i.basis);
  // At least one method stays on: if no method is live (all off, or only an unaccepted flagged one left), "off" is
  // ignored. A flag needs 3 methods, so at least 2 come back; the flag is then recomputed against the cleared set.
  if (indicators.length && !indicators.some(live)) {
    off.clear();
    flag = check ? { ...check, accepted: p.accepted.includes(check.basis) } : null;
  }
  const base = (b) => (p.weights && isNum(p.weights[b]) ? p.weights[b] : (table[b] || 0) * 100);
  let fr = indicators.map((i) => (live(i) ? base(i.basis) : 0));
  // Every live method at 0 (the agent zeroed them): share equally so the total is still 100.
  if (!fr.some((f) => f > 0)) fr = indicators.map((i) => (live(i) ? 1 : 0));
  const pct = percentsOf(fr);
  const percents = {};
  indicators.forEach((i, k) => { percents[i.basis] = pct[k]; });
  return { percents, flag };
}

/** Current state of every method in a CmaBlock, for the editor. */
function methodState(cma) {
  const p = normalizePrefs(cma && cma.preferences) || { weights: null, off: [], accepted: [], agent_noi: null };
  const ind = (cma && cma.indicators) || [];
  const flag = cma && cma.sanity && !cma.sanity.accepted ? cma.sanity.basis : null;
  return { p, ind, flag, off: new Set(p.off) };
}

// Back to the defaults is {} (not null): null means a refused edit to compiler.js updateCmaPrefs, and buildCmaBlock
// normalizes {} back to null when it saves.
const keep = (p) => normalizePrefs(p) || {};

/**
 * The agent typed a weight (0..100) for one method. The other live methods rebalance proportionally so the total stays
 * 100. A flagged method the agent sets explicitly counts as accepted; a method that was off is turned back on.
 * @returns {object|null} new preferences (null when the edit is not possible, e.g. the only live method)
 */
export function setMethodWeight(cma, basis, value) {
  if (!isNum(value) || value < 0 || value > 100) return null;
  const { p, ind, flag, off } = methodState(cma);
  if (!ind.some((i) => i.basis === basis)) return null;
  const nextOff = p.off.filter((b) => b !== basis);
  const accepted = flag === basis ? [...p.accepted, basis] : p.accepted;
  const others = ind.filter((i) => i.basis !== basis && !off.has(i.basis) && i.basis !== flag);
  if (!others.length) return null;
  const cur = Object.fromEntries(ind.map((i) => [i.basis, Math.round((i.weight || 0) * 100)]));
  const sum = others.reduce((t, i) => t + cur[i.basis], 0);
  const rest = 100 - value;
  // Stored weights: every present method keeps its current (or default) number; the edited ones are replaced.
  const weights = { ...(p.weights || {}) };
  for (const i of ind) if (!isNum(weights[i.basis])) weights[i.basis] = isNum(i.default_weight) ? i.default_weight * 100 : cur[i.basis];
  weights[basis] = value;
  for (const i of others) weights[i.basis] = sum > 0 ? (cur[i.basis] / sum) * rest : rest / others.length;
  return keep({ ...p, weights, off: nextOff, accepted });
}

/**
 * Turn one method off or back on. At least one method stays on (turning off the last live one is refused: null).
 * Turning a method off clears its acceptance, so a flagged method turned on again comes back flagged ("Not used") until
 * the agent picks "Use it anyway" or types a weight for it.
 */
export function toggleMethod(cma, basis) {
  const { p, ind, flag, off } = methodState(cma);
  if (!ind.some((i) => i.basis === basis)) return null;
  if (off.has(basis)) return keep({ ...p, off: p.off.filter((b) => b !== basis) });
  const liveAfter = ind.filter((i) => i.basis !== basis && !off.has(i.basis) && i.basis !== flag);
  if (!liveAfter.length) return null;
  return keep({ ...p, off: [...p.off, basis], accepted: p.accepted.filter((b) => b !== basis) });
}

/**
 * "Use it anyway" (accept=true) for the flagged method, or the way back (accept=false). The way back is refused (null)
 * when the flagged method is the only one on: at least one method stays on.
 */
export function acceptMethod(cma, basis, accept = true) {
  const { p, ind, off } = methodState(cma);
  if (!accept && !ind.some((i) => i.basis !== basis && !off.has(i.basis))) return null;
  const accepted = p.accepted.filter((b) => b !== basis);
  if (accept) accepted.push(basis);
  return keep({ ...p, accepted });
}

/** Reset: default weights, every method on, no acceptance (an NOI the agent typed stays theirs). */
export function resetPrefs(cma) {
  const { p } = methodState(cma);
  return p.agent_noi != null ? keep({ agent_noi: p.agent_noi }) : null;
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
  const out = { mode, subject_uid: subject ? subject.uid : null, comps_used: [], basis_note: 'insufficient', indicators: [], suggested: null, weak_comps: [], subject_metrics: null, comp_medians: {}, reason: null, sanity: null, cap_inputs: null, preferences: null };
  if (!subject) { out.reason = 'no_subject'; return out; }
  let basis;
  if (Array.isArray(opts.compsUsed)) {
    const set = new Set(opts.compsUsed);
    const list = comps.filter((l) => set.has(l.uid));
    basis = { list, note: noteFor(list) };
  } else basis = autoComps(comps);
  const prefs = normalizePrefs(opts.preferences);
  const s = subjectFacts(subject, prefs);
  // Adjusted metrics per comp (price + net adjustment)
  const rows = basis.list.map((l) => {
    const d = deriveMetrics(l);
    const adj = netAdjustment(opts.adjustments, l.uid);
    const price = isNum(d.price_basis) ? d.price_basis + adj : null;
    const units = d.units;
    const inc = l.income || {};
    let noi = null;
    return {
      uid: l.uid, price,
      ppsf: isNum(price) && isNum(l.sqft) && l.sqft > 0 ? price / l.sqft : null,
      ppu: isNum(price) && isNum(units) && units > 0 ? price / units : null,
      // NOI of 0 or less is "not reported" (never a 0% cap); a printed NOI equal to gross uses gross minus expenses.
      cap: isNum(price) && price > 0 && (noi = noiForMath(l).noi) != null ? noi / price : null,
      grm: isNum(price) && isNum(inc.gsi) && inc.gsi > 0 ? price / inc.gsi : null,
      sqft: l.sqft,
    };
  }).filter((r) => isNum(r.price));
  out.comps_used = rows.map((r) => r.uid);
  // Weak-comp flags cover every comp (included or not) so the picker can warn before the broker adds one back.
  if (s.sqft) out.weak_comps = comps.filter((l) => isNum(l.sqft) && Math.abs(l.sqft - s.sqft) / s.sqft > WEAK_COMP_SQFT_DIFF).map((l) => l.uid);
  const med = (k) => percentile(rows.map((r) => r[k]), 0.5); // cap is null for an unreported (or 0) NOI, so never a 0%
  out.comp_medians = { ppsf: med('ppsf'), ppu: med('ppu'), cap: med('cap'), grm: med('grm'), price: med('price') };
  if (rows.length < MIN_COMPS) { out.basis_note = 'insufficient'; out.reason = 'too_few_comps'; return out; }
  out.basis_note = basis.note;

  const ind = [];
  const add = (basisKey, triple, n) => { if (triple && triple.every(isNum)) ind.push({ basis: basisKey, low: triple[0], mid: triple[1], high: triple[2], n, weight: 0 }); };
  const times = (k, factor) => { const sp = spread(rows.map((r) => r[k])); return sp && isNum(factor) ? sp.map((x) => x * factor) : null; };
  const count = (k) => rows.filter((r) => isNum(r[k])).length;
  if (mode === 'multifamily') {
    if (s.noi != null) {
      const caps = spread(rows.map((r) => r.cap));
      // Higher cap → lower value: low uses P75 cap, high uses P25 cap. The inputs line shows exactly these two numbers.
      if (caps) {
        add('cap', [s.noi / caps[2], s.noi / caps[1], s.noi / caps[0]], count('cap'));
        out.cap_inputs = { noi: s.noi, cap: caps[1] };
      }
    } else if (s.gsi != null) add('grm', times('grm', s.gsi), count('grm'));
    if (s.units) add('ppu', times('ppu', s.units), count('ppu'));
    if (s.sqft) add('ppsf', times('ppsf', s.sqft), count('ppsf'));
    const table = s.noi != null ? MF_WEIGHTS.with_noi : s.gsi != null ? MF_WEIGHTS.with_gsi : MF_WEIGHTS.neither;
    // Weights: defaults (renormalized over the methods present), the agent's preferences, then the sanity check.
    // The final weights are whole percentages summing to exactly 100, so every output shows the weights the math used.
    const { percents, flag } = resolveWeights(ind, table, prefs);
    const dTotal = ind.reduce((t, i) => t + (table[i.basis] || 0), 0);
    for (const i of ind) { i.weight = percents[i.basis] / 100; i.default_weight = dTotal > 0 ? (table[i.basis] || 0) / dTotal : 0; }
    out.sanity = flag;
  } else {
    if (s.sqft) add('ppsf', times('ppsf', s.sqft), count('ppsf'));
    for (const i of ind) { i.weight = 1; i.default_weight = 1; }
  }
  out.preferences = prefs;
  out.indicators = ind.map((i) => ({ ...i, low: Math.round(i.low), mid: Math.round(i.mid), high: Math.round(i.high), weight: Math.round(i.weight * 1000) / 1000, default_weight: Math.round(i.default_weight * 1e4) / 1e4 }));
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

/**
 * The cap rate row's inputs, exactly the numbers the math used: "Subject NOI $23,857 a year · Median comp cap rate 6.1%".
 * From cma.cap_inputs (compiler, PDF, Excel); a shared link (closed schema) derives the same two numbers from the
 * subject's NOI and the cap row's midpoint (midpoint = NOI ÷ median comp cap). Null when the subject's income is not
 * part of this projection.
 */
export function capInputsText(cma, subject) {
  const row = ((cma && cma.indicators) || []).find((i) => i.basis === 'cap');
  if (!row || !subject || !subject.income) return null;
  let noi = null, rate = null;
  const ci = cma.cap_inputs;
  if (ci && isNum(ci.noi) && isNum(ci.cap)) { noi = ci.noi; rate = ci.cap; }
  else {
    noi = subjectFacts(subject).noi;
    rate = isNum(noi) && isNum(row.mid) && row.mid > 0 ? noi / row.mid : null;
  }
  if (!isNum(noi) || !isNum(rate) || rate <= 0) return null;
  return `Subject NOI ${fmtUSD(noi)} a year · Median comp cap rate ${fmtPct(rate, 1)}`;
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
  const preferences = normalizePrefs(prev.preferences);
  const computed = computeCma(report.listings, { compsUsed: Array.isArray(prev.comps_selected) ? prev.comps_selected : null, adjustments: prev.adjustments, preferences });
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
    // Agent preferences (weights, methods off, flagged methods kept) and the agent-facing check: never projected.
    preferences,
    sanity: computed.sanity,
    cap_inputs: computed.cap_inputs,
  };
  block.suggested_price = effectiveSuggested(block, computed);
  return block;
}
