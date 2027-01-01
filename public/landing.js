(() => {
  const $ = (s) => document.querySelector(s);

  // Mobile navigation drawer
  const menuBtn = $('#menuBtn');
  const drawer = $('#mobileDrawer');
  if (menuBtn && drawer) {
    menuBtn.addEventListener('click', () => {
      const open = drawer.classList.toggle('open');
      menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    drawer.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        drawer.classList.remove('open');
        menuBtn.setAttribute('aria-expanded', 'false');
      });
    });
  }

  // Validated lead capture submission -> POST /api/public/lead
  const form = $('#leadForm');
  const msgEl = $('#leadMsg');
  const submitBtn = $('#leadSubmit');

  function showMsg(text, kind) {
    if (!msgEl) return;
    msgEl.textContent = text;
    msgEl.className = 'form-msg show ' + kind;
  }

  if (form) {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = ($('#leadName')?.value || '').trim();
      const phone = ($('#leadPhone')?.value || '').trim();
      const businessType = $('#leadBusiness')?.value || 'general';
      const plan = $('#leadPlan')?.value || 'scale';
      const note = ($('#leadNote')?.value || '').trim();

      if (name.length < 2) {
        showMsg('يرجى كتابة الاسم الكامل بشكل صحيح.', 'err');
        $('#leadName')?.focus();
        return;
      }
      if (phone.replace(/\D/g, '').length < 8) {
        showMsg('يرجى إدخال رقم هاتف أو واتساب صحيح (8 أرقام على الأقل).', 'err');
        $('#leadPhone')?.focus();
        return;
      }

      const prevLabel = submitBtn ? submitBtn.textContent : '';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'جاري الإرسال...';
      }
      msgEl.className = 'form-msg';

      try {
        const res = await fetch('/api/public/lead', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, phone, businessType, plan, note }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          showMsg(data.error || 'تعذر إرسال الطلب حاليًا. حاول مرة أخرى.', 'err');
          return;
        }
        form.reset();
        const planSelect = $('#leadPlan');
        if (planSelect) planSelect.value = plan;
        showMsg('تم استلام طلبك بنجاح! ستجد التفاصيل في صندوق الطلبات بالنظام، وسيتواصل معك الفريق قريبًا.', 'ok');
      } catch {
        showMsg('حدث خطأ في الاتصال بالخادم. يرجى المحاولة مرة أخرى.', 'err');
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = prevLabel || 'إرسال طلب النسخة';
        }
      }
    });
  }

  // Interactive 6-step feature tour
  const TOUR_STEPS = [
    {
      title: 'كاشير أوفلاين، دفع مختلط، وتقرير Z احترافي',
      desc: 'بيع مستمر حتى عند انقطاع الإنترنت مع اختيار الفرع النشط، تقسيم الفاتورة بين الكاش وإنستاباي والمحفظة والكارت والآجل، وطباعة حرارية صامتة 58mm أو 80mm أو A4.',
      points: [
        'طابور مزامنة محلي يرفع الفواتير تلقائيًا فور عودة الشبكة',
        'رفض تلقائي لأي فرق ولو قرش واحد في الدفع المختلط',
        'تقرير Z مطبوع يفصل الكاش الفعلي عن المحافظ وإنستاباي والكروت',
        'دعم صور المنتجات المصغرة وخصم التصفية المباشر داخل الكاشير',
      ],
      cta: 'جرّب الكاشير الآن',
      href: '/',
    },
    {
      title: 'تطبيق المندوبات (APK): بيع، تتبع، وحماية كاملة',
      desc: 'تطبيق أندرويد مستقل يفتح مباشرة على البيع بالقطعة من العهدة، يربط كل مندوبة بموبايل واحد عبر QR وPIN، ويوصل موقع كل بيعة وحركة مباشرة على خرائط OpenStreetMap المجانية.',
      points: [
        'كشف الموقع الوهمي (Fake GPS) مع إيقاف البيع وتنبيه فوري للمالك',
        'موافقة المالك على البيع الآجل قبل اعتماد الفاتورة وسقف خصم صارم',
        'مسح الباركود بالكاميرا، طابعة بلوتوث حرارية ESC/POS، وفاتورة واتساب',
        'زر طوارئ SOS، هدف يومي وعمولة، وتتبع يتوقف فور «أنهي اليوم»',
      ],
      cta: 'اكتشف تطبيق المندوبات',
      href: '#reps',
    },
    {
      title: 'مزامنة الفروع وإقران الأجهزة بـ QR وكود 6 أرقام',
      desc: 'اربط أي جهاز كاشير أو فرع جديد خلال ثوانٍ عبر QR أو رمز استخدام واحد، وراقب التحويلات المخزنية ومراجعة تعارضات الأسعار من درج المزامنة المباشر.',
      points: [
        'رموز إقران مؤقتة صالحة 10 دقائق محفوظة بتجزئة SHA-256',
        'معاينة حية لرصيد الفرع المُرسل والمستلم قبل اعتماد التحويل',
        'مراجعة تعارضات الأسعار جنبًا إلى جنب دون التأثير على البيع',
        'ملخص موحد لمبيعات ومخزون جميع الفروع في شاشة واحدة',
      ],
      cta: 'افتح مركز المزامنة',
      href: '/',
    },
    {
      title: 'متجر إلكتروني، تتبع طلب، وبوابة نقاط الولاء',
      desc: 'ارفع صور منتجاتك بضغط تلقائي، فعّل مناطق التوصيل وعهدة الطيارين، واسمح لعملائك بتتبع الطلبات والاستعلام عن نقاط الولاء من بوابة /loyalty بخصوصية تامة.',
      points: [
        'تسعير شحن محفوظ على الخادم يمنع أي تلاعب من المتصفح',
        'بوابة ولاء عامة تعرض النقاط والفئة بدون كشف رقم الهاتف أو المديونية',
        'بوستر عروض جاهز بكود QR حقيقي للطباعة ومشاركة واتساب',
        'حملات واتساب مستهدفة للعملاء الخاملين وVIP',
      ],
      cta: 'جرّب بوابة الولاء',
      href: '/loyalty',
    },
    {
      title: 'تحديثات واتساب التلقائية ونسخ احتياطي SHA-256',
      desc: 'أرسل للعميل حالة طلبه تلقائيًا، واستقبل ملخصًا يوميًا للمبيعات والأرباح عبر واتساب مع حماية كاملة للبيانات عبر نسخ احتياطية ذرية مفحوصة ببصمة SHA-256.',
      points: [
        'إشعار تلقائي للعميل عند التجهيز أو الجاهزية أو الإلغاء',
        'ملخص يومي للمالك يقسم المبيعات حسب الفرع وطريقة الدفع',
        'فحص سلامة النسخ الاحتياطية ورفض أي ملف معدّل أو تالف',
        'نسخة أمان تلقائية قبل تنفيذ أي عملية استعادة بيانات',
      ],
      cta: 'افتح النظام',
      href: '/',
    },
    {
      title: 'تشغيل تلقائي بضغطة زر على Windows أو VPS',
      desc: 'اختر أسرع طريقة لتشغيل محلك: SETUP-FREE-LINK.bat لرابط HTTPS مجاني ثابت بدون شراء دومين، أو SETUP-CLOUDFLARE.bat بدومينك الخاص، أو Docker + Caddy على VPS.',
      points: [
        'تشغيل تلقائي مع بداية Windows عبر ENABLE-AUTOSTART.bat',
        'تطبيق Windows EXE مستقل يضم Node.js 22 وSQLite محليًا',
        'ملف Dockerfile بمستخدم غير root و.dockerignore آمن للـ VPS',
        'توجيه HTTPS تلقائي عبر Caddy وقراءة IP العميل الحقيقي',
      ],
      cta: 'راجع دليل التثبيت',
      href: '/guide',
    },
  ];

  const tourTabs = [...document.querySelectorAll('[data-tour-step]')];
  const tourBadge = $('#tourBadge');
  const tourProgressBar = $('#tourProgressBar');
  const tourTitle = $('#tourTitle');
  const tourDesc = $('#tourDesc');
  const tourPoints = $('#tourPoints');
  const tourAction = $('#tourAction');
  const tourPrev = $('#tourPrev');
  const tourNext = $('#tourNext');
  let tourIndex = 0;

  function renderTour(idx) {
    tourIndex = (idx + TOUR_STEPS.length) % TOUR_STEPS.length;
    const step = TOUR_STEPS[tourIndex];
    tourTabs.forEach((btn, i) => {
      const active = i === tourIndex;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    if (tourBadge) tourBadge.textContent = `الخطوة ${tourIndex + 1} من ${TOUR_STEPS.length}`;
    if (tourProgressBar) tourProgressBar.style.width = `${((tourIndex + 1) / TOUR_STEPS.length) * 100}%`;
    if (tourTitle) tourTitle.textContent = step.title;
    if (tourDesc) tourDesc.textContent = step.desc;
    if (tourPoints) {
      tourPoints.replaceChildren(
        ...step.points.map((text) => {
          const li = document.createElement('li');
          li.textContent = text;
          return li;
        })
      );
    }
    if (tourAction) {
      tourAction.textContent = step.cta;
      tourAction.setAttribute('href', step.href);
    }
  }

  tourTabs.forEach((btn) => {
    btn.addEventListener('click', () => renderTour(Number(btn.dataset.tourStep) || 0));
  });
  if (tourPrev) tourPrev.addEventListener('click', () => renderTour(tourIndex - 1));
  if (tourNext) tourNext.addEventListener('click', () => renderTour(tourIndex + 1));

  // Transparent ROI / Savings Calculator (vs Smart Core monthly SaaS plan 750 EGP)
  const roiInvoices = $('#roiInvoices');
  const roiAvg = $('#roiAvg');
  const roiWaste = $('#roiWaste');
  const roiLeak = $('#roiLeak');
  const fmtInt = (n) => Math.round(n).toLocaleString('en-US');

  function updateRoi() {
    if (!roiInvoices || !roiAvg || !roiWaste || !roiLeak) return;
    const invPerDay = Number(roiInvoices.value) || 0;
    const avgInv = Number(roiAvg.value) || 0;
    const wasteMonthly = Number(roiWaste.value) || 0;
    const leakPct = Number(roiLeak.value) || 0;

    const monthlySales = invPerDay * avgInv * 30;
    const wasteRecovered = wasteMonthly * 0.4; // conservative 40% recovery via alerts + clearance
    const leakRecovered = monthlySales * (leakPct / 100) * 0.6; // conservative 60% reduction
    const monthlySave = wasteRecovered + leakRecovered;
    const annualSave = monthlySave * 12;
    const roiRatio = monthlySave > 0 ? monthlySave / 750 : 0;

    const setTxt = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    setTxt('#roiInvoicesVal', `${fmtInt(invPerDay)} فاتورة`);
    setTxt('#roiAvgVal', `${fmtInt(avgInv)} ج.م`);
    setTxt('#roiWasteVal', `${fmtInt(wasteMonthly)} ج.م`);
    setTxt('#roiLeakVal', `${leakPct.toFixed(1)}%`);
    setTxt('#roiMonthlySales', `${fmtInt(monthlySales)} ج.م`);
    setTxt('#roiMonthlySave', `${fmtInt(monthlySave)} ج.م`);
    setTxt('#roiAnnualSave', `${fmtInt(annualSave)} ج.م`);
    setTxt('#roiPayback', roiRatio > 0 ? `${roiRatio.toFixed(1)}×` : '—');
  }

  [roiInvoices, roiAvg, roiWaste, roiLeak].forEach((el) => {
    if (el) el.addEventListener('input', updateRoi);
  });
  updateRoi();

  // Unified SaaS pricing cycle toggle (monthly / yearly) — synced with src/saas-plans.js
  const SAAS_PRICES = {
    starter: { monthly: 750, yearly: 7500 },
    scale: { monthly: 2900, yearly: 29000 },
    enterprise: { monthly: 7900, yearly: 79000 },
  };
  const cycleButtons = [...document.querySelectorAll('[data-billing-cycle]')];
  function applyBillingCycle(cycle) {
    const mode = cycle === 'yearly' ? 'yearly' : 'monthly';
    cycleButtons.forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.billingCycle === mode ? 'true' : 'false');
    });
    document.querySelectorAll('[data-plan-price]').forEach((el) => {
      const p = SAAS_PRICES[el.dataset.planPrice];
      if (p) el.textContent = fmtInt(p[mode]);
    });
    document.querySelectorAll('[data-plan-unit]').forEach((el) => {
      el.textContent = mode === 'yearly' ? 'ج.م / سنويًا' : 'ج.م / شهريًا';
    });
    document.querySelectorAll('[data-plan-cta]').forEach((a) => {
      a.setAttribute('href', `/signup?plan=${encodeURIComponent(a.dataset.planCta)}&cycle=${mode}`);
    });
  }
  cycleButtons.forEach((btn) => {
    btn.addEventListener('click', () => applyBillingCycle(btn.dataset.billingCycle));
  });
  applyBillingCycle('monthly');

  // Dynamic canonical & og:url tags for SEO accuracy on any deployment domain
  try {
    const canonicalUrl = `${location.origin}/landing`;
    if (!document.querySelector('link[rel="canonical"]')) {
      const link = document.createElement('link');
      link.rel = 'canonical';
      link.href = canonicalUrl;
      document.head.appendChild(link);
    }
    if (!document.querySelector('meta[property="og:url"]')) {
      const meta = document.createElement('meta');
      meta.setAttribute('property', 'og:url');
      meta.setAttribute('content', canonicalUrl);
      document.head.appendChild(meta);
    }
    fetch('/landing-schema.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((schema) => {
        if (!schema || typeof schema !== 'object') return;
        const ld = document.createElement('script');
        ld.type = 'application/ld+json';
        ld.textContent = JSON.stringify({ ...schema, url: canonicalUrl });
        document.head.appendChild(ld);
      })
      .catch(() => {});
  } catch { /* ignore */ }

  // Desktop Windows EXE download button -> configured HTTPS release or graceful contact fallback
  const dlBtn = $('#desktopDownloadBtn');
  const reqBtn = $('#desktopRequestBtn');
  const dlMeta = $('#desktopReleaseMeta');

  function focusDesktopLead() {
    const note = $('#leadNote');
    if (note && !note.value.includes('Windows EXE')) {
      note.value = note.value.trim()
        ? `${note.value.trim()} — طلب رابط تحميل نسخة Windows EXE`
        : 'طلب رابط تحميل نسخة Windows EXE';
    }
    const target = $('#contact');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const nameInput = $('#leadName');
    if (nameInput) setTimeout(() => nameInput.focus({ preventScroll: true }), 420);
  }

  const licBtn = $('#licenseRequestBtn');
  if (licBtn) {
    licBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      const planSelect = $('#leadPlan');
      if (planSelect) planSelect.value = 'license';
      const note = $('#leadNote');
      if (note && !note.value.includes('ترخيص')) {
        note.value = note.value.trim()
          ? `${note.value.trim()} — طلب عرض سعر الترخيص الدائم لمرة واحدة`
          : 'طلب عرض سعر الترخيص الدائم لمرة واحدة (Windows / محلي للمحل)';
      }
      const target = $('#contact');
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const nameInput = $('#leadName');
      if (nameInput) setTimeout(() => nameInput.focus({ preventScroll: true }), 420);
    });
  }

  if (reqBtn) {
    reqBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      focusDesktopLead();
    });
  }

  if (dlBtn) {
    let configured = false;
    dlBtn.addEventListener('click', (ev) => {
      if (!configured) {
        ev.preventDefault();
        focusDesktopLead();
      }
    });
    fetch('/api/public/desktop-release')
      .then((r) => (r.ok ? r.json() : null))
      .then((info) => {
        if (info && info.configured && typeof info.url === 'string' && info.url.startsWith('https://')) {
          configured = true;
          dlBtn.href = info.url;
          dlBtn.target = '_blank';
          dlBtn.rel = 'noopener noreferrer';
          dlBtn.textContent = `تحميل الإصدار v${info.version || ''} (.exe)`;
          if (dlMeta) dlMeta.textContent = `رابط تحميل مباشر وآمن (HTTPS) · الإصدار v${info.version || ''}`;
        } else if (dlMeta) {
          dlMeta.textContent = 'رابط GitHub Releases غير مضبوط حاليًا — اضغط الزر لطلب رابط التثبيت المباشر من الفريق.';
        }
      })
      .catch(() => {
        if (dlMeta) dlMeta.textContent = 'اضغط لطلب رابط تثبيت Windows EXE المباشر من فريق التجهيز.';
      });
  }

  // Field Sales Rep Android APK release check -> /api/public/rep-app-release
  const repDlBtn = $('#repAppDownloadBtn');
  const repMeta = $('#repAppReleaseMeta');
  function focusRepLead() {
    const planSelect = $('#leadPlan');
    if (planSelect) planSelect.value = 'reps';
    const note = $('#leadNote');
    if (note && !note.value.includes('المندوبات')) {
      note.value = note.value.trim()
        ? `${note.value.trim()} — طلب تطبيق المندوبات Android APK`
        : 'طلب تطبيق المندوبات Android APK مع التتبع والتسويات';
    }
    const target = $('#contact');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const nameInput = $('#leadName');
    if (nameInput) setTimeout(() => nameInput.focus({ preventScroll: true }), 420);
  }
  if (repDlBtn) {
    let repConfigured = false;
    repDlBtn.addEventListener('click', (ev) => {
      if (!repConfigured) {
        ev.preventDefault();
        focusRepLead();
      }
    });
    fetch('/api/public/rep-app-release')
      .then((r) => (r.ok ? r.json() : null))
      .then((info) => {
        const url = info?.downloadUrl || info?.url || '';
        if (info && typeof url === 'string' && url.startsWith('https://')) {
          repConfigured = true;
          repDlBtn.href = url;
          repDlBtn.target = '_blank';
          repDlBtn.rel = 'noopener noreferrer';
          repDlBtn.textContent = `تحميل تطبيق المندوبات v${info.latestVersion || info.version || '1.0'} (.apk)`;
          if (repMeta) repMeta.textContent = `رابط تحميل مباشر وآمن (HTTPS) · أحدث إصدار v${info.latestVersion || info.version || '1.0'}`;
        }
      })
      .catch(() => {});
  }
})();
