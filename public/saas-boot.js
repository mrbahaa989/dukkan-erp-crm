/* Dukkan ERP — Multi-tenant path-prefix boot shim (/t/<slug>/...) — CSP-safe, zero inline code */
(function () {
  'use strict';
  var m = window.location.pathname.match(/^\/t\/([a-z0-9][a-z0-9-]{2,31})(?:\/|$)/i);
  if (!m) {
    window.DK_TENANT_SLUG = '';
    window.DK_TENANT_BASE = '';
    return;
  }
  var slug = m[1].toLowerCase();
  var base = '/t/' + slug;
  window.DK_TENANT_SLUG = slug;
  window.DK_TENANT_BASE = base;

  // Transparently prefix same-origin tenant API/webhook calls
  var origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      try {
        if (typeof input === 'string') {
          if (/^\/(api|hooks|webhooks)(\/|$)/.test(input) && !/^\/api\/saas\/(plans|check-slug|signup|admin)(\/|$)/.test(input)) {
            input = base + input;
          }
        } else if (input && typeof input.url === 'string') {
          var u = new URL(input.url, window.location.origin);
          if (u.origin === window.location.origin && /^\/(api|hooks|webhooks)(\/|$)/.test(u.pathname) && !/^\/api\/saas\/(plans|check-slug|signup|admin)(\/|$)/.test(u.pathname)) {
            input = new Request(base + u.pathname + u.search + u.hash, input);
          }
        }
      } catch { /* leave request unchanged if unparseable */ }
      return origFetch.call(this, input, init);
    };
  }

  // Keep tenant-scoped links inside /t/<slug>/ (preserve global /landing, /signup, /admin)
  function rewritePath(href) {
    if (!href || typeof href !== 'string') return href;
    if (/^\/t\//i.test(href)) return href;
    if (/^\/(store|loyalty|guide|track|receipt|inbox|api\/products\.csv|api\/sales\.csv|api\/barcode\.svg|api\/backup(\.db)?|api\/saas\/proofs)(\/|\?|$)/.test(href)) {
      return base + href;
    }
    if (href === '/') return base + '/';
    return href;
  }

  document.addEventListener('click', function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!a) return;
    var raw = a.getAttribute('href');
    var next = rewritePath(raw);
    if (next !== raw) a.setAttribute('href', next);
  }, true);
})();
