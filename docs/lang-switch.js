window.__JF_LANG_TARGET__ = "zh/";
window.__JF_LANG_LABEL__ = "Chinese";
window.__JF_LANG_ARIA__ = "Switch to Chinese";
(function () {
  var mounted = false;
  function makeLink() {
    var a = document.createElement('a');
    a.id = 'jf-lang-switch';
    a.setAttribute('href', window.__JF_LANG_TARGET__ || 'zh/');
    a.textContent = window.__JF_LANG_LABEL__ || 'Chinese';
    a.setAttribute('aria-label', window.__JF_LANG_ARIA__ || 'Switch language');
    a.setAttribute('data-no-i18n', 'true');
    a.style.cssText = 'display:inline-flex;align-items:center;height:28px;padding:0 10px;border-radius:999px;border:1px solid #eadfd3;background:#fff;color:#5b4636;font:600 12px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif;text-decoration:none;white-space:nowrap;';
    return a;
  }
  function mount() {
    if (mounted) return;
    var host = document.querySelector('.topbar-right');
    if (host) {
      if (!host.querySelector('#jf-lang-switch')) host.appendChild(makeLink());
      mounted = true;
      return;
    }
    if (!document.getElementById('jf-lang-switch')) {
      var a = makeLink();
      a.style.position = 'fixed';
      a.style.right = '12px';
      a.style.bottom = '12px';
      a.style.zIndex = '9999';
      a.style.boxShadow = '0 4px 14px rgba(58,42,28,.12)';
      document.body.appendChild(a);
    }
  }
  function start() {
    mount();
    if (mounted) return;
    var ob = new MutationObserver(function () {
      mount();
      if (mounted) ob.disconnect();
    });
    ob.observe(document.body, { childList: true, subtree: true });
    setTimeout(function () { ob.disconnect(); mount(); }, 6000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
