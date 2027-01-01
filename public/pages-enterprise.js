/* دكان ERP — Enterprise Readiness Suite:
 * - Egypt Tax Authority (ETA) Center (#eta): e-Invoice v1.0 & e-Receipt v1.2 readiness,
 *   validator, SHA-256 chain queue, server-side sandbox proxy, and JSON export.
 * - Guided Hardware Test Studio (#hardware): USB/HID barcode scanner timing test,
 *   variable-measure EAN-13 scale barcode tester & Web Serial reader, printer calibration (80mm / 58mm / A4).
 */
(function () {
  'use strict';
  const DK = window.DK;
  const { api, $, $$, esc, num, toast, dialog, icon } = DK;
  const P = (window.DKP = window.DKP || {});
  const { sdt, money, printHtml } = P.util;
  const err = (e) => (e && e.message) || 'حدث خطأ غير متوقع';

  // ------------------------------------------------------------------ Egypt ETA Center (#eta)
  let etaTab = 'docs';
  let etaFormat = 'einvoice';
  let etaFilter = 'all';
  let etaQuery = '';

  const ETA_STATUS = {
    draft: ['جاهز للتجهيز', 'info'],
    validated: ['تم التحقق', 'good'],
    queued: ['في قائمة الإرسال', 'warn'],
    submitting: ['جاري الإرسال', 'warn'],
    submitted: ['أُرسل للاختبار', 'good'],
    valid: ['مقبول', 'good'],
    accepted: ['مقبول ضريبيًا', 'good'],
    invalid: ['يحتاج مراجعة', 'bad'],
    rejected: ['مرفوض ضريبيًا', 'bad'],
    error: ['فشل الإرسال', 'bad'],
  };

  P.eta = async function (main) {
    main.innerHTML = `<div class="page stack"><div class="card muted small">جاري تحميل مركز الفاتورة والإيصال الإلكتروني (ETA)…</div></div>`;
    const [status, docRes, cfgRes, recRes] = await Promise.all([
      api('/api/eta/status'),
      api(`/api/eta/documents?format=${encodeURIComponent(etaFormat)}&limit=60`),
      api('/api/eta/config').catch(() => null),
      api(`/api/eta/reconciliation?format=${encodeURIComponent(etaFormat)}`).catch(() => null),
    ]);

    const ready = status.readiness;
    const env = status.env;
    const counts = status.counts || {};
    const cfg = cfgRes?.config || {};
    const allDocs = docRes.documents || [];
    const filterDocs = () => {
      const q = etaQuery.trim().toLowerCase();
      return allDocs.filter((d) => {
        if (etaFilter !== 'all' && d.status !== etaFilter) return false;
        if (q && !String(d.no).includes(q) && !String(d.customer || '').toLowerCase().includes(q) && !String(d.uuid || '').toLowerCase().includes(q)) return false;
        return true;
      });
    };

    const doneChecks = ready.checks.filter((c) => c.ok).length;
    const docsList = filterDocs();
    const validSelectable = docsList.filter((d) => d.valid && !d.refunded && !['submitted', 'valid', 'accepted'].includes(d.status));
    const rec = recRes || {};

    const docsSection = () => `<div class="stack" style="gap:10px">
      <div class="row wrap" style="justify-content:space-between;gap:10px">
        <div class="tabs" role="tablist">
          <button role="tab" data-efmt="einvoice" aria-selected="${etaFormat === 'einvoice'}">فاتورة إلكترونية (v1.0)</button>
          <button role="tab" data-efmt="ereceipt" aria-selected="${etaFormat === 'ereceipt'}">إيصال إلكتروني (v1.2)</button>
        </div>
        <div class="row wrap" style="gap:8px">
          <input type="search" id="eta-q" placeholder="بحث برقم الفاتورة أو العميل..." value="${esc(etaQuery)}" style="min-width:210px">
          <select id="eta-st" aria-label="تصفية الحالة">
            <option value="all"${etaFilter === 'all' ? ' selected' : ''}>كل الحالات</option>
            <option value="draft"${etaFilter === 'draft' ? ' selected' : ''}>جاهز للتجهيز</option>
            <option value="queued"${etaFilter === 'queued' ? ' selected' : ''}>في قائمة الإرسال</option>
            <option value="submitted"${etaFilter === 'submitted' ? ' selected' : ''}>أُرسل للاختبار</option>
            <option value="accepted"${etaFilter === 'accepted' ? ' selected' : ''}>مقبول ضريبيًا</option>
            <option value="invalid"${etaFilter === 'invalid' ? ' selected' : ''}>يحتاج مراجعة</option>
            <option value="error"${etaFilter === 'error' ? ' selected' : ''}>فشل الإرسال</option>
          </select>
        </div>
      </div>

      ${docsList.length ? `<div class="table-wrap"><table>
        <thead>
          <tr><th>رقم الفاتورة</th><th>التاريخ</th><th>العميل</th><th>الضريبة</th><th>الإجمالي</th><th>الحالة</th><th>الفحص</th><th></th></tr>
        </thead>
        <tbody>
          ${docsList.map((d) => {
            const st = ETA_STATUS[d.status] || ETA_STATUS.draft;
            const canResubmit = ['error', 'invalid', 'rejected'].includes(d.status);
            return `<tr>
              <td class="mono"><b>#${esc(d.no)}</b>${d.docType && d.docType !== 'I' && d.docType !== 'S' ? ` <span class="xs muted">(${esc(d.docType)})</span>` : ''}</td>
              <td class="small">${sdt(d.at)}</td>
              <td>${esc(d.customer)}</td>
              <td class="num small">${money(d.tax)}</td>
              <td class="num"><b>${money(d.total)}</b></td>
              <td><span class="status-txt ${st[1]}">${st[0]}</span>${d.lastError ? `<div class="xs muted" style="max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(d.lastError)}">${esc(d.lastError)}</div>` : ''}</td>
              <td class="small">${d.errorsCount ? `<span style="color:var(--bad)">${d.errorsCount} خطأ</span>` : '<span style="color:var(--good)">سليم</span>'}${d.warningsCount ? ` · <span class="muted">${d.warningsCount} تنبيه</span>` : ''}</td>
              <td><div class="row nowrap" style="gap:4px">
                <button class="btn xs" type="button" data-eval="${esc(d.saleId)}">مدقق</button>
                ${d.valid && !d.refunded && !['submitted', 'valid', 'accepted'].includes(d.status) ? `<button class="btn xs soft" type="button" data-equeue="${esc(d.saleId)}">تجهيز</button>` : ''}
                ${canResubmit ? `<button class="btn xs primary" type="button" data-eresub="${esc(d.saleId)}">إعادة إرسال</button>` : ''}
                ${d.qrUrl ? `<a class="btn xs" href="${esc(d.qrUrl)}" target="_blank" rel="noopener">QR</a>` : ''}
              </div></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table></div>` : `<div class="card empty"><b>لا توجد مستندات مطابقة</b><p class="small muted">${allDocs.length ? 'جرّب تغيير البحث أو عامل التصفية.' : 'أنشئ أول فاتورة من الكاشير لتظهر هنا جاهزة للتحقق والتصدير الضريبي.'}</p></div>`}
    </div>`;

    const configSection = () => `<form class="card stack" id="etaCfgForm" style="gap:12px;max-width:820px">
      <div class="row wrap" style="justify-content:space-between;align-items:center">
        <div>
          <h2 style="margin:0">إعداد الربط المباشر مع مصلحة الضرائب المصرية</h2>
          <p class="small muted" style="margin:2px 0 0">جميع المفاتيح السرية تُحفظ مشفّرة بخوارزمية AES-256-GCM داخل الخزنة ولا تظهر كاملة مرة أخرى.</p>
        </div>
        <div class="row wrap" style="gap:6px">
          <button class="btn sm" type="button" id="etaTestSignerBtn">اختبار وكيل التوقيع</button>
          <button class="btn sm soft" type="button" id="etaTestConnBtn">اختبار الاتصال</button>
        </div>
      </div>
      <div class="notice warn small">
        <b>تنبيه مهم قبل الإنتاج:</b> التوقيع الإلكتروني الفعلي بشريحة <b>USB Token</b> يتطلب تشغيل برنامج توقيع محلي خارجي (PKCS#11) أو خادم <b>Cloud HSM</b> منفصل (غير مدمجين في المشروع). يجب اختبار الرابط على بيئة الضرائب التجريبية (Sandbox) أولًا قبل الالتزام به لأي عميل.
      </div>
      <div id="etaTestOut" class="small"></div>
      <div class="grid2" style="gap:10px">
        <label class="field">البيئة التشغيلية
          <select name="environment">
            <option value="preprod"${cfg.environment !== 'production' ? ' selected' : ''}>الاختبار التجريبي (Pre-Prod / Sandbox)</option>
            <option value="production"${cfg.environment === 'production' ? ' selected' : ''}>الإنتاج الفعلي (Production)</option>
          </select>
        </label>
        <label class="field">وضع التوقيع والإرسال
          <select name="signerMode">
            <option value="auto"${(!cfg.signerPref || cfg.signerPref === 'auto') ? ' selected' : ''}>تلقائي حسب الإعدادات</option>
            <option value="manual-review"${cfg.signerPref === 'manual-review' ? ' selected' : ''}>مراجعة يدوية ثم إرسال (Sandbox)</option>
            <option value="external-signer-http"${cfg.signerPref === 'external-signer-http' ? ' selected' : ''}>USB Token محلي (PKCS#11 CAdES-BES)</option>
            <option value="cloud-hsm"${cfg.signerPref === 'cloud-hsm' ? ' selected' : ''}>ختم إلكتروني سحابي (Cloud HSM)</option>
          </select>
        </label>
        <label class="field">Client ID ${cfg.masked?.clientId ? `<span class="xs muted">(محفوظ: ${esc(cfg.masked.clientId)})</span>` : ''}
          <input name="clientId" class="ltr mono" value="" placeholder="${cfg.masked?.clientId ? 'اتركه فارغًا للإبقاء على المحفوظ' : 'أدخل Client ID'}">
        </label>
        <label class="field">Client Secret ${cfg.masked?.clientSecret ? `<span class="xs muted">(محفوظ: ${esc(cfg.masked.clientSecret)})</span>` : ''}
          <input name="clientSecret" type="password" class="ltr mono" autocomplete="new-password" placeholder="${cfg.masked?.clientSecret ? 'اتركه فارغًا للإبقاء على المحفوظ' : 'أدخل Client Secret'}">
        </label>
        <label class="field">رقم التسلسل لجهاز الكاشير (POS Serial)
          <input name="posSerial" class="ltr mono" value="${esc(cfg.posSerial || '')}" placeholder="مثال: POS-001">
        </label>
        <label class="field">POS Pre-shared Key ${cfg.masked?.posPresharedKey ? `<span class="xs muted">(محفوظ: ${esc(cfg.masked.posPresharedKey)})</span>` : ''}
          <input name="posPresharedKey" type="password" class="ltr mono" autocomplete="new-password" placeholder="${cfg.masked?.posPresharedKey ? 'اتركه فارغًا للإبقاء' : 'مفتاح الإيصال الإلكتروني'}">
        </label>
        <label class="field">رابط أداة USB Token المحلية (العنوان الأساسي)
          <input name="signerUrl" class="ltr mono" value="${esc(cfg.signerUrl || '')}" placeholder="http://127.0.0.1:8765">
        </label>
        <label class="field">رابط Cloud HSM (HTTPS — العنوان الأساسي)
          <input name="cloudHsmUrl" class="ltr mono" value="${esc(cfg.cloudHsmUrl || '')}" placeholder="https://hsm.example.com">
        </label>
        <label class="field">Cloud HSM Token ${cfg.masked?.cloudHsmToken ? `<span class="xs muted">(محفوظ: ${esc(cfg.masked.cloudHsmToken)})</span>` : ''}
          <input name="cloudHsmToken" type="password" class="ltr mono" autocomplete="new-password" placeholder="رمز مصادقة الختم السحابي">
        </label>
        <label class="field">كود النشاط الضريبي (Activity Code)
          <input name="activityCode" class="ltr mono" value="${esc(cfg.activityCode || '')}" placeholder="مثال: 4711">
        </label>
      </div>
      <label class="row small" style="gap:8px;cursor:pointer">
        <input type="checkbox" name="autoSubmit"${cfg.autoSubmit ? ' checked' : ''}>
        <span><b>تفعيل الإرسال التلقائي في الخلفية</b> — كل فاتورة أو مرتجع يُضاف تلقائيًا للطابور ويُرسل ويعاد تجربته عند انقطاع الشبكة</span>
      </label>
      <div class="row wrap" style="gap:8px">
        <button class="btn primary sm" type="submit">حفظ الإعدادات المشفرة</button>
        <button class="btn sm" type="button" id="etaProcessNowBtn">معالجة الطابور الآن</button>
      </div>
    </form>`;

    const recSection = () => `<section class="card stack" style="gap:12px">
      <div class="row wrap" style="justify-content:space-between;align-items:center">
        <div>
          <h2 style="margin:0">تقرير المطابقة الضريبية (${etaFormat === 'ereceipt' ? 'الإيصال v1.2' : 'الفاتورة v1.0'})</h2>
          <p class="small muted" style="margin:2px 0 0">مقارنة مبيعات الدفاتر بالمستندات المقبولة والمعلقة والمرفوضة لدى مصلحة الضرائب.</p>
        </div>
        <a class="btn sm primary" href="/api/eta/reconciliation?format=${encodeURIComponent(etaFormat)}&export=csv" download>تصدير CSV للمحاسب</a>
      </div>
      <div class="grid4">
        <div class="kpi"><span class="lbl2">مبيعات النظام</span><span class="val num">${money(rec.dukkanSalesTotal || 0)}</span><span class="sub">ضريبة: ${money(rec.dukkanTaxTotal || 0)}</span></div>
        <div class="kpi good"><span class="lbl2">مقبول / مُرسَل</span><span class="val num">${num((rec.etaAcceptedCount || 0) + (rec.etaSubmittedCount || 0))}</span><span class="sub">${money((rec.etaAcceptedTotal || 0) + (rec.etaSubmittedTotal || 0))}</span></div>
        <div class="kpi warn"><span class="lbl2">قيد الانتظار</span><span class="val num">${num(rec.etaPendingCount || 0)}</span><span class="sub">${money(rec.etaPendingTotal || 0)}</span></div>
        <div class="kpi ${(rec.etaRejectedCount || 0) ? 'bad' : 'good'}"><span class="lbl2">مرفوض / يحتاج مراجعة</span><span class="val num">${num(rec.etaRejectedCount || 0)}</span><span class="sub">فرق: ${money(rec.differenceTotal || 0)}</span></div>
      </div>
    </section>`;

    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div>
          <h1>مركز الفاتورة والإيصال الإلكتروني (ETA)</h1>
          <p class="muted small" style="margin:0">ربط رسمي v1.0 وv1.2 · خزنة مشفّرة AES-256-GCM · توقيع USB Token / Cloud HSM · إرسال تلقائي ومطابقة ضريبية.</p>
        </div>
        <div class="row wrap">
          <a class="btn sm" href="/api/eta/export?format=${encodeURIComponent(etaFormat)}" download>تصدير JSON (${etaFormat === 'ereceipt' ? 'v1.2' : 'v1.0'})</a>
          <button class="btn sm soft" id="eta-queue-all" type="button"${validSelectable.length ? '' : ' disabled'}>تجهيز الصالحة (${num(validSelectable.length)})</button>
          <button class="btn sm primary" id="eta-submit-sb" type="button"${counts.queued ? '' : ' disabled'}>إرسال الآن (${num(counts.queued || 0)})</button>
        </div>
      </div>

      <div class="notice ${env.credentialsConfigured ? 'good' : 'warn'} small">
        <b>البيئة:</b> ${env.environment === 'production' ? 'الإنتاج (Production)' : 'الاختبار التجريبي (Pre-Prod)'}
        · <b>التوقيع:</b> ${esc(env.signer.label)}
        · <b>الإرسال التلقائي:</b> ${cfg.autoSubmit ? 'مفعّل' : 'يدوي'}
      </div>

      <div class="grid4">
        <div class="kpi ${ready.ready ? 'good' : 'warn'}">
          <span class="lbl2">جاهزية بيانات المنشأة</span>
          <span class="val num">${doneChecks} / ${ready.checks.length}</span>
          <span class="sub">${ready.ready ? 'مكتملة للربط' : 'أكمل الإعدادات الناقصة'}</span>
        </div>
        <div class="kpi accent">
          <span class="lbl2">فواتير قابلة للإرسال</span>
          <span class="val num">${num(counts.totalSales || 0)}</span>
          <span class="sub">غير مرتجعة</span>
        </div>
        <div class="kpi">
          <span class="lbl2">في قائمة الإرسال</span>
          <span class="val num">${num(counts.queued || 0)}</span>
          <span class="sub">مُرسَل: ${num(counts.submitted || 0)}</span>
        </div>
        <div class="kpi ${status.missingProductCodes ? 'warn' : 'good'}">
          <span class="lbl2">أصناف بدون كود GS1/EGS</span>
          <span class="val num">${num(status.missingProductCodes || 0)}</span>
          <span class="sub">يمكن تعديلها من المنتجات</span>
        </div>
      </div>

      <div class="tabs" role="tablist">
        <button role="tab" data-etab="docs" aria-selected="${etaTab === 'docs'}">المستندات والطابور</button>
        <button role="tab" data-etab="config" aria-selected="${etaTab === 'config'}">إعداد الربط والخزنة المشفرة</button>
        <button role="tab" data-etab="reconcile" aria-selected="${etaTab === 'reconcile'}">تقرير المطابقة الضريبية</button>
        <button role="tab" data-etab="enterprise" aria-selected="${etaTab === 'enterprise'}">المؤسسات والـ API</button>
      </div>

      ${etaTab === 'docs' ? `${ready.checks.length ? `<section class="card stack">
        <div class="row wrap"><h2 style="margin:0">قائمة جاهزية التاجر</h2><span class="spacer"></span><a class="btn sm" href="#settings">تعديل البيانات الضريبية</a></div>
        <div class="grid3" style="gap:8px">${ready.checks.map((c) => `<div class="row small" style="padding:8px 10px;border:1px solid ${c.ok ? 'var(--accent)' : 'var(--line)'};border-radius:10px;background:var(--bg)"><b style="color:${c.ok ? 'var(--good)' : 'var(--bad)'}">${c.ok ? '✓' : '×'}</b><span class="grow">${esc(c.label)}</span></div>`).join('')}</div>
      </section>` : ''}${docsSection()}` : ''}
      ${etaTab === 'config' ? configSection() : ''}
      ${etaTab === 'reconcile' ? recSection() : ''}
      ${etaTab === 'enterprise' ? '<div id="ent-ops-mount"></div>' : ''}
    </div>`;

    $$('[data-etab]', main).forEach((b) => (b.onclick = () => { etaTab = b.dataset.etab; P.eta(main); }));
    $$('[data-efmt]', main).forEach((b) => (b.onclick = () => { etaFormat = b.dataset.efmt; P.eta(main); }));
    const stEl = $('#eta-st', main);
    if (stEl) stEl.onchange = (e) => { etaFilter = e.target.value; P.eta(main); };
    let tmr = null;
    const qEl = $('#eta-q', main);
    if (qEl) qEl.oninput = (e) => { etaQuery = e.target.value; clearTimeout(tmr); tmr = setTimeout(() => P.eta(main), 220); };

    if (etaTab === 'enterprise') {
      P.renderEnterpriseOps?.($('#ent-ops-mount', main));
    }

    const cfgForm = $('#etaCfgForm', main);
    if (cfgForm) {
      cfgForm.onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(cfgForm);
        const body = {
          environment: fd.get('environment') === 'production' ? 'production' : 'sandbox',
          signerMode: fd.get('signerMode'),
          clientId: fd.get('clientId') || undefined,
          clientSecret: fd.get('clientSecret') || undefined,
          posSerial: fd.get('posSerial'),
          posPresharedKey: fd.get('posPresharedKey') || undefined,
          signerUrl: fd.get('signerUrl'),
          cloudHsmUrl: fd.get('cloudHsmUrl'),
          cloudHsmToken: fd.get('cloudHsmToken') || undefined,
          autoSubmit: Boolean(cfgForm.elements.autoSubmit.checked),
        };
        try {
          await api('/api/eta/config', { method: 'PUT', body });
          toast('تم حفظ إعدادات الضرائب مشفّرة بنجاح ✓');
          P.eta(main);
        } catch (e) { toast(err(e)); }
      };
    }

    const testSignerBtn = $('#etaTestSignerBtn', main);
    if (testSignerBtn) {
      testSignerBtn.onclick = async () => {
        const out = $('#etaTestOut', main);
        testSignerBtn.disabled = true;
        if (out) out.innerHTML = '<span class="muted">جاري فحص وكيل التوقيع الخارجي (GET /health)...</span>';
        try {
          const r = await api('/api/eta/test-signer', { method: 'POST', body: {} });
          const contractText = r.contract
            ? `<div class="xs muted ltr mono" style="margin-top:4px">${esc(r.contract.healthEndpoint)} · ${esc(r.contract.signEndpoint)} (${esc(r.contract.payloadFormat)})</div>`
            : '';
          if (out) {
            out.innerHTML = `<div class="notice ${r.ok ? 'good' : 'bad'} small">${esc(r.message || 'تعذر التحقق من وكيل التوقيع')}${contractText}</div>`;
          }
        } catch (e) {
          if (out) out.innerHTML = `<div class="notice bad small">${esc(err(e))}</div>`;
        } finally {
          testSignerBtn.disabled = false;
        }
      };
    }

    const testConnBtn = $('#etaTestConnBtn', main);
    if (testConnBtn) {
      testConnBtn.onclick = async () => {
        const out = $('#etaTestOut', main);
        testConnBtn.disabled = true;
        if (out) out.innerHTML = '<span class="muted">جاري اختبار الاتصال بمصلحة الضرائب...</span>';
        try {
          const r = await api('/api/eta/test-connection', { method: 'POST', body: {} });
          if (out) out.innerHTML = `<div class="notice ${r.ok ? 'good' : 'bad'} small">${esc(r.message || (r.ok ? 'الاتصال ناجح' : 'فشل الاتصال'))}</div>`;
        } catch (e) {
          if (out) out.innerHTML = `<div class="notice bad small">${esc(err(e))}</div>`;
        } finally {
          testConnBtn.disabled = false;
        }
      };
    }

    const procBtn = $('#etaProcessNowBtn', main);
    if (procBtn) {
      procBtn.onclick = async () => {
        procBtn.disabled = true;
        try {
          const r = await api('/api/eta/process-queue', { method: 'POST', body: {} });
          toast(`تمت معالجة الطابور: أُرسل ${r.submitted || 0} · فشل ${r.failed || 0}`);
          P.eta(main);
        } catch (e) { toast(err(e)); procBtn.disabled = false; }
      };
    }

    const showValidator = async (saleId) => {
      try {
        const res = await api('/api/eta/validate', { method: 'POST', body: { saleId, format: etaFormat } });
        const d = dialog(`<div class="stack">
          <div class="row"><h2 style="margin:0">مدقق ETA — فاتورة #${esc(res.saleNo)}</h2><span class="spacer"></span><span class="status-txt ${res.valid ? 'good' : 'bad'}">${res.valid ? 'جاهزة هيكليًا' : 'تحتاج تعديل'}</span></div>
          ${res.issues.length ? `<div class="stack" style="gap:6px">${res.issues.map((i) => `<div class="notice ${i.level === 'error' ? 'bad' : 'warn'} small"><b>${i.level === 'error' ? 'خطأ' : 'تنبيه'}:</b> ${esc(i.message)}</div>`).join('')}</div>` : '<div class="notice good small">المستند متوافق مع جميع حقول التحقق الأساسية ولا يحتوي على أخطاء أو تنبيهات.</div>'}
          <details>
            <summary class="small" style="cursor:pointer;font-weight:600">معاينة حمولة JSON (${etaFormat === 'ereceipt' ? 'e-Receipt v1.2' : 'e-Invoice v1.0'})</summary>
            <pre class="ltr mono xs" style="max-height:280px;overflow:auto;padding:10px;border:1px solid var(--line);border-radius:10px;background:var(--bg);margin:8px 0 0">${esc(JSON.stringify(res.preview, null, 2))}</pre>
          </details>
          <div class="row"><button class="btn" type="button" id="cp-eta-json">نسخ JSON</button><span class="spacer"></span><button class="btn" type="button" data-close>إغلاق</button></div>
        </div>`, true);
        $('#cp-eta-json', d).onclick = () => {
          navigator.clipboard?.writeText(JSON.stringify(res.preview, null, 2)).then(() => toast('تم نسخ ملف JSON')).catch(() => toast('تعذر النسخ التلقائي'));
        };
      } catch (x) { toast(err(x)); }
    };

    $$('[data-eval]', main).forEach((b) => (b.onclick = () => showValidator(b.dataset.eval)));

    const queueIds = async (ids) => {
      try {
        const r = await api('/api/eta/queue', { method: 'POST', body: { saleIds: ids, format: etaFormat } });
        toast(`تم تجهيز ${r.queued} مستند${r.rejected?.length ? ` · رُفض ${r.rejected.length}` : ''}`);
        P.eta(main);
      } catch (x) { toast(err(x)); }
    };

    $$('[data-equeue]', main).forEach((b) => (b.onclick = () => queueIds([b.dataset.equeue])));
    $$('[data-eresub]', main).forEach((b) => (b.onclick = async () => {
      try {
        await api(`/api/eta/resubmit/${encodeURIComponent(b.dataset.eresub)}`, { method: 'POST', body: { format: etaFormat } });
        toast('أُعيد إدراج المستند في الطابور مع ربط المرجع القديم ✓');
        P.eta(main);
      } catch (x) { toast(err(x)); }
    }));
    const qAll = $('#eta-queue-all', main);
    if (qAll) qAll.onclick = () => queueIds(validSelectable.map((d) => d.saleId));

    const sbBtn = $('#eta-submit-sb', main);
    if (sbBtn) {
      sbBtn.onclick = async () => {
        sbBtn.disabled = true;
        try {
          const r = await api('/api/eta/submit-sandbox', { method: 'POST', body: { format: etaFormat } });
          toast(`تم إرسال ${r.submitted} مستند بنجاح (${r.submissionId || 'Sandbox'})`);
          P.eta(main);
        } catch (x) {
          toast(err(x));
          P.eta(main);
        }
      };
    }
  };

  // ------------------------------------------------------------------ Hardware Test Studio (#hardware)
  let scanLog = [];
  let serialPort = null;
  let serialActive = false;

  function beepTone(ok = true) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = ok ? 1080 : 320;
      gain.gain.value = 0.08;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      setTimeout(() => { osc.stop(); ctx.close(); }, 95);
    } catch { /* ignore */ }
  }

  P.hardware = async function (main) {
    const cfgRes = await api('/api/hardware/config').catch(() => ({
      scaleBarcode: { enabled: true, prefixes: ['20', '21', '22', '23'], mode: 'weight', codeLength: 5, valueLength: 5, weightDivisor: 1000, priceDivisor: 100 },
      printerMode: 'thermal',
    }));
    const sb = cfgRes.scaleBarcode || {};
    const printerMode = cfgRes.printerMode || 'thermal';
    const hasSerial = 'serial' in navigator;

    const renderLog = () => {
      const box = $('#hw-scan-log', main);
      if (!box) return;
      box.innerHTML = scanLog.length
        ? `<div class="table-wrap" style="border:0;box-shadow:none"><table><thead><tr><th>الكود</th><th>متوسط الفاصل (ms)</th><th>التصنيف</th><th>الوقت</th></tr></thead><tbody>
            ${scanLog.slice(0, 12).map((l) => `<tr><td class="mono">${esc(l.code)}</td><td class="num">${l.avgMs != null ? `${l.avgMs} ms` : '—'}</td><td><span class="pill ${l.isScanner ? 'good' : 'info'}">${l.isScanner ? 'قارئ باركود سريع' : 'إدخال يدوي'}</span></td><td class="small muted">${esc(l.at)}</td></tr>`).join('')}
          </tbody></table></div>`
        : '<p class="small muted" style="margin:0">امسح أي باركود داخل الحقل أعلاه لتسجيل سرعة القراءة والتأكد من جاهزية القارئ.</p>';
    };

    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div>
          <h1>استوديو اختبار الطابعات والميزان والباركود</h1>
          <p class="muted small" style="margin:0">تحقق ميداني قبل تشغيل المحل: سرعة قارئ الباركود، تحليل باركود الميزان (EAN-13)، ومعايرة طباعة الفواتير.</p>
        </div>
      </div>

      <div class="grid2">
        <section class="card stack">
          <div class="row wrap">
            <h2 style="margin:0">1. اختبار قارئ الباركود (USB / HID)</h2>
            <span class="spacer"></span>
            <button class="btn xs" type="button" id="hw-clear-log">مسح السجل</button>
          </div>
          <p class="small muted" style="margin:0">ضع المؤشر في الحقل ثم امسح أي باركود. يقيس النظام زمن وصول الأحرف للتمييز بين القارئ الآلي والكتابة اليدوية.</p>
          <form id="hw-scan-form" class="row">
            <input id="hw-scan-input" class="ltr mono" placeholder="امسح الباركود هنا ثم Enter..." autocomplete="off" style="flex:1">
            <button class="btn primary sm" type="submit">تسجيل</button>
          </form>
          <div id="hw-scan-log"></div>
        </section>

        <section class="card stack">
          <div class="row wrap">
            <h2 style="margin:0">2. معايرة واختبار الطابعات</h2>
            <span class="spacer"></span>
            <span class="pill info">${printerMode === 'a4' ? 'A4' : printerMode === 'thermal58' ? '58mm' : '80mm'}</span>
          </div>
          <div class="grid3" style="gap:8px">
            <button class="btn sm ${printerMode === 'thermal' ? 'primary' : ''}" type="button" data-pmode="thermal">حرارية 80mm</button>
            <button class="btn sm ${printerMode === 'thermal58' ? 'primary' : ''}" type="button" data-pmode="thermal58">حرارية 58mm</button>
            <button class="btn sm ${printerMode === 'a4' ? 'primary' : ''}" type="button" data-pmode="a4">ورق A4</button>
          </div>
          <div class="card flat stack" style="gap:6px;padding:12px;text-align:center">
            <b style="font-size:14px">${esc(DK.B?.businessName || 'دكان ERP')} — إيصال اختبار</b>
            <div class="xs muted">معاينة المحاذاة العربية والأرقام والباركود (${printerMode === 'a4' ? '190mm' : printerMode === 'thermal58' ? '48mm' : '72mm'})</div>
            <hr style="border:0;border-top:1px dashed var(--line-strong);margin:2px 0">
            <div class="row small"><span class="grow">صنف تجريبي × 1.250 كجم</span><b class="num">125.50</b></div>
            <div class="row small"><span class="grow">ضريبة 14%</span><b class="num">15.41</b></div>
            <img src="/api/barcode.svg?code=TEST-DUKKAN" alt="باركود اختبار" style="height:40px;margin:4px auto 0;max-width:100%">
          </div>
          <div class="row wrap">
            <button class="btn primary" type="button" id="hw-print-test">${icon('print')} طباعة صفحة اختبار</button>
            <button class="btn sm soft" type="button" id="hw-escpos-btn">توليد ملف ESC/POS + درج الكاش</button>
            <button class="btn sm" type="button" id="hw-beep-test">اختبار صوت النجاح</button>
          </div>
        </section>
      </div>

      <section class="card stack">
        <div class="row wrap">
          <div>
            <h2 style="margin:0">3. الميزان الرقمي ومحلل باركود الوزن (EAN-13)</h2>
            <p class="small muted" style="margin:2px 0 0">اضبط تنسيق ملصق الميزان واختبر فك الكود (الوزن بالجرام ← كجم أو السعر بالقرش ← جنيه) مباشرة.</p>
          </div>
          <span class="spacer"></span>
          ${hasSerial ? `<button class="btn sm soft" type="button" id="hw-serial-btn">${serialActive ? 'قطع اتصال الميزان' : 'قراءة مباشرة عبر USB/Serial'}</button>` : '<span class="pill off">Web Serial غير مدعوم بهذا المتصفح</span>'}
        </div>
        ${hasSerial ? `<div class="notice small" id="hw-serial-out" style="display:${serialActive ? 'block' : 'none'}">بانتظار قراءة الوزن من الميزان…</div>` : `<div class="notice small">للقراءة المباشرة من منفذ COM/USB استخدم متصفح Chrome أو Edge على الكمبيوتر. أما تحليل ملصق باركود الميزان (EAN-13) فيعمل على جميع المتصفحات والأجهزة.</div>`}

        <div class="grid2" style="gap:16px">
          <div class="stack">
            <label class="field">اختبار باركود ميزان (13 رقمًا)
              <div class="row">
                <input id="hw-scale-code" class="ltr mono" value="2000105012508" placeholder="2000105012508" style="flex:1">
                <button class="btn primary sm" type="button" id="hw-parse-btn">تحليل الكود</button>
              </div>
            </label>
            <div class="row wrap" style="gap:6px">
              <button class="btn xs" type="button" data-sample="2000105012508">عينة وزن: 1.250 كجم</button>
              <button class="btn xs" type="button" data-sample="2100042005003">عينة 0.500 كجم</button>
              <button class="btn xs" type="button" data-sample="2200105085000">عينة 85.00 ج (لوضع السعر)</button>
            </div>
            <div id="hw-parse-out" class="small muted">اضغط «تحليل الكود» لعرض تفاصيل الكود والصنف المطابق.</div>
          </div>

          <form id="hw-cfg-form" class="stack" style="gap:10px">
            <div class="grid2">
              <label class="field">البادئات المسموحة (مفصولة بفاصلة)<input name="prefixes" class="ltr mono" value="${esc((sb.prefixes || ['20', '21', '22', '23']).join(','))}"></label>
              <label class="field">وضع القيمة<select name="mode"><option value="weight"${sb.mode !== 'price' ? ' selected' : ''}>الوزن (جرام ← كجم)</option><option value="price"${sb.mode === 'price' ? ' selected' : ''}>السعر (قرش ← جنيه)</option></select></label>
            </div>
            <div class="grid3">
              <label class="field">طول كود الصنف<input name="codeLength" type="number" min="3" max="7" value="${esc(sb.codeLength || 5)}"></label>
              <label class="field">طول القيمة<input name="valueLength" type="number" min="3" max="7" value="${esc(sb.valueLength || 5)}"></label>
              <label class="field">معامل القسمة<input name="divisor" type="number" min="1" value="${esc(sb.mode === 'price' ? (sb.priceDivisor || 100) : (sb.weightDivisor || 1000))}"></label>
            </div>
            <div class="row">
              <button class="btn sm soft" type="submit">حفظ إعدادات الميزان</button>
            </div>
          </form>
        </div>
      </section>
    </div>`;

    renderLog();

    // Scanner keystroke speed probe
    const scanInput = $('#hw-scan-input', main);
    let keyTimes = [];
    scanInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') return;
      if (e.key.length === 1) keyTimes.push(performance.now());
    });
    $('#hw-scan-form', main).onsubmit = (e) => {
      e.preventDefault();
      const code = scanInput.value.trim();
      if (!code) return;
      let avgMs = null;
      if (keyTimes.length >= 2) {
        let sum = 0;
        for (let i = 1; i < keyTimes.length; i++) sum += keyTimes[i] - keyTimes[i - 1];
        avgMs = Math.round(sum / (keyTimes.length - 1));
      }
      const isScanner = avgMs != null && avgMs <= 45;
      scanLog.unshift({ code, avgMs, isScanner, at: new Date().toLocaleTimeString('ar-EG-u-nu-latn') });
      if (scanLog.length > 50) scanLog.length = 50;
      keyTimes = [];
      scanInput.value = '';
      beepTone(true);
      renderLog();
    };
    $('#hw-clear-log', main).onclick = () => { scanLog = []; renderLog(); };
    $('#hw-beep-test', main).onclick = () => beepTone(true);

    // Printer calibration & test print
    $$('[data-pmode]', main).forEach((b) => (b.onclick = async () => {
      const mode = b.dataset.pmode;
      try {
        await api('/api/hardware/config', { method: 'PUT', body: { printerMode: mode } });
        toast('تم حفظ وضع الطابعة المفضل');
        P.hardware(main);
      } catch (x) { toast(err(x)); }
    }));

    $('#hw-print-test', main).onclick = () => {
      const html = `<div style="text-align:center">
        <b style="font-size:15px">${esc(DK.B?.businessName || 'دكان ERP')}</b>
        <div>صفحة اختبار ومعايرة الطابعة (${printerMode === 'a4' ? 'A4' : printerMode === 'thermal58' ? '58mm' : '80mm'})</div>
        <div style="font-size:10px">${new Date().toLocaleString('ar-EG-u-nu-latn')}</div>
        <hr>
        <div class="r"><span>صنف تجريبي × 1.250 كجم</span><span>125.50</span></div>
        <div class="r"><span>خصم</span><span>−10.00</span></div>
        <div class="r"><span>ضريبة 14%</span><span>14.18</span></div>
        <hr>
        <div class="r"><b>الإجمالي</b><b>115.50</b></div>
        <div style="margin-top:8px"><img src="/api/barcode.svg?code=TEST-DUKKAN" style="height:44px;max-width:100%"></div>
      </div>`;
      printHtml(html, printerMode);
    };
    $('#hw-escpos-btn', main).onclick = async () => {
      try {
        const res = await api('/api/hardware/escpos-test', {
          method: 'POST',
          body: { printerMode: printerMode === 'thermal58' ? 'thermal58' : 'thermal', openDrawer: true },
        });
        const bin = Uint8Array.from(atob(res.base64), (c) => c.charCodeAt(0));
        const blob = new Blob([bin], { type: 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = res.filename || 'dukkan-escpos-test.bin';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast(`تم توليد ملف ESC/POS (${res.bytes} بايت مع أمر القص وفتح الدرج)`);
      } catch (x) { toast(err(x)); }
    };

    // Scale barcode tester
    const runParse = async () => {
      const code = $('#hw-scale-code', main).value.trim();
      const out = $('#hw-parse-out', main);
      out.textContent = 'جاري التحليل…';
      try {
        const res = await api('/api/hardware/parse-barcode', { method: 'POST', body: { code } });
        const pr = res.parsed;
        if (!pr.matched) {
          out.innerHTML = `<div class="notice warn small">لم يطابق باركود ميزان (${esc(pr.reason || 'صيغة غير مطابقة')}). تأكد من أن الكود مكون من 13 رقمًا ويبدأ بإحدى البادئات المسموحة.</div>`;
          return;
        }
        const valText = pr.mode === 'price' ? `${num(pr.price)} ${esc(DK.B?.currency || 'جنيه')}` : `${pr.weightKg.toFixed(3)} كجم`;
        out.innerHTML = `<div class="notice ${pr.checksumValid ? 'good' : 'warn'} small">
          <b>تم فك باركود الميزان بنجاح</b><br>
          البادئة: <span class="mono">${esc(pr.prefix)}</span> · كود الصنف: <b class="mono">${esc(pr.itemCode)}</b> · القيمة: <b>${valText}</b><br>
          فحص خانة التحقق (EAN-13 Checksum): <b>${pr.checksumValid ? 'صحيح ✓' : 'غير مطابق (تحقق من إعدادات الميزان)'}</b><br>
          ${res.matchedProduct ? `الصنف المطابق في المتجر: <b>${esc(res.matchedProduct.name)}</b> (${money(res.matchedProduct.price)})` : 'لا يوجد صنف مطابق لهذا الكود حاليًا (أضف الكود في حقل SKU أو الباركود للمنتج).'}
        </div>`;
        beepTone(pr.checksumValid);
      } catch (x) {
        out.innerHTML = `<div class="notice bad small">${esc(err(x))}</div>`;
      }
    };
    $('#hw-parse-btn', main).onclick = runParse;
    $$('[data-sample]', main).forEach((b) => (b.onclick = () => {
      $('#hw-scale-code', main).value = b.dataset.sample;
      runParse();
    }));

    const cfgForm = $('#hw-cfg-form', main);
    cfgForm.mode.onchange = () => {
      cfgForm.divisor.value = cfgForm.mode.value === 'price' ? 100 : 1000;
    };
    cfgForm.onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      const mode = f.mode.value === 'price' ? 'price' : 'weight';
      const divisor = Number(f.divisor.value) || (mode === 'price' ? 100 : 1000);
      try {
        await api('/api/hardware/config', {
          method: 'PUT',
          body: {
            scaleBarcode: {
              enabled: true,
              prefixes: f.prefixes.value,
              mode,
              codeLength: Number(f.codeLength.value) || 5,
              valueLength: Number(f.valueLength.value) || 5,
              weightDivisor: mode === 'weight' ? divisor : sb.weightDivisor || 1000,
              priceDivisor: mode === 'price' ? divisor : sb.priceDivisor || 100,
            },
          },
        });
        toast('تم حفظ إعدادات باركود الميزان ✓');
        P.hardware(main);
      } catch (x) { toast(err(x)); }
    };

    // Optional Web Serial reader
    const sBtn = $('#hw-serial-btn', main);
    if (sBtn) {
      sBtn.onclick = async () => {
        const sOut = $('#hw-serial-out', main);
        if (serialActive && serialPort) {
          serialActive = false;
          try { await serialPort.close(); } catch { /* ignore */ }
          serialPort = null;
          sBtn.textContent = 'قراءة مباشرة عبر USB/Serial';
          if (sOut) sOut.style.display = 'none';
          return;
        }
        try {
          serialPort = await navigator.serial.requestPort();
          await serialPort.open({ baudRate: 9600 });
          serialActive = true;
          sBtn.textContent = 'قطع اتصال الميزان';
          if (sOut) { sOut.style.display = 'block'; sOut.textContent = 'متصل بالميزان (9600 baud) — بانتظار البيانات…'; }
          const decoder = new TextDecoder();
          const reader = serialPort.readable.getReader();
          while (serialActive) {
            const { value, done } = await reader.read();
            if (done) break;
            const txt = decoder.decode(value).trim();
            if (txt && sOut) sOut.textContent = `آخر قراءة من الميزان: ${txt}`;
          }
          reader.releaseLock();
        } catch (x) {
          serialActive = false;
          toast(err(x));
        }
      };
    }

    if (matchMedia('(min-width: 901px)').matches) scanInput.focus();
  };
})();
