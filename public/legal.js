(function () {
  'use strict';
  const i18n = window.DK_I18N;
  const apply = (lang) => {
    const isEn = lang === 'en';
    document.documentElement.lang = isEn ? 'en' : 'ar';
    document.documentElement.dir = isEn ? 'ltr' : 'rtl';
    document.querySelectorAll('[data-lang-block]').forEach((el) => {
      el.hidden = el.getAttribute('data-lang-block') !== (isEn ? 'en' : 'ar');
    });
    const btn = document.getElementById('legalLangBtn');
    if (btn) btn.textContent = isEn ? 'العربية' : 'EN';
    const titleEl = document.querySelector(`[data-doc-title-${isEn ? 'en' : 'ar'}]`);
    if (titleEl) {
      const txt = titleEl.getAttribute(`data-doc-title-${isEn ? 'en' : 'ar'}`);
      if (txt) document.title = txt;
    }
  };
  const initial = i18n?.getLang?.() || (localStorage.getItem('dk_lang') === 'en' ? 'en' : 'ar');
  apply(initial);
  const btn = document.getElementById('legalLangBtn');
  if (btn) {
    btn.addEventListener('click', () => {
      const next = document.documentElement.lang === 'en' ? 'ar' : 'en';
      if (i18n?.setLang) i18n.setLang(next);
      else localStorage.setItem('dk_lang', next);
      apply(next);
    });
  }
})();
