/* Dukkan ERP — Tenant SaaS subscription, grace banner, Paymob/manual proof billing, and data controls — Bahaa Adam */
(function () {
  'use strict';
  const { api, $, $$, esc, num, toast, dialog } = DK;

  const METHOD_LABELS = {
    instapay: 'إنستاباي',
    vodafone_cash: 'فودافون كاش',
    bank: 'تحويل بنكي',
    manual: 'طلب يدوي',
    paymob: 'Paymob',
  };

  function tenantBase() {
    return window.DK_TENANT_BASE || (window.DK_TENANT_SLUG ? `/t/${window.DK_TENANT_SLUG}` : '');
  }

  function statusBadge(sub) {
    if (!sub) return '<span class="pill off">—</span>';
    if (sub.status === 'suspended') return '<span class="status-txt bad">موقوف</span>';
    if (sub.status === 'cancelled') return '<span class="status-txt bad">ملغي</span>';
    if (sub.softSuspended) return '<span class="status-txt bad">إيقاف ناعم</span>';
    if (sub.inGrace) return `<span class="status-txt bad">سماح قراءة فقط (${num(sub.graceDaysLeft || 0)}ي)</span>`;
    if (!sub.active) return '<span class="status-txt bad">منتهي</span>';
    if (sub.status === 'trialing') return `<span class="status-txt warn">تجريبي (${num(sub.daysLeft || 0)} يوم)</span>`;
    return `<span class="status-txt good">فعّال${sub.daysLeft != null ? ` (${num(sub.daysLeft)} يوم)` : ''}</span>`;
  }

  function meter(label, used, limit) {
    const pct = limit ? Math.min(100, Math.round((Number(used || 0) / Number(limit)) * 100)) : 12;
    const warn = limit && pct >= 85;
    const barColor = warn ? 'var(--bad)' : 'var(--accent)';
    return `<div class="stack" style="gap:4px">
      <div class="row small"><span>${esc(label)}</span><span class="spacer"></span><b class="num">${num(used)}</b><span class="muted"> / ${limit == null ? 'غير محدود' : num(limit)}</span></div>
      <div style="height:8px;background:var(--line);border-radius:99px;overflow:hidden">
        <div style="height:100%;width:${limit == null ? 10 : pct}%;background:${barColor};border-radius:99px;transition:width .25s"></div>
      </div>
    </div>`;
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
      reader.readAsDataURL(file);
    });
  }

  function openProofPreview(reqId) {
    const url = `${tenantBase()}/api/saas/proofs/${encodeURIComponent(reqId)}`;
    dialog(`<div class="stack" style="gap:10px">
      <div class="row"><h3 style="margin:0">صورة إيصال التحويل</h3><span class="spacer"></span><button class="btn sm" type="button" data-close>إغلاق</button></div>
      <div style="background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:8px;text-align:center">
        <img src="${esc(url)}" alt="إيصال التحويل" style="max-width:100%;max-height:70vh;border-radius:8px">
      </div>
      <div class="row"><a class="btn sm" href="${esc(url)}" target="_blank" rel="noopener">فتح في نافذة جديدة</a></div>
    </div>`);
  }

  function renderReminderBanner(info) {
    const rem = info?.reminder;
    if (!rem) return '';
    const isCrit = rem.severity === 'critical';
    const bg = isCrit ? 'var(--bad-bg)' : rem.severity === 'warning' ? 'var(--warn-bg)' : 'var(--accent-soft)';
    const border = isCrit ? '#fecaca' : rem.severity === 'warning' ? '#fde68a' : 'var(--line)';
    const color = isCrit ? '#991b1b' : rem.severity === 'warning' ? '#92400e' : 'var(--ink)';
    const base = tenantBase();
    return `<div role="alert" style="background:${bg};border:1px solid ${border};color:${color};border-radius:12px;padding:12px 14px;display:grid;gap:8px">
      <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">
        <b style="font-size:14px">${esc(rem.title)}</b>
        <span class="spacer"></span>
        <button class="btn xs primary" type="button" data-saas-banner-renew>جدّد الآن</button>
        <a class="btn xs" href="${esc(base)}/api/backup" download>تنزيل نسخة احتياطية</a>
      </div>
      <p class="small" style="margin:0;line-height:1.6">${esc(rem.message)}</p>
    </div>`;
  }

  function renderPaymentDetailsBox(ps) {
    const rows = [];
    if (ps?.instapayHandle) rows.push(`<div><b>إنستاباي:</b> <span class="mono" dir="ltr">${esc(ps.instapayHandle)}</span></div>`);
    if (ps?.vodafoneCashNumber) rows.push(`<div><b>فودافون كاش:</b> <span class="mono" dir="ltr">${esc(ps.vodafoneCashNumber)}</span></div>`);
    if (ps?.bankAccountText) rows.push(`<div><b>الحساب البنكي:</b> <span>${esc(ps.bankAccountText)}</span></div>`);
    const note = ps?.instructions || 'أرسل المبلغ ثم أدخل رقم المرجع وارفع صورة الإيصال (PNG/JPG/WebP حتى 3MB) للمراجعة.';
    return `<div style="background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:grid;gap:4px" class="small">
      ${rows.length ? rows.join('') : '<div class="muted">سيتم تأكيد بيانات التحويل من إدارة المنصة فور إرسال الطلب.</div>'}
      <div class="muted" style="margin-top:2px">${esc(note)}</div>
    </div>`;
  }

  function openUpgradeModal(info, onDone) {
    const currentPlanId = info?.tenant?.plan || 'trial';
    const defaultPlan = currentPlanId === 'trial' ? 'starter' : 'scale';
    const paymobReady = Boolean(info?.paymobConfigured);
    const ps = info?.paymentSettings || {};
    const defaultPlans = [
      { id: 'starter', name: 'البداية الذكية (Starter)', monthly: 750, yearly: 7500 },
      { id: 'scale', name: 'النمو والسلاسل (Scale)', monthly: 2900, yearly: 29000 },
      { id: 'enterprise', name: 'المؤسسات (Enterprise)', monthly: 7900, yearly: 79000 },
    ];
    const livePlans = Array.isArray(info?.plans) ? info.plans : [];
    const plans = defaultPlans.map((d) => {
      const match = livePlans.find((lp) => lp.id === d.id);
      if (!match) return d;
      return {
        id: d.id,
        name: match.nameAr || d.name,
        monthly: Number(match.monthlyPrice ?? d.monthly),
        yearly: Number(match.yearlyPrice ?? d.yearly),
      };
    });
    let tab = paymobReady ? 'paymob' : 'manual';

    const d = dialog(`<div class="stack" style="gap:12px">
      <div class="row" style="align-items:center">
        <h2 style="margin:0">ترقية أو تجديد الباقة</h2>
        <span class="spacer"></span>
        <button class="btn sm" type="button" data-close>إغلاق</button>
      </div>
      <div class="row" style="gap:6px">
        <button class="btn sm ${tab === 'paymob' ? 'primary' : ''}" type="button" data-up-tab="paymob">دفع فوري (Paymob)</button>
        <button class="btn sm ${tab === 'manual' ? 'primary' : ''}" type="button" data-up-tab="manual">تحويل يدوي + إيصال</button>
      </div>

      <div class="grid2" style="gap:10px">
        <label class="field">الباقة المطلوبة<select id="saasPlanSel">
          ${plans.map((p) => `<option value="${esc(p.id)}" ${p.id === defaultPlan ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
        </select></label>
        <label class="field">دورة الفوترة<select id="saasCycleSel">
          <option value="monthly">شهري</option>
          <option value="yearly">سنوي (وفر شهرين)</option>
        </select></label>
      </div>
      <div class="small" style="display:flex;justify-content:space-between;background:var(--accent-soft);border:1px solid var(--line);border-radius:10px;padding:8px 12px">
        <span>الإجمالي المطلوب</span>
        <b class="mono" id="saasPricePreview">—</b>
      </div>

      <div id="saasPaymobPane" ${tab === 'paymob' ? '' : 'hidden'} class="stack" style="gap:10px">
        ${paymobReady
          ? '<p class="small muted" style="margin:0">ادفع بالبطاقة البنكية أو المحفظة الإلكترونية عبر بوابة Paymob الآمنة، وسيتم تفعيل باقتك تلقائيًا فور تأكيد الدفع.</p>'
          : '<p class="small" style="margin:0;color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:10px">بوابة Paymob غير مفعّلة على الخادم بعد. يمكنك استخدام تبويب <b>تحويل يدوي + إيصال</b> لإتمام الترقية الآن.</p>'}
        <button class="btn primary" type="button" id="saasPaymobGo" ${paymobReady ? '' : 'disabled'}>متابعة للدفع عبر Paymob</button>
      </div>

      <form id="saasManualForm" ${tab === 'manual' ? '' : 'hidden'} class="stack" style="gap:10px">
        ${renderPaymentDetailsBox(ps)}
        <label class="field">طريقة التحويل<select name="method" required>
          <option value="instapay">إنستاباي (InstaPay)</option>
          <option value="vodafone_cash">فودافون كاش / محفظة إلكترونية</option>
          <option value="bank">تحويل بنكي</option>
        </select></label>
        <label class="field">رقم العملية / المرجع<input type="text" name="reference" maxlength="80" placeholder="مثال: IPN-948271 أو رقم المحفظة المحوّل منها"></label>
        <label class="field">صورة إيصال التحويل (PNG / JPG / WebP — حد أقصى 3MB)<input type="file" name="proof" accept="image/png,image/jpeg,image/webp"></label>
        <label class="field">ملاحظة إضافية (اختياري)<input type="text" name="note" maxlength="300" placeholder="مثال: رقم واتساب للتأكيد السريع"></label>
        <button class="btn primary" type="submit" id="saasManualSubmit">إرسال طلب الترقية والإيصال</button>
      </form>
      <div class="err small" id="saasUpErr"></div>
    </div>`);

    const planSel = $('#saasPlanSel', d);
    const cycleSel = $('#saasCycleSel', d);
    const priceEl = $('#saasPricePreview', d);
    const errEl = $('#saasUpErr', d);

    function updatePrice() {
      const p = plans.find((x) => x.id === planSel.value) || plans[0];
      const amt = cycleSel.value === 'yearly' ? p.yearly : p.monthly;
      priceEl.textContent = `${num(amt)} ج.م ${cycleSel.value === 'yearly' ? '/ سنة' : '/ شهر'}`;
    }
    planSel.onchange = updatePrice;
    cycleSel.onchange = updatePrice;
    updatePrice();

    $$('[data-up-tab]', d).forEach((btn) => {
      btn.onclick = () => {
        tab = btn.dataset.upTab;
        errEl.textContent = '';
        $$('[data-up-tab]', d).forEach((b) => b.classList.toggle('primary', b.dataset.upTab === tab));
        $('#saasPaymobPane', d).hidden = tab !== 'paymob';
        $('#saasManualForm', d).hidden = tab !== 'manual';
      };
    });

    const payBtn = $('#saasPaymobGo', d);
    if (payBtn) {
      payBtn.onclick = async () => {
        errEl.textContent = '';
        payBtn.disabled = true;
        payBtn.textContent = 'جاري إنشاء جلسة الدفع...';
        try {
          const res = await api('/api/saas/paymob/checkout', {
            method: 'POST',
            body: { plan: planSel.value, billingCycle: cycleSel.value },
          });
          if (res.checkoutUrl) {
            window.location.assign(res.checkoutUrl);
          } else {
            throw new Error('لم يصل رابط الدفع من الخادم.');
          }
        } catch (err) {
          errEl.textContent = err.message || 'تعذر بدء الدفع.';
          payBtn.disabled = !paymobReady;
          payBtn.textContent = 'متابعة للدفع عبر Paymob';
        }
      };
    }

    $('#saasManualForm', d).onsubmit = async (e) => {
      e.preventDefault();
      errEl.textContent = '';
      const f = e.currentTarget;
      const btn = $('#saasManualSubmit', f);
      btn.disabled = true;
      try {
        let proofDataUrl = '';
        const file = f.proof.files && f.proof.files[0];
        if (file) {
          if (file.size > 3 * 1024 * 1024) {
            throw new Error('حجم صورة الإيصال يجب ألا يتجاوز 3 ميجابايت.');
          }
          proofDataUrl = await fileToDataUrl(file);
        }
        await api('/api/saas/upgrade-request', {
          method: 'POST',
          body: {
            plan: planSel.value,
            billingCycle: cycleSel.value,
            method: f.method.value,
            reference: f.reference.value,
            note: f.note.value,
            proofDataUrl,
          },
        });
        d.close();
        toast('تم إرسال طلب الترقية وإيصال التحويل بنجاح ✓');
        if (typeof onDone === 'function') onDone();
      } catch (err) {
        btn.disabled = false;
        errEl.textContent = err.message || 'تعذر إرسال طلب الترقية';
      }
    };
  }

  function openDeleteWorkspaceModal(slug) {
    const d = dialog(`<form id="saasDelForm" class="stack" style="gap:10px">
      <h2 style="margin:0;color:var(--bad)">حذف المتجر نهائيًا</h2>
      <p class="small muted" style="margin:0;line-height:1.7">هذا الإجراء يحذف قاعدة بيانات المتجر وجميع المنتجات والفواتير والعملاء وإيصالات التحويل نهائيًا ولا يمكن التراجع عنه. ننصح بتنزيل نسخة احتياطية قبل الحذف.</p>
      <label class="field">اكتب رابط المتجر (<span class="mono">${esc(slug)}</span>) للتأكيد<input type="text" name="confirmSlug" class="ltr" autocomplete="off" required placeholder="${esc(slug)}"></label>
      <label class="field">كلمة سر المالك<input type="password" name="password" autocomplete="current-password" required></label>
      <div class="err small" id="saasDelErr"></div>
      <div class="row">
        <button class="btn danger" type="submit" id="saasDelSubmit">تأكيد الحذف النهائي</button>
        <span class="spacer"></span>
        <button class="btn" type="button" data-close>إلغاء</button>
      </div>
    </form>`);
    $('#saasDelForm', d).onsubmit = async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const errEl = $('#saasDelErr', d);
      errEl.textContent = '';
      const btn = $('#saasDelSubmit', f);
      btn.disabled = true;
      try {
        const res = await api('/api/saas/delete-workspace', {
          method: 'POST',
          body: { confirmSlug: f.confirmSlug.value.trim(), password: f.password.value },
        });
        d.close();
        toast('تم حذف المتجر نهائيًا.');
        window.location.assign(res.redirectUrl || '/landing');
      } catch (err) {
        btn.disabled = false;
        errEl.textContent = err.message || 'تعذر حذف المتجر.';
      }
    };
  }

  async function renderSaasBilling(container) {
    if (!container || !window.DK_TENANT_SLUG) return;
    let info;
    try {
      info = await api('/api/saas/me');
    } catch {
      return;
    }
    const t = info.tenant || {};
    const p = info.plan || {};
    const sub = info.subscription || {};
    const u = info.usage || {};
    const reqs = Array.isArray(info.upgradeRequests) ? info.upgradeRequests : [];
    const payments = Array.isArray(info.payments) ? info.payments : [];
    const lim = p.limits || {};
    const base = tenantBase();

    container.innerHTML = `<section class="card stack" style="max-width:820px;gap:14px">
      ${renderReminderBanner(info)}
      <div class="row" style="align-items:center;flex-wrap:wrap;gap:8px">
        <h2 style="margin:0">الاشتراك والباقة (SaaS)</h2>
        ${statusBadge(sub)}
        <span class="spacer"></span>
        <button class="btn primary sm" type="button" id="saasUpgradeBtn">${sub.inGrace || sub.softSuspended ? 'جدّد الآن' : 'ترقية الباقة'}</button>
      </div>
      <div class="row small muted" style="flex-wrap:wrap;gap:12px">
        <span>الباقة: <b>${esc(p.nameAr || t.plan)}</b></span>
        <span>رابط المتجر: <a href="${esc(base)}/store" target="_blank" rel="noopener" class="mono">${esc(base)}/store</a></span>
        <span>دورة الفوترة: <b>${esc(t.billingCycle === 'yearly' ? 'سنوي' : 'شهري')}</b></span>
      </div>
      <div class="stack" style="gap:10px">
        ${meter('المنتجات النشطة', u.products, lim.maxProducts)}
        ${meter('الموظفين النشطين', u.users, lim.maxUsers)}
        ${meter(`فواتير الشهر (${u.month || ''})`, u.monthlySales, lim.maxMonthlySales)}
      </div>

      ${payments.length ? `<div class="stack" style="gap:6px;padding-top:10px;border-top:1px solid var(--line)">
        <b class="small">مدفوعات Paymob الأخيرة</b>
        ${payments.slice(0, 5).map((pay) => `<div class="row small" style="flex-wrap:wrap;gap:6px">
          <span class="pill ${pay.status === 'paid' ? 'good' : pay.status === 'failed' ? 'bad' : 'warn'}">${pay.status === 'paid' ? 'مدفوع' : pay.status === 'failed' ? 'فشل' : 'معلّق'}</span>
          <span>${esc(pay.plan)} (${pay.billingCycle === 'yearly' ? 'سنوي' : 'شهري'})</span>
          <b class="mono">${num((pay.amountCents || 0) / 100)} ج.م</b>
          <span class="spacer"></span>
          <span class="muted">${esc(String(pay.paidAt || pay.createdAt || '').slice(0, 10))}</span>
        </div>`).join('')}
      </div>` : ''}

      ${reqs.length ? `<div class="stack" style="gap:6px;padding-top:10px;border-top:1px solid var(--line)">
        <b class="small">طلبات الترقية والتحويلات اليدوية</b>
        ${reqs.slice(0, 5).map((r) => `<div class="stack" style="gap:2px;padding:6px 0;border-bottom:1px dashed var(--line)">
          <div class="row small" style="flex-wrap:wrap;gap:6px">
            <span class="pill ${r.status === 'approved' ? 'good' : r.status === 'rejected' ? 'bad' : 'warn'}">${r.status === 'approved' ? 'مقبول' : r.status === 'rejected' ? 'مرفوض' : 'قيد المراجعة'}</span>
            <span>${esc(r.requestedPlan)} (${r.billingCycle === 'yearly' ? 'سنوي' : 'شهري'})</span>
            <span class="muted">· ${esc(METHOD_LABELS[r.method] || r.method || 'يدوي')}</span>
            ${r.reference ? `<span class="mono muted">#${esc(r.reference)}</span>` : ''}
            ${r.hasProof ? `<button class="btn xs" type="button" data-saas-proof="${esc(r.id)}">عرض الإيصال</button>` : ''}
            <span class="spacer"></span>
            <span class="muted">${esc(String(r.createdAt || '').slice(0, 10))}</span>
          </div>
          ${r.status === 'rejected' && r.rejectionReason ? `<div class="small" style="color:var(--bad)">سبب الرفض: ${esc(r.rejectionReason)}</div>` : ''}
        </div>`).join('')}
      </div>` : ''}

      <div class="stack" style="gap:8px;padding-top:10px;border-top:1px solid var(--line)">
        <b class="small">ملكية البيانات والنسخ الاحتياطي</b>
        <div class="row" style="flex-wrap:wrap;gap:8px">
          <a class="btn sm" href="${esc(base)}/api/backup" download>تنزيل نسخة JSON</a>
          <a class="btn sm" href="${esc(base)}/api/backup.db" download>تنزيل قاعدة SQLite (.db)</a>
          <span class="spacer"></span>
          <button class="btn sm danger" type="button" id="saasDeleteWsBtn">حذف المتجر نهائيًا</button>
        </div>
      </div>
    </section>`;

    const upBtn = $('#saasUpgradeBtn', container);
    if (upBtn) upBtn.onclick = () => openUpgradeModal(info, () => renderSaasBilling(container));
    const renewBannerBtn = $('[data-saas-banner-renew]', container);
    if (renewBannerBtn) renewBannerBtn.onclick = () => openUpgradeModal(info, () => renderSaasBilling(container));
    $$('[data-saas-proof]', container).forEach((btn) => {
      btn.onclick = () => openProofPreview(btn.dataset.saasProof);
    });
    const delBtn = $('#saasDeleteWsBtn', container);
    if (delBtn) delBtn.onclick = () => openDeleteWorkspaceModal(t.slug);
  }

  window.DKP = window.DKP || {};
  window.DKP.renderSaasBilling = renderSaasBilling;
})();
