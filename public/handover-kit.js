/* Interactive behavior for /handover-kit.html (CSP-safe external script). */
(() => {
  'use strict';

  const PLAN_PRICES = {
    starter_m: '750',
    starter_y: '7,500',
    scale_m: '2,900',
    scale_y: '29,000',
    ent_m: '7,900',
    ent_y: '79,000',
  };

  const ACTIVITY_CHECKLISTS = {
    supermarket: {
      tip: 'نصيحة تسليم: اختبر استيكر ميزان EAN-13 حقيقي من المحل وتأكد من مطابقة كود PLU والوزن والسعر بدقة القرش.',
      items: [
        'تشغيل السيرفر تلقائيًا مع الويندوز',
        'إنشاء حساب المالك وحساب كاشير محدود الصلاحيات',
        'اختبار قارئ الباركود USB واستيكر ميزان حقيقي',
        'اختبار الطباعة الحرارية 80mm / 58mm ودرج النقدية',
        'توصيل تابلت/كاشير LAN واختبار البيع أوفلاين',
        'تفعيل مفتاح الترخيص Ed25519 المربوط بـ storeCode',
        'فحص الدقة والصحة في #command = 100%',
        'أول فاتورة + مرتجع + تقفيل شيفت + نسخة احتياطية',
      ],
    },
    restaurant: {
      tip: 'نصيحة تسليم: فعّل وضع ملء الشاشة على تابلت المطبخ (#kitchen) وتأكد من ربط الوصفات بالمخزون لخصم الخامات تلقائيًا.',
      items: [
        'تفعيل نوع النشاط مطعم أو كافيه (#floor و#kitchen)',
        'إضافة الطاولات وأقسام المنيو وربط الوصفات',
        'اختبار طلب صالة من تابلت الكابتن وظهوره بالمطبخ',
        'تجربة طلب تيك أواي وتوصيل وطباعة الإيصال',
        'فصل حساب الكاشير عن حساب شيف المطبخ',
        'تفعيل مفتاح الترخيص Ed25519 المربوط بـ storeCode',
        'فحص الدقة والصحة في #command = 100%',
        'أخذ أول نسخة احتياطية وتجربة تقفيل الوردية',
      ],
    },
    pharmacy: {
      tip: 'نصيحة تسليم: راجع إعدادات الضريبة مع محاسب الصيدلية وفعّل الحد الأدنى للنواقص وأوامر الشراء (#po).',
      items: [
        'ضبط نوع النشاط صيدلية وفصل صلاحيات الصيادلة',
        'إنشاء الموردين وحسابات العملاء الآجل بسقف ائتماني',
        'تجربة فاتورة شراء ومرتجع وتحديث التكلفة والرصيد',
        'اختبار تقارير النواقص والأصناف الأكثر حركة',
        'تأكيد إخفاء التكلفة والربح عن حساب المساعدين',
        'تفعيل مفتاح الترخيص Ed25519 المربوط بـ storeCode',
        'فحص الدقة والصحة في #command = 100%',
        'تفعيل النسخ الاحتياطي اليومي خارج الجهاز',
      ],
    },
    wholesale: {
      tip: 'نصيحة تسليم: تأكد من وجود رابط HTTPS ثابت للمناديب قبل إقران هواتف Android APK بمسح QR.',
      items: [
        'إنشاء المخازن والفروع واختبار التحويل المخزني',
        'تجربة بيع جملة آجل وطباعة فاتورة A4 رسمية',
        'إقران هاتف المندوب بـ QR + كود 6 أرقام + PIN',
        'اختبار طابعة البلوتوث ومزامنة بيعة أوفلاين',
        'مراجعة خريطة اليوم وموافقات الآجل وتسوية العهدة',
        'تفعيل مفتاح الترخيص Ed25519 المربوط بـ storeCode',
        'فحص الدقة والصحة في #command = 100%',
        'اختبار إلغاء جهاز مندوب فوريًا عند الضياع',
      ],
    },
    retail: {
      tip: 'نصيحة تسليم: نظّم أكواد SKU بالمقاس/اللون أو الموديل/السعة واطبع ملصقات الباركود من #products.',
      items: [
        'إنشاء أكواد SKU فريدة وطباعة ملصقات باركود',
        'تجربة بيع بالباركود وطباعة فاتورة A4/حراري للضمان',
        'التحقق من منع الخصم فوق صلاحية الكاشير',
        'تجربة طلب من المتجر الإلكتروني /store وتتبعه /track',
        'تفعيل نقاط الولاء والكوبونات الموسمية',
        'تفعيل مفتاح الترخيص Ed25519 المربوط بـ storeCode',
        'فحص الدقة والصحة في #command = 100%',
        'أول فاتورة + استبدال/مرتجع + نسخة احتياطية',
      ],
    },
  };

  const $ = (id) => document.getElementById(id);

  function setDefaults() {
    const today = new Date();
    const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if ($('contractDate')) $('contractDate').value = ymd(today);
    const next = new Date(today.getTime() + 30 * 86400 * 1000);
    if ($('renewDate')) $('renewDate').value = ymd(next);
  }

  function renderChecklist(key) {
    const data = ACTIVITY_CHECKLISTS[key] || ACTIVITY_CHECKLISTS.supermarket;
    const box = $('activityChecks');
    const tip = $('activityTip');
    if (box) {
      box.replaceChildren();
      for (const text of data.items) {
        const lbl = document.createElement('label');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        const span = document.createElement('span');
        span.textContent = text;
        lbl.append(cb, span);
        box.appendChild(lbl);
      }
    }
    if (tip) tip.textContent = data.tip;
  }

  if ($('planSelect')) {
    $('planSelect').addEventListener('change', (e) => {
      const val = e.target.value;
      if ($('agreedPrice') && PLAN_PRICES[val]) $('agreedPrice').value = PLAN_PRICES[val];
      const baseDate = $('contractDate')?.value ? new Date($('contractDate').value) : new Date();
      const days = val.endsWith('_y') ? 365 : 30;
      const renew = new Date(baseDate.getTime() + days * 86400 * 1000);
      if ($('renewDate') && !Number.isNaN(renew.getTime())) {
        $('renewDate').value = `${renew.getFullYear()}-${String(renew.getMonth() + 1).padStart(2, '0')}-${String(renew.getDate()).padStart(2, '0')}`;
      }
    });
  }

  if ($('activity')) {
    $('activity').addEventListener('change', (e) => renderChecklist(e.target.value));
  }

  if ($('printKitBtn')) {
    $('printKitBtn').addEventListener('click', () => window.print());
  }

  setDefaults();
  renderChecklist($('activity')?.value || 'supermarket');
})();
