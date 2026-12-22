/**
 * mls/views/legend.js — status legend + filter chips (V2-PLAN §2.4). Shown on the compiler map, the PDF map and the
 * share viewer; only the groups present in the report appear. Every chip carries its glyph, so color is never the only
 * signal. DOM-safe: el()/textContent only.
 */
import { el } from './dom.js';
import { legendItems } from '../status-style.js';

/**
 * @param {Document} doc
 * @param {object[]} listings
 * @param {object} palette statusPalette(theme)
 * @param {{filter?:Set<string>|string[], onToggle?:(group:string)=>void, print?:boolean}} [opts]
 */
export function statusLegend(doc, listings, palette, opts = {}) {
  const items = legendItems(listings, palette);
  if (!items.length) return null;
  const filter = opts.filter instanceof Set ? opts.filter : new Set(opts.filter || []);
  const interactive = !opts.print && typeof opts.onToggle === 'function';
  const node = el(doc, 'div', { class: `status-legend${interactive ? ' interactive' : ''}`, role: interactive ? 'group' : null, 'aria-label': 'Map legend' });
  if (interactive) node.appendChild(el(doc, 'span', { class: 'legend-label', text: 'Show' }));
  for (const it of items) {
    const on = !filter.size || filter.has(it.group) || it.group === 'subject';
    const parts = [
      el(doc, 'span', { class: 'legend-pin', style: { '--pin': it.color }, 'aria-hidden': 'true', text: it.glyph }),
      el(doc, 'span', { class: 'legend-text', text: it.label }),
      el(doc, 'span', { class: 'legend-count', text: String(it.count) }),
    ];
    if (interactive && it.group !== 'subject') {
      node.appendChild(el(doc, 'button', { type: 'button', class: `legend-chip${on ? ' on' : ' off'}`, dataset: { group: it.group }, 'aria-pressed': on ? 'true' : 'false',
        title: on ? `Hide ${it.label.toLowerCase()} listings` : `Show ${it.label.toLowerCase()} listings`, on: { click: () => opts.onToggle(it.group) } }, parts));
    } else {
      node.appendChild(el(doc, 'span', { class: 'legend-chip on', dataset: { group: it.group } }, parts));
    }
  }
  return node;
}
