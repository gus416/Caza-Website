/**
 * mls/views/common.js — shared blocks for screen + print: brand header/footer, status chip,
 * listing detail card, investor card, carrying costs, regional chips, AGENT-ONLY block.
 * DOM-safe: everything via el()/textContent. No HTML strings.
 */
import { el } from './dom.js';
import { deriveMetrics, unitMixTable } from '../derive.js';
import { fmtUSD, fmtNum, fmtBaths, fmtPct, fmtRatio, fmtDate, localDateISO, statusLabel, propertyTypeLabel, displayAddress, cityStateZip, unitTypeLabel } from '../format.js';
import { licenseLine, CAZA_REPORT_CREDIT } from '../branding.js';
import { attributionFooter, dedupeRegionalFields } from '../regional.js';
import { resolveView } from '../property-mode.js';
import { GROUP_OF_STATUS } from '../status-style.js';
import { clientRegionalFields, isCompensationField } from '../redact.js';
import { tourTitle } from '../tour.js';

/** Two-letter placeholder from the street name ("1813 Evergreen St" → "ES"). */
export function addressInitials(addr) {
  const words = String(addr?.line1 || '').split(/\s+/).filter((w) => /^[A-Za-z]/.test(w) && !/^(N|S|E|W|NE|NW|SE|SW)$/i.test(w));
  return (words.slice(0, 2).map((w) => w[0]).join('') || '#').toUpperCase();
}

/**
 * Listing photo thumbnail (data: URL only), or a clean initials placeholder when the listing has no
 * photo. If the image ever fails to decode it is swapped for the placeholder — never a broken-image icon.
 */
export function listingThumb(doc, l, { cls = 'thumb' } = {}) {
  const ph = () => el(doc, 'div', { class: `${cls} thumb-ph`, 'aria-hidden': 'true', text: addressInitials(l.address) });
  if (!l.photo || !l.photo.data_url) return ph();
  const img = el(doc, 'img', {
    class: cls, src: l.photo.data_url, alt: `Photo of ${displayAddress(l.address) || 'listing'}`,
    width: l.photo.width ? String(l.photo.width) : null, height: l.photo.height ? String(l.photo.height) : null,
    on: { error: () => { const p = img.parentNode; if (p) { p.insertBefore(ph(), img); p.removeChild(img); } } },
  });
  if (!img.getAttribute('src')) return ph(); // safeUrl rejected it
  return img;
}

/* ---------------------------------------------------------------- v2.16.3: remove listings (screen only) */

/** "Remove from report" control (screen + handler only). */
export function removeButton(doc, l, ctx, { cls = 'row-remove' } = {}) {
  if (ctx.print || typeof ctx.onRemove !== 'function') return null;
  const disabled = ctx.canRemove === false;
  const addr = displayAddress(l.address) || 'this listing';
  return el(doc, 'button', {
    type: 'button', class: cls, dataset: { remove: l.uid }, disabled: disabled ? true : null,
    title: disabled ? 'A report needs at least one listing' : 'Remove from report', 'aria-label': `Remove ${addr} from report`,
    on: { click: (e) => { if (e && e.stopPropagation) e.stopPropagation(); if (!disabled) ctx.onRemove(l.uid); }, keydown: (e) => { if (e && e.stopPropagation) e.stopPropagation(); } },
  }, el(doc, 'span', { class: 'row-remove-x', 'aria-hidden': 'true', text: '×' }));
}

/** "2 removed · Restore" pill for section heads (screen only). */
export function removedPill(doc, ctx) {
  const n = ctx.removedCount || 0;
  if (ctx.print || !n || typeof ctx.onShowRemoved !== 'function') return null;
  return el(doc, 'button', { type: 'button', class: 'removed-pill', id: 'removed-pill', 'aria-haspopup': 'dialog', title: 'Listings you removed from this report', on: { click: (e) => ctx.onShowRemoved(e && e.currentTarget) } },
    el(doc, 'span', { class: 'removed-pill-n', text: `${n} removed` }), el(doc, 'span', { class: 'removed-pill-sep', 'aria-hidden': 'true', text: '·' }), el(doc, 'span', { class: 'removed-pill-a', text: 'Restore' }));
}

export const AGENT_ONLY_TITLE = 'AGENT ONLY: do not distribute';

export function statusChip(doc, status) {
  return el(doc, 'span', { class: `chip status-${status}`, text: statusLabel(status) });
}

/** "Multifamily Broker · DRE #02067393": the agent's title line, with the license appended unless already in it. */
export function agentTitleLine(b, agentTitle) {
  const lic = b.license ? (/^(dre|lic|#)/i.test(b.license) ? b.license : `Lic. ${b.license}`) : '';
  const t = String(agentTitle || '').trim();
  const digits = (lic.match(/\d{5,}/) || [''])[0];
  return [t, lic && !(digits && t.includes(digits)) ? lic : ''].filter(Boolean).join(' · ');
}

/** True when the report renders as a Buyer Tour (tour mode with stops, multi-listing view). */
export function isTourView(report, ctx) {
  return !!(ctx && ctx.tourMode && ctx.tour && ctx.tour.order && ctx.tour.order.length && report && (!report.archetype || report.archetype === 'multi_listing'));
}

/** v2.16.6 (B10): the title to show; an automatic "N listings" title counts the stops on a Buyer Tour. */
export function reportTitleText(report, ctx) {
  return isTourView(report, ctx) ? tourTitle(report.title, ctx.tour.order.length) : report.title;
}

function reportEyebrow(report, ctx) {
  const pm = ctx.view && ctx.view.propertyMode === 'sfr' ? 'Residential' : ctx.view && ctx.view.propertyMode === 'multifamily' ? 'Multifamily' : '';
  // v2.16.4: a Buyer Tour (tour mode with stops) is labelled as one, not as a comp report.
  if (isTourView(report, ctx)) return [pm, 'Buyer Tour'].filter(Boolean).join(' · ');
  const kind = { single_property: 'Property Brief', cma: 'Comparative Market Analysis', market_stats: 'Market Statistics' }[report.archetype] || 'Comparable Market Report';
  return [pm, kind].filter(Boolean).join(' · ');
}

/** "Maya Castillo" → "MC" (initials avatar when the agent has no headshot). */
export function personInitials(name) {
  const w = String(name || '').trim().split(/\s+/).filter((x) => /^[A-Za-z\u00C0-\u024F]/.test(x));
  return (w.length > 1 ? w[0][0] + w[w.length - 1][0] : (w[0] || '').slice(0, 2)).toUpperCase();
}

/**
 * Editorial masthead (screen + print): brokerage logo (top left, no plate on Light paper) · agent card (top right:
 * circular headshot or initials avatar, name, title/license, brokerage, phone/email, website) · fine accent rule ·
 * eyebrow / serif display title / compiled line. Missing logo / headshot / contact → that element is simply not rendered.
 */
export function brandHeader(doc, report, ctx) {
  const b = ctx.branding || {};
  const titleLine = agentTitleLine(b, ctx.agentTitle);
  const hasAgent = !!(b.name || b.brokerage || b.phone || b.email || b.website || titleLine || b.photo);
  const initials = !b.photo && b.name ? personInitials(b.name) : '';
  const cls = ['brand-header', 'masthead', b.logo ? 'has-logo' : 'no-logo', b.photo ? 'has-photo' : 'no-photo', hasAgent ? 'has-agent' : 'no-agent'].join(' ');
  return el(doc, 'header', { class: cls },
    b.logo ? el(doc, 'div', { class: 'brand-logo-plate' }, el(doc, 'img', { class: 'brand-logo', src: b.logo, alt: b.brokerage || 'Logo' })) : null,
    hasAgent ? el(doc, 'div', { class: 'brand-agent' },
      b.photo ? el(doc, 'div', { class: 'brand-photo-ring' }, el(doc, 'img', { class: 'brand-photo', src: b.photo, alt: b.name || 'Agent' }))
        : initials ? el(doc, 'div', { class: 'brand-avatar', 'aria-hidden': 'true', text: initials }) : null,
      el(doc, 'div', { class: 'brand-agent-text' },
        b.name ? el(doc, 'div', { class: 'agent-name', text: b.name }) : null,
        titleLine ? el(doc, 'div', { class: 'agent-title', text: titleLine }) : null,
        b.brokerage ? el(doc, 'div', { class: 'agent-brokerage', text: b.brokerage }) : null,
        b.phone || b.email ? el(doc, 'div', { class: 'agent-contact' },
          b.phone ? el(doc, 'span', { class: 'agent-phone', text: b.phone }) : null,
          b.phone && b.email ? el(doc, 'span', { class: 'agent-sep', 'aria-hidden': 'true', text: ' · ' }) : null,
          b.email ? el(doc, 'span', { class: 'agent-email', text: b.email }) : null) : null,
        b.website ? el(doc, 'div', { class: 'agent-web', text: String(b.website).replace(/^https?:\/\//i, '').replace(/\/$/, '') }) : null)) : null,
    el(doc, 'div', { class: 'brand-title' },
      el(doc, 'div', { class: 'report-eyebrow', text: reportEyebrow(report, ctx) }),
      el(doc, 'h1', { class: 'report-title', text: reportTitleText(report, ctx) }),
      el(doc, 'div', { class: 'report-sub', text: [report.source?.report_type_label, report.source?.mls_name, `Compiled ${fmtDate(localDateISO(ctx.compiledDate || report.created_at || undefined))}`].filter(Boolean).join(' · ') })),
    ctx.mode === 'agent' ? el(doc, 'div', { class: 'mode-banner agent', text: 'AGENT MODE: contains agent-only information. Do not send to clients.' }) : null);
}

/**
 * The ONE report footer (screen, PDF and share link): agent license line + MLS attribution / disclaimers on the left;
 * on the right a subtle "Prepared with Caza" ONLY on free / unbranded reports (showCazaFooter or free tier) and the
 * share-link expiry (ctx.footerNote, viewer only). The agent's own branding stays in charge.
 */
export function brandFooter(doc, report, ctx) {
  const b = ctx.branding || {};
  const lic = licenseLine(b);
  const credit = !!(b.showCazaFooter || ctx.tier === 'free');
  const hasRange = !!(report.cma && report.listings && report.listings.some((l) => l.role === 'subject'));
  const aside = credit || ctx.footerNote ? el(doc, 'div', { class: 'footer-aside' },
    ctx.footerNote ? el(doc, 'div', { class: 'footer-note', text: ctx.footerNote }) : null,
    credit ? (ctx.print ? el(doc, 'div', { class: 'caza-footer', text: CAZA_REPORT_CREDIT })
      : el(doc, 'a', { class: 'caza-footer', href: 'https://usecaza.com/', target: '_blank', rel: 'noopener noreferrer', text: CAZA_REPORT_CREDIT })) : null) : null;
  return el(doc, 'footer', { class: `brand-footer${aside ? ' has-aside' : ''}` },
    el(doc, 'div', { class: 'footer-main' },
      lic ? el(doc, 'div', { class: 'license-line', text: lic }) : null,
      el(doc, 'div', { class: 'attribution', text: attributionFooter(report.source?.mls_name) }),
      hasRange ? el(doc, 'div', { class: 'footer-disclaimer', text: 'Suggested value ranges are an opinion of value, not an appraisal.' }) : null),
    aside);
}

const hasFlag = (l, path) => (l.flags || []).some((f) => f.severity === 'verify' && (f.field_path === path || f.field_path.startsWith(path + '.')));

/** Labelled value cell with optional verify underline / edited dot. */
export function kv(doc, label, value, { listing, path, cls } = {}) {
  const v = el(doc, 'dd', { class: ['kv-value', listing && path && hasFlag(listing, path) ? 'verify' : '', listing && path && (listing.edited_fields || []).includes(path) ? 'edited' : ''].filter(Boolean).join(' '), text: value, dataset: path ? { path } : null });
  return el(doc, 'div', { class: `kv ${cls || ''}`.trim() }, el(doc, 'dt', { text: label }), v);
}

export function specStrip(doc, l, view = { investor: true }) {
  const d = deriveMetrics(l);
  const items = [
    ['Beds', fmtNum(l.beds)], ['Baths', fmtBaths(l.baths_total)], ['SqFt', fmtNum(l.sqft)],
    ['Lot SqFt', fmtNum(l.lot_sqft)], ['Year Built', l.year_built ?? '—'], view.investor ? ['Units', d.units ?? '—'] : null,
    ['DOM / CDOM', `${l.dom ?? '—'} / ${l.cdom ?? '—'}`],
  ].filter(Boolean);
  return el(doc, 'dl', { class: 'spec-strip' }, items.map(([k, v]) => kv(doc, k, String(v))));
}

export function priceBlock(doc, l, view = { investor: true }) {
  const d = deriveMetrics(l);
  return el(doc, 'dl', { class: 'price-block' },
    kv(doc, l.prices.close != null ? 'Close Price' : 'List Price', fmtUSD(d.price_basis), { listing: l, path: l.prices.close != null ? 'prices.close' : 'prices.list' }),
    l.prices.close != null ? kv(doc, 'List Price', fmtUSD(l.prices.list), { listing: l, path: 'prices.list' }) : null,
    kv(doc, 'Original List', fmtUSD(l.prices.orig_list), { listing: l, path: 'prices.orig_list' }),
    kv(doc, '$/SqFt', fmtUSD(d.price_per_sqft, 2), { listing: l, path: 'prices.printed_price_per_sqft' }),
    view.investor ? kv(doc, '$/Unit', fmtUSD(d.price_per_unit), { listing: l, path: 'prices.printed_price_per_unit' }) : null,
    // v2.16.6 (B19): an active listing has no sale ratios or close date; the rows are left out instead of printing dashes.
    d.sale_to_list != null ? kv(doc, 'Sale / List', fmtPct(d.sale_to_list)) : null,
    d.sale_to_orig_list != null ? kv(doc, 'Sale / Orig List', fmtPct(d.sale_to_orig_list)) : null,
    l.dates && l.dates.close ? kv(doc, 'Close Date', fmtDate(l.dates.close)) : null);
}

export function investorCard(doc, l) {
  if (!l.income) return null;
  const d = deriveMetrics(l);
  const inc = l.income;
  const mix = unitMixTable(l);
  const card = el(doc, 'section', { class: 'card investor-card' }, el(doc, 'h3', { text: 'Investor snapshot' }));
  card.appendChild(el(doc, 'dl', { class: 'kv-grid' },
    kv(doc, 'Gross Scheduled Income', fmtUSD(inc.gsi), { listing: l, path: 'income.gsi' }),
    kv(doc, 'Gross Operating Income', fmtUSD(inc.goi), { listing: l, path: 'income.goi' }),
    kv(doc, 'Operating Expenses', fmtUSD(inc.op_exp), { listing: l, path: 'income.op_exp' }),
    kv(doc, 'NOI', fmtUSD(inc.noi === 0 ? null : inc.noi), { listing: l, path: 'income.noi' }), // v2.16.6: a 0 NOI is not reported
    kv(doc, 'Implied Cap Rate', fmtPct(d.implied_cap_rate)),
    kv(doc, 'GRM', fmtRatio(d.implied_grm)),
    inc.reported_cap_rate != null ? kv(doc, 'Reported Cap Rate', fmtPct(inc.reported_cap_rate)) : null,
    inc.rent_control != null ? kv(doc, 'Rent Control', inc.rent_control ? 'Yes' : 'No') : null));
  if (mix.lines.length) {
    const table = el(doc, 'table', { class: 'rent-roll' },
      el(doc, 'thead', {}, el(doc, 'tr', {}, ['Units', 'Type', 'Actual / unit', 'Pro forma / unit', 'Actual / mo', 'Pro forma / mo'].map((h) => el(doc, 'th', { scope: 'col', text: h })))),
      el(doc, 'tbody', {}, mix.lines.map((m, i) => el(doc, 'tr', {},
        el(doc, 'td', { text: String(m.count) }), el(doc, 'td', { text: unitTypeLabel(inc.unit_mix[i]) }),
        el(doc, 'td', { text: fmtUSD(m.actual_rent) }), el(doc, 'td', { text: fmtUSD(m.pro_forma_rent) }),
        el(doc, 'td', { text: fmtUSD(m.actual_monthly) }), el(doc, 'td', { text: fmtUSD(m.pro_forma_monthly) })))),
      el(doc, 'tfoot', {}, el(doc, 'tr', {}, el(doc, 'td', { text: String(mix.totals.count) }), el(doc, 'td', { text: 'Total' }),
        el(doc, 'td', { text: '' }), el(doc, 'td', { text: '' }),
        el(doc, 'td', { text: fmtUSD(d.actual_monthly_rent) }), el(doc, 'td', { text: fmtUSD(d.pro_forma_monthly_rent) }))));
    card.appendChild(table);
  }
  if (d.rent_upside != null) {
    const pct = Math.max(0, Math.min(1, d.rent_upside));
    card.appendChild(el(doc, 'div', { class: 'upside' },
      el(doc, 'div', { class: 'upside-label', text: `Rent upside ${fmtUSD(d.actual_monthly_rent)} → ${fmtUSD(d.pro_forma_monthly_rent)} / mo (${fmtPct(d.rent_upside)})` }),
      el(doc, 'div', { class: 'upside-bar' }, el(doc, 'div', { class: 'upside-fill', style: { '--fill': `${(pct * 100).toFixed(1)}%` } }))));
  }
  return card;
}

export function carryingCostsCard(doc, l) {
  // v2.16.6 (B19): $0 or blank cost items are left out, and the card is not shown when nothing is left.
  const items = (l.carrying_costs?.items || []).filter((it) => it && typeof it.amount === 'number' && Number.isFinite(it.amount) && it.amount !== 0);
  const cc = l.carrying_costs || {};
  const d = deriveMetrics(l);
  const total = d.annual_carrying_cost != null && d.annual_carrying_cost !== 0 ? d.annual_carrying_cost : null;
  if (!items.length && cc.tax_rate == null && cc.tax_deductible_share == null && total == null) return null;
  return el(doc, 'section', { class: 'card costs-card' }, el(doc, 'h3', { text: 'Carrying costs' }),
    el(doc, 'dl', { class: 'kv-grid' },
      items.map((it) => kv(doc, it.label_raw || it.kind, `${fmtUSD(it.amount)} ${it.period.replace('_', ' ')}${it.included_in_tax_bill ? ' (on tax bill)' : ''}`)),
      cc.tax_rate != null ? kv(doc, 'Tax rate', fmtPct(cc.tax_rate, 3)) : null,
      cc.tax_deductible_share != null ? kv(doc, 'Tax-deductible share', fmtPct(cc.tax_deductible_share, 0)) : null,
      total != null ? kv(doc, 'Est. annual carrying cost', fmtUSD(total), { cls: 'total' }) : null));
}

export function regionalChips(doc, l, { mode } = {}) {
  const agent = mode === 'agent';
  // Client views never show compensation fields or a blank-masked label (v2.16.3), and never expose the raw key.
  // v2.16.6 (B18): one chip per field, also for reports saved before the derive step skipped a printed Prop 13 note.
  const fields = dedupeRegionalFields(agent ? (l.regional_fields || []) : clientRegionalFields(l.regional_fields).filter((f) => f.client_visible));
  if (!fields.length) return null;
  return el(doc, 'div', { class: 'regional-chips' }, fields.map((f) => {
    const v = typeof f.value === 'boolean' ? (f.value ? 'Yes' : 'No') : f.value == null ? '' : String(f.value);
    const notShared = !f.client_visible || (agent && isCompensationField(f));
    return el(doc, 'span', { class: `chip regional sev-${f.severity}${notShared ? ' hidden-client' : ''}`, ...(agent ? { title: notShared ? `${f.key} (agent only, not in client copies)` : f.key } : {}) },
      el(doc, 'strong', { text: f.label }), f.value_type === 'text' && v.length > 60 ? null : (v ? `: ${v}` : ''),
      f.value_type === 'text' && v.length > 60 ? el(doc, 'span', { class: 'chip-note', text: `: ${v}` }) : null);
  }));
}

export function remarksBlock(doc, l) {
  if (!l.public_remarks && !(l.feature_bullets || []).length) return null;
  return el(doc, 'section', { class: 'card remarks-card' }, el(doc, 'h3', { text: 'Highlights' }),
    (l.feature_bullets || []).length ? el(doc, 'ul', { class: 'bullets' }, l.feature_bullets.map((b) => el(doc, 'li', { text: b }))) : null,
    l.public_remarks ? el(doc, 'p', { class: 'remarks', text: l.public_remarks }) : null);
}

export function saleTermsBlock(doc, l) {
  if (!l.sale_terms) return null; // Tier 2: absent unless toggled visible
  const st = l.sale_terms;
  return el(doc, 'dl', { class: 'kv-grid sale-terms' },
    kv(doc, 'Buyer financing', st.buyer_financing || '—'),
    kv(doc, 'Concessions', fmtUSD(st.concessions_amount)),
    st.concessions_notes ? kv(doc, 'Concession notes', st.concessions_notes) : null);
}

const AGENT_FIELDS = [['private_remarks', 'Private remarks'], ['showing_instructions', 'Showing instructions'], ['lockbox', 'Lockbox'],
  ['compensation', 'Compensation'], ['offer_instructions', 'Offer instructions'], ['owner_contact', 'Owner contact'], ['occupant_contact', 'Occupant contact']];

/** Red-bordered Tier 1 block. Rendered ONLY in Agent Mode (client projections have no agent_only at all). */
export function agentOnlyBlock(doc, l, ctx) {
  if (ctx.mode !== 'agent' || !l.agent_only) return null;
  const ao = l.agent_only;
  const rows = AGENT_FIELDS.filter(([k]) => ao[k]).map(([k, label]) => kv(doc, label, ao[k]));
  for (const [k, v] of Object.entries(ao.other || {})) rows.push(kv(doc, k, v));
  if (!rows.length) return null;
  return el(doc, 'section', { class: 'agent-only-block', role: 'note', 'aria-label': AGENT_ONLY_TITLE },
    el(doc, 'div', { class: 'agent-only-title', text: AGENT_ONLY_TITLE }), el(doc, 'dl', { class: 'kv-grid' }, rows));
}

export function flagsList(doc, l) {
  const flags = (l.flags || []).filter((f) => f.severity === 'verify');
  if (!flags.length) return null;
  return el(doc, 'ul', { class: 'flags' }, flags.map((f) => el(doc, 'li', { class: 'flag verify', dataset: { code: f.code }, text: f.message })));
}

/** Quiet actions on the expanded detail card (compiler only): Use as subject · Remove from report. */
function cardActions(doc, l, ctx) {
  if (ctx.print || l.role === 'subject') return null;
  const promote = typeof ctx.onPromote === 'function';
  const remove = typeof ctx.onRemove === 'function' && ctx.canRemove !== false;
  if (!promote && !remove) return null;
  return el(doc, 'div', { class: 'card-actions' },
    promote ? el(doc, 'button', { type: 'button', class: 'btn text small-btn card-promote', dataset: { promote: l.uid }, title: 'Price this property from the other listings (CMA)', text: 'Use as subject', on: { click: (e) => { if (e && e.stopPropagation) e.stopPropagation(); ctx.onPromote(l.uid); } } }) : null,
    remove ? el(doc, 'button', { type: 'button', class: 'btn text small-btn card-remove', dataset: { remove: l.uid }, 'aria-label': `Remove ${displayAddress(l.address) || 'this listing'} from report`, text: 'Remove from report', on: { click: (e) => { if (e && e.stopPropagation) e.stopPropagation(); ctx.onRemove(l.uid); } } }) : null);
}

/** Full listing card: used by single-property view, multi-listing drawer and print appendix. */
export function listingCard(doc, l, ctx) {
  const view = ctx.view || resolveView({ listings: [l] });
  return el(doc, 'article', { class: 'listing-card', dataset: { uid: l.uid } },
    el(doc, 'div', { class: `hero${l.photo ? ' has-photo' : ''}` },
      el(doc, 'div', { class: 'pin-badge', text: String(l.index) }),
      l.photo ? listingThumb(doc, l, { cls: 'hero-photo' }) : null,
      el(doc, 'div', { class: 'hero-text' },
        el(doc, 'h2', { class: 'address', text: displayAddress(l.address) }),
        el(doc, 'div', { class: 'city', text: cityStateZip(l.address) }),
        el(doc, 'div', { class: 'meta' }, statusChip(doc, l.status), ` ${propertyTypeLabel(l.property_type)}`, l.listing_id ? ' · ' : '', l.listing_id ? el(doc, 'span', { class: 'mls-id', text: `MLS # ${l.listing_id}` }) : null)),
      el(doc, 'div', { class: 'hero-price', text: fmtUSD(deriveMetrics(l).price_basis) })),
    cardActions(doc, l, ctx),
    specStrip(doc, l, view),
    priceBlock(doc, l, view),
    ctx.showFlags ? flagsList(doc, l) : null,
    view.investor ? investorCard(doc, l) : null,
    carryingCostsCard(doc, l),
    regionalChips(doc, l, ctx),
    saleTermsBlock(doc, l),
    remarksBlock(doc, l),
    agentOnlyBlock(doc, l, ctx),
    // Closed / sold (and leased) listings omit "Listing courtesy of" (owner decision, Dec 22, 2026); on-market listings keep it.
    GROUP_OF_STATUS[l.status] === 'closed' ? null
      : el(doc, 'div', { class: 'listing-attribution', text: ['Listing courtesy of', l.attribution.listing_office || 'the listing brokerage', l.attribution.listing_agent ? `(${l.attribution.listing_agent})` : ''].filter(Boolean).join(' ') }));
}
