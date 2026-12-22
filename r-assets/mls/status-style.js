/**
 * mls/status-style.js — status groups, pin colors, glyphs and legend data (V2-PLAN §2.4). PURE.
 *
 * One module owns the status colors: the compiler map (MapLibre + SVG fallback), the PDF map, the share
 * viewer, the legend and the filter chips all read from here. Every group also has a glyph so color is never
 * the only signal (A / P / C / – / ★).
 */

export const STATUS_GROUPS = Object.freeze(['subject', 'active', 'pending', 'closed', 'other']);

export const GROUP_OF_STATUS = Object.freeze({
  active: 'active', coming_soon: 'active',
  pending: 'pending', contingent: 'pending',
  closed: 'closed', leased: 'closed',
  expired: 'other', withdrawn: 'other', canceled: 'other', unknown: 'other',
});

export const GROUP_LABELS = Object.freeze({ subject: 'Subject', active: 'Active', pending: 'Pending', closed: 'Sold', other: 'Other' });
export const GROUP_GLYPHS = Object.freeze({ subject: '★', active: 'A', pending: 'P', closed: 'C', other: '–' });

export const ACTIVE_GREEN = '#1E9E5A';
export const PENDING_AMBER = '#E0A100';
export const OTHER_GRAY = '#8A8F98';
export const CLOSED_FALLBACK_NAVY = '#1B2A4A';

const HEX = /^#[0-9a-f]{6}$/i;

/** Status group for a listing (subject wins over its MLS status). */
export function statusGroup(l) {
  if (!l) return 'other';
  if (l.role === 'subject') return 'subject';
  return GROUP_OF_STATUS[l.status] || 'other';
}

/** Hue in degrees (0–360) of '#RRGGBB'; null for grays / invalid input. */
export function hueOf(hex) {
  if (!HEX.test(hex || '')) return null;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 0.08) return null; // near-gray: no meaningful hue
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

export function hueDistance(a, b) {
  if (a == null || b == null) return 360;
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Pin colors for a theme. Closed = theme primary unless its hue is within 30° of the Active green or the Pending
 * amber (then navy), so "Sold" never reads as Active/Pending. Subject = theme accent (falls back to amber-free gold).
 * @param {{primary?:string, accent?:string}} theme colors (resolveTheme().colors) — optional
 */
export function statusPalette(theme = {}) {
  const primary = HEX.test(theme.primary || '') ? theme.primary.toUpperCase() : CLOSED_FALLBACK_NAVY;
  const hp = hueOf(primary);
  const clash = hueDistance(hp, hueOf(ACTIVE_GREEN)) <= 30 || hueDistance(hp, hueOf(PENDING_AMBER)) <= 30;
  const closed = clash ? CLOSED_FALLBACK_NAVY : primary;
  let subject = HEX.test(theme.accent || '') ? theme.accent.toUpperCase() : '#C8A45D';
  if (subject === closed) subject = '#C8A45D';
  return Object.freeze({ subject, active: ACTIVE_GREEN, pending: PENDING_AMBER, closed, other: OTHER_GRAY });
}

/** {color, glyph, group, label} for one listing. */
export function pinStyle(l, palette = statusPalette()) {
  const group = statusGroup(l);
  return { group, color: palette[group], glyph: GROUP_GLYPHS[group], label: GROUP_LABELS[group] };
}

/** Legend rows for the groups present in `listings` (in STATUS_GROUPS order), with counts. */
export function legendItems(listings, palette = statusPalette()) {
  const counts = {};
  for (const l of listings || []) { const g = statusGroup(l); counts[g] = (counts[g] || 0) + 1; }
  return STATUS_GROUPS.filter((g) => counts[g]).map((g) => ({ group: g, label: GROUP_LABELS[g], glyph: GROUP_GLYPHS[g], color: palette[g], count: counts[g] }));
}

/** Apply a status-group filter (Set or array of groups; empty/null = everything). The subject is always kept. */
export function filterByGroups(listings, groups) {
  const set = groups instanceof Set ? groups : new Set(groups || []);
  if (!set.size) return [...(listings || [])];
  return (listings || []).filter((l) => statusGroup(l) === 'subject' || set.has(statusGroup(l)));
}
