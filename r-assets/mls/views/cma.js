/**
 * mls/views/cma.js — Subject Property + Suggested Value Range block (V2-PLAN §2.3). Shared by the compiler (interactive:
 * comp include/exclude, manual range, edit/remove subject), the Branded PDF and the share viewer (read-only).
 * Always ends with the fixed line "Suggested range based on the comparables shown. Not an appraisal."
 * DOM-safe: el()/textContent only.
 */
import { el } from './dom.js';
import { statusChip } from './common.js';
import { CMA_DISCLAIMER, BASIS_LABELS, BASIS_NOTES, SANITY_NOTES, prefsChanged, capInputsText, subjectFacts } from '../cma.js';
import { fmtUSD, fmtNum, fmtPct, displayAddress, cityStateZip, propertyTypeLabel } from '../format.js';
import { deriveMetrics, unitsOf } from '../derive.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const SOURCE_LABELS = { manual: 'Set by your agent', printed: 'From the MLS CMA', caza_computed: 'Computed from the comparables' };

function subjectSpecs(s) {
  const units = unitsOf(s);
  const inc = s.income || {};
  return [
    s.beds != null ? `${fmtNum(s.beds)} bd` : '', s.baths_total != null ? `${fmtNum(s.baths_total, s.baths_total % 1 ? 1 : 0)} ba` : '',
    s.sqft != null ? `${fmtNum(s.sqft)} SqFt` : '', s.year_built != null ? `Built ${s.year_built}` : '',
    units != null && units >= 2 ? `${units} units` : '', isNum(inc.noi) ? `NOI ${fmtUSD(inc.noi)}` : '', !isNum(inc.noi) && isNum(inc.gsi) ? `GSI ${fmtUSD(inc.gsi)}` : '',
  ].filter(Boolean).join(' · ');
}

const indicatorValue = (basis, v) => fmtUSD(v);

/** Range bar: low–high track with the midpoint marked. */
function rangeBar(doc, p) {
  return el(doc, 'div', { class: 'range-bar', 'aria-hidden': 'true' },
    el(doc, 'div', { class: 'range-track' }, el(doc, 'div', { class: 'range-fill' }), el(doc, 'div', { class: 'range-mid' })));
}

/**
 * @param {Document} doc
 * @param {object} report projection (client or agent) with report.cma (see mls/cma.js buildCmaBlock)
 * @param {object} ctx {print, interactive, onEditSubject, onRemoveSubject, onToggleComp(uid), onResetComps, onManualPrice(p|null)}
 */
export function cmaBlock(doc, report, ctx = {}) {
  const cma = report.cma;
  const subject = (report.listings || []).find((l) => l.role === 'subject');
  if (!subject || !cma) return null;
  const interactive = !!ctx.interactive && !ctx.print;
  const sp = cma.suggested_price && isNum(cma.suggested_price.mid) ? cma.suggested_price : null;
  const comps = (report.listings || []).filter((l) => l.role !== 'subject');
  const used = new Set(cma.comps_used || []);
  const weak = new Set(cma.weak_comps || []);
  const head = el(doc, 'div', { class: 'cma-head' },
    el(doc, 'div', {},
      el(doc, 'div', { class: 'section-eyebrow', text: 'Subject property' }),
      el(doc, 'h2', { class: 'cma-title', text: 'Suggested value range' })),
    interactive ? el(doc, 'div', { class: 'cma-actions' },
      el(doc, 'button', { type: 'button', class: 'btn text small-btn', dataset: { action: 'edit-subject' }, text: 'Edit subject', on: { click: () => ctx.onEditSubject && ctx.onEditSubject() } }),
      el(doc, 'button', { type: 'button', class: 'btn text small-btn', dataset: { action: 'remove-subject' }, text: 'Remove', on: { click: () => ctx.onRemoveSubject && ctx.onRemoveSubject() } })) : null);

  const subjCard = el(doc, 'div', { class: 'cma-subject' },
    el(doc, 'span', { class: 'pin-badge subject-badge', 'aria-label': 'Subject', text: '★' }),
    el(doc, 'div', { class: 'cma-subject-text' },
      el(doc, 'div', { class: 'cma-subject-addr', text: displayAddress(subject.address) || 'Subject property' }),
      el(doc, 'div', { class: 'cma-subject-city', text: [cityStateZip(subject.address), propertyTypeLabel(subject.property_type)].filter((x) => x && x !== '—').join(' · ') }),
      el(doc, 'div', { class: 'cma-subject-specs', text: subjectSpecs(subject) || 'Add square footage (and units / NOI for income property) to compute a range.' })));

  const range = rangeCard(doc, report, ctx);
  const ind = indicatorTable(doc, cma, { subject, edit: interactive ? ctx : null });

  let picker = null;
  if (interactive && comps.length) {
    picker = el(doc, 'details', { class: 'comp-picker', open: ctx.pickerOpen ? true : null },
      el(doc, 'summary', { text: `Comps used in the range (${used.size} of ${comps.length})` }),
      el(doc, 'div', { class: 'comp-picker-list' }, comps.map((l) => {
        const cb = el(doc, 'input', { type: 'checkbox', dataset: { compUid: l.uid }, on: { change: () => ctx.onToggleComp && ctx.onToggleComp(l.uid) } });
        cb.checked = used.has(l.uid);
        const d = deriveMetrics(l);
        return el(doc, 'label', { class: `comp-pick${weak.has(l.uid) ? ' weak' : ''}` }, cb,
          el(doc, 'span', { class: 'comp-pick-idx', text: `#${l.index}` }),
          el(doc, 'span', { class: 'comp-pick-addr', text: displayAddress(l.address) || '(no address)' }),
          statusChip(doc, l.status),
          el(doc, 'span', { class: 'comp-pick-price', text: fmtUSD(d.price_basis) }),
          weak.has(l.uid) ? el(doc, 'span', { class: 'weak-tag', title: 'Square footage differs from the subject by more than 25%', text: 'weak comp' }) : null);
      })),
      el(doc, 'div', { class: 'comp-picker-foot' },
        el(doc, 'button', { type: 'button', class: 'btn text small-btn', dataset: { action: 'auto-comps' }, text: 'Use automatic selection', on: { click: () => ctx.onResetComps && ctx.onResetComps() } }),
        manualRangeEditor(doc, cma, ctx)));
  } else if (!interactive && weak.size) {
    picker = el(doc, 'p', { class: 'cma-note', text: `Weak comps (size differs by more than 25%): ${comps.filter((l) => weak.has(l.uid)).map((l) => `#${l.index}`).join(', ')}.` });
  }

  return el(doc, 'section', { class: 'cma-block', dataset: { basis: cma.basis_note || 'insufficient' } },
    head,
    el(doc, 'div', { class: 'cma-grid' }, subjCard, range),
    ind,
    picker,
    el(doc, 'p', { class: 'cma-basis', text: BASIS_NOTES[cma.basis_note] || '' }),
    el(doc, 'p', { class: 'cma-disclaimer', text: CMA_DISCLAIMER }));
}

/**
 * Suggested value range card (low · midpoint · high, range bar, source line, $/SqFt · $/Unit · cap at the midpoint).
 * ctx.onEditRange(key, value|null) (screen, CMA view): each number becomes click-to-edit; ctx.onResetRange → "Reset to computed".
 */
export function rangeCard(doc, report, ctx = {}) {
  const cma = report.cma || {};
  const subject = (report.listings || []).find((l) => l.role === 'subject') || {};
  const sp = cma.suggested_price && isNum(cma.suggested_price.mid) ? cma.suggested_price : null;
  if (!sp) {
    return el(doc, 'div', { class: 'cma-range empty' }, el(doc, 'p', { class: 'muted', text: BASIS_NOTES.insufficient + (cma.basis_note === 'insufficient' && subject.sqft == null ? ' Add the subject’s square footage.' : '') }));
  }
  const metrics = [];
  if (subject.sqft) metrics.push(['$/SqFt at midpoint', `${fmtUSD(sp.mid / subject.sqft)}`, cma.comp_medians && isNum(cma.comp_medians.ppsf) ? `comp median ${fmtUSD(cma.comp_medians.ppsf)}` : '']);
  const u = unitsOf(subject);
  if (u && u >= 2) metrics.push(['$/Unit at midpoint', fmtUSD(sp.mid / u), cma.comp_medians && isNum(cma.comp_medians.ppu) ? `comp median ${fmtUSD(cma.comp_medians.ppu)}` : '']);
  const sNoi = cma.cap_inputs && isNum(cma.cap_inputs.noi) ? cma.cap_inputs.noi : subjectFacts(subject).noi;
  if (isNum(sNoi) && sp.mid > 0) metrics.push(['Cap rate at midpoint', fmtPct(sNoi / sp.mid), cma.comp_medians && isNum(cma.comp_medians.cap) ? `comp median ${fmtPct(cma.comp_medians.cap)}` : '']);
  const editable = typeof ctx.onEditRange === 'function' && !ctx.print;
  const num = (k) => (editable ? editableNum(doc, k, sp[k], ctx.onEditRange) : el(doc, 'div', { class: 'range-num', text: fmtUSD(sp[k]) }));
  return el(doc, 'div', { class: 'cma-range' },
    el(doc, 'div', { class: 'range-values' },
      el(doc, 'div', { class: 'range-val low' }, el(doc, 'div', { class: 'range-label', text: 'Low' }), num('low')),
      el(doc, 'div', { class: 'range-val mid' }, el(doc, 'div', { class: 'range-label', text: 'Midpoint' }), num('mid')),
      el(doc, 'div', { class: 'range-val high' }, el(doc, 'div', { class: 'range-label', text: 'High' }), num('high'))),
    rangeBar(doc, sp),
    el(doc, 'div', { class: 'range-source' },
      `${SOURCE_LABELS[sp.source] || ''}${sp.source === 'caza_computed' ? ` · ${(cma.comps_used || []).length} comps` : ''}`,
      editable && sp.source === 'manual' && typeof ctx.onResetRange === 'function'
        ? el(doc, 'button', { type: 'button', class: 'btn text small-btn range-reset', dataset: { action: 'range-reset' }, text: 'Reset to computed', on: { click: () => ctx.onResetRange() } }) : null,
      editable && sp.source !== 'manual' ? el(doc, 'span', { class: 'range-hint', text: ' · Click a number to adjust it' }) : null),
    metrics.length ? el(doc, 'dl', { class: 'range-metrics' }, metrics.map(([k, v, m]) => el(doc, 'div', { class: 'kv' },
      el(doc, 'dt', { text: k }), el(doc, 'dd', { class: 'kv-value', text: v }), m ? el(doc, 'dd', { class: 'kv-sub', text: m }) : null))) : null);
}

/** A range number the agent can click and type over (Enter saves, Escape cancels, empty clears that end). */
function editableNum(doc, key, value, onEdit) {
  const btn = el(doc, 'button', { type: 'button', class: 'range-num range-edit', dataset: { rangeKey: key }, title: 'Click to adjust', text: fmtUSD(value) });
  btn.addEventListener('click', () => {
    const input = el(doc, 'input', { type: 'text', inputmode: 'numeric', class: 'range-input', 'aria-label': `${key === 'mid' ? 'Midpoint' : key === 'low' ? 'Low' : 'High'} value`, value: isNum(value) ? String(Math.round(value)) : '', autocomplete: 'off' });
    let done = false;
    const commit = (save) => {
      if (done) return; done = true;
      if (!save) { input.replaceWith(btn); return; }
      const raw = String(input.value || '').replace(/[$,\s]/g, '');
      const v = raw === '' ? null : Number(raw);
      if (raw !== '' && !(Number.isFinite(v) && v > 0)) { input.replaceWith(btn); return; }
      onEdit(key, v);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault && e.preventDefault(); commit(true); } else if (e.key === 'Escape') commit(false); });
    input.addEventListener('blur', () => commit(true));
    btn.replaceWith(input);
    if (input.focus) { input.focus(); if (input.select) input.select(); }
  });
  return btn;
}

const WEIGHT_HINT = 'A whole number from 0 to 100';

/** Click-to-edit weight (Enter saves, Escape cancels, blur saves a valid number). Invalid input stays open, calmly marked. */
function weightEditor(doc, x, label, onWeight, locked, shown = null) {
  const pct = Math.round((x.weight || 0) * 100);
  const btn = el(doc, 'button', { type: 'button', class: `weight-edit${shown ? ' unused' : ''}`, dataset: { weightBasis: x.basis }, disabled: locked ? true : null,
    title: locked ? 'The only method in use carries the full weight' : shown ? 'Set a weight to use it anyway' : 'Click to change the weight',
    'aria-label': `${label} weight ${shown ? 'not used' : `${pct} percent`}${locked ? '' : ', press to change'}`, text: shown || `${pct}%` });
  btn.addEventListener('click', () => {
    const input = el(doc, 'input', { type: 'text', inputmode: 'numeric', class: 'weight-input', 'aria-label': `${label} weight, 0 to 100`, value: String(pct), autocomplete: 'off', maxlength: '5' });
    let done = false;
    const parse = () => {
      const raw = String(input.value || '').replace(/[%\s]/g, '');
      if (!/^\d{1,3}(\.\d+)?$/.test(raw)) return null;
      const v = Number(raw);
      return v >= 0 && v <= 100 ? Math.round(v) : null;
    };
    const restore = () => { input.replaceWith(btn); if (btn.focus) btn.focus(); };
    const commit = (save, fromBlur) => {
      if (done) return;
      if (!save) { done = true; restore(); return; }
      const v = parse();
      if (v == null) {
        if (fromBlur) { done = true; input.replaceWith(btn); return; }
        input.classList.add('invalid'); input.setAttribute('aria-invalid', 'true'); input.setAttribute('title', WEIGHT_HINT);
        return;
      }
      done = true;
      if (v === pct) { restore(); return; }
      onWeight(x.basis, v);
    };
    input.addEventListener('input', () => { input.classList.remove('invalid'); input.removeAttribute('aria-invalid'); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault && e.preventDefault(); commit(true); }
      else if (e.key === 'Escape') { e.preventDefault && e.preventDefault(); e.stopPropagation && e.stopPropagation(); commit(false); }
    });
    input.addEventListener('blur', () => commit(true, true));
    btn.replaceWith(input);
    if (input.focus) { input.focus(); if (input.select) input.select(); }
  });
  return btn;
}

/**
 * Indicator table ($/SqFt, $/Unit, cap rate, GRM rows with comps, low/mid/high and weight), or null.
 * opts.subject: the subject listing (for the cap rate inputs line).
 * opts.edit (compiler screen only): {onWeight(basis, 0..100), onToggleMethod(basis), onAcceptMethod(basis, bool), onResetWeights()}.
 * Read-only outputs show a method at 0% as "Not used"; the agent-facing check and the preferences never print.
 */
export function indicatorTable(doc, cma, opts = {}) {
  const rows = (cma && cma.indicators) || [];
  if (!rows.length) return null;
  const edit = opts.edit && typeof opts.edit.onWeight === 'function' ? opts.edit : null;
  // The compiler may render the client projection (Client-Ready mode), which never carries the agent's preferences or
  // the check: the editor reads them from the agent-side block it is handed (edit.agentCma).
  const agent = edit ? (edit.agentCma || cma) : {};
  const prefs = agent.preferences || {};
  const off = new Set(edit && Array.isArray(prefs.off) ? prefs.off : []);
  const flag = edit && agent.sanity && agent.sanity.basis && rows.some((r) => r.basis === agent.sanity.basis) ? agent.sanity : null;
  const live = rows.filter((x) => !off.has(x.basis) && !(flag && !flag.accepted && flag.basis === x.basis));
  const inputs = capInputsText(cma, opts.subject);
  const body = [];
  for (const x of rows) {
    const label = BASIS_LABELS[x.basis] || x.basis;
    const pct = Math.round((x.weight || 0) * 100);
    const isOff = off.has(x.basis);
    const flagged = !!flag && !flag.accepted && flag.basis === x.basis;
    const unused = !(pct > 0);
    let weightCell;
    if (edit) {
      const onlyLive = live.length === 1 && live[0] === x;
      // A flagged method reads "Not used"; typing a weight for it is the agent accepting it.
      weightCell = isOff ? el(doc, 'span', { class: 'weight-off', text: 'Off' })
        : weightEditor(doc, flagged ? { ...x, weight: 0 } : x, label, edit.onWeight, onlyLive && !flagged, flagged ? 'Not used' : null);
    } else weightCell = unused ? 'Not used' : `${pct}%`;
    const canTurnOff = !isOff && !(live.length === 1 && live[0] === x);
    const toggle = edit ? el(doc, 'button', { type: 'button', class: 'ind-toggle', role: 'switch', 'aria-checked': isOff ? 'false' : 'true',
      'aria-label': `Use ${label} in the range`, title: isOff ? `Turn ${label} on` : canTurnOff ? `Turn ${label} off` : 'At least one method stays on',
      disabled: !isOff && !canTurnOff ? true : null, dataset: { toggleBasis: x.basis }, on: { click: () => edit.onToggleMethod && edit.onToggleMethod(x.basis) } }) : null;
    body.push(el(doc, 'tr', { class: `ind-row${unused ? ' is-unused' : ''}${flagged ? ' is-flagged' : ''}`, dataset: { basis: x.basis } },
      el(doc, 'td', { class: 'ind-name' }, toggle, el(doc, 'span', { text: label })), el(doc, 'td', { class: 'num', text: String(x.n) }),
      el(doc, 'td', { class: 'num', text: indicatorValue(x.basis, x.low) }), el(doc, 'td', { class: 'num', text: indicatorValue(x.basis, x.mid) }),
      el(doc, 'td', { class: 'num', text: indicatorValue(x.basis, x.high) }), el(doc, 'td', { class: `num ind-weight${unused ? ' unused' : ''}` }, weightCell)));
    if (x.basis === 'cap' && inputs) body.push(el(doc, 'tr', { class: 'ind-inputs' }, el(doc, 'td', { colspan: '6', text: inputs })));
  }
  const table = el(doc, 'table', { class: 'indicator-table' },
    el(doc, 'thead', {}, el(doc, 'tr', {}, ['Indicator', 'Comps', 'Low', 'Mid', 'High', 'Weight'].map((h, i) => el(doc, 'th', { scope: 'col', class: i > 0 ? 'num' : null, text: h })))),
    el(doc, 'tbody', {}, body));
  if (!edit) return table;
  // Agent only (compiler screen): the sanity note with "Use it anyway" (or the way back), and Reset when changed.
  const notes = [];
  if (flag && !flag.accepted) {
    const pctOff = Math.round(Math.abs(flag.off) * 100);
    notes.push(el(doc, 'div', { class: 'ind-flag', role: 'status' },
      el(doc, 'p', { class: 'ind-flag-text' }, el(doc, 'strong', { text: SANITY_NOTES[flag.basis] || 'This method looks off.' }), ' ',
        el(doc, 'span', { text: `Its midpoint is ${pctOff}% ${flag.off < 0 ? 'below' : 'above'} the other methods, so it is left out of the range.` })),
      el(doc, 'button', { type: 'button', class: 'btn ghost small-btn', dataset: { action: 'accept-method' }, text: 'Use it anyway', on: { click: () => edit.onAcceptMethod && edit.onAcceptMethod(flag.basis, true) } })));
  } else if (flag && flag.accepted && !off.has(flag.basis)) {
    // "Leave it out" only when another method is on (acceptMethod refuses it otherwise: at least one method stays on).
    const canLeaveOut = rows.some((r) => r.basis !== flag.basis && !off.has(r.basis));
    notes.push(el(doc, 'div', { class: 'ind-flag accepted' },
      el(doc, 'p', { class: 'ind-flag-text', text: `${BASIS_LABELS[flag.basis] || flag.basis} is in the range at your request, although it differs from the other methods.` }),
      !canLeaveOut ? null : el(doc, 'button', { type: 'button', class: 'btn text small-btn', dataset: { action: 'unaccept-method' }, text: 'Leave it out', on: { click: () => edit.onAcceptMethod && edit.onAcceptMethod(flag.basis, false) } })));
  }
  const changed = prefsChanged(agent.preferences);
  const foot = el(doc, 'div', { class: 'ind-foot' },
    el(doc, 'span', { class: 'ind-hint', text: 'Click a weight to change it. The others rebalance to 100%.' }),
    changed ? el(doc, 'button', { type: 'button', class: 'btn text small-btn ind-reset', dataset: { action: 'reset-weights' }, text: 'Reset', title: 'Default weights, every method on',
      on: { click: () => edit.onResetWeights && edit.onResetWeights() } }) : null);
  return el(doc, 'div', { class: 'indicator-wrap' }, table, ...notes, foot);
}

/** Broker override: type a low / mid / high (source 'manual'); Clear returns to the computed range. */
export function manualRangeEditor(doc, cma, ctx) {
  const mp = cma.manual_price || {};
  const inputs = {};
  const inp = (k, label) => el(doc, 'label', { class: 'mini-field' }, label,
    (inputs[k] = el(doc, 'input', { type: 'text', inputmode: 'numeric', name: `manual-${k}`, value: isNum(mp[k]) ? String(mp[k]) : '', placeholder: '', autocomplete: 'off' })));
  const wrap = el(doc, 'div', { class: 'manual-range' }, el(doc, 'span', { class: 'mini-label', text: 'Your range' }), inp('low', 'Low'), inp('mid', 'Mid'), inp('high', 'High'));
  const parse = (k) => { const v = String(inputs[k].value || '').replace(/[$,\s]/g, ''); return v === '' ? null : Number(v); };
  wrap.appendChild(el(doc, 'button', { type: 'button', class: 'btn ghost small-btn', dataset: { action: 'manual-apply' }, text: 'Apply', on: { click: () => {
    const p = { low: parse('low'), mid: parse('mid'), high: parse('high') };
    ctx.onManualPrice && ctx.onManualPrice([p.low, p.mid, p.high].some((v) => v != null && Number.isFinite(v)) ? p : null);
  } } }));
  if (cma.manual_price) wrap.appendChild(el(doc, 'button', { type: 'button', class: 'btn text small-btn', dataset: { action: 'manual-clear' }, text: 'Clear', on: { click: () => ctx.onManualPrice && ctx.onManualPrice(null) } }));
  return wrap;
}

/** Compact "Add subject" card for the compiler (screen only). */
export function addSubjectCard(doc, ctx = {}) {
  return el(doc, 'section', { class: 'cma-block cma-empty' },
    el(doc, 'div', { class: 'cma-head' },
      el(doc, 'div', {},
        el(doc, 'div', { class: 'section-eyebrow', text: 'Subject property' }),
        el(doc, 'div', { class: 'cma-empty-text', text: 'Add the property you are pricing to get a suggested value range from these comps.' })),
      el(doc, 'div', { class: 'cma-actions' },
        el(doc, 'button', { type: 'button', class: 'btn ghost small-btn', id: 'add-subject-btn', text: 'Add subject', on: { click: () => ctx.onAddSubject && ctx.onAddSubject() } }))));
}

