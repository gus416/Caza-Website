/* Caza: phone visitors can't install a Chrome extension, so on phones the store
   buttons become "send it to my computer" (share sheet, or email as a fallback).
   No tracking, no cookies, nothing sent anywhere by this script. */
(function () {
  var mq = window.matchMedia ? window.matchMedia('(max-width: 820px) and (pointer: coarse)') : null;
  if (!mq || !mq.matches) return;
  document.documentElement.classList.add('is-phone');
  // Store link sent to the visitor's computer, tagged with the page it was sent from.
  function campaign() {
    if (/^Page not found/i.test(document.title)) return '404';
    var p = location.pathname.replace(/\/+$/, '').replace(/\.html$/, '');
    if (p === '' || p === '/index') return 'home';
    var parts = p.split('/').filter(Boolean);
    if (parts[0] === 'guides' && parts[1]) return parts[1];
    if (parts[0] === 'tools' && parts[1]) return 'tools-' + parts[1];
    return parts[parts.length - 1] || 'home';
  }
  // Offer test pages: keep the arm's own tagged store link (body data-offer-store) so a link
  // sent from a phone to a computer still credits the right arm. Falls back to the m.js scheme.
  var offerStore = document.body && document.body.getAttribute('data-offer-store');
  var url = offerStore || ('https://chromewebstore.google.com/detail/oojoopmelbnbddhjmemdggbkeflhjnpk?utm_source=usecaza.com&utm_medium=website&utm_campaign=' +
            encodeURIComponent(campaign()) + '&utm_content=mobile-share');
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
  var ctas = []; // the page's own "Send it to my computer" buttons (not the header one)
  for (var i = 0; i < links.length; i++) {
    var a = links[i];
    if (a.closest('.foot-nav')) continue;
    if (!a.closest('.top')) ctas.push(a);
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
    // On every page it also stays hidden while one of the page's own send buttons is on screen (the hero,
    // the free plan on /pricing, the closing band) and once the footer comes into view, so it never covers them.
    var isGuide = /^\/guides\//.test(location.pathname);
    var foot = document.querySelector('.foot');
    var ticking = false;
    function inView(el) {
      var r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < window.innerHeight && (r.width > 0 || r.height > 0);
    }
    function update() {
      ticking = false;
      var y = window.scrollY || 0;
      var nearEnd = foot ? foot.getBoundingClientRect().top < window.innerHeight
                         : (window.innerHeight + y) >= (document.documentElement.scrollHeight - 160);
      var card = isGuide ? document.querySelector('.early-cta') : null;
      var cardInView = !!card && inView(card);
      var ctaInView = false;
      for (var j = 0; j < ctas.length && !ctaInView; j++) ctaInView = inView(ctas[j]);
      bar.classList.toggle('show', y > (isGuide ? 200 : 520) && !nearEnd && !cardInView && !ctaInView);
    }
    function onScroll() {
      if (!ticking) { ticking = true; window.requestAnimationFrame(update); }
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    update();
  }
})();
