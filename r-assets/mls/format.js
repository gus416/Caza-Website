/**
 * mls/format.js — pure display formatters shared by screen views, print and notes.
 * No DOM, no chrome.*. Rates are fractions (0.0588 → "5.88%").
 */

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function fmtUSD(v, decimals = 0) {
  if (!isNum(v)) return '—';
  const neg = v < 0;
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return (neg ? '-$' : '$') + s;
}

export function fmtUSDCompact(v) {
  if (!isNum(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e6) return (v < 0 ? '-' : '') + '$' + (a / 1e6).toFixed(a >= 1e7 ? 1 : 2).replace(/\.?0+$/, '') + 'M';
  if (a >= 1e3) return (v < 0 ? '-' : '') + '$' + Math.round(a / 1e3) + 'k';
  return fmtUSD(v);
}

export function fmtNum(v, decimals = 0) {
  if (!isNum(v)) return '—';
  return v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Baths with up to 2 decimals, trailing zeros trimmed: 2 → "2", 1.5 → "1.5", 1.75 → "1.75" (v2.16.4). */
export function fmtBaths(v) {
  if (!isNum(v)) return '—';
  return fmtNum(v, Math.round(v * 100) % 10 ? 2 : Math.round(v * 10) % 10 ? 1 : 0);
}

export function fmtPct(v, decimals = 2) {
  if (!isNum(v)) return '—';
  return (v * 100).toFixed(decimals) + '%';
}

export function fmtRatio(v, decimals = 2) {
  if (!isNum(v)) return '—';
  return v.toFixed(decimals);
}

/** 'YYYY-MM-DD' → 'MM/DD/YYYY' without timezone drift. */
/**
 * The user's LOCAL calendar date as 'YYYY-MM-DD' (never the UTC date: at 5:10 PM in Los Angeles on Dec 22 the UTC
 * date is already Dec 23). Accepts a Date, epoch ms, a full ISO timestamp (converted to local time) or a date-only
 * 'YYYY-MM-DD' string (returned unchanged — it is already a calendar date). Anything else → today, local.
 */
export function localDateISO(input) {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) return input.trim();
  let d = input instanceof Date ? input : typeof input === 'number' || (typeof input === 'string' && input.trim()) ? new Date(input) : new Date();
  if (Number.isNaN(d.getTime())) d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function fmtDate(iso) {
  if (typeof iso !== 'string') return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return '—';
  return `${m[2]}/${m[3]}/${m[1]}`;
}

export const STATUS_LABELS = {
  active: 'Active', pending: 'Pending', contingent: 'Contingent', closed: 'Closed', expired: 'Expired',
  withdrawn: 'Withdrawn', canceled: 'Canceled', coming_soon: 'Coming Soon', leased: 'Leased', unknown: 'Unknown',
};

export const PROPERTY_TYPE_LABELS = {
  sfr: 'Single Family', condo: 'Condo', townhome: 'Townhome', coop: 'Co-op',
  multifamily_2_4: 'Residential Income (2–4)', multifamily_5_plus: 'Multifamily (5+)', land: 'Land',
  commercial: 'Commercial', manufactured: 'Manufactured', other: 'Other',
};

export const ARCHETYPE_LABELS = {
  single_property: 'Single Property', multi_listing: 'Multi-Listing', cma: 'CMA', market_stats: 'Market Stats',
};

export const INPUT_CLASS_LABELS = {
  pdf_text: 'Class A · Text PDF', pdf_raster: 'Class B · Raster PDF', csv: 'Class C · CSV/TSV',
};

export function statusLabel(s) { return STATUS_LABELS[s] || 'Unknown'; }
export function propertyTypeLabel(t) { return PROPERTY_TYPE_LABELS[t] || 'Other'; }

/** Single-line display address including unit. */
export function displayAddress(addr) {
  if (!addr) return '';
  let s = addr.line1 || '';
  if (addr.unit) s += (s ? ' ' : '') + (/^[#]/.test(addr.unit) ? addr.unit : '#' + addr.unit);
  return s;
}

export function cityStateZip(addr) {
  if (!addr) return '';
  const cs = [addr.city, addr.state].filter(Boolean).join(', ');
  return [cs, addr.zip].filter(Boolean).join(' ');
}

export function unitTypeLabel(u) {
  const b = isNum(u.beds) ? `${u.beds}bd` : '?bd';
  const ba = isNum(u.baths) ? `${u.baths}ba` : '?ba';
  return `${b}/${ba}`;
}

export function slugify(s) {
  return String(s || 'report').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '')
    .trim().replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'report';
}

/** CAZA_{title-slug}_{YYYY-MM-DD}.xlsx (SPEC §4.3). */
export function xlsxFileName(title, isoDate) {
  return `CAZA_${slugify(title)}_${String(isoDate).slice(0, 10)}.xlsx`;
}
