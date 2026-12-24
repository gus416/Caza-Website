/**
 * mls/schema.js — Universal Canonical Schema v2 runtime (SPEC §3 + V2-PLAN §1). PURE: no DOM, no chrome.*.
 *
 * v2 (all new fields optional): report.sources[] (source === sources[0]), listing.origin / source_index /
 * merge_conflicts, extended cma block (indicators, comps_used, basis_note, manual/printed price), report.commentary
 * (Agent Notes), report.tour + view_prefs.tour_mode (Buyer Tour Mode), report.possible_duplicates (merge review).
 * `migrateReport(v1)` upgrades stored v1 reports in place; a v1 report renders identically after migration.
 *
 *  - constructors with null-for-unknown defaults
 *  - `normalizeListing()` allow-list sanitizer (used for model/server output, imports, store reloads)
 *  - `toClientProjection()` — THE single redaction choke point (SPEC §3.2). Client PDF, xlsx and
 *    share MUST consume its output. It rebuilds every object from an explicit allow-list, so any
 *    key not enumerated below (including `agent_only`) cannot survive by construction.
 *  - `toAgentProjection()` — render-time Agent Mode (UI + PDF only; xlsx/share ignore it).
 *  - `fromSampleParsed()` — adapter for sample-report-parsed.json (percent → fraction etc.).
 */
import { displayTitle } from './report-title.js';
import { isGeneratedCommentary } from './commentary.js';
import { maskText, structuralEvents, patternTargets, maskDeep, BRANDING_PASSTHROUGH_KEYS, stripPrivateRemarksText, stripPrivateRemarksList, clientReportTypeLabel, mentionsPrivateRemarks, isCompensationField, isBlankMaskedLabel, clientRegionalKey, MASK } from './redact.js';

export const SCHEMA_VERSION = 2;
export const ARCHETYPES = ['single_property', 'multi_listing', 'cma', 'market_stats'];
export const INPUT_CLASSES = ['pdf_text', 'pdf_raster', 'csv'];
export const STATUSES = ['active', 'pending', 'contingent', 'closed', 'expired', 'withdrawn', 'canceled', 'coming_soon', 'leased', 'unknown'];
export const PROPERTY_TYPES = ['sfr', 'condo', 'townhome', 'coop', 'multifamily_2_4', 'multifamily_5_plus', 'land', 'commercial', 'manufactured', 'other'];
export const MLS_PLATFORMS = ['matrix', 'flexmls', 'paragon', 'bright', 'rapattoni', 'connectmls', 'other'];
export const COST_KINDS = ['base_tax', 'mello_roos', 'cdd_fee', 'mud_tax', 'pid_assessment', 'hoa', 'condo_fee',
  'master_association', 'coop_maintenance', 'common_charges', 'ground_rent', 'ffbc', 'ssa_tax', 'special_assessment',
  'sewer_capacity_charge', 'solar_lease', 'flood_insurance', 'other'];
export const COST_PERIODS = ['monthly', 'quarterly', 'semiannual', 'annual', 'one_time'];

/* ------------------------------------------------------------------ helpers */

export function uuid() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const int = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);
const str = (v, max = 4000) => {
  if (v == null) return null;
  const s = String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  return s === '' ? null : s.slice(0, max);
};
const bool = (v) => (typeof v === 'boolean' ? v : null);
const date = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const oneOf = (v, list, dflt) => (list.includes(v) ? v : dflt);
const arr = (v) => (Array.isArray(v) ? v : []);

export const US_STATES = { ALABAMA: 'AL', ALASKA: 'AK', ARIZONA: 'AZ', ARKANSAS: 'AR', CALIFORNIA: 'CA', COLORADO: 'CO',
  CONNECTICUT: 'CT', DELAWARE: 'DE', 'DISTRICT OF COLUMBIA': 'DC', FLORIDA: 'FL', GEORGIA: 'GA', HAWAII: 'HI', IDAHO: 'ID',
  ILLINOIS: 'IL', INDIANA: 'IN', IOWA: 'IA', KANSAS: 'KS', KENTUCKY: 'KY', LOUISIANA: 'LA', MAINE: 'ME', MARYLAND: 'MD',
  MASSACHUSETTS: 'MA', MICHIGAN: 'MI', MINNESOTA: 'MN', MISSISSIPPI: 'MS', MISSOURI: 'MO', MONTANA: 'MT', NEBRASKA: 'NE',
  NEVADA: 'NV', 'NEW HAMPSHIRE': 'NH', 'NEW JERSEY': 'NJ', 'NEW MEXICO': 'NM', 'NEW YORK': 'NY', 'NORTH CAROLINA': 'NC',
  'NORTH DAKOTA': 'ND', OHIO: 'OH', OKLAHOMA: 'OK', OREGON: 'OR', PENNSYLVANIA: 'PA', 'RHODE ISLAND': 'RI',
  'SOUTH CAROLINA': 'SC', 'SOUTH DAKOTA': 'SD', TENNESSEE: 'TN', TEXAS: 'TX', UTAH: 'UT', VERMONT: 'VT', VIRGINIA: 'VA',
  WASHINGTON: 'WA', 'WEST VIRGINIA': 'WV', WISCONSIN: 'WI', WYOMING: 'WY', 'PUERTO RICO': 'PR' };

/** 'California' | 'ca' | 'CA' → 'CA'; unknown strings are kept (validate.js flags them). */
export function normState(v) {
  const s = str(v, 40);
  if (!s) return null;
  const u = s.toUpperCase().replace(/\./g, '');
  if (/^[A-Z]{2}$/.test(u)) return u;
  return US_STATES[u] || s.slice(0, 20);
}

/** JSON-safe deep clone (reports are plain data). */
export function clone(obj) {
  return obj == null ? obj : JSON.parse(JSON.stringify(obj));
}

/* ------------------------------------------------------------- constructors */

export function emptyAddress() {
  return { line1: '', unit: null, city: null, state: null, zip: null, county: null, area: null, subdivision: null };
}
export function emptyCarryingCosts() {
  return { items: [], tax_rate: null, tax_year: null, tax_deductible_share: null };
}
export function emptyAgentOnly() {
  return { private_remarks: null, showing_instructions: null, lockbox: null, compensation: null,
    offer_instructions: null, owner_contact: null, occupant_contact: null, other: {} };
}
export function emptyIncome() {
  return { units_total: null, gsi: null, goi: null, op_exp: null, noi: null, reported_cap_rate: null,
    reported_grm: null, rent_control: null, unit_mix: [], expense_items: [], utilities_notes: null };
}
export function createRedactionState() {
  return { mode: 'client', tier2_visible: { sale_terms: false, agent_contacts: false, prepared_for: false },
    events: [], reviewed_at: null, overrides: [] };
}

export function createListing(partial = {}) {
  return normalizeListing({ uid: uuid(), index: 1, role: 'comp', ...partial });
}

export function createReport(partial = {}) {
  return {
    schema_version: SCHEMA_VERSION,
    id: partial.id || uuid(),
    created_at: partial.created_at || new Date().toISOString(),
    title: str(partial.title, 200) || 'MLS Report',
    archetype: oneOf(partial.archetype, ARCHETYPES, 'multi_listing'),
    source: normalizeSource(partial.source || {}),
    listings: arr(partial.listings).map((l, i) => normalizeListing({ index: i + 1, ...l })),
    cma: partial.cma || null,
    market: partial.market || null,
    redaction: { ...createRedactionState(), ...(partial.redaction || {}) },
    compliance: arr(partial.compliance),
    extraction: partial.extraction || { groups: [], model: null, billable_pages: 0 },
    branding_overrides: partial.branding_overrides || null,
    view_prefs: normalizeViewPrefs(partial.view_prefs),
    ...(partial.sources ? { sources: arr(partial.sources).map(normalizeSource) } : {}),
    ...(partial.commentary ? { commentary: partial.commentary } : {}),
    ...(partial.tour ? { tour: partial.tour } : {}),
    // v2.16.3 (agent side only; never projected): listings the agent removed, and where a promoted subject came from
    ...(Array.isArray(partial.removed) && partial.removed.length ? { removed: partial.removed } : {}),
    ...(Number.isInteger(partial.subject_pos) ? { subject_pos: partial.subject_pos } : {}),
  };
}

/**
 * v1 → v2 (idempotent). Adds schema_version 2 and sources[0] = source; nothing else changes, so a v1 report renders
 * exactly as before. Unknown future versions are returned untouched.
 */
export function migrateReport(report) {
  if (!report || typeof report !== 'object') return report;
  if (report.schema_version === SCHEMA_VERSION && Array.isArray(report.sources) && report.sources.length) return report;
  if (report.schema_version != null && report.schema_version > SCHEMA_VERSION) return report;
  const out = { ...report, schema_version: SCHEMA_VERSION };
  if (!Array.isArray(out.sources) || !out.sources.length) out.sources = [normalizeSource(out.source || {})];
  out.view_prefs = normalizeViewPrefs(out.view_prefs);
  return out;
}

/**
 * Per-report display preferences. investor_mode: null = auto (ON for multifamily, OFF for SFR/condo).
 * tour_mode (v2): Buyer Tour Mode on/off; status_filter (v2): status groups shown on the map/table (empty = all).
 */
export function normalizeViewPrefs(v) {
  const out = { investor_mode: v && typeof v.investor_mode === 'boolean' ? v.investor_mode : null };
  if (v && v.tour_mode === true) out.tour_mode = true;
  if (v && Array.isArray(v.status_filter)) {
    const f = v.status_filter.filter((g) => ['subject', 'active', 'pending', 'closed', 'other'].includes(g));
    if (f.length) out.status_filter = [...new Set(f)];
  }
  return out;
}

const PHOTO_URL = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
export const MAX_PHOTO_URL_LENGTH = 2000000;

/** Listing photo (public, client-safe): a data: URL only — never a remote URL (CSP img-src 'self' data: blob:). */
export function normalizePhoto(p) {
  if (!p || typeof p !== 'object' || typeof p.data_url !== 'string') return null;
  if (p.data_url.length > MAX_PHOTO_URL_LENGTH || !PHOTO_URL.test(p.data_url)) return null;
  return {
    data_url: p.data_url,
    mime: (/^data:(image\/[a-z]+);/.exec(p.data_url) || [])[1] || 'image/jpeg',
    width: int(p.width), height: int(p.height), bytes: int(p.bytes),
    source: oneOf(p.source, ['pdf', 'manual'], 'pdf'),
    source_file: str(p.source_file, 260), page: int(p.page), object_id: int(p.object_id),
  };
}

export function normalizeSource(s) {
  return {
    file_name: str(s.file_name, 260) || 'untitled',
    file_sha256: str(s.file_sha256, 64) || '',
    input_class: oneOf(s.input_class, INPUT_CLASSES, 'csv'),
    page_count: int(s.page_count),
    row_count: int(s.row_count),
    mls_platform: s.mls_platform == null ? null : oneOf(s.mls_platform, MLS_PLATFORMS, 'other'),
    mls_name: str(s.mls_name, 80),
    report_type_label: str(s.report_type_label, 120),
    audience: oneOf(s.audience, ['agent', 'client', 'unknown'], 'unknown'),
    printed_at: str(s.printed_at, 40),
  };
}

/* ------------------------------------------------------ allow-list sanitizer */

function normalizeCostItem(c) {
  return {
    kind: oneOf(c.kind, COST_KINDS, 'other'),
    label_raw: str(c.label_raw, 80) || '',
    amount: num(c.amount) ?? 0,
    period: oneOf(c.period, COST_PERIODS, 'annual'),
    annual_amount: num(c.annual_amount),
    included_in_tax_bill: bool(c.included_in_tax_bill),
    note: str(c.note, 400),
  };
}

function normalizeRegionalField(f) {
  const v = f.value;
  return {
    key: str(f.key, 80) || 'custom:unknown',
    state_scope: str(f.state_scope, 8),
    label: str(f.label, 80) || '',
    value: typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'boolean' ? v : str(v, 400),
    value_type: oneOf(f.value_type, ['bool', 'money', 'percent', 'text', 'enum', 'date', 'number'], 'text'),
    raw_text: str(f.raw_text, 400),
    severity: oneOf(f.severity, ['info', 'notice', 'warning'], 'info'),
    origin: oneOf(f.origin, ['extracted', 'derived'], 'extracted'),
    client_visible: f.client_visible !== false,
  };
}

function normalizeIncome(inc) {
  if (!inc || typeof inc !== 'object') return null;
  return {
    units_total: int(inc.units_total),
    gsi: num(inc.gsi), goi: num(inc.goi), op_exp: num(inc.op_exp), noi: num(inc.noi),
    reported_cap_rate: num(inc.reported_cap_rate), reported_grm: num(inc.reported_grm),
    rent_control: bool(inc.rent_control),
    unit_mix: arr(inc.unit_mix).map((u) => ({
      count: int(u.count) ?? 1, beds: num(u.beds), baths: num(u.baths), garage: num(u.garage),
      furnished: bool(u.furnished), actual_rent: num(u.actual_rent), pro_forma_rent: num(u.pro_forma_rent),
    })),
    expense_items: arr(inc.expense_items).map((e) => ({ label: str(e.label, 80) || '', annual_amount: num(e.annual_amount) ?? 0 })),
    utilities_notes: str(inc.utilities_notes, 400),
  };
}

function normalizeAgentOnly(ao) {
  if (!ao || typeof ao !== 'object') return null;
  const other = {};
  if (ao.other && typeof ao.other === 'object') {
    for (const k of Object.keys(ao.other)) { const v = str(ao.other[k]); if (v) other[String(k).slice(0, 80)] = v; }
  }
  const out = {
    private_remarks: str(ao.private_remarks), showing_instructions: str(ao.showing_instructions),
    lockbox: str(ao.lockbox, 400), compensation: str(ao.compensation, 400), offer_instructions: str(ao.offer_instructions),
    owner_contact: str(ao.owner_contact, 400), occupant_contact: str(ao.occupant_contact, 400), other,
  };
  const any = Object.entries(out).some(([k, v]) => (k === 'other' ? Object.keys(v).length > 0 : v != null));
  return any ? out : null;
}

/** Allow-list normalize any listing-like object into the canonical shape. */
export function normalizeListing(l = {}) {
  const a = l.address || {};
  const p = l.prices || {};
  const d = l.dates || {};
  const at = l.attribution || {};
  const geo = l.geo && num(l.geo.lat) != null && num(l.geo.lng) != null ? {
    lat: l.geo.lat, lng: l.geo.lng,
    source: oneOf(l.geo.source, ['source_file', 'census', 'nominatim', 'manual'], 'source_file'),
    quality: oneOf(l.geo.quality, ['rooftop', 'street', 'approximate'], 'street'),
  } : null;
  const cc = l.carrying_costs || {};
  return {
    uid: str(l.uid, 64) || uuid(),
    index: int(l.index) ?? 1,
    role: l.role === 'subject' ? 'subject' : 'comp',
    listing_id: str(l.listing_id, 40),
    address: {
      line1: str(a.line1, 160) || '', unit: str(a.unit, 20), city: str(a.city, 80), state: normState(a.state),
      zip: str(a.zip, 10), county: str(a.county, 80), area: str(a.area, 120), subdivision: str(a.subdivision, 120),
    },
    parcel_number: str(l.parcel_number, 40),
    geo,
    status: oneOf(l.status, STATUSES, 'unknown'), status_raw: str(l.status_raw, 40),
    property_type: oneOf(l.property_type, PROPERTY_TYPES, 'other'), property_subtype_raw: str(l.property_subtype_raw, 80),
    special_conditions: str(l.special_conditions, 80),
    prices: {
      orig_list: num(p.orig_list), list: num(p.list), close: num(p.close),
      printed_price_per_sqft: num(p.printed_price_per_sqft), printed_price_per_unit: num(p.printed_price_per_unit),
    },
    dates: { on_market: date(d.on_market), contract: date(d.contract), close: date(d.close) },
    dom: int(l.dom), cdom: int(l.cdom),
    beds: num(l.beds), baths_total: num(l.baths_total), baths_full: num(l.baths_full), baths_half: num(l.baths_half),
    sqft: num(l.sqft), lot_sqft: num(l.lot_sqft), year_built: int(l.year_built), levels: str(l.levels, 40),
    parking_total: num(l.parking_total), garage_spaces: num(l.garage_spaces),
    income: normalizeIncome(l.income),
    carrying_costs: {
      items: arr(cc.items).map(normalizeCostItem),
      tax_rate: num(cc.tax_rate), tax_year: int(cc.tax_year), tax_deductible_share: num(cc.tax_deductible_share),
    },
    regional_fields: arr(l.regional_fields).map(normalizeRegionalField),
    sale_terms: l.sale_terms ? {
      buyer_financing: str(l.sale_terms.buyer_financing, 80),
      concessions_amount: num(l.sale_terms.concessions_amount),
      concessions_notes: str(l.sale_terms.concessions_notes, 400),
    } : null,
    public_remarks: str(l.public_remarks, 4000),
    feature_bullets: arr(l.feature_bullets).map((b) => str(b, 160)).filter(Boolean).slice(0, 4),
    photo: normalizePhoto(l.photo),
    attribution: {
      listing_agent: str(at.listing_agent, 120), listing_office: str(at.listing_office, 120),
      buyer_agent: str(at.buyer_agent, 120), buyer_office: str(at.buyer_office, 120),
      listing_agent_phone: str(at.listing_agent_phone, 40), listing_agent_email: str(at.listing_agent_email, 120),
    },
    agent_only: normalizeAgentOnly(l.agent_only),
    provenance: { pages: arr(l.provenance?.pages).map(int).filter((x) => x != null), csv_row: int(l.provenance?.csv_row) },
    flags: arr(l.flags).map((f) => ({ field_path: str(f.field_path, 80) || '', code: str(f.code, 60) || '', message: str(f.message, 300) || '', severity: f.severity === 'verify' ? 'verify' : 'info' })),
    edited_fields: arr(l.edited_fields).map((x) => str(x, 80)).filter(Boolean),
    // v2 (optional; absent stays absent so v1 output is unchanged)
    ...(l.origin != null ? { origin: oneOf(l.origin, ['mls', 'manual', 'zillow'], 'mls') } : {}),
    ...(int(l.source_index) != null ? { source_index: int(l.source_index) } : {}),
    ...(Array.isArray(l.merge_conflicts) && l.merge_conflicts.length ? { merge_conflicts: l.merge_conflicts.slice(0, 40).map((c) => ({ field: str(c && c.field, 80) || '', values: arr(c && c.values).slice(0, 4), chosen: c ? c.chosen ?? null : null })) } : {}),
  };
}

/* --------------------------------------------------------- runtime validator */

/** Light structural validator for the contract (SPEC §3). Returns { ok, errors[] }. */
export function validateSchema(report) {
  const errors = [];
  const push = (p, m) => errors.push(`${p}: ${m}`);
  if (!report || typeof report !== 'object') return { ok: false, errors: ['report: not an object'] };
  if (report.schema_version !== SCHEMA_VERSION) push('schema_version', `must be ${SCHEMA_VERSION}`);
  if (!ARCHETYPES.includes(report.archetype)) push('archetype', 'invalid');
  if (!report.source || !INPUT_CLASSES.includes(report.source.input_class)) push('source.input_class', 'invalid');
  if (!Array.isArray(report.listings)) push('listings', 'must be an array');
  (report.listings || []).forEach((l, i) => {
    const p = `listings[${i}]`;
    if (typeof l.uid !== 'string' || !l.uid) push(`${p}.uid`, 'required');
    if (!STATUSES.includes(l.status)) push(`${p}.status`, 'invalid');
    if (!PROPERTY_TYPES.includes(l.property_type)) push(`${p}.property_type`, 'invalid');
    for (const k of ['on_market', 'contract', 'close']) {
      const v = l.dates?.[k]; if (v != null && !/^\d{4}-\d{2}-\d{2}$/.test(v)) push(`${p}.dates.${k}`, 'must be YYYY-MM-DD');
    }
    const cap = l.income?.reported_cap_rate;
    if (cap != null && (cap < 0 || cap > 1)) push(`${p}.income.reported_cap_rate`, 'rates are fractions (0–1)');
    for (const k of ['orig_list', 'list', 'close']) {
      const v = l.prices?.[k]; if (v != null && (typeof v !== 'number' || !Number.isFinite(v))) push(`${p}.prices.${k}`, 'must be a number or null');
    }
  });
  const r = report.redaction;
  if (!r || !['client', 'agent'].includes(r.mode)) push('redaction.mode', 'invalid');
  return { ok: errors.length === 0, errors };
}

/* --------------------------------------------------- redaction projections */

function setPath(obj, path, value) {
  const parts = path.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) { o = o[/^\d+$/.test(parts[i]) ? Number(parts[i]) : parts[i]]; if (o == null) return; }
  const last = parts[parts.length - 1];
  o[/^\d+$/.test(last) ? Number(last) : last] = value;
}
function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[/^\d+$/.test(k) ? Number(k) : k]), obj);
}

/** Compute every redaction event for a report (structural + pattern). Pure. */
export function computeRedactionEvents(report) {
  const overrides = new Set(report.redaction?.overrides || []);
  const events = [];
  for (const l of report.listings || []) {
    events.push(...structuralEvents(l));
    for (const path of patternTargets(l)) {
      events.push(...maskText(getPath(l, path), { listing_uid: l.uid, field_path: path, overrides }).events);
    }
  }
  events.push(...maskReportBlocks(report, overrides).events);
  events.push(...maskText(str(displayTitle(report), 200) || 'MLS Report', { listing_uid: 'report', field_path: 'title', overrides }).events);
  projectCommentary(report.commentary, overrides, events);
  return events;
}

/**
 * Pattern-mask report-level free text (cma, market, branding_overrides). cma.prepared_for is Tier 2
 * and handled by the caller; branding keys that carry the agent's own contact/brand data pass through.
 */
function maskReportBlocks(report, overrides) {
  const events = [];
  const run = (v, root, skipKeys) => {
    if (v == null) return null;
    const r = maskDeep(v, root, { overrides, skipKeys });
    events.push(...r.events);
    return r.value;
  };
  const { prepared_for: _pf, ...cmaRest } = report.cma || {};
  return {
    cma: report.cma ? run(cmaRest, 'cma') : null,
    market: run(report.market ?? null, 'market'),
    branding_overrides: run(report.branding_overrides ?? null, 'branding_overrides', BRANDING_PASSTHROUGH_KEYS),
    events,
  };
}

/** Explicit allow-list for one listing in client mode. Anything not listed here is dropped. */
function projectListingClient(l, tier2, overrides) {
  const n = normalizeListing(l); // canonical shape first (drops unknown keys)
  const out = {
    uid: n.uid, index: n.index, role: n.role, listing_id: n.listing_id,
    address: { ...n.address }, parcel_number: n.parcel_number, geo: n.geo ? { ...n.geo } : null,
    status: n.status, status_raw: n.status_raw, property_type: n.property_type, property_subtype_raw: n.property_subtype_raw,
    special_conditions: n.special_conditions, prices: { ...n.prices }, dates: { ...n.dates },
    dom: n.dom, cdom: n.cdom, beds: n.beds, baths_total: n.baths_total, baths_full: n.baths_full, baths_half: n.baths_half,
    sqft: n.sqft, lot_sqft: n.lot_sqft, year_built: n.year_built, levels: n.levels,
    parking_total: n.parking_total, garage_spaces: n.garage_spaces,
    income: n.income ? clone(n.income) : null,
    carrying_costs: clone(n.carrying_costs),
    // v2.16.3: compensation fields (BAC, CBB, co-op comp, ...) are agent-only. Dropped here; a structural event follows.
    regional_fields: n.regional_fields.filter((f) => f.client_visible && !isCompensationField(f)).map((f) => ({ ...f })),
    sale_terms: tier2.sale_terms && n.sale_terms ? { ...n.sale_terms } : null,
    // Private-remarks content never reaches client views (see redact.js PRIVATE_REMARKS_REF).
    public_remarks: stripPrivateRemarksText(n.public_remarks),
    feature_bullets: stripPrivateRemarksList([...n.feature_bullets]),
    photo: n.photo ? { ...n.photo } : null, // listing photos are public MLS marketing media (client-safe)
    // Agent NAMES follow the same Tier 2 switch as their phone/email: with agent_contacts off (the client default) only
    // the brokerage/office names stay (the MLS "Listing courtesy of <office>" attribution); the MLS disclaimer footer is
    // rendered from source.mls_name and is unaffected.
    attribution: {
      listing_agent: tier2.agent_contacts ? n.attribution.listing_agent : null, listing_office: n.attribution.listing_office,
      buyer_agent: tier2.agent_contacts ? n.attribution.buyer_agent : null, buyer_office: n.attribution.buyer_office,
      ...(tier2.agent_contacts ? { listing_agent_phone: n.attribution.listing_agent_phone, listing_agent_email: n.attribution.listing_agent_email } : {}),
    },
    // agent_only: intentionally absent (Tier 1). Not null — absent, so share validators can reject the key.
    provenance: { pages: [...n.provenance.pages], csv_row: n.provenance.csv_row },
    flags: n.flags.map((f) => ({ ...f })),
    edited_fields: [...n.edited_fields],
    ...(n.origin ? { origin: n.origin } : {}), // v2: client-safe; source_index / merge_conflicts are NOT projected
  };
  // Pattern pass over the projected public text (paths computed on the projected object).
  const events = structuralEvents(n);
  for (const f of n.regional_fields) {
    if (!f.client_visible || !isCompensationField(f)) continue;
    const k = String(f.key || '').startsWith('custom:') ? clientRegionalKey(f) : f.key; // custom keys: no contact text in ids
    events.push({
      id: `${n.uid}|regional_fields.${k}|structural|0`, listing_uid: n.uid, field_path: `regional_fields.${k}`,
      category: 'compensation', method: 'structural', action: 'removed', preview_masked: `Compensation ${MASK}`, overridden: false,
    });
  }
  for (const path of patternTargets(out)) {
    const res = maskText(getPath(out, path), { listing_uid: n.uid, field_path: path, overrides });
    setPath(out, path, res.text);
    events.push(...res.events);
  }
  // A chip whose label masked down to nothing ("••••: 2%") carries no meaning for a client, only risk: drop it.
  // Custom keys are slugs of the label taken before masking; rebuild them from the masked label so a key never carries
  // what the label hid ("custom:owner-cell-714-555-1212" → "custom:owner-cell"). Client PDF, Excel and share agree.
  out.regional_fields = out.regional_fields.filter((f) => !isBlankMaskedLabel(f.label)).map((f) => ({ ...f, key: clientRegionalKey(f) }));
  return { listing: out, events };
}

/**
 * THE client choke point (SPEC §3.2). Deep-rebuilds via allow-list, removes agent_only,
 * applies Tier 2 visibility, masks pattern hits, and records RedactionState.events.
 * Client-mode PDF, xlsx (always) and share (always) consume this output.
 */
export function toClientProjection(report) {
  const tier2 = { sale_terms: false, agent_contacts: false, prepared_for: false, ...(report.redaction?.tier2_visible || {}) };
  const overrides = new Set(report.redaction?.overrides || []);
  const events = [];
  const listings = (report.listings || []).map((l) => {
    const r = projectListingClient(l, tier2, overrides);
    events.push(...r.events);
    return r.listing;
  });
  const blocks = maskReportBlocks(report, overrides);
  events.push(...blocks.events);
  // Display title: a stored file-name title ("gustavo-mls-test.pdf") is replaced by the derived market title.
  const titleMasked = maskText(str(displayTitle(report), 200) || 'MLS Report', { listing_uid: 'report', field_path: 'title', overrides });
  events.push(...titleMasked.events);
  const liveUids = new Set((report.listings || []).map((l) => l.uid));
  // The cap rate inputs line (subject NOI, median comp cap) only projects when the subject's income is in this projection.
  const subj = listings.find((l) => l.role === 'subject');
  const incomeVisible = !!(subj && subj.income && [subj.income.noi, subj.income.gsi, subj.income.goi].some((v) => typeof v === 'number' && Number.isFinite(v)));
  const cma = report.cma ? projectCma(report.cma, blocks.cma, tier2, liveUids, incomeVisible) : null;
  const commentary = projectCommentary(report.commentary, overrides, events);
  const uids = new Set(listings.map((l) => l.uid));
  return {
    schema_version: SCHEMA_VERSION,
    id: report.id,
    created_at: report.created_at,
    title: titleMasked.text,
    archetype: report.archetype,
    source: clientSource(normalizeSource(report.source || {})),
    listings,
    cma,
    market: blocks.market,
    redaction: {
      mode: 'client',
      tier2_visible: { sale_terms: !!tier2.sale_terms, agent_contacts: !!tier2.agent_contacts, prepared_for: !!tier2.prepared_for },
      events,
      reviewed_at: report.redaction?.reviewed_at ?? null,
      overrides: [...overrides],
    },
    compliance: (report.compliance || []).map((c) => ({ code: c.code, severity: c.severity, message: c.message, listing_uids: [...(c.listing_uids || [])], acknowledged: !!c.acknowledged })),
    extraction: report.extraction ? {
      groups: (report.extraction.groups || []).map((g) => ({ id: g.id, pages: [...(g.pages || [])], kind: g.kind, status: g.status, attempts: g.attempts, error: g.status === 'failed' ? 'unreadable' : null })),
      model: report.extraction.model ?? null, billable_pages: report.extraction.billable_pages ?? 0,
    } : { groups: [], model: null, billable_pages: 0 },
    branding_overrides: blocks.branding_overrides,
    view_prefs: normalizeViewPrefs(report.view_prefs),
    // v2 allow-list entries (V2-PLAN §1 "Client-safe? Yes" rows). File names / hashes are stripped from sources[].
    sources: (Array.isArray(report.sources) && report.sources.length ? report.sources : [report.source || {}]).map((s) => {
      const n = normalizeSource(s || {});
      return { input_class: n.input_class, page_count: n.page_count, row_count: n.row_count, mls_platform: n.mls_platform, mls_name: n.mls_name, report_type_label: clientReportTypeLabel(n.report_type_label) };
    }),
    commentary,
    tour: report.tour && Array.isArray(report.tour.order) ? {
      order: report.tour.order.filter((u) => typeof u === 'string' && uids.has(u)),
      order_source: report.tour.order_source === 'manual' ? 'manual' : 'auto',
      start_uid: typeof report.tour.start_uid === 'string' && uids.has(report.tour.start_uid) ? report.tour.start_uid : null,
    } : null,
  };
}

const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const priceTriple = (p, sources) => (p && typeof p === 'object' ? { low: finite(p.low), mid: finite(p.mid), high: finite(p.high), ...(sources ? { source: oneOf(p.source, sources, 'caza_computed') } : {}) } : null);

/** CMA block allow-list (numbers, uids and enums only; prepared_for is Tier 2). */
function projectCma(raw, masked, tier2, liveUids = null, incomeVisible = false) {
  const uidList = (v) => arr(v).filter((u) => typeof u === 'string').slice(0, 200);
  return {
    subject_uid: raw.subject_uid ?? null,
    suggested_price: priceTriple(masked.suggested_price ?? null, ['manual', 'printed', 'caza_computed']),
    // Only adjustments for listings in the report: a removed listing's entry (kept agent-side for Restore) never projects.
    adjustments: (masked.adjustments || []).filter((a) => !liveUids || (a && liveUids.has(a.comp_uid))),
    prepared_for: tier2.prepared_for ? (raw.prepared_for ?? null) : null,
    indicators: arr(raw.indicators).filter((x) => x && ['ppsf', 'ppu', 'cap', 'grm'].includes(x.basis)).slice(0, 4)
      .map((x) => ({ basis: x.basis, low: finite(x.low), mid: finite(x.mid), high: finite(x.high), n: int(x.n) ?? 0, weight: finite(x.weight) ?? 0 })),
    comps_used: uidList(raw.comps_used),
    comps_selected: Array.isArray(raw.comps_selected) ? uidList(raw.comps_selected) : null,
    basis_note: oneOf(raw.basis_note, ['closed_only', 'includes_pending', 'includes_active', 'insufficient'], 'insufficient'),
    weak_comps: uidList(raw.weak_comps),
    comp_medians: raw.comp_medians ? { ppsf: finite(raw.comp_medians.ppsf), ppu: finite(raw.comp_medians.ppu), cap: finite(raw.comp_medians.cap), grm: finite(raw.comp_medians.grm), price: finite(raw.comp_medians.price) } : {},
    mode: raw.mode === 'multifamily' ? 'multifamily' : 'sfr',
    manual_price: priceTriple(raw.manual_price),
    printed_price: priceTriple(raw.printed_price),
    // v2.16.4: the final weights are in indicators[].weight. The agent's preferences (weights, methods off, flagged
    // methods kept) and the sanity check are agent-facing and never project.
    cap_inputs: incomeVisible && raw.cap_inputs && finite(raw.cap_inputs.noi) != null && finite(raw.cap_inputs.cap) != null
      ? { noi: finite(raw.cap_inputs.noi), cap: finite(raw.cap_inputs.cap) } : null,
  };
}

/**
 * Agent Notes: plain text, max 3 × 220 chars, pattern-masked like every other public string.
 * Legacy generated filler ('auto_draft' / 'ai_draft') is dropped here, like empty notes (see mls/commentary.js).
 */
function projectCommentary(c, overrides, events) {
  if (!c || typeof c !== 'object' || !Array.isArray(c.bullets) || isGeneratedCommentary(c)) return null;
  const bullets = c.bullets.slice(0, 3).map((b, i) => {
    const t = str(b, 220) || '';
    if (!t) return '';
    const r = maskText(t, { listing_uid: 'report', field_path: `commentary.bullets.${i}`, overrides });
    events.push(...r.events);
    return mentionsPrivateRemarks(r.text) ? '' : r.text;
  });
  if (!bullets.some(Boolean)) return null;
  return { bullets, source: oneOf(c.source, ['manual', 'ai_draft', 'ai_edited', 'auto_draft'], 'manual'), updated_at: str(c.updated_at, 40), grounded: c.grounded === true };
}

/** Client views: MLS agent-export prefixes ("AGENT FULL:" etc.) are dropped from the report type label. */
function clientSource(src) {
  return { ...src, report_type_label: clientReportTypeLabel(src.report_type_label) };
}

/** Agent Mode (render-time only: compiler UI + PDF). Full data, unmasked, agent_only kept. */
export function toAgentProjection(report) {
  const out = clone(report);
  out.listings = (out.listings || []).map((l) => normalizeListing(l));
  out.title = str(displayTitle(out), 200) || 'MLS Report';
  out.redaction = { ...createRedactionState(), ...(out.redaction || {}), mode: 'agent', events: computeRedactionEvents(report) };
  if (out.commentary && isGeneratedCommentary(out.commentary)) out.commentary = null; // legacy filler is never shown
  return out;
}

/** Throws if anything agent-only is present — for client-only sinks (xlsx, share). */
export function assertClientSafe(projection) {
  const walk = (o, path) => {
    if (o == null || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach((x, i) => walk(x, `${path}[${i}]`)); return; }
    for (const k of Object.keys(o)) {
      if (k === 'agent_only') throw new Error(`Client-only sink received agent_only at ${path}.${k}`);
      walk(o[k], `${path}.${k}`);
    }
  };
  walk(projection, '$');
  if (projection.redaction?.mode !== 'client') throw new Error('Client-only sink requires toClientProjection() output');
  return true;
}

/* ------------------------------------------------ sample-report-parsed adapter */

const STATUS_MAP = { closed: 'closed', sold: 'closed', active: 'active', pending: 'pending', expired: 'expired',
  withdrawn: 'withdrawn', canceled: 'canceled', cancelled: 'canceled', leased: 'leased', 'coming soon': 'coming_soon',
  'active under contract': 'contingent', contingent: 'contingent' };

function platformFromLabel(s) {
  const t = String(s || '').toLowerCase();
  for (const p of ['matrix', 'flexmls', 'paragon', 'bright', 'rapattoni', 'connectmls']) if (t.includes(p)) return p;
  return t ? 'other' : null;
}

function parseUsDateTime(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM))?/i.exec(String(s || ''));
  if (!m) return null;
  let h = Number(m[4] || 0); const ap = (m[7] || '').toUpperCase();
  if (ap === 'PM' && h < 12) h += 12; if (ap === 'AM' && h === 12) h = 0;
  const pad = (x) => String(x).padStart(2, '0');
  return `${m[3]}-${pad(m[1])}-${pad(m[2])}T${pad(h)}:${pad(m[5] || 0)}:${pad(m[6] || 0)}`;
}

/**
 * Adapter: sample-report-parsed.json → CompiledReport (pre-validation, pre-regional).
 * Percent values (implied_cap_rate 5.88, rent_upside_pct 19.7) are NOT imported — they are
 * derived locally (SPEC §1.2 "the model extracts and the code computes").
 */
export function fromSampleParsed(json, opts = {}) {
  const platformLabel = json.mls_platform || '';
  const mlsName = (/\(([^)]+)\)/.exec(platformLabel) || [])[1] || null;
  const listings = (json.properties || []).map((p, i) => {
    const units = Array.isArray(p.units) ? p.units : [];
    const hasIncome = units.length > 0 || [p.gsi, p.goi, p.op_exp, p.noi, p.units_total].some((v) => v != null);
    const costItems = [];
    if (typeof p.hoa_dues === 'number' && p.hoa_dues > 0) {
      costItems.push({ kind: 'hoa', label_raw: 'HOA Dues', amount: p.hoa_dues, period: 'monthly', annual_amount: p.hoa_dues * 12, included_in_tax_bill: false, note: null });
    }
    const regional = [];
    if (p.slc) regional.push({ key: 'ca.slc', state_scope: 'CA', label: 'Sale conditions (SLC)', value: p.slc, value_type: 'enum', raw_text: null, severity: 'info', origin: 'extracted', client_visible: true });
    return {
      uid: opts.uidPrefix ? `${opts.uidPrefix}-${i + 1}` : `L${String(p.index ?? i + 1).padStart(3, '0')}-${String(p.listing_id || i)}`,
      index: p.index ?? i + 1,
      role: 'comp',
      listing_id: p.listing_id ?? null,
      address: { line1: p.address || '', unit: null, city: p.city ?? null, state: p.state ?? null, zip: p.zip ?? null,
        county: p.county ?? null, area: p.area ?? null, subdivision: p.subdivision ?? null },
      parcel_number: p.parcel_number ?? null,
      geo: typeof p.lat === 'number' && typeof p.lng === 'number'
        ? { lat: p.lat, lng: p.lng, source: /census/i.test(p.geocode_source || '') ? 'census' : 'source_file', quality: 'street' } : null,
      status: STATUS_MAP[String(p.status || '').toLowerCase()] || 'unknown',
      status_raw: p.status ?? null,
      property_type: (p.units_total ?? 0) >= 5 ? 'multifamily_5_plus' : (p.units_total ?? 0) >= 2 ? 'multifamily_2_4' : 'other',
      property_subtype_raw: json.report_type ? String(json.report_type).replace(/^.*?:\s*/, '') : null,
      special_conditions: p.slc ?? null,
      prices: { orig_list: p.orig_list_price ?? null, list: p.list_price ?? null, close: p.close_price ?? null,
        printed_price_per_sqft: p.price_per_sqft ?? null, printed_price_per_unit: p.price_per_unit ?? null },
      dates: { on_market: p.on_market_date ?? null, contract: p.purchase_contract_date ?? null, close: p.close_date ?? null },
      dom: p.dom ?? null, cdom: p.cdom ?? null,
      beds: units.length ? units.reduce((s, u) => s + (u.count || 0) * (u.beds || 0), 0) : null,
      baths_total: units.length ? units.reduce((s, u) => s + (u.count || 0) * (u.baths || 0), 0) : null,
      sqft: p.sqft ?? null, lot_sqft: p.lot_sqft ?? null, year_built: p.year_built ?? null, levels: p.levels ?? null,
      parking_total: p.parking_total ?? null, garage_spaces: p.garage_spaces ?? null,
      income: hasIncome ? {
        units_total: p.units_total ?? null, gsi: p.gsi ?? null, goi: p.goi ?? null, op_exp: p.op_exp ?? null, noi: p.noi ?? null,
        reported_cap_rate: typeof p.reported_cap_rate === 'number' ? (p.reported_cap_rate > 1 ? p.reported_cap_rate / 100 : p.reported_cap_rate) : null,
        reported_grm: p.reported_grm ?? null, rent_control: typeof p.rent_control === 'boolean' ? p.rent_control : null,
        unit_mix: units.map((u) => ({ count: u.count ?? 1, beds: u.beds ?? null, baths: u.baths ?? null, garage: u.garage ?? null,
          furnished: null, actual_rent: u.actual_rent ?? null, pro_forma_rent: u.pro_forma_rent ?? null })),
        expense_items: [], utilities_notes: null,
      } : null,
      carrying_costs: { items: costItems, tax_rate: null, tax_year: null, tax_deductible_share: null },
      regional_fields: regional,
      sale_terms: (p.buyer_financing != null || p.concessions != null || p.concession_notes != null)
        ? { buyer_financing: p.buyer_financing ?? null, concessions_amount: p.concessions ?? null, concessions_notes: p.concession_notes ?? null } : null,
      public_remarks: p.description ?? null,
      feature_bullets: Array.isArray(p.highlights) ? p.highlights.slice(0, 4) : [],
      attribution: { listing_agent: p.listing_agent ?? null, listing_office: p.listing_office ?? null,
        buyer_agent: p.buyer_agent ?? null, buyer_office: p.buyer_office ?? null },
      agent_only: p.agent_only ?? null,
      provenance: { pages: p.index ? [3 * p.index - 2, 3 * p.index - 1, 3 * p.index] : [], csv_row: null },
      flags: [], edited_fields: [],
    };
  });
  const meta = json.pdf_metadata || {};
  return createReport({
    id: opts.id,
    created_at: opts.created_at,
    title: opts.title || 'Santa Ana 92707: Residential Income Comps',
    archetype: listings.length === 1 ? 'single_property' : 'multi_listing',
    source: {
      file_name: json.source_file || 'sample.pdf', file_sha256: (String(json.source_file || '').match(/^[0-9a-f]{64}/) || [''])[0],
      input_class: meta.extractable_text_layer === false ? 'pdf_raster' : 'pdf_text',
      page_count: meta.pages ?? null, row_count: null,
      mls_platform: platformFromLabel(platformLabel), mls_name: mlsName,
      report_type_label: json.report_type ?? null,
      audience: /agent/i.test(json.report_type || '') ? 'agent' : /client|customer/i.test(json.report_type || '') ? 'client' : 'unknown',
      printed_at: parseUsDateTime(meta.printed_at),
    },
    listings,
  });
}
