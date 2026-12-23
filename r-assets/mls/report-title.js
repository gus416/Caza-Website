/**
 * mls/report-title.js — smart automatic report titles. PURE (no DOM / chrome / network).
 *
 * A report title is never the raw upload file name ("gustavo-mls-test.pdf"). It is derived from the listings:
 *   most comps share city + ZIP   → "Santa Ana 92707 — Multifamily Comps"
 *   one city, several ZIPs        → "Santa Ana — Multifamily Comps"
 *   ZIP only (no city on file)    → "92707 — Multifamily Comps"
 *   single-property report        → "1813 Evergreen St, Santa Ana"
 *   no clear area                 → "Comparable Market Report"
 *   no city / ZIP anywhere        → the file name cleaned up ("Gustavo Mls Test"), else "Comparable Market Report"
 * Asset class: "Multifamily Comps" (multifamily / residential income), "Residential Comps" (SFR / condo / townhome),
 * "Commercial Comps" (property_type commercial is the majority).
 *
 * displayTitle(report): the title to SHOW. A title the agent typed is kept verbatim; a stored title that is just the
 * file name (older compiles cached on the device) or the schema default is replaced by the derived market title.
 */
import { detectPropertyMode } from './property-mode.js';

export const FALLBACK_TITLE = 'Comparable Market Report';
const FILE_EXT = /\.(pdf|csv|tsv|txt|xlsx|xlsm|xls|json|zip)$/i;

const clean = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim();

/** "SANTA ANA" / "santa ana" → "Santa Ana"; mixed case ("McKinney") is left alone. */
export function tidyCity(city) {
  const c = clean(city);
  if (!c) return '';
  if (c !== c.toUpperCase() && c !== c.toLowerCase()) return c;
  return c.toLowerCase().replace(/(^|[\s\-'.])([a-z])/g, (m, p, ch) => p + ch.toUpperCase());
}

const zip5 = (z) => { const m = /^\s*(\d{5})/.exec(String(z == null ? '' : z)); return m ? m[1] : ''; };

/** "gustavo-mls-test.pdf" → "Gustavo Mls Test" (extension stripped, - and _ → spaces, title case). */
export function cleanFileName(name) {
  const base = clean(String(name || '').split(/[\\/]/).pop()).replace(FILE_EXT, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!base) return '';
  return base.split(' ').map((w) => (w === w.toUpperCase() && /[A-Z]{2}/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join(' ');
}

/** True when `title` is (or merely restates) an upload file name, or the schema placeholder. */
export function isFilenameLikeTitle(title, fileName) {
  const t = clean(title);
  if (!t || t === 'MLS Report') return true;
  if (FILE_EXT.test(t)) return true;
  const f = clean(fileName);
  if (f && f !== 'untitled') {
    const low = t.toLowerCase();
    if (low === f.toLowerCase() || low === f.replace(FILE_EXT, '').toLowerCase()) return true;
  }
  return false;
}

/** 'Multifamily Comps' | 'Residential Comps' | 'Commercial Comps' from the comps' asset classes. */
export function assetClassLabel(listings) {
  const comps = (listings || []).filter((l) => l && l.role !== 'subject');
  const commercial = comps.filter((l) => l.property_type === 'commercial').length;
  if (comps.length && commercial * 2 > comps.length) return 'Commercial Comps';
  return detectPropertyMode(comps).mode === 'multifamily' ? 'Multifamily Comps' : 'Residential Comps';
}

function topBy(items, key) {
  const counts = new Map();
  for (const it of items) { const k = key(it); if (k) counts.set(k, (counts.get(k) || 0) + 1); }
  let best = null, n = 0;
  for (const [k, c] of counts) if (c > n) { best = k; n = c; }
  return { key: best, count: n, distinct: counts.size };
}

/**
 * Market title from the listings.
 * @param {object[]} listings
 * @param {{archetype?:string, fileName?:string}} [opts]
 */
export function marketTitle(listings, opts = {}) {
  const all = (listings || []).filter(Boolean);
  const comps = all.filter((l) => l.role !== 'subject');
  const pool = comps.length ? comps : all;
  if (pool.length === 1 && (opts.archetype === 'single_property' || all.length === 1)) {
    const a = pool[0].address || {};
    const t = [clean(a.line1), tidyCity(a.city)].filter(Boolean).join(', ');
    if (t) return t;
  }
  const kind = assetClassLabel(all);
  const places = pool.map((l) => ({ city: tidyCity(l.address && l.address.city), zip: zip5(l.address && l.address.zip) }));
  const withCity = places.filter((p) => p.city);
  const withZip = places.filter((p) => p.zip);
  if (withCity.length) {
    const city = topBy(withCity, (p) => p.city.toLowerCase());
    if (city.count * 2 > withCity.length || city.distinct === 1) {
      const name = withCity.find((p) => p.city.toLowerCase() === city.key).city;
      const inCity = places.filter((p) => p.city.toLowerCase() === city.key && p.zip);
      const z = topBy(inCity, (p) => p.zip);
      // "City ZIP" when most listings share both (more than half of all comps), else the city alone.
      if (z.key && z.count * 2 > pool.length) return `${name} ${z.key} — ${kind}`;
      return `${name} — ${kind}`;
    }
    return FALLBACK_TITLE;
  }
  if (withZip.length) {
    const z = topBy(withZip, (p) => p.zip);
    if (z.count * 2 > withZip.length) return `${z.key} — ${kind}`;
    return FALLBACK_TITLE;
  }
  return cleanFileName(opts.fileName) || FALLBACK_TITLE;
}

/** The title to display / print / share / export for a stored report. */
export function displayTitle(report) {
  if (!report) return FALLBACK_TITLE;
  const fileName = report.source && report.source.file_name;
  const t = clean(report.title);
  if (t && !isFilenameLikeTitle(t, fileName)) return t;
  return marketTitle(report.listings || [], { archetype: report.archetype, fileName });
}
