/* Caza header (2026-12-17): frosted after 8px of scroll, light glass over light sections, "Menu" panel under 900px.
   Homepage: blocks below the fold fade up once. No scroll listeners; IntersectionObserver only. */
(function () {
  var top = document.querySelector('header.top');
  if (!top) return;
  var doc = document.documentElement;

  // Menu (CSS shows the button under 900px only, and only when html has the js class).
  var btn = top.querySelector('.nav-toggle'), nav = document.getElementById('top-nav');
  if (btn && nav) {
    var set = function (open, focusBtn) {
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      nav.classList.toggle('is-open', open);
      top.classList.toggle('nav-open', open);
      if (!open && focusBtn) btn.focus();
    };
    btn.addEventListener('click', function () { set(btn.getAttribute('aria-expanded') !== 'true'); });
    nav.addEventListener('click', function (e) { if (e.target.closest('a')) set(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && nav.classList.contains('is-open')) set(false, true); });
    document.addEventListener('click', function (e) { if (nav.classList.contains('is-open') && !top.contains(e.target)) set(false); });
    var wide = window.matchMedia('(min-width: 900px)');
    var onWide = function (m) { if (m.matches) set(false); };
    if (wide.addEventListener) wide.addEventListener('change', onWide); else if (wide.addListener) wide.addListener(onWide);
  }

  if (!('IntersectionObserver' in window)) return;

  // Scrolled state from an 8px sentinel at the top of the page.
  var s = document.createElement('div');
  s.setAttribute('aria-hidden', 'true');
  s.style.cssText = 'position:absolute;top:0;left:0;width:1px;height:8px;pointer-events:none';
  document.body.insertBefore(s, document.body.firstChild);
  new IntersectionObserver(function (es) { top.classList.toggle('is-scrolled', !es[0].isIntersecting); }).observe(s);

  // Light or dark: whatever sits just under the header decides. Colour fades start only after the first reading.
  function isLight(el) {
    var c = getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
    if (!c || (c.length > 3 && +c[3] === 0)) return true; // transparent = white page
    return (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) > 150;
  }
  var bands = [].slice.call(document.querySelectorAll('main > *, body > footer')).filter(function (el) { return el.offsetHeight > 0; });
  var light = bands.map(isLight), io;
  function watch() {
    if (io) io.disconnect();
    var h = top.offsetHeight;
    io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) top.classList.toggle('on-light', light[bands.indexOf(e.target)]); });
      if (!top.classList.contains('ready')) requestAnimationFrame(function () { requestAnimationFrame(function () { top.classList.add('ready'); }); });
    }, { rootMargin: -h + 'px 0px ' + (h + 2 - window.innerHeight) + 'px 0px' });
    bands.forEach(function (b) { io.observe(b); });
  }
  watch();
  var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(watch, 200); });

  // Homepage reveals: only below the fold, only when motion is allowed.
  if (!document.querySelector('.hero') || !window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return;
  var sel = '.section-intro, .section-h, .moment-head, .moment-stage, .moment-cols > div, .feature-text, .feature-shot, ' +
            '.renters .wrap > *, .guides-home > a, .who > div, .steps, .faq, .closing';
  var els = [].slice.call(document.querySelectorAll(sel)).filter(function (el) {
    return el.getBoundingClientRect().top > window.innerHeight;
  });
  els = els.filter(function (el) { return !els.some(function (o) { return o !== el && o.contains(el); }); });
  if (!els.length) return;
  doc.classList.add('motion');
  var ro = new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); ro.unobserve(e.target); } });
  }, { rootMargin: '0px 0px -8% 0px' });
  els.forEach(function (el) {
    var p = el.parentElement, kids = p ? [].slice.call(p.children) : [];
    if (/guides-home|who|moment-cols/.test(p.className)) el.style.setProperty('--i', kids.indexOf(el) % 4);
    if (el.classList.contains('feature-shot')) el.classList.add('from-right');
    if (el.classList.contains('steps')) [].forEach.call(el.children, function (li, i) { li.style.setProperty('--i', i); });
    el.classList.add('reveal');
    ro.observe(el);
  });
})();

/* Caza: phone visitors can't install a Chrome extension, so on phones the store
   buttons become "send it to my computer" (share sheet, or email as a fallback).
   No tracking, no cookies, nothing sent anywhere by this script. */
(function () {
  var mq = window.matchMedia ? window.matchMedia('(max-width: 820px) and (pointer: coarse)') : null;
  if (!mq || !mq.matches) return;
  document.documentElement.classList.add('is-phone');
  var url = 'https://chromewebstore.google.com/detail/oojoopmelbnbddhjmemdggbkeflhjnpk?utm_source=usecaza&utm_medium=mobile-share&utm_campaign=send-to-desktop';
  var title = 'Caza for Chrome';
  var text = 'Open this on your computer to add Caza to Chrome:';
  var mail = 'mailto:?subject=' + encodeURIComponent(title + ' (open on your computer)') +
             '&body=' + encodeURIComponent(text + '\n' + url);
  function send(e) {
    if (navigator.share) {
      e.preventDefault();
      navigator.share({ title: title, text: text, url: url }).catch(function () {});
    }
  }
  var links = document.querySelectorAll('a[href*="chromewebstore.google.com/detail/oojoopmelbnbddhjmemdggbkeflhjnpk"]');
  for (var i = 0; i < links.length; i++) {
    var a = links[i];
    if (a.closest('.foot-nav')) continue;
    a.href = mail;
    a.removeAttribute('target');
    a.textContent = a.closest('.top') ? 'Get the link' : 'Send it to my computer';
    a.addEventListener('click', send);
  }
  // Calculator pages are meant to be used on a phone; the sticky bar would cover results and inputs,
  // so they keep the converted links above but get no bar.
  if (!/^\/tools(\/|$)/.test(location.pathname)) {
    var bar = document.createElement('div');
    bar.className = 'm-bar';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Get Caza on your computer');
    bar.innerHTML = '<span>Caza runs on Chrome on your computer.</span>';
    var b = document.createElement('a');
    b.className = 'btn';
    b.href = mail;
    b.textContent = 'Send me the link';
    b.addEventListener('click', send);
    bar.appendChild(b);
    document.body.appendChild(bar);
    document.body.classList.add('has-mbar');
    // Guides: the bar comes in after a short scroll (200px, was 520px) so a reader who wants Caza sees the
    // handoff early. It stays hidden while the in-page install card is on screen, so the two never stack.
    var isGuide = /^\/guides\//.test(location.pathname);
    function onScroll() {
      var y = window.scrollY || 0;
      var nearEnd = (window.innerHeight + y) >= (document.documentElement.scrollHeight - 160);
      var card = isGuide ? document.querySelector('.early-cta') : null;
      var r = card ? card.getBoundingClientRect() : null;
      var cardInView = !!r && r.bottom > 0 && r.top < window.innerHeight;
      bar.classList.toggle('show', y > (isGuide ? 200 : 520) && !nearEnd && !cardInView);
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }
})();
