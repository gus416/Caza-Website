/**
 * report.js — usecaza.com/r/<slug> Shareable Client Report viewer (CAZA MLS Report Compiler v2, V2-PLAN §2.2 + §2.6).
 *
 *  - Renders with the SAME view code as the extension (synced byte-for-byte into /r-assets by sync-viewer.mjs).
 *  - DOM APIs + textContent only: no HTML-string sinks, no inline scripts or styles, no dynamic code. Client notes are plain text.
 *  - Data: POST share-report {action:'view'} → payload, branding, 1-hour signed image URLs. 410 → "expired" page.
 *  - Buyer Tour Mode: Favorite / Maybe / Pass + a note per stop, saved with a random client key kept in localStorage
 *    (the server stores only its HMAC). Clicks are counted without IP addresses.
 *  - Local preview only: on localhost/127.0.0.1 the API endpoint may be overridden with ?api=… (never in production).
 *  - v2.16.7 phones: MapLibre loads only when the report has a map; agent phone / email / website are tap-to-call links;
 *    Cards by default under 640 px (compact cards when there are no photos); one finger scrolls the page over the map on
 *    touch screens; wide tables keep # + address pinned with a right-edge fade; the CMA table shows Price beside the
 *    property. Desktop and print render as before.
 */
import { MLS_CONFIG } from './r-assets/mls/config.js';
import { fromSharePayload, brandingFromShare } from './r-assets/mls/share-payload.js';
import { renderReportView } from './r-assets/mls/views/index.js';
import { singlePropertyListing } from './r-assets/mls/views/single-property.js';
import { el, clear } from './r-assets/mls/views/dom.js';
import { resolveTheme } from './r-assets/mls/themes.js';
import { statusPalette, legendItems, statusGroup } from './r-assets/mls/status-style.js';
import { createReportMap } from './r-assets/mls/report-map.js';
import { stopNumber } from './r-assets/mls/tour.js';
import { resolveView } from './r-assets/mls/property-mode.js';
import { buildPrintMap } from './r-assets/mls/print-map.js';

const PROD_API = `${MLS_CONFIG.SUPABASE_URL}/functions/v1/share-report`;
const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const params = new URLSearchParams(location.search);
const API = LOCAL && params.get('api') && /^http:\/\/(localhost|127\.0\.0\.1):\d+\//.test(params.get('api')) ? params.get('api') : PROD_API;
const SLUG_RE = /^[0-9A-Za-z]{22}$/;
const CK_KEY = 'caza_r_client_key';

const $app = document.getElementById('app');
// listingView: null = automatic (Cards on phones, Table elsewhere) until the client picks one.
const state = { slug: null, data: null, report: null, branding: null, map: null, printMap: { key: '', node: null, timer: null, seq: 0 }, filter: new Set(), showTour: true, feedback: {}, selected: null, sentEvents: new Set(), listingView: null, expiry: '', renderSeq: 0, layoutKey: '' };

/* ---------------------------------------------------------------- v2.16.7: phone helpers (screen only, no effect on print) */
const media = (q) => { try { return typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia(q) : null; } catch { return null; } };
const PHONE_Q = '(max-width: 640px)';       // Cards by default, compact cards, phone-sized charts
const NARROW_Q = '(max-width: 760px)';      // table edge fade + "Swipe for more", attribution collapse (matches the CSS block)
const TOUCH_Q = '(hover: none) and (pointer: coarse)';
const matches = (q) => !!(media(q) && media(q).matches);
/** Phone chart width (viewBox units, about the shown width) or undefined for the standard 560. */
const phoneChartWidth = () => (matches(PHONE_Q) ? Math.max(300, Math.min(520, Math.round(((globalThis.innerWidth || 360) - 56) / 10) * 10)) : undefined);

/** MapLibre (about 1.4 MB with its worker) loads only for reports that show a map, after the report is on screen. */
let mapLibreLoad = null;
function loadMapLibre() {
  if (globalThis.maplibregl) return Promise.resolve(globalThis.maplibregl);
  if (!mapLibreLoad) {
    mapLibreLoad = new Promise((resolve) => {
      const head = document.head || document.body;
      const css = document.createElement('link');
      css.setAttribute('rel', 'stylesheet');
      css.setAttribute('href', '/r-assets/vendor/maplibre-gl.css');
      const cssReady = new Promise((r) => { css.addEventListener('load', r); css.addEventListener('error', r); });
      const js = document.createElement('script');
      js.setAttribute('src', '/r-assets/vendor/maplibre-gl-csp.js');
      const jsReady = new Promise((r) => { js.addEventListener('load', () => r(globalThis.maplibregl || null)); js.addEventListener('error', () => r(null)); });
      // Same cascade as v2.16.6 (where this link sat above print-core.css / report.css): report.css must win, so the
      // stylesheet goes before the first stylesheet in <head>, never after it (popup padding, radius, shadow, close button).
      const first = head.querySelector('link[rel="stylesheet"]');
      if (first && first.parentNode === head) head.insertBefore(css, first); else head.appendChild(css);
      head.appendChild(js);
      // A failed download resolves null: createReportMap then draws the simple SVG map (pins and sync still work).
      Promise.all([jsReady, cssReady]).then(([ml]) => resolve(ml));
    });
  }
  return mapLibreLoad;
}

/** Agent phone, email and website become tap targets (same text and look). Anything that does not validate stays text. */
export function telHref(text) {
  const raw = String(text || '').trim();
  const main = raw.replace(/\s*\b(ext|x)\.?\s*\d+$/i, '');
  // One number only: digits, a leading +, spaces, ( ) . - (and the optional extension above). "555-1234 / 555-9876",
  // commas, letters and the like stay plain text.
  if (!/^\+?[\d\s().-]+$/.test(main)) return null;
  const digits = main.replace(/[^\d+]/g, '');
  const m = /^(\+?)(\d{7,15})$/.exec(digits);
  return m ? `tel:${m[1]}${m[2]}` : null;
}
export function mailHref(text) {
  const e = String(text || '').trim();
  return e.length <= 254 && /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(e) ? `mailto:${e}` : null;
}
export function webHref(text) {
  const t = String(text || '').trim();
  if (!t || /\s/.test(t)) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || !/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(u.hostname)) return null;
    return u.href;
  } catch { return null; }
}
function linkContacts(root) {
  const swap = (node, href, extra = {}) => {
    if (!node || !href) return;
    const a = document.createElement('a');
    a.setAttribute('class', node.getAttribute('class') || '');
    a.setAttribute('href', href);
    for (const [k, v] of Object.entries(extra)) a.setAttribute(k, v);
    a.textContent = node.textContent;
    node.replaceWith(a);
  };
  swap(root.querySelector('span.agent-phone'), telHref(root.querySelector('span.agent-phone')?.textContent));
  swap(root.querySelector('span.agent-email'), mailHref(root.querySelector('span.agent-email')?.textContent));
  const web = root.querySelector('div.agent-web');
  const href = web && webHref((state.branding && state.branding.website) || web.textContent);
  if (web && href) {
    const a = document.createElement('a');
    a.setAttribute('href', href); a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer');
    a.textContent = web.textContent;
    web.textContent = '';
    web.appendChild(a);
  }
}

/** Wide tables on phones: a right-edge fade while more columns are off screen, and a one-time "Swipe for more" line. */
function wireTables(root) {
  if (!matches(NARROW_Q)) return;
  for (const w of root.querySelectorAll('.table-wrap')) {
    const update = () => w.classList.toggle('has-more', w.scrollWidth - w.clientWidth - w.scrollLeft > 2);
    update();
    if (w.scrollWidth - w.clientWidth > 24) {
      const hint = document.createElement('p');
      hint.setAttribute('class', 'swipe-hint');
      hint.textContent = 'Swipe for more';
      w.parentNode.insertBefore(hint, w.nextSibling);
      w.addEventListener('scroll', () => hint.remove(), { once: true, passive: true });
    }
    w.addEventListener('scroll', update, { passive: true });
    if (typeof globalThis.ResizeObserver === 'function') new ResizeObserver(update).observe(w);
  }
}

/**
 * Phones: MapLibre's compact attribution opens expanded over a third of a small map. Show it as usual, then fold it
 * to its (i) button after 5 seconds (it reopens on tap). Wider screens keep the stock behavior.
 */
function foldAttribution(slot, seq) {
  if (!matches(NARROW_Q) || typeof globalThis.MutationObserver !== 'function') return;
  const fold = () => {
    const a = slot.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show');
    if (!a) return false;
    obs.disconnect();
    setTimeout(() => { if (seq === state.renderSeq) a.classList.remove('maplibregl-compact-show'); }, 5000);
    return true;
  };
  const obs = new MutationObserver(fold);
  if (fold()) return;
  obs.observe(slot, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  setTimeout(() => obs.disconnect(), 30000);
}

/** Note box focus on a phone: once the keyboard is up, center the box and its "Saved" line in what is left of the screen. */
function keepNoteInView(e) {
  const t = e.target;
  const vv = globalThis.visualViewport;
  if (!vv || !t || typeof t.matches !== 'function' || !t.matches('.fb-note') || !matches(TOUCH_Q)) return;
  let done = false;
  const go = () => {
    if (done) return; done = true;
    vv.removeEventListener('resize', go);
    if (document.activeElement === t) (t.closest('.fb-wrap') || t).scrollIntoView({ block: 'center', behavior: matches('(prefers-reduced-motion: reduce)') ? 'auto' : 'smooth' });
  };
  vv.addEventListener('resize', go);
  setTimeout(() => { done = true; vv.removeEventListener('resize', go); }, 1500);
}

function slugFromUrl() {
  const m = /^\/r\/([0-9A-Za-z]{22})\/?$/.exec(location.pathname);
  const s = m ? m[1] : (LOCAL ? params.get('slug') : null);
  return s && SLUG_RE.test(s) ? s : null;
}

/** Random 128-bit client key (base62, 22 chars) — identifies this browser's Favorite/Maybe/Pass + notes only. */
function clientKey() {
  try {
    const have = localStorage.getItem(CK_KEY);
    if (have && /^[0-9A-Za-z]{22}$/.test(have)) return have;
    const A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
    const b = crypto.getRandomValues(new Uint8Array(22));
    const k = [...b].map((x) => A[x % 62]).join('');
    localStorage.setItem(CK_KEY, k);
    return k;
  } catch { return null; }
}

async function api(body) {
  const res = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json', apikey: MLS_CONFIG.SUPABASE_ANON_KEY, authorization: `Bearer ${MLS_CONFIG.SUPABASE_ANON_KEY}` }, body: JSON.stringify(body), referrerPolicy: 'no-referrer', credentials: 'omit' });
  let j = null;
  try { j = await res.json(); } catch { j = null; }
  return { status: res.status, body: j };
}

/**
 * v2.16.4: calm, generic state pages (no agent data is available on a 410 / 404, and none is shown). House mark, title in
 * the report serif, one plain sentence, "Try again" only when the network failed, and the quiet "Prepared with Caza" line.
 */
export const VIEWER_MESSAGES = Object.freeze({
  expired: { title: 'This report link has expired', text: 'Your agent turned the link off or it passed its end date. Ask them to send a new one.', doc: 'Report link expired' },
  missing: { title: 'We couldn\u2019t find this report', text: 'The link may be incomplete. Ask your agent to send it again.', doc: 'Report not found' },
  network: { title: 'We couldn\u2019t load this report', text: 'Check your connection, then try again.', doc: 'Report not loaded' },
});

function message(kind) {
  const m = VIEWER_MESSAGES[kind] || VIEWER_MESSAGES.missing;
  document.title = m.doc;
  $app.classList.add('has-message');
  clear($app).appendChild(el(document, 'section', { class: `viewer-message msg-${kind}`, role: kind === 'network' ? 'alert' : null },
    el(document, 'img', { class: 'viewer-message-mark', src: '/favicon.svg', alt: '', width: '40', height: '40' }),
    el(document, 'h1', { text: m.title }),
    el(document, 'p', { text: m.text }),
    kind === 'network' ? el(document, 'button', { type: 'button', class: 'btn viewer-retry', text: 'Try again', on: { click: () => location.reload() } }) : null,
    el(document, 'a', { class: 'viewer-message-credit', href: '/', text: 'Prepared with Caza' })));
}

/** Click counting (no IP stored server-side). Each (kind, uid) once per page view. */
function track(kind, uid) {
  const k = `${kind}:${uid || ''}`;
  if (state.sentEvents.has(k) || state.sentEvents.size > 200) return;
  state.sentEvents.add(k);
  api({ action: 'event', slug: state.slug, kind, ...(uid ? { listing_uid: uid } : {}) }).catch(() => {});
}

/**
 * v2.16.6: a rating or note the server did not accept is kept on this device (per link and listing) until a save
 * succeeds, so a failed save, a reload or going offline never loses what the client typed. Drafts are sent again
 * on the next load and when the browser comes back online.
 */
const DRAFT_KEY = 'caza_r_drafts';
function readDrafts() {
  try { const all = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}'); return all && typeof all === 'object' ? all : {}; } catch { return {}; }
}
function writeDraft(uid, fb) {
  try {
    const all = readDrafts();
    const mine = all[state.slug] && typeof all[state.slug] === 'object' ? all[state.slug] : {};
    if (fb) mine[uid] = { choice: fb.choice || null, note: String(fb.note || '').slice(0, 280) }; else delete mine[uid];
    if (Object.keys(mine).length) all[state.slug] = mine; else delete all[state.slug];
    localStorage.setItem(DRAFT_KEY, JSON.stringify(all));
  } catch { /* storage off: the note stays in the open page */ }
}
function myDrafts() {
  const d = readDrafts()[state.slug];
  return d && typeof d === 'object' ? d : {};
}

const saveSeq = {};
async function saveFeedback(uid, { choice, note }, statusNode) {
  const ck = clientKey();
  if (!ck) { if (statusNode) { statusNode.textContent = 'Not saved. Saving needs browser storage turned on.'; statusNode.classList.add('not-saved'); } return; }
  state.feedback[uid] = { choice, note };
  writeDraft(uid, { choice, note }); // cleared once the server has it
  const seq = (saveSeq[uid] = (saveSeq[uid] || 0) + 1);
  if (statusNode) { statusNode.textContent = 'Saving…'; statusNode.classList.remove('not-saved'); }
  let text;
  try {
    const r = await api({ action: 'feedback', slug: state.slug, client_key: ck, listing_uid: uid, choice: choice || null, note: String(note || '').slice(0, 280) });
    if (r.status === 200) { if (seq === saveSeq[uid]) writeDraft(uid, null); text = 'Saved'; }
    else text = r.status === 410 ? 'Not saved. This link has expired.' : 'Not saved. Your note is kept here; try again in a moment.';
  } catch { text = 'Not saved. You seem to be offline; your note is kept here.'; }
  // An older reply never overwrites the status of a newer save.
  if (statusNode && seq === saveSeq[uid]) { statusNode.textContent = text; statusNode.classList.toggle('not-saved', text !== 'Saved'); }
}

/** Send drafts left by a failed save (next load, or back online). Quiet: the boxes already show them. */
function resendDrafts() {
  for (const [uid, fb] of Object.entries(myDrafts())) {
    if (!state.report || !state.report.listings.some((l) => l.uid === uid)) { writeDraft(uid, null); continue; }
    saveFeedback(uid, fb, null);
  }
}

function applyTheme() {
  const t = state.data.branding && state.data.branding.theme ? state.data.branding.theme : { id: 'brand' };
  const themeId = t.id === 'caza' ? 'brand' : t.id;
  // Same header style + colors as the agent's compiler / PDF: 'brand' renders the published primary + accent pair.
  const theme = resolveTheme({ tier: 'pro', themeId, branding: state.branding, headerStyle: t.header_style || null,
    custom: themeId === 'brand' && t.primary && t.accent ? { primary: t.primary, accent: t.accent } : null });
  const pal = statusPalette(theme.colors);
  const vars = { ...theme.vars, '--brand-primary': theme.colors.primary, '--brand-accent': theme.colors.accent, '--brand-on-primary': theme.colors.onPrimary, '--brand-on-accent': theme.colors.onAccent, '--st-closed': pal.closed, '--st-subject': pal.subject };
  for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
  document.documentElement.setAttribute('data-theme', theme.id);
  document.documentElement.setAttribute('data-header', theme.headerStyle);
  return { theme, pal };
}

function render() {
  const rep = state.report;
  const { theme, pal } = applyTheme();
  const view = resolveView(rep);
  const tourAvailable = !!(rep.view_prefs.tour_mode && rep.tour && rep.tour.order.length);
  const tourMode = tourAvailable && state.showTour;
  if (state.map) { state.map.destroy(); state.map = null; }
  const seq = ++state.renderSeq;
  const phone = matches(PHONE_Q);
  const chartWidth = rep.archetype === 'market_stats' ? phoneChartWidth() : undefined;
  state.layoutKey = layoutKey(rep, tourMode);
  const toggle = tourAvailable ? el(document, 'button', { type: 'button', class: 'btn ghost small-btn viewer-toggle', 'aria-pressed': tourMode ? 'true' : 'false',
    text: tourMode ? 'Show all listings' : `Buyer tour (${rep.tour.order.length} stops)`, on: { click: () => { state.showTour = !state.showTour; render(); } } }) : null;
  const ctx = {
    mode: 'client', print: false, branding: state.branding, agentTitle: state.data.branding?.title || '', tier: 'pro', view,
    compiledDate: rep.created_at || undefined, palette: pal, statusFilter: state.filter,
    onToggleStatus: (g) => {
      const present = legendItems(rep.listings).map((x) => x.group).filter((x) => x !== 'subject');
      const shown = state.filter.size ? new Set(state.filter) : new Set(present);
      if (shown.has(g)) shown.delete(g); else shown.add(g);
      if (!shown.size) return;
      state.filter = present.every((x) => shown.has(x)) ? new Set() : shown;
      render();
    },
    tourMode, tour: rep.tour,
    tourUi: { feedback: state.feedback, onFeedback: saveFeedback, onOpenMaps: (uid) => track('maps_click', uid), brokerName: state.branding.name },
    toolbarExtra: toggle,
    // Table | Cards (client-side choice, nothing sent to the server). v2.16.7: Cards by default on phones; phones also get
    // Cards for reports without photos (compact cards). A Buyer Tour keeps its tour cards unless the client switches.
    listingView: state.listingView || (phone && !tourMode ? 'cards' : 'table'), onListingView: (v) => { state.listingView = v === 'cards' ? 'cards' : 'table'; render(); },
    cardsWithoutPhotos: phone && !tourMode,
    priceFirst: phone, // CMA table: Price beside the property on phones
    chartWidth,
    footerNote: state.expiry,
    selectedUid: state.selected,
    onRowClick: (uid) => { select(uid, false); track('listing_click', uid); },
    onRowHover: (uid) => state.map && state.map.highlight(uid),
    sharedView: true, // read-only: no remove / adjust / edit handlers; CMA hides per-comp adjustments it cannot show
  };
  // v2.16.3: one resolver for every view (Multi-Listing, Single Property, CMA, Market Stats). Market Stats has no map.
  const node = renderReportView(document, rep, ctx);
  linkContacts(node);
  clear($app).appendChild(node);
  wireTables(node);
  const slot = node.querySelector('.map-slot');
  if (slot) loadMapLibre().then((ml) => { if (seq === state.renderSeq && slot.isConnected) mountMap(slot, rep, theme, pal, view, tourMode, ml, seq); });
  for (const img of node.querySelectorAll('img.thumb, img.tour-photo, img.hero-photo, img.prop-photo')) img.addEventListener('click', () => { const uid = img.closest('[data-uid]')?.getAttribute('data-uid'); if (uid) track('photo_open', uid); });
}

/**
 * What the phone layout depends on; a change (rotation, window resize across 640 px) re-renders once.
 * Buyer Tour mode does not depend on the breakpoint (tour cards either way, no compact cards, no CMA table, no charts),
 * so it never re-renders on rotation: the "Saved" lines, the map position and an unsaved rating or note all stay put.
 */
function layoutKey(rep, tourMode = isTourMode(rep)) {
  if (tourMode) return 'tour';
  return [matches(PHONE_Q), rep.archetype === 'market_stats' ? phoneChartWidth() : ''].join('|');
}
const isTourMode = (rep) => !!(rep.view_prefs.tour_mode && rep.tour && rep.tour.order.length) && state.showTour;

/** Live map (MapLibre, or the SVG map when MapLibre or WebGL is not available) plus the background print map. */
function mountMap(slot, rep, theme, pal, view, tourMode, ml, seq) {
  const subject = rep.listings.find((l) => l.role === 'subject');
  let ls = rep.listings;
  // v2.16.6 (B14): Single Property maps only the property it shows.
  if (rep.archetype === 'single_property') ls = [singlePropertyListing(rep)].filter(Boolean);
  else if (tourMode) ls = ls.filter((l) => l.role === 'subject' || rep.tour.order.includes(l.uid));
  else if (state.filter.size) ls = ls.filter((l) => l.role === 'subject' || state.filter.has(statusGroup(l)));
  if (ml && typeof ml.setWorkerUrl === 'function') ml.setWorkerUrl('/r-assets/vendor/maplibre-gl-csp-worker.js');
  state.map = createReportMap(slot, {
    doc: document, listings: ls, accent: theme.pin, palette: pal, subjectUid: subject ? subject.uid : null,
    pinLabel: tourMode ? (l) => { const n = stopNumber(rep.tour, l.uid); return n == null ? null : String(n); } : null,
    styleUrl: MLS_CONFIG.MAP_STYLE_URL, maplibre: ml, investor: view.investor, online: navigator.onLine !== false, loadTimeoutMs: MLS_CONFIG.MAP_LOAD_TIMEOUT_MS,
    onSelect: (uid) => { select(uid, true); track('pin_click', uid); },
    onHover: () => {},
    onFallback: (a) => { state.map = a; },
    // v2.16.7: on touch screens one finger scrolls the page and two fingers move the map.
    cooperativeGestures: matches(TOUCH_Q),
  });
  foldAttribution(slot, seq);
  if (state.selected && state.map) state.map.highlight(state.selected);
  preparePrintMap(slot.closest('.map-band'), ls, {
    accent: theme.pin, palette: pal, subjectUid: subject ? subject.uid : null,
    pinLabel: tourMode ? (l) => { const n = stopNumber(rep.tour, l.uid); return n == null ? null : String(n); } : null,
    maplibre: ml, styleUrl: MLS_CONFIG.MAP_STYLE_URL, online: navigator.onLine !== false, timeoutMs: MLS_CONFIG.MAP_LOAD_TIMEOUT_MS,
  }, `${theme.id}|${tourMode ? 'tour' : 'all'}|${ls.map((l) => l.uid).join(',')}`);
  // The full-width band settles after fonts/images load → let the map re-measure and re-fit once layout is final.
  requestAnimationFrame(() => { if (state.map && state.map.resize) state.map.resize(); });
}

/**
 * Print output (Ctrl+P / window.print): the live WebGL map can't be resized to the page or waited for inside
 * 'beforeprint', so a print-size street map (MapLibre tiles captured at 2x + crisp SVG pins, mls/print-map.js) is
 * built in the background shortly after render and shown ONLY in print (report.css). Cached per listing set + theme.
 * If tiles are unavailable the live map simply prints as before.
 */
function preparePrintMap(band, ls, opts, key) {
  if (!band) return;
  const pm = state.printMap;
  clearTimeout(pm.timer);
  const attach = (node) => {
    if (!band.isConnected) return;
    band.querySelector('.print-only-map')?.remove();
    band.appendChild(el(document, 'div', { class: 'print-only-map', 'aria-hidden': 'true' }, node.cloneNode(true)));
    band.classList.add('has-print-map');
  };
  if (pm.key === key && pm.node) { attach(pm.node); return; }
  const seq = ++pm.seq;
  pm.timer = setTimeout(async () => {
    const out = await buildPrintMap(document, ls, opts).catch(() => null);
    if (seq !== pm.seq || !out || out.mode !== 'tiles' || !out.node) return;
    pm.key = key; pm.node = out.node;
    attach(out.node);
  }, 1200);
}

const LISTING_SEL = '.comp-row, .prop-card, .tour-card';

function select(uid, fromMap) {
  state.selected = state.selected === uid && !fromMap ? null : uid;
  for (const n of document.querySelectorAll(LISTING_SEL)) n.classList.toggle('selected', n.getAttribute('data-uid') === state.selected);
  for (const tr of document.querySelectorAll('.detail-row')) tr.hidden = tr.getAttribute('data-detail-for') !== state.selected;
  if (state.map) { if (state.selected && !fromMap) state.map.select(state.selected); else if (!state.selected) state.map.highlight(null); }
  // Pin click → bring its row / card into view (never the pin itself, which also carries data-uid).
  if (fromMap) document.querySelector(`:is(${LISTING_SEL})[data-uid="${CSS.escape(uid)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

async function boot() {
  state.slug = slugFromUrl();
  if (!state.slug) { message('missing'); return; }
  let res;
  try { res = await api({ action: 'view', slug: state.slug, client_key: clientKey() }); }
  catch { message('network'); return; }
  if (res.status === 410) { message('expired'); return; }
  // Server trouble (5xx) is not "not found": offer a retry instead.
  if (res.status >= 500) { message('network'); return; }
  if (res.status !== 200 || !res.body || !res.body.payload) { message('missing'); return; }
  state.data = res.body;
  const urls = res.body.assets && typeof res.body.assets === 'object' ? res.body.assets : {};
  state.report = fromSharePayload(res.body.payload, urls);
  // v2.16.7: "CSV export" is how the agent made the report, not something the client needs in the header.
  if (state.report.source && state.report.source.report_type_label === 'CSV export') state.report.source = { ...state.report.source, report_type_label: null };
  state.branding = brandingFromShare(res.body.branding, urls);
  for (const f of res.body.feedback || []) if (f && typeof f.listing_uid === 'string') state.feedback[f.listing_uid] = { choice: f.choice || null, note: typeof f.note === 'string' ? f.note : '' };
  // v2.16.6: what the client typed but could not save wins over the older saved copy.
  for (const [uid, fb] of Object.entries(myDrafts())) if (fb && typeof fb === 'object') state.feedback[uid] = { choice: fb.choice || null, note: typeof fb.note === 'string' ? fb.note : '' };
  document.title = `${state.report.title} · ${state.branding.name || 'Client report'}`;
  if (res.body.expires_at) state.expiry = `Link valid until ${new Date(res.body.expires_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}`;
  render();
  if (hasTourLink()) {
    resendDrafts();
    if (typeof globalThis.addEventListener === 'function') globalThis.addEventListener('online', resendDrafts);
    if (typeof document.addEventListener === 'function') document.addEventListener('focusin', keepNoteInView);
  }
  // Rotation or a resize across the phone width: re-render once so the default layout and chart size follow.
  // A change skipped while the client was typing is picked up when the field loses focus.
  if (typeof globalThis.addEventListener === 'function') {
    let t = null;
    const relayout = (ms) => { clearTimeout(t); t = setTimeout(() => { if (state.report && layoutKey(state.report) !== state.layoutKey && !isTyping()) render(); }, ms); };
    globalThis.addEventListener('resize', () => relayout(250));
    if (typeof document.addEventListener === 'function') document.addEventListener('focusout', () => relayout(300));
  }
}

/** Never re-render under a client typing a note (the keyboard opening resizes the window on some phones). */
const isTyping = () => !!(document.activeElement && typeof document.activeElement.matches === 'function' && document.activeElement.matches('textarea, input'));

const hasTourLink = () => !!(state.report && state.report.view_prefs.tour_mode && state.report.tour);

boot();
