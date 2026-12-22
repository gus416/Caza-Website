/**
 * mls/views/commentary.js — Broker's Take block (V2-PLAN §2.5). Three plain-text points (≤ 220 chars each).
 *  - Compiler (interactive): three <textarea> fields (no rich text, no contenteditable), "Draft from report numbers"
 *    (deterministic, offline, grounded by construction), "Draft with AI" (mls-extract draft_take, when the backend is
 *    available), Clear; soft grounding warnings for figures that are not in the report.
 *  - PDF / share viewer: read-only bullets; hidden entirely when empty.
 * DOM-safe: el()/textContent only.
 */
import { el } from './dom.js';
import { hasCommentary, MAX_BULLETS, MAX_BULLET_CHARS } from '../commentary.js';

const LABEL = "Broker's Take";

/**
 * @param {Document} doc
 * @param {object} report projection with report.commentary
 * @param {object} ctx {print, interactive, editing, warnings:[{bullet, token, reason}], aiAvailable, aiBusy,
 *                      onChange(bullets), onDraft(), onDraftAi(), onClear(), onEdit(), onDone(), brokerName}
 */
export function commentaryBlock(doc, report, ctx = {}) {
  const c = report.commentary;
  const has = hasCommentary(c);
  const interactive = !!ctx.interactive && !ctx.print;
  if (!interactive) {
    if (!has) return null;
    // Read-only (PDF / share link): editorial market note with the agent's attribution.
    return el(doc, 'section', { class: 'take-block take-note', 'aria-label': LABEL },
      el(doc, 'div', { class: 'take-head' },
        el(doc, 'div', { class: 'take-heading' },
          el(doc, 'div', { class: 'take-eyebrow', text: 'Market commentary' }),
          el(doc, 'h2', { class: 'take-title', text: LABEL })),
        ctx.brokerName ? el(doc, 'span', { class: 'take-by', text: `Prepared by ${ctx.brokerName}` }) : null),
      el(doc, 'ul', { class: 'take-list' }, c.bullets.filter((b) => b && b.trim()).map((b) => el(doc, 'li', { text: b }))));
  }
  if (!has && !ctx.editing) {
    return el(doc, 'section', { class: 'take-block take-collapsed' },
      el(doc, 'div', { class: 'take-head' },
        el(doc, 'div', {},
          el(doc, 'h2', { class: 'take-title', text: LABEL }),
          el(doc, 'div', { class: 'take-hint', text: 'Up to 3 short points for your client, shown at the top of the report, PDF and share link.' })),
        el(doc, 'div', { class: 'take-actions' },
          el(doc, 'button', { type: 'button', class: 'btn ghost small-btn', id: 'take-draft-btn', text: 'Draft from report numbers', on: { click: () => ctx.onDraft && ctx.onDraft() } }),
          el(doc, 'button', { type: 'button', class: 'btn text small-btn', id: 'take-write-btn', text: 'Write my own', on: { click: () => ctx.onEdit && ctx.onEdit() } }))));
  }
  if (!ctx.editing) {
    return el(doc, 'section', { class: 'take-block' },
      el(doc, 'div', { class: 'take-head' },
        el(doc, 'h2', { class: 'take-title', text: LABEL }),
        el(doc, 'div', { class: 'take-actions' },
          c.grounded ? el(doc, 'span', { class: 'take-badge', title: 'Every figure matches a number in this report', text: 'Figures checked' }) : null,
          el(doc, 'button', { type: 'button', class: 'btn text small-btn', id: 'take-edit-btn', text: 'Edit', on: { click: () => ctx.onEdit && ctx.onEdit() } }))),
      el(doc, 'ul', { class: 'take-list' }, c.bullets.filter((b) => b && b.trim()).map((b) => el(doc, 'li', { text: b }))),
      warningList(doc, ctx.warnings));
  }
  const bullets = (c && Array.isArray(c.bullets) ? c.bullets : []).slice(0, MAX_BULLETS);
  while (bullets.length < MAX_BULLETS) bullets.push('');
  const areas = [];
  const fields = bullets.map((b, i) => {
    const counter = el(doc, 'span', { class: 'take-count', text: `${(b || '').length}/${MAX_BULLET_CHARS}` });
    const ta = el(doc, 'textarea', { class: 'take-input', rows: '2', maxlength: String(MAX_BULLET_CHARS), 'aria-label': `${LABEL} point ${i + 1}`, placeholder: i === 0 ? 'e.g. Sold prices ranged from $1.1M to $1.4M.' : '', dataset: { bullet: String(i) } });
    ta.value = b || '';
    if (!ta.value && b) ta.textContent = b;
    ta.addEventListener('input', () => {
      counter.textContent = `${String(ta.value).length}/${MAX_BULLET_CHARS}`;
      ctx.onChange && ctx.onChange(areas.map((a) => String(a.value || '')));
    });
    areas.push(ta);
    return el(doc, 'div', { class: 'take-field' }, el(doc, 'span', { class: 'take-num', text: String(i + 1) }), ta, counter);
  });
  return el(doc, 'section', { class: 'take-block editing' },
    el(doc, 'div', { class: 'take-head' },
      el(doc, 'h2', { class: 'take-title', text: LABEL }),
      el(doc, 'div', { class: 'take-actions' },
        el(doc, 'button', { type: 'button', class: 'btn text small-btn', id: 'take-draft-btn', text: 'Draft from report numbers', on: { click: () => ctx.onDraft && ctx.onDraft() } }),
        el(doc, 'button', { type: 'button', class: 'btn text small-btn', id: 'take-ai-btn', text: ctx.aiBusy ? 'Drafting…' : 'Draft with AI', disabled: ctx.aiBusy ? true : null,
          title: ctx.aiAvailable ? 'Sends numbers only (no addresses, remarks or names) to CAZA’s AI service' : 'The AI draft needs CAZA’s online service, which isn’t available yet', on: { click: () => ctx.onDraftAi && ctx.onDraftAi() } }),
        el(doc, 'button', { type: 'button', class: 'btn text small-btn', id: 'take-clear-btn', text: 'Clear', on: { click: () => ctx.onClear && ctx.onClear() } }),
        el(doc, 'button', { type: 'button', class: 'btn ghost small-btn', id: 'take-done-btn', text: 'Done', on: { click: () => ctx.onDone && ctx.onDone() } }))),
    el(doc, 'div', { class: 'take-fields' }, fields),
    warningList(doc, ctx.warnings),
    el(doc, 'p', { class: 'take-hint', text: 'Plain text only. Figures are checked against this report; spelled-out numbers, predictions and neighborhood characterizations are flagged.' }));
}

const REASONS = { not_in_facts: 'isn’t a figure in this report', spelled_number: 'is a spelled-out number (use digits)', blocked_phrase: 'reads as a prediction or steering language' };

function warningList(doc, warnings) {
  if (!warnings || !warnings.length) return null;
  return el(doc, 'ul', { class: 'take-warnings', role: 'status' }, warnings.slice(0, 6).map((w) =>
    el(doc, 'li', { text: `Point ${w.bullet + 1}: “${w.token}” ${REASONS[w.reason] || 'needs a check'}.` })));
}
