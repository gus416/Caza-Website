/**
 * mls/views/tour.js — Buyer Tour Mode cards (V2-PLAN §2.6). Single column, mobile-first (360 px), tap targets ≥ 44 px.
 * Each card: stop number, photo, price, beds/baths/sqft, address, status chip, "Open in Maps" (plain link, noopener).
 *  - Compiler: ▲ / ▼ reorder (order_source 'manual').
 *  - Share viewer: Favorite / Maybe / Pass + a note (≤ 280 chars), with the privacy line under the note box.
 *  - PDF: read-only list in stop order.
 * Client notes are untrusted text: rendered with textContent only. DOM-safe: el()/textContent only.
 */
import { el } from './dom.js';
import { listingThumb, statusChip, removeButton } from './common.js';
import { deriveMetrics, hoaMonthly } from '../derive.js';
import { fmtUSD, fmtNum, fmtBaths, displayAddress, cityStateZip } from '../format.js';
import { mapsLink } from '../tour.js';

export const FEEDBACK_CHOICES = Object.freeze([['favorite', 'Favorite'], ['maybe', 'Maybe'], ['pass', 'Pass']]);
export const NOTE_MAX = 280;

/** One line of facts already on the listing (print card): lot, year built, days on market, HOA. Missing ones are skipped. */
const facts = (l) => {
  const hoa = hoaMonthly(l);
  return [l.lot_sqft != null ? `Lot ${fmtNum(l.lot_sqft)} SqFt` : '', l.year_built != null ? `Built ${l.year_built}` : '',
    l.dom != null ? `${fmtNum(l.dom)} ${l.dom === 1 ? 'day' : 'days'} on market` : '', hoa != null ? `HOA ${fmtUSD(hoa)}/mo` : ''].filter(Boolean).join(' · ');
};

const specs = (l) => [l.beds != null ? `${fmtNum(l.beds)} bd` : '', l.baths_total != null ? `${fmtBaths(l.baths_total)} ba` : '', l.sqft != null ? `${fmtNum(l.sqft)} SqFt` : ''].filter(Boolean).join(' · ');

/**
 * @param {Document} doc
 * @param {object} report projection
 * @param {{order:string[]}} tour
 * @param {object} ctx {print, interactive (compiler reorder), feedback (viewer): {uid:{choice,note}}, onMove(uid,delta),
 *                      onFeedback(uid,{choice,note}), onOpenMaps(uid), brokerName, orderSource,
 *                      noHead (v2.16.4: the report section head already says "4 stops · …", so the list drops its own)}
 */
export function tourCards(doc, report, tour, ctx = {}) {
  const byUid = new Map((report.listings || []).map((l) => [l.uid, l]));
  const stops = (tour && tour.order ? tour.order : []).map((u) => byUid.get(u)).filter(Boolean);
  if (!stops.length) return el(doc, 'p', { class: 'tour-empty muted', text: 'No active listings to tour in this report.' });
  // Print: two columns of stop cards on letter when there are more than 4 stops; one column otherwise.
  const list = el(doc, 'ol', { class: `tour-list${ctx.print && stops.length > 4 ? ' cols-2' : ''}` });
  stops.forEach((l, i) => list.appendChild(tourCard(doc, l, i + 1, stops.length, ctx)));
  return el(doc, 'section', { class: `tour-block${ctx.print ? ' print' : ''}` },
    ctx.noHead ? null : el(doc, 'div', { class: 'tour-head' },
      el(doc, 'h2', { class: 'tour-title', text: 'Buyer tour' }),
      el(doc, 'span', { class: 'tour-sub', text: `${stops.length} stop${stops.length === 1 ? '' : 's'} · ${ctx.orderSource === 'manual' ? 'Order set by your agent' : 'Suggested order'}` })),
    list);
}

function tourCard(doc, l, n, total, ctx) {
  const d = deriveMetrics(l);
  const fb = (ctx.feedback && ctx.feedback[l.uid]) || {};
  // No photo → no big initials tile: the media cell collapses to the stop badge beside the price (v2.16.4).
  const photo = !!(l.photo && l.photo.data_url);
  const maps = ctx.print ? '' : mapsLink(l);
  const card = el(doc, 'li', { class: `tour-card${photo ? '' : ' no-photo'}${fb.choice ? ` fb-${fb.choice}` : ''}`, dataset: { uid: l.uid, stop: String(n) } },
    el(doc, 'div', { class: 'tour-media' },
      photo ? listingThumb(doc, l, { cls: 'tour-photo' }) : null,
      el(doc, 'span', { class: 'tour-stop', 'aria-label': `Stop ${n}`, text: String(n) }),
      ctx.print ? null : removeButton(doc, l, ctx, { cls: 'row-remove card-x' })),
    el(doc, 'div', { class: 'tour-body' },
      el(doc, 'div', { class: 'tour-row' },
        el(doc, 'span', { class: 'tour-price', text: fmtUSD(d.price_basis) }),
        statusChip(doc, l.status)),
      el(doc, 'div', { class: 'tour-addr', text: displayAddress(l.address) || '(no address)' }),
      el(doc, 'div', { class: 'tour-city', text: cityStateZip(l.address) }),
      specs(l) ? el(doc, 'div', { class: 'tour-specs', text: specs(l) }) : null,
      ctx.print && facts(l) ? el(doc, 'div', { class: 'tour-facts', text: facts(l) }) : null,
      // Print: an empty ruled area so the buyer can write during the tour.
      ctx.print ? el(doc, 'div', { class: 'tour-notes', 'aria-hidden': 'true' }, el(doc, 'span', { class: 'tour-notes-label', text: 'Notes' })) : null,
      ctx.print || (!maps && !ctx.interactive) ? null : el(doc, 'div', { class: 'tour-links' },
        // v2.16.6 (B20): no "Open in Maps" without a map pin or a street address (it opened an empty search).
        maps ? el(doc, 'a', { class: 'btn ghost tour-maps', href: maps, target: '_blank', rel: 'noopener noreferrer', text: 'Open in Maps',
          on: ctx.onOpenMaps ? { click: () => ctx.onOpenMaps(l.uid) } : null }) : null,
        ctx.interactive ? el(doc, 'span', { class: 'tour-move' },
          el(doc, 'button', { type: 'button', class: 'btn text move-btn', 'aria-label': `Move stop ${n} earlier`, disabled: n === 1 ? true : null, text: '▲', on: { click: () => ctx.onMove && ctx.onMove(l.uid, -1) } }),
          el(doc, 'button', { type: 'button', class: 'btn text move-btn', 'aria-label': `Move stop ${n} later`, disabled: n === total ? true : null, text: '▼', on: { click: () => ctx.onMove && ctx.onMove(l.uid, 1) } })) : null),
      ctx.onFeedback && !ctx.print ? feedbackControls(doc, l, fb, ctx) : null));
  return card;
}

/** Love / Maybe / Pass + note (share viewer). Also used by the property cards grid when Buyer Tour is on. */
export function feedbackControls(doc, l, fb, ctx) {
  const group = el(doc, 'div', { class: 'fb-choices', role: 'group', 'aria-label': 'Your rating' });
  const note = el(doc, 'textarea', { class: 'fb-note', rows: '2', maxlength: String(NOTE_MAX), placeholder: 'Add a note for your agent', 'aria-label': 'Note for your agent' });
  note.value = fb.note || '';
  const status = el(doc, 'span', { class: 'fb-status', role: 'status' });
  let choice = fb.choice || null;
  const send = () => ctx.onFeedback(l.uid, { choice, note: String(note.value || '').slice(0, NOTE_MAX) }, status);
  for (const [k, label] of FEEDBACK_CHOICES) {
    const b = el(doc, 'button', { type: 'button', class: `fb-btn fb-${k}${choice === k ? ' on' : ''}`, 'aria-pressed': choice === k ? 'true' : 'false', dataset: { choice: k }, text: label });
    b.addEventListener('click', () => {
      choice = choice === k ? null : k;
      for (const x of group.querySelectorAll('.fb-btn')) { const on = x.getAttribute('data-choice') === choice; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on ? 'true' : 'false'); }
      send();
    });
    group.appendChild(b);
  }
  let t = null;
  note.addEventListener('input', () => { clearTimeout(t); t = setTimeout(send, 700); });
  note.addEventListener('blur', () => { clearTimeout(t); send(); });
  return el(doc, 'div', { class: 'fb-wrap' }, group, note,
    el(doc, 'div', { class: 'fb-foot' },
      el(doc, 'span', { class: 'fb-privacy', text: `Your ratings and notes are shared with ${ctx.brokerName || 'your agent'}.` }), status));
}
