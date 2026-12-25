/**
 * mls/views/multi-listing.js — multi-listing archetype (SPEC §4.1): editorial masthead · Agent Notes (only when filled in) · KPI strip ·
 * listings section (status filter + Table | Cards toggle, full-width map band, sortable comp table with a detail drawer per
 * row, or luxury property cards) · single footer · optional one-page-per-property appendix.
 * Shared by compiler (screen) and report-print (PDF). DOM-safe: no HTML-string sinks.
 */
import { el } from './dom.js';
import { brandHeader, brandFooter, listingCard, statusChip, agentOnlyBlock, listingThumb, removeButton, removedPill } from './common.js';
import { deriveMetrics, marketSummary, hoaMonthly, leasedNote, isLeased } from '../derive.js';
import { fmtUSD, fmtNum, fmtPct, fmtRatio, fmtBaths, displayAddress, cityStateZip } from '../format.js';
import { fmtShortUSD } from '../market-stats.js';
import { resolveView } from '../property-mode.js';
import { filterByGroups, legendItems } from '../status-style.js';
import { statusLegend } from './legend.js';
import { cmaBlock, addSubjectCard } from './cma.js';
import { commentaryBlock } from './commentary.js';
import { tourCards, feedbackControls } from './tour.js';
import { stopNumber } from '../tour.js';

/** Number of distinct legend groups among these listings (0 without a palette). */
const legendGroups = (ls, palette) => (palette ? new Set(legendItems(ls, palette).map((x) => x.group)).size : 0);

const bedsBaths = (l) => (l.beds == null && l.baths_total == null ? null : `${l.beds ?? '—'} / ${l.baths_total ?? '—'}`);

/**
 * Multifamily layout (unchanged from Phase 1) — `investor` columns are hidden when Investor Mode is OFF.
 * `income` columns additionally need NOI/GSI data on at least one listing.
 */
export const TABLE_COLUMNS = [
  { key: 'index', label: '#', get: (l) => l.index, fmt: (v) => String(v) },
  { key: 'address', label: 'Address', get: (l) => displayAddress(l.address), fmt: (v) => v, path: 'address.line1' },
  { key: 'status', label: 'Status', get: (l) => l.status },
  { key: 'units', label: 'Units', get: (l, d) => d.units, fmt: (v) => fmtNum(v), investor: true },
  { key: 'sqft', label: 'SqFt', get: (l) => l.sqft, fmt: (v) => fmtNum(v), path: 'sqft', editable: 'number' },
  { key: 'price', label: 'Price', get: (l, d) => d.price_basis, fmt: (v) => fmtUSD(v), path: 'prices.close', editable: 'number' },
  { key: 'ppsf', label: '$/SqFt', get: (l, d) => d.price_per_sqft, fmt: (v) => fmtUSD(v, 2), path: 'prices.printed_price_per_sqft' },
  { key: 'ppu', label: '$/Unit', get: (l, d) => d.price_per_unit, fmt: (v) => fmtUSD(v), investor: true },
  { key: 'sl', label: 'Sale/List', get: (l, d) => d.sale_to_list, fmt: (v) => fmtPct(v, 1) },
  { key: 'dom', label: 'DOM', get: (l) => l.dom, fmt: (v) => fmtNum(v), path: 'dom', editable: 'number' },
  { key: 'cap', label: 'Cap', get: (l, d) => d.implied_cap_rate, fmt: (v) => fmtPct(v), income: true, investor: true, path: 'income.noi' },
  { key: 'grm', label: 'GRM', get: (l, d) => d.implied_grm, fmt: (v) => fmtRatio(v), income: true, investor: true, path: 'income.gsi' },
];

/** SFR / condo columns (Investor Mode OFF). */
export const SFR_COLUMNS = [
  TABLE_COLUMNS[0], TABLE_COLUMNS[1], TABLE_COLUMNS[2],
  { key: 'bedsbaths', label: 'Bd / Ba', get: (l) => bedsBaths(l), fmt: (v) => v ?? '—' },
  TABLE_COLUMNS[4],
  { key: 'lot', label: 'Lot SqFt', get: (l) => l.lot_sqft, fmt: (v) => fmtNum(v), path: 'lot_sqft', editable: 'number' },
  { key: 'year', label: 'Built', get: (l) => l.year_built, fmt: (v) => (v == null ? '—' : String(v)), path: 'year_built' },
  TABLE_COLUMNS[5], TABLE_COLUMNS[6], TABLE_COLUMNS[8], TABLE_COLUMNS[9],
  { key: 'hoa', label: 'HOA / mo', get: (l) => hoaMonthly(l), fmt: (v) => fmtUSD(v), optional: 'hoa' },
];

/** Extra investor columns appended to the SFR layout when Investor Mode is ON (shown where data exists). */
export const SFR_INVESTOR_COLUMNS = [
  { ...TABLE_COLUMNS[3], optional: 'units' },
  { ...TABLE_COLUMNS[7], optional: 'units' },
  { key: 'rent', label: 'Rent / mo', get: (l, d) => d.actual_monthly_rent, fmt: (v) => fmtUSD(v), investor: true, optional: 'rent' },
  TABLE_COLUMNS[10], TABLE_COLUMNS[11],
];

const ALL_COLUMNS = [...TABLE_COLUMNS, ...SFR_COLUMNS, ...SFR_INVESTOR_COLUMNS];

/**
 * Columns for a view. Multifamily + Investor ON = the Phase 1 layout exactly.
 * @param {object[]} listings
 * @param {{propertyMode:'multifamily'|'sfr', investor:boolean}} view
 */
export function columnsFor(listings, view = { propertyMode: 'multifamily', investor: true }) {
  const income = listings.some((l) => l.income && (l.income.noi != null || l.income.gsi != null));
  const has = {
    hoa: listings.some((l) => hoaMonthly(l) != null),
    units: listings.some((l) => deriveMetrics(l).units != null),
    rent: listings.some((l) => deriveMetrics(l).actual_monthly_rent != null),
  };
  // Investor OFF → SFR layout (no Units, $/Unit, Cap, GRM, rent) whatever the property mode.
  const cols = !view.investor ? SFR_COLUMNS
    : view.propertyMode === 'multifamily' ? TABLE_COLUMNS : [...SFR_COLUMNS, ...SFR_INVESTOR_COLUMNS];
  return cols.filter((c) => (!c.income || income) && (!c.optional || has[c.optional]));
}

/** "4 stops · Suggested order" / "· Order set by your agent" (the same wording as the tour list). */
export const tourSubLine = (n, orderSource) => `${n} stop${n === 1 ? '' : 's'} · ${orderSource === 'manual' ? 'Order set by your agent' : 'Suggested order'}`;

/**
 * KPI strip. opts.tour (v2.16.4): Buyer Tour tiles describe the stops only, all active homes, so sale/list, average
 * price and year built are left out: Stops · Median price · Price range · Median $/SqFt · Median DOM.
 */
export function kpiBar(doc, listings, view = { propertyMode: 'multifamily', investor: true }, opts = {}) {
  const s = marketSummary(listings);
  let tiles;
  if (opts.tour) {
    const range = s.min_price == null ? '—' : s.min_price === s.max_price ? fmtShortUSD(s.min_price) : `${fmtShortUSD(s.min_price)} to ${fmtShortUSD(s.max_price)}`;
    tiles = [
      ['Stops', String(s.count)], ['Median price', fmtUSD(s.median_price)], ['Price range', range],
      ['Median $/SqFt', fmtUSD(s.median_ppsf, 2)], ['Median DOM', fmtNum(s.median_dom, s.median_dom % 1 ? 1 : 0)],
    ];
  } else if (view.propertyMode === 'multifamily' && view.investor) {
    tiles = [
      ['Listings', String(s.count)], ['Median price', fmtUSD(s.median_price)], ['Average price', fmtUSD(s.avg_price)],
      ['Median $/SqFt', fmtUSD(s.median_ppsf, 2)], ['Median DOM', fmtNum(s.median_dom, s.median_dom % 1 ? 1 : 0)],
    ];
    if (s.median_cap != null) tiles.push(['Median cap rate', fmtPct(s.median_cap)]);
  } else {
    tiles = [
      ['Listings', String(s.count)], ['Median price', fmtUSD(s.median_price)], ['Average price', fmtUSD(s.avg_price)],
      ['Median $/SqFt', fmtUSD(s.median_ppsf, 2)], ['Median sale/list', fmtPct(s.median_sale_to_list, 1)],
      ['Median DOM', fmtNum(s.median_dom, s.median_dom % 1 ? 1 : 0)],
      s.avg_year_built != null ? ['Avg year built', String(Math.round(s.avg_year_built))] : ['Median lot SqFt', fmtNum(s.median_lot)],
    ];
    if (view.investor) {
      if (s.median_cap != null) tiles.push(['Median cap rate', fmtPct(s.median_cap)]);
      if (s.median_grm != null) tiles.push(['Median GRM', fmtRatio(s.median_grm)]);
    }
  }
  const PRIMARY = new Set(['Median price', 'Median $/SqFt']);
  return el(doc, 'section', { class: `kpi-bar kpi-${view.propertyMode}${view.investor ? ' kpi-investor' : ''}${opts.tour ? ' kpi-tour' : ''}`, dataset: { count: String(tiles.length) }, 'aria-label': 'Market summary' },
    tiles.map(([k, v]) => el(doc, 'div', { class: `kpi${PRIMARY.has(k) ? ' primary' : ''}${v === '—' ? ' empty' : ''}` },
      el(doc, 'div', { class: 'kpi-label', text: k }), el(doc, 'div', { class: 'kpi-value', text: v }))));
}

export function sortListings(listings, sort) {
  if (!sort || !sort.key) return [...listings];
  const col = ALL_COLUMNS.find((c) => c.key === sort.key);
  if (!col) return [...listings];
  const dir = sort.dir === 'desc' ? -1 : 1;
  return [...listings].sort((a, b) => {
    const va = col.get(a, deriveMetrics(a)), vb = col.get(b, deriveMetrics(b));
    if (va == null && vb == null) return 0; if (va == null) return 1; if (vb == null) return -1;
    return (typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb))) * dir;
  });
}

/**
 * Comp table. Rows carry data-uid (map sync), verify underline on flagged cells, edited dot.
 * @param {object} ctx {mode, sort, print, selectedUid, onSort, onRowClick, onRowHover, onEdit}
 */
export function compTable(doc, listings, ctx) {
  const view = ctx.view || resolveView({ listings });
  const cols = columnsFor(listings, view);
  const photos = listings.some((l) => l.photo);
  const sorted = sortListings(listings, ctx.sort);
  const rm = !ctx.print && typeof ctx.onRemove === 'function'; // v2.16.3: ghost × per row (screen only)
  const thead = el(doc, 'thead', {}, el(doc, 'tr', {}, cols.map((c) => el(doc, 'th', {
    scope: 'col', dataset: { sort: c.key }, class: [`col-${c.key}`, ctx.sort?.key === c.key ? `sorted ${ctx.sort.dir || 'asc'}` : ''].filter(Boolean).join(' '),
    on: ctx.onSort ? { click: () => ctx.onSort(c.key) } : null, text: c.label,
  })), rm ? el(doc, 'th', { scope: 'col', class: 'col-rm', 'aria-label': 'Remove' }) : null));
  const tbody = el(doc, 'tbody', {});
  for (const l of sorted) {
    const d = deriveMetrics(l);
    const tr = el(doc, 'tr', {
      class: ['comp-row', ctx.selectedUid === l.uid ? 'selected' : ''].filter(Boolean).join(' '), dataset: { uid: l.uid }, tabindex: ctx.print ? null : '0',
      on: ctx.print ? null : {
        click: () => ctx.onRowClick && ctx.onRowClick(l.uid),
        mouseenter: () => ctx.onRowHover && ctx.onRowHover(l.uid),
        mouseleave: () => ctx.onRowHover && ctx.onRowHover(null),
      },
    });
    for (const c of cols) {
      const v = c.get(l, d);
      // Verify marks are an agent aid: on screen a subtle dotted underline; in Agent print a small superscript * (+ footnote);
      // never on a client PDF.
      const flagged = !(ctx.print && ctx.mode !== 'agent') && c.path && (l.flags || []).some((f) => f.severity === 'verify' && (f.field_path === c.path || f.field_path.startsWith(c.path)));
      const edited = c.path && (l.edited_fields || []).includes(c.path);
      const td = el(doc, 'td', { class: [`col-${c.key}`, flagged ? 'verify' : '', edited ? 'edited' : ''].filter(Boolean).join(' '), dataset: c.editable && !ctx.print ? { edit: c.path, kind: c.editable } : null });
      if (c.key === 'status') td.appendChild(statusChip(doc, v));
      else if (c.key === 'address') {
        const box = photos ? el(doc, 'div', { class: 'addr-text' }) : td;
        box.appendChild(el(doc, 'div', { class: 'addr', text: v || '(no address)' }));
        box.appendChild(el(doc, 'div', { class: 'addr-sub', text: cityStateZip(l.address) }));
        if (!ctx.print && ctx.sameMlsUids && ctx.sameMlsUids.has(l.uid)) box.appendChild(el(doc, 'span', { class: 'dup-chip', title: 'Same MLS number, different address. Review it in the notice above.', text: 'Same MLS #' }));
        else if (!ctx.print && ctx.dupUids && ctx.dupUids.has(l.uid)) box.appendChild(el(doc, 'span', { class: 'dup-chip', title: 'Possible duplicate: same address as another listing with a different MLS number. Review it in the notice above.', text: 'Duplicate?' }));
        // "Locate" is a broker action: only offered where a handler exists (compiler), never in the client share viewer.
        if (!l.geo && !ctx.print && ctx.onLocate) box.appendChild(el(doc, 'button', { type: 'button', class: 'locate-btn', dataset: { locate: l.uid }, text: 'Locate', on: { click: (e) => { e.stopPropagation?.(); ctx.onLocate(l.uid); } } }));
        if (photos) td.appendChild(el(doc, 'div', { class: 'addr-wrap' }, listingThumb(doc, l, { cls: 'thumb' }), box));
      } else td.textContent = c.fmt ? c.fmt(v) : String(v ?? '—');
      tr.appendChild(td);
    }
    if (rm) tr.appendChild(el(doc, 'td', { class: 'col-rm' }, removeButton(doc, l, ctx)));
    tbody.appendChild(tr);
    if (!ctx.print) {
      // Detail drawer row (opened by selecting the row)
      const drawer = el(doc, 'tr', { class: 'detail-row', dataset: { detailFor: l.uid }, hidden: ctx.selectedUid !== l.uid },
        el(doc, 'td', { colspan: String(cols.length + (rm ? 1 : 0)) }, listingCard(doc, l, { ...ctx, showFlags: true })));
      tbody.appendChild(drawer);
    } else if (ctx.mode === 'agent' && l.agent_only) {
      // In print, agent-only blocks follow their row inside the table (red block, Agent Mode only)
      const blk = agentOnlyBlock(doc, l, ctx);
      if (blk) tbody.appendChild(el(doc, 'tr', { class: 'agent-only-row' }, el(doc, 'td', { colspan: String(cols.length) }, blk)));
    }
  }
  return el(doc, 'table', { class: 'comp-table' }, thead, tbody);
}

/**
 * v2 report blocks shared by every view: Agent Notes (top), Subject + Suggested Value Range, status legend.
 * All are opt-in through ctx (absent → nothing rendered, so v1 output is unchanged).
 *   ctx.take      → commentaryBlock ctx (compiler: compact notes editor; screen/print/viewer: read-only, not rendered when blank)
 *   ctx.cmaUi     → cmaBlock ctx (compiler: comp picker, manual range, edit/remove subject; onAddSubject → add card)
 *   ctx.palette   → statusPalette(); turns on the legend (+ filter chips when ctx.onToggleStatus is set)
 *   ctx.statusFilter (Set of groups shown; empty = all), ctx.tourMode + ctx.tour (+ ctx.tourUi) → Buyer Tour cards
 */
export function v2Blocks(doc, report, ctx) {
  const hasSubject = report.listings.some((l) => l.role === 'subject');
  return {
    take: commentaryBlock(doc, report, { print: ctx.print, brokerName: ctx.branding && ctx.branding.name, ...(ctx.take || {}) }),
    cma: hasSubject && report.cma ? cmaBlock(doc, report, { print: ctx.print, ...(ctx.cmaUi || {}) })
      : !ctx.print && ctx.cmaUi && ctx.cmaUi.onAddSubject ? addSubjectCard(doc, ctx.cmaUi) : null,
  };
}

/** Four spec chips per card: investor multifamily → units · $/unit · cap · SqFt; otherwise bd · ba · SqFt · $/SqFt. */
const cardSpecs = (l, d, view) => {
  const out = [];
  if (view.investor && view.propertyMode === 'multifamily') {
    if (d.units != null) out.push(`${fmtNum(d.units)} units`);
    if (d.price_per_unit != null) out.push(`${fmtUSD(d.price_per_unit)} / unit`);
    if (d.implied_cap_rate != null) out.push(`Cap ${fmtPct(d.implied_cap_rate)}`);
    else if (d.implied_grm != null) out.push(`GRM ${fmtRatio(d.implied_grm)}`);
    if (l.sqft != null) out.push(`${fmtNum(l.sqft)} SqFt`);
    return out;
  }
  if (l.beds != null) out.push(`${fmtNum(l.beds)} bd`);
  if (l.baths_total != null) out.push(`${fmtBaths(l.baths_total)} ba`);
  if (l.sqft != null) out.push(`${fmtNum(l.sqft)} SqFt`);
  if (d.price_per_sqft != null) out.push(`${fmtUSD(d.price_per_sqft)} / SqFt`);
  if (view.investor && d.implied_cap_rate != null) out.push(`Cap ${fmtPct(d.implied_cap_rate)}`);
  return out.slice(0, 5);
};

/**
 * Luxury property cards (screen only): large 16:10 photo, status badge, pin number (or tour stop), price, address,
 * spec chips; Love / Maybe / Pass + note when Buyer Tour feedback is on. Cards carry data-uid like table rows, so the
 * status filter and pin ↔ listing selection work the same way.
 */
export function propertyCards(doc, listings, ctx) {
  const view = ctx.view || resolveView({ listings });
  const tour = ctx.tourOn ? ctx.tour : null;
  const fbOn = !!(tour && ctx.tourUi && ctx.tourUi.onFeedback);
  // v2.16.7: a report with no photos at all gets compact cards (pin + status beside the price, no image tile).
  // Set only by renderMultiListing under ctx.cardsWithoutPhotos (share viewer on phones); the compiler and PDF never pass it.
  const compact = ctx.compactCards === true;
  return el(doc, 'div', { class: `prop-grid${compact ? ' compact' : ''}`, role: 'list' }, listings.map((l) => {
    const d = deriveMetrics(l);
    const n = tour ? stopNumber(tour, l.uid) : null;
    const fb = fbOn ? (ctx.tourUi.feedback && ctx.tourUi.feedback[l.uid]) || {} : null;
    return el(doc, 'article', {
      class: ['prop-card', compact ? 'no-photo' : '', ctx.selectedUid === l.uid ? 'selected' : '', fb && fb.choice ? `fb-${fb.choice}` : ''].filter(Boolean).join(' '),
      dataset: { uid: l.uid }, tabindex: '0', role: 'listitem', 'aria-label': `${displayAddress(l.address) || 'Listing'}, ${fmtUSD(d.price_basis)}`,
      on: {
        click: (e) => { const t = e && e.target; if (t && t.closest && ['.fb-wrap', 'a', 'button', 'textarea'].some((q) => t.closest(q))) return; ctx.onRowClick && ctx.onRowClick(l.uid); },
        keydown: (e) => { if (e && (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault && e.preventDefault(); ctx.onRowClick && ctx.onRowClick(l.uid); } },
        mouseenter: () => ctx.onRowHover && ctx.onRowHover(l.uid),
        mouseleave: () => ctx.onRowHover && ctx.onRowHover(null),
      },
    },
    el(doc, 'div', { class: 'prop-media' },
      compact ? null : listingThumb(doc, l, { cls: 'prop-photo' }),
      el(doc, 'span', { class: `prop-pin${n != null ? ' stop' : ''}`, 'aria-label': n != null ? `Stop ${n}` : `Listing ${l.index}`, text: String(n != null ? n : l.index) }),
      statusChip(doc, l.status),
      removeButton(doc, l, ctx, { cls: 'row-remove card-x' })),
    el(doc, 'div', { class: 'prop-body' },
      el(doc, 'div', { class: 'prop-price', text: fmtUSD(d.price_basis) }),
      el(doc, 'h3', { class: 'prop-addr', text: displayAddress(l.address) || '(no address)' }),
      el(doc, 'div', { class: 'prop-city', text: cityStateZip(l.address) }),
      el(doc, 'ul', { class: 'prop-specs' }, cardSpecs(l, d, view).map((t) => el(doc, 'li', { text: t }))),
      fbOn ? feedbackControls(doc, l, fb, { ...ctx.tourUi }) : null));
  }));
}

/** "Table | Cards" segmented control (client-side choice only). */
export function listingViewToggle(doc, current, onChange) {
  const btn = (v, label) => el(doc, 'button', { type: 'button', class: `view-btn${current === v ? ' on' : ''}`, 'aria-pressed': current === v ? 'true' : 'false', dataset: { view: v }, text: label,
    on: { click: () => { if (current !== v) onChange(v); } } });
  return el(doc, 'div', { class: 'view-toggle', role: 'group', 'aria-label': 'Listing layout' }, btn('table', 'Table'), btn('cards', 'Cards'));
}

/**
 * Full multi-listing view.
 * @param {Document} doc
 * @param {object} report projection (client or agent)
 * @param {object} ctx {mode, branding, compiledDate, tier, print, appendix, sort, selectedUid, handlers..., mapNode, + v2Blocks ctx,
 *                      listingView:'table'|'cards', onListingView(v) (offered only when photos exist, or with
 *                      cardsWithoutPhotos: viewer phones, v2.16.7), footerNote}
 */
export function renderMultiListing(doc, report, ctx0) {
  const ctx = { ...ctx0, view: ctx0.view || resolveView(report) };
  const listings = report.listings.filter((l) => l.role !== 'subject');
  const filtered = ctx.statusFilter && ctx.statusFilter.size ? filterByGroups(listings, ctx.statusFilter) : listings;
  const shown = filtered.slice(0, 500);
  const blocks = v2Blocks(doc, report, ctx);
  const tourOn = !!(ctx.tourMode && ctx.tour && ctx.tour.order && ctx.tour.order.length);
  const photos = listings.some((l) => l.photo);
  // v2.16.7: ctx.cardsWithoutPhotos (share viewer on phones only) offers Cards when no listing has a photo.
  const cardsOk = photos || !!ctx.cardsWithoutPhotos;
  const cards = !ctx.print && cardsOk && ctx.listingView === 'cards';
  const toggle = !ctx.print && cardsOk && typeof ctx.onListingView === 'function' ? listingViewToggle(doc, cards ? 'cards' : 'table', ctx.onListingView) : null;
  // v2.16.4: in Buyer Tour mode every count, KPI and legend describes the stops only (never the sold comps behind them).
  const byUid = tourOn ? new Map(report.listings.map((l) => [l.uid, l])) : null;
  const stops = tourOn ? ctx.tour.order.map((u) => byUid.get(u)).filter(Boolean) : null;
  const tourGroups = tourOn ? legendGroups(stops, ctx.palette) : 0;
  // Tour: read-only chips (no filter while touring), and no Show row at all when every stop is in the same group.
  const legend = !ctx.palette ? null
    : tourOn ? (tourGroups > 1 ? statusLegend(doc, stops, ctx.palette, { print: true }) : null)
      : statusLegend(doc, report.listings, ctx.palette, { filter: ctx.statusFilter, onToggle: ctx.onToggleStatus, print: ctx.print });
  let pane;
  if (tourOn && !ctx.print) {
    pane = cards ? propertyCards(doc, stops, { ...ctx, tourOn: true, compactCards: !photos })
      : el(doc, 'div', { class: 'listings-pane tour-pane' }, tourCards(doc, report, ctx.tour, { ...(ctx.tourUi || {}), noHead: true, orderSource: ctx.tour.order_source, brokerName: ctx.branding && ctx.branding.name, onRemove: ctx.onRemove, canRemove: ctx.canRemove }));
  } else if (tourOn) {
    pane = null; // Tour PDF is an itinerary: no comp table (v2.16.4); the stop list follows the map on page 1.
  } else {
    pane = cards ? propertyCards(doc, shown, { ...ctx, compactCards: !photos }) : el(doc, 'div', { class: 'listings-pane table-wrap split-table' }, compTable(doc, shown, ctx));
  }
  const count = tourOn ? tourSubLine(stops.length, ctx.tour.order_source)
    : filtered.length === listings.length ? `${listings.length} listing${listings.length === 1 ? '' : 's'}` : `${filtered.length} of ${listings.length} listings shown`;
  // Print: the status legend rides on the map (top-left pill, like the screen) instead of taking its own line on page 1.
  const printLegendOnMap = !!(ctx.print && ctx.mapNode && legend);
  const mapBand = ctx.print ? (ctx.mapNode ? el(doc, 'div', { class: 'map-band print-map' }, ctx.mapNode,
    printLegendOnMap ? el(doc, 'div', { class: 'map-legend' }, legend) : null) : null)
    : el(doc, 'div', { class: 'map-band' },
      el(doc, 'div', { class: 'split-map map-slot' }, ctx.mapNode || null),
      ctx.palette ? el(doc, 'div', { class: 'map-legend', 'aria-hidden': 'true' }, statusLegend(doc, tourOn ? stops : [...report.listings.filter((l) => l.role === 'subject'), ...filtered], ctx.palette, { print: true })) : null);
  return el(doc, 'div', { class: `report-view multi-listing mode-${ctx.mode} property-${ctx.view.propertyMode}${ctx.view.investor ? ' investor-on' : ' investor-off'}${tourOn ? ' tour-on' : ''}${cards ? ' listing-cards' : ' listing-table'}`, dataset: { propertyMode: ctx.view.propertyMode, investor: ctx.view.investor ? 'on' : 'off' } },
    brandHeader(doc, report, ctx),
    blocks.take,
    tourOn ? kpiBar(doc, stops, ctx.view, { tour: true }) : kpiBar(doc, filtered, ctx.view), // KPIs follow the status filter (visible listings only)
    // v2.16.6: leased rents are not sale prices; say so when the tiles leave them out.
    !tourOn && leasedNote(filtered.filter((l) => l.role !== 'subject' && isLeased(l)).length)
      ? el(doc, 'p', { class: 'stats-method kpi-leased-note', text: leasedNote(filtered.filter((l) => l.role !== 'subject' && isLeased(l)).length) }) : null,
    blocks.cma,
    listings.length > 500 ? el(doc, 'div', { class: 'notice', text: `Showing the first 500 of ${listings.length} listings. The Excel export includes all of them.` }) : null,
    el(doc, 'section', { class: 'listings-section' },
      el(doc, 'div', { class: 'section-head' },
        el(doc, 'div', { class: 'section-heading' },
          el(doc, 'div', { class: 'section-eyebrow', text: tourOn ? 'Buyer tour' : 'The comparables' }),
          el(doc, 'h2', { class: 'section-title', text: tourOn ? 'Your tour, stop by stop' : 'Comparable properties' }),
          el(doc, 'div', { class: 'section-sub', text: count })),
        toggle || ctx.toolbarExtra || removedPill(doc, ctx) ? el(doc, 'div', { class: 'section-actions' }, removedPill(doc, ctx), toggle, ctx.toolbarExtra || null) : null),
      legend && !printLegendOnMap ? el(doc, 'div', { class: 'report-toolbar' }, legend) : null,
      mapBand,
      pane,
      ctx.print && ctx.mode === 'agent' && !tourOn && pane && pane.querySelector && pane.querySelector('td.verify')
        ? el(doc, 'p', { class: 'footnote verify-note', text: '* Agent check: value flagged to verify against the MLS source (not shown on client copies).' }) : null,
      tourOn && ctx.print ? tourCards(doc, report, ctx.tour, { print: true, noHead: true, orderSource: ctx.tour.order_source }) : null),
    // Appendix: compact cards flow two per page (print CSS); the first follows the table when it fits (no half-empty page 2).
    ctx.print && ctx.appendix ? el(doc, 'section', { class: 'appendix' },
      el(doc, 'div', { class: 'section-eyebrow appendix-eyebrow', text: 'Property details' }),
      // Tour: only the stops, in stop order, badged with the stop number like the map and the stop list.
      (tourOn ? stops.map((l, i) => ({ ...l, index: i + 1 })) : shown).map((l) => el(doc, 'div', { class: 'appendix-page' }, listingCard(doc, l, { ...ctx, showFlags: false })))) : null,
    brandFooter(doc, report, ctx));
}
