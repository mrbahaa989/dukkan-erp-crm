/* Dukkan ERP — Executive Command Center (#command) & 3-Step Self-Onboarding Wizard.
 * 6 tabs: Smart CFO, Branch Rebalance, Win-Back Campaigns, Accountant Pack & Period Lock,
 * Fraud & Loss Prevention Radar, and Zero-Error Integrity Auditor.
 */
(function () {
  'use strict';
  const DK = window.DK;
  const { api, $, $$, esc, num, money, toast, dialog, confirmDialog } = DK;
  const P = (window.DKP = window.DKP || {});
  const errMsg = (e) => (e && e.message) || 'حدث خطأ غير متوقع';
  const sdt = (iso) => {
    try { return new Date(iso).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' }); }
    catch { return String(iso || ''); }
  };

  let activeTab = 'cfo';
  let activeMonth = new Date().toISOString().slice(0, 7);

  // ------------------------------------------------------------------ 3-Step Smart Onboarding Wizard
  P.openOnboardingWizard = async function ({ force = false } = {}) {
    let info;
    try {
      info = await api('/api/command/onboarding');
    } catch {
      return;
    }
    if (!force && info.onboarding?.completed) return;
    const templates = info.templates || [];
    let step = 1;
    let selectedTpl = templates[0]?.id || 'supermarket';
    const state = {
      businessName: info.businessName || '',
      taxRate: info.taxRate ?? 14,
      taxId: '',
      phone: '',
      branchesText: (info.branches || []).map((b) => b.name).join('، ') || 'الفرع الرئيسي',
      loadDemo: !info.hasData,
    };

    const d = dialog(`<div class="stack" style="gap:14px;width:min(560px,100%);max-width:100%" id="obRoot"></div>`);
    const renderStep = () => {
      const root = $('#obRoot', d);
      if (!root) return;
      const stepBar = `<div class="row" style="gap:8px;font-size:.82rem">
        <span style="font-weight:${step === 1 ? 800 : 500};color:${step === 1 ? 'var(--accent)' : 'var(--muted)'}">1. اختر النشاط</span>
        <span class="muted">←</span>
        <span style="font-weight:${step === 2 ? 800 : 500};color:${step === 2 ? 'var(--accent)' : 'var(--muted)'}">2. بيانات المنشأة والفروع</span>
        <span class="muted">←</span>
        <span style="font-weight:${step === 3 ? 800 : 500};color:${step === 3 ? 'var(--accent)' : 'var(--muted)'}">3. انطلق فورًا</span>
      </div>`;

      if (step === 1) {
        root.innerHTML = `<div class="stack" style="gap:12px">
          <div><h2 style="margin:0">إعداد متجرك في 3 خطوات</h2><p class="small muted" style="margin:4px 0 0">اختر قالب نشاطك التجاري ليتم تجهيز الأقسام والوحدات والتقارير تلقائيًا.</p></div>
          ${stepBar}
          <div class="grid2" style="gap:10px">
            ${templates.map((t) => `<button type="button" class="card stack" data-ob-tpl="${esc(t.id)}" style="text-align:right;gap:4px;cursor:pointer;border:2px solid ${selectedTpl === t.id ? 'var(--accent)' : 'var(--line)'};padding:12px">
              <b style="font-size:.95rem">${esc(t.title)}</b>
              <span class="xs muted">${esc(t.subtitle)}</span>
            </button>`).join('')}
          </div>
          <div class="row"><button class="btn primary sm" type="button" id="obNext1">التالي ←</button><span class="spacer"></span><button class="btn sm" type="button" data-close>تخطي الآن</button></div>
        </div>`;
        $$('[data-ob-tpl]', root).forEach((b) => { b.onclick = () => { selectedTpl = b.dataset.obTpl; renderStep(); }; });
        $('#obNext1', root).onclick = () => { step = 2; renderStep(); };
      } else if (step === 2) {
        root.innerHTML = `<form class="stack" style="gap:10px" id="obForm2">
          <div><h2 style="margin:0">بيانات المنشأة والفروع</h2><p class="small muted" style="margin:4px 0 0">يمكنك تعديل أي بيان لاحقًا من الإعدادات في أي وقت.</p></div>
          ${stepBar}
          <div class="grid2" style="gap:10px">
            <label class="field">اسم المنشأة<input name="businessName" value="${esc(state.businessName)}" required maxlength="80" placeholder="مثال: هايبر النور"></label>
            <label class="field">رقم الهاتف<input name="phone" class="ltr" value="${esc(state.phone)}" placeholder="01000000000"></label>
            <label class="field">نسبة الضريبة %<input name="taxRate" type="number" step="0.5" min="0" max="30" class="ltr" value="${esc(state.taxRate)}"></label>
            <label class="field">الرقم الضريبي (اختياري — 9 أرقام)<input name="taxId" class="ltr mono" maxlength="9" value="${esc(state.taxId)}" placeholder="123456789"></label>
          </div>
          <label class="field">أسماء الفروع (افصل بينها بفاصلة)<input name="branchesText" value="${esc(state.branchesText)}" placeholder="الفرع الرئيسي، فرع المعادي"></label>
          ${!info.hasData ? `<label class="row small" style="gap:8px;cursor:pointer"><input type="checkbox" name="loadDemo"${state.loadDemo ? ' checked' : ''}><span>تحميل بيانات تدريب واقعية لتجربة الكاشير والمدير المالي فورًا</span></label>` : ''}
          <div class="row"><button class="btn sm" type="button" id="obBack2">→ السابق</button><button class="btn primary sm" type="submit">التالي ←</button><span class="spacer"></span><button class="btn sm" type="button" data-close>إغلاق</button></div>
        </form>`;
        $('#obBack2', root).onclick = () => { step = 1; renderStep(); };
        $('#obForm2', root).onsubmit = (ev) => {
          ev.preventDefault();
          const fd = new FormData(ev.target);
          state.businessName = String(fd.get('businessName') || '').trim();
          state.phone = String(fd.get('phone') || '').trim();
          state.taxRate = Number(fd.get('taxRate') ?? 14);
          state.taxId = String(fd.get('taxId') || '').trim();
          state.branchesText = String(fd.get('branchesText') || '').trim();
          state.loadDemo = fd.get('loadDemo') === 'on';
          step = 3;
          renderStep();
        };
      } else {
        const tpl = templates.find((x) => x.id === selectedTpl) || templates[0];
        const branchList = state.branchesText.split(/[،,]/).map((s) => s.trim()).filter(Boolean);
        root.innerHTML = `<div class="stack" style="gap:12px">
          <div><h2 style="margin:0">متجرك جاهز للإطلاق!</h2><p class="small muted" style="margin:4px 0 0">راجع الملخص واضغط تفعيل لتجهيز كل القوالب واللوحات فورًا.</p></div>
          ${stepBar}
          <div class="card stack small" style="gap:6px;background:var(--bg)">
            <div><b>النشاط:</b> ${esc(tpl?.title || '')}</div>
            <div><b>اسم المنشأة:</b> ${esc(state.businessName || '—')}</div>
            <div><b>الفروع (${branchList.length || 1}):</b> ${esc(branchList.join(' · ') || 'الفرع الرئيسي')}</div>
            <div><b>الضريبة:</b> ${esc(state.taxRate)}% ${state.taxId ? `· الرقم الضريبي: ${esc(state.taxId)}` : ''}</div>
            <div><b>بيانات تدريب:</b> ${state.loadDemo ? 'نعم (سيتم تحميل أصناف ومبيعات نموذجية)' : 'لا (بداية نظيفة)'}</div>
          </div>
          <div class="row"><button class="btn sm" type="button" id="obBack3">→ السابق</button><button class="btn primary sm" type="button" id="obFinish">تفعيل وبدء العمل ✓</button></div>
        </div>`;
        $('#obBack3', root).onclick = () => { step = 2; renderStep(); };
        $('#obFinish', root).onclick = async (ev) => {
          ev.currentTarget.disabled = true;
          try {
            await api('/api/command/onboarding/apply', {
              method: 'POST',
              body: {
                templateId: selectedTpl,
                businessName: state.businessName,
                phone: state.phone,
                taxRate: state.taxRate,
                taxId: state.taxId,
                branches: branchList,
                loadDemo: state.loadDemo,
              },
            });
            d.close();
            toast('تم تجهيز متجرك بالكامل ✓');
            DK.route();
          } catch (e) {
            ev.currentTarget.disabled = false;
            toast(errMsg(e));
          }
        };
      }
    };
    renderStep();
  };

  // ------------------------------------------------------------------ Tab Renderers
  function renderCfo(res) {
    const k = res.kpis || {};
    const cf = res.cashflow || {};
    const alerts = res.alerts || [];
    const bleeders = res.marginBleeders || [];
    const dead = res.deadStock || [];
    const cats = res.categoryProfit || [];
    return `<div class="stack" style="gap:14px">
      ${alerts.length ? `<div class="stack" style="gap:6px">${alerts.map((a) => `<div class="notice ${esc(a.level)} small">${esc(a.text)}</div>`).join('')}</div>` : '<div class="notice good small">المؤشرات المالية مستقرة — لا توجد تنبيهات خطرة في آخر 30 يوم.</div>'}
      <div class="grid4">
        <div class="kpi"><span class="lbl2">صافي المبيعات (30 يوم)</span><span class="val num">${money(k.revenue30 || 0)}</span><span class="sub">نمو: ${(k.growthPct || 0) >= 0 ? '+' : ''}${esc(k.growthPct || 0)}% · ${num(k.invoices30 || 0)} فاتورة</span></div>
        <div class="kpi ${(k.netProfit30 || 0) >= 0 ? 'good' : 'bad'}"><span class="lbl2">صافي الربح التشغيلي</span><span class="val num">${money(k.netProfit30 || 0)}</span><span class="sub">هامش الربح: ${esc(k.marginPct || 0)}%</span></div>
        <div class="kpi accent"><span class="lbl2">نقطة التعادل اليومية</span><span class="val num">${money(k.breakEvenDaily || 0)}</span><span class="sub">اليوم: ${money(k.revToday || 0)} (${esc(k.breakEvenHitPct || 0)}%)</span></div>
        <div class="kpi ${(cf.projectedNetCash30 || 0) >= 0 ? 'good' : 'warn'}"><span class="lbl2">توقع السيولة (30 يوم)</span><span class="val num">${money(cf.projectedNetCash30 || 0)}</span><span class="sub">لنا: ${money(cf.receivables || 0)} · علينا: ${money(cf.payables || 0)}</span></div>
      </div>

      <div class="grid2" style="gap:14px">
        <section class="card stack" style="gap:8px">
          <h2 style="margin:0;font-size:1rem">أصناف نازفة للربح (هامش أقل من 8%)</h2>
          ${bleeders.length ? `<div class="table-wrap"><table><thead><tr><th>الصنف</th><th class="num">الإيراد</th><th class="num">الربح</th><th class="num">الهامش</th></tr></thead><tbody>
            ${bleeders.map((b) => `<tr><td>${esc(b.name)}</td><td class="num">${money(b.revenue)}</td><td class="num" style="color:${b.profit < 0 ? 'var(--bad)' : 'var(--warn)'}">${money(b.profit)}</td><td class="num">${esc(b.marginPct)}%</td></tr>`).join('')}
          </tbody></table></div>` : '<p class="small muted" style="margin:0">ممتاز — لا توجد أصناف تبيع بهامش خطير.</p>'}
        </section>

        <section class="card stack" style="gap:8px">
          <h2 style="margin:0;font-size:1rem">ربحية الأقسام (آخر 30 يوم)</h2>
          ${cats.length ? `<div class="table-wrap"><table><thead><tr><th>القسم</th><th class="num">الإيراد</th><th class="num">مجمل الربح</th><th class="num">الهامش</th></tr></thead><tbody>
            ${cats.map((c) => `<tr><td>${esc(c.category)}</td><td class="num">${money(c.revenue)}</td><td class="num">${money(c.profit)}</td><td class="num">${esc(c.marginPct)}%</td></tr>`).join('')}
          </tbody></table></div>` : '<p class="small muted" style="margin:0">لا توجد مبيعات كافية لحساب ربحية الأقسام.</p>'}
        </section>
      </div>

      <section class="card stack" style="gap:8px">
        <div class="row wrap" style="justify-content:space-between"><h2 style="margin:0;font-size:1rem">المخزون الراكد (رأس المال المجمد &gt; 45 يوم)</h2><span class="small"><b>الإجمالي المجمد:</b> ${money(res.deadCapital || 0)}</span></div>
        ${dead.length ? `<div class="table-wrap"><table><thead><tr><th>الصنف</th><th class="num">الرصيد</th><th class="num">رأس المال</th><th class="num">السعر الحالي</th><th class="num">سعر تصريف مقترح</th><th>آخر بيع</th></tr></thead><tbody>
          ${dead.map((x) => `<tr><td>${esc(x.name)}</td><td class="num">${num(x.stock)}</td><td class="num">${money(x.costValue)}</td><td class="num">${money(x.currentPrice)}</td><td class="num" style="color:var(--accent-strong)"><b>${money(x.suggestedClearancePrice)}</b></td><td class="xs muted">${esc(x.lastSold)}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="small muted" style="margin:0">ممتاز — كل المخزون يتحرك بانتظام.</p>'}
      </section>
    </div>`;
  }

  function renderBranches(res) {
    const lb = res.leaderboard || [];
    const sg = res.suggestions || [];
    return `<div class="stack" style="gap:14px">
      <div class="grid3">
        <div class="kpi"><span class="lbl2">عدد الفروع النشطة</span><span class="val num">${num(res.branchCount || 1)}</span><span class="sub">آخر 30 يوم</span></div>
        <div class="kpi accent"><span class="lbl2">مقترحات موازنة ذكية</span><span class="val num">${num(sg.length)}</span><span class="sub">تحويل من الفائض للناقص</span></div>
        <div class="kpi"><span class="lbl2">أعلى فرع مبيعًا</span><span class="val" style="font-size:1.15rem">${esc(lb[0]?.name || '—')}</span><span class="sub">${money(lb[0]?.revenue || 0)}</span></div>
      </div>

      <section class="card stack" style="gap:8px">
        <h2 style="margin:0;font-size:1rem">مقارنة أداء الفروع والموازنة اليومية</h2>
        <div class="table-wrap"><table><thead><tr><th>الفرع</th><th class="num">الفواتير</th><th class="num">الإيراد</th><th class="num">مجمل الربح</th><th class="num">الهامش</th><th class="num">المرتجعات</th><th class="num">فرق الورديات</th></tr></thead><tbody>
          ${lb.map((b) => `<tr><td><b>${esc(b.name)}</b></td><td class="num">${num(b.invoices)}</td><td class="num">${money(b.revenue)}</td><td class="num">${money(b.profit)}</td><td class="num">${esc(b.marginPct)}%</td><td class="num">${money(b.refundValue)}</td><td class="num" style="color:${b.shiftVariance < 0 ? 'var(--bad)' : 'var(--good)'}">${money(b.shiftVariance)}</td></tr>`).join('')}
        </tbody></table></div>
      </section>

      <section class="card stack" style="gap:8px">
        <h2 style="margin:0;font-size:1rem">اقتراحات التحويل التلقائي بين الفروع</h2>
        ${sg.length ? `<div class="table-wrap"><table><thead><tr><th>الصنف</th><th>من فرع</th><th>إلى فرع</th><th class="num">الكمية المقترحة</th><th></th></tr></thead><tbody>
          ${sg.map((s) => `<tr><td><b>${esc(s.name)}</b></td><td>${esc(s.fromName)} <span class="xs muted">(${num(s.fromStock)})</span></td><td>${esc(s.toName)} <span class="xs muted">(${num(s.toStock)})</span></td><td class="num"><b>${num(s.qty)}</b></td><td class="num"><button class="btn xs primary" type="button" data-exec-tr="${esc(s.productId)}" data-from="${esc(s.fromId)}" data-to="${esc(s.toId)}" data-qty="${esc(s.qty)}">تنفيذ التحويل</button></td></tr>`).join('')}
        </tbody></table></div>` : '<p class="small muted" style="margin:0">لا توجد فروقات حادة تستدعي تحويل مخزون بين الفروع حاليًا (تُفعَّل المقترحات تلقائيًا عند وجود فرعين فأكثر بأرصدة موزعة).</p>'}
      </section>
    </div>`;
  }

  function renderWinback(res) {
    const seg = res.segments || {};
    const camps = res.campaigns || [];
    const targetList = [...(seg.atRisk?.customers || []).slice(0, 6), ...(seg.dormant?.customers || []).slice(0, 6)];
    return `<div class="stack" style="gap:14px">
      <div class="grid4">
        <div class="kpi good"><span class="lbl2">عملاء VIP</span><span class="val num">${num(seg.vip?.count || 0)}</span><span class="sub">${money(seg.vip?.totalValue || 0)}</span></div>
        <div class="kpi"><span class="lbl2">عملاء نشطون</span><span class="val num">${num(seg.active?.count || 0)}</span><span class="sub">${money(seg.active?.totalValue || 0)}</span></div>
        <div class="kpi warn"><span class="lbl2">معرضون للتسرب (30-60 يوم)</span><span class="val num">${num(seg.atRisk?.count || 0)}</span><span class="sub">${money(seg.atRisk?.totalValue || 0)}</span></div>
        <div class="kpi bad"><span class="lbl2">عملاء نائمون (&gt; 60 يوم)</span><span class="val num">${num(seg.dormant?.count || 0)}</span><span class="sub">${money(seg.dormant?.totalValue || 0)}</span></div>
      </div>

      <section class="card stack" style="gap:10px">
        <div class="row wrap" style="justify-content:space-between">
          <div><h2 style="margin:0;font-size:1rem">إطلاق حملة استرجاع فورية</h2><p class="small muted" style="margin:2px 0 0">يُنشئ كوبون خصم تلقائيًا ورسالة واتساب جاهزة للنسخ أو الإرسال.</p></div>
          <button class="btn sm primary" type="button" id="wbNewBtn">إطلاق حملة + كوبون جديد</button>
        </div>
        ${camps.length ? `<div class="table-wrap"><table><thead><tr><th>الحملة</th><th>الكود</th><th class="num">الخصم</th><th>الجمهور</th><th>تنتهي</th><th></th></tr></thead><tbody>
          ${camps.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td class="mono ltr">${esc(c.code)}</td><td class="num">${esc(c.discountPct)}%</td><td>${esc(c.segment)} (${num(c.targetCount)})</td><td class="xs muted">${sdt(c.expiresAt)}</td><td class="num"><button class="btn xs" type="button" data-copy-msg="${esc(c.message)}">نسخ الرسالة</button></td></tr>`).join('')}
        </tbody></table></div>` : '<p class="small muted" style="margin:0">لم تُطلق حملات استرجاع بعد.</p>'}
      </section>

      ${targetList.length ? `<section class="card stack" style="gap:8px">
        <h2 style="margin:0;font-size:1rem">أولوية الاسترجاع (أعلى العملاء إنفاقًا)</h2>
        <div class="table-wrap"><table><thead><tr><th>العميل</th><th>الهاتف</th><th class="num">الطلبات</th><th class="num">إجمالي الإنفاق</th><th class="num">أيام الغياب</th></tr></thead><tbody>
          ${targetList.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td class="ltr mono xs">${esc(c.phone || '—')}</td><td class="num">${num(c.orders)}</td><td class="num">${money(c.totalSpent)}</td><td class="num">${num(c.daysIdle)} يوم</td></tr>`).join('')}
        </tbody></table></div>
      </section>` : ''}
    </div>`;
  }

  function renderAccountant(res) {
    const s = res.summary || {};
    const eta = res.eta || {};
    const checks = res.checklist || [];
    return `<div class="stack" style="gap:14px">
      <div class="card row wrap" style="justify-content:space-between;gap:10px">
        <div class="row wrap" style="gap:10px">
          <label class="row small" style="gap:8px"><b>الشهر المحاسبي:</b> <input type="month" id="accMonthInput" value="${esc(res.month || activeMonth)}" class="ltr" style="width:auto;min-width:165px"></label>
          <span class="status-txt small ${res.locked ? 'bad' : 'good'}">${res.locked ? '🔒 مقفلة للمحاسب' : 'مفتوحة للعمليات'}</span>
        </div>
        <div class="row wrap" style="gap:8px">
          <a class="btn sm soft" href="/api/command/accountant?month=${encodeURIComponent(res.month || activeMonth)}&export=csv" download>تصدير CSV للمحاسب</a>
          ${res.locked
            ? `<button class="btn sm" type="button" id="accUnlockBtn">إعادة فتح الفترة</button>`
            : `<button class="btn sm primary" type="button" id="accLockBtn">قفل الشهر نهائيًا</button>`}
        </div>
      </div>

      <div class="grid4">
        <div class="kpi"><span class="lbl2">صافي المبيعات (بدون ضريبة)</span><span class="val num">${money(s.netRevenue || 0)}</span><span class="sub">${num(s.invoiceCount || 0)} فاتورة</span></div>
        <div class="kpi accent"><span class="lbl2">ضريبة القيمة المضافة</span><span class="val num">${money(s.vatOutput || 0)}</span><span class="sub">ETA مقبول: ${num(eta.accepted || 0)} · مرفوض: ${num(eta.rejected || 0)}</span></div>
        <div class="kpi"><span class="lbl2">المصروفات والتكلفة</span><span class="val num">${money((s.cogs || 0) + (s.expenses || 0))}</span><span class="sub">مصروفات: ${money(s.expenses || 0)}</span></div>
        <div class="kpi ${(s.netProfit || 0) >= 0 ? 'good' : 'bad'}"><span class="lbl2">صافي ربح الشهر</span><span class="val num">${money(s.netProfit || 0)}</span><span class="sub">مرتجعات: ${money(s.refundsTotal || 0)}</span></div>
      </div>

      <section class="card stack" style="gap:8px">
        <h2 style="margin:0;font-size:1rem">قائمة جاهزية تسليم المحاسب القانوني</h2>
        <div class="grid2" style="gap:8px">
          ${checks.map((c) => `<div class="row small" style="padding:8px 10px;border:1px solid ${c.ok ? 'var(--line)' : 'var(--bad)'};border-radius:8px;background:var(--bg)"><b style="color:${c.ok ? 'var(--good)' : 'var(--bad)'}">${c.ok ? '✓' : '×'}</b><span>${esc(c.label)}</span></div>`).join('')}
        </div>
      </section>
    </div>`;
  }

  function renderRadar(res) {
    const scores = res.staffScores || [];
    const alerts = res.alerts || [];
    return `<div class="stack" style="gap:14px">
      <div class="grid4">
        <div class="kpi ${(res.securityScore || 0) >= 80 ? 'good' : (res.securityScore || 0) >= 55 ? 'warn' : 'bad'}"><span class="lbl2">درجة الأمان الداخلية</span><span class="val num">${num(res.securityScore || 0)} / 100</span><span class="sub">كلما ارتفعت كان الأداء أنظف</span></div>
        <div class="kpi ${res.auditChainOk ? 'good' : 'bad'}"><span class="lbl2">سلسلة التدقيق SHA-256</span><span class="val">${res.auditChainOk ? 'سليمة ✓' : 'خلل!'}</span><span class="sub">ضد أي تلاعب بالسجلات</span></div>
        <div class="kpi"><span class="lbl2">متوسط خصومات المحل</span><span class="val num">${esc(res.avgDiscountPct || 0)}%</span><span class="sub">آخر 30 يوم</span></div>
        <div class="kpi ${alerts.length ? 'warn' : 'good'}"><span class="lbl2">التنبيهات المرصودة</span><span class="val num">${num(alerts.length)}</span><span class="sub">بيع تحت التكلفة / مرتجعات / خصم</span></div>
      </div>

      ${alerts.length ? `<section class="card stack" style="gap:6px"><h2 style="margin:0;font-size:1rem">أبرز التنبيهات الأمنية</h2>${alerts.map((a) => `<div class="notice ${esc(a.level)} small"><b>${esc(a.ref)}</b> · ${esc(a.text)}</div>`).join('')}</section>` : ''}

      <section class="card stack" style="gap:8px">
        <h2 style="margin:0;font-size:1rem">تقييم مخاطر الموظفين (آخر 30 يوم)</h2>
        ${scores.length ? `<div class="table-wrap"><table><thead><tr><th>المستخدم</th><th class="num">الفواتير</th><th class="num">المرتجعات %</th><th class="num">الخصم %</th><th class="num">تحت التكلفة</th><th class="num">درجة الخطر</th><th>الملاحظات</th></tr></thead><tbody>
          ${scores.map((st) => `<tr><td><b>${esc(st.actor)}</b></td><td class="num">${num(st.invoices)}</td><td class="num">${esc(st.refundPct)}%</td><td class="num">${esc(st.discountPct)}%</td><td class="num">${num(st.belowCostLines)}</td><td class="num" style="font-weight:700;color:${st.level === 'high' ? 'var(--bad)' : st.level === 'medium' ? 'var(--warn)' : 'var(--good)'}">${num(st.riskScore)}/100</td><td class="xs muted">${esc((st.reasons || []).join(' · ') || 'طبيعي')}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="small muted" style="margin:0">لا توجد عمليات كافية بعد لتقييم المخاطر.</p>'}
      </section>
    </div>`;
  }

  function renderIntegrity(res) {
    const checks = res.checks || [];
    const findings = res.findings || [];
    return `<div class="stack" style="gap:14px">
      <div class="grid3">
        <div class="kpi ${res.ok ? 'good' : 'bad'}"><span class="lbl2">مؤشر صحة ودقة النظام</span><span class="val num">${num(res.healthScore || 0)}%</span><span class="sub">${res.ok ? 'صفر أخطاء حسابية' : 'يحتاج مراجعة'}</span></div>
        <div class="kpi"><span class="lbl2">الفحوصات الناجحة</span><span class="val num">${checks.filter((c) => c.ok).length} / ${checks.length}</span><span class="sub">آخر فحص: ${sdt(res.checkedAt)}</span></div>
        <div class="kpi"><span class="lbl2">الفترات المحاسبية المقفلة</span><span class="val num">${num(res.lockedPeriodsCount || 0)}</span><span class="sub">محمية ضد التعديل</span></div>
      </div>

      <section class="card stack" style="gap:8px">
        <h2 style="margin:0;font-size:1rem">نتائج فحص الدقة والتوازن الآلي بالقرش</h2>
        <div class="table-wrap"><table><thead><tr><th>الفحص</th><th class="num">عدد السجلات</th><th class="num">الأخطاء</th><th>الحالة</th></tr></thead><tbody>
          ${checks.map((c) => `<tr><td><b>${esc(c.label)}</b></td><td class="num">${num(c.count)}</td><td class="num">${num(c.errors)}</td><td style="font-weight:700;color:${c.ok ? 'var(--good)' : 'var(--bad)'}">${c.ok ? 'سليم ✓' : 'خلل!'}</td></tr>`).join('')}
        </tbody></table></div>
      </section>

      ${findings.length ? `<section class="card stack" style="gap:6px"><h2 style="margin:0;font-size:1rem">التفاصيل المكتشفة</h2>${findings.map((f) => `<div class="notice bad small"><b>${esc(f.area)} · ${esc(f.ref)}:</b> ${esc(f.message)}</div>`).join('')}</section>` : ''}
    </div>`;
  }

  // ------------------------------------------------------------------ Main Route (#command)
  P.command = async function (main) {
    main.innerHTML = `<div class="page stack"><div class="card small muted">جاري تحميل مركز القرار التنفيذي...</div></div>`;
    let payload;
    try {
      const endpoint = activeTab === 'accountant'
        ? `/api/command/accountant?month=${encodeURIComponent(activeMonth)}`
        : `/api/command/${activeTab}`;
      payload = await api(endpoint);
    } catch (e) {
      main.innerHTML = `<div class="page stack"><div class="card"><p class="small err" style="margin:0">${esc(errMsg(e))}</p></div></div>`;
      return;
    }

    const bodyHtml = activeTab === 'cfo' ? renderCfo(payload)
      : activeTab === 'branches' ? renderBranches(payload)
        : activeTab === 'winback' ? renderWinback(payload)
          : activeTab === 'accountant' ? renderAccountant(payload)
            : activeTab === 'radar' ? renderRadar(payload)
              : renderIntegrity(payload);

    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div>
          <h1>مركز القرار التنفيذي والرقابة الذكية</h1>
          <p class="small muted" style="margin:0">حسابات دقيقة بالقرش · توقيت القاهرة · يعمل 100% محليًا بدون مفاتيح خارجية.</p>
        </div>
        <div class="row wrap" style="gap:8px">
          <button class="btn sm" type="button" id="cmdObBtn">معالج إعداد النشاط</button>
          <button class="btn sm soft" type="button" id="cmdRefreshBtn">تحديث الآن</button>
        </div>
      </div>

      <div class="tabs" role="tablist">
        <button role="tab" data-ctab="cfo" aria-selected="${activeTab === 'cfo'}">المدير المالي الذكي</button>
        <button role="tab" data-ctab="branches" aria-selected="${activeTab === 'branches'}">موازنة الفروع</button>
        <button role="tab" data-ctab="winback" aria-selected="${activeTab === 'winback'}">استرجاع العملاء</button>
        <button role="tab" data-ctab="accountant" aria-selected="${activeTab === 'accountant'}">حزمة المحاسب</button>
        <button role="tab" data-ctab="radar" aria-selected="${activeTab === 'radar'}">رادار التلاعب</button>
        <button role="tab" data-ctab="integrity" aria-selected="${activeTab === 'integrity'}">فحص الدقة والصحة</button>
      </div>

      ${bodyHtml}
    </div>`;

    $$('[data-ctab]', main).forEach((b) => (b.onclick = () => { activeTab = b.dataset.ctab; P.command(main); }));
    $('#cmdRefreshBtn', main).onclick = () => P.command(main);
    $('#cmdObBtn', main).onclick = () => P.openOnboardingWizard({ force: true });

    // Branch transfer buttons
    $$('[data-exec-tr]', main).forEach((b) => (b.onclick = async () => {
      if (!(await confirmDialog(`تنفيذ تحويل ${b.dataset.qty} وحدة بين الفرعين؟`))) return;
      try {
        await api('/api/command/branches/transfer', {
          method: 'POST',
          body: { productId: b.dataset.execTr, fromId: b.dataset.from, toId: b.dataset.to, qty: Number(b.dataset.qty) },
        });
        toast('تم التحويل بين الفروع وتسجيله في التدقيق ✓');
        P.command(main);
      } catch (e) { toast(errMsg(e)); }
    }));

    // Win-back campaign dialog
    const wbBtn = $('#wbNewBtn', main);
    if (wbBtn) {
      wbBtn.onclick = () => {
        const d = dialog(`<form class="stack" style="gap:10px" id="wbForm">
          <h2 style="margin:0">إطلاق حملة استرجاع عملاء</h2>
          <label class="field">اسم الحملة<input name="name" required value="حملة استرجاع العملاء النائمين"></label>
          <div class="grid2" style="gap:10px">
            <label class="field">الشريحة المستهدفة<select name="segment">
              <option value="atRisk">معرضون للتسرب (30-60 يوم)</option>
              <option value="dormant">عملاء نائمون (&gt; 60 يوم)</option>
              <option value="vip">عملاء VIP</option>
            </select></label>
            <label class="field">نسبة الخصم %<input name="discountPct" type="number" min="1" max="50" value="10" class="ltr"></label>
          </div>
          <label class="field">صلاحية الكوبون (أيام)<input name="validDays" type="number" min="1" max="60" value="7" class="ltr"></label>
          <div class="row"><button class="btn primary sm" type="submit">إنشاء الحملة والكوبون</button><span class="spacer"></span><button class="btn sm" type="button" data-close>إلغاء</button></div>
        </form>`);
        $('#wbForm', d).onsubmit = async (ev) => {
          ev.preventDefault();
          const fd = new FormData(ev.target);
          try {
            await api('/api/command/winback/campaign', {
              method: 'POST',
              body: {
                name: fd.get('name'), segment: fd.get('segment'),
                discountPct: Number(fd.get('discountPct')), validDays: Number(fd.get('validDays')),
              },
            });
            d.close();
            toast('تم إطلاق الحملة وتفعيل الكوبون ✓');
            P.command(main);
          } catch (e) { toast(errMsg(e)); }
        };
      };
    }
    $$('[data-copy-msg]', main).forEach((b) => (b.onclick = () => {
      navigator.clipboard?.writeText(b.dataset.copyMsg || '').then(() => toast('تم نسخ رسالة الواتساب ✓')).catch(() => toast('انسخ الرسالة يدويًا'));
    }));

    // Accountant month picker & lock/unlock
    const mIn = $('#accMonthInput', main);
    if (mIn) mIn.onchange = (e) => { activeMonth = e.target.value; P.command(main); };
    const lockBtn = $('#accLockBtn', main);
    if (lockBtn) {
      lockBtn.onclick = async () => {
        if (!(await confirmDialog(`قفل الفترة المحاسبية (${activeMonth}) نهائيًا لمنع أي تعديل أو بيع جديد فيها؟`))) return;
        try {
          await api('/api/command/accountant/lock', { method: 'POST', body: { month: activeMonth } });
          toast('تم قفل الشهر المحاسبي بنجاح ✓');
          P.command(main);
        } catch (e) { toast(errMsg(e)); }
      };
    }
    const unlockBtn = $('#accUnlockBtn', main);
    if (unlockBtn) {
      unlockBtn.onclick = async () => {
        if (!(await confirmDialog(`إعادة فتح الفترة المحاسبية (${activeMonth})؟ سيُسجّل هذا الإجراء في سجل التدقيق.`))) return;
        try {
          await api('/api/command/accountant/unlock', { method: 'POST', body: { month: activeMonth, reason: 'مراجعة المالك' } });
          toast('تم فتح الشهر المحاسبي');
          P.command(main);
        } catch (e) { toast(errMsg(e)); }
      };
    }
  };
})();
