// tests/report-viewer.test.mjs — /r/<slug> Shareable Client Report viewer (CAZA MLS Report Compiler v2).
// Run: node --test tests/report-viewer.test.mjs   (CAZA_EXT=<path to extension-staging> to check the synced copies)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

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
