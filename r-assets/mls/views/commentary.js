/**
 * mls/views/commentary.js — Agent Notes block (optional, typed by the agent, blank by default).
 *  - Compiler (interactive): a compact label + one plain <textarea> (no rich text, no contenteditable). Each line is
 *    one paragraph (max 3 × 220 chars). Clear empties it. Nothing is ever drafted or filled in for the agent.
 *  - Report screen / PDF / share viewer: read-only note with the agent's paragraphs; NOT rendered at all when blank
 *    (and legacy generated filler counts as blank, see mls/commentary.js).
 * DOM-safe: el()/textContent only.
 */
import { el } from './dom.js';
import { hasCommentary, notesParagraphs, notesText, notesOverLimit, MAX_BULLETS, MAX_BULLET_CHARS, MAX_NOTES_CHARS } from '../commentary.js';

export const NOTES_LABEL = 'Agent Notes';
export const NOTES_PLACEHOLDER = 'Add optional notes for your client...';

/**
 * @param {Document} doc
 * @param {object} report projection with report.commentary
 * @param {object} ctx {print, interactive, onChange(text), onClear(), brokerName}
 */
export function commentaryBlock(doc, report, ctx = {}) {
  const c = report.commentary;
  const has = hasCommentary(c);
  const interactive = !!ctx.interactive && !ctx.print;
  if (!interactive) {
    if (!has) return null;
    // Read-only (report screen, PDF, share link): the agent's own note with attribution.
    return el(doc, 'section', { class: 'take-block take-note', 'aria-label': NOTES_LABEL },
      el(doc, 'div', { class: 'take-head' },
        el(doc, 'h2', { class: 'take-title', text: NOTES_LABEL }),
        ctx.brokerName ? el(doc, 'span', { class: 'take-by', text: `Prepared by ${ctx.brokerName}` }) : null),
      el(doc, 'div', { class: 'take-text' }, notesParagraphs(c).map((p) => el(doc, 'p', { text: p }))));
  }
  // Compiler editor: always the same compact field, blank or filled.
  const text = notesText(c);
  const counter = el(doc, 'span', { class: 'take-count', text: `${text.length}/${MAX_NOTES_CHARS}` });
  const limit = el(doc, 'span', { class: 'take-limit', role: 'status', text: '' });
  const ta = el(doc, 'textarea', { class: 'take-input', id: 'agent-notes-input', rows: has ? '3' : '2', maxlength: String(MAX_NOTES_CHARS),
    'aria-label': NOTES_LABEL, placeholder: NOTES_PLACEHOLDER });
  ta.value = text;
  if (!ta.value && text) ta.textContent = text;
  const clearBtn = el(doc, 'button', { type: 'button', class: 'btn text small-btn', id: 'take-clear-btn', text: 'Clear', hidden: has ? null : true,
    on: { click: () => ctx.onClear && ctx.onClear() } });
  const section = el(doc, 'section', { class: `take-block take-editor${has ? ' has-notes' : ' is-empty'}` },
    el(doc, 'div', { class: 'take-head' },
      el(doc, 'label', { class: 'take-title', for: 'agent-notes-input', text: NOTES_LABEL }),
      el(doc, 'span', { class: 'take-hint', text: 'Optional. Shown on the report, PDF and share link only when filled in.' }),
      el(doc, 'div', { class: 'take-actions' }, clearBtn)),
    ta,
    el(doc, 'div', { class: 'take-foot' }, limit, counter));
  ta.addEventListener('input', () => {
    const v = String(ta.value || '');
    counter.textContent = `${v.length}/${MAX_NOTES_CHARS}`;
    limit.textContent = notesOverLimit(v) ? `Up to ${MAX_BULLETS} lines of ${MAX_BULLET_CHARS} characters each are kept.` : '';
    const filled = !!v.trim();
    section.classList.toggle('has-notes', filled);
    section.classList.toggle('is-empty', !filled);
    clearBtn.hidden = !filled;
    ctx.onChange && ctx.onChange(v);
  });
  return section;
}
