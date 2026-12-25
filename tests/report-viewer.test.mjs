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

/* ---------------------------------------------------------------- v2.16.7 phone polish */

/** Boot the real report.js against a stubbed share API (200) and a stubbed matchMedia; returns the document + module. */
/**
 * Boot the real report.js against a stubbed share API (200) and a stubbed matchMedia; returns the document + module.
 * head: give the page report.html's two stylesheets. live: keep the stubs installed (with window / document listeners
 * recorded in `listeners`) until restore() is called, and let `env.phone` change to simulate a rotation.
 */
async function bootReport(body, { phone = false, touch = false, tag, head = false, live = false }) {
  const { createDocument } = await import(resolve(EXT, 'test/mls/helpers/mini-dom.js'));
  const doc = createDocument();
  if (head) {
    const h = doc.createElement('head');
    for (const href of ['/r-assets/print-core.css', '/report.css']) { const l = doc.createElement('link'); l.setAttribute('rel', 'stylesheet'); l.setAttribute('href', href); h.appendChild(l); }
    doc.documentElement.insertBefore(h, doc.body);
    doc.head = h;
  }
  const app = doc.createElement('main'); app.setAttribute('id', 'app'); app.setAttribute('class', 'viewer-main'); doc.body.appendChild(app);
  const saved = { document: globalThis.document, location: globalThis.location, fetch: globalThis.fetch, localStorage: globalThis.localStorage, matchMedia: globalThis.matchMedia, innerWidth: globalThis.innerWidth, addEventListener: globalThis.addEventListener };
  const store = new Map();
  const env = { phone };
  const listeners = [];
  const mq = (q) => ({ matches: /max-width: (640|760)px/.test(q) ? env.phone : /pointer: coarse/.test(q) ? touch : false, addEventListener() {} });
  if (live) doc.addEventListener = (type, fn) => listeners.push({ on: 'document', type, fn });
  Object.assign(globalThis, {
    document: doc, location: { hostname: '127.0.0.1', search: '', pathname: '/r/Abcdefgxxxxxxxxxxxxxxx', reload() {} },
    fetch: async (_u, init) => { const b = JSON.parse(init.body); return { status: 200, json: async () => (b.action === 'view' ? body : { ok: true }) }; },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    matchMedia: mq, innerWidth: phone ? 390 : 1280,
    ...(live ? { addEventListener: (type, fn) => listeners.push({ on: 'window', type, fn }) } : {}),
  });
  const restore = () => Object.assign(globalThis, saved);
  try {
    const mod = await import(pathToFileURL(resolve(SITE, 'report.js')).href + `?case=${tag}`);
    for (let i = 0; i < 100 && !doc.querySelector('.report-view'); i++) await new Promise((r) => setTimeout(r, 5));
    return { doc, mod, env, listeners, restore };
  } finally { if (!live) restore(); }
}

async function sharedBody({ photos = false, label = null, archetypeLabel = null, website = 'harborandmain.com', phone = '(714) 555-0142', email = 'dana@harborandmain.com', tour = false } = {}) {
  const { loadSample } = await import(resolve(EXT, 'test/mls/helpers/common.js'));
  const { compileSampleJson } = await import(resolve(EXT, 'mls/compile.js'));
  const { toClientProjection } = await import(resolve(EXT, 'mls/schema.js'));
  const { toSharePayload, SHARE_VIEW_LABELS } = await import(resolve(EXT, 'mls/share-payload.js'));
  let r = compileSampleJson(loadSample(), { id: 'v167', currentYear: 2026 });
  if (archetypeLabel === 'cma') {
    const { promoteToSubject } = await import(resolve(EXT, 'mls/removal.js'));
    const { buildCmaBlock } = await import(resolve(EXT, 'mls/cma.js'));
    r = promoteToSubject(r, r.listings[0].uid);
    r.cma = buildCmaBlock(r);
  }
  const p = toClientProjection(r);
  p.listings.forEach((l, i) => { l.photo = photos && i < 3 ? { data_url: 'data:image/png;base64,' + 'A'.repeat(400), width: 640, height: 480 } : null; });
  if (label) p.source = { ...p.source, report_type_label: label };
  const { body, assets } = toSharePayload(p, { view: archetypeLabel || undefined, branding: {}, ...(tour ? { tourMode: true, tour: { order: p.listings.slice(0, 3).map((l) => l.uid) } } : {}) });
  if (archetypeLabel) body.payload.report_type_label = SHARE_VIEW_LABELS[archetypeLabel];
  return { payload: body.payload, branding: { name: 'Dana Whitfield', phone, email, website, theme: { id: 'caza' } }, assets: Object.fromEntries((assets || []).map((a) => [String(a.n), a.data_url])), expires_at: '2027-01-22T18:00:00.000Z', feedback: [] };
}

test('v2.16.7: agent phone, email and website are links (tel / mailto / https) on phone and desktop; bad values stay text', { skip: !existsSync(resolve(EXT, 'test/mls/helpers/mini-dom.js')) && 'extension test helpers not present' }, async () => {
  for (const phone of [true, false]) {
    const { doc } = await bootReport(await sharedBody(), { phone, tag: `links-${phone}` });
    const head = doc.querySelector('.brand-agent-text');
    assert.equal(head.querySelector('a.agent-phone').getAttribute('href'), 'tel:7145550142');
    assert.equal(head.querySelector('a.agent-phone').textContent, '(714) 555-0142', 'same text');
    assert.equal(head.querySelector('a.agent-email').getAttribute('href'), 'mailto:dana@harborandmain.com');
    const web = head.querySelector('.agent-web a');
    assert.equal(web.getAttribute('href'), 'https://harborandmain.com/');
    assert.equal(web.getAttribute('rel'), 'noopener noreferrer');
  }
  const { doc, mod } = await bootReport(await sharedBody({ phone: 'call me', email: 'not an email', website: 'javascript:alert(1)' }), { tag: 'badlinks' });
  assert.equal(doc.querySelectorAll('a.agent-phone, a.agent-email, .agent-web a').length, 0);
  assert.ok(doc.querySelector('span.agent-phone') && doc.querySelector('span.agent-email'));
  assert.equal(mod.telHref('+1 (714) 555-0142 ext. 9'), 'tel:+17145550142');
  assert.equal(mod.telHref('555'), null);
  // v2.16.7 review: one number per link; other separators stay plain text
  assert.equal(mod.telHref('555-1234 / 555-9876'), null);
  assert.equal(mod.telHref('714-555-0142, 714-555-0199'), null);
  assert.equal(mod.telHref('714.555.0142 or 714.555.0199'), null);
  assert.equal(mod.telHref('714-555-0142 | cell'), null);
  assert.equal(mod.telHref('714.555.0142'), 'tel:7145550142');
  assert.equal(mod.telHref('+44 20 7946 0958 x12'), 'tel:+442079460958');
  assert.equal(mod.mailHref('a@b.co?subject=x'), null);
  assert.equal(mod.webHref('http://user:pw@evil.example'), null);
  assert.equal(mod.webHref('https://www.example.com/agent'), 'https://www.example.com/agent');
});

test('v2.16.7: phones open in Cards (compact when there are no photos); desktop stays Table with no toggle; "CSV export" is not shown', { skip: !existsSync(resolve(EXT, 'test/mls/helpers/mini-dom.js')) && 'extension test helpers not present' }, async () => {
  const body = await sharedBody({ label: 'CSV export' });
  const ph = await bootReport(body, { phone: true, tag: 'cards-phone' });
  assert.ok(ph.doc.querySelector('.prop-grid.compact'), 'compact cards on a phone');
  assert.equal(ph.doc.querySelectorAll('table.comp-table').length, 0);
  assert.deepEqual(ph.doc.querySelectorAll('.view-toggle .view-btn').map((b) => b.getAttribute('aria-pressed')), ['false', 'true']);
  assert.doesNotMatch(ph.doc.querySelector('.report-sub').textContent, /CSV export/);
  const cma = await bootReport(await sharedBody({ archetypeLabel: 'cma' }), { phone: true, tag: 'cma-phone' });
  assert.ok(cma.doc.querySelector('table.cma-table'), 'CMA link renders its comps table');
  assert.equal(cma.doc.querySelector('table.cma-table thead th.col-price') && cma.doc.querySelector('table.cma-table thead').querySelectorAll('th')[2].getAttribute('class').split(' ')[0], 'col-price', 'CMA price beside the property on phones');
  const dk = await bootReport(body, { phone: false, tag: 'cards-desk' });
  assert.ok(dk.doc.querySelector('table.comp-table'));
  assert.equal(dk.doc.querySelectorAll('.view-toggle, .prop-card').length, 0, 'desktop exactly as v2.16.6 for a report without photos');
  const photos = await bootReport(await sharedBody({ photos: true }), { phone: false, tag: 'cards-desk-photos' });
  assert.deepEqual(photos.doc.querySelectorAll('.view-toggle .view-btn').map((b) => b.getAttribute('aria-pressed')), ['true', 'false'], 'desktop default stays Table');
});

test('v2.16.7: MapLibre is loaded by report.js only for reports with a map (not Market Stats); report.html has no blocking map script', { skip: !existsSync(resolve(EXT, 'test/mls/helpers/mini-dom.js')) && 'extension test helpers not present' }, async () => {
  const html = readFileSync(resolve(SITE, 'report.html'), 'utf8');
  assert.ok(!/maplibre/.test(html.replace(/<!--[\s\S]*?-->/g, '')), 'no MapLibre script or CSS in the page head');
  assert.match(html, /viewport-fit=cover/);
  assert.ok(!/user-scalable|maximum-scale/.test(html), 'pinch zoom stays on');
  assert.match(html, /<link rel="preload" href="\/r-assets\/fonts\/Inter-latin-wght400-600\.woff2" as="font" type="font\/woff2" crossorigin>/);
  const multi = await bootReport(await sharedBody(), { tag: 'ml-multi' });
  assert.equal(multi.doc.querySelectorAll('script[src="/r-assets/vendor/maplibre-gl-csp.js"]').length, 1);
  assert.equal(multi.doc.querySelectorAll('link[href="/r-assets/vendor/maplibre-gl.css"]').length, 1);
  const stats = await bootReport(await sharedBody({ archetypeLabel: 'market_stats' }), { tag: 'ml-stats' });
  assert.ok(stats.doc.querySelector('.market-stats'));
  assert.equal(stats.doc.querySelectorAll('script, link').length, 0);
  const js = readFileSync(resolve(SITE, 'report.js'), 'utf8');
  assert.match(js, /cooperativeGestures: matches\(TOUCH_Q\)/, 'one-finger page scroll over the map only on touch screens');
});

test('v2.16.7 review: the injected MapLibre stylesheet sits before print-core.css and report.css (report.css popup styles win, as in v2.16.6)', { skip: !existsSync(resolve(EXT, 'test/mls/helpers/mini-dom.js')) && 'extension test helpers not present' }, async () => {
  for (const phone of [false, true]) {
    const { doc } = await bootReport(await sharedBody(), { phone, head: true, tag: `css-order-${phone}` });
    const order = doc.head.querySelectorAll('link[rel="stylesheet"]').map((l) => l.getAttribute('href'));
    assert.deepEqual(order, ['/r-assets/vendor/maplibre-gl.css', '/r-assets/print-core.css', '/report.css']);
    assert.equal(doc.head.querySelectorAll('script[src="/r-assets/vendor/maplibre-gl-csp.js"]').length, 1);
  }
  const css = readFileSync(resolve(SITE, 'report.css'), 'utf8');
  assert.match(css, /\.maplibregl-popup-content \{ padding: 10px 12px 11px; border-radius: 12px;/, 'the popup overrides report.css relies on');
});

test('v2.16.7 review: rotating a Buyer Tour never re-renders it; other reports re-render once (after typing ends)', { skip: !existsSync(resolve(EXT, 'test/mls/helpers/mini-dom.js')) && 'extension test helpers not present' }, async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const fire = (listeners, on, type) => { for (const l of listeners) if (l.on === on && l.type === type) l.fn({}); };
  const tour = await bootReport(await sharedBody({ tour: true }), { phone: true, live: true, tag: 'rotate-tour' });
  try {
    const view = tour.doc.querySelector('.report-view');
    assert.ok(tour.doc.querySelector('.tour-card'), 'tour cards');
    tour.env.phone = false; // portrait -> landscape across 640 px
    fire(tour.listeners, 'window', 'resize');
    await wait(320);
    assert.equal(tour.doc.querySelector('.report-view'), view, 'same DOM: status lines, map and unsaved notes stay');
  } finally { tour.restore(); }
  const multi = await bootReport(await sharedBody(), { phone: true, live: true, tag: 'rotate-multi' });
  try {
    const view = multi.doc.querySelector('.report-view');
    assert.ok(multi.doc.querySelector('.prop-grid.compact'));
    multi.doc.activeElement = { matches: (q) => /textarea/.test(q) }; // a focused note: the rotation is skipped
    multi.env.phone = false;
    fire(multi.listeners, 'window', 'resize');
    await wait(320);
    assert.equal(multi.doc.querySelector('.report-view'), view, 'no re-render under a typing client');
    multi.doc.activeElement = null; // focus leaves the field: the skipped layout change is applied
    fire(multi.listeners, 'document', 'focusout');
    await wait(480);
    assert.notEqual(multi.doc.querySelector('.report-view'), view);
    assert.ok(multi.doc.querySelector('table.comp-table') && !multi.doc.querySelector('.prop-grid.compact'), 'desktop-width layout after rotation');
  } finally { multi.restore(); }
});

test('v2.16.7: every new phone rule is screen-only with a max-width; print rules untouched by the phone pass', () => {
  const css = readFileSync(resolve(SITE, 'report.css'), 'utf8');
  const start = css.lastIndexOf('/*', css.indexOf('v2.16.7 phone polish'));
  const end = css.indexOf('/* print-only street map');
  assert.ok(start > 0 && end > start);
  const sec = css.slice(start, end);
  const medias = [...sec.matchAll(/@media ([^{]+)\{/g)].map((m) => m[1].trim());
  assert.ok(medias.length >= 6);
  for (const m of medias) {
    if (m === 'screen' || m === '(hover: hover)') continue; // map placeholder (all widths, screen) and the link hover underline
    assert.match(m, /^screen and .*\(max-width: \d+px\)/, m);
  }
  // rules outside any @media in this section: only the masthead link reset and the hidden-by-default hint
  const top = sec.replace(/@media[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const sels = [...top.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim());
  assert.deepEqual(sels, ['.brand-agent-text a', '.brand-agent-text a:focus-visible', '.swipe-hint']);
  const print = css.slice(css.indexOf('@media print {'));
  for (const s of ['swipe-hint', 'has-more', 'fb-choices', 'ml-pin::after', 'safe-area', 'prop-card.no-photo']) assert.ok(!print.includes(s), s);
  // v2.16.7 review: compact cards printed from a phone keep their compact layout (no empty image tile). Scoped to
  // .prop-grid.compact, which only the viewer's phone flag renders, so desktop and the extension PDF are unaffected.
  const compactRules = [...print.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/^\s*([^{}@]*\.prop-grid\.compact[^{}]*)\{/gm)].map((m) => m[1].trim());
  assert.ok(compactRules.length >= 3, 'print rules for compact cards');
  for (const r of compactRules) for (const sel of r.split(/,(?![^(]*\))/)) assert.match(sel.trim(), /^\.prop-grid\.compact\b/, sel);
  assert.match(print, /\.prop-grid\.compact \.prop-media \{ aspect-ratio: auto;/);
});
