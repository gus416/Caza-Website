/**
 * mls/views/index.js — the ONE view resolver (v2.16.3). The compiler screen, the Branded PDF and the share viewer all
 * call renderReportView(), so a report renders the same view everywhere. The view is `report.archetype`, which the
 * agent picks in the "Report type" menu (Multi-Listing · Single Property · CMA · Market Stats).
 */
import { renderMultiListing } from './multi-listing.js';
import { renderSingleProperty } from './single-property.js';
import { renderCmaReport } from './cma-report.js';
import { renderMarketStats } from './market-stats.js';

export const VIEW_KINDS = Object.freeze(['multi_listing', 'single_property', 'cma', 'market_stats']);

/** Which view a report renders as. Market Stats with no listings (an aggregate stats export) falls back to the table. */
export function resolveViewKind(report) {
  const a = report && report.archetype;
  const listings = (report && report.listings) || [];
  const comps = listings.filter((l) => l.role !== 'subject');
  if (a === 'cma') return 'cma';
  if (a === 'market_stats') return comps.length ? 'market_stats' : 'multi_listing';
  if (a === 'single_property' && listings.length >= 1) return 'single_property';
  return 'multi_listing';
}

/** Read-only output (Branded PDF, share viewer): nothing to click "Add subject" on. */
const isReadOnly = (ctx) => !!(ctx && (ctx.print || ctx.sharedView));

export function renderReportView(doc, report, ctx) {
  switch (resolveViewKind(report)) {
    case 'cma':
      // A CMA with no subject has no range to show. Read-only output falls back to the multi-listing view, as the
      // share link does, instead of printing a "no subject yet" line. The compiler screen keeps the "Add subject" state.
      if (isReadOnly(ctx) && !(report.listings || []).some((l) => l.role === 'subject')) {
        return renderMultiListing(doc, { ...report, archetype: 'multi_listing' }, ctx);
      }
      return renderCmaReport(doc, report, ctx);
    case 'market_stats': return renderMarketStats(doc, report, ctx);
    case 'single_property': return renderSingleProperty(doc, report, ctx);
    default: return renderMultiListing(doc, report, ctx);
  }
}
