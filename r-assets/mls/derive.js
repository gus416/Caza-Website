/**
 * mls/derive.js — deterministic local financial & comp math (SPEC §1.2, §3 DerivedMetrics).
 * PURE: no DOM, no chrome.*. Never stored; always recomputed from extracted primitives.
 *
 * The xlsx writer's cached <v> values are produced by the Excel-semantics helpers at the bottom
 * of this file so that cached values and live formulas agree exactly.
 */

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const div = (a, b) => (isNum(a) && isNum(b) && b !== 0 ? a / b : null);

export function round(v, d = 2) {
  if (!isNum(v)) return null;
  const f = 10 ** d;
  return Math.round((v + Number.EPSILON * Math.sign(v)) * f) / f;
}

/** Whole days between two YYYY-MM-DD strings (b − a), timezone-safe. */
export function daysBetween(a, b) {
  const p = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null; };
  const x = p(a), y = p(b);
  return x == null || y == null ? null : Math.round((y - x) / 86400000);
}

export const PERIOD_MULTIPLIER = { monthly: 12, quarterly: 4, semiannual: 2, annual: 1, one_time: null };

export function annualize(amount, period) {
  const m = PERIOD_MULTIPLIER[period];
  return isNum(amount) && m != null ? amount * m : null;
}

/** Units for a listing: income.units_total, else Σ unit_mix counts, else null. */
export function unitsOf(listing) {
  const inc = listing.income;
  if (inc && isNum(inc.units_total) && inc.units_total > 0) return inc.units_total;
  const mix = inc?.unit_mix || [];
  if (mix.length) { const s = mix.reduce((t, u) => t + (isNum(u.count) ? u.count : 0), 0); return s > 0 ? s : null; }
  return null;
}

/* ------------------------------------------------- v2.16.6: NOI and pro forma rules */

const pos = (v) => (isNum(v) && v > 0 ? v : null);
const isMlsListing = (l) => !!l && (l.origin == null || l.origin === 'mls');

/**
 * NOI the cap rate math uses for one listing (v2.16.4, moved here from cma.js in v2.16.6 so every surface uses it).
 * An NOI of 0 or less means "not reported". When an MLS listing prints an NOI at or above its gross income while
 * positive expenses are given, the printed NOI is gross income (an MLS entry slip), so the math uses gross minus
 * expenses; the listing's own displayed data is never rewritten.
 * @param {object} l listing
 * @param {{derive?:boolean, agentTyped?:boolean}} [o] derive: gross minus expenses when no NOI is reported (subject only);
 *        agentTyped: an NOI the agent typed is used as is.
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

/** Year built that can be used in averages (1600 to this year + 2), else null. */
export function usableYear(y, currentYear = new Date().getUTCFullYear()) {
  return isNum(y) && y >= 1600 && y <= currentYear + 2 ? y : null;
}

/** Leased listings are left out of price figures (v2.16.6): their "close price" is a monthly rent. */
export const isLeased = (l) => !!l && l.status === 'leased';

const PF_EDIT_RE = /^income\.unit_mix(?:$|\.)/;

/**
 * v2.16.6: unit mix with the pro forma rent the math and every surface use. Stored data is never changed.
 *  - Lines with an actual rent a > 0 and a pro forma rent p > 0 are compared.
 *  - Every such line with p / a between 9 and 16: p is annual, shown as p / 12 ('converted').
 *  - No actual rents: p / 12 only when the sum of count x p is within 15% of GSI or GOI ('converted').
 *  - Any line with p / a over 3 (or in the annual band while others are not) and no conversion: pro forma hidden ('hidden').
 *  - A rent the agent edited is used as typed ('edited').
 * @returns {{lines:object[], status:'none'|'ok'|'converted'|'hidden'|'edited'}}
 */
export function effectiveUnitMix(listing) {
  const mix = listing?.income?.unit_mix || [];
  if (!mix.length) return { lines: [], status: 'none' };
  if ((listing.edited_fields || []).some((f) => PF_EDIT_RE.test(String(f)))) return { lines: mix, status: 'edited' };
  const withPf = mix.filter((u) => pos(u.pro_forma_rent) != null);
  if (!withPf.length) return { lines: mix, status: 'none' };
  const ratios = mix.filter((u) => pos(u.actual_rent) != null && pos(u.pro_forma_rent) != null).map((u) => u.pro_forma_rent / u.actual_rent);
  const annualBand = (r) => r >= 9 && r <= 16;
  let convert = false;
  if (ratios.length) convert = ratios.every(annualBand);
  else {
    const inc = listing.income || {};
    const sum = withPf.reduce((t, u) => t + (isNum(u.count) && u.count > 0 ? u.count : 1) * u.pro_forma_rent, 0);
    convert = [pos(inc.gsi), pos(inc.goi)].some((g) => g != null && Math.abs(sum - g) / g <= 0.15);
  }
  if (convert) return { lines: mix.map((u) => (isNum(u.pro_forma_rent) ? { ...u, pro_forma_rent: u.pro_forma_rent / 12 } : u)), status: 'converted' };
  if (ratios.some((r) => r > 3 || annualBand(r))) return { lines: mix.map((u) => ({ ...u, pro_forma_rent: null })), status: 'hidden' };
  return { lines: mix, status: 'ok' };
}

/** Listing with its unit mix replaced by effectiveUnitMix() lines (shallow copy; the original is untouched). */
function withEffectiveMix(listing) {
  const mix = listing?.income?.unit_mix;
  if (!mix || !mix.length) return listing;
  const eff = effectiveUnitMix(listing);
  return eff.lines === mix ? listing : { ...listing, income: { ...listing.income, unit_mix: eff.lines } };
}

export function rentRoll(listing) {
  const mix = withEffectiveMix(listing).income?.unit_mix || [];
  let actual = null, pf = null, missingActual = 0, missingPf = 0;
  for (const u of mix) {
    const c = isNum(u.count) ? u.count : 1;
    if (isNum(u.actual_rent)) actual = (actual ?? 0) + c * u.actual_rent; else missingActual++;
    if (isNum(u.pro_forma_rent)) pf = (pf ?? 0) + c * u.pro_forma_rent; else missingPf++;
  }
  return { actual, pro_forma: pf, partial_actual: actual != null && missingActual > 0, partial_pro_forma: pf != null && missingPf > 0 };
}

/**
 * Rent upside (pro-forma / actual − 1) computed only across units that carry BOTH an actual and a
 * pro-forma rent > 0. Returns null when there are no such units, or when any unit has a rent on one
 * side only (partial roll → apples-to-oranges). Rows with neither rent are ignored.
 */
export function rentUpside(listing) {
  const mix = withEffectiveMix(listing).income?.unit_mix || [];
  let actual = 0, pf = 0, paired = 0;
  for (const u of mix) {
    const hasA = isNum(u.actual_rent) && u.actual_rent > 0;
    const hasP = isNum(u.pro_forma_rent) && u.pro_forma_rent > 0;
    if (!hasA && !hasP) continue;
    if (hasA !== hasP) return null;
    const c = isNum(u.count) && u.count > 0 ? u.count : 1;
    actual += c * u.actual_rent; pf += c * u.pro_forma_rent; paired++;
  }
  if (!paired) return null;
  const r = div(pf, actual);
  return r == null || r - 1 > 3 ? null : r - 1; // v2.16.6: never show upside above 300%
}

/** Σ annual_amount, skipping included_in_tax_bill duplicates when a base_tax line is present. */
export function annualCarryingCost(listing) {
  const items = listing.carrying_costs?.items || [];
  if (!items.length) return null;
  const hasBaseTax = items.some((i) => i.kind === 'base_tax');
  let total = 0, any = false;
  for (const it of items) {
    if (hasBaseTax && it.included_in_tax_bill === true && it.kind !== 'base_tax') continue;
    const a = isNum(it.annual_amount) ? it.annual_amount : annualize(it.amount, it.period);
    if (isNum(a)) { total += a; any = true; }
  }
  return any ? total : null;
}

const HOA_KINDS = new Set(['hoa', 'condo_fee', 'master_association']);

/** Monthly HOA-type dues (HOA, condo fee, master association), or null when none are listed. */
export function hoaMonthly(listing) {
  const items = (listing.carrying_costs?.items || []).filter((i) => HOA_KINDS.has(i.kind));
  if (!items.length) return null;
  let t = 0, any = false;
  for (const it of items) {
    const a = isNum(it.annual_amount) ? it.annual_amount : annualize(it.amount, it.period);
    if (isNum(a)) { t += a / 12; any = true; }
  }
  return any ? t : null;
}

/** Annual base property tax, or null. */
export function annualTax(listing) {
  const items = (listing.carrying_costs?.items || []).filter((i) => i.kind === 'base_tax');
  if (!items.length) return null;
  let t = 0, any = false;
  for (const it of items) {
    const a = isNum(it.annual_amount) ? it.annual_amount : annualize(it.amount, it.period);
    if (isNum(a)) { t += a; any = true; }
  }
  return any ? t : null;
}

/** DerivedMetrics (SPEC §3) + a few extras used by views/validation. */
export function deriveMetrics(listing) {
  const p = listing.prices || {};
  const inc = listing.income || null;
  // v2.16.6: a price, size or income of 0 or less is "not reported" for the math.
  const price_basis = pos(p.close) ?? pos(p.list);
  const units = unitsOf(listing);
  const rr = rentRoll(listing);
  const egi = inc ? (isNum(inc.goi) ? inc.goi : isNum(inc.gsi) ? inc.gsi : null) : null;
  return {
    price_basis,
    price_per_sqft: div(price_basis, pos(listing.sqft)),
    price_per_unit: div(price_basis, units),
    sale_to_list: pos(p.close) != null ? div(p.close, pos(p.list)) : null,
    sale_to_orig_list: pos(p.close) != null ? div(p.close, pos(p.orig_list)) : null,
    implied_cap_rate: inc && price_basis != null ? div(noiForMath(listing).noi, price_basis) : null,
    implied_grm: inc && pos(inc.gsi) != null ? div(price_basis, inc.gsi) : null,
    actual_monthly_rent: rr.actual,
    pro_forma_monthly_rent: rr.pro_forma,
    rent_upside: rentUpside(listing),
    annual_carrying_cost: annualCarryingCost(listing),
    // extras
    units,
    effective_gross_income: egi,
    computed_noi: inc && isNum(egi) && isNum(inc.op_exp) ? egi - inc.op_exp : null,
    expense_ratio: inc ? div(inc.op_exp, egi) : null,
    rent_roll_annual: rr.actual != null ? rr.actual * 12 : null,
  };
}

/** Unit-mix lines & totals (mirrors the 'Unit Mix' sheet formulas). */
export function unitMixTable(listing) {
  const mix = withEffectiveMix(listing).income?.unit_mix || [];
  const lines = mix.map((u) => {
    const am = isNum(u.actual_rent) ? u.count * u.actual_rent : null;
    const pm = isNum(u.pro_forma_rent) ? u.count * u.pro_forma_rent : null;
    return {
      count: u.count, beds: u.beds, baths: u.baths, actual_rent: u.actual_rent, pro_forma_rent: u.pro_forma_rent,
      actual_monthly: am, pro_forma_monthly: pm,
      actual_annual: am != null ? am * 12 : null, pro_forma_annual: pm != null ? pm * 12 : null,
      upside_monthly: am != null && pm != null ? pm - am : null,
      upside_pct: am != null && pm != null && am !== 0 && pm / am - 1 <= 3 ? pm / am - 1 : null,
    };
  });
  const sum = (k) => lines.reduce((s, l) => s + (isNum(l[k]) ? l[k] : 0), 0);
  const totals = {
    count: sum('count'), actual_monthly: sum('actual_monthly'), pro_forma_monthly: sum('pro_forma_monthly'),
    actual_annual: sum('actual_annual'), pro_forma_annual: sum('pro_forma_annual'), upside_monthly: sum('upside_monthly'),
  };
  totals.upside_pct = totals.actual_monthly !== 0 ? totals.pro_forma_monthly / totals.actual_monthly - 1 : null;
  if (totals.upside_pct != null && totals.upside_pct > 3) totals.upside_pct = null;
  return { lines, totals };
}

/* ------------------------------------------------- Excel-semantics aggregates */

export const nums = (values) => values.filter(isNum);

/** AVERAGE: ignores blanks/text; #DIV/0! (→ null) on no numbers. */
export function xlAverage(values) { const n = nums(values); return n.length ? n.reduce((a, b) => a + b, 0) / n.length : null; }
/** MEDIAN: ignores blanks/text; #NUM! (→ null) on no numbers. */
export function xlMedian(values) {
  const n = nums(values).sort((a, b) => a - b);
  if (!n.length) return null;
  const m = n.length >> 1;
  return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2;
}
/** MIN/MAX: return 0 on no numbers (Excel behavior). */
export function xlMin(values) { const n = nums(values); return n.length ? Math.min(...n) : 0; }
export function xlMax(values) { const n = nums(values); return n.length ? Math.max(...n) : 0; }
export function xlSum(values) { return nums(values).reduce((a, b) => a + b, 0); }
export function xlCount(values) { return nums(values).length; }

/**
 * Multi-listing KPI bar (SPEC §4.1). Subjects are excluded from statistics.
 * v2.16.6: prices, $/SqFt, $/Unit need a value above 0; year built 1600 to this year + 2; lot above 0. Leased listings
 * count in the listing count, units and days on market, and are left out of price, $/SqFt, $/Unit, cap rate, GRM,
 * sale to list and closed volume (`leased` says how many).
 */
export function marketSummary(listings, opts = {}) {
  const comps = (listings || []).filter((l) => l.role !== 'subject');
  const priced = comps.filter((l) => !isLeased(l));
  const all = comps.map(deriveMetrics);
  const d = priced.map(deriveMetrics);
  const pick = (k) => d.map((x) => x[k]);
  const withNoi = d.filter((x) => x.implied_cap_rate != null);
  const closes = priced.map((l) => pos(l.prices?.close));
  const doms = comps.map((l) => (isNum(l.dom) && l.dom >= 0 ? l.dom : null));
  const grms = d.filter((x) => x.implied_grm != null);
  return {
    count: comps.length,
    leased: comps.length - priced.length,
    avg_price: xlAverage(pick('price_basis')),
    median_price: xlMedian(pick('price_basis')),
    min_price: nums(pick('price_basis')).length ? xlMin(pick('price_basis')) : null,
    max_price: nums(pick('price_basis')).length ? xlMax(pick('price_basis')) : null,
    avg_close: xlAverage(closes),
    median_close: xlMedian(closes),
    avg_ppsf: xlAverage(pick('price_per_sqft')),
    median_ppsf: xlMedian(pick('price_per_sqft')),
    avg_ppu: xlAverage(pick('price_per_unit')),
    median_dom: xlMedian(doms),
    avg_dom: xlAverage(doms),
    median_cap: withNoi.length >= 2 ? xlMedian(withNoi.map((x) => x.implied_cap_rate)) : null,
    avg_cap: withNoi.length >= 2 ? xlAverage(withNoi.map((x) => x.implied_cap_rate)) : null,
    median_sale_to_list: xlMedian(pick('sale_to_list')),
    avg_year_built: xlAverage(comps.map((l) => usableYear(l.year_built, opts.currentYear))),
    median_lot: xlMedian(comps.map((l) => pos(l.lot_sqft))),
    median_grm: grms.length >= 2 ? xlMedian(grms.map((x) => x.implied_grm)) : null,
    total_units: xlSum(all.map((x) => x.units)),
    closed_volume: xlSum(closes),
  };
}

/** "2 leased listings left out of price figures." or '' (v2.16.6). */
export function leasedNote(n) {
  return n > 0 ? `${n} leased listing${n === 1 ? '' : 's'} left out of price figures.` : '';
}
