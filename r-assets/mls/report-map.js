/**
 * mls/report-map.js — interactive comp map with numbered pins synced to the comp table (SPEC §4.4).
 *
 *  - MapLibre GL (vendored CSP build, `maplibregl` global + setWorkerUrl done by the page) when present.
 *  - Graceful offline fallback: a self-contained SVG map (no tiles, no network) with the same API —
 *    numbered pins, hover highlight, click-to-select + popup, manual "Locate" placement.
 *  - `renderStaticMap()` produces the same SVG for print/PDF (no canvas capture needed offline).
 *
 * Pins use the brand accent; approximate geocodes render hollow with an "approximate location" note.
 * All text via textContent; no HTML-string sinks; no extracted value is ever used as a URL/CSS/HTML.
 */
import { el, svgEl, clear } from './views/dom.js';
import { deriveMetrics } from './derive.js';
import { listingThumb } from './views/common.js';
import { fmtUSD, fmtPct, displayAddress, cityStateZip, statusLabel } from './format.js';
import { pinStyle } from './status-style.js';

/**
 * v2: pins are colored by status group (Active green · Pending amber · Sold theme primary · Other gray · Subject accent)
 * with a glyph badge (A / P / C / – / ★) so color is never the only signal. `opts.palette` (statusPalette()) turns this
 * on; without it every pin uses `accent` as before. `opts.pinLabel(l)` overrides the number (Buyer Tour stop numbers).
 */
export function pinLook(l, opts) {
  const subject = l.role === 'subject' || l.uid === opts.subjectUid;
  if (!opts.palette) return { color: opts.accent, glyph: null, label: subject ? '★' : String(l.index), group: null };
  const st = pinStyle(subject ? { ...l, role: 'subject' } : l, opts.palette);
  const label = subject ? '★' : (opts.pinLabel ? opts.pinLabel(l) : null) ?? String(l.index);
  return { color: st.color, glyph: subject ? null : st.glyph, label, group: st.group };
}

export const VIEW_W = 1000;
export const VIEW_H = 640;
export const PAD = 60; // px, matches fitBounds padding (SPEC §4.4)
export const PIN_R = 20; // viewBox units (≈ 22–28 px on screen)
/** Wide "band" frame for the full-width report map (print + offline fallback): about 2.4 : 1. */
export const BAND_W = 1000;
export const BAND_H = 420;
const US_BOUNDS = { minLat: 24.5, maxLat: 49.5, minLng: -125, maxLng: -66.5 };

/* ------------------------------------------------------------ projection */

/** Equirectangular projection fitted to the listings with 60 px padding; cos(lat) aspect correction. */
export function createProjector(listings, w = VIEW_W, h = VIEW_H, pad = PAD) {
  const pts = listings.filter((l) => l.geo).map((l) => l.geo);
  let b = pts.length ? {
    minLat: Math.min(...pts.map((p) => p.lat)), maxLat: Math.max(...pts.map((p) => p.lat)),
    minLng: Math.min(...pts.map((p) => p.lng)), maxLng: Math.max(...pts.map((p) => p.lng)),
  } : { ...US_BOUNDS };
  const minSpan = 0.004; // ~400 m so a single pin still has context
  if (b.maxLat - b.minLat < minSpan) { const c = (b.maxLat + b.minLat) / 2; b.minLat = c - minSpan / 2; b.maxLat = c + minSpan / 2; }
  if (b.maxLng - b.minLng < minSpan) { const c = (b.maxLng + b.minLng) / 2; b.minLng = c - minSpan / 2; b.maxLng = c + minSpan / 2; }
  const k = Math.cos((((b.minLat + b.maxLat) / 2) * Math.PI) / 180);
  const spanX = (b.maxLng - b.minLng) * k, spanY = b.maxLat - b.minLat;
  const scale = Math.min((w - 2 * pad) / spanX, (h - 2 * pad) / spanY);
  const ox = (w - spanX * scale) / 2, oy = (h - spanY * scale) / 2;
  return {
    bounds: b,
    project: (lat, lng) => ({ x: ox + (lng - b.minLng) * k * scale, y: h - (oy + (lat - b.minLat) * scale) }),
    unproject: (x, y) => ({ lng: b.minLng + (x - ox) / (k * scale), lat: b.minLat + (h - y - oy) / scale }),
  };
}

/**
 * Screen-space de-confliction: pins closer than `minDist` (e.g. neighbouring parcels on one block) are
 * fanned out around their centroid so every number stays readable/clickable. Geo values are untouched.
 * @param {Array<{uid:string,x:number,y:number}>} pts
 */
export function spreadPins(pts, minDist = PIN_R * 2.2, w = VIEW_W, h = VIEW_H) {
  const clusters = [];
  for (const p of pts) {
    const c = clusters.find((k) => Math.hypot(k.cx - p.x, k.cy - p.y) < minDist);
    if (c) { c.items.push(p); c.cx = c.items.reduce((s, q) => s + q.x, 0) / c.items.length; c.cy = c.items.reduce((s, q) => s + q.y, 0) / c.items.length; }
    else clusters.push({ cx: p.x, cy: p.y, items: [p] });
  }
  const out = new Map();
  for (const c of clusters) {
    if (c.items.length === 1) { out.set(c.items[0].uid, { x: c.items[0].x, y: c.items[0].y, spread: false }); continue; }
    const n = c.items.length;
    const R = Math.max(minDist * 0.75, (minDist * n) / (2 * Math.PI));
    c.items.forEach((p, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
      const m = PIN_R + 4; // keep fanned-out pins fully inside the frame
      out.set(p.uid, { x: Math.min(w - m, Math.max(m, c.cx + R * Math.cos(a))), y: Math.min(h - m, Math.max(m, c.cy + R * Math.sin(a))), spread: true, ax: c.cx, ay: c.cy });
    });
  }
  return out;
}

function layout(listings, proj, w = VIEW_W, h = VIEW_H) {
  const mapped = listings.filter((l) => l.geo);
  return spreadPins(mapped.map((l) => ({ uid: l.uid, ...proj.project(l.geo.lat, l.geo.lng) })), PIN_R * 2.2, w, h);
}

/* ------------------------------------------------------------ popup card */

export function popupCard(doc, l, { investor = true } = {}) {
  const d = deriveMetrics(l);
  return el(doc, 'div', { class: `map-popup-card${l.photo ? ' has-photo' : ''}`, dataset: { uid: l.uid } },
    l.photo ? listingThumb(doc, l, { cls: 'popup-photo' }) : null,
    el(doc, 'div', { class: 'popup-head' }, el(doc, 'span', { class: 'pin-badge small', text: String(l.index) }),
      el(doc, 'span', { class: `chip status-${l.status}`, text: statusLabel(l.status) })),
    el(doc, 'div', { class: 'popup-address', text: displayAddress(l.address) }),
    el(doc, 'div', { class: 'popup-city', text: cityStateZip(l.address) }),
    el(doc, 'div', { class: 'popup-stats' },
      el(doc, 'span', { text: fmtUSD(d.price_basis) }), ' · ', el(doc, 'span', { text: `${fmtUSD(d.price_per_sqft, 2)}/SqFt` }),
      investor && d.implied_cap_rate != null ? ` · Cap ${fmtPct(d.implied_cap_rate)}` : ''),
    l.geo && l.geo.quality === 'approximate' ? el(doc, 'div', { class: 'popup-note', text: 'Approximate location' }) : null);
}

/* ------------------------------------------------------------ SVG map */

function svgPin(doc, l, pt, opts) {
  const look = pinLook(l, opts);
  const accent = look.color;
  const approx = l.geo.quality === 'approximate';
  const g = svgEl(doc, 'g', { class: `pin${approx ? ' approximate' : ''}`, dataset: { uid: l.uid, group: look.group }, transform: `translate(${pt.x.toFixed(1)},${pt.y.toFixed(1)})`, role: 'button', 'aria-label': `Listing ${l.index}` });
  g.appendChild(svgEl(doc, 'circle', { r: String(PIN_R), fill: approx ? '#FFFFFF' : accent, stroke: approx ? accent : '#FFFFFF', 'stroke-width': '3' }));
  g.appendChild(svgEl(doc, 'text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': '18', 'font-weight': '700', fill: approx ? accent : '#FFFFFF', text: look.label }));
  if (look.glyph) {
    g.appendChild(svgEl(doc, 'circle', { class: 'pin-glyph-bg', cx: '15', cy: '-15', r: '9', fill: '#FFFFFF', stroke: accent, 'stroke-width': '2' }));
    g.appendChild(svgEl(doc, 'text', { class: 'pin-glyph', x: '15', y: '-15', 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': '11', 'font-weight': '700', fill: accent, text: look.glyph }));
  }
  return g;
}

function leader(doc, pos, accent) {
  return pos.spread ? svgEl(doc, 'line', { class: 'pin-leader', x1: pos.ax.toFixed(1), y1: pos.ay.toFixed(1), x2: pos.x.toFixed(1), y2: pos.y.toFixed(1), stroke: accent, 'stroke-width': '2', opacity: '0.6' }) : null;
}
function anchorDot(doc, pos, accent) {
  return pos.spread ? svgEl(doc, 'circle', { class: 'pin-anchor', cx: pos.ax.toFixed(1), cy: pos.ay.toFixed(1), r: '4', fill: accent }) : null;
}

function svgBase(doc, cls, w = VIEW_W, h = VIEW_H) {
  const svg = svgEl(doc, 'svg', { class: cls, viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': 'Comparable listings map' });
  svg.appendChild(svgEl(doc, 'rect', { class: 'map-bg', x: '0', y: '0', width: String(w), height: String(h), fill: '#EEF1F3' }));
  for (let i = 1; i * 80 < w; i++) svg.appendChild(svgEl(doc, 'line', { class: 'map-grid', x1: String(i * 80), y1: '0', x2: String(i * 80), y2: String(h), stroke: '#E0E5EA', 'stroke-width': '1' }));
  for (let j = 1; j * 80 < h; j++) svg.appendChild(svgEl(doc, 'line', { class: 'map-grid', x1: '0', y1: String(j * 80), x2: String(w), y2: String(j * 80), stroke: '#E0E5EA', 'stroke-width': '1' }));
  return svg;
}

/** Static SVG map for print/PDF. `palette` (statusPalette) → status-colored pins with glyphs. */
export function renderStaticMap(doc, listings, { accent = '#FF6F0C', subjectUid = null, palette = null, pinLabel = null, width = VIEW_W, height = VIEW_H } = {}) {
  const pinOpts = { accent, subjectUid, palette, pinLabel };
  const svg = svgBase(doc, 'static-map', width, height);
  const proj = createProjector(listings, width, height);
  const mapped = listings.filter((l) => l.geo);
  const pos = layout(mapped, proj, width, height);
  for (const l of mapped) { const lp = pos.get(l.uid); const ln = leader(doc, lp, accent); if (ln) svg.appendChild(ln); const ad = anchorDot(doc, lp, accent); if (ad) svg.appendChild(ad); }
  for (const l of mapped) svg.appendChild(svgPin(doc, l, pos.get(l.uid), pinOpts));
  const wrap = el(doc, 'figure', { class: `map-figure${width / height > 2 ? ' band' : ''}` }, svg);
  if (mapped.length < listings.length) wrap.appendChild(el(doc, 'figcaption', { class: 'map-caption', text: `${listings.length - mapped.length} listing(s) not shown on the map (no location).` }));
  wrap.appendChild(el(doc, 'figcaption', { class: 'map-caption small', text: 'Schematic map: pin positions to scale, basemap omitted.' }));
  return wrap;
}

function createSvgMap(container, opts) {
  const doc = opts.doc;
  let listings = opts.listings;
  let selected = null, locating = null;
  const root = el(doc, 'div', { class: 'report-map svg-map', dataset: opts.fallbackReason ? { fallback: opts.fallbackReason } : null });
  const status = el(doc, 'div', { class: 'map-status', text: opts.statusText || 'Offline map (tiles unavailable). Pins and sync still work.' });
  const popup = el(doc, 'div', { class: 'map-popup', hidden: true });
  let svg, proj, pos;
  let W = VIEW_W, H = VIEW_H;
  const pins = new Map();

  /** Fit the viewBox to the container's aspect (full-width band) so the map fills it without letterboxing. */
  function measure() {
    const r = root.getBoundingClientRect ? root.getBoundingClientRect() : null;
    if (r && r.width > 40 && r.height > 40) { H = VIEW_H; W = Math.max(VIEW_H, Math.round((H * r.width) / r.height)); }
    else if (opts.band) { W = BAND_W; H = BAND_H; }
  }

  function draw() {
    if (svg) root.removeChild(svg);
    measure();
    svg = svgBase(doc, 'interactive-map', W, H);
    proj = createProjector(listings, W, H);
    pins.clear();
    pos = layout(listings, proj, W, H);
    for (const l of listings.filter((x) => x.geo)) { const lp = pos.get(l.uid); const ln = leader(doc, lp, opts.accent); if (ln) svg.appendChild(ln); const ad = anchorDot(doc, lp, opts.accent); if (ad) svg.appendChild(ad); }
    for (const l of listings.filter((x) => x.geo)) {
      const g = svgPin(doc, l, pos.get(l.uid), opts);
      g.addEventListener('click', (e) => { e.stopPropagation?.(); api.select(l.uid, { fromMap: true }); });
      g.addEventListener('mouseenter', () => opts.onHover && opts.onHover(l.uid));
      g.addEventListener('mouseleave', () => opts.onHover && opts.onHover(null));
      pins.set(l.uid, g);
      svg.appendChild(g);
    }
    svg.addEventListener('click', (e) => {
      if (!locating) return;
      const r = svg.getBoundingClientRect();
      const x = ((e.clientX - r.left) / (r.width || W)) * W;
      const y = ((e.clientY - r.top) / (r.height || H)) * H;
      const ll = proj.unproject(x, y);
      const uid = locating;
      locating = null;
      root.setAttribute('data-locating', '');
      status.textContent = 'Pin placed manually.';
      opts.onLocate && opts.onLocate(uid, { lat: ll.lat, lng: ll.lng });
    });
    root.insertBefore(svg, popup);
    if (selected) api.highlight(selected);
  }

  root.appendChild(status);
  root.appendChild(popup);
  container.appendChild(root);
  // Redraw when the band changes shape (window resize / rotate) so pins keep filling the frame.
  let lastKey = '';
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const r = root.getBoundingClientRect();
    const key = `${Math.round(r.width)}x${Math.round(r.height)}`;
    if (key !== lastKey && r.width > 40) { lastKey = key; draw(); }
  }) : null;

  const api = {
    mode: 'svg',
    get pinCount() { return pins.size; },
    pinElement: (uid) => pins.get(uid) || null,
    highlight(uid) {
      for (const [k, g] of pins) g.setAttribute('class', `pin${k === uid ? ' highlighted' : ''}${k === selected ? ' selected' : ''}${listings.find((l) => l.uid === k)?.geo?.quality === 'approximate' ? ' approximate' : ''}`);
    },
    select(uid, { fromMap = false } = {}) {
      selected = uid;
      api.highlight(uid);
      const l = listings.find((x) => x.uid === uid);
      clear(popup);
      if (l && l.geo) {
        const pt = pos.get(l.uid) || proj.project(l.geo.lat, l.geo.lng);
        popup.appendChild(popupCard(doc, l, { investor: opts.investor !== false }));
        popup.style.setProperty('left', `${((pt.x / W) * 100).toFixed(2)}%`);
        popup.style.setProperty('top', `${((pt.y / H) * 100).toFixed(2)}%`);
        popup.removeAttribute('hidden');
      } else popup.setAttribute('hidden', '');
      if (fromMap && opts.onSelect) opts.onSelect(uid);
    },
    startLocate(uid) {
      locating = uid;
      root.setAttribute('data-locating', uid);
      status.textContent = 'Click on the map to place this listing’s pin.';
    },
    update(next) { listings = next; draw(); },
    resize() { draw(); },
    destroy() { if (ro) ro.disconnect(); if (root.parentNode) root.parentNode.removeChild(root); },
  };
  draw();
  if (ro) ro.observe(root);
  return api;
}

/* ------------------------------------------------------------ MapLibre */

export const FALLBACK_TEXT = {
  offline: 'Offline map (you appear to be offline). Pins and sync still work.',
  webgl: 'Simple map (this browser can’t draw the street map). Pins and sync still work.',
  tiles: 'Offline map (map tiles unavailable). Pins and sync still work.',
  timeout: 'Offline map (map tiles took too long). Pins and sync still work.',
  error: 'Offline map (tiles unavailable). Pins and sync still work.',
};

export const NO_LOCATION_TEXT = 'No map locations yet for these listings.';

/** WebGL probe (MapLibre needs WebGL 1 or 2). */
export function webglAvailable(doc) {
  try {
    const c = doc.createElement('canvas');
    return !!(c.getContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch { return false; }
}

function createMapLibreMap(container, opts) {
  const ml = opts.maplibre;
  const doc = opts.doc;
  const root = el(doc, 'div', { class: 'report-map maplibre-map', dataset: { state: 'loading' } });
  container.appendChild(root);
  let listings = opts.listings;
  const markers = new Map();
  let selected = null;
  const proj = createProjector(listings);
  const b = proj.bounds;
  let map;
  try {
    map = new ml.Map({
      container: root, style: opts.styleUrl,
      bounds: [[b.minLng, b.minLat], [b.maxLng, b.maxLat]], fitBoundsOptions: { padding: PAD, maxZoom: 16 },
      // MapLibre ≥ 5: WebGL context options moved under canvasContextAttributes (preserveDrawingBuffer for capture()).
      canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
      // v2.16.7: cooperativeGestures is a viewer opt-in on touch screens (one finger scrolls the page); false everywhere else.
      attributionControl: { compact: true }, cooperativeGestures: opts.cooperativeGestures === true, dragRotate: false, pitchWithRotate: false,
    });
  } catch (e) {
    if (root.parentNode) root.parentNode.removeChild(root); // WebGL init failed → caller falls back to SVG
    throw e;
  }
  let failed = false, loaded = false, tiles = false;
  const degrade = (reason) => {
    // Style/tiles unreachable, too slow, or the GL context died → the SVG map (keeps pins, sync, popups, Locate).
    if (failed || !opts.fallbackOnError) return;
    failed = true;
    clearTimeout(timer);
    if (ro) ro.disconnect();
    try { map.remove(); } catch { /* ignore */ }
    if (root.parentNode) root.parentNode.removeChild(root);
    const svg = createSvgMap(container, { ...opts, statusText: FALLBACK_TEXT[reason] || FALLBACK_TEXT.error, fallbackReason: reason });
    if (selected) svg.select(selected);
    opts.onFallback && opts.onFallback(svg);
  };
  const timer = setTimeout(() => { if (!loaded || !tiles) degrade('timeout'); }, opts.loadTimeoutMs || 15000);
  map.on('error', () => { if (!tiles) degrade(loaded ? 'tiles' : 'error'); }); // errors after tiles render are tolerated
  map.on('sourcedata', (e) => {
    if (e && e.tile && !tiles) { tiles = true; root.setAttribute('data-tiles', '1'); if (loaded) clearTimeout(timer); }
  });
  /** Re-fit the pins after the container settles (full-width band: layout can change after the map is created). */
  const fit = (animate = false) => {
    const pts = listings.filter((x) => x.geo);
    if (!pts.length) return;
    const lng = pts.map((x) => x.geo.lng), lat = pts.map((x) => x.geo.lat);
    const r = root.getBoundingClientRect();
    const pad = Math.max(24, Math.min(PAD, Math.round(Math.min(r.width, r.height) / 5)));
    // extra room top (legend pill) and bottom (attribution), so edge pins and fanned clusters stay clear of the overlays
    const padding = { top: pad + 22, bottom: pad + 18, left: pad, right: pad };
    try { map.fitBounds([[Math.min(...lng), Math.min(...lat)], [Math.max(...lng), Math.max(...lat)]], { padding, maxZoom: 15.5, animate }); } catch { /* ignore */ }
  };
  let lastSize = '';
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const r = root.getBoundingClientRect();
    const key = `${Math.round(r.width)}x${Math.round(r.height)}`;
    if (key === lastSize || r.width < 40) return;
    lastSize = key;
    try { map.resize(); } catch { /* ignore */ }
    if (!selected) fit(false);
  }) : null;
  if (ro) ro.observe(root);
  map.on('load', () => { loaded = true; root.setAttribute('data-state', 'loaded'); if (tiles) clearTimeout(timer); map.resize(); fit(false); draw(); });
  map.on('webglcontextlost', () => degrade('webgl'));

  function pinEl(l) {
    const look = pinLook(l, opts);
    const node = el(doc, 'div', { class: `ml-pin${l.geo.quality === 'approximate' ? ' approximate' : ''}${look.group ? ` group-${look.group}` : ''}`, dataset: { uid: l.uid, group: look.group }, style: { '--pin': look.color }, text: look.label });
    if (look.glyph) node.appendChild(el(doc, 'span', { class: 'ml-pin-glyph', 'aria-hidden': 'true', text: look.glyph }));
    node.addEventListener('click', (e) => { e.stopPropagation(); api.select(l.uid, { fromMap: true }); });
    node.addEventListener('mouseenter', () => opts.onHover && opts.onHover(l.uid));
    node.addEventListener('mouseleave', () => opts.onHover && opts.onHover(null));
    return node;
  }
  function draw() {
    for (const m of markers.values()) m.remove();
    markers.clear();
    for (const l of listings.filter((x) => x.geo)) {
      const m = new ml.Marker({ element: pinEl(l) }).setLngLat([l.geo.lng, l.geo.lat])
        .setPopup(new ml.Popup({ offset: 18, closeButton: true, maxWidth: '260px' }).setDOMContent(popupCard(doc, l, { investor: opts.investor !== false }))).addTo(map);
      markers.set(l.uid, m);
    }
    if (selected) api.highlight(selected);
    fan();
  }
  /** Fan out markers that would overlap at the current zoom (same block / adjacent parcels), like the SVG map does. */
  function fan() {
    const pts = [];
    for (const [uid, m] of markers) { const ll = m.getLngLat(); const p = map.project(ll); pts.push({ uid, x: p.x, y: p.y }); }
    if (!pts.length) return;
    const c = map.getContainer();
    const pos = spreadPins(pts, 32, c.clientWidth || VIEW_W, c.clientHeight || VIEW_H);
    for (const p of pts) { const q = pos.get(p.uid); const m = markers.get(p.uid); if (q && m) m.setOffset(q.spread ? [q.x - p.x, q.y - p.y] : [0, 0]); }
  }
  map.on('zoomend', () => { if (loaded) fan(); });
  const api = {
    mode: 'maplibre', map,
    get pinCount() { return markers.size; },
    pinElement: (uid) => markers.get(uid)?.getElement() || null,
    highlight(uid) { for (const [k, m] of markers) { const e = m.getElement(); e.classList.toggle('highlighted', k === uid); e.classList.toggle('selected', k === selected); } },
    select(uid, { fromMap = false } = {}) {
      selected = uid; api.highlight(uid);
      const m = markers.get(uid);
      if (m) {
        map.flyTo({ center: m.getLngLat(), zoom: Math.max(map.getZoom(), 15) });
        for (const [k, mm] of markers) { const p = mm.getPopup(); if (k !== uid && p && p.isOpen()) mm.togglePopup(); }
        if (!m.getPopup().isOpen()) m.togglePopup();
      }
      if (fromMap && opts.onSelect) opts.onSelect(uid);
    },
    startLocate(uid) {
      const c = map.getCenter();
      const m = new ml.Marker({ draggable: true, color: opts.accent }).setLngLat(c).addTo(map);
      m.on('dragend', () => { const ll = m.getLngLat(); m.remove(); opts.onLocate && opts.onLocate(uid, { lat: ll.lat, lng: ll.lng }); });
    },
    update(next) { listings = next; if (loaded) { draw(); fit(true); } },
    resize() { try { map.resize(); } catch { /* ignore */ } fit(false); },
    /** PNG of the map canvas for the PDF (requires preserveDrawingBuffer). */
    async capture() {
      await new Promise((r) => (map.loaded() ? r() : map.once('idle', r)));
      return map.getCanvas().toDataURL('image/png');
    },
    destroy() { clearTimeout(timer); failed = true; if (ro) ro.disconnect(); try { map.remove(); } catch { /* ignore */ } if (root.parentNode) root.parentNode.removeChild(root); },
  };
  return api;
}

/**
 * Create the comp map. MapLibre with real tiles when the library, a style URL, a network and WebGL are all present;
 * otherwise (or when the style/tiles fail, time out or the GL context is lost) the offline SVG map with the same API.
 * @param {HTMLElement} container
 * @param {{ doc:Document, listings:object[], accent:string, subjectUid?:string, styleUrl?:string, maplibre?:object|null,
 *           online?:boolean, loadTimeoutMs?:number, cooperativeGestures?:boolean (v2.16.7, default false: one finger scrolls the page, two move the map),
 *           onSelect?:(uid)=>void, onHover?:(uid|null)=>void, onLocate?:(uid,{lat,lng})=>void, onFallback?:(api)=>void }} opts
 */
export function createReportMap(container, opts) {
  const o = { accent: '#FF6F0C', fallbackOnError: true, ...opts };
  // v2.16.4: no located listing → the simple map with a plain note, never a zoomed-out continent.
  if (!(o.listings || []).some((l) => l && l.geo)) return createSvgMap(container, { ...o, statusText: NO_LOCATION_TEXT, fallbackReason: 'nogeo' });
  if (o.maplibre && o.styleUrl) {
    let reason = null;
    if (o.online === false) reason = 'offline';
    else if (!webglAvailable(o.doc)) reason = 'webgl';
    if (!reason) {
      try { return createMapLibreMap(container, o); } catch { reason = 'webgl'; }
    }
    return createSvgMap(container, { ...o, statusText: FALLBACK_TEXT[reason], fallbackReason: reason });
  }
  return createSvgMap(container, o);
}
