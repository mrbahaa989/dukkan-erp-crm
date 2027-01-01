/* دكان ERP — Phase 3 Growth Suite UI:
 * - #receipts : مصمم الفواتير والإيصالات الحي (80mm / 58mm / A4)
 * - #expiry   : منبّه تواريخ الصلاحية وخصم التصفية الذكي
 * - #flyer    : مصمم بوستر العروض وبطاقة QR للمتجر (طباعة + PNG)
 * - #dispatch : مناطق التوصيل والطيارين ولوحة توزيع الطلبات وعهدة الكاش
 * + Shared client-side image compression helper (DKP.uploadCompressedImage)
 */
(function () {
  'use strict';
  const DK = window.DK;
  const { api, $, $$, esc, num, toast, dialog } = DK;
  const P = (window.DKP = window.DKP || {});
  const cur = () => esc(DK.B?.currency || 'جنيه');
  const err = (e) => (e && e.message) || 'حدث خطأ غير متوقع';

  /** Compress an image File client-side to WebP/JPEG ≤ 250KB and upload to /api/media/upload. */
  P.uploadCompressedImage = async function (file, { maxDim = 640, quality = 0.82 } = {}) {
    if (!file || !file.type.startsWith('image/')) {
      throw new Error('اختر ملف صورة صالح (JPG / PNG / WebP)');
    }
    const bitmap = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('تعذر قراءة الصورة'));
        img.src = String(reader.result || '');
      };
      reader.onerror = () => reject(new Error('تعذر فتح الملف'));
      reader.readAsDataURL(file);
    });
    const ratio = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * ratio));
    const h = Math.max(1, Math.round(bitmap.height * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, w, h);

    let dataUrl = canvas.toDataURL('image/webp', quality);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }
    // Retry at lower quality if still > 320KB decoded (~430KB base64)
    if (dataUrl.length > 420000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.65);
    }
    const res = await api('/api/media/upload', { method: 'POST', body: { dataUrl } });
    return res.url;
  };

  // =========================================================================
  // 1. Live Invoice & Receipt Designer (#receipts)
  // =========================================================================
  P.receipts = async function (main) {
    const res = await api('/api/receipt-template');
    const state = {
      template: { ...res.template },
      brandColor: res.brand.brandColor || '#059669',
      brandLogo: res.brand.brandLogo || '',
      footer: res.brand.footer || '',
      businessName: res.brand.businessName || 'دكان',
      phone: res.brand.phone || '',
      address: res.brand.address || '',
      taxId: res.brand.taxId || '',
      currency: res.brand.currency || 'جنيه',
    };
    const isOwner = DK.owner();
    const ro = isOwner ? '' : 'disabled';

    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div>
          <h1>مصمم الفواتير والإيصالات الحي</h1>
          <p class="muted small" style="margin:0">خصّص شكل الإيصال الحراري (80مم / 58مم) وA4 والإيصال الرقمي بالشعار وسياسة الاسترجاع وبيانات إنستاباي.</p>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <button class="btn" type="button" id="rc-print-test">طباعة تجريبية</button>
          ${isOwner ? '<button class="btn primary" type="button" id="rc-save">حفظ التصميم</button>' : ''}
        </div>
      </div>

      <div class="grid2" style="align-items:start;gap:16px">
        <div class="card stack" style="gap:12px">
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <span class="small muted">مقاس المعاينة:</span>
            <button class="btn sm" type="button" data-mode="80">حراري 80مم</button>
            <button class="btn sm" type="button" data-mode="58">حراري 58مم</button>
            <button class="btn sm" type="button" data-mode="a4">فاتورة A4</button>
          </div>

          <div class="grid2" style="gap:10px">
            <label class="field">لون الهوية
              <input type="color" id="rc-color" value="${esc(state.brandColor)}" ${ro} style="height:44px;padding:4px">
            </label>
            <label class="field">شعار المحل
              <div class="row" style="gap:6px">
                <label class="btn sm" style="flex:1;justify-content:center;cursor:pointer">رفع شعار مضغوط
                  <input type="file" id="rc-logo-file" accept="image/*" hidden ${ro}>
                </label>
                ${state.brandLogo && isOwner ? '<button class="btn sm ghost" type="button" id="rc-logo-clear">حذف</button>' : ''}
              </div>
            </label>
          </div>

          <label class="field">سطر ترحيب أعلى الفاتورة
            <input type="text" id="rc-header" maxlength="240" placeholder="أهلاً بك في متجرنا — جودة مضمونة" value="${esc(state.template.headerNote || '')}" ${ro}>
          </label>
          <label class="field">سياسة الاستبدال والاسترجاع
            <textarea id="rc-policy" rows="2" maxlength="400" ${ro}>${esc(state.template.returnPolicy || '')}</textarea>
          </label>
          <label class="field">بيانات التحويل السريع (إنستاباي / فودافون كاش)
            <input type="text" id="rc-payhint" maxlength="240" placeholder="InstaPay: store@instapay · كاش: 010XXXXXXXX" value="${esc(state.template.paymentHint || '')}" ${ro}>
          </label>
          <label class="field">رسالة التذييل
            <input type="text" id="rc-footer" maxlength="300" value="${esc(state.footer || '')}" ${ro}>
          </label>

          <div class="stack" style="gap:8px;padding-top:6px;border-top:1px solid var(--line)">
            <b class="small">عناصر الإيصال الظاهرة</b>
            <label class="row" style="justify-content:space-between">إظهار الشعار <input type="checkbox" id="t-logo" ${state.template.showLogo !== false ? 'checked' : ''} ${ro}></label>
            <label class="row" style="justify-content:space-between">إظهار الرقم الضريبي والضريبة <input type="checkbox" id="t-tax" ${state.template.showTax !== false ? 'checked' : ''} ${ro}></label>
            <label class="row" style="justify-content:space-between">إظهار باركود التحقق <input type="checkbox" id="t-bc" ${state.template.showBarcode !== false ? 'checked' : ''} ${ro}></label>
            <label class="row" style="justify-content:space-between">إظهار رمز QR للمتجر والإيصال <input type="checkbox" id="t-qr" ${state.template.showQr !== false ? 'checked' : ''} ${ro}></label>
            <label class="row" style="justify-content:space-between">إظهار رابط واتساب في الإيصال الرقمي <input type="checkbox" id="t-wa" ${state.template.showWhatsapp !== false ? 'checked' : ''} ${ro}></label>
          </div>
          ${!isOwner ? '<p class="notice warn small" style="margin:0">التعديل متاح للمالك فقط. يمكنك المعاينة والطباعة التجريبية.</p>' : ''}
        </div>

        <div class="card" style="background:var(--bg);display:flex;flex-direction:column;align-items:center;padding:20px;gap:12px">
          <div class="small muted">معاينة حية مطابقة للطباعة ولرابط الإيصال الرقمي</div>
          <div id="rc-preview" style="background:#fff;color:#111827;border:1px solid var(--line);border-radius:10px;padding:18px;width:100%;max-width:340px"></div>
        </div>
      </div>
    </div>`;

    const buildReceiptHtml = () => {
      const m = state.template.printerMode || '80';
      const isA4 = m === 'a4';
      const sampleQr = encodeURIComponent(location.origin + '/store');
      const logoHtml = state.template.showLogo && state.brandLogo
        ? `<img src="${esc(state.brandLogo)}" alt="logo" style="max-height:${isA4 ? 54 : 44}px;max-width:120px;object-fit:contain;margin:0 auto 6px;display:block">`
        : '';
      const headerNote = state.template.headerNote ? `<div style="font-size:11.5px;color:${esc(state.brandColor)};margin-top:4px;font-weight:600">${esc(state.template.headerNote)}</div>` : '';
      const taxLine = state.template.showTax && state.taxId ? `<div style="font-size:11px;color:#475569">الرقم الضريبي: <span class="mono">${esc(state.taxId)}</span></div>` : '';
      const payHint = state.template.paymentHint ? `<div style="margin-top:8px;padding:6px 8px;border:1px dashed ${esc(state.brandColor)};border-radius:6px;font-size:11px;text-align:center">${esc(state.template.paymentHint)}</div>` : '';
      const policy = state.template.returnPolicy ? `<div style="margin-top:8px;font-size:10.5px;color:#475569;text-align:center;line-height:1.5">${esc(state.template.returnPolicy)}</div>` : '';
      const qrBlock = state.template.showQr
        ? `<div style="margin-top:10px;text-align:center"><img src="/api/public/qr.svg?size=110&data=${sampleQr}&color=${encodeURIComponent(state.brandColor)}" width="88" height="88" alt="QR" style="display:inline-block"><div style="font-size:10px;color:#64748b">امسح للطلب من المتجر</div></div>`
        : '';
      const bcBlock = state.template.showBarcode
        ? `<div style="margin-top:8px;text-align:center"><img src="/api/barcode.svg?code=INV1042" alt="barcode" style="height:28px;max-width:180px;display:inline-block"><div class="mono" style="font-size:10px;color:#64748b">INV-1042</div></div>`
        : '';
      return `<div style="font-family:'IBM Plex Sans Arabic',sans-serif;direction:rtl;font-size:${m === '58' ? '10.5px' : isA4 ? '12.5px' : '12px'}">
        <div style="text-align:center;border-bottom:2px solid ${esc(state.brandColor)};padding-bottom:8px;margin-bottom:8px">
          ${logoHtml}
          <div style="font-weight:700;font-size:${isA4 ? '18px' : '15px'};color:${esc(state.brandColor)}">${esc(state.businessName)}</div>
          ${state.address ? `<div style="font-size:11px;color:#475569">${esc(state.address)}</div>` : ''}
          ${state.phone ? `<div class="mono" style="font-size:11px;color:#475569">${esc(state.phone)}</div>` : ''}
          ${taxLine}${headerNote}
        </div>
        <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:6px">
          <b>فاتورة #1042</b><span class="mono">2026-12-20 14:30</span>
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:11px;margin:6px 0">
          <thead><tr style="border-bottom:1px solid #cbd5e1"><th style="text-align:right;padding:3px 0">الصنف</th><th style="text-align:center;padding:3px 0">ك</th><th style="text-align:left;padding:3px 0">الإجمالي</th></tr></thead>
          <tbody>
            <tr style="border-bottom:1px dashed #e2e8e6"><td style="padding:4px 0">أرز مصري 1 كجم</td><td style="text-align:center" class="num">2</td><td style="text-align:left" class="num">90.00</td></tr>
            <tr style="border-bottom:1px dashed #e2e8e6"><td style="padding:4px 0">زيت طبخ 1 لتر</td><td style="text-align:center" class="num">1</td><td style="text-align:left" class="num">85.00</td></tr>
          </tbody>
        </table>
        <div style="display:grid;gap:3px;font-size:11.5px;padding-top:4px;border-top:1px solid #cbd5e1">
          <div style="display:flex;justify-content:space-between"><span>المجموع الفرعي</span><span class="num">175.00</span></div>
          ${state.template.showTax ? '<div style="display:flex;justify-content:space-between"><span>الضريبة</span><span class="num">0.00</span></div>' : ''}
          <div style="display:flex;justify-content:space-between;font-weight:700;font-size:14px;color:${esc(state.brandColor)};margin-top:2px"><span>الإجمالي</span><span class="num">175.00 ${esc(state.currency)}</span></div>
          <div style="display:flex;justify-content:space-between;font-size:11px;color:#475569"><span>كاش: 100.00 · إنستاباي: 75.00</span><span>مدفوع ✓</span></div>
        </div>
        ${payHint}${policy}
        <div style="margin-top:8px;text-align:center;font-weight:600;font-size:11px">${esc(state.footer)}</div>
        ${bcBlock}${qrBlock}
      </div>`;
    };

    const renderPreview = () => {
      const box = $('#rc-preview', main);
      const m = state.template.printerMode || '80';
      box.style.maxWidth = m === '58' ? '230px' : m === 'a4' ? '100%' : '320px';
      box.innerHTML = buildReceiptHtml();
      $$('[data-mode]', main).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
    };

    const sync = () => {
      state.brandColor = $('#rc-color', main).value;
      state.template.headerNote = $('#rc-header', main).value;
      state.template.returnPolicy = $('#rc-policy', main).value;
      state.template.paymentHint = $('#rc-payhint', main).value;
      state.footer = $('#rc-footer', main).value;
      state.template.showLogo = $('#t-logo', main).checked;
      state.template.showTax = $('#t-tax', main).checked;
      state.template.showBarcode = $('#t-bc', main).checked;
      state.template.showQr = $('#t-qr', main).checked;
      state.template.showWhatsapp = $('#t-wa', main).checked;
      renderPreview();
    };

    $$('[data-mode]', main).forEach((b) => (b.onclick = () => { state.template.printerMode = b.dataset.mode; renderPreview(); }));
    ['rc-color', 'rc-header', 'rc-policy', 'rc-payhint', 'rc-footer', 't-logo', 't-tax', 't-bc', 't-qr', 't-wa'].forEach((id) => {
      const el = $('#' + id, main);
      if (el) el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', sync);
    });
    if ($('#rc-logo-file', main)) {
      $('#rc-logo-file', main).onchange = async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        try {
          state.brandLogo = await P.uploadCompressedImage(f, { maxDim: 400, quality: 0.85 });
          toast('تم رفع الشعار وضغطه بنجاح ✓');
          renderPreview();
        } catch (x) { toast(err(x)); }
      };
    }
    if ($('#rc-logo-clear', main)) {
      $('#rc-logo-clear', main).onclick = () => { state.brandLogo = ''; renderPreview(); };
    }
    if ($('#rc-save', main)) {
      $('#rc-save', main).onclick = async () => {
        sync();
        try {
          await api('/api/receipt-template', {
            method: 'PUT',
            body: { template: state.template, brandColor: state.brandColor, brandLogo: state.brandLogo, footer: state.footer },
          });
          DK.B = await api('/api/basics');
          toast('تم حفظ تصميم الفاتورة والإيصال ✓');
        } catch (x) { toast(err(x)); }
      };
    }
    $('#rc-print-test', main).onclick = () => {
      const p = $('#print');
      p.className = state.template.printerMode === '58' ? 'thermal58' : state.template.printerMode === 'a4' ? 'a4' : 'thermal';
      p.innerHTML = buildReceiptHtml();
      window.print();
    };
    renderPreview();
  };

  // =========================================================================
  // 2. Expiry Date Alerts & Smart Clearance (#expiry)
  // =========================================================================
  let expiryFilter = 'all';
  P.expiry = async function (main) {
    const [alerts, prodRes] = await Promise.all([
      api('/api/expiry/alerts?days=90'),
      api('/api/products').catch(() => ({ products: [] })),
    ]);
    const s = alerts.summary || {};
    const list = (alerts.items || []).filter((x) => expiryFilter === 'all' || x.bucket === expiryFilter);
    const canEdit = DK.owner() || DK.can('products');

    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div>
          <h1>منبّه تواريخ الصلاحية والتصفية الذكية</h1>
          <p class="muted small" style="margin:0">رصد الدُفعات المنتهية أو القريبة من الانتهاء وتفعيل خصم تصفية يظهر فورًا في الكاشير والمتجر.</p>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <a class="btn sm" href="#flyer">بوستر عروض التصفية</a>
          ${DK.owner() ? '<button class="btn primary sm" type="button" id="ex-add-batch">+ تسجيل دُفعة بصلاحية</button>' : ''}
        </div>
      </div>

      <div class="grid4">
        <div class="kpi"><span class="lbl2">إجمالي القيمة المعرّضة</span><span class="val num" style="color:var(--bad)">${num(s.totalAtRisk || 0)}</span><span class="xs muted">${cur()} (بالتكلفة)</span></div>
        <div class="kpi"><span class="lbl2">منتهية الصلاحية</span><span class="val num" style="color:var(--bad)">${num(s.expiredCount || 0)}</span><span class="xs muted">${num(s.expiredValue || 0)} ${cur()}</span></div>
        <div class="kpi"><span class="lbl2">خلال 7 أيام</span><span class="val num" style="color:#b45309">${num(s.d7Count || 0)}</span><span class="xs muted">${num(s.d7Value || 0)} ${cur()}</span></div>
        <div class="kpi"><span class="lbl2">خلال 30 يوم</span><span class="val num">${num(s.d30Count || 0)}</span><span class="xs muted">${num(s.d30Value || 0)} ${cur()}</span></div>
      </div>

      <div class="chips">
        ${[['all', 'الكل (' + (s.totalBatches || 0) + ')'], ['expired', 'منتهية (' + (s.expiredCount || 0) + ')'], ['d7', '≤ 7 أيام (' + (s.d7Count || 0) + ')'], ['d30', '≤ 30 يوم (' + (s.d30Count || 0) + ')'], ['d60', '31–90 يوم (' + (s.d60Count || 0) + ')']]
          .map(([k, lbl]) => `<button class="btn sm" type="button" data-ef="${k}" aria-pressed="${expiryFilter === k}">${lbl}</button>`).join('')}
      </div>

      <div class="table-wrap">
        <table>
          <thead><tr><th>المنتج</th><th>رقم الدفعة</th><th>الصلاحية</th><th>المتبقي</th><th>الكمية</th><th>قيمة التكلفة</th><th>السعر / التصفية</th><th>إجراء</th></tr></thead>
          <tbody>
            ${list.length ? list.map((it) => {
              const badge = it.bucket === 'expired'
                ? '<span class="pill bad">منتهي</span>'
                : it.bucket === 'd7'
                  ? `<span class="pill bad">${it.daysLeft} يوم</span>`
                  : `<span class="pill warn">${it.daysLeft} يوم</span>`;
              const priceCell = it.clearanceActive
                ? `<b class="num" style="color:var(--accent)">${num(it.effectivePrice)}</b> <s class="xs muted num">${num(it.basePrice)}</s> <span class="pill good">-${it.clearancePercent}%</span>`
                : `<span class="num">${num(it.basePrice)}</span>`;
              return `<tr>
                <td><b>${esc(it.productName)}</b><br><span class="xs muted">${esc(it.category)}</span></td>
                <td class="mono small">${esc(it.batchNo)}</td>
                <td class="mono small">${esc(it.expiryDate)}</td>
                <td>${badge}</td>
                <td class="num">${num(it.qty)} <span class="xs muted">${esc(it.unit)}</span></td>
                <td class="num">${num(it.valueAtCost)}</td>
                <td>${priceCell}</td>
                <td>${canEdit && it.bucket !== 'expired'
                  ? (it.clearanceActive
                    ? `<button class="btn sm ghost" type="button" data-clr-off="${esc(it.productId)}">إلغاء الخصم</button>`
                    : `<button class="btn sm primary" type="button" data-clr-on="${esc(it.productId)}" data-pct="${it.suggestedPercent}" data-name="${esc(it.productName)}" data-base="${it.basePrice}">تصفية -${it.suggestedPercent}%</button>`)
                  : (it.bucket === 'expired' ? '<span class="xs muted">سحب / إعدام</span>' : '—')}</td>
              </tr>`;
            }).join('') : '<tr><td colspan="8" class="empty">لا توجد دُفعات مطابقة ضمن الفترة المحددة. ممتاز!</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>`;

    $$('[data-ef]', main).forEach((b) => (b.onclick = () => { expiryFilter = b.dataset.ef; P.expiry(main); }));
    $$('[data-clr-on]', main).forEach((b) => (b.onclick = () => {
      const pid = b.dataset.clrOn;
      const base = Number(b.dataset.base) || 0;
      const defPct = Number(b.dataset.pct) || 25;
      const d = dialog(`<form class="stack"><h2 style="margin:0">خصم تصفية ذكي — ${esc(b.dataset.name)}</h2>
        <p class="small muted" style="margin:0">السعر الأساسي الحالي: <b class="num">${num(base)} ${cur()}</b>. الخصم سيُطبق فورًا في الكاشير والمتجر الإلكتروني.</p>
        <label class="field">نسبة خصم التصفية (%)<input type="number" name="pct" min="5" max="80" step="1" value="${defPct}" required></label>
        <div class="notice good small">السعر بعد التصفية: <b class="num" id="clr-prev">${num(Math.round(base * (1 - defPct / 100) * 100) / 100)} ${cur()}</b></div>
        <label class="field">سبب/ملاحظة العرض<input type="text" name="note" maxlength="120" value="تصفية قبل انتهاء الصلاحية"></label>
        <div class="row"><button class="btn primary" type="submit">تفعيل الخصم الآن</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div></form>`);
      const pctInput = $('input[name=pct]', d);
      pctInput.oninput = () => {
        const pv = Math.min(90, Math.max(0, Number(pctInput.value) || 0));
        $('#clr-prev', d).textContent = `${num(Math.round(base * (1 - pv / 100) * 100) / 100)} ${DK.B?.currency || 'جنيه'}`;
      };
      $('form', d).onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api('/api/expiry/clearance', { method: 'POST', body: { productId: pid, active: true, percent: e.target.pct.value, note: e.target.note.value } });
          d.close();
          toast('تم تفعيل خصم التصفية ✓');
          P.expiry(main);
        } catch (x) { toast(err(x)); }
      };
    }));
    $$('[data-clr-off]', main).forEach((b) => (b.onclick = async () => {
      try {
        await api('/api/expiry/clearance', { method: 'POST', body: { productId: b.dataset.clrOff, active: false } });
        toast('تم إلغاء خصم التصفية واسترجاع السعر الأصلي');
        P.expiry(main);
      } catch (x) { toast(err(x)); }
    }));
    if ($('#ex-add-batch', main)) {
      $('#ex-add-batch', main).onclick = () => {
        const opts = (prodRes.products || []).map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
        const d = dialog(`<form class="stack"><h2 style="margin:0">تسجيل دُفعة بتاريخ صلاحية</h2>
          <label class="field">المنتج<select name="productId" required>${opts}</select></label>
          <div class="grid2"><label class="field">رقم الدفعة / التشغيلة<input name="batchNo" required maxlength="60" placeholder="B-2026-01"></label><label class="field">الكمية<input name="qty" type="number" min="0.001" step="any" required></label></div>
          <label class="field">تاريخ انتهاء الصلاحية<input name="expiryDate" type="date" required></label>
          <div class="row"><button class="btn primary" type="submit">حفظ الدفعة</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div></form>`);
        $('form', d).onsubmit = async (e) => {
          e.preventDefault();
          const f = e.target;
          try {
            await api('/api/batches', { method: 'POST', body: { productId: f.productId.value, batchNo: f.batchNo.value, qty: f.qty.value, expiryDate: f.expiryDate.value } });
            d.close();
            toast('تم تسجيل الدفعة ✓');
            P.expiry(main);
          } catch (x) { toast(err(x)); }
        };
      };
    }
  };
})();
