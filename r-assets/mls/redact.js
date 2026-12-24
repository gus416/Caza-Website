/**
 * mls/redact.js — Client-Ready redaction primitives (SPEC §3.2). PURE: no DOM, no chrome.*.
 *
 * Tier 1  — everything in `agent_only` (structural). Removed from every client artifact.
 * Tier 2  — sale_terms, agent phone/email, CMA prepared_for. Hidden unless toggled per report.
 * Pattern — defense-in-depth regex pass over public free text; hits are masked "••••" and logged.
 *
 * The single choke point that *applies* these rules is `toClientProjection()` in mls/schema.js,
 * which imports the helpers below. Nothing here ever returns a raw secret inside an event.
 */

import { customKey } from './regional.js';

export const MASK = '••••';

/** Agent-only fields → redaction categories (structural, Tier 1). */
export const AGENT_ONLY_FIELDS = [
  ['private_remarks', 'private_remarks', 'Private remarks'],
  ['showing_instructions', 'showing', 'Showing instructions'],
  ['lockbox', 'lockbox', 'Lockbox'],
  ['compensation', 'compensation', 'Compensation'],
  ['offer_instructions', 'offer_instructions', 'Offer instructions'],
  ['owner_contact', 'owner_contact', 'Owner contact'],
  ['occupant_contact', 'occupant_contact', 'Occupant contact'],
];

/**
 * Pattern pass. Order matters: more specific patterns run first; later patterns see masked text.
 * Each pattern has a stable `key` used in deterministic event ids.
 */
export const PATTERNS = [
  {
    key: 'access_code', category: 'lockbox', label: 'Access code',
    // "lockbox code 4471", "gate code: #1234", "alarm 9911*", "combo is 12-34-56", "keybox #889",
    // "Lockbox on side gate, code 4471", "LB code 4471", "Code: 1234#", "entry code 2580".
    // A bare "code" keyword never fires after zip/postal/area/tax/building/zoning (e.g. "zip code 92707").
    re: /(?<!\b(?:zip|postal|area|tax|building|zoning|county|use|promo|source)\s+)\b(?:lock\s*-?\s*box|key\s*-?\s*box|lbx|LB|CBS|gate|alarm|combo|combination|door|garage\s+door|keypad|(?:access|entry)\s+code|code)\b(?:[,.]?\s*(?:code|combo|combination|pin|no\.?|number|#))?(?:\s*(?:is|:|=|-|to))?\s*#?\s*\d[\d#*\- ]{1,14}\d\b\*?#?/gi,
  },
  {
    key: 'email', category: 'pattern_match', label: 'Email',
    re: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
  },
  {
    key: 'phone', category: 'pattern_match', label: 'Phone',
    // 714-555-1234, (714) 555-1234, 714.555.1234, 7145551234, +1 714 555 1234, Unicode dashes (U+2010–U+2015, U+2212).
    re: /(?<!\d)(?:\+?1[\s.\-‐-―−]?)?(?:\(\d{3}\)\s?|\d{3})[\s.\-‐-―−]?\d{3}[\s.\-‐-―−]?\d{4}(?!\d)/g,
  },
  {
    key: 'commission', category: 'compensation', label: 'Compensation',
    // "BAC: 2.5% paid", "2.5% BAC", "buyer agent commission 2%", "co-op comp 3%". Decimals don't end the run.
    re: /(?:\d+(?:\.\d+)?\s*%\s*)?\b(?:BAC|CBB|commission|co-?op(?:erating)?\s+comp(?:ensation)?|buyer'?s?'?\s*(?:agent|broker)\s+(?:comp(?:ensation)?|commission))\b(?:[^.;\n]|\.(?=\d)){0,60}/gi,
  },
  {
    key: 'commission_pct', category: 'compensation', label: 'Compensation',
    re: /\d(?:\.\d+)?\s*%\s*(?:to|for)\s*(?:the\s+)?(?:buyer|selling)(?:'?s)?(?:\s+(?:agent|broker|office|side))?/gi,
  },
  {
    key: 'occupancy', category: 'pattern_match', label: 'Occupancy note',
    re: /\b(?:drive[\s-]?by\s+only|do\s+not\s+disturb(?:\s+(?:the\s+)?(?:tenants?|occupants?|residents?|sellers?|owners?))?|tenants?\s+(?:are|is)\s+(?:not\s+|un)aware(?:\s+(?:of\s+(?:the\s+)?sale|(?:that\s+)?we\s+are\s+selling(?:\s+yet)?))?)\b/gi,
  },
  {
    key: 'showing', category: 'showing', label: 'Showing note',
    re: /\b(?:showing\s*time|supra(?:\s*(?:e?key|box))?|call\s+(?:the\s+)?(?:listing\s+)?(?:agent|LA|office)(?:\s+(?:first|for\s+(?:access|appointments?|showings?)))?|text\s+(?:the\s+)?(?:listing\s+)?agent)\b/gi,
  },
];

/**
 * Mask one free-text value.
 * @param {string} text
 * @param {{listing_uid:string, field_path:string, overrides?:Set<string>|string[]}} ctx
 * @returns {{text:string, events:object[]}}
 */
export function maskText(text, ctx) {
  if (typeof text !== 'string' || text === '') return { text, events: [] };
  const overrides = ctx.overrides instanceof Set ? ctx.overrides : new Set(ctx.overrides || []);
  const events = [];
  let out = text;
  for (const p of PATTERNS) {
    let n = 0;
    out = out.replace(p.re, (match) => {
      const id = `${ctx.listing_uid}|${ctx.field_path}|${p.key}|${n++}`;
      const overridden = overrides.has(id);
      events.push({
        id,
        listing_uid: ctx.listing_uid,
        field_path: ctx.field_path,
        category: p.category,
        method: 'pattern',
        action: 'masked',
        preview_masked: `${p.label} ${MASK}`,
        overridden,
      });
      return overridden ? match : MASK;
    });
  }
  return { text: out, events };
}

/** Structural (Tier 1) events for one listing's agent_only block. Never includes raw values. */
export function structuralEvents(listing) {
  const ao = listing && listing.agent_only;
  if (!ao) return [];
  const events = [];
  for (const [field, category, label] of AGENT_ONLY_FIELDS) {
    if (ao[field] != null && String(ao[field]).trim() !== '') {
      events.push({
        id: `${listing.uid}|agent_only.${field}|structural|0`,
        listing_uid: listing.uid, field_path: `agent_only.${field}`, category,
        method: 'structural', action: 'removed', preview_masked: `${label} ${MASK}`, overridden: false,
      });
    }
  }
  const other = ao.other && typeof ao.other === 'object' ? ao.other : {};
  for (const k of Object.keys(other).sort()) {
    if (other[k] == null || String(other[k]).trim() === '') continue;
    events.push({
      id: `${listing.uid}|agent_only.other.${k}|structural|0`,
      listing_uid: listing.uid, field_path: `agent_only.other.${k}`, category: 'private_remarks',
      method: 'structural', action: 'removed', preview_masked: `Agent-only field ${MASK}`, overridden: false,
    });
  }
  return events;
}

/** Group events for the review panel: { category: count }. */
export function summarizeEvents(events) {
  const out = {};
  for (const e of events || []) {
    if (e.overridden) continue;
    out[e.category] = (out[e.category] || 0) + 1;
  }
  return out;
}

export const CATEGORY_LABELS = {
  private_remarks: 'Private remarks', compensation: 'Compensation', showing: 'Showing instructions',
  lockbox: 'Lockbox / access codes', owner_contact: 'Owner contact', occupant_contact: 'Occupant contact',
  offer_instructions: 'Offer instructions', pattern_match: 'Contact info & occupancy notes',
};

/* ------------------------------------------------------------ v2.16.3: compensation regional fields */

/**
 * Compensation regional-field KEYS and LABELS (BAC, CBB, BBC, SOC, commission, co-op comp, "Co-op %", buyer/selling
 * agent compensation, "Comp to buyer broker", ...). Tested on the key and on the label, each lowercased with `_ - . :`
 * and whitespace collapsed to one space. A bare "comp" never matches (comp_count, comps_used), nor does "sac"
 * (cul_de_sac). "Co-op fee" is NOT matched (a housing co-op's monthly fee is a real carrying cost).
 * Copied verbatim into share-report/schema.ts; test/mls/v2163-share-comp.test.js compares the sources.
 */
export const COMP_KEY_RE = /\b(bac|cbb|bbc|soc|commissions?|compensation|co ?op(erating)? comp\w*|co ?op ?(%|pct|percent|split)|comp(ensation)? (to|for) (the )?(buyer'?s?|selling|co ?op|cooperating|sub)|(buyer'?s?|coop|cooperating|sub)( (agent|agency|broker|office))? comp\w*|(selling|listing) (agent|agency|broker|office) comp\w*)(?!\w)/;

const COMP_LABEL_PATTERNS = PATTERNS.filter((p) => p.key === 'commission' || p.key === 'commission_pct').map((p) => p.re);

export function normalizeFieldKey(key) {
  return String(key ?? '').toLowerCase().replace(/[_\-.:\s]+/g, ' ').trim();
}

/**
 * True for a regional field that carries buyer/co-op compensation. Such fields are agent-only: they are dropped from the
 * client projection, the share payload and the share viewer, and only Agent Mode shows them.
 * Label check uses String.prototype.search (the PATTERNS regexes are /g; .test() would carry lastIndex state).
 */
export function isCompensationField(f) {
  if (!f || typeof f !== 'object') return false;
  if (COMP_KEY_RE.test(normalizeFieldKey(f.key))) return true;
  const label = typeof f.label === 'string' ? f.label : '';
  if (label === '') return false;
  return COMP_KEY_RE.test(normalizeFieldKey(label)) || COMP_LABEL_PATTERNS.some((re) => label.search(re) !== -1);
}

/** True when a regional field key carries pattern-matching text (as is, or with `- _ . :` read as spaces). */
export function keyHasPattern(key) {
  const k = typeof key === 'string' ? key : '';
  if (k === '') return false;
  const spaced = k.replace(/[-_.:]+/g, ' ');
  return PATTERNS.some((p) => k.search(p.re) !== -1 || spaced.search(p.re) !== -1);
}

/**
 * Client-safe regional field key (v2.16.3 fix). A custom key is `custom:` + a slug of the label taken BEFORE masking,
 * so "Owner cell 714-555-1212" gave "custom:owner-cell-714-555-1212" while the label showed "Owner cell ••••". Custom
 * keys are rebuilt from the label as given (the masked one in a client projection), so they carry nothing the label
 * does not; any key that still matches a pattern becomes "custom:redacted". Registry keys ("ca.rent_control") are kept.
 */
export function clientRegionalKey(f) {
  const raw = f && typeof f.key === 'string' ? f.key : '';
  let key = raw.startsWith('custom:') || raw === '' ? customKey(f && f.label) : raw;
  if (key === 'custom:') key = 'custom:unknown';
  return keyHasPattern(key) ? 'custom:redacted' : key;
}

/** True when a label is nothing but MASK, spaces and punctuation (a chip like "••••: 2%" tells a client nothing). */
export function isBlankMaskedLabel(label) {
  if (typeof label !== 'string' || !label.includes(MASK)) return false;
  return label.split(MASK).join('').replace(/[\s\p{P}\p{S}]/gu, '') === '';
}

/** Client-safe regional fields: never compensation, never a blank-masked label. */
export function clientRegionalFields(fields) {
  return (Array.isArray(fields) ? fields : []).filter((f) => f && !isCompensationField(f) && !isBlankMaskedLabel(f.label));
}

/* ------------------------------------------------------------ v2.16.3: human names for field paths */

/** Field-path (numeric segments replaced by `*`) → human label, for the share check and the redaction drawer. */
export const SHARE_FIELD_LABELS = Object.freeze({
  title: 'Report title', mls_name: 'MLS name', report_type_label: 'Report type', 'commentary.bullets.*': 'Agent Notes',
  'address.line1': 'Address', 'address.unit': 'Unit', public_remarks: 'Public remarks', 'feature_bullets.*': 'Highlights',
  'attribution.listing_agent': 'Listing agent', 'attribution.listing_office': 'Listing office',
  'attribution.buyer_agent': 'Buyer agent', 'attribution.buyer_office': 'Buyer office',
  'regional_fields.*.label': 'Local field name', 'regional_fields.*.value': 'Local field', 'regional_fields.*.raw_text': 'Local field',
  'carrying_costs.items.*.label_raw': 'Carrying cost', 'carrying_costs.items.*.note': 'Carrying cost note',
  status_raw: 'Status', special_conditions: 'Special conditions', property_subtype_raw: 'Property type',
  'income.utilities_notes': 'Utilities notes', 'income.expense_items.*.label': 'Expense item',
  'sale_terms.concessions_notes': 'Concessions', 'sale_terms.buyer_financing': 'Buyer financing',
  cma: 'Value range', market: 'Market notes', branding_overrides: 'Branding',
});

/** Pattern key → short words for "(phone)". */
export const PATTERN_KIND_LABELS = Object.freeze({
  access_code: 'access code', email: 'email', phone: 'phone', commission: 'compensation', commission_pct: 'compensation',
  occupancy: 'occupancy note', showing: 'showing note',
});

/** Human label for a listing- or report-relative field path ("regional_fields.2.value" → "Local field"). */
export function fieldLabelFor(fieldPath) {
  const p = String(fieldPath || '').split('.').map((s) => (/^\d+$/.test(s) ? '*' : s)).join('.');
  if (SHARE_FIELD_LABELS[p]) return SHARE_FIELD_LABELS[p];
  const root = p.split('.')[0];
  return SHARE_FIELD_LABELS[root] || 'Text';
}

/** Pattern key of a redaction event (ids are `uid|field_path|key|n`). */
export function eventPatternKey(e) {
  const parts = String(e?.id || '').split('|');
  return parts.length >= 4 ? parts[parts.length - 2] : '';
}

/**
 * Redaction drawer model (pure, no DOM). Structural removals collapse into one summary per category; pattern hits stay
 * individual (they can be restored).
 * @returns {{total:number, removed:number, masked:number, restored:number,
 *   summaries:{category:string, label:string, listings:{uid,index,address}[], count:number, total:number, text:string}[],
 *   items:{event:object, uid:string, index:number|null, address:string, fieldLabel:string, what:string, restored:boolean}[]}}
 */
export function groupRedactionEvents(events, listings) {
  const ls = Array.isArray(listings) ? listings : [];
  const byUid = new Map(ls.map((l) => [l.uid, l]));
  const total = ls.length;
  const addr = (l) => (l && l.address && l.address.line1) || '';
  const summaries = new Map();
  const items = [];
  let removed = 0, masked = 0, restored = 0;
  for (const e of events || []) {
    if (e.method === 'structural') {
      removed++;
      let s = summaries.get(e.category);
      if (!s) { s = { category: e.category, label: CATEGORY_LABELS[e.category] || e.category, seen: new Set(), listings: [] }; summaries.set(e.category, s); }
      if (!s.seen.has(e.listing_uid)) {
        s.seen.add(e.listing_uid);
        const l = byUid.get(e.listing_uid);
        s.listings.push({ uid: e.listing_uid, index: l ? l.index : null, address: addr(l) });
      }
      continue;
    }
    if (e.overridden) restored++; else masked++;
    const l = e.listing_uid === 'report' ? null : byUid.get(e.listing_uid);
    items.push({
      event: e, uid: e.listing_uid, index: l ? l.index : null, address: addr(l), fieldLabel: fieldLabelFor(e.field_path),
      what: e.preview_masked, restored: !!e.overridden, nth: Number(String(e.id).split('|').pop()) + 1 || 1,
    });
  }
  const out = [...summaries.values()].map(({ seen: _s, ...s }) => {
    s.listings.sort((a, b) => (a.index ?? 1e9) - (b.index ?? 1e9));
    const count = s.listings.length;
    const where = count === total && total > 1 ? `all ${total} listings` : total > 1 ? `${count} of ${total} listings` : `${count} listing${count === 1 ? '' : 's'}`;
    return { ...s, count, total, text: `${s.label}: removed from ${where}` };
  });
  return { total: removed + masked + restored, removed, masked, restored, summaries: out, items };
}

/** Paths of public free-text fields that the pattern pass covers (SPEC §3.2). */
export function patternTargets(listing) {
  const t = [];
  const isStr = (v) => typeof v === 'string' && v !== '';
  if (typeof listing.public_remarks === 'string') t.push('public_remarks');
  for (const k of ['status_raw', 'special_conditions', 'property_subtype_raw']) if (isStr(listing[k])) t.push(k);
  // Names/offices only: listing_agent_phone/email are Tier 2 and appear only when the agent opts in.
  for (const k of ['listing_agent', 'listing_office', 'buyer_agent', 'buyer_office']) if (isStr(listing.attribution?.[k])) t.push(`attribution.${k}`);
  (listing.feature_bullets || []).forEach((_, i) => t.push(`feature_bullets.${i}`));
  if (listing.income && typeof listing.income.utilities_notes === 'string') t.push('income.utilities_notes');
  (listing.income?.expense_items || []).forEach((e, i) => { if (isStr(e?.label)) t.push(`income.expense_items.${i}.label`); });
  if (listing.sale_terms && typeof listing.sale_terms.concessions_notes === 'string') t.push('sale_terms.concessions_notes');
  if (listing.sale_terms && isStr(listing.sale_terms.buyer_financing)) t.push('sale_terms.buyer_financing');
  (listing.regional_fields || []).forEach((f, i) => {
    if (isStr(f.label)) t.push(`regional_fields.${i}.label`);
    if (typeof f.raw_text === 'string') t.push(`regional_fields.${i}.raw_text`);
    if (typeof f.value === 'string') t.push(`regional_fields.${i}.value`);
  });
  (listing.carrying_costs?.items || []).forEach((c, i) => {
    if (isStr(c.label_raw)) t.push(`carrying_costs.items.${i}.label_raw`);
    if (typeof c.note === 'string') t.push(`carrying_costs.items.${i}.note`);
  });
  return t;
}

/**
 * Branding keys that intentionally carry the *agent's own* contact/brand data onto client reports
 * (or are images/colors/enums). Everything else under branding_overrides is pattern-masked.
 */
export const BRANDING_PASSTHROUGH_KEYS = new Set(['phone', 'email', 'website', 'logo', 'photo', 'brandAccentHex', 'brandAccentPreset', 'brandAccentMode']);

/**
 * Recursively pattern-mask every string inside a report-level block (cma, market, branding_overrides).
 * Returns a masked deep copy + events (listing_uid 'report'). data: URLs are never touched.
 * @param {*} value
 * @param {string} rootPath e.g. 'cma'
 * @param {{overrides?:Set<string>|string[], skipKeys?:Set<string>}} [opts]
 */
export function maskDeep(value, rootPath, opts = {}) {
  const overrides = opts.overrides instanceof Set ? opts.overrides : new Set(opts.overrides || []);
  const skip = opts.skipKeys || new Set();
  const events = [];
  const walk = (v, path, depth) => {
    if (typeof v === 'string') {
      if (/^data:/i.test(v)) return v;
      const r = maskText(v, { listing_uid: 'report', field_path: path, overrides });
      events.push(...r.events);
      return r.text;
    }
    if (v == null || typeof v !== 'object' || depth > 12) return v;
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${path}.${i}`, depth + 1));
    const out = {};
    for (const k of Object.keys(v)) out[k] = depth === 0 && skip.has(k) ? clonePlain(v[k]) : walk(v[k], `${path}.${k}`, depth + 1);
    return out;
  };
  return { value: walk(value, rootPath, 0), events };
}

function clonePlain(v) { return v == null || typeof v !== 'object' ? v : JSON.parse(JSON.stringify(v)); }

/**
 * Private-remarks references in PUBLIC text (client views only). Extraction can paraphrase agent-only private remarks
 * into a public highlight (e.g. "Private remarks reveal: initially under contract at ..."). A sentence that names private /
 * confidential / agent / broker / office remarks is treated as private-remarks content and removed from client output.
 * Applied in toClientProjection() and again by the share viewer (fromSharePayload) for links published earlier.
 */
export const PRIVATE_REMARKS_REF = /\b(?:private|confidential|agent(?:'s|s')?|broker(?:'s|s')?|office)\s+(?:only\s+)?remarks?\b|\bremarks?\s*\(\s*(?:private|confidential|agent)\s*\)/i;

export function mentionsPrivateRemarks(text) {
  return typeof text === 'string' && PRIVATE_REMARKS_REF.test(text);
}

/** Remove sentences that reference private remarks from a free-text value. Returns null when nothing is left. */
export function stripPrivateRemarksText(text) {
  if (typeof text !== 'string' || !mentionsPrivateRemarks(text)) return text;
  const parts = text.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/);
  const kept = parts.filter((p) => !mentionsPrivateRemarks(p)).join(' ').trim();
  return kept || null;
}

/** Drop list items (feature bullets, commentary bullets) that reference private remarks. */
export function stripPrivateRemarksList(list) {
  return Array.isArray(list) ? list.filter((b) => !mentionsPrivateRemarks(b)) : list;
}

/**
 * MLS export names such as "AGENT FULL: Residential Income" are agent-facing labels. Client reports show just the
 * report type ("Residential Income"). Returns null when nothing is left.
 */
export function clientReportTypeLabel(label) {
  if (typeof label !== 'string') return label ?? null;
  const out = label.replace(/^\s*agent\s+(?:full|detail|single[\s-]?line|report)\s*[:\-\u2013\u2014]?\s*/i, '').trim();
  return out || null;
}
