/**
 * mls/print-map.js — the REAL street map for Print → PDF (report-print.html) and the share viewer's print output.
 *
 * Why: the screen map is MapLibre GL (WebGL canvas) + HTML Markers. Printing it directly loses the canvas or stretches it
 * to the screen size, and a plain canvas capture loses the pins (Markers are DOM, not WebGL). So for print we:
 *   1. lay out an OFF-SCREEN MapLibre map at the PRINT size (letter content width × a landscape band, CSS px) with
 *      pixelRatio 2 (sharp at 192 dpi), non-interactive, same style URL as the screen map;
 *   2. wait for 'load' + 'idle' (style, tiles and glyphs done) — never longer than `timeoutMs`;
 *   3. capture the canvas (preserveDrawingBuffer via canvasContextAttributes) as a PNG data URL and check it is not blank;
 *   4. return <img> (streets) + an SVG overlay with the numbered pins at their exact map.project([lng, lat]) positions,
 *      fanned out with spreadPins() exactly like the screen markers (leader line + anchor dot), keeping status colors,
 *      glyph badges, the subject ★ and Buyer Tour stop numbers. Vector pins stay crisp in the PDF.
 *   5. remove the off-screen map (frees the WebGL context).
 * Any failure (no MapLibre, no style URL, offline, no WebGL, style/tile error, timeout, blank capture) → the schematic
 * SVG map from renderStaticMap(), so printing never hangs and never shows an empty frame.
 * All text via textContent / setAttribute (no HTML strings); the attribution is the style's own text with tags stripped.
 */
import { el, svgEl } from './views/dom.js';
import { pinLook, spreadPins, webglAvailable, renderStaticMap, BAND_W } from './report-map.js';

/** Letter portrait content width: 8.5in − 2 × 0.5in side margins = 7.5in = 720 CSS px. */
export const PRINT_MAP_W = 720;
/** Landscape band height in CSS px (≈ 2.6in) — the real map without pushing the comp table off page 1. */
export const PRINT_MAP_H = 252;
export const PRINT_MAP_H_SINGLE = 232;
/** Pin diameter in print (CSS px ≈ 0.23in). Clusters fan out to keep pins ≥ PRINT_PIN + 4 px apart. */
export const PRINT_PIN = 22;
export const PRINT_PIN_GAP = PRINT_PIN + 5;
export const OSM_ATTRIBUTION = '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors';

/** Style attribution HTML → plain text ("<a …>&copy; OpenMapTiles</a>" → "© OpenMapTiles"). */
export function attributionText(style) {
  const parts = [];
  for (const src of Object.values((style && style.sources) || {})) {
    const a = src && typeof src.attribution === 'string' ? src.attribution : '';
    if (!a) continue;
    const t = a.replace(/<[^>]*>/g, ' ').replace(/&copy;/gi, '©').replace(/&amp;/gi, '&').replace(/&nbsp;/gi, ' ').replace(/&[a-z]+;/gi, ' ').replace(/\s+/g, ' ').trim();
    if (t && !parts.includes(t)) parts.push(t);
  }
  const out = parts.join(' · ');
  return out && /openstreetmap/i.test(out) ? out : OSM_ATTRIBUTION;
}

/** fitBounds padding for the print band: room for the legend pill (top-left) and the attribution (bottom-right). */
export function printPadding(w = PRINT_MAP_W, h = PRINT_MAP_H) {
  const pad = Math.max(22, Math.min(40, Math.round(Math.min(w, h) / 7)));
  return { top: pad + 16, bottom: pad + 6, left: pad + 4, right: pad + 4 };
}

/**
 * Pin overlay positions (pure): project each geocoded listing and fan out pins closer than PRINT_PIN_GAP.
 * @param {object[]} listings geocoded listings
 * @param {(lngLat:[number,number]) => {x:number,y:number}} project map.project
 * @returns {Map<string,{x:number,y:number,spread:boolean,ax?:number,ay?:number}>}
 */
export function printPinPositions(listings, project, w = PRINT_MAP_W, h = PRINT_MAP_H) {
  const pts = listings.filter((l) => l.geo).map((l) => { const p = project([l.geo.lng, l.geo.lat]); return { uid: l.uid, x: p.x, y: p.y }; });
  return relaxPins(pts, spreadPins(pts, PRINT_PIN_GAP, w, h), PRINT_PIN_GAP, w, h);
}

/**
 * Second pass after the cluster fan: neighbouring clusters (e.g. four parcels on one street next to two on the
 * corner) can still touch after fanning. Push any pair closer than `gap` apart (equal and opposite, a few dozen
 * iterations), keep pins inside the frame, and give every pin that moved a leader line back to its true location.
 * @param {Array<{uid,x,y}>} pts true projected positions
 * @param {Map} start spreadPins() output
 */
export function relaxPins(pts, start, gap = PRINT_PIN_GAP, w = PRINT_MAP_W, h = PRINT_MAP_H, iterations = 80) {
  const m = PRINT_PIN / 2 + 3;
  const P = pts.map((p) => { const s = start.get(p.uid) || p; return { uid: p.uid, ox: p.x, oy: p.y, x: s.x, y: s.y }; });
  for (let it = 0; it < iterations; it++) {
    let moved = false;
    for (let i = 0; i < P.length; i++) {
      for (let j = i + 1; j < P.length; j++) {
        let dx = P[j].x - P[i].x, dy = P[j].y - P[i].y;
        let d = Math.hypot(dx, dy);
        if (d >= gap) continue;
        if (d < 0.01) { const a = (2 * Math.PI * (i + 1)) / (P.length + 1); dx = Math.cos(a); dy = Math.sin(a); d = 1; }
        const push = (gap - d) / 2 + 0.25;
        const ux = dx / d, uy = dy / d;
        P[i].x -= ux * push; P[i].y -= uy * push; P[j].x += ux * push; P[j].y += uy * push;
        moved = true;
      }
    }
    for (const p of P) { p.x = Math.min(w - m, Math.max(m, p.x)); p.y = Math.min(h - m, Math.max(m, p.y)); }
    if (!moved) break;
  }
  const out = new Map();
  for (const p of P) {
    const spread = Math.hypot(p.x - p.ox, p.y - p.oy) > 3;
    out.set(p.uid, spread ? { x: p.x, y: p.y, spread: true, ax: p.ox, ay: p.oy } : { x: p.ox, y: p.oy, spread: false });
  }
  return out;
}

/** SVG overlay: leader lines + anchor dots for fanned pins, then the pins (status color, glyph badge, ★ / tour stop). */
export function pinOverlay(doc, listings, pos, opts, w = PRINT_MAP_W, h = PRINT_MAP_H) {
  const r = PRINT_PIN / 2;
  const svg = svgEl(doc, 'svg', { class: 'print-map-pins', viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const mapped = listings.filter((l) => l.geo && pos.get(l.uid));
  for (const l of mapped) {
    const p = pos.get(l.uid);
    if (!p.spread) continue;
    const c = pinLook(l, opts).color;
    svg.appendChild(svgEl(doc, 'line', { class: 'pin-leader', x1: p.ax.toFixed(1), y1: p.ay.toFixed(1), x2: p.x.toFixed(1), y2: p.y.toFixed(1), stroke: c, 'stroke-width': '1.5', opacity: '0.75' }));
    svg.appendChild(svgEl(doc, 'circle', { class: 'pin-anchor', cx: p.ax.toFixed(1), cy: p.ay.toFixed(1), r: '2.6', fill: c, stroke: '#FFFFFF', 'stroke-width': '1' }));
  }
  // Subject last so the ★ sits on top.
  const order = [...mapped].sort((a, b) => (pinLook(a, opts).label === '★') - (pinLook(b, opts).label === '★'));
  for (const l of order) {
    const p = pos.get(l.uid);
    const look = pinLook(l, opts);
    const approx = l.geo.quality === 'approximate';
    const g = svgEl(doc, 'g', { class: `print-pin${approx ? ' approximate' : ''}`, dataset: { uid: l.uid, group: look.group }, transform: `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})` });
    g.appendChild(svgEl(doc, 'circle', { class: 'pin-shadow', cy: '1', r: String(r + 1.5), fill: '#000000', opacity: '0.18' }));
    g.appendChild(svgEl(doc, 'circle', { r: String(r), fill: approx ? '#FFFFFF' : look.color, stroke: approx ? look.color : '#FFFFFF', 'stroke-width': '2' }));
    const label = String(look.label);
    g.appendChild(svgEl(doc, 'text', { class: 'pin-label', 'text-anchor': 'middle', 'dominant-baseline': 'central', y: '0.5', 'font-size': label.length > 2 ? '8.5' : label.length > 1 ? '10' : '11', 'font-weight': '700', fill: approx ? look.color : '#FFFFFF', text: label }));
    if (look.glyph) {
      g.appendChild(svgEl(doc, 'circle', { class: 'pin-glyph-bg', cx: String(r - 2), cy: String(-(r - 2)), r: '5.6', fill: '#FFFFFF', stroke: look.color, 'stroke-width': '1.3' }));
      g.appendChild(svgEl(doc, 'text', { class: 'pin-glyph', x: String(r - 2), y: String(-(r - 2) + 0.4), 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': '6.5', 'font-weight': '700', fill: look.color, text: look.glyph }));
    }
    svg.appendChild(g);
  }
  return svg;
}

/** The finished print figure: street image + pin overlay + attribution (+ "N not shown" caption). */
export function printMapFigure(doc, { imageUrl, listings, pos, opts, attribution, w = PRINT_MAP_W, h = PRINT_MAP_H, total = null }) {
  const frame = el(doc, 'div', { class: 'print-map-frame', style: { '--pm-ratio': `${w} / ${h}` } }, // CSS custom property only (CSP-friendly)
    el(doc, 'img', { class: 'print-map-tiles', src: imageUrl, alt: 'Street map of the comparable properties', width: String(w), height: String(h) }),
    pinOverlay(doc, listings, pos, opts, w, h),
    el(doc, 'div', { class: 'print-map-attrib', text: attribution || OSM_ATTRIBUTION }));
  const fig = el(doc, 'figure', { class: 'map-figure print-street-map', dataset: { map: 'tiles' } }, frame);
  const missing = (total ?? listings.length) - listings.filter((l) => l.geo).length;
  if (missing > 0) fig.appendChild(el(doc, 'figcaption', { class: 'map-caption', text: `${missing} listing(s) not shown on the map (no location).` }));
  return fig;
}

/** Is a captured PNG data URL more than one flat color? (blank WebGL buffer → false). Needs a 2D canvas; unknown → true. */
async function looksDrawn(doc, url) {
  try {
    const img = doc.createElement('img');
    img.src = url;
    await img.decode();
    const c = doc.createElement('canvas');
    c.width = 24; c.height = 10;
    const g = c.getContext('2d');
    if (!g) return true;
    g.drawImage(img, 0, 0, 24, 10);
    const d = g.getImageData(0, 0, 24, 10).data;
    let min = 255, max = 0;
    for (let i = 0; i < d.length; i += 4) { const v = d[i] + d[i + 1] + d[i + 2]; if (v < min) min = v; if (v > max) max = v; }
    return max - min > 12;
  } catch { return true; }
}

const fallbackMap = (doc, listings, opts, h, reason) => {
  const node = renderStaticMap(doc, listings, { ...opts, width: BAND_W, height: Math.round((BAND_W * h) / PRINT_MAP_W) });
  node.setAttribute('data-map', 'svg');
  if (reason) node.setAttribute('data-fallback', reason);
  return { node, mode: 'svg', reason };
};

/**
 * Build the print map.
 * @param {Document} doc
 * @param {object[]} listings listings to show (already filtered: tour stops / status filter)
 * @param {{maplibre?:object|null, styleUrl?:string, online?:boolean, accent?:string, palette?:object|null, subjectUid?:string|null,
 *          pinLabel?:Function|null, height?:number, width?:number, pixelRatio?:number, timeoutMs?:number, total?:number}} opts
 * @returns {Promise<{node:Element|null, mode:'tiles'|'svg'|'none', reason:string|null}>}
 */
export async function buildPrintMap(doc, listings, opts = {}) {
  const mapped = (listings || []).filter((l) => l && l.geo);
  if (!mapped.length) return { node: null, mode: 'none', reason: 'no-geo' };
  const w = opts.width || PRINT_MAP_W, h = opts.height || PRINT_MAP_H;
  const pinOpts = { accent: opts.accent || '#FF6F0C', palette: opts.palette || null, subjectUid: opts.subjectUid || null, pinLabel: opts.pinLabel || null };
  const ml = opts.maplibre;
  if (!ml || !opts.styleUrl) return fallbackMap(doc, listings, pinOpts, h, 'no-maplibre');
  if (opts.online === false) return fallbackMap(doc, listings, pinOpts, h, 'offline');
  if (!webglAvailable(doc)) return fallbackMap(doc, listings, pinOpts, h, 'webgl');

  const host = doc.createElement('div');
  host.setAttribute('class', 'print-map-host');
  host.setAttribute('aria-hidden', 'true');
  for (const [k, v] of Object.entries({ position: 'fixed', left: '-20000px', top: '0', width: `${w}px`, height: `${h}px`, overflow: 'hidden', 'pointer-events': 'none' })) host.style.setProperty(k, v);
  (doc.body || doc.documentElement).appendChild(host);
  let map = null, timer = null;
  const cleanup = () => { clearTimeout(timer); try { if (map) map.remove(); } catch { /* ignore */ } if (host.parentNode) host.parentNode.removeChild(host); };
  try {
    const lng = mapped.map((l) => l.geo.lng), lat = mapped.map((l) => l.geo.lat);
    let bounds = [[Math.min(...lng), Math.min(...lat)], [Math.max(...lng), Math.max(...lat)]];
    if (bounds[0][0] === bounds[1][0] && bounds[0][1] === bounds[1][1]) bounds = [[bounds[0][0] - 0.004, bounds[0][1] - 0.003], [bounds[1][0] + 0.004, bounds[1][1] + 0.003]];
    map = new ml.Map({
      container: host, style: opts.styleUrl, bounds, fitBoundsOptions: { padding: printPadding(w, h), maxZoom: 15.5 },
      interactive: false, attributionControl: false, fadeDuration: 0, pixelRatio: opts.pixelRatio || 2,
      canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
    });
    await new Promise((resolve, reject) => {
      let loaded = false;
      timer = setTimeout(() => reject(new Error('timeout')), opts.timeoutMs || 15000);
      map.on('error', (e) => { if (!loaded) reject(new Error((e && e.error && e.error.message) || 'map error')); });
      map.on('webglcontextlost', () => reject(new Error('webgl')));
      map.once('load', () => {
        loaded = true;
        const done = () => { if (map.loaded() && (typeof map.areTilesLoaded !== 'function' || map.areTilesLoaded())) resolve(); else map.once('idle', done); };
        map.once('idle', done);
        map.triggerRepaint();
      });
    });
    const imageUrl = map.getCanvas().toDataURL('image/png');
    if (!/^data:image\/png;base64,/.test(imageUrl) || imageUrl.length < 2000 || !(await looksDrawn(doc, imageUrl))) throw new Error('blank');
    const pos = printPinPositions(mapped, (ll) => map.project(ll), w, h);
    const attribution = attributionText(map.getStyle());
    cleanup();
    return { node: printMapFigure(doc, { imageUrl, listings: mapped, pos, opts: pinOpts, attribution, w, h, total: opts.total ?? listings.length }), mode: 'tiles', reason: null };
  } catch (e) {
    cleanup();
    return fallbackMap(doc, listings, pinOpts, h, e && /timeout|webgl|blank/.test(e.message) ? e.message : 'tiles');
  }
}
