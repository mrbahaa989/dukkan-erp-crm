/* Dukkan ERP — Dedicated Owner Hub (#owner): central directory of all owner-only pages, fields, and standalone portals. */
(function () {
  'use strict';
  const DK = window.DK;
  const { api, $, esc, num, toast, icon } = DK;
  const P = (window.DKP = window.DKP || {});

  const OWNER_GROUPS = [
    {
      title: 'الإدارة العليا والمالية والرقابة',
      desc: 'التقارير الحساسة والقيود والضرائب والربحية — محصورة للمالك ومن يملك الصلاحية.',
      items: [
        ['command', 'مركز القرار الذكي', 'المدير المالي، موازنة الفروع، رادار التلاعب، فحص الدقة'],
        ['accounting', 'الحسابات والمالية', 'شجرة الحسابات والقيود اليومية والميزانية'],
        ['taxpack', 'الحزمة الضريبية والمحاسبية', 'تجهيز ملفات الإقرار الضريبي والمحاسب'],
        ['eta', 'الفاتورة الإلكترونية ETA', 'الربط المباشر والخزنة المشفرة ومفاتيح API للمؤسسات'],
        ['profit', 'تقارير الأرباح', 'هامش الربح حسب الصنف والقسم والعميل والموظف'],
        ['report', 'تحليل المبيعات', 'الاتجاهات اليومية والشهرية وطرق الدفع'],
        ['audit', 'الورديات والمراجعة', 'سجل التدقيق المشفّر وتقفيل الورديات'],
      ],
    },
    {
      title: 'الفريق والفروع والتشغيل',
      desc: 'التحكم في الموظفين والمخازن والمزامنة وتجهيز المحل والأجهزة.',
      items: [
        ['team', 'الموظفون والصلاحيات', 'إنشاء حسابات وأرقام سرية وتقييد الفروع'],
        ['warehouses', 'المخازن والتحويلات', 'إدارة الفروع وتحويل البضاعة بينها'],
        ['reps', 'المناديب والعهدة', 'إقران هواتف المناديب وتصفية العهد والتحصيلات'],
        ['cloud', 'السحابة والتجربة السريعة', 'المزامنة وQR والأجهزة المقترنة وتحميل البيانات التجريبية'],
        ['launch', 'تجهيز المحل', 'قائمة فحص التشغيل والإعداد الأولي خطوة بخطوة'],
        ['receipts', 'مصمم الفواتير والإيصالات', 'تخصيص شكل الفاتورة الحرارية وA4 والشعار'],
        ['hardware', 'اختبار الطابعات والميزان', 'فحص الباركود والميزان والطابعة الحرارية'],
      ],
    },
    {
      title: 'الإعدادات والأمان والترخيص',
      desc: 'الهوية واللغة وكلمات السر والجلسات والنسخ الاحتياطي وتفعيل التراخيص.',
      items: [
        ['settings', 'الإعدادات العامة والأمان', 'نوع النشاط، اللغة، الضرائب، كلمة السر، الجلسات النشطة'],
        ['system', 'النسخ الاحتياطي والترخيص', 'تفعيل كود الترخيص، سيريال جهاز الضرائب، استرجاع النسخ'],
        ['notify', 'التنبيهات والواتساب', 'قواعد الإشعارات والربط مع واتساب'],
        ['assistant', 'المساعد الذكي', 'تحليلات ومساعدة داخل النظام'],
      ],
    },
  ];

  const EXTERNAL_PAGES = [
    { href: '/handover-kit', title: 'عقد الاشتراك وبطاقة التسليم', desc: 'نسخة قابلة للطباعة أو الحفظ PDF لتسليم المحل أو الفرع' },
    { href: '/guide', title: 'دليل التثبيت وتشغيل الأجهزة', desc: 'خطوات ويندوز والشبكة الداخلية LAN والموبايل والميزان' },
    { href: '/inbox', title: 'صندوق رسائل واتساب', desc: 'استقبال والرد على رسائل العملاء المرتبطة بالواتساب' },
    { href: '/store', title: 'المتجر الإلكتروني العام', desc: 'صفحة عرض المنتجات وطلبها مباشرة عبر المتجر' },
    { href: '/track', title: 'تتبع الطلبات للعملاء', desc: 'رابط متابعة حالة الطلب للعميل بدون تسجيل دخول' },
    { href: '/loyalty', title: 'بوابة نقاط الولاء', desc: 'استعلام العميل عن نقاطه وفئته بخصوصية تامة' },
    { href: '/portal', title: 'بوابة العملاء والموردين (B2B)', desc: 'كشف حساب وفواتير برابط خاص من تبويب المؤسسات' },
    { href: '/landing', title: 'صفحة الهبوط والباقات الرسمية', desc: 'الصفحة التعريفية والأسعار (750 / 2,900 / 7,900)' },
    { href: '/signup', title: 'تسجيل متجر سحابي جديد', desc: 'تُستخدم عند تشغيل وضع المنصة السحابية SAAS_MODE' },
  ];

  function licSummary(lic) {
    if (!lic) return { text: '—', sub: 'غير متوفر', cls: '' };
    if (lic.status === 'active') return { text: 'مفعّل', sub: lic.daysLeft != null ? `باقي ${num(lic.daysLeft)} يوم` : 'بدون انتهاء', cls: 'good' };
    if (lic.status === 'trial') return { text: 'تجريبي', sub: `باقي ${num(lic.daysLeft || 0)} يوم`, cls: 'warn' };
    return { text: 'منتهي', sub: 'البيع متوقف مؤقتًا', cls: 'bad' };
  }

  function formatTypeLabel(bt) {
    const map = {
      general: 'محل تجاري عام', supermarket: 'سوبر ماركت', mini_market: 'ميني ماركت',
      hypermarket: 'هايبر ماركت', spice_shop: 'عطارة وأوزان', pharmacy: 'صيدلية',
      restaurant: 'مطعم', cafe: 'كافيه', wholesale: 'جملة وتوزيع',
      retail_wholesale: 'جملة وقطاعي', clothing: 'ملابس وأحذية', electronics: 'موبايلات وإلكترونيات',
      hardware: 'أدوات ومواد بناء', bookshop: 'مكتبة وهدايا', auto_parts: 'قطع غيار سيارات',
    };
    return map[bt] || bt || 'عام';
  }

  P.owner = async function (main) {
    if (!DK.owner()) {
      main.innerHTML = `<div class="page"><div class="card empty"><b>هذه الصفحة مخصصة للمالك فقط</b><p class="small muted">سجّل الدخول بحساب المالك لعرض أدوات الإدارة المركزية.</p></div></div>`;
      return;
    }

    main.innerHTML = DK.skeleton(5);
    const [health, licRes, integrity] = await Promise.all([
      api('/api/ops/health').catch(() => null),
      api('/api/license').catch(() => null),
      api('/api/command/integrity').catch(() => null),
    ]);

    const B = DK.B || {};
    const lic = licSummary(licRes?.license);
    const isFood = ['restaurant', 'cafe'].includes(B.businessType);
    const saasAvailable = Boolean(B.saasAdminAvailable);
    const score = integrity?.healthScore ?? null;
    const backupText = health?.lastBackupAt
      ? `${String(health.lastBackupAt).slice(0, 10)}`
      : 'لا توجد نسخ بعد';

    main.innerHTML = `<div class="page stack-lg">
      <div class="page-head">
        <div>
          <h1>لوحة المالك</h1>
          <p class="muted small" style="margin:0">كل الصفحات والأدوات والإعدادات الخاصة بك كمالك في مكان واحد — لا توجد صفحة مخفية عنك.</p>
        </div>
        <div class="row wrap" style="gap:8px">
          ${saasAvailable ? `<a class="btn primary sm" href="/admin">بوابة إدارة المنصة (/admin)</a>` : ''}
          <a class="btn sm soft" href="#settings">الإعدادات العامة</a>
          <button class="btn sm" type="button" id="owRefresh">تحديث</button>
        </div>
      </div>

      <div class="grid4">
        <a class="kpi ${lic.cls}" href="#system">
          <span class="lbl2">حالة الترخيص</span>
          <span class="val">${esc(lic.text)}</span>
          <span class="sub">${esc(lic.sub)}</span>
        </a>
        <a class="kpi ${score === 100 ? 'good' : score != null ? 'warn' : ''}" href="#command">
          <span class="lbl2">دقة وصحة البيانات</span>
          <span class="val">${score != null ? `${num(score)}%` : '—'}</span>
          <span class="sub">فحص الفواتير والقيود والتدقيق</span>
        </a>
        <a class="kpi ${health?.backupStale ? 'warn' : 'good'}" href="#system">
          <span class="lbl2">النسخ الاحتياطي</span>
          <span class="val">${num(health?.backupsCount || 0)}</span>
          <span class="sub">آخر نسخة: ${esc(backupText)}</span>
        </a>
        <a class="kpi" href="#settings">
          <span class="lbl2">الجلسات النشطة</span>
          <span class="val">${num(health?.activeSessions || 0)}</span>
          <span class="sub">إدارة الأجهزة والدخول</span>
        </a>
      </div>

      <section class="card stack" style="min-width:0;max-width:100%">
        <div class="row wrap" style="gap:10px;align-items:center;justify-content:space-between">
          <div>
            <h2 style="margin:0">بوابة المالك المركزية للمنصة (/admin)</h2>
            <p class="small muted" style="margin:4px 0 0">إدارة المحلات المشتركة، الباقات، طلبات الترقية، الإيصالات، وتكاملات Paymob والضرائب وواتساب.</p>
          </div>
          ${saasAvailable
            ? `<a class="btn primary" href="/admin">فتح بوابة المنصة (/admin)</a>`
            : `<span class="status-txt warn">مقفلة في وضع المحل الواحد</span>`}
        </div>
        ${saasAvailable
          ? `<div class="notice good small">البوابة المركزية مفعّلة على هذا الخادم. يمكنك فتحها مباشرة وإدارة كل المشتركين والاشتراكات وحالة التكاملات.</div>`
          : `<div class="notice small">لحماية نسخة المحل الفردي، تظل بوابة <code class="mono">/admin</code> مغلقة افتراضيًا. لتشغيلها ومعاينتها هنا، اضبط المتغير السري <code class="mono">SAAS_ADMIN_KEY</code> في إعدادات الخادم (Secrets) ثم أعد تشغيل السيرفر، وسيظهر زر الدخول مباشرة هنا.</div>`}
      </section>

      ${OWNER_GROUPS.map((g) => `<section class="card stack" style="min-width:0;max-width:100%">
        <div>
          <h2 style="margin:0">${esc(g.title)}</h2>
          <p class="small muted" style="margin:2px 0 0">${esc(g.desc)}</p>
        </div>
        <div class="grid2" style="gap:10px">
          ${g.items.map(([id, title, desc]) => `<a class="card" href="#${esc(id)}" style="display:grid;gap:3px;padding:12px 14px;text-decoration:none;color:inherit;background:var(--bg);border:1px solid var(--line);min-width:0">
            <b style="font-size:.95rem">${esc(title)}</b>
            <span class="small muted">${esc(desc)}</span>
          </a>`).join('')}
        </div>
      </section>`).join('')}

      <section class="card stack" style="min-width:0;max-width:100%">
        <div class="row wrap" style="gap:8px;align-items:center;justify-content:space-between">
          <div>
            <h2 style="margin:0">صفحات المطعم والكافيه (حسب نوع النشاط)</h2>
            <p class="small muted" style="margin:2px 0 0">نشاطك الحالي: <b>${esc(formatTypeLabel(B.businessType))}</b></p>
          </div>
          <a class="btn sm" href="#settings">تغيير نوع النشاط</a>
        </div>
        ${isFood
          ? `<div class="grid3" style="gap:10px">
              <a class="card" href="#restaurant" style="padding:12px;text-decoration:none;color:inherit;background:var(--bg)"><b>المطعم والكافيه</b><div class="small muted">إعداد الطاولات والمنيو والوصفات</div></a>
              <a class="card" href="#floor" style="padding:12px;text-decoration:none;color:inherit;background:var(--bg)"><b>صالة الطاولات</b><div class="small muted">متابعة الطلبات المفتوحة والكباتن</div></a>
              <a class="card" href="#kitchen" style="padding:12px;text-decoration:none;color:inherit;background:var(--bg)"><b>شاشة المطبخ KDS</b><div class="small muted">تجهيز الطلبات لحظيًا</div></a>
            </div>`
          : `<div class="notice small">الصفحات الثلاث (<b>المطعم والكافيه</b>، <b>صالة الطاولات</b>، <b>شاشة المطبخ KDS</b>) مخفية تلقائيًا من القائمة الجانبية حتى لا تزحم الواجهة لأن نشاطك ليس مطعمًا أو كافيه. بمجرد تغيير نوع النشاط من «الإعدادات» إلى مطعم أو كافيه ستظهر فورًا.</div>`}
      </section>

      <section class="card stack" style="min-width:0;max-width:100%">
        <div>
          <h2 style="margin:0">الصفحات الخارجية وبوابات العملاء وأدوات التسليم</h2>
          <p class="small muted" style="margin:2px 0 0">روابط مباشرة لكل صفحة مستقلة خارج القائمة الجانبية — تفتح في نافذة جديدة.</p>
        </div>
        <div class="grid2" style="gap:10px">
          ${EXTERNAL_PAGES.map((x) => `<a class="card" href="${esc(x.href)}" target="_blank" rel="noopener" style="display:grid;gap:3px;padding:12px 14px;text-decoration:none;color:inherit;background:var(--bg);border:1px solid var(--line);min-width:0">
            <div class="row" style="gap:6px;align-items:center"><b style="font-size:.95rem">${esc(x.title)}</b><span class="spacer"></span><span class="mono small muted">${esc(x.href)}</span></div>
            <span class="small muted">${esc(x.desc)}</span>
          </a>`).join('')}
        </div>
      </section>

      <section class="card stack" style="min-width:0;max-width:100%">
        <h2 style="margin:0">أماكن الحقول والإعدادات الحساسة (دليل سريع)</h2>
        <div class="table-wrap"><table style="min-width:0">
          <thead><tr><th>الإعداد / الحقل</th><th>المكان</th><th>فتح</th></tr></thead>
          <tbody>
            <tr><td>سيريال جهاز الكاشير للضرائب (<code class="mono">etaDeviceSerial</code>) وبيانات ETA الأساسية</td><td class="small">النسخ الاحتياطي والترخيص</td><td><a class="btn xs" href="#system">فتح</a></td></tr>
            <tr><td>تفعيل مفتاح الترخيص <code class="mono">Ed25519</code> واسترجاع النسخ الاحتياطية</td><td class="small">النسخ الاحتياطي والترخيص</td><td><a class="btn xs" href="#system">فتح</a></td></tr>
            <tr><td>اللغة الافتراضية (<code class="mono">ar / en</code>)، رقم الضريبة، نقاط الولاء، هوية المتجر، Webhook</td><td class="small">الإعدادات العامة</td><td><a class="btn xs" href="#settings">فتح</a></td></tr>
            <tr><td>تغيير كلمة سر المالك، تسجيل الخروج من كل الأجهزة، الجلسات النشطة</td><td class="small">أسفل صفحة الإعدادات</td><td><a class="btn xs" href="#settings">فتح</a></td></tr>
            <tr><td>خزنة مفاتيح الضرائب وAPI Keys وWebhooks وبوابة العملاء B2B</td><td class="small">الفاتورة الإلكترونية ETA</td><td><a class="btn xs" href="#eta">فتح</a></td></tr>
            <tr><td>إدارة الموظفين وتقييد كل موظف بفرع وصلاحيات محددة</td><td class="small">الموظفون والصلاحيات</td><td><a class="btn xs" href="#team">فتح</a></td></tr>
          </tbody>
        </table></div>
        <div class="row wrap small muted" style="gap:8px;align-items:center">
          <span>حالة التكاملات الحالية:</span>
          <span class="status-txt ${health?.etaConfigured ? 'good' : 'warn'}">${health?.etaConfigured ? 'الضرائب مهيّأة' : 'الضرائب غير مضبوطة'}</span>
          <span>·</span>
          <span class="status-txt ${health?.whatsappConfigured ? 'good' : 'warn'}">${health?.whatsappConfigured ? 'واتساب مهيّأ' : 'واتساب غير مضبوط'}</span>
          <span>·</span>
          <span class="status-txt ${health?.geminiConfigured ? 'good' : 'warn'}">${health?.geminiConfigured ? 'الذكاء الاصطناعي مهيّأ' : 'الذكاء الاصطناعي غير مضبوط'}</span>
        </div>
      </section>
    </div>`;

    const rf = $('#owRefresh', main);
    if (rf) rf.onclick = () => { toast('جاري التحديث...'); P.owner(main); };
  };

  void icon;
})();
