/**
 * mls/branding.js — `caza_branding` normalization + brand color resolution. PURE (no DOM/chrome).
 *
 * Mirrors the existing extension record stored at chrome.storage.local['caza_branding']:
 *   name, brokerage, phone, email, website, license,
 *   logo, photo (PNG/JPEG/WebP data URLs ≤ 200 KB, never SVG), logoW, logoH, photoW, photoH,
 *   brandAccentMode ('auto'|'preset'|'custom'|'neutral'), brandAccentHex ('#RRGGBB'), brandAccentPreset,
 *   showCazaFooter (default true)
 */

export const STORAGE_KEY = 'caza_branding';
export const CAZA_NAVY = '#0D1430';
export const CAZA_ORANGE = '#FF6F0C';
export const NEUTRAL_PRIMARY = '#1F2937';
export const NEUTRAL_ACCENT = '#64748B';
export const MAX_IMAGE_BYTES = 200 * 1024;

/** Preset accents. Keys are stored in `brandAccentPreset`; unknown keys fall back to CAZA orange. */
export const ACCENT_PRESETS = Object.freeze({
  caza: CAZA_ORANGE, navy: '#1E3A8A', ocean: '#0E7490', emerald: '#047857', forest: '#166534', crimson: '#B91C1C',
  burgundy: '#7F1D1D', plum: '#6D28D9', gold: '#B45309', slate: '#334155', charcoal: '#111827', teal: '#0F766E',
});

export const DEFAULT_BRANDING = Object.freeze({
  name: '', brokerage: '', phone: '', email: '', website: '', license: '',
  logo: null, photo: null, logoW: null, logoH: null, photoW: null, photoH: null,
  brandAccentMode: 'auto', brandAccentHex: null, brandAccentPreset: null, showCazaFooter: true,
});

const HEX = /^#[0-9a-f]{6}$/i;
const IMG = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

/** Approximate decoded byte size of a base64 data URL. */
export function dataUrlBytes(url) {
  const i = String(url).indexOf(',');
  if (i < 0) return Infinity;
  const b64 = url.slice(i + 1);
  return Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
}

/** Accept only PNG/JPEG/WebP base64 data URLs ≤ 200 KB. SVG (and anything else) is rejected. */
export function isAllowedImage(url) {
  return typeof url === 'string' && IMG.test(url) && dataUrlBytes(url) <= MAX_IMAGE_BYTES;
}

const s = (v, max = 160) => (typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, max) : '');
const dim = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 10000 ? Math.round(v) : null);

export function normalizeBranding(raw = {}, overrides = null) {
  const r = { ...DEFAULT_BRANDING, ...(raw || {}), ...(overrides || {}) };
  const mode = ['auto', 'preset', 'custom', 'neutral'].includes(r.brandAccentMode) ? r.brandAccentMode : 'auto';
  const logo = isAllowedImage(r.logo) ? r.logo : null;
  const photo = isAllowedImage(r.photo) ? r.photo : null;
  return {
    name: s(r.name, 120), brokerage: s(r.brokerage, 160), phone: s(r.phone, 40), email: s(r.email, 120),
    website: s(r.website, 160), license: s(r.license, 80),
    logo, photo,
    logoW: logo ? dim(r.logoW) : null, logoH: logo ? dim(r.logoH) : null,
    photoW: photo ? dim(r.photoW) : null, photoH: photo ? dim(r.photoH) : null,
    brandAccentMode: mode,
    brandAccentHex: HEX.test(r.brandAccentHex || '') ? r.brandAccentHex.toUpperCase() : null,
    brandAccentPreset: typeof r.brandAccentPreset === 'string' ? r.brandAccentPreset.slice(0, 40) : null,
    showCazaFooter: r.showCazaFooter !== false,
  };
}

/** WCAG relative luminance of '#RRGGBB'. */
export function relativeLuminance(hex) {
  const m = HEX.exec(hex || '') ? hex.slice(1) : '000000';
  const ch = [0, 2, 4].map((i) => parseInt(m.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
export function contrastRatio(a, b) {
  const [x, y] = [relativeLuminance(a), relativeLuminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
/** White or CAZA navy — whichever has the higher WCAG contrast on `bg`. */
export function onColor(bg) {
  return contrastRatio(bg, '#FFFFFF') >= contrastRatio(bg, CAZA_NAVY) ? '#FFFFFF' : CAZA_NAVY;
}

/**
 * Resolve --brand-primary / --brand-accent / --brand-on-primary.
 * @param {object} branding normalized branding
 * @param {{tier?:'free'|'pro', autoHex?:string|null}} [opts] autoHex = dominant logo color computed by the UI
 */
export function resolveBrandColors(branding, opts = {}) {
  if (opts.tier === 'free') return { primary: CAZA_NAVY, accent: CAZA_ORANGE, onPrimary: onColor(CAZA_NAVY), onAccent: onColor(CAZA_ORANGE), locked: true };
  const b = branding || DEFAULT_BRANDING;
  let accent = CAZA_ORANGE, primary = CAZA_NAVY;
  switch (b.brandAccentMode) {
    case 'custom': if (b.brandAccentHex) { accent = b.brandAccentHex; primary = b.brandAccentHex; } break;
    case 'preset': { const p = ACCENT_PRESETS[b.brandAccentPreset]; if (p) { accent = p; primary = p; } break; }
    case 'neutral': accent = NEUTRAL_ACCENT; primary = NEUTRAL_PRIMARY; break;
    default: { // auto: logo-derived color if the UI provided one, else saved hex, else CAZA defaults
      const h = HEX.test(opts.autoHex || '') ? opts.autoHex : b.brandAccentHex;
      if (h) { accent = h.toUpperCase(); primary = h.toUpperCase(); }
    }
  }
  return { primary, accent, onPrimary: onColor(primary), onAccent: onColor(accent), locked: false };
}

/** CSS custom properties to apply on :root (no re-render needed). */
export function brandCssVars(colors) {
  return { '--brand-primary': colors.primary, '--brand-accent': colors.accent, '--brand-on-primary': colors.onPrimary, '--brand-on-accent': colors.onAccent };
}

/** Footer license line: "Jane Doe · Acme Realty · DRE #01234567". */
export function licenseLine(b) {
  return [b.name, b.brokerage, b.license ? (/^(dre|lic|#)/i.test(b.license) ? b.license : `Lic. ${b.license}`) : ''].filter(Boolean).join(' · ');
}

export const CAZA_FOOTER = 'Made with CAZA · usecaza.com';
/** Report footer credit (PDF + share link), shown only on free / unbranded reports (showCazaFooter or free tier). */
export const CAZA_REPORT_CREDIT = 'Prepared with Caza';
