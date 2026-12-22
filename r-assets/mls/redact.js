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
