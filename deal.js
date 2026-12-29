/* usecaza.com/d/<slug>: public viewer for a shared deal (Share Deal Links v1).
   Every value from the API is treated as hostile. DOM is built only with
   createElement / textContent / setAttribute / append. No HTML strings. */
(function () {
  'use strict';

  var FN_URL = 'https://spdwunmcrbeifocsqmib.supabase.co/functions/v1/share-deal';
  var CTA_URL = 'https://usecaza.com/?utm_source=deal&utm_medium=footer&utm_campaign=share';
  var REPORT_EMAIL = 'gus@usecaza.com';
  var TIMEOUT_MS = 10000;
  var SLUG_RE = /^[0-9A-Za-z]{10}$/;
  var PATH_RE = /^\/d\/([0-9A-Za-z]{10})\/?$/;
  var EMAIL_RE = /^[^\s@"'<>()\\,;:]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
  var HEX_RE = /^#[0-9a-fA-F]{6}$/;
  var REF_RE = /^[a-z0-9.-]{1,100}$/;
  var TONES = { pos: 't-pos', neg: 't-neg', warn: 't-warn' };
  var HERO_KEYS = ['cf', 'cap', 'coc', 'dscr'];
  var HERO_COUNT = { 1: 'n1', 2: 'n2', 3: 'n3', 4: 'n4' };
  var DISCLAIMER = 'Estimates only, based on the assumptions shown. Not financial, legal or real estate advice. ' +
    'Verify every figure before making a decision. Not affiliated with Zillow.';
  var DASH = '—';

  var root = document.documentElement;
  var main = document.getElementById('deal');
  var params;
  try { params = new URLSearchParams(location.search || ''); } catch (e) { params = null; }
  var loadSeq = 0;

  /* ---------- local-only test hooks (ignored on any real host) ---------- */

  function isLocalHost() {
    var h = location.hostname;
    if (h === 'localhost' || h === '127.0.0.1' || h === '[::1]') return true;
    return h === '' && location.protocol === 'file:';
  }
  function qp(name) {
    if (!params || !isLocalHost()) return null;
    var v = params.get(name);
    return typeof v === 'string' && v ? v : null;
  }
  function fnUrl() {
    var h = location.hostname;
    var o = (h === 'localhost' || h === '127.0.0.1') ? qp('fn') : null;
    if (o) {
      try {
        var u = new URL(o);
        if ((u.protocol === 'http:' || u.protocol === 'https:') &&
            (u.hostname === 'localhost' || u.hostname === '127.0.0.1') &&
            !u.username && !u.password) {
          return u.origin + u.pathname;
        }
      } catch (e) { /* fall through */ }
    }
    return FN_URL;
  }

  /* ---------- small safe helpers ---------- */

  function str(v, max) {
    if (typeof v !== 'string') return '';
    var s = v.replace(/\s+/g, ' ').trim();
    return max && s.length > max ? s.slice(0, max) : s;
  }
  function arr(v, max) {
    return Array.isArray(v) ? v.slice(0, max) : [];
  }
  function obj(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;
  }
  function present(v) {
    return v !== null && v !== undefined && v !== '';
  }
  function fin(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }
  function fmtNum(v, digits) {
    if (!fin(v)) return DASH;
    return v.toLocaleString('en-US', { maximumFractionDigits: digits || 0 });
  }
  function fmtMoney(v) {
    if (!fin(v)) return DASH;
    return '$' + Math.round(v).toLocaleString('en-US');
  }
  function fmtDate(v) {
    if (typeof v !== 'string' || !v) return '';
    var d = new Date(v);
    if (!Number.isFinite(d.getTime())) return '';
    // A full timestamp shows in the viewer's own time zone; a date-only value ("2026-12-28") is a calendar day, kept as is.
    var opts = { month: 'short', day: 'numeric', year: 'numeric' };
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) opts.timeZone = 'UTC';
    return d.toLocaleDateString('en-US', opts);
  }
  function toneClass(t) {
    return (typeof t === 'string' && Object.prototype.hasOwnProperty.call(TONES, t)) ? TONES[t] : '';
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null && text !== '') n.textContent = String(text);
    return n;
  }
  function link(href, cls, text, external) {
    var a = el('a', cls, text);
    a.setAttribute('href', href);
    if (external) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer nofollow');
    }
    return a;
  }
  function clear(n) {
    while (n.firstChild) n.removeChild(n.firstChild);
  }

  /* ---------- client-side re-validation (§4.4) ---------- */

  function safeZillow(s) {
    if (typeof s !== 'string' || s.indexOf('https://www.zillow.com/') !== 0) return '';
    try {
      var u = new URL(s);
      if (u.protocol !== 'https:' || u.hostname !== 'www.zillow.com') return '';
      return u.href;
    } catch (e) { return ''; }
  }
  function safeTel(s) {
    if (typeof s !== 'string') return '';
    // Cut at an extension marker (x, ext, ;, #, comma pause) BEFORE stripping non-digits, so
    // "(312) 555-0148 x12" dials 3125550148, not 312555014812 (review S4).
    var main = s.split(/ext|x|;|#|,/i)[0];
    var d = main.replace(/[^0-9+]/g, '');
    return d.replace(/\+/g, '').length >= 7 ? 'tel:' + d : '';
  }
  function safeMail(s) {
    return (typeof s === 'string' && EMAIL_RE.test(s)) ? 'mailto:' + s : '';
  }
  function safeWebsite(s) {
    if (typeof s !== 'string' || !s) return null;
    try {
      var u = new URL(s);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      if (!u.hostname || u.username || u.password) return null;
      return { href: u.href, host: u.hostname };
    } catch (e) { return null; }
  }
  function refHost() {
    var r = document.referrer;
    if (typeof r !== 'string' || !r) return '';
    try {
      var h = new URL(r).hostname.toLowerCase();
      if (!REF_RE.test(h) || h === 'usecaza.com' || h === 'www.usecaza.com') return '';
      return h;
    } catch (e) { return ''; }
  }

  /* ---------- shared pieces ---------- */

  function setBusy(b) {
    main.setAttribute('aria-busy', b ? 'true' : 'false');
  }
  function resetAccent() {
    if (root.style && root.style.removeProperty) root.style.removeProperty('--deal-accent');
  }

  function ctaLine(slug) {
    var p = el('p', 'deal-cta');
    var a = link(CTA_URL, 'deal-cta-link');
    a.append(el('span', 'deal-cta-a', 'Analyzed with Caza'), el('span', 'deal-cta-sep', ' — '),
      el('span', 'deal-cta-b', 'Get the Caza extension for Zillow'));
    p.append(a);
    if (slug && SLUG_RE.test(slug)) {
      var subject = encodeURIComponent('Report shared link ' + slug);
      p.append(link('mailto:' + REPORT_EMAIL + '?subject=' + subject, 'deal-report', 'Report this page'));
    }
    return p;
  }

  function skeleton() {
    var w = el('div', 'deal-skel');
    w.setAttribute('aria-hidden', 'true');
    w.append(el('div', 'sk sk-kicker'), el('div', 'sk sk-h1'), el('div', 'sk sk-h1 sk-short'), el('div', 'sk sk-line'));
    var t = el('div', 'deal-tiles deal-tiles-hero');
    for (var i = 0; i < 4; i++) t.append(el('div', 'sk sk-tile'));
    w.append(t, el('div', 'sk sk-table'));
    return w;
  }

  function renderLoading() {
    resetAccent();
    clear(main);
    main.append(skeleton(), el('p', 'deal-sr', 'Loading the analysis…'));
    setBusy(true);
  }

  function renderMessage(kind, title, body, onRetry) {
    resetAccent();
    clear(main);
    document.title = 'Property analysis · Caza';
    var box = el('section', 'deal-state deal-state-' + kind);
    box.append(el('p', 'deal-kicker', kind === 'error' ? 'Connection problem' : 'Shared deal'));
    box.append(el('h1', 'deal-state-h', title));
    if (body) box.append(el('p', 'deal-state-p', body));
    if (onRetry) {
      var b = el('button', 'deal-btn deal-retry', 'Try again');
      b.setAttribute('type', 'button');
      b.addEventListener('click', function () { onRetry(); });
      box.append(b);
    }
    main.append(box);
    if (kind !== 'error') {
      var f = el('footer', 'deal-foot');
      f.append(ctaLine(null));
      main.append(f);
    }
    setBusy(false);
  }
  function renderNotFound() { renderMessage('notfound', 'This link doesn\'t exist.', ''); }
  function renderExpired() { renderMessage('expired', 'This link has expired.', 'Ask your agent for a fresh one.'); }
  function renderRevoked() { renderMessage('revoked', 'This link was turned off by the person who shared it.', ''); }
  function renderError(onRetry) {
    renderMessage('error', 'Couldn\'t load this analysis.', 'Check your connection.', onRetry || load);
  }

  /* ---------- deal sections ---------- */

  function factsList(p) {
    var out = [];
    function plural(n, one, many) { return n === 1 ? one : many; }
    if (present(p.beds)) out.push(fin(p.beds) ? fmtNum(p.beds, 1) + ' ' + plural(p.beds, 'bed', 'beds') : DASH + ' beds');
    if (present(p.baths)) out.push(fin(p.baths) ? fmtNum(p.baths, 2) + ' ' + plural(p.baths, 'bath', 'baths') : DASH + ' baths');
    if (present(p.sqft)) out.push(fmtNum(p.sqft) + ' sqft');
    if (present(p.units)) out.push(fin(p.units) ? fmtNum(p.units) + ' ' + plural(p.units, 'unit', 'units') : DASH + ' units');
    var ht = str(p.homeType, 40);
    if (ht) out.push(ht);
    if (present(p.yearBuilt)) out.push('Built ' + (fin(p.yearBuilt) ? String(Math.round(p.yearBuilt)) : DASH));
    return out;
  }

  function sectionHeader(data, p, demand) {
    var h = el('header', 'deal-head');
    h.append(el('p', 'deal-kicker', 'Property analysis'));
    h.append(el('h1', 'deal-address', str(p.address, 160)));

    var row = el('div', 'deal-head-row');
    if (present(p.price)) {
      var pr = el('p', 'deal-price');
      pr.append(el('span', 'deal-price-label', str(p.priceLabel, 24) || 'Price'));
      pr.append(el('span', 'deal-price-val', fmtMoney(p.price)));
      row.append(pr);
    }
    var d = obj(demand);
    if (d) {
      var badge = el('div', 'deal-demand');
      var score = fin(d.score) ? String(Math.round(d.score)) : DASH;
      badge.append(el('span', 'deal-demand-score', score));
      var txt = el('span', 'deal-demand-text');
      var lbl = str(d.label, 24);
      if (lbl) txt.append(el('span', 'deal-demand-label', lbl));
      txt.append(el('span', 'deal-demand-cap', 'Caza Demand Score'));
      badge.append(txt);
      row.append(badge);
    }
    if (row.firstChild) h.append(row);

    var facts = factsList(p);
    if (facts.length) {
      var ul = el('ul', 'deal-facts');
      facts.forEach(function (f) { ul.append(el('li', '', f)); });
      h.append(ul);
    }

    var meta = el('div', 'deal-head-meta');
    var z = safeZillow(p.zillowUrl);
    if (z) meta.append(link(z, 'deal-zillow', 'View listing on Zillow', true));
    var shared = fmtDate(data.createdAt);
    if (shared) meta.append(el('p', 'deal-shared', 'Shared ' + shared));
    if (meta.firstChild) h.append(meta);
    return h;
  }

  function tileNode(t) {
    var tc = toneClass(t.tone);
    var n = el('div', 'deal-tile' + (tc ? ' ' + tc : ''));
    n.append(el('p', 'deal-tile-label', str(t.label, 24)));
    var v = el('p', 'deal-tile-value');
    v.append(el('span', 'deal-tile-num', str(t.value, 24)));
    var unit = str(t.unit, 8);
    if (unit) v.append(el('span', 'deal-tile-unit', unit));
    n.append(v);
    // Links shared before Caza 2.16.9 read "All units rented. your gross income ...": start the sentence with a capital.
    var sub = str(t.sub, 140).replace(/^(All units rented\. )([a-z])/, function (m, a, c) { return a + c.toUpperCase(); });
    if (sub) n.append(el('p', 'deal-tile-sub', sub));
    return n;
  }

  function sectionNumbers(num) {
    var n = obj(num);
    if (!n) return null;
    var tiles = arr(n.tiles, 8).map(obj).filter(function (t) { return t && str(t.value, 24); });
    var rent = str(n.rent, 80);
    var rentSrc = str(n.rentSource, 80);
    var sources = str(n.sources, 300);
    var asm = arr(n.assumptions, 14).map(obj).filter(function (a) { return a && (str(a.label, 40) || str(a.value, 40)); });
    var checks = arr(n.checks, 6).map(function (c) { return str(c, 200); }).filter(Boolean);
    if (!tiles.length && !rent && !sources && !asm.length && !checks.length) return null;

    var s = el('section', 'deal-sec deal-numbers');
    s.setAttribute('aria-label', 'Key investor numbers');
    s.append(el('h2', 'deal-h2', 'Key investor numbers'));

    var hero = tiles.filter(function (t) { return typeof t.key === 'string' && HERO_KEYS.indexOf(t.key) >= 0; });
    var rest = tiles.filter(function (t) { return hero.indexOf(t) < 0; });
    if (hero.length) {
      var hg = el('div', 'deal-tiles deal-tiles-hero ' + (HERO_COUNT[hero.length] || 'n4'));
      hero.forEach(function (t) { hg.append(tileNode(t)); });
      s.append(hg);
    }
    if (rest.length) {
      var rg = el('div', 'deal-tiles deal-tiles-more');
      rest.forEach(function (t) { rg.append(tileNode(t)); });
      s.append(rg);
    }
    if (rent) {
      var rp = el('p', 'deal-rent');
      rp.append(el('span', 'deal-rent-k', 'Rent estimate: '), el('strong', '', rent));
      if (rentSrc) rp.append(el('span', 'deal-rent-src', ' (' + rentSrc + ')'));
      s.append(rp);
    }
    if (sources) s.append(el('p', 'deal-sources', sources));
    if (asm.length) {
      s.append(el('h3', 'deal-h3', 'Assumptions'));
      var dl = el('dl', 'deal-asm');
      asm.forEach(function (a) {
        var row = el('div', 'deal-asm-row');
        row.append(el('dt', '', str(a.label, 40)), el('dd', '', str(a.value, 40)));
        dl.append(row);
      });
      s.append(dl);
    }
    if (checks.length) {
      s.append(el('h3', 'deal-h3', 'Checks'));
      var ul = el('ul', 'deal-checks');
      checks.forEach(function (c) {
        var li = el('li');
        var icon = el('span', 'deal-check-icon', '⚠');
        icon.setAttribute('aria-hidden', 'true');
        li.append(icon, el('span', '', c));
        ul.append(li);
      });
      s.append(ul);
    }
    return s;
  }

  function compColumns(kind) {
    return [
      { k: 'address', h: 'Address', cls: 'c-addr', f: function (r) { return str(r.address, 120); } },
      { k: 'price', h: kind === 'rental' ? 'Rent/mo' : 'Price', cls: 'c-num', f: function (r) { return fmtMoney(r.price); } },
      { k: 'beds', h: 'Beds', cls: 'c-num', f: function (r) { return fmtNum(r.beds, 1); } },
      { k: 'baths', h: 'Baths', cls: 'c-num', f: function (r) { return fmtNum(r.baths, 2); } },
      { k: 'sqft', h: 'Sqft', cls: 'c-num', f: function (r) { return fmtNum(r.sqft); } },
      { k: 'ppsf', h: '$/sqft', cls: 'c-num', f: function (r) { return fmtMoney(r.ppsf); } },
      { k: 'distanceMi', h: 'Distance', cls: 'c-num', f: function (r) { return fin(r.distanceMi) ? fmtNum(r.distanceMi, 2) + ' mi' : DASH; } },
      { k: 'statusDate', h: 'Status/Date', cls: 'c-txt', f: function (r) {
        return [str(r.status, 30), str(r.date, 20)].filter(Boolean).join(' · ') || DASH;
      } }
    ];
  }
  function colPresent(rows, k) {
    return rows.some(function (r) {
      if (k === 'statusDate') return !!(str(r.status, 30) || str(r.date, 20));
      if (k === 'address') return true;
      return present(r[k]);
    });
  }

  function compSection(kind, block) {
    var b = obj(block);
    if (!b) return null;
    var summary = str(b.summary, 200);
    var rows = arr(b.rows, 10).map(obj).filter(function (r) { return r && str(r.address, 120); });
    if (!summary && !rows.length) return null;

    var title = kind === 'rental' ? 'Rental comps' : 'Sales comps';
    var s = el('section', 'deal-sec deal-comps');
    s.setAttribute('aria-label', title);
    s.append(el('h2', 'deal-h2', title));
    if (summary) s.append(el('p', 'deal-comps-sum', summary));
    if (rows.length) {
      var cols = compColumns(kind).filter(function (c) { return colPresent(rows, c.k); });
      var wrap = el('div', 'deal-table-wrap');
      wrap.setAttribute('role', 'region');
      wrap.setAttribute('aria-label', title + ' table');
      wrap.setAttribute('tabindex', '0');
      var table = el('table', 'deal-table');
      var thead = el('thead');
      var hr = el('tr');
      cols.forEach(function (c) {
        var th = el('th', c.cls, c.h);
        th.setAttribute('scope', 'col');
        hr.append(th);
      });
      thead.append(hr);
      var tbody = el('tbody');
      rows.forEach(function (r) {
        var tr = el('tr');
        cols.forEach(function (c) { tr.append(el('td', c.cls, c.f(r))); });
        tbody.append(tr);
      });
      table.append(thead, tbody);
      wrap.append(table);
      s.append(wrap);
    }
    return s;
  }

  function sectionAgent(data) {
    if (data.isPro !== true) return null;
    var b = obj(data.branding);
    if (!b) return null;
    var name = str(b.name, 80);
    if (!name) return null;

    var card = el('aside', 'deal-agent');
    card.setAttribute('aria-label', 'Prepared by');
    card.append(el('p', 'deal-kicker', 'Prepared by'));
    card.append(el('p', 'deal-agent-name', name));
    var brokerage = str(b.brokerage, 80);
    if (brokerage) card.append(el('p', 'deal-agent-brk', brokerage));
    var lic = str(b.license, 40);
    if (lic) card.append(el('p', 'deal-agent-lic', lic));

    var actions = el('div', 'deal-agent-actions');
    var phone = str(b.phone, 30);
    var tel = safeTel(phone);
    if (tel) actions.append(link(tel, 'deal-btn', phone));
    var email = str(b.email, 120);
    var mail = safeMail(email);
    if (mail) actions.append(link(mail, 'deal-btn deal-btn-ghost', email));
    var web = safeWebsite(str(b.website, 128));
    if (web) actions.append(link(web.href, 'deal-agent-web', web.host, true));
    if (actions.firstChild) card.append(actions);

    var hex = typeof b.accentHex === 'string' ? b.accentHex : '';
    if (HEX_RE.test(hex) && root.style && root.style.setProperty) {
      root.style.setProperty('--deal-accent', hex);
    }
    return card;
  }

  function renderDeal(data, slug) {
    var d = obj(data) && obj(data.deal);
    var p = d && obj(d.property);
    if (!p || !str(p.address, 160)) { renderError(); return; }

    resetAccent();
    clear(main);
    document.title = str(p.address, 160) + ' · Caza';

    var article = el('article', 'deal-body');
    article.append(sectionHeader(data, p, d.demand));
    var parts = [sectionNumbers(d.numbers)];
    var comps = obj(d.comps);
    if (comps) parts.push(compSection('sales', comps.sales), compSection('rental', comps.rental));
    parts.push(sectionAgent(data));
    parts.forEach(function (x) { if (x) article.append(x); });

    article.append(el('p', 'deal-disclaimer', DISCLAIMER));
    var foot = el('footer', 'deal-foot');
    foot.append(ctaLine(slug));
    var exp = fmtDate(data.expiresAt);
    if (exp) foot.append(el('p', 'deal-expiry', 'This link expires ' + exp + '.'));
    article.append(foot);

    main.append(article);
    setBusy(false);
  }

  /* ---------- load (§4.4) ---------- */

  function getSlug() {
    var m = (location.pathname || '').match(PATH_RE);
    if (m) return m[1];
    var q = qp('slug');
    return q && SLUG_RE.test(q) ? q : null;
  }

  function load() {
    var seq = ++loadSeq;
    var demo = qp('demo');
    if (demo && Object.prototype.hasOwnProperty.call(DEMOS, demo)) { DEMOS[demo](); return; }

    var slug = getSlug();
    if (!slug) { renderNotFound(); return; }

    var url = fnUrl() + '?slug=' + encodeURIComponent(slug);
    var ref = refHost();
    if (ref) url += '&ref=' + encodeURIComponent(ref);
    if (location.hash === '#preview') url += '&nc=1';

    renderLoading();
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, TIMEOUT_MS);
    var opts = { method: 'GET', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' };
    if (ctrl) opts.signal = ctrl.signal;

    var stale = function () { return seq !== loadSeq; };
    var p;
    try { p = fetch(url, opts); } catch (e) { p = Promise.reject(e); }
    p.then(function (res) {
      var status = res && res.status;
      if (status === 200) {
        return res.json().then(function (body) {
          clearTimeout(timer);
          if (!stale()) renderDeal(body, slug);
        });
      }
      if (status === 404 || status === 400) { clearTimeout(timer); if (!stale()) renderNotFound(); return; }
      if (status === 410) {
        return res.json().catch(function () { return null; }).then(function (body) {
          clearTimeout(timer);
          if (stale()) return;
          var err = obj(body) && obj(body.error);
          if (err && err.reason === 'revoked') renderRevoked(); else renderExpired();
        });
      }
      clearTimeout(timer);
      if (!stale()) renderError();
    }).catch(function () {
      clearTimeout(timer);
      if (!stale()) renderError();
    });
  }

  /* ---------- demo fixtures (localhost / file:// only, via ?demo=) ---------- */

  function iso(daysFromNow) { return new Date(Date.now() + daysFromNow * 86400000).toISOString(); }
  function wrapDemo(deal, branding, isPro) {
    return { slug: 'DemoDeal01', deal: deal, branding: branding, isPro: isPro, createdAt: iso(-2), expiresAt: iso(88) };
  }
  function demoFree() {
    return wrapDemo({
      v: 1,
      property: { address: '1427 Alder Creek Dr, Sacramento, CA 95822', price: 489000, priceLabel: 'List price',
        beds: 3, baths: 2, sqft: 1540, units: null, homeType: 'Single family', yearBuilt: 1978, zpid: '25812345',
        zillowUrl: 'https://www.zillow.com/homedetails/25812345_zpid/' },
      demand: null,
      numbers: {
        tiles: [
          { key: 'cf', label: 'Monthly cash flow', value: '-$214', unit: '/mo', sub: 'range -$498 to +$71 if rent ±10% or rate ±0.5%', tone: 'neg' },
          { key: 'cap', label: 'Cap rate', value: '5.1%', unit: '', sub: 'NOI after taxes, insurance, vacancy and repairs', tone: '' }
        ],
        rent: '$2,650/mo', rentSource: 'Rental comps (asking)', sources: '', assumptions: [], checks: []
      },
      comps: null
    }, null, false);
  }
  function demoPro() {
    return wrapDemo({
      v: 1,
      property: { address: '2318 W Larchmont Ave, Chicago, IL 60618', price: 1150000, priceLabel: 'List price',
        beds: 8, baths: 4, sqft: 4120, units: 4, homeType: 'Multi-family (2-4 units)', yearBuilt: 1912, zpid: '3810245',
        zillowUrl: 'https://www.zillow.com/homedetails/2318-W-Larchmont-Ave-Chicago-IL-60618/3810245_zpid/' },
      demand: { score: 82, label: 'High demand' },
      numbers: {
        tiles: [
          { key: 'cf', label: 'Monthly cash flow', value: '+$1,184', unit: '/mo', sub: 'range +$612 to +$1,760 if rent ±10% or rate ±0.5%', tone: 'pos' },
          { key: 'cap', label: 'Cap rate', value: '6.4%', unit: '', sub: 'NOI = rent roll less taxes, insurance, vacancy, repairs, capex', tone: '' },
          { key: 'dscr', label: 'DSCR', value: '1.28x', unit: '', sub: 'lenders usually want 1.20x or more', tone: '' },
          { key: 'coc', label: 'Cash-on-cash', value: '4.9%', unit: '', sub: 'on $291,500 cash invested', tone: 'warn' },
          { key: 'ppu', label: 'Price/unit', value: '$287,500', unit: '', sub: '4 units, parsed from the listing text', tone: '' },
          { key: 'ppsf', label: 'Price/sqft', value: '$279', unit: '', sub: 'list price ÷ 4,120 sqft', tone: '' },
          { key: 'grm', label: 'GRM', value: '11.9', unit: '', sub: 'price ÷ annual gross rent', tone: '' }
        ],
        rent: '$8,050/mo (4 units)', rentSource: 'Rent roll from the listing',
        sources: 'Taxes from the county record. Insurance estimated at 0.45% of price. Rents from the listing description, checked against rental comps.',
        assumptions: [
          { label: 'Down payment', value: '25%' }, { label: 'Interest rate', value: '6.75%' },
          { label: 'Loan term', value: '30 years' }, { label: 'Property tax', value: '$1,742/mo' },
          { label: 'Insurance', value: '$431/mo' }, { label: 'Vacancy', value: '5%' },
          { label: 'Repairs', value: '5%' }, { label: 'Capex', value: '5%' }, { label: 'Management', value: '8%' }
        ],
        checks: ['Two units are listed as month-to-month; confirm current leases.', 'Property tax may reassess after sale.']
      },
      comps: {
        sales: { summary: '6 recent sales within 0.8 mi, median $271,000 per unit.', rows: [
          { address: '2251 W Belle Plaine Ave', price: 1095000, beds: 8, baths: 4, sqft: 3900, ppsf: 281, distanceMi: 0.3, status: 'Sold', date: 'Oct 2026' },
          { address: '4012 N Leavitt St', price: 1210000, beds: 9, baths: 5, sqft: 4300, ppsf: 281, distanceMi: 0.5, status: 'Sold', date: 'Sep 2026' },
          { address: '2440 W Cullom Ave', price: 1030000, beds: 7, baths: 4, sqft: 3650, ppsf: 282, distanceMi: 0.6, status: 'Sold', date: 'Aug 2026' },
          { address: '3951 N Claremont Ave', price: 1175000, beds: 8, baths: 4.5, sqft: 4050, ppsf: 290, distanceMi: 0.8, status: 'Sold', date: 'Jul 2026' }
        ] },
        rental: { summary: '5 two-bedroom rentals nearby, median $2,050/mo.', rows: [
          { address: '2307 W Irving Park Rd #2', price: 2100, beds: 2, baths: 1, sqft: 1000, ppsf: null, distanceMi: 0.2, status: 'For rent', date: '' },
          { address: '4116 N Oakley Ave #1', price: 1975, beds: 2, baths: 1, sqft: null, ppsf: null, distanceMi: 0.4, status: 'For rent', date: '' },
          { address: '2142 W Berteau Ave #G', price: 2050, beds: 2, baths: 1, sqft: 950, ppsf: null, distanceMi: 0.6, status: 'For rent', date: '' }
        ] }
      }
    }, { name: 'Dana Whitfield', brokerage: 'North Branch Realty Group', phone: '(312) 555-0148',
      email: 'dana@northbranchrealty.com', website: 'https://www.northbranchrealty.com/dana',
      license: 'IL License #475.182736', accentHex: '#1F6F5C' }, true);
  }
  function demoHostile() {
    var x = '<script>alert(1)</script><img src=x onerror=alert(1)>';
    return wrapDemo({
      v: 1,
      property: { address: x + ' 1 Evil St', price: NaN, priceLabel: x, beds: Infinity, baths: '<b>2</b>', sqft: -Infinity,
        units: NaN, homeType: x, yearBuilt: NaN, zpid: x, zillowUrl: 'javascript:alert(1)' },
      demand: { score: NaN, label: x },
      numbers: {
        tiles: [
          { key: 'cf', label: x, value: x, unit: x, sub: x, tone: 'pos evil' },
          { key: 'cap', label: x, value: Infinity, unit: '', sub: x, tone: 'constructor' },
          { key: '__proto__', label: x, value: x, unit: '', sub: x, tone: '__proto__' },
          { key: 'coc', label: x, value: '"><img src=x onerror=alert(1)>', unit: '', sub: '', tone: 'neg' }
        ],
        rent: x, rentSource: x, sources: x,
        assumptions: [{ label: x, value: x }], checks: [x, x]
      },
      comps: {
        sales: { summary: x, rows: [{ address: x, price: NaN, beds: Infinity, baths: x, sqft: NaN, ppsf: -Infinity, distanceMi: NaN, status: x, date: x }] },
        rental: { summary: x, rows: [{ address: x, price: 'abc', beds: null, baths: null, sqft: null, ppsf: null, distanceMi: null, status: '', date: '' }] }
      }
    }, { name: x + ' Agent', brokerage: x, phone: '<b>1</b>', email: 'a@b.c?subject=<script>',
      website: 'javascript:alert(1)', license: x, accentHex: 'red;background:url(x)' }, true);
  }

  var DEMOS = {
    free: function () { renderDeal(demoFree(), 'DemoDeal01'); },
    pro: function () { renderDeal(demoPro(), 'DemoDeal01'); },
    hostile: function () { renderDeal(demoHostile(), 'DemoDeal01'); },
    loading: function () { renderLoading(); },
    notfound: function () { renderNotFound(); },
    expired: function () { renderExpired(); },
    revoked: function () { renderRevoked(); },
    error: function () {
      renderError(function () {
        renderLoading();
        setTimeout(function () { renderDeal(demoPro(), 'DemoDeal01'); }, 400);
      });
    }
  };

  if (main) load();
})();
