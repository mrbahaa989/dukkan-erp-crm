/* دكان — الإطلاق والتراخيص، قائمة التجهيز السريع، الحزمة الضريبية، وتقارير الوردية (Z-Report) */
(function () {
  'use strict';
  const DK = window.DK;
  const { api, $, $$, esc, num, toast, dialog } = DK;
  const P = (window.DKP = window.DKP || {});
  const { sdt, sdate, money, help, printHtml } = P.util;
  const err = (e) => (e && e.message) || 'حدث خطأ غير متوقع';
  const PLAN_LABEL = { starter: 'أساسية', pro: 'احترافية', complete: 'متكاملة' };
  const DUR_LABEL = { lifetime: 'مدى الحياة', yearly: 'سنوي', monthly: 'شهري' };
  const METHOD_LABEL = { cash: 'نقدي', card: 'بطاقة', wallet: 'محفظة', transfer: 'تحويل بنكي', credit: 'آجل', mixed: 'متعدد' };

  async function copyText(text, label = 'تم النسخ بنجاح') {
    try {
      await navigator.clipboard.writeText(text);
      toast(label);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast(label); } catch { toast('تعذر النسخ التلقائي'); }
      ta.remove();
    }
  }

  // ------------------------------------------------------------------ Shift Modals & Printable Z-Report
  P.openShiftModal = function (onDone) {
    const d = dialog(`<form class="stack" id="oshf">
      <h2 style="margin:0">فتح وردية كاشير جديدة</h2>
      <p class="muted small" style="margin:0">أدخل الرصيد النقدي الموجود في الدرج الآن لتبدأ متابعة العهدة بدقة.</p>
      <label class="field">النقدية الافتتاحية بالدرج<input name="cash" type="number" min="0" step="any" value="0" required inputmode="decimal"></label>
      <label class="field">ملاحظة (اختياري)<input name="note" maxlength="200" placeholder="مثال: الوردية الصباحية"></label>
      <div class="err" id="oshe"></div>
      <div class="row"><button class="btn primary" type="submit">فتح الوردية</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
    </form>`);
    $('#oshf', d).onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      try {
        await api('/api/shifts/open', { method: 'POST', body: { openingCash: f.cash.value, note: f.note.value } });
        d.close();
        toast('تم فتح الوردية بنجاح ✓');
        if (onDone) onDone();
      } catch (x) {
        $('#oshe', d).textContent = err(x);
      }
    };
  };

  P.closeShiftModal = async function (shift, onDone) {
    let rep = null;
    try {
      rep = await api(`/api/accounting/shift/${encodeURIComponent(shift.id)}/report`);
    } catch {}
    const br = rep?.breakdown || { openingCash: shift.openingCash, cashSales: 0, cashRefunds: 0, cardSales: 0, walletSales: 0, creditSales: 0, cashExpenses: 0, expectedCash: shift.expectedCash || 0, invoiceCount: 0 };
    const d = dialog(`<form class="stack" id="cshf">
      <h2 style="margin:0">إغلاق وجرد الوردية #${esc(shift.no)}</h2>
      <div class="grid2" style="gap:8px">
        <div class="kpi"><span class="lbl2">رصيد افتتاحي</span><span class="val">${money(br.openingCash)}</span></div>
        <div class="kpi"><span class="lbl2">النقدية المتوقعة</span><span class="val">${money(br.expectedCash)}</span></div>
      </div>
      <div class="card small stack" style="gap:4px;padding:12px">
        <div class="row"><span class="grow">مبيعات نقدية (${br.invoiceCount} فاتورة)</span><b class="num">${money(br.cashSales)}</b></div>
        <div class="row"><span class="grow">مرتجعات نقدية</span><b class="num">−${money(br.cashRefunds)}</b></div>
        <div class="row"><span class="grow">مبيعات بطاقة / محفظة / آجل</span><b class="num">${money((br.cardSales || 0) + (br.walletSales || 0) + (br.creditSales || 0))}</b></div>
        ${br.cashExpenses > 0 ? `<div class="row"><span class="grow">مصروفات نقدية مسجلة خلال الفترة</span><b class="num">${money(br.cashExpenses)}</b></div>` : ''}
      </div>
      <label class="field">النقدية الفعلية بعد الجرد<input name="cash" type="number" min="0" step="any" value="${esc(br.expectedCash)}" required inputmode="decimal"></label>
      <div class="notice small" id="varPreview">الفرق: <b class="num">0</b></div>
      <label class="field">ملاحظة الإغلاق <span id="noteReq">اختياري عند المطابقة</span><input name="note" maxlength="200" placeholder="سبب أي عجز أو زيادة إن وجدت"></label>
      <div class="err" id="cshe"></div>
      <div class="row"><button class="btn primary" type="submit">تأكيد إغلاق الوردية</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
    </form>`);
    const form = $('#cshf', d);
    const updateVar = () => {
      const val = Number(form.cash.value || 0);
      const v = Math.round((val - Number(br.expectedCash || 0)) * 100) / 100;
      const box = $('#varPreview', d);
      box.className = 'notice small ' + (v === 0 ? 'good' : v < 0 ? 'bad' : 'warn');
      box.innerHTML = v === 0 ? 'الدرج مطابق تمامًا — لا يوجد فرق.' : `الفرق (الفعلي − المتوقع): <b class="num">${v > 0 ? '+' : ''}${num(v)}</b>`;
      form.note.required = v !== 0;
      $('#noteReq', d).textContent = v === 0 ? 'اختياري عند المطابقة' : 'مطلوب عند وجود فرق';
    };
    form.cash.oninput = updateVar;
    updateVar();
    form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/shifts/close', { method: 'POST', body: { shiftId: shift.id, closingCash: form.cash.value, note: form.note.value } });
        d.close();
        const x = res.shift;
        toast(x.variance ? `أُغلقت الوردية — الفرق ${num(x.variance)}` : 'أُغلقت الوردية بدون فروق ✓');
        if (onDone) onDone(x);
        P.showZReport(x.id);
      } catch (x) {
        $('#cshe', d).textContent = err(x);
      }
    };
  };

  P.showZReport = async function (shiftId) {
    try {
      const r = await api(`/api/accounting/shift/${encodeURIComponent(shiftId)}/report`);
      const s = r.shift;
      const b = r.breakdown;
      const variance = Number(b.variance || 0);
      const paymentRows = [
        ['مبيعات نقدية (كاش)', money(b.cashSales)],
        ['مرتجعات نقدية', `−${money(b.cashRefunds)}`],
        ['بطاقة بنكية (Card)', money(b.cardSales)],
        ['محافظ إلكترونية / إنستاباي', money(b.walletSales)],
        ['تحويل بنكي', money(b.transferSales || 0)],
        ['مبيعات آجلة (على الحساب)', money(b.creditSales)],
      ];
      const cashRows = [
        ['الرصيد الافتتاحي للدرج', money(b.openingCash)],
        ['النقدية المتوقعة بالدرج', money(b.expectedCash)],
        ...(b.closingCash != null ? [['النقدية الفعلية عند الإغلاق', money(b.closingCash)]] : []),
      ];
      const varianceLabel = b.closingCash != null
        ? (variance === 0 ? 'مطابق بدون فرق' : variance > 0 ? `زيادة +${num(variance)}` : `عجز ${num(variance)}`)
        : 'الوردية مفتوحة';
      const varianceCls = variance === 0 ? 'good' : variance > 0 ? 'warn' : 'bad';
      const statusText = s.closedAt ? 'مغلقة' : 'مفتوحة';
      const actorText = s.closedBy || s.openedBy || '—';

      const thermalHtml = `<div class="card stack" style="gap:6px;padding:14px">
        <div style="text-align:center">
          <b>${esc(r.businessName)}</b>
          <div class="small muted">تقرير إغلاق الوردية (Z-Report) #${esc(s.no)}</div>
          <div class="small muted">الحالة: ${statusText} · الكاشير: ${esc(actorText)}</div>
          <div class="small muted">${sdt(s.openedAt)}${s.closedAt ? ' ← ' + sdt(s.closedAt) : ''}</div>
        </div>
        <hr style="border:0;border-top:1px dashed var(--line-strong);margin:4px 0">
        ${paymentRows.map(([k, v]) => `<div class="row small"><span class="grow">${k}</span><b class="num">${v}</b></div>`).join('')}
        <div class="row small" style="border-top:1px dashed var(--line-strong);padding-top:4px"><b class="grow">إجمالي المبيعات</b><b class="num">${money(b.totalSales)}</b></div>
        <hr style="border:0;border-top:1px dashed var(--line-strong);margin:4px 0">
        ${cashRows.map(([k, v]) => `<div class="row small"><span class="grow">${k}</span><b class="num">${v}</b></div>`).join('')}
        ${b.closingCash != null ? `<div class="row small"><span class="grow">الفرق (الفعلي − المتوقع)</span><b class="num">${num(variance)}</b></div>` : ''}
        <div style="text-align:center;margin-top:4px"><span class="pill ${b.closingCash != null ? varianceCls : 'warn'}">${varianceLabel}</span></div>
        ${s.closeNote ? `<div class="small muted" style="margin-top:6px">ملاحظة: ${esc(s.closeNote)}</div>` : ''}
        <div style="border-top:1px dashed var(--line-strong);margin-top:8px;padding-top:8px;font-size:11px;text-align:center">توقيع الكاشير: ................ · توقيع المدير: ................</div>
      </div>`;

      const a4Html = `<div style="direction:rtl;font-family:'IBM Plex Sans Arabic',sans-serif">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #059669;padding-bottom:10px;margin-bottom:14px">
          <div>
            <h2 style="margin:0;color:#065f46">${esc(r.businessName)}</h2>
            <div style="font-size:13px;color:#475569">تقرير إغلاق الوردية المعتمد (Z-Report)</div>
          </div>
          <div style="text-align:left;font-size:12.5px">
            <div><b>رقم الوردية:</b> #${esc(s.no)}</div>
            <div><b>الحالة:</b> ${statusText}</div>
            <div><b>الكاشير:</b> ${esc(actorText)}</div>
          </div>
        </div>
        <div style="font-size:12.5px;margin-bottom:12px">
          <b>الفترة:</b> ${sdt(s.openedAt)}${s.closedAt ? ' إلى ' + sdt(s.closedAt) : ' (لا تزال مفتوحة)'}
        </div>
        <h3 style="margin:10px 0 6px;font-size:14px">تفصيل المبيعات حسب وسيلة الدفع</h3>
        <table>
          <thead><tr><th>البند</th><th style="text-align:left">القيمة</th></tr></thead>
          <tbody>
            ${paymentRows.map(([k, v]) => `<tr><td>${k}</td><td style="text-align:left" class="num">${v}</td></tr>`).join('')}
            <tr><th>إجمالي المبيعات (جميع الوسائل)</th><th style="text-align:left" class="num">${money(b.totalSales)}</th></tr>
          </tbody>
        </table>
        <h3 style="margin:14px 0 6px;font-size:14px">تسوية عهدة الدرج النقدية</h3>
        <table>
          <thead><tr><th>البند</th><th style="text-align:left">المبلغ</th></tr></thead>
          <tbody>
            ${cashRows.map(([k, v]) => `<tr><td>${k}</td><td style="text-align:left" class="num">${v}</td></tr>`).join('')}
            ${b.closingCash != null ? `<tr><th>الفرق (الفعلي − المتوقع) — ${varianceLabel}</th><th style="text-align:left" class="num">${num(variance)}</th></tr>` : ''}
          </tbody>
        </table>
        ${s.closeNote ? `<p style="font-size:12.5px;margin:10px 0"><b>ملاحظة الإغلاق:</b> ${esc(s.closeNote)}</p>` : ''}
        <div style="display:flex;justify-content:space-between;margin-top:34px;font-size:12.5px">
          <div>توقيع الكاشير: ________________________</div>
          <div>توقيع المالك / المدير: ________________________</div>
        </div>
      </div>`;

      const d = dialog(`<div class="stack"><h2 style="margin:0">تقرير الوردية #${esc(s.no)}</h2>${thermalHtml}<div class="row" style="flex-wrap:wrap;gap:8px"><button class="btn primary" id="zp80" type="button">حرارية 80mm</button><button class="btn" id="zp58" type="button">حرارية 58mm</button><button class="btn" id="zpa4" type="button">طباعة / PDF A4</button><span class="spacer"></span><button class="btn" data-close type="button">إغلاق</button></div></div>`);
      $('#zp80', d).onclick = () => printHtml(thermalHtml, 'thermal');
      $('#zp58', d).onclick = () => printHtml(thermalHtml, 'thermal58');
      $('#zpa4', d).onclick = () => printHtml(a4Html, 'a4');
    } catch (e) {
      toast(err(e));
    }
  };

  // ------------------------------------------------------------------ Tax & Accountant Pack
  function trendChartSvg(trend) {
    if (!Array.isArray(trend) || !trend.length) return '';
    const W = 680, H = 200, padL = 52, padR = 16, padT = 18, padB = 34;
    const innerW = W - padL - padR, innerH = H - padT - padB;
    const maxVal = Math.max(100, ...trend.flatMap((m) => [m.revenue, m.expenses, Math.abs(m.profit)]));
    const slotW = innerW / trend.length;
    const bw = Math.min(20, slotW * 0.24);
    const y = (v) => padT + innerH - (Math.max(0, v) / maxVal) * innerH;
    const bars = trend
      .map((m, i) => {
        const cx = padL + i * slotW + slotW / 2;
        const hR = (Math.max(0, m.revenue) / maxVal) * innerH;
        const hE = (Math.max(0, m.expenses) / maxVal) * innerH;
        const hP = (Math.max(0, m.profit) / maxVal) * innerH;
        const lbl = m.month.slice(5);
        return `<g>
          <rect x="${cx - bw * 1.5 - 2}" y="${y(m.revenue)}" width="${bw}" height="${hR}" rx="3" fill="#059669"><title>الإيرادات ${m.month}: ${num(m.revenue)}</title></rect>
          <rect x="${cx - bw * 0.5}" y="${y(m.expenses)}" width="${bw}" height="${hE}" rx="3" fill="#f59e0b"><title>المصروفات ${m.month}: ${num(m.expenses)}</title></rect>
          <rect x="${cx + bw * 0.5 + 2}" y="${y(m.profit)}" width="${bw}" height="${hP}" rx="3" fill="#0f766e" opacity=".68"><title>صافي الربح ${m.month}: ${num(m.profit)}</title></rect>
          <text x="${cx}" y="${H - 12}" text-anchor="middle" fill="#526663" font-size="11" font-family="IBM Plex Mono, monospace">${lbl}</text>
        </g>`;
      })
      .join('');
    const gridLines = [0, 0.5, 1]
      .map((f) => {
        const gy = padT + innerH * (1 - f);
        const val = Math.round(maxVal * f);
        return `<line x1="${padL}" y1="${gy}" x2="${W - padR}" y2="${gy}" stroke="#e2e8e6" stroke-dasharray="${f === 0 ? '' : '3 3'}"/><text x="${padL - 8}" y="${gy + 4}" text-anchor="end" fill="#526663" font-size="10" font-family="IBM Plex Mono, monospace">${val >= 1000 ? Math.round(val / 1000) + 'k' : val}</text>`;
      })
      .join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="اتجاه الإيرادات والمصروفات والأرباح لآخر 6 أشهر">${gridLines}${bars}</svg>
      <div class="row small muted" style="gap:16px;justify-content:center;margin-top:6px">
        <span><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#059669;margin-inline-end:5px"></i>الإيرادات</span>
        <span><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#f59e0b;margin-inline-end:5px"></i>المصروفات</span>
        <span><i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:#0f766e;opacity:.68;margin-inline-end:5px"></i>صافي الربح</span>
      </div>`;
  }

  P.renderTaxPack = async function (box, from = '', to = '') {
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    const pack = await api('/api/accounting/pack' + (qs.toString() ? '?' + qs : ''));
    const p = pack.pnl;
    const cf = pack.cashFlow;
    const inv = pack.inventory;
    const expQs = (type) => {
      const q = new URLSearchParams({ type });
      if (from) q.set('from', from);
      if (to) q.set('to', to);
      return '/api/accounting/export.csv?' + q.toString();
    };
    const methodRows = Object.entries(cf.byMethod || {}).filter(([, v]) => v > 0);

    box.innerHTML = `<div class="stack" id="taxPackContent">
      <div class="grid4">
        <div class="kpi"><span class="lbl2">صافي المبيعات</span><b class="val">${money(p.netSales)}</b><span class="small muted">${p.invoiceCount} فاتورة معتمدة</span></div>
        <div class="kpi"><span class="lbl2">إجمالي المصروفات</span><b class="val">${money(p.totalExpenses)}</b><span class="small muted">مشتريات: ${money(cf.purchasesTotal)}</span></div>
        <div class="kpi ${p.netProfit >= 0 ? 'good' : 'bad'}"><span class="lbl2">صافي الربح التشغيلي</span><b class="val">${money(p.netProfit)}</b><span class="small muted">هامش ${p.margin}%</span></div>
        <div class="kpi accent"><span class="lbl2">صافي التدفق النقدي</span><b class="val">${money(cf.netCashFlow)}</b><span class="small muted">داخل ${money(cf.cashIn)} · خارج ${money(cf.cashOut)}</span></div>
      </div>

      <section class="card stack">
        <div class="row" style="flex-wrap:wrap;gap:10px">
          <div><h2 style="margin:0">حزمة التصدير الجاهزة للمحاسب والضريبة</h2><p class="muted small" style="margin:2px 0 0">ملفات CSV متوافقة مباشرة مع Excel باللغة العربية وآمنة من معادلات الحقن.</p></div>
          <span class="spacer"></span>
          <button class="btn primary sm" id="printPackA4" type="button">${DK.icon('print')} طباعة التقرير (A4)</button>
        </div>
        <div class="grid4" style="gap:10px">
          <a class="btn soft" href="${expQs('sales')}" download>سجل المبيعات والضريبة</a>
          <a class="btn soft" href="${expQs('expenses')}" download>سجل المصروفات</a>
          <a class="btn soft" href="${expQs('inventory')}" download>تقييم المخزون الحالي</a>
          <a class="btn soft" href="${expQs('pnl')}" download>ملخص قائمة الدخل</a>
        </div>
      </section>

      <section class="card stack">
        <h2 style="margin:0">الإيرادات والمصروفات والأرباح (آخر 6 أشهر)</h2>
        ${trendChartSvg(pack.monthlyTrend)}
      </section>

      <div class="grid2">
        <section class="card stack">
          <h2 style="margin:0">ملخص قائمة الدخل والتدفق</h2>
          <div class="table-wrap" style="border:0;box-shadow:none"><table><tbody>
            <tr><td>إجمالي المبيعات (قبل الخصم)</td><td class="num">${money(p.grossSales)}</td></tr>
            <tr><td>الخصومات والكوبونات</td><td class="num">−${money(p.discounts)}</td></tr>
            <tr><td>المرتجعات (${p.refundCount})</td><td class="num">−${money(p.refunds)}</td></tr>
            <tr><td>الضريبة المحصلة (${pack.taxRate}%)</td><td class="num">${money(p.taxCollected)}</td></tr>
            <tr><td><b>صافي المبيعات (بدون ضريبة)</b></td><td class="num"><b>${money(p.netSales)}</b></td></tr>
            <tr><td>تكلفة البضاعة المباعة (COGS)</td><td class="num">−${money(p.cogs)}</td></tr>
            <tr><td><b>مجمل الربح</b></td><td class="num"><b>${money(p.grossProfit)}</b></td></tr>
            <tr><td>المصروفات التشغيلية</td><td class="num">−${money(p.totalExpenses)}</td></tr>
            <tr><td><b>صافي الربح التشغيلي</b></td><td class="num" style="color:var(--${p.netProfit >= 0 ? 'good' : 'bad'})"><b>${money(p.netProfit)}</b></td></tr>
          </tbody></table></div>
        </section>

        <div class="stack">
          <section class="card stack">
            <h2 style="margin:0">توزيع المصروفات حسب البند</h2>
            ${pack.expensesByCategory.length ? pack.expensesByCategory.map((e) => `<div class="row small"><span class="grow">${esc(e.category)}</span><b class="num">${money(e.amount)}</b></div>`).join('') : '<p class="muted small" style="margin:0">لا توجد مصروفات مسجلة في هذه الفترة.</p>'}
          </section>
          <section class="card stack">
            <h2 style="margin:0">تقييم المخزون وطرق الدفع</h2>
            <div class="row small"><span class="grow">قيمة المخزون بالتكلفة (${inv.skuCount} صنف)</span><b class="num">${money(inv.costValue)}</b></div>
            <div class="row small"><span class="grow">القيمة البيعية المتوقعة</span><b class="num">${money(inv.retailValue)}</b></div>
            ${methodRows.length ? `<hr style="border:0;border-top:1px solid var(--line);margin:4px 0">` + methodRows.map(([k, v]) => `<div class="row small"><span class="grow">${METHOD_LABEL[k] || esc(k)}</span><b class="num">${money(v)}</b></div>`).join('') : ''}
          </section>
        </div>
      </div>
    </div>`;

    const printBtn = $('#printPackA4', box);
    if (printBtn) {
      printBtn.onclick = () => {
        printHtml(`<h2 style="text-align:center">${esc(pack.businessName)} — الحزمة المحاسبية والضريبية</h2>
          <p style="text-align:center">${pack.taxId ? `الرقم الضريبي: ${esc(pack.taxId)} · ` : ''}الفترة: ${from || 'البداية'} إلى ${to || 'اليوم'}</p>
          ${$('#taxPackContent', box).innerHTML}`, 'a4');
      };
    }
  };

  let tpRange = { from: '', to: '' };
  P.taxPack = async function (main) {
    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div><h1>الحزمة الضريبية والمحاسبية</h1><p class="muted small" style="margin:0">قائمة الدخل والتدفق النقدي وملفات Excel الجاهزة للمحاسب القانوني</p></div>
        <div class="row" style="flex-wrap:wrap"><label class="row small">من <input type="date" id="tpf" value="${tpRange.from}"></label><label class="row small">إلى <input type="date" id="tpt" value="${tpRange.to}"></label></div>
      </div>
      <div id="tpBox"><p class="muted">جاري إعداد التقرير…</p></div>
    </div>`;
    $('#tpf', main).onchange = (e) => { tpRange.from = e.target.value; P.taxPack(main); };
    $('#tpt', main).onchange = (e) => { tpRange.to = e.target.value; P.taxPack(main); };
    await P.renderTaxPack($('#tpBox', main), tpRange.from, tpRange.to);
  };
  P.taxpack = P.taxPack;

  // ------------------------------------------------------------------ Launch Console: Onboarding Checklist + One-Time License Studio
  P.launch = async function (main) {
    const [ob, issuer, curLic] = await Promise.all([
      api('/api/onboarding'),
      api('/api/vendor/licenses').catch(() => null),
      api('/api/license'),
    ]);
    const lic = curLic.license;
    const vend = issuer || { publicKey: '', licenses: [] };
    const licBadge = lic.status === 'active'
      ? `<span class="pill good">${lic.isPerpetual ? 'مفعّل دائمًا' : `مفعّل (${lic.daysLeft} يوم)`}</span>`
      : lic.status === 'trial'
        ? `<span class="pill warn">تجريبي (${lic.daysLeft} يوم)</span>`
        : `<span class="pill bad">منتهي</span>`;
    const supportBadge = lic.supportExpires
      ? (lic.supportActive
        ? `<span class="pill info">دعم وتحديثات حتى ${esc(lic.supportExpires)} (${lic.supportDaysLeft} يوم)</span>`
        : `<span class="pill off">عقد الدعم انتهى (${esc(lic.supportExpires)}) — البرنامج يعمل</span>`)
      : '';

    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div><h1>${issuer ? 'الإطلاق والتراخيص' : 'تجهيز المحل'}</h1><p class="muted small" style="margin:0">تجهيز المحل خطوة بخطوة</p></div>
      </div>

      <section class="card stack">
        <div class="row" style="flex-wrap:wrap;gap:12px">
          <div class="grow">
            <h2 style="margin:0">جاهزية تشغيل المحل: <span class="num" style="color:var(--accent)">${ob.percent}%</span></h2>
            <p class="muted small" style="margin:2px 0 0">اكتمل ${ob.doneCount} من ${ob.totalCount} خطوات أساسية · حالة الترخيص الحالي: ${licBadge} ${supportBadge}</p>
          </div>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <button class="btn sm primary" type="button" id="openWizBtn">معالج الإعداد السريع</button>
            <button class="btn sm soft" type="button" id="openLblBtn">استوديو الملصقات</button>
            <a class="btn sm" href="#products">استيراد منتجات CSV</a>
          </div>
        </div>
        <div style="height:10px;border-radius:999px;background:var(--line);overflow:hidden">
          <div style="height:100%;width:${ob.percent}%;background:var(--accent);transition:width .3s ease"></div>
        </div>
        <div class="grid3" style="gap:10px">
          ${ob.steps
            .map(
              (st) => `<div class="card stack" style="gap:6px;padding:14px;border-color:${st.done ? 'var(--accent)' : 'var(--line)'}">
              <div class="row" style="gap:8px;align-items:flex-start">
                <span style="width:22px;height:22px;border-radius:50%;display:grid;place-items:center;font-size:12px;font-weight:700;flex-shrink:0;background:${st.done ? 'var(--accent)' : 'var(--line)'};color:${st.done ? '#fff' : 'var(--muted)'}">${st.done ? '✓' : '·'}</span>
                <b style="font-size:14px;line-height:1.35">${esc(st.title)}</b>
              </div>
              <p class="muted small" style="margin:0">${esc(st.detail)}</p>
              <a class="btn sm ${st.done ? '' : 'soft'}" href="${esc(st.href)}" style="align-self:flex-start;margin-top:auto">${esc(st.action)}</a>
            </div>`
            )
            .join('')}
        </div>
      </section>

      <div class="grid2">
        <section class="card stack">
          <h2 style="margin:0">إصدار ترخيص محل جديد (دفعة واحدة)</h2>
          ${help('كيف تعمل التراخيص الموقّعة؟', ['يُوقَّع كل مفتاح رقميًا باستخدام <b>Ed25519</b> من مفتاح السيرفر الخاص بك (دون تخزين أي سر في الكود).', 'يمكنك إصدار ترخيص لمرة واحدة أو سنوي ونسخ المفتاح للعميل أو طباعة شهادة ترخيص رسمية له.'])}
          <form id="issueLicForm" class="stack" style="gap:10px">
            <div class="grid2">
              <label class="field">اسم المحل / العميل<input name="customer" required maxlength="120" placeholder="مثال: ماركت الأمل"></label>
              <label class="field">كود المحل (اختياري)<input name="storeCode" class="ltr" maxlength="40" placeholder="AMAL-01"></label>
            </div>
            <div class="grid3">
              <label class="field">الباقة<select name="plan"><option value="starter">أساسية</option><option value="pro" selected>احترافية</option><option value="complete">متكاملة</option></select></label>
              <label class="field">المدة<select name="duration"><option value="lifetime" selected>دائم (مرة واحدة)</option><option value="yearly">سنوي</option><option value="monthly">شهري</option></select></label>
              <label class="field">سعر الترخيص<input name="price" type="number" min="0" value="7900"></label>
            </div>
            <div class="grid2" style="align-items:end">
              <label class="row small" style="gap:8px;padding:8px 0;cursor:pointer"><input type="checkbox" name="includeSupport" checked><span>إرفاق عقد دعم وتحديثات سنوي اختياري (365 يومًا)</span></label>
              <label class="field">رسوم الدعم السنوي الاختياري<input name="supportPrice" type="number" min="0" value="1500"></label>
            </div>
            <button class="btn primary" type="submit">توليد مفتاح الترخيص</button>
          </form>
          <div id="issuedOut" style="display:none" class="card stack"></div>
        </section>

        <section class="card stack">
          <h2 style="margin:0">التحقق من مفتاح ترخيص</h2>
          <form id="verifyLicForm" class="stack" style="gap:10px">
            <label class="field">مفتاح الترخيص<textarea name="key" rows="3" class="ltr" required placeholder="الصق المفتاح هنا (payload.signature)"></textarea></label>
            <button class="btn soft" type="submit">تحقق من صحة التوقيع</button>
          </form>
          <div id="verifyOut"></div>
          <hr style="border:0;border-top:1px solid var(--line);margin:4px 0">
          <div class="small muted">المفتاح العام للمُصدِر (لدمجه في نسخ العملاء):</div>
          <div class="row"><code class="ltr small" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--bg)">${esc(vend.publicKey)}</code><button class="btn sm" id="copyPubBtn" type="button">نسخ</button></div>
        </section>
      </div>

      <section class="card stack">
        <h2 style="margin:0">سجل التراخيص المُصدَرة (${vend.licenses.length})</h2>
        ${vend.licenses.length ? `<div class="table-wrap" style="border:0;box-shadow:none"><table><thead><tr><th>المحل</th><th>الكود</th><th>الباقة</th><th>المدة</th><th>الدعم السنوي</th><th>السعر</th><th>الحالة</th><th></th></tr></thead><tbody>
          ${vend.licenses.map((l) => `<tr>
            <td><b>${esc(l.customer)}</b><div class="small muted">${sdate(l.issuedAt)}</div></td>
            <td class="mono small">${esc(l.storeCode)}</td>
            <td>${PLAN_LABEL[l.plan] || esc(l.plan)}</td>
            <td class="small">${DUR_LABEL[l.duration] || esc(l.duration)}${l.expires ? `<div class="muted">${esc(l.expires)}</div>` : ''}</td>
            <td class="small">${l.supportExpires ? `حتى ${esc(l.supportExpires)}<div class="muted">${money(l.supportPrice || 0)}</div>` : '<span class="muted">بدون عقد</span>'}</td>
            <td class="num">${money(l.price)}</td>
            <td>${l.status === 'active' ? '<span class="pill good">نشط</span>' : '<span class="pill bad">ملغي</span>'}</td>
            <td><div class="row" style="gap:4px"><button class="btn sm" data-cpk="${esc(l.id)}" type="button">نسخ المفتاح</button><button class="btn sm" data-cert="${esc(l.id)}" type="button">شهادة</button>${l.status === 'active' ? `<button class="btn sm danger" data-rvk="${esc(l.id)}" type="button">إلغاء</button>` : ''}</div></td>
          </tr>`).join('')}
        </tbody></table></div>` : '<p class="muted small" style="margin:0">لم تُصدر أي تراخيص بعد. استخدم النموذج أعلاه لإصدار أول ترخيص موقّع.</p>'}
      </section>
    </div>`;

    const openWizBtn = $('#openWizBtn', main);
    if (openWizBtn) openWizBtn.onclick = () => P.openOnboardingWizard && P.openOnboardingWizard(0);
    const openLblBtn = $('#openLblBtn', main);
    if (openLblBtn) openLblBtn.onclick = () => P.openLabelStudio && P.openLabelStudio();

    // Only the vendor's own install shows license issuing; customers' shops do not have it.
    if (!issuer) {
      const grid = $('#issueLicForm', main).closest('.grid2');
      grid.nextElementSibling?.remove();
      grid.remove();
      return;
    }

    const printCert = (l) => {
      printHtml(`<div style="border:2px solid #059669;border-radius:16px;padding:30px;text-align:center;font-family:'IBM Plex Sans Arabic',sans-serif">
        <h1 style="margin:0 0 6px;color:#059669">شهادة ترخيص رسمية — دكان ERP</h1>
        <p style="margin:0 0 20px;color:#526663">ترخيص استخدام ${DUR_LABEL[l.duration] || l.duration} لباقة <b>${PLAN_LABEL[l.plan] || l.plan}</b></p>
        <div style="text-align:start;max-width:520px;margin:0 auto;display:grid;gap:8px;font-size:14px">
          <div>اسم المحل: <b>${esc(l.customer)}</b></div>
          <div>كود المحل: <span style="font-family:monospace">${esc(l.storeCode)}</span></div>
          <div>تاريخ الإصدار: <b>${sdate(l.issuedAt)}</b></div>
          <div>صلاحية الترخيص الأساسي: <b>${l.expires || 'دائم (مرة واحدة بدون انتهاء)'}</b></div>
          <div>الدعم والتحديثات السنوية (اختياري): <b>${l.supportExpires ? `فعّال حتى ${esc(l.supportExpires)} (${money(l.supportPrice || 0)} / سنة)` : 'غير مرفق'}</b></div>
          <div>قيمة الترخيص الأساسي: <b>${money(l.price)}</b></div>
        </div>
        <div style="margin-top:20px;padding:12px;background:#f4f7f6;border:1px dashed #94a3b8;word-break:break-all;font-family:monospace;font-size:10.5px">${esc(l.licenseKey)}</div>
      </div>`, 'a4');
    };

    const form = $('#issueLicForm', main);
    form.plan.onchange = () => {
      form.price.value = form.plan.value === 'complete' ? 12500 : form.plan.value === 'pro' ? 7900 : 4500;
      form.supportPrice.value = form.plan.value === 'complete' ? 2400 : form.plan.value === 'pro' ? 1500 : 900;
    };
    form.includeSupport.onchange = () => {
      form.supportPrice.disabled = !form.includeSupport.checked;
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/vendor/licenses/issue', {
          method: 'POST',
          body: {
            customer: form.customer.value,
            storeCode: form.storeCode.value,
            plan: form.plan.value,
            duration: form.duration.value,
            price: form.price.value,
            includeSupport: form.includeSupport.checked,
            supportPrice: form.supportPrice.value,
          },
        });
        toast('تم إصدار مفتاح الترخيص بنجاح ✓');
        const out = $('#issuedOut', main);
        out.style.display = 'flex';
        out.innerHTML = `<div class="small"><b>تم الإصدار للمحل: ${esc(res.license.customer)}</b></div>
          <code class="ltr small" style="word-break:break-all;padding:8px;background:var(--bg);border:1px solid var(--line);border-radius:8px">${esc(res.license.licenseKey)}</code>
          <div class="row"><button class="btn sm primary" id="cpNewKey" type="button">نسخ المفتاح</button><button class="btn sm" id="certNewKey" type="button">طباعة الشهادة</button><button class="btn sm" id="refList" type="button">تحديث السجل</button></div>`;
        $('#cpNewKey', out).onclick = () => copyText(res.license.licenseKey, 'تم نسخ مفتاح الترخيص ✓');
        $('#certNewKey', out).onclick = () => printCert(res.license);
        $('#refList', out).onclick = () => P.launch(main);
      } catch (x) {
        toast(err(x));
      }
    };

    $('#verifyLicForm', main).onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api('/api/vendor/licenses/verify', { method: 'POST', body: { key: e.target.key.value } });
        const vo = $('#verifyOut', main);
        if (r.valid) {
          vo.innerHTML = `<div class="notice good small"><b>المفتاح صحيح وموقّع ✓</b><br>المحل: ${esc(r.payload.customer)} · الباقة: ${PLAN_LABEL[r.payload.plan] || esc(r.payload.plan)} · ${r.payload.expires ? 'ينتهي ' + esc(r.payload.expires) : 'مدى الحياة'}</div>`;
        } else {
          vo.innerHTML = `<div class="notice bad small"><b>المفتاح غير صالح</b>: ${esc(r.revoked ? 'تم إلغاء هذا الترخيص.' : r.expired ? 'انتهت صلاحية هذا الترخيص.' : r.error || 'توقيع غير مطابق.')}</div>`;
        }
      } catch (x) {
        toast(err(x));
      }
    };

    $('#copyPubBtn', main).onclick = () => copyText(vend.publicKey, 'تم نسخ المفتاح العام ✓');
    $$('[data-cpk]', main).forEach((b) => (b.onclick = () => { const l = vend.licenses.find((x) => x.id === b.dataset.cpk); if (l) copyText(l.licenseKey, 'تم نسخ المفتاح ✓'); }));
    $$('[data-cert]', main).forEach((b) => (b.onclick = () => { const l = vend.licenses.find((x) => x.id === b.dataset.cert); if (l) printCert(l); }));
    $$('[data-rvk]', main).forEach((b) => (b.onclick = async () => {
      if (!(await DK.confirmDialog('هل تريد إلغاء هذا الترخيص من السجل؟', { danger: true, okText: 'إلغاء الترخيص' }))) return;
      try { await api(`/api/vendor/licenses/${encodeURIComponent(b.dataset.rvk)}/revoke`, { method: 'POST', body: {} }); toast('تم إلغاء الترخيص'); P.launch(main); } catch (x) { toast(err(x)); }
    }));
  };
})();
