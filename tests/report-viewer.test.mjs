// tests/report-viewer.test.mjs — /r/<slug> Shareable Client Report viewer (CAZA MLS Report Compiler v2).
// Run: node --test tests/report-viewer.test.mjs   (CAZA_EXT=<path to extension-staging> to check the synced copies)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EXT = process.env.CAZA_EXT || resolve(SITE, '../extension-staging');
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

test('r-assets are byte-identical copies of the extension sources (render code is not rewritten)', { skip: !existsSync(EXT) && 'extension source not present' }, () => {
  const man = JSON.parse(readFileSync(resolve(SITE, 'r-assets/MANIFEST.json'), 'utf8'));
  const files = Object.keys(man.files);
  assert.ok(files.includes('mls/views/multi-listing.js') && files.includes('mls/share-payload.js') && files.includes('vendor/maplibre-gl-csp.js'));
  for (const f of files) {
    assert.equal(sha(resolve(SITE, 'r-assets', f)), man.files[f], `r-assets/${f} edited by hand`);
    assert.equal(sha(resolve(EXT, f)), man.files[f], `r-assets/${f} out of date (run sync-viewer.mjs)`);
  }
  const extra = walk(resolve(SITE, 'r-assets')).map((p) => relative(resolve(SITE, 'r-assets'), p)).filter((p) => p !== 'MANIFEST.json' && !man.files[p]);
  assert.deepEqual(extra, []);
});

test('viewer code: no innerHTML / outerHTML / insertAdjacentHTML / eval / new Function / document.write', () => {
  const targets = [resolve(SITE, 'report.js'), ...walk(resolve(SITE, 'r-assets/mls'))];
  const banned = /innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function|document\.write/;
  for (const f of targets) readFileSync(f, 'utf8').split('\n').forEach((line, i) => assert.ok(!banned.test(line), `${relative(SITE, f)}:${i + 1}`));
});

test('report.html: local module scripts only, no inline script/style/handlers, noindex + no-referrer meta', () => {
  const html = readFileSync(resolve(SITE, 'report.html'), 'utf8');
  for (const s of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    assert.match(s[1], /src="\/(report\.js|r-assets\/vendor\/maplibre-gl-csp\.js)"/);
    assert.equal(s[2].trim(), '');
  }
  assert.ok(!/<style\b/i.test(html) && !/\sstyle=/i.test(html) && !/\son[a-z]+=/i.test(html));
  assert.match(html, /<meta name="robots" content="noindex, nofollow, noarchive">/);
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  assert.ok(!/(src|href)="https?:\/\/(?!usecaza\.com\/")/.test(html), 'nothing remote');
});

test('report.js: production API is the CAZA project; ?api= override only on localhost; client key is random 128-bit base62', () => {
  const js = readFileSync(resolve(SITE, 'report.js'), 'utf8');
  assert.match(js, /const PROD_API = `\$\{MLS_CONFIG\.SUPABASE_URL\}\/functions\/v1\/share-report`/);
  assert.match(js, /const LOCAL = \/\^\(localhost\|127\\\.0\\\.0\\\.1\)\$\/\.test\(location\.hostname\)/);
  assert.match(js, /LOCAL && params\.get\('api'\)/);
  assert.match(js, /crypto\.getRandomValues\(new Uint8Array\(22\)\)/);
  const cfg = readFileSync(resolve(SITE, 'r-assets/mls/config.js'), 'utf8');
  assert.match(cfg, /https:\/\/spdwunmcrbeifocsqmib\.supabase\.co/);
  assert.ok(!/elkhorn/i.test(js + cfg));
});

test('netlify.toml: /r/* → /report.html (200) + noindex / no-referrer / strict CSP; existing rules untouched', () => {
  const t = readFileSync(resolve(SITE, 'netlify.toml'), 'utf8');
  assert.match(t, /from = "\/r\/\*"\s+to = "\/report\.html"\s+status = 200/);
  for (const path of ['/r/*', '/report.html']) {
    const block = t.slice(t.indexOf(`for = "${path}"`));
    assert.match(block, /X-Robots-Tag = "noindex, nofollow, noarchive"/);
    assert.match(block, /Referrer-Policy = "no-referrer"/);
    const csp = /Content-Security-Policy = "([^"]+)"/.exec(block)[1];
    for (const d of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'", 'connect-src https://spdwunmcrbeifocsqmib.supabase.co https://tiles.openfreemap.org']) assert.ok(csp.includes(d), d);
    assert.ok(!/unsafe/.test(csp));
  }
  assert.ok(!/from = "\/d\//.test(t), 'share-deal /d/* rules are not part of this change');
  assert.match(t, /from = "https:\/\/www\.usecaza\.com\/\*"/, 'existing redirects kept');
});

test('print output: background print-size street map (mls/print-map.js) shown only in print; no top/bottom page margin, cloned padding; CSP allows the data: image + tiles', () => {
  const js = readFileSync(resolve(SITE, 'report.js'), 'utf8');
  assert.match(js, /import \{ buildPrintMap \} from '\.\/r-assets\/mls\/print-map\.js';/);
  assert.match(js, /preparePrintMap\(slot\.closest\('\.map-band'\), ls,/);
  assert.match(js, /out\.mode !== 'tiles'/, 'only a real tile capture replaces the live map in print');
  const css = readFileSync(resolve(SITE, 'report.css'), 'utf8');
  assert.match(css, /\.print-only-map \{ display: none; \}/);
  assert.match(css, /@media print \{[\s\S]*\.map-band\.has-print-map \.map-slot \{ display: none !important; \}[\s\S]*\.map-band\.has-print-map \.print-only-map \{ display: block; \}/);
  assert.match(css, /\.viewer-main \{ max-width: none; padding: 0\.45in 0; -webkit-box-decoration-break: clone; box-decoration-break: clone; \}/);
  const man = JSON.parse(readFileSync(resolve(SITE, 'r-assets/MANIFEST.json'), 'utf8'));
  assert.ok(man.files['mls/print-map.js'] && man.files['mls/report-title.js']);
  assert.match(readFileSync(resolve(SITE, 'r-assets/print-core.css'), 'utf8'), /@page \{ size: letter portrait; margin: 0 0\.5in; \}/);
  const csp = /for = "\/r\/\*"[\s\S]*?Content-Security-Policy = "([^"]+)"/.exec(readFileSync(resolve(SITE, 'netlify.toml'), 'utf8'))[1];
  assert.match(csp, /img-src [^;]*data:/);
  assert.match(csp, /connect-src [^;]*https:\/\/tiles\.openfreemap\.org/);
});

test('print output (review round): no "SHOW" status filter, title + count on one line, compact page 1, phone layouts screen-only', () => {
  const css = readFileSync(resolve(SITE, 'report.css'), 'utf8');
  const print = css.slice(css.indexOf('@media print {'));
  assert.match(print, /\.listings-section > \.report-toolbar \{ display: none !important; \}/, 'interactive status filter hidden in print');
  assert.match(print, /\.section-heading \{ display: grid; grid-template-columns: auto auto; grid-template-areas: "eyebrow eyebrow" "title sub";/);
  assert.match(print, /\.map-band\.has-print-map \.map-legend \{ display: block !important;/, 'static legend rides on the print map');
  assert.match(print, /\.report-title \{ font-size: 21pt;/);
  assert.match(print, /\.comp-table \{ font-size: 7\.6pt;/);
  for (const w of ['900', '760', '420']) assert.ok(css.includes(`@media screen and (max-width: ${w}px)`), `max-width ${w} is screen-only (a letter page is 720 px wide)`);
  assert.ok(!/@media \(max-width/.test(css));
});

test('Agent Notes: viewer shows only agent-typed notes, nothing when blank; no Broker\'s Take / eyebrow / AI filler', { skip: !existsSync(resolve(EXT, 'test/mls/helpers/mini-dom.js')) && 'extension test helpers not present' }, async () => {
  const views = readFileSync(resolve(SITE, 'r-assets/mls/views/commentary.js'), 'utf8');
  assert.match(views, /'Agent Notes'/);
  for (const f of ['r-assets/mls/views/commentary.js', 'r-assets/mls/views/multi-listing.js', 'r-assets/mls/views/single-property.js', 'r-assets/mls/share-payload.js', 'r-assets/print-core.css', 'report.css', 'report.js', 'report.html']) {
    const src = readFileSync(resolve(SITE, f), 'utf8');
    assert.doesNotMatch(src, /Broker.s Take|Market commentary|take-eyebrow|Draft with AI|Draft from report numbers/, f);
  }
  const { createDocument, textOf } = await import(resolve(EXT, 'test/mls/helpers/mini-dom.js'));
  const { commentaryBlock } = await import(resolve(SITE, 'r-assets/mls/views/commentary.js'));
  const { fromSharePayload } = await import(resolve(SITE, 'r-assets/mls/share-payload.js'));
  const base = { v: 1, title: 'T', archetype: 'multi_listing', listings: [], cma: null, tour: null, view: {} };
  // blank notes (what every default report publishes): no box at all
  assert.equal(commentaryBlock(createDocument(), fromSharePayload({ ...base, commentary: null }), { print: false }), null);
  assert.equal(commentaryBlock(createDocument(), fromSharePayload({ ...base, commentary: null }), { print: true }), null);
  // agent-typed notes: the "Agent Notes" box with the text
  const box = commentaryBlock(createDocument(), fromSharePayload({ ...base, commentary: { bullets: ['Open house Saturday. Seller prefers a 30 day close.'], grounded: false } }), { print: false, brokerName: 'Sample Agent' });
  assert.match(textOf(box), /^Agent Notes/);
  assert.match(textOf(box), /Open house Saturday\. Seller prefers a 30 day close\./);
  assert.equal(box.querySelectorAll('.take-eyebrow').length, 0);
});

test('v2.16.3: CMA and Market Stats links render through the synced view resolver (sentinel in report_type_label); Market Stats has no map; read-only', { skip: !existsSync(resolve(EXT, 'test/mls/helpers/mini-dom.js')) && 'extension test helpers not present' }, async () => {
  const js = readFileSync(resolve(SITE, 'report.js'), 'utf8');
  assert.match(js, /import \{ renderReportView \} from '\.\/r-assets\/mls\/views\/index\.js';/);
  assert.ok(!/renderMultiListing\(|renderSingleProperty\(/.test(js), 'one resolver for every view');
  const { createDocument, textOf } = await import(resolve(EXT, 'test/mls/helpers/mini-dom.js'));
  const { fromSharePayload, SHARE_VIEW_LABELS } = await import(resolve(SITE, 'r-assets/mls/share-payload.js'));
  const { renderReportView } = await import(resolve(SITE, 'r-assets/mls/views/index.js'));
  const L = (i, status, close, extra = {}) => ({ uid: `u${i}`, index: i, role: 'comp', origin: 'mls', listing_id: null, address: { line1: `${i} Main St`, unit: null, city: 'Santa Ana', state: 'CA', zip: '92707' }, geo: null, status, property_type: 'sfr',
    prices: { orig_list: null, list: close, close: status === 'closed' ? close : null, printed_price_per_sqft: null, printed_price_per_unit: null }, dates: { on_market: null, contract: null, close: status === 'closed' ? '2026-10-0' + i : null },
    dom: 10 * i, cdom: null, beds: 3, baths_total: 2, sqft: 1500, lot_sqft: null, year_built: 1960, income: null, carrying_costs: { items: [], tax_rate: null }, regional_fields: [], public_remarks: null, feature_bullets: [], photo: null, attribution: { listing_agent: null, listing_office: 'Office', buyer_agent: null, buyer_office: null }, ...extra });
  const listings = [L(1, 'closed', 800000), L(2, 'closed', 820000), L(3, 'closed', 840000), L(4, 'active', 900000), L(5, 'closed', 860000), L(6, 'pending', 870000)];
  const base = { v: 1, title: 'Santa Ana', archetype: 'multi_listing', compiled_on: '2026-12-23', mls_name: 'CRMLS', view: { investor: false, tour_mode: false }, commentary: null, tour: null };
  const stats = fromSharePayload({ ...base, report_type_label: SHARE_VIEW_LABELS.market_stats, listings, cma: null });
  assert.equal(stats.archetype, 'market_stats');
  const sn = renderReportView(createDocument(), stats, { mode: 'client', print: false, sharedView: true });
  assert.match(textOf(sn), /Market statistics/);
  assert.equal(sn.querySelectorAll('.map-slot').length, 0);
  assert.equal(sn.querySelectorAll('button, input').length, 0);
  const subj = { ...L(9, 'closed', 850000), uid: 'subj', role: 'subject', index: 0 };
  const cma = { subject_uid: 'subj', suggested_price: { low: 800000, mid: 830000, high: 860000, source: 'caza_computed' }, indicators: [], comps_used: ['u1', 'u2', 'u3', 'u5'], basis_note: 'closed_only' };
  const c = fromSharePayload({ ...base, report_type_label: SHARE_VIEW_LABELS.cma, listings: [subj, ...listings], cma });
  assert.equal(c.archetype, 'cma');
  const cn = renderReportView(createDocument(), c, { mode: 'client', print: false, sharedView: true });
  assert.match(textOf(cn), /Comparables vs subject/);
  assert.match(textOf(cn), /\$830,000/);
  assert.equal(cn.querySelectorAll('.map-slot').length, 1);
  assert.equal(cn.querySelectorAll('button, input').length, 0, 'no remove / adjust / edit in the viewer');
  // an old-style link (no sentinel) stays the multi-listing view
  assert.equal(fromSharePayload({ ...base, report_type_label: 'Residential Income', listings, cma: null }).archetype, 'multi_listing');
});

/* v2.16.4 item 6: expired / not found / network pages. Runs the real report.js boot() against a stubbed fetch. */
async function bootWith(respond, tag) {
  const { createDocument, textOf, htmlOf } = await import(resolve(EXT, 'test/mls/helpers/mini-dom.js'));
  const doc = createDocument();
  const app = doc.createElement('main'); app.setAttribute('id', 'app'); app.setAttribute('class', 'viewer-main'); doc.body.appendChild(app);
  const saved = { document: globalThis.document, location: globalThis.location, fetch: globalThis.fetch, localStorage: globalThis.localStorage };
  const store = new Map();
  let reloads = 0;
  const loc = { hostname: '127.0.0.1', search: '', pathname: '/r/Abcdefgxxxxxxxxxxxxxxx', reload: () => { reloads++; } };
  Object.assign(globalThis, {
    document: doc,
    location: loc,
    fetch: async () => respond(),
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
  });
  try {
    await import(pathToFileURL(resolve(SITE, 'report.js')).href + `?case=${tag}`);
    for (let i = 0; i < 50 && !doc.querySelector('.viewer-message'); i++) await new Promise((r) => setTimeout(r, 5));
    const msg = doc.querySelector('.viewer-message');
    return { msg, text: msg ? textOf(msg) : '', html: msg ? htmlOf(msg) : '', title: doc.title, retry: () => { const was = globalThis.location; globalThis.location = loc; try { msg.querySelector('.viewer-retry').dispatchEvent({ type: 'click' }); } finally { globalThis.location = was; } return reloads; } };
  } finally { Object.assign(globalThis, saved); }
}

test('v2.16.4: 410, 404, 5xx and a rejected fetch each render the right calm page; retry only for the network case; no agent data', { skip: !existsSync(resolve(EXT, 'test/mls/helpers/mini-dom.js')) && 'extension test helpers not present' }, async () => {
  const json = (status, body) => ({ status, json: async () => body });
  const exp = await bootWith(() => json(410, { error: 'gone' }), 'exp');
  assert.match(exp.text, /This report link has expired/);
  assert.match(exp.text, /Ask them to send a new one\./);
  assert.equal(exp.title, 'Report link expired');
  assert.equal(exp.msg.querySelectorAll('.viewer-retry').length, 0);
  const nf = await bootWith(() => json(404, { error: 'not_found' }), 'nf');
  assert.match(nf.text, /We couldn’t find this report/);
  assert.equal(nf.title, 'Report not found');
  assert.equal(nf.msg.querySelectorAll('.viewer-retry').length, 0);
  const net = await bootWith(() => { throw new TypeError('Failed to fetch'); }, 'net');
  assert.match(net.text, /We couldn’t load this report/);
  assert.equal(net.msg.querySelectorAll('.viewer-retry').length, 1);
  assert.equal(net.retry(), 1, 'Try again reloads the page');
  const five = await bootWith(() => json(503, null), 'five');
  assert.equal(five.msg.querySelectorAll('.viewer-retry').length, 1);
  for (const p of [exp, nf, net, five]) {
    assert.match(p.text, /Prepared with Caza$/);
    assert.ok(!/—/.test(p.text), 'no em dash');
    assert.ok(!/Dana|agent@|\(\d{3}\)/.test(p.html), 'no agent data');
    assert.match(p.html, /src="\/favicon\.svg"/);
  }
  const html = readFileSync(resolve(SITE, 'report.html'), 'utf8');
  assert.match(html, /noindex/);
});
