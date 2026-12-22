/**
 * mls/property-mode.js — SFR/condo vs multifamily detection + Investor Mode resolution. PURE.
 *
 * Per listing (first match wins):
 *   multifamily  property_type multifamily_2_4 | multifamily_5_plus · units ≥ 2 ·
 *                subtype/type text: residential income, duplex, triplex, fourplex/quadruplex, multi-family,
 *                apartments, "N units" with N ≥ 2
 *   sfr          property_type sfr | condo | townhome | coop | manufactured · units = 1 ·
 *                subtype/type text: single family, SFR, condo, townhouse/townhome, detached, attached, PUD, co-op
 *   unknown      anything else (land, commercial, 'other' with no units and no telling subtype)
 *
 * Report mode (mixed reports): MAJORITY RULE over classified listings.
 *   - more multifamily than sfr → 'multifamily'; more sfr than multifamily → 'sfr'
 *   - tie with ≥ 1 classified listing → 'multifamily' (investor columns stay visible: nothing is hidden
 *     from a report that is half income property)
 *   - nothing classified → 'multifamily' when any listing carries income data (GSI/NOI/cap/units),
 *     otherwise 'sfr'
 * Investor Mode: report.view_prefs.investor_mode (true/false) when the agent toggled it, else auto:
 *   ON for multifamily, OFF for sfr.
 */
import { unitsOf } from './derive.js';

export const PROPERTY_MODES = ['multifamily', 'sfr'];

const MF_TYPES = new Set(['multifamily_2_4', 'multifamily_5_plus']);
const SFR_TYPES = new Set(['sfr', 'condo', 'townhome', 'coop', 'manufactured']);
const MF_TEXT = /\b(residential\s+income|income\s+property|duplex|triplex|tri-plex|fourplex|four-plex|4-?plex|quadruplex|quadplex|multi[\s-]?family|multi[\s-]?unit|apartments?)\b/i;
const SFR_TEXT = /\b(single[\s-]?family|sfr|sfd|condo(minium)?s?|town\s?(house|home)s?|detached|attached|pud|co-?op|manufactured|mobile\s+home)\b/i;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** 'multifamily' | 'sfr' | null for one listing. */
export function classifyListing(l) {
  if (!l) return null;
  if (MF_TYPES.has(l.property_type)) return 'multifamily';
  const units = unitsOf(l);
  if (isNum(units) && units >= 2) return 'multifamily';
  const txt = String(l.property_subtype_raw || '');
  const nUnits = /\b(\d+)\s*units?\b/i.exec(txt);
  if (MF_TEXT.test(txt) || (nUnits && Number(nUnits[1]) >= 2)) return 'multifamily';
  if (SFR_TYPES.has(l.property_type)) return 'sfr';
  if (units === 1) return 'sfr';
  if (SFR_TEXT.test(txt)) return 'sfr';
  return null;
}

export function hasIncome(l) {
  const inc = l && l.income;
  return !!inc && ([inc.gsi, inc.goi, inc.noi, inc.op_exp, inc.reported_cap_rate].some(isNum) || (inc.unit_mix || []).length > 0);
}

/**
 * @param {object[]} listings
 * @returns {{mode:'multifamily'|'sfr', counts:{multifamily:number, sfr:number, unknown:number}, rule:string}}
 */
export function detectPropertyMode(listings) {
  const comps = (listings || []).filter((l) => l && l.role !== 'subject');
  const counts = { multifamily: 0, sfr: 0, unknown: 0 };
  for (const l of comps) { const c = classifyListing(l); counts[c || 'unknown']++; }
  let mode, rule;
  if (counts.multifamily > counts.sfr) { mode = 'multifamily'; rule = 'majority'; }
  else if (counts.sfr > counts.multifamily) { mode = 'sfr'; rule = 'majority'; }
  else if (counts.multifamily > 0) { mode = 'multifamily'; rule = 'tie → multifamily'; }
  else if (comps.some(hasIncome)) { mode = 'multifamily'; rule = 'no type data; income data present'; }
  else { mode = 'sfr'; rule = 'no type data; no income data'; }
  return { mode, counts, rule };
}

/**
 * Resolve the view for a report (or projection): property mode + investor mode.
 * @param {object} report CompiledReport or projection
 * @param {{investorMode?:boolean|null}} [override] explicit override (e.g. export option)
 * @returns {{propertyMode:'multifamily'|'sfr', investor:boolean, auto:boolean, counts:object, rule:string}}
 */
export function resolveView(report, override = {}) {
  const det = detectPropertyMode(report?.listings || []);
  const pref = typeof override.investorMode === 'boolean' ? override.investorMode : report?.view_prefs?.investor_mode;
  const auto = typeof pref !== 'boolean';
  return { propertyMode: det.mode, investor: auto ? det.mode === 'multifamily' : pref, auto, counts: det.counts, rule: det.rule };
}

export const PROPERTY_MODE_LABELS = { multifamily: 'Multifamily', sfr: 'SFR / Condo' };
