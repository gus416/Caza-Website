/**
 * mls/share-payload.js — Shareable Client Report payload (V2-PLAN §2.2). PURE: no DOM, no chrome.*, no network.
 *
 * Layer 1 of the 3-layer redaction: the share body is built ONLY from toClientProjection() output that has passed
 * assertClientSafe(), and then rebuilt again here from an explicit allow-list (SHARE_CONTRACT v1, mirrored — but
 * written separately — by supabase/functions/share-report/schema.ts with additionalProperties:false at every level).
 * Never included: agent_only, sale_terms, listing agent phone/email, listing/buyer agent NAMES (offices stay), cma.prepared_for (all Tier 1/Tier 2), source file
 * names, provenance, flags, edited fields, merge conflicts, source_index, owner tokens.
 * Images never travel inside the payload: photos/logo/headshot become `{asset:n}` references, uploaded separately as
 * JPEG/PNG/WebP bytes (≤ 300 KB, ≤ 40 per report).
 *
 * The viewer (usecaza.com/r/<slug>) uses `fromSharePayload()` to turn the payload back into projection-shaped listings
 * for the shared views (mls/views/*).
 */
import { normalizeListing, assertClientSafe, STATUSES, PROPERTY_TYPES } from './schema.js';
import { stripPrivateRemarksText, stripPrivateRemarksList, clientReportTypeLabel } from './redact.js';
import { THEMES } from './themes.js';
import { notesParagraphs } from './commentary.js';
import { localDateISO } from './format.js';

export const SHARE_PAYLOAD_VERSION = 1;
export const SHARE_MAX_LISTINGS = 60;
export const SHARE_MAX_ASSETS = 40;
export const SHARE_EXPIRY_DAYS = Object.freeze([7, 30, 90]);
export const SHARE_DEFAULT_EXPIRY = 30;
export const THEME_IDS = Object.freeze(['brand', 'caza', ...Object.keys(THEMES)]);
export const BASIS_NOTE_ENUM = Object.freeze(['closed_only', 'includes_pending', 'includes_active', 'insufficient']);
export const PRICE_SOURCE_ENUM = Object.freeze(['manual', 'printed', 'caza_computed']);
export const INDICATOR_BASES = Object.freeze(['ppsf', 'ppu', 'cap', 'grm']);
export const COST_KINDS_SHARE = Object.freeze(['base_tax', 'mello_roos', 'cdd_fee', 'mud_tax', 'pid_assessment', 'hoa', 'condo_fee',
  'master_association', 'coop_maintenance', 'common_charges', 'ground_rent', 'ffbc', 'ssa_tax', 'special_assessment',
  'sewer_capacity_charge', 'solar_lease', 'flood_insurance', 'other']);
export const COST_PERIODS_SHARE = Object.freeze(['monthly', 'quarterly', 'semiannual', 'annual', 'one_time']);

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const n = (v) => (isNum(v) ? v : null);
const i = (v) => (isNum(v) ? Math.round(v) : null);
const s = (v, max) => {
  if (v == null) return null;
  const t = String(v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};
const d = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const HEX = /^#[0-9A-F]{6}$/i;
const UID = /^[A-Za-z0-9_.:~-]{1,64}$/;

function shareListing(l, assets, includePhotos) {
  const inc = l.income;
  let photo = null;
  if (includePhotos && l.photo && typeof l.photo.data_url === 'string' && assets.length < SHARE_MAX_ASSETS) {
    photo = { asset: assets.length, width: i(l.photo.width), height: i(l.photo.height) };
    assets.push({ n: assets.length, kind: 'photo', data_url: l.photo.data_url });
  }
  return {
    uid: l.uid, index: Math.max(0, Math.min(999, i(l.index) ?? 1)), role: l.role === 'subject' ? 'subject' : 'comp',
    origin: ['mls', 'manual', 'zillow'].includes(l.origin) ? l.origin : 'mls',
    listing_id: s(l.listing_id, 40),
    address: { line1: s(l.address?.line1, 160) || '', unit: s(l.address?.unit, 20), city: s(l.address?.city, 80), state: s(l.address?.state, 20), zip: s(l.address?.zip, 10) },
    geo: l.geo && isNum(l.geo.lat) && isNum(l.geo.lng) && Math.abs(l.geo.lat) <= 90 && Math.abs(l.geo.lng) <= 180
      ? { lat: Math.round(l.geo.lat * 1e6) / 1e6, lng: Math.round(l.geo.lng * 1e6) / 1e6, quality: ['rooftop', 'street', 'approximate'].includes(l.geo.quality) ? l.geo.quality : 'street' } : null,
    status: STATUSES.includes(l.status) ? l.status : 'unknown',
    property_type: PROPERTY_TYPES.includes(l.property_type) ? l.property_type : 'other',
    prices: { orig_list: n(l.prices?.orig_list), list: n(l.prices?.list), close: n(l.prices?.close), printed_price_per_sqft: n(l.prices?.printed_price_per_sqft), printed_price_per_unit: n(l.prices?.printed_price_per_unit) },
    dates: { on_market: d(l.dates?.on_market), contract: d(l.dates?.contract), close: d(l.dates?.close) },
    dom: i(l.dom), cdom: i(l.cdom), beds: n(l.beds), baths_total: n(l.baths_total), sqft: n(l.sqft), lot_sqft: n(l.lot_sqft), year_built: i(l.year_built),
    income: inc ? {
      units_total: i(inc.units_total), gsi: n(inc.gsi), goi: n(inc.goi), op_exp: n(inc.op_exp), noi: n(inc.noi),
      reported_cap_rate: n(inc.reported_cap_rate), reported_grm: n(inc.reported_grm),
      unit_mix: (inc.unit_mix || []).slice(0, 40).map((u) => ({ count: i(u.count) ?? 1, beds: n(u.beds), baths: n(u.baths), actual_rent: n(u.actual_rent), pro_forma_rent: n(u.pro_forma_rent) })),
    } : null,
    carrying_costs: {
      items: (l.carrying_costs?.items || []).slice(0, 20).map((c) => ({ kind: COST_KINDS_SHARE.includes(c.kind) ? c.kind : 'other', label_raw: s(c.label_raw, 80) || '', amount: n(c.amount) ?? 0, period: COST_PERIODS_SHARE.includes(c.period) ? c.period : 'annual' })),
      tax_rate: n(l.carrying_costs?.tax_rate),
    },
    regional_fields: (l.regional_fields || []).filter((f) => f.client_visible !== false).slice(0, 16).map((f) => ({
      key: s(f.key, 80) || 'custom:unknown', label: s(f.label, 80) || '',
      value: typeof f.value === 'boolean' || isNum(f.value) ? f.value : s(f.value, 400),
      value_type: ['bool', 'money', 'percent', 'text', 'enum', 'date', 'number'].includes(f.value_type) ? f.value_type : 'text',
      severity: ['info', 'notice', 'warning'].includes(f.severity) ? f.severity : 'info',
    })),
    public_remarks: s(l.public_remarks, 4000),
    feature_bullets: (l.feature_bullets || []).map((b) => s(b, 160)).filter(Boolean).slice(0, 4),
    photo,
    // Agent names are never shared: a share link is always a client link with agent contacts hidden (the viewer renders
    // with tier2_visible.agent_contacts:false, and share-report nulls these two keys server-side too). Offices stay.
    attribution: { listing_agent: null, listing_office: s(l.attribution?.listing_office, 120), buyer_agent: null, buyer_office: s(l.attribution?.buyer_office, 120) },
  };
}

/**
 * Build the share body from a CLIENT projection.
 * @param {object} projection toClientProjection(report) — asserted client-safe here again
 * @param {{branding:object, themeId:string, colors:{primary,accent}, headerStyle?:'light'|'dark', agentTitle?:string, includePhotos?:boolean,
 *          tourMode?:boolean, investor?:boolean, tour?:object|null, expiresDays?:number}} opts
 * @returns {{body:{expires_days, tour_mode, payload, branding}, assets:{n,kind,data_url}[], summary:object}}
 */
export function toSharePayload(projection, opts = {}) {
  assertClientSafe(projection);
  const assets = [];
  const includePhotos = opts.includePhotos !== false;
  const listings = (projection.listings || []).slice(0, SHARE_MAX_LISTINGS).map((l) => shareListing(l, assets, includePhotos)).filter((l) => UID.test(l.uid));
  const uids = new Set(listings.map((l) => l.uid));
  const c = projection.cma;
  const sp = c && c.suggested_price;
  const cma = c && c.subject_uid && uids.has(c.subject_uid) ? {
    subject_uid: c.subject_uid,
    suggested_price: sp && [sp.low, sp.mid, sp.high].some(isNum) ? { low: n(sp.low), mid: n(sp.mid), high: n(sp.high), source: PRICE_SOURCE_ENUM.includes(sp.source) ? sp.source : 'caza_computed' } : null,
    indicators: (c.indicators || []).filter((x) => INDICATOR_BASES.includes(x.basis)).slice(0, 4).map((x) => ({ basis: x.basis, low: n(x.low), mid: n(x.mid), high: n(x.high), n: i(x.n) ?? 0, weight: n(x.weight) ?? 0 })),
    comps_used: (c.comps_used || []).filter((u) => uids.has(u)),
    basis_note: BASIS_NOTE_ENUM.includes(c.basis_note) ? c.basis_note : 'insufficient',
  } : null;
  // Agent Notes: only text the agent typed; blank notes and legacy generated filler are left out (null).
  const notes = notesParagraphs(projection.commentary).map((b) => s(b, 220)).filter(Boolean).slice(0, 3);
  const commentary = notes.length ? { bullets: notes, grounded: false } : null;
  const tourOrder = opts.tourMode && opts.tour && Array.isArray(opts.tour.order) ? opts.tour.order.filter((u) => uids.has(u)) : [];
  const payload = {
    v: SHARE_PAYLOAD_VERSION,
    title: s(projection.title, 200) || 'MLS Report',
    archetype: projection.archetype === 'single_property' ? 'single_property' : 'multi_listing',
    compiled_on: d(projection.created_at ? localDateISO(projection.created_at) : ''), // the agent's local calendar date
    mls_name: s(projection.source?.mls_name, 80),
    report_type_label: s(projection.source?.report_type_label, 120),
    view: { investor: !!opts.investor, tour_mode: !!opts.tourMode && tourOrder.length > 0 },
    listings,
    cma,
    commentary,
    tour: tourOrder.length ? { order: tourOrder } : null,
  };
  const b = opts.branding || {};
  let logo = null, photo = null;
  if (b.logo && assets.length < SHARE_MAX_ASSETS) { logo = { asset: assets.length }; assets.push({ n: assets.length, kind: 'logo', data_url: b.logo }); }
  if (b.photo && assets.length < SHARE_MAX_ASSETS) { photo = { asset: assets.length }; assets.push({ n: assets.length, kind: 'headshot', data_url: b.photo }); }
  const colors = opts.colors || {};
  const branding = {
    name: s(b.name, 120), title: s(opts.agentTitle, 80), license: s(b.license, 80), brokerage: s(b.brokerage, 160),
    phone: s(b.phone, 40), email: s(b.email, 120), website: s(b.website, 160),
    theme: { id: THEME_IDS.includes(opts.themeId) ? opts.themeId : 'brand', primary: HEX.test(colors.primary || '') ? colors.primary.toUpperCase() : '#0D1430', accent: HEX.test(colors.accent || '') ? colors.accent.toUpperCase() : '#FF6F0C',
      header_style: opts.headerStyle === 'light' || opts.headerStyle === 'dark' ? opts.headerStyle : null },
    logo, photo,
    show_caza_footer: b.showCazaFooter !== false,
  };
  const expires = SHARE_EXPIRY_DAYS.includes(opts.expiresDays) ? opts.expiresDays : SHARE_DEFAULT_EXPIRY;
  const summary = {
    listings: listings.length, photos: assets.filter((a) => a.kind === 'photo').length,
    brandingFields: ['name', 'title', 'license', 'brokerage', 'phone', 'email', 'website'].filter((k) => branding[k]).concat(logo ? ['logo'] : [], photo ? ['headshot'] : []),
    agentNotes: !!commentary, valueRange: !!(cma && cma.suggested_price), tour: payload.view.tour_mode ? tourOrder.length : 0, expiresDays: expires,
  };
  return { body: { expires_days: expires, tour_mode: payload.view.tour_mode, payload, branding }, assets, summary };
}

/**
 * Viewer side: payload + signed asset URLs → projection-shaped report for mls/views/*.
 * @param {object} payload stored share payload
 * @param {Object<string,string>} assetUrls { "<n>": "https://…signed…" }
 */
export function fromSharePayload(payload, assetUrls = {}) {
  const url = (ref) => (ref && isNum(ref.asset) && typeof assetUrls[String(ref.asset)] === 'string' ? assetUrls[String(ref.asset)] : null);
  const listings = (payload.listings || []).map((l) => {
    const nl = normalizeListing({ ...l, photo: null, agent_only: null, sale_terms: null });
    const u = url(l.photo);
    if (u) nl.photo = { data_url: u, mime: 'image/jpeg', width: l.photo.width ?? null, height: l.photo.height ?? null, bytes: null, source: 'pdf', source_file: null, page: null, object_id: null };
    nl.origin = l.origin || 'mls';
    // Defense in depth for links published before the client projection dropped private-remarks content.
    nl.public_remarks = stripPrivateRemarksText(nl.public_remarks);
    nl.feature_bullets = stripPrivateRemarksList(nl.feature_bullets);
    return nl;
  });
  return {
    schema_version: 2, id: 'shared', created_at: payload.compiled_on || null, title: payload.title, archetype: payload.archetype,
    source: { file_name: '', file_sha256: '', input_class: 'csv', page_count: null, row_count: null, mls_platform: null, mls_name: payload.mls_name, report_type_label: clientReportTypeLabel(payload.report_type_label), audience: 'client', printed_at: null },
    listings, cma: payload.cma ? { ...payload.cma, adjustments: [], prepared_for: null } : null, market: null,
    commentary: payload.commentary ? { ...payload.commentary, bullets: stripPrivateRemarksList(payload.commentary.bullets || []), source: 'manual', updated_at: null } : null,
    tour: payload.tour ? { order: payload.tour.order, order_source: 'manual' } : null,
    redaction: { mode: 'client', tier2_visible: { sale_terms: false, agent_contacts: false, prepared_for: false }, events: [], reviewed_at: null, overrides: [] },
    compliance: [], extraction: { groups: [], model: null, billable_pages: 0 }, branding_overrides: null,
    view_prefs: { investor_mode: !!(payload.view && payload.view.investor), tour_mode: !!(payload.view && payload.view.tour_mode) },
  };
}

/** Viewer side: share branding → normalized branding-like object for brandHeader(). */
export function brandingFromShare(b, assetUrls = {}) {
  const url = (ref) => (ref && isNum(ref.asset) && typeof assetUrls[String(ref.asset)] === 'string' ? assetUrls[String(ref.asset)] : null);
  const x = b || {};
  return {
    name: x.name || '', brokerage: x.brokerage || '', phone: x.phone || '', email: x.email || '', website: x.website || '', license: x.license || '',
    logo: url(x.logo), photo: url(x.photo), brandAccentMode: 'custom', brandAccentHex: x.theme?.accent || null, brandAccentPreset: null,
    showCazaFooter: x.show_caza_footer !== false,
  };
}

/** Every string in the payload (the client-side pattern pass runs over these before upload). */
export function payloadStrings(payload) {
  const out = [];
  const walk = (o, p) => {
    if (typeof o === 'string') { out.push({ path: p, text: o }); return; }
    if (Array.isArray(o)) { o.forEach((x, k) => walk(x, `${p}[${k}]`)); return; }
    if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) walk(v, p ? `${p}.${k}` : k);
  };
  walk(payload, '');
  return out;
}
