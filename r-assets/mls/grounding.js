/**
 * mls/grounding.js — numeric grounding check for the old notes draft (V2-PLAN §2.5; no UI path uses it now). PURE. Mirrored on the server in
 * supabase/functions/_shared/grounding.ts (a parity test runs the same fixtures through both).
 *
 *  1. Extract every numeric token: currency ($1,250,000 · $1.25M · $612k), percent (5.5%), plain numbers (12, 1,962).
 *  2. Each token must match a fact-sheet value AT THE PRECISION SHOWN: the gap must be within half of the last shown
 *     digit ("$1.25M" matches 1,247,500; "5.5%" matches 0.0548). Percent tokens match fact values × 100. Counts match
 *     exactly (integers have a ±0.5 window).
 *  3. Spelled-out quantities ("three", "double", "half", "dozen") are rejected.
 *  4. A short blocklist rejects guarantees/predictions and fair-housing steering phrases.
 * The broker's own edits get the same check as a soft warning only (the UI decides).
 */

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export const SPELLED = /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|dozen|dozens|double|doubled|triple|tripled|half|twice|thrice|quarter)\b/gi;

export const BLOCKLIST = Object.freeze([
  // guarantees and predictions
  /\bguarantee(?:d|s)?\b/i, /\bwill\s+(?:appreciate|increase|rise|go\s+up|sell|double|gain|grow)\b/i, /\bcan(?:no|')t\s+lose\b/i,
  /\brisk[\s-]?free\b/i, /\bno[\s-]risk\b/i, /\bsure\s+(?:thing|bet)\b/i, /\bbest\s+investment\b/i, /\bprices?\s+will\b/i,
  /\bvalues?\s+will\b/i, /\bbound\s+to\b/i, /\bnever\s+(?:lose|go\s+down)\b/i, /\bpredict(?:ed|s|ion)?\b/i, /\bforecast\b/i,
  // fair-housing steering
  /\bsafe\s+(?:neighbo(?:u)?rhood|area|community|street|block)\b/i, /\bfamily[\s-]friendly\b/i, /\b(?:perfect|ideal|great)\s+for\s+(?:families|kids|children|singles|couples|retirees)\b/i,
  /\b(?:good|great|best|top)\s+schools?\b/i, /\bexclusive\s+(?:neighbo(?:u)?rhood|area|community)\b/i, /\bno\s+(?:kids|children)\b/i,
  /\badults?\s+only\b/i, /\bethnic\b/i, /\bcrime\b/i, /\bintegrated\b/i, /\bchurch(?:es)?\b/i, /\bsynagogue\b/i, /\bmosque\b/i,
  /\bbachelor\b/i, /\bempty[\s-]nesters?\b/i, /\bhandicap(?:ped)?\b/i, /\bwalking\s+distance\s+to\s+(?:church|temple)\b/i,
  /\bdesirable\s+(?:neighbo(?:u)?rhood|area|demographic)\b/i, /\bup[\s-]and[\s-]coming\b/i,
]);

const TOKEN = /(-?)(\$)?\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s?([kKmMbB](?![a-zA-Z]))?\s?(%)?/g;

/** Numeric tokens in a string: {raw, value, tolerance, percent}. Value/tolerance are in display units. */
export function numericTokens(text) {
  const out = [];
  const s = String(text || '');
  for (const m of s.matchAll(TOKEN)) {
    const [raw, , dollar, intPart, frac, suffix, pct] = m;
    if (!intPart) continue;
    const decimals = frac ? frac.length : 0;
    const base = Number(intPart.replace(/,/g, '') + (frac ? `.${frac}` : ''));
    const mult = suffix ? { k: 1e3, m: 1e6, b: 1e9 }[suffix.toLowerCase()] : 1;
    out.push({ raw: raw.trim(), value: base * mult, tolerance: 0.5 * 10 ** -decimals * mult, percent: !!pct, currency: !!dollar });
  }
  return out;
}

/** Does `token` match any candidate number (fact values; ×100 for percent tokens)? */
export function tokenMatches(token, facts) {
  for (const f of facts) {
    if (!isNum(f)) continue;
    const v = Math.abs(token.percent ? f * 100 : f);
    if (Math.abs(Math.abs(token.value) - v) <= token.tolerance + 1e-9) return true;
  }
  return false;
}

function factValues(sheet) {
  const out = [];
  const walk = (o) => {
    if (isNum(o)) { out.push(o); return; }
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (o && typeof o === 'object') for (const v of Object.values(o)) walk(v);
  };
  walk(sheet);
  return out;
}

/** Check one string. */
export function checkText(text, sheetOrFacts) {
  const facts = Array.isArray(sheetOrFacts) ? sheetOrFacts : factValues(sheetOrFacts);
  const rejected = [];
  for (const t of numericTokens(text)) if (!tokenMatches(t, facts)) rejected.push({ token: t.raw, reason: 'not_in_facts' });
  for (const m of String(text || '').matchAll(SPELLED)) rejected.push({ token: m[0], reason: 'spelled_number' });
  for (const re of BLOCKLIST) { const m = re.exec(String(text || '')); if (m) rejected.push({ token: m[0], reason: 'blocked_phrase' }); }
  return { ok: rejected.length === 0, rejected };
}

/**
 * Check every bullet against the fact sheet.
 * @returns {{ok:boolean, perBullet:{ok:boolean, rejected:{token,reason}[]}[], rejected:{token,reason,bullet}[]}}
 */
export function checkGrounding(bullets, sheet) {
  const facts = factValues(sheet);
  const perBullet = (bullets || []).map((b) => checkText(b, facts));
  const rejected = perBullet.flatMap((r, i) => r.rejected.map((x) => ({ ...x, bullet: i })));
  return { ok: rejected.length === 0, perBullet, rejected };
}
