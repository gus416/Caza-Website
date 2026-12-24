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
import { stripPrivateRemarksText, stripPrivateRemarksList, clientReportTypeLabel, clientRegionalFields, clientRegionalKey, PATTERNS, PATTERN_KIND_LABELS, fieldLabelFor, eventPatternKey } from './redact.js';
import { THEMES } from './themes.js';
import { notesParagraphs } from './commentary.js';
import { localDateISO } from './format.js';
import { noiForMath, effectiveUnitMix, usableYear } from './derive.js';
import { dedupeRegionalFields } from './regional.js';
import { tourTitle } from './tour.js';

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

/**
 * v2.16.3: the chosen view rides in `report_type_label` as a fixed sentinel, so CMA and Market Stats links need no
 * server change (the payload `archetype` stays multi_listing / single_property, which every deployed validator and
 * viewer accepts). An older viewer simply renders these links as the multi-listing view.
 */
export const SHARE_VIEW_LABELS = Object.freeze({ cma: 'Comparative Market Analysis', market_stats: 'Market Statistics' });
const SENTINEL_VIEW = new Map(Object.entries(SHARE_VIEW_LABELS).map(([k, v]) => [v.toLowerCase(), k]));

/** 'cma' | 'market_stats' | null for a payload report_type_label. */
export function shareViewFromLabel(label) {
  return typeof label === 'string' ? SENTINEL_VIEW.get(label.trim().toLowerCase()) || null : null;
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const n = (v) => (isNum(v) ? v : null);
const i = (v) => (isNum(v) ? Math.round(v) : null);
/** v2.16.6: 0 or below is "not reported" (an older viewer then leaves it out of every figure). */
const pn = (v) => (isNum(v) && v > 0 ? v : null);
const s = (v, max) => {
  if (v == null) return null;
  const t = String(v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};
const d = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
/** v2.16.6: the same line twice (case and spacing aside) travels once, so an older viewer shows it once. */
const uniqText = (list) => { const seen = new Set(); return list.filter((t) => { const k = t.toLowerCase().replace(/\s+/g, ' '); if (seen.has(k)) return false; seen.add(k); return true; }); };
const HEX = /^#[0-9A-F]{6}$/i;
const UID = /^[A-Za-z0-9_.:~-]{1,64}$/;

function shareListing(l, assets, includePhotos) {
  const inc = l.income;
  // v2.16.6: the payload carries the numbers the extension shows, so a viewer that is not redeployed shows them too:
  // NOI as the cap rate uses it (null when not reported; an MLS NOI at or above gross becomes gross minus expenses),
  // pro forma rents per month (null when hidden), and no 0 or negative prices, sizes or years.
  const noi = inc ? (l.role === 'subject' ? pn(inc.noi) : noiForMath(l).noi) : null;
  const mix = inc ? effectiveUnitMix(l).lines : [];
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
    prices: { orig_list: pn(l.prices?.orig_list), list: pn(l.prices?.list), close: pn(l.prices?.close), printed_price_per_sqft: n(l.prices?.printed_price_per_sqft), printed_price_per_unit: n(l.prices?.printed_price_per_unit) },
    dates: { on_market: d(l.dates?.on_market), contract: d(l.dates?.contract), close: d(l.dates?.close) },
    dom: i(l.dom), cdom: i(l.cdom), beds: n(l.beds), baths_total: n(l.baths_total), sqft: pn(l.sqft), lot_sqft: pn(l.lot_sqft), year_built: i(usableYear(l.year_built)),
    income: inc ? {
      units_total: i(inc.units_total), gsi: n(inc.gsi), goi: n(inc.goi), op_exp: n(inc.op_exp), noi: n(noi),
      reported_cap_rate: n(inc.reported_cap_rate), reported_grm: n(inc.reported_grm),
      unit_mix: mix.slice(0, 40).map((u) => ({ count: i(u.count) ?? 1, beds: n(u.beds), baths: n(u.baths), actual_rent: n(u.actual_rent), pro_forma_rent: n(u.pro_forma_rent) })),
    } : null,
    carrying_costs: {
      // v2.16.6 (B19): a $0 or blank cost item is not sent (an older viewer would print "$0 monthly").
      items: (l.carrying_costs?.items || []).filter((c) => c && isNum(c.amount) && c.amount !== 0).slice(0, 20).map((c) => ({ kind: COST_KINDS_SHARE.includes(c.kind) ? c.kind : 'other', label_raw: s(c.label_raw, 80) || '', amount: n(c.amount) ?? 0, period: COST_PERIODS_SHARE.includes(c.period) ? c.period : 'annual' })),
      tax_rate: n(l.carrying_costs?.tax_rate),
    },
    // Compensation fields and blank-masked labels never travel (the projection already dropped them; defense in depth).
    // v2.16.6 (B18): one field per key and one Prop 13 note.
    regional_fields: dedupeRegionalFields(clientRegionalFields(l.regional_fields).filter((f) => f.client_visible !== false)).slice(0, 16).map((f) => ({
      // Key rebuilt from the (masked) label; never carries contact text (see redact.js clientRegionalKey).
      key: clientRegionalKey({ key: s(f.key, 80), label: s(f.label, 80) || '' }).slice(0, 80), label: s(f.label, 80) || '',
      value: typeof f.value === 'boolean' || isNum(f.value) ? f.value : s(f.value, 400),
      value_type: ['bool', 'money', 'percent', 'text', 'enum', 'date', 'number'].includes(f.value_type) ? f.value_type : 'text',
      severity: ['info', 'notice', 'warning'].includes(f.severity) ? f.severity : 'info',
    })),
    public_remarks: s(l.public_remarks, 4000),
    feature_bullets: uniqText((l.feature_bullets || []).map((b) => s(b, 160)).filter(Boolean)).slice(0, 4),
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
  const notes = uniqText(notesParagraphs(projection.commentary).map((b) => s(b, 220)).filter(Boolean)).slice(0, 3);
  const commentary = notes.length ? { bullets: notes, grounded: false } : null;
  // The view the link renders: a CMA link needs its subject (else the viewer shows the multi-listing view).
  const view = projection.archetype === 'cma' ? (cma ? 'cma' : null) : projection.archetype === 'market_stats' ? 'market_stats' : null;
  const tourOrder = opts.tourMode && opts.tour && Array.isArray(opts.tour.order) ? opts.tour.order.filter((u) => uids.has(u)) : [];
  const tourOn = !!opts.tourMode && tourOrder.length > 0;
  // v2.16.6 (B10): a tour link's automatic title counts the stops ("Santa Ana 92707: 6 stops"), also in a viewer that
  // is not redeployed (it shows payload.title as is). Only the multi-listing view is a tour.
  const baseTitle = s(projection.title, 200) || 'MLS Report';
  const payload = {
    v: SHARE_PAYLOAD_VERSION,
    title: tourOn && !view && projection.archetype !== 'single_property' ? s(tourTitle(baseTitle, tourOrder.length), 200) : baseTitle,
    archetype: projection.archetype === 'single_property' ? 'single_property' : 'multi_listing',
    compiled_on: d(projection.created_at ? localDateISO(projection.created_at) : ''), // the agent's local calendar date
    mls_name: s(projection.source?.mls_name, 80),
    // The view sentinel wins; an MLS label that happens to equal a sentinel is dropped so a link never flips view by accident.
    report_type_label: SHARE_VIEW_LABELS[view] ?? (shareViewFromLabel(projection.source?.report_type_label) ? null : s(projection.source?.report_type_label, 120)),
    view: { investor: !!opts.investor, tour_mode: tourOn },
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
    view: view || payload.archetype,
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
    // v2.16.3: links stored before compensation fields were dropped can hold a "••••: 2%" chip. Never render it.
    nl.regional_fields = clientRegionalFields(nl.regional_fields).map((f) => ({ ...f, key: clientRegionalKey(f) }));
    return nl;
  });
  // v2.16.3: the view sentinel in report_type_label. A CMA link also needs the CMA block and its subject.
  const sentinel = shareViewFromLabel(payload.report_type_label);
  const hasSubject = !!(payload.cma && payload.cma.subject_uid && listings.some((l) => l.uid === payload.cma.subject_uid && l.role === 'subject'));
  const archetype = sentinel === 'market_stats' ? 'market_stats' : sentinel === 'cma' && hasSubject ? 'cma' : payload.archetype;
  return {
    schema_version: 2, id: 'shared', created_at: payload.compiled_on || null, title: payload.title, archetype,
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

/* ------------------------------------------------------------ v2.16.3: pre-share check (mirrors server scanPayload) */

/** Pattern keys run on address.line1 / address.unit (same as share-report/patterns.ts ADDRESS_PATTERN_KEYS). */
export const ADDRESS_PATTERN_KEYS = Object.freeze(['access_code', 'email']);

/**
 * String paths the pre-share check deliberately does NOT scan (indices as `*`). Machine identifiers, enums and dates:
 * a 10-digit MLS number or a regional key like "bac" must never block a share. The server skips the same paths.
 * Regional keys are safe to skip because toSharePayload() rebuilds them with clientRegionalKey() (no pattern text),
 * and the server rewrites any key that still matches a pattern to "custom:redacted" (it never rejects on a key).
 * test/mls/v2163-share-comp.test.js fails when the payload emits a string path that is in neither this list nor
 * shareScanTargets(), so a new string field cannot slip past the check unnoticed.
 */
export const SHARE_UNSCANNED_PATHS = Object.freeze([
  'archetype', 'compiled_on', 'cma.subject_uid', 'cma.suggested_price.source', 'cma.indicators.*.basis', 'cma.comps_used.*',
  'cma.basis_note', 'tour.order.*',
  'listings.*.uid', 'listings.*.role', 'listings.*.origin', 'listings.*.listing_id', 'listings.*.address.city',
  'listings.*.address.state', 'listings.*.address.zip', 'listings.*.geo.quality', 'listings.*.status', 'listings.*.property_type',
  'listings.*.dates.on_market', 'listings.*.dates.contract', 'listings.*.dates.close',
  'listings.*.regional_fields.*.key', 'listings.*.regional_fields.*.value_type', 'listings.*.regional_fields.*.severity',
  'listings.*.carrying_costs.items.*.kind', 'listings.*.carrying_costs.items.*.period',
]);

/**
 * The strings the server pattern pass scans (share-report/patterns.ts scanPayload), in the same order. Paths are
 * dot paths relative to the payload ("listings.8.address.unit"). `address` targets run the address patterns only.
 * @returns {{path:string, text:string, address?:boolean}[]}
 */
export function shareScanTargets(payload) {
  const out = [];
  const add = (path, v, address = false) => { if (typeof v === 'string' && v !== '') out.push(address ? { path, text: v, address: true } : { path, text: v }); };
  const p = payload || {};
  add('title', p.title);
  add('mls_name', p.mls_name);
  add('report_type_label', p.report_type_label);
  (p.commentary?.bullets || []).forEach((b, i) => add(`commentary.bullets.${i}`, b));
  (p.listings || []).forEach((l, i) => {
    const base = `listings.${i}`;
    add(`${base}.address.line1`, l.address?.line1, true);
    add(`${base}.address.unit`, l.address?.unit, true);
    add(`${base}.public_remarks`, l.public_remarks);
    (l.feature_bullets || []).forEach((b, j) => add(`${base}.feature_bullets.${j}`, b));
    for (const k of ['listing_agent', 'listing_office', 'buyer_agent', 'buyer_office']) add(`${base}.attribution.${k}`, l.attribution?.[k]);
    (l.regional_fields || []).forEach((f, j) => {
      add(`${base}.regional_fields.${j}.label`, f.label);
      add(`${base}.regional_fields.${j}.value`, f.value);
    });
    (l.carrying_costs?.items || []).forEach((c, j) => add(`${base}.carrying_costs.items.${j}.label_raw`, c.label_raw));
  });
  return out;
}

/** First pattern key matching `text` (address targets: ADDRESS_PATTERN_KEYS only), or null. Mirrors server scanText. */
function scanKind(text, address) {
  for (const pt of PATTERNS) {
    if (address && !ADDRESS_PATTERN_KEYS.includes(pt.key)) continue;
    if (text.search(pt.re) !== -1) return pt.key;
  }
  return null;
}

/**
 * Where a payload path lives, in words. Never includes the scanned text.
 * @returns {{listingIndex:number|null, uid:string|null, index:number|null, address:string, fieldPath:string, fieldLabel:string}}
 */
export function describeSharePath(path, payload) {
  const m = /^listings\.(\d+)\.(.+)$/.exec(String(path || ''));
  if (!m) return { listingIndex: null, uid: null, index: null, address: '', fieldPath: path, fieldLabel: fieldLabelFor(path) };
  const li = Number(m[1]);
  const l = payload?.listings?.[li] || {};
  return { listingIndex: li, uid: l.uid ?? null, index: l.index ?? li + 1, address: l.address?.line1 || '', fieldPath: m[2], fieldLabel: fieldLabelFor(m[2]) };
}

/**
 * Pre-share check over the payload, as the server will run it. One hit per path, no raw text in a hit.
 * @returns {{path, kind, kindLabel, listingIndex, uid, index, address, fieldPath, fieldLabel}[]}
 */
export function preShareHits(payload) {
  const hits = [];
  for (const t of shareScanTargets(payload)) {
    const kind = scanKind(t.text, !!t.address);
    if (!kind) continue;
    hits.push({ path: t.path, kind, kindLabel: PATTERN_KIND_LABELS[kind] || kind, ...describeSharePath(t.path, payload) });
  }
  return hits;
}

/**
 * Items the agent restored (Restore in the drawer) in this projection. Restored text stays in the agent's own exports;
 * the share link is built without overrides, so each of these is masked again in the link. Same shape as a hit.
 */
export function restoredShareItems(projection) {
  const byUid = new Map((projection?.listings || []).map((l) => [l.uid, l]));
  return (projection?.redaction?.events || []).filter((e) => e.overridden).map((e) => {
    const l = e.listing_uid === 'report' ? null : byUid.get(e.listing_uid);
    const kind = eventPatternKey(e);
    return {
      path: e.field_path, kind, kindLabel: PATTERN_KIND_LABELS[kind] || kind, listingIndex: null, uid: e.listing_uid,
      index: l ? l.index : null, address: l?.address?.line1 || '', fieldPath: e.field_path, fieldLabel: fieldLabelFor(e.field_path), eventId: e.id,
    };
  });
}

/** "Listing #9 · 417 W Stevens Ave · Unit (access code)" / "Report title (phone)". */
export function shareItemText(h, { prefix = 'Listing ' } = {}) {
  const what = `${h.fieldLabel} (${h.kindLabel})`;
  if (h.uid == null || h.uid === 'report') return what;
  return [`${prefix}#${h.index ?? '?'}`, h.address, what].filter(Boolean).join(' · ');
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
