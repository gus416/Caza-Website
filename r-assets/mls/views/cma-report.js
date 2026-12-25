/**
 * mls/views/cma-report.js — CMA view (v2.16.3). Screen (interactive), Branded PDF and share viewer (read-only).
 * masthead · Agent Notes · subject hero (photo, facts, own sale as context only) · suggested value range + indicators ·
 * comparables vs subject (adjustment, adjusted price, adjusted $/SqFt and $/Unit, size difference, used toggle) · map ·
 * basis note + disclaimer · print appendix · footer.
 * The subject can have any status: a sold subject is priced from the comps; its own price never enters the math.
 * No subject yet: one composed empty state (Add subject, or pick one of the listings). Never an error banner.
 * DOM-safe: el()/textContent only.
 */
import { el } from './dom.js';
import { brandHeader, brandFooter, statusChip, listingThumb, listingCard, removeButton, removedPill } from './common.js';
import { commentaryBlock } from './commentary.js';
import { rangeCard, indicatorTable, manualRangeEditor } from './cma.js';
import { compTable } from './multi-listing.js';
import { CMA_DISCLAIMER, BASIS_NOTES, netAdjustment, computeCma, noiForMath } from '../cma.js';
import { deriveMetrics, unitsOf, xlMedian } from '../derive.js';
import { fmtUSD, fmtNum, fmtPct, fmtDate, displayAddress, cityStateZip, propertyTypeLabel } from '../format.js';
import { resolveView, classifyListing } from '../property-mode.js';
import { GROUP_OF_STATUS } from '../status-style.js';

/** v2.16.4 (N6): true in every case (agent adjustments, a redacted price or a trimmed payload), so no logic depends on it. */
export const ADJ_NOTE = 'This range was set by your agent and may reflect adjustments not shown here.';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const DASH = '–';
const usd = (v) => (isNum(v) ? fmtUSD(v) : DASH);
const signedUsd = (v) => (isNum(v) && v !== 0 ? `${v > 0 ? '+' : '-'}${fmtUSD(Math.abs(v))}` : DASH);
export const ADJ_LIMIT = 0.5;
const fmtAdj = (v) => (isNum(v) && v !== 0 ? `${v > 0 ? '+' : '-'}${Math.abs(v).toLocaleString('en-US')}` : '');

function specLine(s) {
  const units = unitsOf(s);
  const inc = s.income || {};
  return [
    s.beds != null ? ['Beds', fmtNum(s.beds)] : null,
    s.baths_total != null ? ['Baths', fmtNum(s.baths_total, s.baths_total % 1 ? 1 : 0)] : null,
    s.sqft != null ? ['SqFt', fmtNum(s.sqft)] : null,
    units != null && units >= 2 ? ['Units', fmtNum(units)] : null,
    s.lot_sqft != null ? ['Lot SqFt', fmtNum(s.lot_sqft)] : null,
    s.year_built != null ? ['Built', String(s.year_built)] : null,
    isNum(inc.noi) ? ['NOI', fmtUSD(inc.noi)] : isNum(inc.gsi) ? ['GSI', fmtUSD(inc.gsi)] : null,
  ].filter(Boolean);
}

/** The subject's own price, as context only (never in the comp math). */
function subjectContext(s) {
  const p = s.prices || {};
  if (isNum(p.close)) return `Sold ${fmtUSD(p.close)}${s.dates && s.dates.close ? ` on ${fmtDate(s.dates.close)}` : ''}. Shown for context; the range below is priced from the comparables.`;
  if (isNum(p.list)) return `Listed at ${fmtUSD(p.list)}. Shown for context; the range below is priced from the comparables.`;
  return '';
}

function photoBlock(doc, s, ui, print) {
  const interactive = !print && ui && typeof ui.onSubjectPhoto === 'function';
  const has = !!(s.photo && s.photo.data_url);
  if (!interactive) {
    return el(doc, 'div', { class: `cma-hero-media${has ? ' has-photo' : ' no-photo'}` },
      has ? listingThumb(doc, s, { cls: 'cma-hero-photo' }) : el(doc, 'div', { class: 'cma-hero-ph', 'aria-hidden': 'true' }, el(doc, 'span', { class: 'cma-hero-star', text: '★' })));
  }
  const input = el(doc, 'input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', class: 'cma-photo-input', 'aria-label': 'Add a photo of the subject property' });
  const take = (file) => { if (file) ui.onSubjectPhoto(file); };
  input.addEventListener('change', () => { take(input.files && input.files[0]); input.value = ''; });
  const zone = el(doc, 'label', { class: `cma-hero-media cma-photo-drop${has ? ' has-photo' : ' no-photo'}`, title: has ? 'Drop a new photo to replace it' : 'Add a photo' },
    has ? listingThumb(doc, s, { cls: 'cma-hero-photo' }) : el(doc, 'span', { class: 'cma-drop-inner' },
      el(doc, 'span', { class: 'cma-drop-icon', 'aria-hidden': 'true', text: '+' }),
      el(doc, 'span', { class: 'cma-drop-title', text: 'Add a photo' }),
      el(doc, 'span', { class: 'cma-drop-sub', text: 'Drop a JPEG, PNG or WebP, or click' })),
    input);
  for (const t of ['dragenter', 'dragover']) zone.addEventListener(t, (e) => { e.preventDefault && e.preventDefault(); e.stopPropagation && e.stopPropagation(); zone.classList.add('drag'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault && e.preventDefault(); e.stopPropagation && e.stopPropagation(); zone.classList.remove('drag');
    const f = e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files[0] : null;
    take(f);
  });
  if (!has) return zone;
  return el(doc, 'div', { class: 'cma-hero-media-wrap' }, zone,
    el(doc, 'button', { type: 'button', class: 'cma-photo-remove', title: 'Remove photo', 'aria-label': 'Remove subject photo', text: '×', on: { click: (e) => { e.stopPropagation && e.stopPropagation(); ui.onRemoveSubjectPhoto && ui.onRemoveSubjectPhoto(); } } }));
}

function subjectHero(doc, s, ctx) {
  const ui = ctx.cmaUi || {};
  const interactive = !!ui.interactive && !ctx.print;
  const ctxLine = subjectContext(s);
  return el(doc, 'section', { class: 'cma-hero', 'aria-label': 'Subject property' },
    photoBlock(doc, s, interactive ? ui : null, ctx.print),
    el(doc, 'div', { class: 'cma-hero-body' },
      el(doc, 'div', { class: 'cma-hero-top' },
        el(doc, 'div', { class: 'section-eyebrow', text: 'Subject property' }),
        interactive ? el(doc, 'div', { class: 'cma-actions' },
          el(doc, 'button', { type: 'button', class: 'btn text small-btn', dataset: { action: 'edit-subject' }, text: 'Edit subject', on: { click: () => ui.onEditSubject && ui.onEditSubject() } }),
          el(doc, 'button', { type: 'button', class: 'btn text small-btn', dataset: { action: 'remove-subject' }, text: s.origin == null || s.origin === 'mls' ? 'Return to comps' : 'Remove subject', on: { click: () => ui.onRemoveSubject && ui.onRemoveSubject() } })) : null),
      el(doc, 'h2', { class: 'cma-hero-addr', text: displayAddress(s.address) || 'Subject property' }),
      el(doc, 'div', { class: 'cma-hero-city', text: [cityStateZip(s.address), propertyTypeLabel(s.property_type)].filter((x) => x && x !== '—').join(' · ') }),
      specLine(s).length ? el(doc, 'dl', { class: 'cma-hero-specs' }, specLine(s).map(([k, v]) => el(doc, 'div', { class: 'cma-spec' }, el(doc, 'dt', { text: k }), el(doc, 'dd', { text: v }))))
        : el(doc, 'p', { class: 'cma-hero-missing', text: 'Add square footage (and units or NOI for income property) to compute a range.' }),
      ctxLine ? el(doc, 'p', { class: 'cma-hero-context' }, s.status && s.status !== 'unknown' ? statusChip(doc, s.status) : null, ' ', ctxLine) : null));
}

const REASONS = {
  too_few_comps: (n) => `Needs 3 usable comparables, this report has ${n}.`,
  missing_subject_facts: () => 'Add the subject’s square footage (and units or NOI for income property).',
};

function rangeSection(doc, report, ctx, info) {
  const cma = report.cma || {};
  const ui = ctx.cmaUi || {};
  const interactive = !!ui.interactive && !ctx.print;
  const sp = cma.suggested_price && isNum(cma.suggested_price.mid) ? cma.suggested_price : null;
  let card;
  if (sp) {
    card = rangeCard(doc, report, interactive ? {
      onEditRange: (k, v) => { const cur = { low: sp.low, mid: sp.mid, high: sp.high }; cur[k] = v; ui.onManualPrice && ui.onManualPrice([cur.low, cur.mid, cur.high].some(isNum) ? cur : null); },
      onResetRange: () => ui.onManualPrice && ui.onManualPrice(null),
    } : {});
  } else {
    const reason = info.reason && REASONS[info.reason] ? REASONS[info.reason](info.usable) : BASIS_NOTES.insufficient;
    card = el(doc, 'div', { class: 'cma-range empty cma-nodata' },
      el(doc, 'div', { class: 'nodata-title', text: 'Not enough data for a computed range' }),
      el(doc, 'p', { class: 'nodata-text', text: reason }),
      interactive ? el(doc, 'details', { class: 'manual-range-wrap', open: ui.manualOpen ? true : null }, el(doc, 'summary', { text: 'Enter your own range' }), manualRangeEditor(doc, cma, ui)) : null);
  }
  const ind = indicatorTable(doc, cma, { subject: (report.listings || []).find((l) => l.role === 'subject') || null, edit: interactive ? ui : null });
  return el(doc, 'section', { class: 'cma-range-section' },
    el(doc, 'div', { class: 'cma-range-head' },
      el(doc, 'div', {}, el(doc, 'div', { class: 'section-eyebrow', text: 'Opinion of value' }), el(doc, 'h2', { class: 'cma-title', text: 'Suggested value range' }))),
    el(doc, 'div', { class: `cma-range-grid${ind ? '' : ' single'}` }, card, ind));
}

/** Adjusted figures per comp (same rule as mls/cma.js computeCma). */
function compRow(l, cma, subject, hideAdj) {
  const d = deriveMetrics(l);
  const adj = hideAdj ? 0 : netAdjustment(cma.adjustments, l.uid);
  const price = d.price_basis;
  const adjPrice = isNum(price) ? price + adj : null;
  const units = d.units;
  const capNoi = noiForMath(l).noi;
  return {
    l, d, adj, price, adjPrice, sqft: isNum(l.sqft) ? l.sqft : null,
    ppsf: isNum(adjPrice) && isNum(l.sqft) && l.sqft > 0 ? adjPrice / l.sqft : null,
    ppu: isNum(adjPrice) && isNum(units) && units > 0 ? adjPrice / units : null,
    // Same NOI as the range math (v2.16.4): unreported (0) is blank, a printed NOI equal to gross uses gross minus expenses.
    cap: isNum(adjPrice) && adjPrice > 0 && isNum(capNoi) ? capNoi / adjPrice : null,
    sqftDiff: isNum(l.sqft) && isNum(subject.sqft) && subject.sqft > 0 ? (l.sqft - subject.sqft) / subject.sqft : null,
  };
}

function adjustmentCell(doc, r, ui) {
  const input = el(doc, 'input', { type: 'text', inputmode: 'numeric', class: 'adj-input', 'aria-label': `Adjustment for ${displayAddress(r.l.address) || 'this comp'} (dollars, + or -)`, value: fmtAdj(r.adj), placeholder: '$0', autocomplete: 'off', dataset: { adjUid: r.l.uid } });
  const commit = () => {
    const raw = String(input.value || '').replace(/[$,\s]/g, '');
    if (raw === '' || raw === '0' || raw === '+0' || raw === '-0') { if (r.adj) ui.onAdjust(r.l.uid, null); return; }
    const v = /^[+-]?\d+$/.test(raw) ? Number(raw) : NaN;
    const limit = isNum(r.price) ? Math.abs(r.price) * ADJ_LIMIT : 0;
    if (!Number.isFinite(v) || !limit || Math.abs(v) > limit) {
      input.classList.add('invalid');
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('title', limit ? `Whole dollars, up to ${fmtUSD(limit)} either way (50% of the price)` : 'This comp has no price to adjust');
      return;
    }
    if (v !== r.adj) ui.onAdjust(r.l.uid, v);
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault && e.preventDefault(); commit(); } if (e.key === 'Escape') { input.value = fmtAdj(r.adj); input.classList.remove('invalid'); } });
  input.addEventListener('change', commit);
  input.addEventListener('click', (e) => e.stopPropagation && e.stopPropagation());
  return el(doc, 'td', { class: 'num col-adj' }, input);
}

/** Comparables vs subject. */
function compsVsSubject(doc, report, subject, ctx, { hideAdj, mf }) {
  const cma = report.cma || {};
  const ui = ctx.cmaUi || {};
  const interactive = !!ui.interactive && !ctx.print;
  const used = new Set(cma.comps_used || []);
  const weak = new Set(cma.weak_comps || []);
  const comps = report.listings.filter((l) => l.role !== 'subject');
  const rows = comps.map((l) => compRow(l, cma, subject, hideAdj));
  const photos = report.listings.some((l) => l.photo);
  // v2.16.7: ctx.priceFirst (share viewer on phones only) moves Price beside the property so it shows without swiping.
  const lead = ctx.priceFirst === true && !ctx.print ? [['price', 'Price'], ['status', 'Status'], ['date', 'Date']] : [['status', 'Status'], ['date', 'Date'], ['price', 'Price']];
  const cols = [
    ['idx', '#'], ['addr', 'Property'], ...lead,
    hideAdj ? null : ['adj', 'Adjustment'], hideAdj ? null : ['adjprice', 'Adjusted price'],
    ['ppsf', hideAdj ? '$/SqFt' : 'Adj. $/SqFt'],
    mf ? ['units', 'Units'] : null, mf ? ['ppu', hideAdj ? '$/Unit' : 'Adj. $/Unit'] : null, mf ? ['cap', 'Cap'] : null,
    ['sqft', 'SqFt'], ['diff', 'vs subject'], ['used', 'In range'],
    interactive && typeof ctx.onRemove === 'function' ? ['rm', ''] : null,
  ].filter(Boolean);
  const numCols = new Set(['price', 'adj', 'adjprice', 'ppsf', 'units', 'ppu', 'cap', 'sqft', 'diff']);
  const thead = el(doc, 'thead', {}, el(doc, 'tr', {}, cols.map(([k, label]) => el(doc, 'th', { scope: 'col', class: `col-${k}${numCols.has(k) ? ' num' : ''}`, text: label, 'aria-label': k === 'rm' ? 'Remove' : null }))));
  const addrCell = (l, { sub } = {}) => {
    const box = el(doc, 'div', { class: 'addr-text' },
      el(doc, 'div', { class: 'addr', text: displayAddress(l.address) || '(no address)' }),
      el(doc, 'div', { class: 'addr-sub', text: sub || cityStateZip(l.address) }));
    return el(doc, 'td', { class: 'col-addr' }, photos ? el(doc, 'div', { class: 'addr-wrap' }, listingThumb(doc, l, { cls: 'thumb' }), box) : box);
  };
  const dateOf = (l) => (GROUP_OF_STATUS[l.status] === 'closed' && l.dates.close ? fmtDate(l.dates.close) : l.dates.contract ? fmtDate(l.dates.contract) : l.dates.on_market ? fmtDate(l.dates.on_market) : DASH);

  // Subject row (pinned first): its facts, and the suggested midpoint as the priced figure.
  const sp = cma.suggested_price && isNum(cma.suggested_price.mid) ? cma.suggested_price : null;
  const su = unitsOf(subject);
  const sRow = el(doc, 'tr', { class: 'subject-row', dataset: { uid: subject.uid } }, cols.map(([k]) => {
    switch (k) {
      case 'idx': return el(doc, 'td', { class: 'col-idx' }, el(doc, 'span', { class: 'pin-badge subject-badge', 'aria-label': 'Subject', text: '★' }));
      case 'addr': return addrCell(subject, { sub: 'Subject property' });
      case 'status': return el(doc, 'td', { class: 'col-status' }, el(doc, 'span', { class: 'chip status-subject', text: 'Subject' }));
      case 'date': return el(doc, 'td', { class: 'col-date', text: DASH });
      case 'price': return el(doc, 'td', { class: 'num col-price est', title: 'Suggested midpoint', text: sp ? `Est. ${fmtUSD(sp.mid)}` : DASH });
      case 'ppsf': return el(doc, 'td', { class: 'num col-ppsf est', text: sp && isNum(subject.sqft) && subject.sqft > 0 ? fmtUSD(sp.mid / subject.sqft) : DASH });
      case 'units': return el(doc, 'td', { class: 'num col-units', text: su != null ? fmtNum(su) : DASH });
      case 'ppu': return el(doc, 'td', { class: 'num col-ppu est', text: sp && su ? fmtUSD(sp.mid / su) : DASH });
      case 'cap': return el(doc, 'td', { class: 'num col-cap est', text: sp && subject.income && isNum(subject.income.noi) && sp.mid > 0 ? fmtPct(subject.income.noi / sp.mid) : DASH });
      case 'sqft': return el(doc, 'td', { class: 'num col-sqft', text: isNum(subject.sqft) ? fmtNum(subject.sqft) : DASH });
      default: return el(doc, 'td', { class: `col-${k}`, text: '' });
    }
  }));

  const tbody = el(doc, 'tbody', {}, sRow, rows.map((r) => {
    const l = r.l;
    const isUsed = used.has(l.uid);
    const tr = el(doc, 'tr', {
      class: ['comp-row', 'cma-row', isUsed ? 'used' : 'unused', ctx.selectedUid === l.uid ? 'selected' : ''].filter(Boolean).join(' '), dataset: { uid: l.uid },
      on: ctx.print ? null : { mouseenter: () => ctx.onRowHover && ctx.onRowHover(l.uid), mouseleave: () => ctx.onRowHover && ctx.onRowHover(null), click: (e) => { const t = e && e.target; if (t && t.closest && t.closest('input, button, label')) return; ctx.onRowClick && ctx.onRowClick(l.uid); } },
    });
    for (const [k] of cols) {
      switch (k) {
        case 'idx': tr.appendChild(el(doc, 'td', { class: 'col-idx' }, el(doc, 'span', { class: 'idx-num', text: String(l.index) }))); break;
        case 'addr': {
          const td = addrCell(l);
          if (weak.has(l.uid)) td.querySelector('.addr-text').appendChild(el(doc, 'span', { class: 'weak-tag', title: 'Square footage differs from the subject by more than 25%', text: 'Size differs' }));
          tr.appendChild(td); break;
        }
        case 'status': tr.appendChild(el(doc, 'td', { class: 'col-status' }, statusChip(doc, l.status))); break;
        case 'date': tr.appendChild(el(doc, 'td', { class: 'col-date', text: dateOf(l) })); break;
        case 'price': tr.appendChild(el(doc, 'td', { class: 'num col-price', text: usd(r.price) })); break;
        case 'adj': tr.appendChild(interactive && typeof ui.onAdjust === 'function' ? adjustmentCell(doc, r, ui) : el(doc, 'td', { class: `num col-adj${r.adj ? (r.adj > 0 ? ' pos' : ' neg') : ''}`, text: signedUsd(r.adj) })); break;
        case 'adjprice': tr.appendChild(el(doc, 'td', { class: 'num col-adjprice', text: usd(r.adjPrice) })); break;
        case 'ppsf': tr.appendChild(el(doc, 'td', { class: 'num col-ppsf', text: usd(r.ppsf) })); break;
        case 'units': tr.appendChild(el(doc, 'td', { class: 'num col-units', text: r.d.units != null ? fmtNum(r.d.units) : DASH })); break;
        case 'ppu': tr.appendChild(el(doc, 'td', { class: 'num col-ppu', text: usd(r.ppu) })); break;
        case 'cap': tr.appendChild(el(doc, 'td', { class: 'num col-cap', text: isNum(r.cap) ? fmtPct(r.cap) : DASH })); break;
        case 'sqft': tr.appendChild(el(doc, 'td', { class: 'num col-sqft', text: isNum(l.sqft) ? fmtNum(l.sqft) : DASH })); break;
        case 'diff': tr.appendChild(el(doc, 'td', { class: `num col-diff${isNum(r.sqftDiff) && Math.abs(r.sqftDiff) > 0.25 ? ' far' : ''}`, text: isNum(r.sqftDiff) ? `${r.sqftDiff > 0 ? '+' : r.sqftDiff < 0 ? '-' : ''}${Math.abs(Math.round(r.sqftDiff * 100))}%` : DASH })); break;
        case 'used': {
          if (interactive && typeof ui.onToggleComp === 'function') {
            const cb = el(doc, 'input', { type: 'checkbox', class: 'used-toggle', 'aria-label': `Use ${displayAddress(l.address) || 'this comp'} in the range`, dataset: { compUid: l.uid }, on: { change: () => ui.onToggleComp(l.uid) } });
            cb.checked = isUsed;
            tr.appendChild(el(doc, 'td', { class: 'col-used' }, el(doc, 'label', { class: 'used-switch' }, cb, el(doc, 'span', { class: 'used-track', 'aria-hidden': 'true' }))));
          } else tr.appendChild(el(doc, 'td', { class: `col-used${isUsed ? ' yes' : ' no'}`, text: isUsed ? 'Used' : 'Not used' }));
          break;
        }
        case 'rm': tr.appendChild(el(doc, 'td', { class: 'col-rm' }, removeButton(doc, l, ctx))); break;
        default: tr.appendChild(el(doc, 'td', {}));
      }
    }
    return tr;
  }));

  // Footer: medians of the comps used in the range.
  const u = rows.filter((r) => used.has(r.l.uid));
  const med = (k) => xlMedian(u.map((r) => r[k]));
  const tfoot = el(doc, 'tfoot', {}, el(doc, 'tr', { class: 'median-row' }, cols.map(([k]) => {
    switch (k) {
      case 'addr': return el(doc, 'td', { class: 'col-addr', text: `Median of ${u.length} comp${u.length === 1 ? '' : 's'} used` });
      case 'price': return el(doc, 'td', { class: 'num', text: u.length ? usd(med('price')) : DASH });
      case 'adjprice': return el(doc, 'td', { class: 'num', text: u.length ? usd(med('adjPrice')) : DASH });
      case 'ppsf': return el(doc, 'td', { class: 'num', text: u.length ? usd(med('ppsf')) : DASH });
      case 'ppu': return el(doc, 'td', { class: 'num', text: u.length ? usd(med('ppu')) : DASH });
      case 'cap': return el(doc, 'td', { class: 'num', text: u.length && isNum(med('cap')) ? fmtPct(med('cap')) : DASH });
      case 'sqft': return el(doc, 'td', { class: 'num', text: u.length && isNum(med('sqft')) ? fmtNum(med('sqft')) : DASH });
      default: return el(doc, 'td', { text: '' });
    }
  })));
  return el(doc, 'table', { class: `comp-table cma-table${hideAdj ? ' no-adj' : ''}` }, thead, tbody, tfoot);
}

/** Viewer: a shared range built with the agent's adjustments cannot show them (closed share schema). */
export function sharedRangeHasAdjustments(report) {
  const cma = report.cma;
  if (!cma || !Array.isArray(cma.indicators) || !cma.indicators.length) return false;
  const re = computeCma(report.listings, { compsUsed: cma.comps_used || [] });
  if (re.indicators.length !== cma.indicators.length) return true;
  return cma.indicators.some((x) => { const y = re.indicators.find((i) => i.basis === x.basis); return !y || Math.abs((y.mid ?? 0) - (x.mid ?? 0)) > 1; });
}

function emptyState(doc, report, ctx) {
  const ui = ctx.cmaUi || {};
  const interactive = !!ui.interactive && !ctx.print;
  const comps = report.listings.filter((l) => l.role !== 'subject');
  if (!interactive) {
    return el(doc, 'section', { class: 'cma-empty-state static' },
      el(doc, 'p', { class: 'cma-empty-lead', text: 'No subject property has been added to this CMA yet.' }),
      comps.length ? el(doc, 'div', { class: 'table-wrap' }, compTable(doc, comps, { ...ctx, onRemove: null })) : null);
  }
  return el(doc, 'section', { class: 'cma-empty-state' },
    el(doc, 'div', { class: 'cma-empty-mark', 'aria-hidden': 'true', text: '★' }),
    el(doc, 'h2', { class: 'cma-empty-title', text: 'Add the property you are pricing' }),
    el(doc, 'p', { class: 'cma-empty-lead', text: `Caza prices it from the ${comps.length} comparable${comps.length === 1 ? '' : 's'} in this report: adjusted $/SqFt (and $/Unit for income property), with a value range you can edit.` }),
    el(doc, 'div', { class: 'cma-empty-actions' }, el(doc, 'button', { type: 'button', class: 'btn primary', id: 'add-subject-btn', text: 'Add subject', on: { click: () => ui.onAddSubject && ui.onAddSubject() } })),
    comps.length && typeof ctx.onPromote === 'function' ? el(doc, 'div', { class: 'cma-pick' },
      el(doc, 'div', { class: 'cma-pick-head', text: 'or pick one of these listings' }),
      el(doc, 'ul', { class: 'cma-pick-list' }, comps.slice(0, 60).map((l) => el(doc, 'li', { class: 'cma-pick-item' },
        el(doc, 'span', { class: 'cma-pick-idx', text: String(l.index) }),
        el(doc, 'span', { class: 'cma-pick-addr', text: displayAddress(l.address) || '(no address)' }),
        statusChip(doc, l.status),
        el(doc, 'span', { class: 'cma-pick-price', text: usd(deriveMetrics(l).price_basis) }),
        el(doc, 'button', { type: 'button', class: 'btn ghost small-btn', dataset: { promote: l.uid }, text: 'Use as subject', on: { click: () => ctx.onPromote(l.uid) } }))))) : null);
}

/**
 * @param {Document} doc
 * @param {object} report projection (client or agent)
 * @param {object} ctx {mode, branding, print, mapNode, cmaUi, onRemove, onPromote, onShowRemoved, removedCount, sharedView, appendix, ...}
 */
export function renderCmaReport(doc, report, ctx0) {
  const ctx = { ...ctx0, view: ctx0.view || resolveView(report) };
  const subject = report.listings.find((l) => l.role === 'subject') || null;
  const comps = report.listings.filter((l) => l.role !== 'subject');
  const cma = report.cma || {};
  const mf = !!subject && (classifyListing(subject) === 'multifamily' || (unitsOf(subject) || 0) >= 2 || cma.mode === 'multifamily');
  // Shared links cannot carry per-comp adjustments (closed share schema): hide those columns and say why. Any other
  // read-only output (PDF, viewer) drops the Adjustment / Adjusted price columns when no comp has an adjustment.
  const sharedAdj = !!ctx.sharedView && sharedRangeHasAdjustments(report);
  const readOnly = !!ctx.print || !!ctx.sharedView;
  const noAdj = readOnly && !comps.some((l) => netAdjustment(cma.adjustments, l.uid) !== 0);
  const hideAdj = sharedAdj || noAdj;
  const usable = comps.filter((l) => isNum(deriveMetrics(l).price_basis)).length;
  const info = { reason: !cma.suggested_price && subject ? (usable < 3 ? 'too_few_comps' : 'missing_subject_facts') : null, usable };
  const mapBand = ctx.print ? (ctx.mapNode ? el(doc, 'div', { class: 'map-band print-map cma-map' }, ctx.mapNode) : null)
    : el(doc, 'div', { class: 'map-band cma-map' }, el(doc, 'div', { class: 'split-map map-slot' }, ctx.mapNode || null));
  const body = subject ? [
    subjectHero(doc, subject, ctx),
    rangeSection(doc, report, ctx, info),
    el(doc, 'section', { class: 'listings-section cma-comps' },
      el(doc, 'div', { class: 'section-head' },
        el(doc, 'div', { class: 'section-heading' },
          el(doc, 'div', { class: 'section-eyebrow', text: 'The comparables' }),
          el(doc, 'h2', { class: 'section-title', text: 'Comparables vs subject' }),
          el(doc, 'div', { class: 'section-sub', text: `${(cma.comps_used || []).length} of ${comps.length} used in the range` })),
        !ctx.print ? el(doc, 'div', { class: 'section-actions' },
          ctx.cmaUi && ctx.cmaUi.interactive && Array.isArray(cma.comps_selected) ? el(doc, 'button', { type: 'button', class: 'btn text small-btn', dataset: { action: 'auto-comps' }, text: 'Use automatic selection', on: { click: () => ctx.cmaUi.onResetComps && ctx.cmaUi.onResetComps() } }) : null,
          removedPill(doc, ctx)) : null),
      sharedAdj ? el(doc, 'p', { class: 'cma-note adj-note', text: ADJ_NOTE }) : null,
      el(doc, 'div', { class: 'table-wrap cma-table-wrap' }, compsVsSubject(doc, report, subject, ctx, { hideAdj, mf })),
      mapBand),
    el(doc, 'p', { class: 'cma-basis', text: BASIS_NOTES[cma.basis_note] || '' }),
    el(doc, 'p', { class: 'cma-disclaimer', text: CMA_DISCLAIMER }),
    ctx.print && ctx.appendix && comps.length ? el(doc, 'section', { class: 'appendix' },
      el(doc, 'div', { class: 'section-eyebrow appendix-eyebrow', text: 'Property details' }),
      comps.slice(0, 500).map((l) => el(doc, 'div', { class: 'appendix-page' }, listingCard(doc, l, { ...ctx, showFlags: false })))) : null,
  ] : [emptyState(doc, report, ctx)];
  return el(doc, 'div', { class: `report-view cma-report mode-${ctx.mode} property-${ctx.view.propertyMode}${mf ? ' cma-mf' : ''}${subject ? '' : ' no-subject'}`, dataset: { view: 'cma' } },
    brandHeader(doc, report, ctx),
    commentaryBlock(doc, report, { print: ctx.print, brokerName: ctx.branding && ctx.branding.name, ...(ctx.take || {}) }),
    body,
    brandFooter(doc, report, ctx));
}
