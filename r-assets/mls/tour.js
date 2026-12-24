/**
 * mls/tour.js — Buyer Tour Mode ordering (V2-PLAN §2.6). PURE: no DOM, no chrome.*, no routing API.
 *
 * Tour stops: active + coming-soon listings (pending only when the broker adds them). Order: nearest neighbour from
 * `start_uid` (default: the first eligible listing) plus a 2-opt pass on haversine distance (open path). Deterministic:
 * ties break by listing index. Listings without coordinates go last, in index order. The UI labels it
 * "Suggested order"; a manual reorder sets order_source 'manual' and is kept as is.
 */

export const TOUR_STATUSES = Object.freeze(['active', 'coming_soon']);
export const MAX_TOUR_STOPS = 25;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const hasGeo = (l) => l && l.geo && isNum(l.geo.lat) && isNum(l.geo.lng);

/** Great-circle distance in km. */
export function haversineKm(a, b) {
  const R = 6371, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Total open-path length (km) of an ordered list of listings with geo. */
export function pathLength(list) {
  let t = 0;
  for (let i = 1; i < list.length; i++) t += haversineKm(list[i - 1].geo, list[i].geo);
  return t;
}

/** Every listing that could be a stop, before the 25-stop cap (index order). */
function tourCandidates(listings, include = []) {
  const inc = new Set(include || []);
  return (listings || []).filter((l) => l && l.role !== 'subject' && (TOUR_STATUSES.includes(l.status) || inc.has(l.uid)))
    .sort((a, b) => a.index - b.index);
}

/**
 * Listings eligible for the tour (active/coming soon + explicitly included extra uids, e.g. a pending), at most
 * MAX_TOUR_STOPS. v2.16.6 (plan 3.6): listings the broker included take slots first, so a pending added to a long
 * tour is never cut by the cap. The result stays in index order.
 */
export function tourEligible(listings, include = []) {
  const all = tourCandidates(listings, include);
  if (all.length <= MAX_TOUR_STOPS) return all;
  const inc = new Set(include || []);
  const picked = new Set([...all.filter((l) => inc.has(l.uid)), ...all.filter((l) => !inc.has(l.uid))].slice(0, MAX_TOUR_STOPS));
  return all.filter((l) => picked.has(l)); // index order
}

/** v2.16.6 (B11): {shown, total} stop counts, so the agent can be told when the cap left listings out. */
export function tourCapInfo(listings, include = []) {
  const total = tourCandidates(listings, include).length;
  return { shown: Math.min(total, MAX_TOUR_STOPS), total, capped: total > MAX_TOUR_STOPS };
}

/** Agent-only notice when the cap applies (plan 3.6), else ''. */
export function tourCapNotice(listings, include = []) {
  const { shown, total, capped } = tourCapInfo(listings, include);
  return capped ? `Tour shows ${shown} of ${total} active listings. Remove some to choose which.` : '';
}

/**
 * v2.16.6 (B10): an automatic title that counts listings ("Santa Ana 92707: 20 listings") counts the stops on a
 * Buyer Tour ("Santa Ana 92707: 6 stops"). A title the agent typed is kept as is. v2.16.6: the legacy auto title of
 * older saved reports ("Santa Ana 92707 — 20 listings") counts stops too.
 */
const AUTO_COUNT_TITLE = /^(.*\S)(?::|\s+—)\s+\d+\s+listings?$/;
export function tourTitle(title, stops) {
  const t = String(title == null ? '' : title);
  const m = AUTO_COUNT_TITLE.exec(t.trim());
  if (!m || !Number.isInteger(stops) || stops < 1) return t;
  return `${m[1]}: ${stops} stop${stops === 1 ? '' : 's'}`;
}

/** Nearest-neighbour + 2-opt. Returns uids. */
export function suggestOrder(listings, { startUid = null } = {}) {
  const geo = listings.filter(hasGeo);
  const noGeo = listings.filter((l) => !hasGeo(l));
  if (geo.length <= 2) return [...geo, ...noGeo].map((l) => l.uid);
  const start = geo.find((l) => l.uid === startUid) || geo[0];
  const route = [start];
  const left = geo.filter((l) => l !== start);
  while (left.length) {
    const last = route[route.length - 1];
    let bi = 0, bd = Infinity;
    left.forEach((l, i) => { const d = haversineKm(last.geo, l.geo); if (d < bd - 1e-12) { bd = d; bi = i; } });
    route.push(left.splice(bi, 1)[0]);
  }
  // 2-opt on the open path; the start stays fixed.
  let improved = true, guard = 0;
  while (improved && guard++ < 200) {
    improved = false;
    for (let i = 1; i < route.length - 1; i++) {
      for (let k = i + 1; k < route.length; k++) {
        const a = route[i - 1], b = route[i], c = route[k], d = route[k + 1];
        const before = haversineKm(a.geo, b.geo) + (d ? haversineKm(c.geo, d.geo) : 0);
        const after = haversineKm(a.geo, c.geo) + (d ? haversineKm(b.geo, d.geo) : 0);
        if (after < before - 1e-9) { route.splice(i, k - i + 1, ...route.slice(i, k + 1).reverse()); improved = true; }
      }
    }
  }
  return [...route, ...noGeo].map((l) => l.uid);
}

/**
 * Current tour for a report: keeps a manual order (dropping uids no longer eligible, appending new ones), otherwise
 * computes the suggested order.
 * @returns {{order:string[], order_source:'auto'|'manual', start_uid:string|null, include:string[]}}
 */
export function resolveTour(report) {
  const prev = report.tour || {};
  const include = Array.isArray(prev.include) ? prev.include : [];
  const eligible = tourEligible(report.listings, include);
  const ids = new Set(eligible.map((l) => l.uid));
  if (prev.order_source === 'manual' && Array.isArray(prev.order)) {
    const kept = prev.order.filter((u) => ids.has(u));
    const added = eligible.filter((l) => !kept.includes(l.uid)).map((l) => l.uid);
    return { order: [...kept, ...added], order_source: 'manual', start_uid: prev.start_uid ?? null, include };
  }
  return { order: suggestOrder(eligible, { startUid: prev.start_uid }), order_source: 'auto', start_uid: prev.start_uid ?? null, include };
}

/** Move a stop up/down (manual reorder). */
export function moveStop(tour, uid, delta) {
  const order = [...tour.order];
  const i = order.indexOf(uid);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= order.length) return tour;
  [order[i], order[j]] = [order[j], order[i]];
  return { ...tour, order, order_source: 'manual' };
}

/** Stop number (1-based) for a uid, or null. */
export function stopNumber(tour, uid) {
  const i = tour && Array.isArray(tour.order) ? tour.order.indexOf(uid) : -1;
  return i >= 0 ? i + 1 : null;
}

/** Plain Google Maps directions link (no fetch, no API key). '' when there is nothing to navigate to (B20). */
export function mapsLink(l) {
  const a = l && l.address ? l.address : {};
  const dest = hasGeo(l) ? `${l.geo.lat.toFixed(6)},${l.geo.lng.toFixed(6)}` : (a.line1 ? [a.line1, a.unit ? `#${a.unit}` : '', a.city, a.state, a.zip].filter(Boolean).join(' ') : '');
  return dest ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}` : '';
}
