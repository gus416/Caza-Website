/**
 * mls/themes.js — curated report themes for the MLS Report Compiler (screen + print). PURE (no DOM/chrome).
 *
 * Storage: chrome.storage.local['caza_mls_theme'] = { v: 1, id: '<theme id>', title: '<agent title line>', kitSavedAt?,
 *   headerStyle?: 'light'|'dark', customPrimary?: '#RRGGBB', customAccent?: '#RRGGBB' }.
 *   headerStyle (Brand Studio "Header style"): 'light' = Light / Print-Friendly (white/ivory cover bar, accent hairline,
 *   no logo plate), 'dark' = Dark Banner. Absent → the theme's native style (dark banner; Minimal Monochrome light).
 *   Works on EVERY member theme, including "My brand colors"; the free plan keeps the standard CAZA design (see below).
 *   customPrimary/customAccent (Brand Studio color pickers / "Match Logo Colors"): used by the 'brand' theme when both
 *   are valid; they replace the caza_branding accent rules for that theme only.
 *   Together with caza_branding this is the saved Brand Kit (v2): no second theme/headshot record exists.
 *   A compiler-only key, so the shared `caza_branding` record (and the extension's branding page, which
 *   rebuilds that record with brandingClean()) never sees an unknown field.
 *
 * Precedence (resolveTheme):
 *   1. Free tier (or expired membership) → 'caza' — the standard CAZA design. Saved themes and brand colors
 *      are kept and apply as soon as the user is a member.
 *   2. Member + one of the 5 curated themes → the theme's palette (header, accent hairline, KPI accents,
 *      map pins, print). The brand accent color in caza_branding is not used by curated themes.
 *   3. Member + 'brand' ("My brand colors", the default when nothing is saved) → the existing
 *      caza_branding accent rules (auto from logo | preset | custom | neutral) via resolveBrandColors(),
 *      shown with the same premium layout. This keeps every pre-theme report looking as it did.
 */
import { resolveBrandColors, onColor, contrastRatio, CAZA_NAVY, CAZA_ORANGE } from './branding.js';

export const THEME_STORAGE_KEY = 'caza_mls_theme';
export const DEFAULT_THEME_ID = 'brand';
const HEX = /^#[0-9a-f]{6}$/i;
export const HEADER_STYLES = Object.freeze(['light', 'dark']);

/**
 * Strict hex validation for the Brand Studio color pickers: exactly '#RRGGBB' (surrounding whitespace ignored).
 * No 3- or 8-digit forms, no missing '#', no color names / rgb() / CSS of any kind. Returns '#RRGGBB' uppercased, or null.
 */
export function parseHexColor(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return /^#[0-9a-fA-F]{6}$/.test(t) ? t.toUpperCase() : null;
}

// Editorial display serif: packaged OFL Newsreader (fonts/, @font-face in print-core.css), then system serifs.
const SERIF = '"Caza Newsreader", "Iowan Old Style", "Palatino Linotype", Palatino, P052, "Book Antiqua", Georgia, serif';
const SANS_DISPLAY = '"Caza Outfit", "Caza Inter", -apple-system, "Segoe UI", Roboto, sans-serif';

/**
 * Curated palettes. primary = the strong brand color (buttons, table rules, Excel header);
 * header = report cover-bar surface; accent = hairline / KPI accent / highlights; pin = map pin fill.
 */
export const THEMES = Object.freeze({
  obsidian: Object.freeze({
    id: 'obsidian', label: 'Obsidian & Champagne', short: 'Obsidian',
    primary: '#111318', accent: '#C8A45D', header: '#111318', headerInk: '#F5F1E8', pin: '#111318',
    canvas: '#F6F4EF', surface: '#FFFEFB', tint: '#F3EFE6', ink: '#16171B', muted: '#6E6A62', line: '#E7E1D4',
    serif: true, logoPlate: true, paper: '#FBF9F4',
  }),
  harbor: Object.freeze({
    id: 'harbor', label: 'Harbor Navy & Gold', short: 'Harbor',
    primary: '#0F223A', accent: '#D4AF37', header: '#0F223A', headerInk: '#FFFFFF', pin: '#0F223A',
    canvas: '#F3F5F8', surface: '#FFFFFF', tint: '#EDF1F6', ink: '#0F1C2E', muted: '#5A6A7E', line: '#DDE3EB',
    serif: true, logoPlate: true, paper: '#FAFAF7',
  }),
  coastal: Object.freeze({
    id: 'coastal', label: 'Coastal Teal & Sand', short: 'Coastal',
    primary: '#0E4D5C', accent: '#D9B382', header: '#0E4D5C', headerInk: '#FFFFFF', pin: '#0E4D5C',
    canvas: '#F7F5F0', surface: '#FFFFFF', tint: '#F1ECE2', ink: '#112A30', muted: '#5D6E71', line: '#E5DFD3',
    serif: true, logoPlate: true, paper: '#FBFAF6',
  }),
  forest: Object.freeze({
    id: 'forest', label: 'Forest & Brass', short: 'Forest',
    primary: '#123524', accent: '#C5A059', header: '#123524', headerInk: '#F4F1E6', pin: '#123524',
    canvas: '#F5F4EE', surface: '#FFFFFF', tint: '#EEEDE4', ink: '#15221B', muted: '#5F6B62', line: '#E0DFD3',
    serif: true, logoPlate: true, paper: '#FAFAF5',
  }),
  monochrome: Object.freeze({
    id: 'monochrome', label: 'Minimal Monochrome', short: 'Monochrome',
    primary: '#111111', accent: '#475569', header: '#FFFFFF', headerInk: '#111111', pin: '#111111',
    canvas: '#FAFAFA', surface: '#FFFFFF', tint: '#F4F4F5', ink: '#111111', muted: '#646B78', line: '#E4E4E7',
    serif: true, logoPlate: false, rule: '#111111',
  }),
});

/** Picker order: "My brand colors" first, then the 5 curated themes. */
export const THEME_ORDER = Object.freeze(['brand', 'obsidian', 'harbor', 'coastal', 'forest', 'monochrome']);
export const THEME_LABELS = Object.freeze({ brand: 'My brand colors', caza: 'CAZA standard', ...Object.fromEntries(Object.values(THEMES).map((t) => [t.id, t.label])) });

const NEUTRAL_SURFACES = { canvas: '#F5F5F2', surface: '#FFFFFF', tint: '#F2F2EE', ink: '#121722', muted: '#5C6270', line: '#E4E3DE', paper: '#FBFAF7' };

/** Normalize the stored compiler theme record (unknown ids → default; title trimmed to 80 chars, no control chars). */
export function normalizeThemePrefs(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const id = r.id === 'brand' || Object.prototype.hasOwnProperty.call(THEMES, r.id) ? r.id : DEFAULT_THEME_ID;
  const title = typeof r.title === 'string' ? r.title.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 80) : '';
  // v2 Brand Kit: when the agent last pressed "Save as my default" (ISO string). Optional; absent stays absent.
  const kit = typeof r.kitSavedAt === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(r.kitSavedAt) ? { kitSavedAt: r.kitSavedAt } : {};
  // Brand Studio upgrades: header style + custom colors. Invalid values are dropped (never stored half-valid).
  const hs = HEADER_STYLES.includes(r.headerStyle) ? { headerStyle: r.headerStyle } : {};
  const cp = parseHexColor(r.customPrimary), ca = parseHexColor(r.customAccent);
  const custom = cp && ca ? { customPrimary: cp, customAccent: ca } : {};
  return { v: 1, id, title, ...kit, ...hs, ...custom };
}

/** resolveTheme() options from a normalized caza_mls_theme record. */
export function themeOptsFromPrefs(prefs) {
  const p = normalizeThemePrefs(prefs);
  return { themeId: p.id, headerStyle: p.headerStyle || null, custom: p.customPrimary ? { primary: p.customPrimary, accent: p.customAccent } : null };
}

/**
 * Resolve the active theme.
 * @param {{tier?:'free'|'pro', themeId?:string, branding?:object, autoHex?:string|null, headerStyle?:'light'|'dark'|null,
 *          custom?:{primary:string, accent:string}|null}} o
 *   headerStyle: members only (free stays the CAZA standard design). custom: only used by the 'brand' theme.
 * @returns {{id:string, label:string, colors:{primary,accent,onPrimary,onAccent,locked}, vars:Object<string,string>, pin:string, serif:boolean,
 *            logoPlate:boolean, darkHeader:boolean, headerStyle:'light'|'dark', custom:boolean}}
 */
export function resolveTheme({ tier, themeId, branding, autoHex, headerStyle, custom } = {}) {
  if (tier === 'free') {
    const colors = resolveBrandColors(branding, { tier: 'free' });
    // CAZA standard (free plan) uses the same editorial Newsreader display serif as the member themes (v2.16 redesign);
    // it was the sans display face before, which is why the owner's free-plan PDF title printed in a plain sans.
    return build('caza', { primary: CAZA_NAVY, accent: CAZA_ORANGE, header: CAZA_NAVY, headerInk: '#FFFFFF', pin: CAZA_NAVY, ...NEUTRAL_SURFACES, serif: true, logoPlate: true }, colors);
  }
  const t = Object.prototype.hasOwnProperty.call(THEMES, themeId) ? THEMES[themeId] : null;
  if (t) {
    const colors = { primary: t.primary, accent: t.accent, onPrimary: onColor(t.primary), onAccent: onColor(t.accent), locked: false };
    return build(t.id, t, colors, headerStyle);
  }
  // 'brand' + custom Primary / Accent (Brand Studio pickers or "Match Logo Colors")
  const cp = custom ? parseHexColor(custom.primary) : null, ca = custom ? parseHexColor(custom.accent) : null;
  if (cp && ca) {
    const colors = { primary: cp, accent: ca, onPrimary: onColor(cp), onAccent: onColor(ca), locked: false };
    return build('brand', { primary: cp, accent: ca, header: cp, headerInk: colors.onPrimary, pin: cp, ...NEUTRAL_SURFACES, serif: true, logoPlate: true }, colors, headerStyle, true);
  }
  // 'brand': the agent's saved accent rules
  const colors = resolveBrandColors(branding, { tier, autoHex });
  const header = HEX.test(colors.primary) ? colors.primary : CAZA_NAVY;
  return build('brand', { primary: colors.primary, accent: colors.accent, header, headerInk: colors.onPrimary, pin: colors.accent, ...NEUTRAL_SURFACES, serif: true, logoPlate: true }, colors, headerStyle);
}

/** Linear sRGB-space mix of two '#RRGGBB' colors (t = share of `a`). */
export function mixHex(a, b, t) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16)), pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return '#' + pa.map((x, i) => Math.round(x * t + pb[i] * (1 - t)).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** `color` darkened toward `ink` until it reaches `min` contrast on `bg` (keeps the hue for eyebrows on light headers). */
function readableOn(color, bg, ink, min = 4.5) {
  if (!HEX.test(color || '')) return ink;
  for (let t = 1; t >= 0; t -= 0.05) { const c = mixHex(color, ink, Math.max(0, t)); if (contrastRatio(c, bg) >= min) return c; }
  return ink;
}

function build(id, p, colors, headerStyle = null, custom = false) {
  const nativeDark = onColor(p.header) === '#FFFFFF';
  const explicit = HEADER_STYLES.includes(headerStyle) ? headerStyle : null;
  const style = explicit || (nativeDark ? 'dark' : 'light');
  let header = p.header, headerInk = p.headerInk, rule = p.rule || null, eyebrow = null;
  // v2.16.6: an explicit Light is always paper, also for a bright brand color (it stayed a color banner before).
  if (style === 'light' && (nativeDark || (explicit === 'light' && !isPaperTone(p.header)))) {
    // Light / Print-Friendly: crisp white/ivory paper, title in the theme's primary when it reads well, accent hairline.
    header = p.paper || p.surface; // warm off-white editorial paper
    headerInk = HEX.test(colors.primary) && contrastRatio(colors.primary, header) >= 7 ? colors.primary : p.ink;
    const visible = (c) => HEX.test(c || '') && contrastRatio(c, header) >= 1.35;
    rule = visible(colors.accent) ? colors.accent : (visible(colors.primary) ? colors.primary : p.ink);
    eyebrow = readableOn(colors.accent, header, p.ink);
  } else if (style === 'dark' && !nativeDark) {
    // Dark Banner on a natively light theme (Minimal Monochrome): the primary when dark enough, else the ink.
    header = HEX.test(colors.primary) && onColor(colors.primary) === '#FFFFFF' ? colors.primary : p.ink;
    headerInk = '#FFFFFF';
    rule = null;
  }
  const darkHeader = onColor(header) === '#FFFFFF';
  // Accent hairline / eyebrow on the header: when the accent is too close to the header color (e.g. a custom brand
  // color used for both), fall back to a softened header-ink tone so the rule and eyebrow stay visible.
  if (!rule) rule = contrastRatio(colors.accent, header) >= 1.8 ? colors.accent : `color-mix(in srgb, ${headerInk} 62%, ${header})`;
  if (!eyebrow) eyebrow = rule;
  const vars = {
    '--brand-primary': colors.primary, '--brand-accent': colors.accent,
    '--brand-on-primary': colors.onPrimary, '--brand-on-accent': colors.onAccent,
    '--th-header': header, '--th-header-ink': headerInk, '--th-rule': rule, '--th-eyebrow': eyebrow,
    '--th-canvas': p.canvas, '--th-surface': p.surface, '--th-tint': p.tint, '--th-paper': p.paper || p.surface,
    '--ink': p.ink, '--muted': p.muted, '--line': p.line, '--tint': p.tint,
    '--th-pin': p.pin, '--th-title-font': p.serif ? SERIF : SANS_DISPLAY,
    '--th-logo-plate': p.logoPlate && darkHeader ? '#FFFFFF' : 'transparent',
  };
  // colorBanner: no header style was picked and the native header is a light color fill (a bright brand color), which
  // is neither Light / Print-Friendly paper nor a Dark Banner. Brand Studio then selects neither; a share link sends null.
  const colorBanner = !explicit && !darkHeader && !isPaperTone(header);
  return { id, label: THEME_LABELS[id] || id, colors, vars, pin: p.pin, serif: !!p.serif, logoPlate: !!p.logoPlate && darkHeader, darkHeader, headerStyle: darkHeader ? 'dark' : 'light', colorBanner, custom };
}

/** White or a near white neutral (a paper header), as opposed to a color fill (pure yellow is light but not paper). */
function isPaperTone(c) {
  if (!HEX.test(c || '')) return true;
  const rgb = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  return Math.max(...rgb) - Math.min(...rgb) <= 24 && contrastRatio(c, '#FFFFFF') < 1.15;
}

/** Swatch data for the Brand Studio picker (rendered with the chosen header style, so the preview matches the report). */
export function themeSwatches(branding, autoHex, { headerStyle = null, custom = null } = {}) {
  return THEME_ORDER.map((id) => {
    const t = resolveTheme({ tier: 'pro', themeId: id, branding, autoHex, headerStyle, custom });
    return { id, label: THEME_LABELS[id], header: t.vars['--th-header'], accent: t.vars['--brand-accent'], canvas: t.vars['--th-canvas'], ink: t.vars['--th-header-ink'] };
  });
}
