/**
 * mls/regional.js — cross-state regional field registry (SPEC §3.3). PURE.
 *
 * Never hardcode one state's tax/HOA model: carrying costs are structured CostItems; state-specific
 * attributes are RegionalFields keyed from this registry (or 'custom:<slug>' — never dropped).
 */
import { annualize, deriveMetrics } from './derive.js';

/**
 * Config constant — NEEDS GUSTAVO / BROKER VERIFICATION before launch (SPEC §3.3).
 * States where many MLSs restrict publication of sold prices.
 */
export const NON_DISCLOSURE_STATES = Object.freeze(['TX', 'UT', 'ID', 'KS', 'LA', 'MS', 'MO', 'MT', 'NM', 'ND', 'WY', 'AK']);

const F = (key, label, value_type, aliases, extra = {}) => ({ key, label, value_type, aliases, severity: 'info', client_visible: true, ...extra });
const C = (kind, label, aliases, extra = {}) => ({ kind, label, aliases, ...extra });

/** Region definitions. `aliases` are matched against normalized header/label text. */
export const REGIONS = Object.freeze({
  CA: {
    states: ['CA'],
    costs: [C('mello_roos', 'Mello-Roos (CFD)', [/mello\s*-?\s*roos/, /\bcfd\b/, /community facilities/], { included_in_tax_bill: true })],
    fields: [
      F('ca.rent_control', 'Rent control / stabilization', 'bool', [/rent\s*(control|stabiliz)/, /\brso\b/], { severity: 'notice' }),
      F('ca.adu', 'ADU / JADU', 'text', [/\b(j?adu)\b/, /accessory dwelling/]),
      F('ca.fire_hazard_zone', 'Fire hazard zone', 'text', [/fire\s*(hazard|zone|severity)/, /natural hazard/], { severity: 'warning' }),
      F('ca.solar', 'Solar (owned / lease / PPA)', 'enum', [/\bsolar\b/, /\bppa\b/]),
      F('ca.slc', 'Sale conditions (SLC)', 'enum', [/^slc$/, /special\s*(listing|sale)?\s*conditions?/, /sale\s*type/]),
      F('ca.prop13_reassessment', 'Prop 13 reassessment', 'text', [], { severity: 'notice', derivedOnly: true }),
    ],
  },
  FL: {
    states: ['FL'],
    costs: [C('cdd_fee', 'CDD fee', [/\bcdd\b/, /community development district/]), C('flood_insurance', 'Flood insurance', [/flood\s*insurance/])],
    fields: [
      F('fl.flood_zone', 'FEMA flood zone', 'enum', [/flood\s*zone/, /fema/], { severity: 'warning' }),
      F('fl.elevation', 'Elevation', 'number', [/elevation/]),
      F('fl.milestone_inspection', 'Milestone inspection', 'text', [/milestone/]),
      F('fl.sirs', 'SIRS (structural integrity reserve study)', 'text', [/\bsirs\b/, /structural integrity/]),
      F('fl.homestead', 'Homestead exemption', 'bool', [/homestead/]),
      F('fl.impact_protection', 'Impact windows / hurricane protection', 'text', [/impact\s*(windows|glass)/, /hurricane/, /storm\s*protection/]),
      F('fl.lease_restrictions', 'Lease restrictions', 'text', [/lease\s*(restriction|limit)/, /min(imum)?\s*lease/]),
    ],
  },
  TX: {
    states: ['TX'],
    costs: [C('mud_tax', 'MUD tax', [/\bmud\b/, /municipal utility/]), C('pid_assessment', 'PID assessment', [/\bpid\b/, /public improvement/])],
    taxRate: [/tax\s*rate/, /total\s*tax\s*rate/],
    fields: [
      F('tx.isd', 'School district (ISD)', 'text', [/\bisd\b/, /school\s*district/]),
      F('tx.exemptions', 'Tax exemptions', 'text', [/exemptions?/]),
      F('tx.option_period', 'Option period', 'text', [/option\s*(period|fee)/, /termination option/]),
      F('tx.survey_available', 'Survey available', 'bool', [/survey\s*(available|on\s*file)?$/]),
    ],
  },
  NY: {
    states: ['NY'],
    costs: [C('coop_maintenance', 'Co-op maintenance', [/maintenance/]), C('common_charges', 'Common charges', [/common\s*charges?/])],
    deductibleShare: [/tax\s*deduct/],
    fields: [
      F('ny.flip_tax', 'Flip tax', 'text', [/flip\s*tax/], { severity: 'notice' }),
      F('ny.shares', 'Shares', 'number', [/^shares$/, /number of shares/]),
      F('ny.max_financing', 'Max financing', 'percent', [/max(imum)?\s*financ/]),
      F('ny.board_approval', 'Board approval required', 'bool', [/board\s*approv/]),
      F('ny.sublet_policy', 'Sublet / pied-à-terre policy', 'text', [/sublet/, /pied/]),
      F('ny.tax_abatement', 'Tax abatement (421-a / J-51 / PILOT)', 'text', [/abatement/, /421\s*-?\s*a/, /j\s*-?\s*51/, /\bpilot\b/]),
    ],
  },
  MIDATL: {
    states: ['MD', 'DC', 'VA', 'PA', 'NJ', 'DE'],
    costs: [C('ground_rent', 'Ground rent', [/ground\s*rent/]), C('ffbc', 'Front foot benefit charge', [/\bffbc\b/, /front\s*foot/])],
    fields: [
      F('midatl.capital_contribution', 'Capital contribution', 'money', [/capital\s*contribution/]),
      F('midatl.historic_district', 'Historic district', 'bool', [/historic/]),
      F('midatl.water_sewer', 'Water / sewer (well / septic / public)', 'enum', [/water\s*\/?\s*sewer/, /septic/, /\bwell\b/]),
      F('midatl.transfer_tax_split', 'Transfer tax split', 'text', [/transfer\s*tax/, /recordation/]),
    ],
  },
  MW: {
    states: ['IL', 'WI', 'MN', 'OH'],
    costs: [C('ssa_tax', 'Special service area (SSA)', [/\bssa\b/, /special service area/]),
      C('master_association', 'Master association', [/master\s*assoc/]), C('special_assessment', 'Special assessment', [/special\s*assessment/])],
    fields: [
      F('mw.tax_exemptions', 'Tax exemptions', 'text', [/exemptions?/]),
      F('mw.garage_ownership', 'Garage ownership (deeded / leased)', 'enum', [/garage\s*(ownership|deeded|leased)/]),
      F('mw.attorney_review', 'Attorney review', 'text', [/attorney\s*review/]),
    ],
  },
  AZ: {
    states: ['AZ'],
    costs: [C('solar_lease', 'Solar lease', [/solar\s*(lease|ppa)/])],
    fields: [
      F('az.hoa_transfer_fee', 'HOA transfer / capital improvement fee', 'money', [/transfer\s*fee/, /capital\s*improvement/]),
      F('az.irrigation', 'Irrigation', 'text', [/irrigation/]),
      F('az.age_restricted', '55+ age restricted', 'bool', [/age\s*restrict/, /55\s*\+/]),
      F('az.pool_heated', 'Pool / spa heated', 'bool', [/pool.*heat/, /heated\s*pool/]),
      F('az.master_planned', 'Master planned community', 'text', [/master\s*plan/]),
    ],
  },
  WA: {
    states: ['WA'],
    costs: [C('sewer_capacity_charge', 'Sewer capacity charge', [/sewer\s*capacity/])],
    fields: [
      F('wa.form17', 'Form 17 (seller disclosure)', 'text', [/form\s*17/]),
      F('wa.adu_dadu', 'ADU / DADU', 'text', [/\bd?adu\b/]),
      F('wa.view_waterfront', 'View / waterfront', 'text', [/waterfront/, /^view/]),
      F('wa.heat_source', 'Heat source', 'text', [/heat\s*(source|pump)/, /mini\s*-?\s*split/, /energy\s*source/]),
    ],
  },
});

/** Universal carrying-cost aliases (any state). */
export const UNIVERSAL_COSTS = Object.freeze([
  C('base_tax', 'Property tax', [/^(annual\s*)?(property\s*)?tax(es)?(\s*annual)?(\s*amount)?$/, /tax\s*annual\s*amount/, /^taxes$/]),
  C('hoa', 'HOA', [/\bhoa\b/, /association\s*fee/, /assoc\s*fee/]),
  C('condo_fee', 'Condo fee', [/condo\s*fee/]),
  C('special_assessment', 'Special assessment', [/special\s*assessment/]),
]);

export function regionKeyFor(state) {
  const s = String(state || '').toUpperCase();
  for (const [k, r] of Object.entries(REGIONS)) if (r.states.includes(s)) return k;
  return null;
}
export function regionFor(state) { const k = regionKeyFor(state); return k ? REGIONS[k] : null; }

/** Registry keys for extractor prompts: the detected state's keys plus an `other` escape hatch. */
export function registryKeysFor(state) {
  const r = regionFor(state);
  return {
    cost_kinds: [...(r ? r.costs.map((c) => c.kind) : []), ...UNIVERSAL_COSTS.map((c) => c.kind), 'other'],
    field_keys: [...(r ? r.fields.filter((f) => !f.derivedOnly).map((f) => f.key) : []), 'custom:<slug>'],
  };
}

const norm = (s) => String(s || '').toLowerCase().replace(/[_]+/g, ' ').replace(/[^a-z0-9+%\/\- ]+/g, ' ').replace(/\s+/g, ' ').trim();

export function periodFromLabel(label) {
  const t = norm(label);
  if (/month|\bmo\b|\/mo|mthly|monthly/.test(t)) return 'monthly';
  if (/quarter|\bqtr\b/.test(t)) return 'quarterly';
  if (/semi|half/.test(t)) return 'semiannual';
  if (/one\s*time|transfer|initiation/.test(t)) return 'one_time';
  return 'annual';
}

/**
 * Match a raw header/label to the registry.
 * @returns {null | {type:'cost', kind, label, included_in_tax_bill?, state_scope}
 *               | {type:'field', key, label, value_type, severity, client_visible, state_scope}
 *               | {type:'tax_rate'} | {type:'tax_deductible_share'}}
 */
export function matchRegionalLabel(label, state) {
  const t = norm(label);
  if (!t) return null;
  // Known state → only that region (+ universal); unknown state → every region in registry order.
  const own = regionKeyFor(state);
  const order = own ? [own] : Object.keys(REGIONS);
  for (const k of order) {
    const r = REGIONS[k];
    if (r.taxRate && r.taxRate.some((re) => re.test(t))) return { type: 'tax_rate' };
    if (r.deductibleShare && r.deductibleShare.some((re) => re.test(t))) return { type: 'tax_deductible_share' };
    for (const c of r.costs) if (c.aliases.some((re) => re.test(t))) return { type: 'cost', kind: c.kind, label: c.label, included_in_tax_bill: c.included_in_tax_bill ?? null, state_scope: r.states.length === 1 ? r.states[0] : null };
    for (const f of r.fields) if (!f.derivedOnly && f.aliases.some((re) => re.test(t))) return { type: 'field', key: f.key, label: f.label, value_type: f.value_type, severity: f.severity, client_visible: f.client_visible, state_scope: r.states.length === 1 ? r.states[0] : k };
  }
  for (const c of UNIVERSAL_COSTS) if (c.aliases.some((re) => re.test(t))) return { type: 'cost', kind: c.kind, label: c.label, included_in_tax_bill: null, state_scope: null };
  return null;
}

export function customKey(label) {
  return 'custom:' + norm(label).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

export function makeCostItem(kind, label_raw, amount, period, opts = {}) {
  return { kind, label_raw: String(label_raw || ''), amount, period, annual_amount: annualize(amount, period),
    included_in_tax_bill: opts.included_in_tax_bill ?? null, note: opts.note ?? null };
}

export function makeRegionalField(match, value, raw_text, opts = {}) {
  return {
    key: match.key, state_scope: match.state_scope && match.state_scope.length === 2 ? match.state_scope : null,
    label: match.label, value, value_type: match.value_type || 'text', raw_text: raw_text ?? null,
    severity: match.severity || 'info', origin: opts.origin || 'extracted', client_visible: match.client_visible !== false,
  };
}

export const PROP13_MESSAGE = "Property taxes reassess to purchase price at sale; the seller's current bill is not a guide.";

const PROP13_LABEL = /\bprop(?:osition)?\.?\s*13\b/i;
const regionalKind = (f) => (f && (f.key === 'ca.prop13_reassessment' || PROP13_LABEL.test(String(f.label || ''))) ? 'prop13'
  : f && /(^|\.)rent_control$/.test(String(f.key || '')) ? 'rent_control' : null);

/**
 * v2.16.6 (B18): one chip per field. A repeated key, or a second "Prop 13" (or rent control) field, is dropped; the
 * first one wins, so a value the MLS printed is kept over the one Caza derives (derived fields are added last).
 */
export function dedupeRegionalFields(fields) {
  const seen = new Set();
  const out = [];
  for (const f of Array.isArray(fields) ? fields : []) {
    if (!f) continue;
    const ids = [f.key ? `k:${f.key}` : null, regionalKind(f) ? `c:${regionalKind(f)}` : null].filter(Boolean);
    if (ids.some((id) => seen.has(id))) continue;
    ids.forEach((id) => seen.add(id));
    out.push(f);
  }
  return out;
}

/** Derived regional fields (computed locally, idempotent). */
export function deriveRegionalFields(listing) {
  const fields = dedupeRegionalFields((listing.regional_fields || []).filter((f) => f.origin !== 'derived'));
  const state = listing.address?.state;
  // v2.16.6 (B18): the Prop 13 note is added only when the listing does not already carry one.
  if (state === 'CA' && deriveMetrics(listing).price_basis != null && !fields.some((f) => regionalKind(f) === 'prop13')) {
    fields.push({ key: 'ca.prop13_reassessment', state_scope: 'CA', label: 'Prop 13 reassessment', value: PROP13_MESSAGE,
      value_type: 'text', raw_text: null, severity: 'notice', origin: 'derived', client_visible: true });
  }
  if (state === 'CA' && listing.income?.rent_control != null && !fields.some((f) => regionalKind(f) === 'rent_control')) {
    fields.push({ key: 'ca.rent_control', state_scope: 'CA', label: 'Rent control / stabilization', value: listing.income.rent_control,
      value_type: 'bool', raw_text: null, severity: 'notice', origin: 'derived', client_visible: true });
  }
  return fields;
}

export function attributionFooter(mlsName) {
  return `Source: ${mlsName || 'MLS'}. Information deemed reliable but not guaranteed.`;
}

/** Report-level compliance flags (SPEC §3.3 derived rules). Preserves prior acknowledgements. */
export function complianceFlags(report) {
  const prev = new Map((report.compliance || []).map((c) => [c.code, c]));
  const out = [];
  const add = (code, severity, message, listing_uids = []) => out.push({ code, severity, message, listing_uids, acknowledged: !!prev.get(code)?.acknowledged });
  const listings = report.listings || [];
  const byState = new Map();
  for (const l of listings) {
    const s = l.address?.state;
    if (s && NON_DISCLOSURE_STATES.includes(s) && l.prices?.close != null) {
      if (!byState.has(s)) byState.set(s, []);
      byState.get(s).push(l.uid);
    }
  }
  for (const [s, uids] of byState) {
    add('non_disclosure_state', 'warning', `Sold prices in ${s} are restricted by many MLSs. Confirm your MLS rules before sharing.`, uids);
  }
  add('mls_attribution_required', 'notice', attributionFooter(report.source?.mls_name));
  if (report.source?.audience === 'agent') {
    add('agent_report_source', 'notice', 'Compiled from an agent-only MLS report. Agent-only content is removed in Client-Ready Mode.');
  }
  if (/nwmls/i.test(report.source?.mls_name || '')) {
    add('nwmls_branding', 'notice', 'NWMLS listings carry specific copyright and branding requirements. Review before distributing.');
  }
  const failed = (report.extraction?.groups || []).filter((g) => g.status === 'failed');
  if (failed.length) {
    const pages = failed.flatMap((g) => g.pages).sort((a, b) => a - b);
    add('partial_extraction', 'warning', `Pages ${pages.join(', ')} couldn't be read and are omitted from this report.`);
  }
  return out;
}

/** Apply regional derivations + compliance to a whole report (mutates & returns). */
export function applyRegional(report) {
  for (const l of report.listings || []) {
    l.regional_fields = deriveRegionalFields(l);
    for (const it of l.carrying_costs?.items || []) if (it.annual_amount == null) it.annual_amount = annualize(it.amount, it.period);
  }
  report.compliance = complianceFlags(report);
  return report;
}
