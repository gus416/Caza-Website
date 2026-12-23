/**
 * mls/config.js — compiler configuration. PURE constants; the compiler may override the three endpoint values at
 * runtime from chrome.storage.local['caza_mls_config'] (testing only). Nothing here is a secret: the anon key is the
 * project's PUBLIC role=anon JWT (RLS-protected; Edge Functions additionally require an anonymous-auth USER token).
 */
export const MLS_CONFIG = Object.freeze({
  SUPABASE_URL: 'https://spdwunmcrbeifocsqmib.supabase.co', // CAZA backend (project caza-broker-kit)
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNwZHd1bm1jcmJlaWZvY3NxbWliIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczMDQzNDgsImV4cCI6MjExMjg4MDM0OH0.hx3jZ_heLjw9pgcUJ3cCQKjfhNa7j_VxE8SNmYjaOPc',
  MAP_STYLE_URL: 'https://tiles.openfreemap.org/styles/liberty', // same style as usecaza.com/map
  MAPLIBRE_WORKER_PATH: 'vendor/maplibre-gl-csp-worker.js',
  MAP_LOAD_TIMEOUT_MS: 15000,          // no style/tiles within this time → offline SVG map
  COLMAPS_STORAGE_KEY: 'caza_mls_colmaps',
  CONFIG_STORAGE_KEY: 'caza_mls_config',
  SESSION_STORAGE_KEY: 'caza_mls_session',       // cached anonymous Supabase session (access + refresh token)
  BACKEND_STATE_KEY: 'caza_mls_backend',         // {unavailableUntil, reason} — back-off after auth/401 failures
  BACKEND_RETRY_AFTER_MS: 6 * 60 * 60 * 1000,    // after "anonymous sign-in disabled" / 401: try again in 6 h
  USAGE_STORAGE_KEY: 'caza_mls_usage',           // {month:'YYYY-MM', pdf:n} — local monthly PDF compile count
});

/**
 * Membership limits for the MLS Report Compiler — the ONE place to adjust them (see mls/membership-gate.js).
 *  - CSV/TSV compiles are unlimited for everyone.
 *  - PDF compiles per calendar month (local month): free / pro.
 *  - Excel export and custom branding are Pro only (free gets the standard CAZA-branded output).
 *  - LEGACY_IS_PRO: false = installs from before memberships (caza_pay.state 'legacy') are treated as Free in the MLS compiler
 *    (2 PDF compiles a month, unlimited CSV/TSV, standard CAZA branding, no Excel export or share links). Their
 *    grandfathered Zillow features are untouched: that entitlement lives in background.js / membership.js, not here.
 *  - FREE_KEEPS_NAME_PHONE: free reports may still show the agent's name and phone (like the free Property Report).
 *  - HONOR_ENFORCE_OFF: caza_pay.enforce === false (the existing remote "metering off" switch) lifts the PDF count.
 */
export const MLS_LIMITS = Object.freeze({
  CSV_UNLIMITED: true,
  PDF_PER_MONTH: Object.freeze({ free: 2, pro: 40 }),
  XLSX_PRO_ONLY: true,
  BRANDING_PRO_ONLY: true,
  LEGACY_IS_PRO: false,
  FREE_KEEPS_NAME_PHONE: true,
  HONOR_ENFORCE_OFF: true,
});
