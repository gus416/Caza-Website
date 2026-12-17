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
