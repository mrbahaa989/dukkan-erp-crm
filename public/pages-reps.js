/* Dukkan ERP — Owner Field Sales Reps (Van Sales) Management Dashboard */
(function () {
  'use strict';
  const DK = () => window.DK;
  const api = (...a) => DK().api(...a);
  const esc = (s) => DK().esc(s);
  const num = (n) => DK().num(n);
  const money = (n) => DK().money(n);
  const toast = (m) => DK().toast(m);
  const cur = () => DK().B?.currency || 'ج.م';
  const dt = (iso) => {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'short', timeStyle: 'short' }); } catch { return String(iso); }
  };
  const hm = (iso) => {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }); } catch { return String(iso); }
  };
  const todayIso = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const osmLink = (geo) => geo && Number.isFinite(Number(geo.lat)) && Number.isFinite(Number(geo.lng))
    ? `https://www.openstreetmap.org/?mlat=${encodeURIComponent(geo.lat)}&mlon=${encodeURIComponent(geo.lng)}#map=17/${encodeURIComponent(geo.lat)}/${encodeURIComponent(geo.lng)}`
    : '';
  const riskLabel = (score) => score >= 60 ? 'مرتفع' : score >= 25 ? 'متوسط' : 'منخفض';
  const riskColor = (score) => score >= 60 ? 'var(--bad,#dc2626)' : score >= 25 ? '#b45309' : 'var(--ok,#047857)';

  function ensureStyles() {
    if (document.getElementById('dk-reps-style')) return;
    const st = document.createElement('style');
    st.id = 'dk-reps-style';
    st.textContent = `
      .reps-tabs{display:flex;gap:4px;overflow-x:auto;padding:4px;background:var(--surface2,#eef2f0);border-radius:10px;max-width:100%;scrollbar-width:thin}
      .reps-tab{border:0;background:transparent;color:var(--muted,#52605d);padding:8px 12px;border-radius:8px;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap;min-height:40px;flex-shrink:0}
      .reps-tab.active{background:var(--surface,#fff);color:var(--ink,#132220);box-shadow:0 1px 3px rgba(0,0,0,.08)}
      .reps-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:14px}
      .rep-card{background:var(--surface,#fff);border:1px solid var(--line,#e2e8e6);border-radius:12px;padding:16px;display:grid;gap:11px}
      .rep-card.alert-sos{border-color:#dc2626}
      .rep-metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;padding:10px 0;border-top:1px solid var(--line,#e2e8e6);border-bottom:1px solid var(--line,#e2e8e6)}
      .rep-m{display:grid;gap:2px}
      .rep-m small{font-size:11.5px;color:var(--muted,#5b6b68)}
      .rep-m b{font-size:14px;font-variant-numeric:tabular-nums}
      .reps-alerts{display:grid;gap:6px}
      .reps-alert{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line,#e2e8e6);border-radius:10px;background:var(--surface,#fff);font-size:13px;flex-wrap:wrap}
      .reps-alert.warn{border-color:#f59e0b66;background:#fffbeb}
      .reps-alert.bad{border-color:#dc262655;background:#fef2f2}
      .rep-meta-line{font-size:12px;color:var(--muted,#5b6b68);display:flex;flex-wrap:wrap;gap:6px;align-items:center}
      .reps-status-dot{width:8px;height:8px;border-radius:999px;display:inline-block}
      .reps-status-dot.on{background:#059669}
      .reps-status-dot.off{background:#94a3b8}
      .reps-status-dot.bad{background:#dc2626}
      .rep-form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
      @media(max-width:680px){.rep-form-grid{grid-template-columns:1fr}.rep-metrics{grid-template-columns:repeat(2,1fr)}}
      .reps-tbl-wrap{overflow:auto;border:1px solid var(--line,#e2e8e6);border-radius:12px;background:var(--surface,#fff)}
      .reps-tbl{width:100%;border-collapse:collapse;font-size:13px;min-width:680px}
      .reps-tbl th,.reps-tbl td{padding:9px 10px;border-bottom:1px solid var(--line,#e2e8e6);text-align:start;white-space:nowrap}
      .reps-tbl th{font-size:12px;color:var(--muted,#5b6b68);font-weight:600;background:var(--bg,#f6f8f7)}
      .reps-tbl tr:last-child td{border-bottom:0}
      .reps-checks{display:grid;gap:8px;padding:10px 12px;background:var(--bg,#f6f8f7);border-radius:10px}
      .reps-checks label{display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer}
      .reps-qr-box{display:grid;place-items:center;gap:10px;padding:16px;border:1px solid var(--line,#e2e8e6);border-radius:12px;background:#fff}
      .reps-qr-box img{width:220px;height:220px;display:block}
      .reps-pair-code{font-size:28px;font-weight:700;letter-spacing:6px;direction:ltr;font-family:"IBM Plex Mono",monospace}
      .reps-legend{display:flex;flex-wrap:wrap;gap:14px;font-size:12px;color:var(--muted,#5b6b68);align-items:center}
      .reps-legend span{display:inline-flex;align-items:center;gap:5px}
      .reps-legend i{width:10px;height:10px;border-radius:999px;display:inline-block}
      .reps-risk-bar{height:6px;width:72px;background:var(--line,#e2e8e6);border-radius:99px;overflow:hidden;display:inline-block;vertical-align:middle;margin-inline-start:6px}
      .reps-risk-bar > b{display:block;height:100%}
    `;
    document.head.appendChild(st);
  }

  function printSettlementVoucher(s) {
    const pr = document.getElementById('print');
    if (!pr) return;
    pr.className = 'a4';
    const bName = esc(DK().B?.businessName || 'Dukkan ERP');
    pr.innerHTML = `<div dir="rtl" style="font-family:'IBM Plex Sans Arabic',Tahoma,sans-serif">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:10px;margin-bottom:14px">
        <div><h2 style="margin:0">${bName}</h2><div>سند تسوية عهدة مندوب مبيعات</div></div>
        <div style="text-align:left"><b>رقم التسوية: #${num(s.no)}</b><div>${dt(s.closedAt)}</div><div>المندوب: ${esc(s.repName)} (${esc(s.repCode)})</div></div>
      </div>
      <table>
        <thead><tr><th>البيان</th><th>المبلغ (${esc(cur())})</th></tr></thead>
        <tbody>
          <tr><td>إجمالي المبيعات (${num(s.invoicesCount)} فاتورة)</td><td class="mono">${num(s.salesTotal)}</td></tr>
          <tr><td>المبيعات النقدية</td><td class="mono">${num(s.cashSales)}</td></tr>
          <tr><td>المبيعات الآجلة</td><td class="mono">${num(s.creditSales)}</td></tr>
          <tr><td>تحصيلات مديونيات العملاء (نقدي)</td><td class="mono">${num(s.collectionsCash)}</td></tr>
          <tr><td>المرتجعات النقدية المخصومة</td><td class="mono">-${num(s.cashReturns)}</td></tr>
          <tr><td><b>إجمالي التحصيل النقدي الفعلي</b></td><td class="mono"><b>${num(s.actualCashCollected)}</b></td></tr>
          <tr><td>مصروفات الطريق</td><td class="mono">-${num(s.expensesTotal)}</td></tr>
          <tr><td>العمولة المستحقة (${num(s.commissionRate)}%) — ${s.commissionPaidNow ? 'صُرفت نقدًا' : 'مرصودة للمندوب'}</td><td class="mono">${num(s.commissionDue)}</td></tr>
          <tr><td><b>الكاش المطلوب توريده</b></td><td class="mono"><b>${num(s.expectedCash)}</b></td></tr>
          <tr><td>الكاش المسلّم فعليًا</td><td class="mono">${num(s.actualCash)}</td></tr>
          <tr><td><b>فرق الكاش (عجز / زيادة)</b></td><td class="mono"><b>${num(s.cashVariance)}</b></td></tr>
        </tbody>
      </table>
      ${s.returnedItems?.length ? `<h3>البضاعة المرتجعة للمخزن</h3><table><thead><tr><th>الصنف</th><th>الكمية</th><th>الحالة</th></tr></thead><tbody>${s.returnedItems.map((it) => `<tr><td>${esc(it.name)}</td><td class="mono">${num(it.qty)} ${esc(it.unit || '')}</td><td>${it.bucket === 'damaged' ? 'تالف/منتهي' : 'سليم'}</td></tr>`).join('')}</tbody></table>` : ''}
      ${s.stockVariances?.length ? `<h3>فروقات الجرد</h3><table><thead><tr><th>الصنف</th><th>دفتري</th><th>فعلي</th><th>الفرق</th></tr></thead><tbody>${s.stockVariances.map((v) => `<tr><td>${esc(v.name)}</td><td class="mono">${num(v.bookQty)}</td><td class="mono">${num(v.countedQty)}</td><td class="mono">${num(v.variance)}</td></tr>`).join('')}</tbody></table>` : ''}
      ${s.note ? `<p><b>ملاحظات المراجعة:</b> ${esc(s.note)}</p>` : ''}
      <div style="display:flex;justify-content:space-between;margin-top:40px">
        <div>توقيع المندوب: ________________________</div>
        <div>توقيع المالك / المحاسب: ________________________</div>
      </div>
    </div>`;
    window.print();
  }

  function printInventorySheet(rep, items) {
    const pr = document.getElementById('print');
    if (!pr) return;
    pr.className = 'a4';
    pr.innerHTML = `<div dir="rtl" style="font-family:'IBM Plex Sans Arabic',Tahoma,sans-serif">
      <h2 style="margin:0 0 4px">كشف عهدة المندوب: ${esc(rep.name)} (${esc(rep.code)})</h2>
      <div style="font-size:12px;margin-bottom:12px">${esc(DK().B?.businessName || '')} · ${dt(new Date().toISOString())}</div>
      <table>
        <thead><tr><th>الصنف</th><th>الوحدة</th><th>المستلم</th><th>المباع</th><th>مرتجع سليم</th><th>تالف</th><th>محوّل</th><th>المتبقي سليم</th><th>المتبقي تالف</th></tr></thead>
        <tbody>${items.map((it) => `<tr><td>${esc(it.name)}</td><td>${esc(it.unit)}</td><td class="mono">${num(it.received)}</td><td class="mono">${num(it.sold)}</td><td class="mono">${num(it.returnedGood)}</td><td class="mono">${num(it.returnedDamaged)}</td><td class="mono">${num(it.transferredIn - it.transferredOut)}</td><td class="mono"><b>${num(it.remainingGood)}</b></td><td class="mono">${num(it.remainingDamaged)}</td></tr>`).join('')}</tbody>
      </table>
    </div>`;
    window.print();
  }

  window.DKP = window.DKP || {};
  window.DKP.reps = async function renderReps(main) {
    ensureStyles();
    let activeTab = 'overview';
    let selectedRouteRepId = '';
    let dayMapRepId = '';
    let dayMapDate = todayIso();
    let attRepId = '';
    let attDate = '';
    let dash = null;
    let reqData = { requests: [], transfers: [], returns: [], creditRequests: [] };
    let settlements = [];
    let liveTimer = null;
    let liveAutoRefresh = false;
    function stopLiveTimer() {
      if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
    }
    const onRepsHashLeave = () => {
      if (!/^#reps(?:$|[/?])/.test(location.hash || '')) {
        stopLiveTimer();
        window.removeEventListener('hashchange', onRepsHashLeave);
      }
    };
    window.addEventListener('hashchange', onRepsHashLeave);

    async function reload() {
      main.innerHTML = DK().skeleton(4);
      const [d, r, s] = await Promise.all([
        api('/api/reps/dashboard'),
        api('/api/reps/requests'),
        api('/api/reps/settlements'),
      ]);
      dash = d;
      reqData = r;
      settlements = s.settlements || [];
      if (!selectedRouteRepId && dash.reps.length) selectedRouteRepId = dash.reps[0].id;
      if (!dayMapRepId && dash.reps.length) dayMapRepId = dash.reps[0].id;
      await paint();
    }

    function openRepForm(existing = null) {
      const s = dash.settings || {};
      const d = DK().dialog(`<form id="repForm" class="stack" style="gap:12px">
        <div class="row" style="align-items:center"><h2 style="margin:0">${existing ? `تعديل المندوب: ${esc(existing.name)}` : 'إضافة مندوب / مندوبة مبيعات'}</h2><span class="spacer"></span><button class="btn sm" type="button" data-close>إغلاق</button></div>
        <div class="rep-form-grid">
          <label class="field">اسم المندوب / المندوبة<input name="name" required maxlength="80" value="${esc(existing?.name || '')}" placeholder="مثال: سارة أحمد"></label>
          <label class="field">رقم الهاتف<input name="phone" class="ltr" maxlength="30" value="${esc(existing?.phone || '')}" placeholder="010..."></label>
          <label class="field">المركبة / خط التوزيع<input name="vehicle" maxlength="60" value="${esc(existing?.vehicle || '')}" placeholder="مثال: قطاع وسط البلد"></label>
          <label class="field">هدف المبيعات اليومي<input name="dailyTarget" type="number" step="0.01" min="0" value="${esc(existing?.dailyTarget ?? 0)}"></label>
          <label class="field">نسبة العمولة من التحصيل الفعلي (%)<input name="commissionRate" type="number" step="0.1" min="0" max="100" value="${esc(existing?.commissionRate ?? s.defaultCommissionRate ?? 2)}"></label>
          <label class="field">الحد الأقصى للخصم المسموح (%)<input name="maxDiscountPercent" type="number" step="0.1" min="0" max="100" value="${esc(existing?.maxDiscountPercent ?? s.defaultMaxDiscountPercent ?? 5)}"></label>
          ${!existing ? `
            <label class="field">اسم الدخول على الموبايل (اختياري)<input name="userName" maxlength="40" placeholder="اتركه فارغًا ليكون بنفس الاسم"></label>
            <label class="field">رقم سري PIN للدخول (6-8 أرقام)<input name="pin" class="ltr mono" pattern="\\d{6,8}" maxlength="8" placeholder="6 أرقام على الأقل"></label>
          ` : ''}
        </div>
        <div class="reps-checks">
          <label><input type="checkbox" name="separateDamaged" ${(existing ? existing.separateDamaged : s.separateDamaged) ? 'checked' : ''}> فصل المرتجع التالف والمنتهي في عهدة مستقلة</label>
          <label><input type="checkbox" name="requireOwnerApprovalForDamaged" ${(existing ? existing.requireOwnerApprovalForDamaged : s.requireOwnerApprovalForDamaged) ? 'checked' : ''}> اشتراط موافقة المالك قبل قبول المرتجع التالف</label>
          <label><input type="checkbox" name="strictVarianceLock" ${(existing ? existing.strictVarianceLock : s.strictVarianceLock) ? 'checked' : ''}> قفل صارم يمنع إغلاق التسوية عند وجود فرق غير مفسّر</label>
        </div>
        <div class="err small" id="repFormErr"></div>
        <div class="row"><button class="btn primary" type="submit">${existing ? 'حفظ التعديلات' : 'إنشاء المندوب وعهدته'}</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
      </form>`, true);
      d.querySelector('#repForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        const body = {
          name: f.name.value.trim(),
          phone: f.phone.value.trim(),
          vehicle: f.vehicle.value.trim(),
          dailyTarget: f.dailyTarget.value,
          commissionRate: f.commissionRate.value,
          maxDiscountPercent: f.maxDiscountPercent.value,
          separateDamaged: f.separateDamaged.checked,
          requireOwnerApprovalForDamaged: f.requireOwnerApprovalForDamaged.checked,
          strictVarianceLock: f.strictVarianceLock.checked,
        };
        if (!existing && f.pin.value.trim()) {
          body.pin = f.pin.value.trim();
          body.userName = f.userName.value.trim() || body.name;
        }
        try {
          if (existing) await api(`/api/reps/${existing.id}`, { method: 'PUT', body });
          else await api('/api/reps', { method: 'POST', body });
          d.close();
          toast(existing ? 'تم تحديث بيانات المندوب' : 'تم إنشاء المندوب ومخزن عهدته بنجاح');
          await reload();
        } catch (err) {
          d.querySelector('#repFormErr').textContent = err.message;
        }
      };
    }

    async function openPairingModal(rep) {
      try {
        const out = await api(`/api/reps/${rep.id}/pair`, { method: 'POST', body: { label: `موبايل ${rep.name}`, baseUrl: location.origin } });
        const qrData = out.qrPayload || out.pairing?.qrPayload || JSON.stringify({ url: location.origin, code: out.code || out.pairing?.code, repId: rep.id });
        const code = out.code || out.pairing?.code || '';
        const exp = out.expiresAt || out.pairing?.expiresAt || '';
        const qrUrl = `/api/public/qr.svg?data=${encodeURIComponent(qrData)}`;
        const d = DK().dialog(`<div class="stack" style="gap:12px">
          <div class="row" style="align-items:center"><h2 style="margin:0">ربط موبايل: ${esc(rep.name)}</h2><span class="spacer"></span><button class="btn sm" type="button" data-close>إغلاق</button></div>
          <p class="small muted" style="margin:0">افتح تطبيق المندوبات على موبايل الأندرويد، امسح هذا الرمز (أو أدخل الكود أدناه) مع الرقم السري PIN الخاص بحساب المندوبة. ربط جهاز جديد يلغي الجهاز السابق تلقائيًا.</p>
          ${out.publicUrl ? '' : '<p class="small err" style="margin:0">مفيش رابط إنترنت ثابت: الربط ده هيشتغل على شبكة المحل بس.</p>'}
          ${out.appUrl ? `<div class="reps-qr-box"><b>١) أول مرة: امسح بكاميرا الموبايل لتنزيل التطبيق</b><img src="/api/public/qr.svg?data=${encodeURIComponent(out.appUrl)}" alt="QR تنزيل التطبيق"></div>` : ''}
          ${out.publicUrl ? `<p class="small muted" style="margin:0">آيفون أو من غير تطبيق: <span class="ltr">${esc(out.publicUrl)}/#rep</span> ثم الدخول باسم المندوب والـ PIN.</p>` : ''}
          <div class="reps-qr-box">
            <b>٢) امسح من جوه التطبيق للربط</b>
            <img src="${esc(qrUrl)}" alt="QR ربط الموبايل">
            <div class="reps-pair-code">${esc(code)}</div>
            <div class="small muted">صالح حتى: ${dt(exp)}</div>
          </div>
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <button class="btn sm" type="button" id="copyPairCode">نسخ الكود</button>
            <span class="spacer"></span>
            <button class="btn primary sm" type="button" data-close>تم</button>
          </div>
        </div>`);
        d.querySelector('#copyPairCode').onclick = () => { navigator.clipboard?.writeText(String(code)); toast('تم نسخ كود الربط'); };
      } catch (err) {
        toast(err.message);
      }
    }

    async function openInventoryModal(repId) {
      const res = await api(`/api/reps/${repId}/inventory`);
      const items = res.items || [];
      const d = DK().dialog(`<div class="stack" style="gap:12px">
        <div class="row" style="align-items:center">
          <div><h2 style="margin:0">عهدة ${esc(res.rep.name)}</h2><div class="rep-meta-line">${esc(res.rep.code)} · قيمة المتبقي بالتكلفة: ${num(res.totals.stockValueAtCost)} ${esc(cur())} · بسعر البيع: ${num(res.totals.stockValueAtPrice)} ${esc(cur())}</div></div>
          <span class="spacer"></span>
          <button class="btn sm" type="button" id="invPrint">طباعة الكشف</button>
          <button class="btn sm" type="button" data-close>إغلاق</button>
        </div>
        ${items.length ? `<div class="reps-tbl-wrap"><table class="reps-tbl">
          <thead><tr><th>الصنف</th><th>الوحدة</th><th>المستلم</th><th>المباع</th><th>مرتجع سليم</th><th>تالف</th><th>محوّل</th><th>المتبقي سليم</th><th>المتبقي تالف</th></tr></thead>
          <tbody>${items.map((it) => `<tr>
            <td><b>${esc(it.name)}</b></td>
            <td>${esc(it.unit)}</td>
            <td class="mono">${num(it.received)}</td>
            <td class="mono">${num(it.sold)}</td>
            <td class="mono">${num(it.returnedGood)}</td>
            <td class="mono">${num(it.returnedDamaged)}</td>
            <td class="mono">${num(it.transferredIn - it.transferredOut)}</td>
            <td class="mono"><b>${num(it.remainingGood)}</b></td>
            <td class="mono" style="color:${it.remainingDamaged > 0 ? 'var(--bad,#dc2626)' : 'inherit'}">${num(it.remainingDamaged)}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="muted small" style="margin:12px 0">لا توجد بضاعة حاليًا في عهدة هذا المندوب.</p>'}
      </div>`, true);
      d.querySelector('#invPrint').onclick = () => printInventorySheet(res.rep, items);
    }

    async function openSettlementModal(repId) {
      const prev = await api(`/api/reps/${repId}/settlement/preview`);
      const m = prev.metrics;
      const inv = prev.inventory || [];
      const d = DK().dialog(`<form id="settleForm" class="stack" style="gap:12px">
        <div class="row" style="align-items:center">
          <div><h2 style="margin:0">تسوية يومية: ${esc(prev.rep.name)}</h2><div class="rep-meta-line">${num(m.invoicesCount)} فاتورة · نسبة العمولة: ${num(m.commissionRate)}% من التحصيل الفعلي ${prev.rep.strictVarianceLock ? '· القفل الصارم مفعّل' : ''}</div></div>
          <span class="spacer"></span><button class="btn sm" type="button" data-close>إغلاق</button>
        </div>
        <div class="grid2" style="gap:10px">
          <div class="kpi"><small>المبيعات النقدية + الدفعات المقدمة</small><b class="mono">${money(m.cashSales + m.downPayments)}</b></div>
          <div class="kpi"><small>تحصيل مديونيات نقدي</small><b class="mono">${money(m.collectionsCash)}</b></div>
          <div class="kpi"><small>مصروفات الطريق / المرتجعات النقدية</small><b class="mono">${num(m.expensesTotal)} / ${num(m.cashReturns)}</b></div>
          <div class="kpi"><small>الكاش المتوقع توريده</small><b class="mono" id="stExp">${money(m.expectedCash)}</b></div>
        </div>
        <div class="rep-form-grid">
          <label class="field">الكاش المسلّم فعليًا (${esc(cur())})<input name="actualCash" type="number" step="0.01" min="0" value="${esc(m.expectedCash)}" required></label>
          <label class="field">التعامل مع البضاعة السليمة المتبقية<select name="returnMode"><option value="return_all">إرجاع كل المتبقي للمخزن الرئيسي</option><option value="carry_over">ترحيل المتبقي كرصيد لليوم التالي</option></select></label>
        </div>
        <div class="small" id="cashDiffInfo">الفرق: <b class="mono">0</b> · العمولة المستحقة تلقائيًا: <b class="mono">${num(m.commissionDue)} ${esc(cur())}</b></div>
        ${inv.length ? `<div class="reps-tbl-wrap" style="max-height:220px"><table class="reps-tbl">
          <thead><tr><th>الصنف</th><th>الدفتري (سليم)</th><th>الجرد الفعلي</th><th>التالف</th></tr></thead>
          <tbody>${inv.map((it) => `<tr><td>${esc(it.name)}</td><td class="mono">${num(it.remainingGood)} ${esc(it.unit)}</td><td><input type="number" step="0.001" min="0" data-count-pid="${esc(it.productId)}" value="${esc(it.remainingGood)}" style="width:100px"></td><td class="mono">${num(it.remainingDamaged)}</td></tr>`).join('')}</tbody>
        </table></div>` : ''}
        <div class="reps-checks">
          <label><input type="checkbox" name="returnDamaged" checked> تسليم البضاعة التالفة والمنتهية لمخزن التالف الرئيسي</label>
          <label><input type="checkbox" name="payCommissionNow" checked> صرف عمولة التحصيل (${num(m.commissionDue)} ${esc(cur())}) فورًا من الصندوق</label>
          <label><input type="checkbox" name="writeOffShortage"> تحميل عجز الكاش كمصروف خسارة/عجز جرد بدلًا من رصيد المندوب</label>
          <label><input type="checkbox" name="approveVariance"> موافقة المالك على الفروقات (مطلوبة مع القفل الصارم عند وجود فرق)</label>
        </div>
        <label class="field">ملاحظة المراجعة / تفسير أي فرق<textarea name="note" rows="2" maxlength="300" placeholder="تظهر في سند التسوية المطبوع"></textarea></label>
        <div class="err small" id="settleErr"></div>
        <div class="row"><button class="btn primary" type="submit">اعتماد التسوية وإصدار السند</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
      </form>`, true);

      const cashIn = d.querySelector('input[name="actualCash"]');
      const diffInfo = d.querySelector('#cashDiffInfo');
      cashIn.oninput = () => {
        const diff = Math.round(((Number(cashIn.value) || 0) - m.expectedCash) * 100) / 100;
        const label = diff < -0.009 ? 'عجز' : diff > 0.009 ? 'زيادة' : 'مطابق';
        diffInfo.innerHTML = `الفرق (${label}): <b class="mono" style="color:${diff < 0 ? 'var(--bad,#dc2626)' : diff > 0 ? '#059669' : 'inherit'}">${num(diff)} ${esc(cur())}</b> · العمولة المستحقة تلقائيًا: <b class="mono">${num(m.commissionDue)} ${esc(cur())}</b>`;
      };

      d.querySelector('#settleForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        const stockCounts = [...d.querySelectorAll('[data-count-pid]')].map((el) => ({
          productId: el.dataset.countPid,
          actualQty: Number(el.value),
        }));
        try {
          const out = await api(`/api/reps/${repId}/settlement/close`, {
            method: 'POST',
            body: {
              actualCash: Number(f.actualCash.value),
              returnMode: f.returnMode.value,
              returnDamaged: f.returnDamaged.checked,
              payCommissionNow: f.payCommissionNow.checked,
              writeOffShortage: f.writeOffShortage.checked,
              approveVariance: f.approveVariance.checked,
              note: f.note.value.trim(),
              stockCounts,
            },
          });
          d.close();
          toast(`تمت التسوية #${out.settlement.no} بنجاح`);
          printSettlementVoucher(out.settlement);
          await reload();
        } catch (err) {
          d.querySelector('#settleErr').textContent = err.message;
        }
      };
    }

    async function paintRouteTab(container) {
      if (!dash.reps.length) {
        container.innerHTML = '<div class="card empty"><b>أضف مندوبًا أولًا لتعيين خط السير.</b></div>';
        return;
      }
      const routeData = await api(`/api/reps/${selectedRouteRepId}/route`);
      const assignedIds = new Set((routeData.stops || []).map((s) => s.id));
      const allCustomers = dash.customers || [];

      container.innerHTML = `<div class="stack" style="gap:14px">
        <div class="row" style="align-items:center;flex-wrap:wrap;gap:10px">
          <label class="field" style="min-width:240px;margin:0">اختيار المندوب<select id="rtRepSel">${dash.reps.map((r) => `<option value="${esc(r.id)}" ${r.id === selectedRouteRepId ? 'selected' : ''}>${esc(r.name)} (${esc(r.code)})</option>`).join('')}</select></label>
          <span class="spacer"></span>
          <span class="small muted">عملاء خط السير: <b>${num((routeData.stops || []).length)}</b> · زيارات مسجلة: <b>${num((routeData.visits || []).length)}</b></span>
        </div>
        <div class="grid2" style="gap:14px;align-items:start">
          <div class="card stack" style="gap:10px">
            <h3 style="margin:0">تخصيص العملاء للمندوب</h3>
            ${allCustomers.length ? allCustomers.map((c) => `<label class="row" style="padding:6px 0;border-bottom:1px solid var(--line);cursor:pointer;gap:8px">
              <input type="checkbox" data-assign-cid="${esc(c.id)}" ${assignedIds.has(c.id) ? 'checked' : ''}>
              <span><b>${esc(c.name)}</b> <span class="small muted">· ${esc(c.phone || 'بدون هاتف')} · رصيد: ${num(c.balance)}</span></span>
            </label>`).join('') : '<p class="small muted">لا يوجد عملاء مسجلون بعد. يمكن للمندوب إضافة عملاء مباشرة من موبايله.</p>'}
          </div>
          <div class="card stack" style="gap:10px">
            <h3 style="margin:0">آخر الزيارات الميدانية</h3>
            ${(routeData.visits || []).length ? (routeData.visits || []).slice(0, 20).map((v) => {
              const outLabel = v.outcome === 'sale' ? 'تم بيع' : v.outcome === 'collection' ? 'تحصيل' : v.outcome === 'return' ? 'مرتجع' : `عدم بيع (${v.reason})`;
              const mapUrl = osmLink(v.geo);
              return `<div style="padding:8px 0;border-bottom:1px solid var(--line)">
                <div class="row"><b>${esc(v.partyName)}</b><span class="spacer"></span><span class="small">${esc(outLabel)}</span></div>
                <div class="rep-meta-line">${dt(v.createdAt)}${v.note ? ` · ${esc(v.note)}` : ''}${mapUrl ? ` · <a href="${mapUrl}" target="_blank" rel="noopener">عرض على الخريطة</a>` : ''}</div>
              </div>`;
            }).join('') : '<p class="small muted">لا توجد زيارات مسجلة لهذا المندوب حتى الآن.</p>'}
          </div>
        </div>
      </div>`;

      container.querySelector('#rtRepSel').onchange = (e) => { selectedRouteRepId = e.target.value; paint(); };
      container.querySelectorAll('[data-assign-cid]').forEach((cb) => {
        cb.onchange = async () => {
          try {
            await api(`/api/reps/${selectedRouteRepId}/customers`, { method: 'POST', body: { partyId: cb.dataset.assignCid, assigned: cb.checked } });
            toast(cb.checked ? 'تم إضافة العميل لخط السير' : 'تم إزالة العميل من خط السير');
            await reload();
          } catch (err) {
            cb.checked = !cb.checked;
            toast(err.message);
          }
        };
      });
    }

    async function paintLiveMapTab(container) {
      container.innerHTML = `<div class="stack" style="gap:12px">
        <div class="row" style="align-items:center;flex-wrap:wrap;gap:8px">
          <div class="reps-legend">
            <span><i style="background:#059669"></i> في يوم العمل</span>
            <span><i style="background:#64748b"></i> خارج العمل</span>
            <span><i style="background:#dc2626"></i> طوارئ / موقع وهمي</span>
          </div>
          <span class="spacer"></span>
          <label class="small row" style="gap:5px;cursor:pointer;white-space:nowrap"><input type="checkbox" id="liveAutoCb" ${liveAutoRefresh ? 'checked' : ''}> تحديث تلقائي (30 ث)</label>
          <button class="btn sm" type="button" id="refreshLiveMap">تحديث الموقع الآن</button>
        </div>
        <div id="liveMapCanvas"></div>
        <div id="liveSosBox"></div>
        <div id="liveRepsTable"></div>
      </div>`;
      const data = await api('/api/reps/map/live');
      const liveReps = data.reps || [];
      const markers = liveReps.filter((r) => r.lastLocation).map((r) => ({
        lat: r.lastLocation.lat,
        lng: r.lastLocation.lng,
        label: r.name,
        short: String(r.name || '?').trim().slice(0, 1),
        color: (r.hasActiveSos || r.mockLocationLocked) ? '#dc2626' : (r.activeShift ? '#059669' : '#64748b'),
        title: `${r.name} (${r.code})`,
        subtitle: `${r.activeShift ? 'في يوم العمل منذ ' + hm(r.activeShift.startedAt) : 'خارج يوم العمل'} · آخر تحديث: ${dt(r.lastLocation.capturedAt || r.lastLocation.at)}${r.lastLocation.battery != null ? ` · البطارية ${r.lastLocation.battery}%` : ''}${r.mockLocationLocked ? ' · محظور بسبب موقع وهمي' : ''}`,
      }));
      window.DKOsmMap?.render(container.querySelector('#liveMapCanvas'), { markers, fit: true });

      const sosActive = data.sosActive || [];
      if (sosActive.length) {
        container.querySelector('#liveSosBox').innerHTML = `<div class="reps-alerts">${sosActive.map((s) => `<div class="reps-alert bad">
          <span style="flex:1"><b>نداء طوارئ نشط — ${esc(s.repName)}</b> · ${dt(s.createdAt)}${s.note ? ` · ${esc(s.note)}` : ''}${osmLink(s.geo) ? ` · <a href="${osmLink(s.geo)}" target="_blank" rel="noopener">فتح الموقع</a>` : ''}</span>
          <button class="btn sm danger" type="button" data-res-sos="${esc(s.id)}">إنهاء حالة الطوارئ</button>
        </div>`).join('')}</div>`;
        container.querySelectorAll('[data-res-sos]').forEach((b) => (b.onclick = async () => {
          await api(`/api/reps/sos/${b.dataset.resSos}/resolve`, { method: 'POST', body: {} });
          toast('تم إغلاق تنبيه الطوارئ');
          paintLiveMapTab(container);
        }));
      }

      container.querySelector('#liveRepsTable').innerHTML = liveReps.length
        ? `<div class="reps-tbl-wrap"><table class="reps-tbl">
          <thead><tr><th>المندوب</th><th>الحالة</th><th>آخر تحديث GPS</th><th>البطارية</th><th>موقع وهمي</th><th></th></tr></thead>
          <tbody>${liveReps.map((r) => `<tr>
            <td><b>${esc(r.name)}</b> <span class="muted small">(${esc(r.code)})</span></td>
            <td><span class="reps-status-dot ${r.hasActiveSos || r.mockLocationLocked ? 'bad' : r.activeShift ? 'on' : 'off'}"></span> ${r.activeShift ? 'يعمل الآن' : 'متوقف'}</td>
            <td>${r.lastLocation ? dt(r.lastLocation.capturedAt || r.lastLocation.at) : 'لا توجد إشارة بعد'}</td>
            <td class="mono">${r.lastLocation?.battery != null ? `${num(r.lastLocation.battery)}%` : '—'}</td>
            <td style="color:${r.mockLocationLocked ? 'var(--bad,#dc2626)' : 'inherit'}">${r.mockLocationLocked ? 'مكتشف (موقوف)' : 'سليم'}</td>
            <td>${r.lastLocation ? `<a class="small" href="${osmLink(r.lastLocation)}" target="_blank" rel="noopener">خريطة</a>` : '—'}</td>
          </tr>`).join('')}</tbody>
        </table></div>`
        : '<div class="card empty"><b>لا يوجد مندوبون نشطون.</b></div>';

      container.querySelector('#refreshLiveMap').onclick = () => paintLiveMapTab(container).catch((e) => toast(e.message));
      const syncLiveTimer = () => {
        stopLiveTimer();
        if (!liveAutoRefresh) return;
        liveTimer = setInterval(() => {
          const canvas = container.querySelector('#liveMapCanvas');
          if (!canvas || !document.body.contains(canvas) || activeTab !== 'live') {
            stopLiveTimer();
            return;
          }
          paintLiveMapTab(container).catch(() => {});
        }, 30000);
      };
      const autoCb = container.querySelector('#liveAutoCb');
      if (autoCb) {
        autoCb.onchange = () => {
          liveAutoRefresh = autoCb.checked;
          syncLiveTimer();
          toast(liveAutoRefresh ? 'تم تفعيل التحديث التلقائي كل 30 ثانية' : 'تم إيقاف التحديث التلقائي');
        };
      }
      syncLiveTimer();
    }

    async function paintDayMapTab(container) {
      container.innerHTML = `<div class="stack" style="gap:12px">
        <div class="row" style="align-items:end;flex-wrap:wrap;gap:10px">
          <label class="field" style="min-width:200px;margin:0">المندوب<select id="dmRepSel"><option value="">كل المناديب</option>${dash.reps.map((r) => `<option value="${esc(r.id)}" ${r.id === dayMapRepId ? 'selected' : ''}>${esc(r.name)} (${esc(r.code)})</option>`).join('')}</select></label>
          <label class="field" style="min-width:170px;margin:0">اليوم<input id="dmDate" type="date" value="${esc(dayMapDate)}"></label>
          <button class="btn sm primary" type="button" id="dmLoadBtn" style="min-height:40px">عرض</button>
          <span class="spacer"></span>
          <div class="reps-legend">
            <span><i style="background:#059669"></i> فاتورة بيع</span>
            <span><i style="background:#2563eb"></i> زيارة</span>
            <span><i style="background:#dc2626"></i> طوارئ SOS</span>
          </div>
        </div>
        <div id="dayMapCanvas"></div>
        <div id="daySalesList"></div>
      </div>`;
      const q = new URLSearchParams({ date: dayMapDate });
      if (dayMapRepId) q.set('repId', dayMapRepId);
      const res = await api(`/api/reps/map/day?${q.toString()}`);

      const polylines = [];
      const trackByRep = new Map();
      for (const pt of (res.track || [])) {
        if (!trackByRep.has(pt.repId)) trackByRep.set(pt.repId, []);
        trackByRep.get(pt.repId).push({ lat: pt.lat, lng: pt.lng });
      }
      const routeColors = ['#059669', '#0284c7', '#7c3aed', '#b45309'];
      let ci = 0;
      for (const pts of trackByRep.values()) {
        if (pts.length >= 2) polylines.push({ color: routeColors[ci++ % routeColors.length], points: pts });
      }

      const markers = [];
      for (const s of (res.sales || [])) {
        if (!s.geo) continue;
        markers.push({
          lat: s.geo.lat, lng: s.geo.lng, color: '#059669', short: 'ب',
          label: `#${s.no} · ${num(s.total)}`,
          title: `فاتورة #${s.no} — ${s.customer}`,
          subtitle: `${s.repName || ''} · ${hm(s.at)} · ${num(s.total)} ${cur()} (${s.method === 'credit' ? 'آجل' : s.method === 'cash' ? 'نقدي' : 'تحويل'})${s.distanceFromCustomerM != null ? ` · بُعد ${num(s.distanceFromCustomerM)} م` : ''}`,
        });
      }
      for (const v of (res.visits || [])) {
        if (!v.geo) continue;
        markers.push({
          lat: v.geo.lat, lng: v.geo.lng, color: '#2563eb', short: 'ز', showLabel: false,
          label: v.partyName,
          title: `زيارة: ${v.partyName}`,
          subtitle: `${v.repName || ''} · ${hm(v.at)} · ${v.outcome === 'no_sale' ? `عدم بيع: ${v.reason}` : v.outcome}`,
        });
      }
      for (const e of (res.sos || [])) {
        if (!e.geo) continue;
        markers.push({
          lat: e.geo.lat, lng: e.geo.lng, color: '#dc2626', short: '!',
          label: `طوارئ ${e.repName}`,
          title: `نداء طوارئ — ${e.repName}`,
          subtitle: `${hm(e.createdAt)}${e.note ? ' · ' + e.note : ''}`,
        });
      }

      window.DKOsmMap?.render(container.querySelector('#dayMapCanvas'), { markers, polylines, fit: true });

      const sales = res.sales || [];
      container.querySelector('#daySalesList').innerHTML = `<div class="card stack" style="gap:8px">
        <h3 style="margin:0">فواتير يوم ${esc(dayMapDate)} (${num(sales.length)}) · نقاط المسار: ${num((res.track || []).length)}</h3>
        ${sales.length ? `<div class="reps-tbl-wrap"><table class="reps-tbl">
          <thead><tr><th>#</th><th>الوقت</th><th>المندوب</th><th>العميل</th><th>الإجمالي</th><th>الدفع</th><th>الموقع</th></tr></thead>
          <tbody>${sales.map((s) => `<tr>
            <td class="mono">${num(s.no)}</td>
            <td>${hm(s.at)}</td>
            <td>${esc(s.repName || '—')}</td>
            <td>${esc(s.customer)}</td>
            <td class="mono">${num(s.total)}</td>
            <td>${s.method === 'credit' ? 'آجل' : s.method === 'cash' ? 'نقدي' : 'تحويل'}</td>
            <td>${s.geo ? `<a href="${osmLink(s.geo)}" target="_blank" rel="noopener">عرض (${s.distanceFromCustomerM != null ? `${num(s.distanceFromCustomerM)}م` : 'مسجل'})</a>` : '<span class="muted">بدون GPS</span>'}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="small muted" style="margin:0">لا توجد مبيعات مسجلة في هذا اليوم.</p>'}
      </div>`;

      container.querySelector('#dmLoadBtn').onclick = () => {
        dayMapRepId = container.querySelector('#dmRepSel').value;
        dayMapDate = container.querySelector('#dmDate').value || todayIso();
        paintDayMapTab(container);
      };
    }

    async function paintRiskTab(container) {
      const res = await api('/api/reps/risk');
      const items = res.items || [];
      const events = res.events || [];
      const KIND_LABELS = {
        mock_location: 'موقع وهمي (Fake GPS)',
        device_mismatch: 'محاولة من جهاز غير مربوط',
        impossible_jump: 'قفزة موقع غير منطقية',
        far_from_customer: 'بيع بعيد عن العميل',
        damaged_return: 'مرتجع تالف',
        cash_shortage: 'عجز كاش',
      };
      container.innerHTML = `<div class="stack" style="gap:14px">
        ${items.length ? `<div class="reps-tbl-wrap"><table class="reps-tbl">
          <thead><tr><th>المندوب</th><th>درجة الخطر</th><th>المستوى</th><th>أبرز المؤشرات</th></tr></thead>
          <tbody>${items.map((it) => `<tr>
            <td><b>${esc(it.repName)}</b>${it.activeSos ? ' · <b style="color:#dc2626">طوارئ نشطة</b>' : ''}</td>
            <td class="mono"><b>${num(it.score)}</b>/100<span class="reps-risk-bar"><b style="width:${Math.min(100, it.score)}%;background:${riskColor(it.score)}"></b></span></td>
            <td style="color:${riskColor(it.score)};font-weight:600">${riskLabel(it.score)}</td>
            <td style="white-space:normal;min-width:260px">${(it.reasons || []).length ? it.reasons.map((rs) => esc(rs)).join(' · ') : '<span class="muted">لا توجد مؤشرات مريبة</span>'}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<div class="card empty"><b>لا توجد بيانات رصد بعد.</b></div>'}

        <div class="card stack" style="gap:8px">
          <h3 style="margin:0">سجل الأحداث المرصودة (${num(events.length)})</h3>
          ${events.length ? `<div class="reps-tbl-wrap"><table class="reps-tbl">
            <thead><tr><th>الوقت</th><th>المندوب</th><th>النوع</th><th>التفاصيل</th><th>الموقع</th></tr></thead>
            <tbody>${events.slice(0, 60).map((ev) => `<tr>
              <td>${dt(ev.at)}</td>
              <td>${esc(ev.repName || '—')}</td>
              <td>${esc(KIND_LABELS[ev.kind] || ev.kind || 'حدث')}</td>
              <td style="white-space:normal;min-width:240px">${esc(ev.message || '')}</td>
              <td>${osmLink(ev.geo) ? `<a href="${osmLink(ev.geo)}" target="_blank" rel="noopener">خريطة</a>` : '—'}</td>
            </tr>`).join('')}</tbody>
          </table></div>` : '<p class="small muted" style="margin:0">لا توجد أحداث أمنية أو مخالفات مسجلة.</p>'}
        </div>
      </div>`;
    }

    async function paintAttendanceTab(container) {
      const q = new URLSearchParams();
      if (attRepId) q.set('repId', attRepId);
      if (attDate) q.set('date', attDate);
      const res = await api(`/api/reps/attendance?${q.toString()}`);
      const shifts = res.shifts || [];
      container.innerHTML = `<div class="stack" style="gap:12px">
        <div class="row" style="align-items:end;flex-wrap:wrap;gap:10px">
          <label class="field" style="min-width:200px;margin:0">المندوب<select id="attRepSel"><option value="">الكل</option>${dash.reps.map((r) => `<option value="${esc(r.id)}" ${r.id === attRepId ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
          <label class="field" style="min-width:170px;margin:0">التاريخ<input id="attDate" type="date" value="${esc(attDate)}"></label>
          <button class="btn sm primary" type="button" id="attFilterBtn" style="min-height:40px">تصفية</button>
          ${attDate || attRepId ? `<button class="btn sm" type="button" id="attClearBtn" style="min-height:40px">مسح</button>` : ''}
        </div>
        ${shifts.length ? `<div class="reps-tbl-wrap"><table class="reps-tbl">
          <thead><tr><th>التاريخ</th><th>المندوب</th><th>بدأت</th><th>انتهت</th><th>المدة</th><th>الفواتير</th><th>المبيعات</th><th>الموقع</th></tr></thead>
          <tbody>${shifts.map((s) => `<tr>
            <td class="mono">${esc(s.date)}</td>
            <td><b>${esc(s.repName)}</b></td>
            <td>${hm(s.startedAt)}</td>
            <td>${s.endedAt ? hm(s.endedAt) : '<b style="color:#059669">يعمل الآن</b>'}</td>
            <td class="mono">${s.durationMinutes != null ? `${num(s.durationMinutes)} د` : '—'}</td>
            <td class="mono">${num(s.salesCount || 0)}</td>
            <td class="mono">${num(s.salesTotal || 0)}</td>
            <td>${osmLink(s.startGeo) ? `<a href="${osmLink(s.startGeo)}" target="_blank" rel="noopener">البداية</a>` : '—'}${osmLink(s.endGeo) ? ` · <a href="${osmLink(s.endGeo)}" target="_blank" rel="noopener">النهاية</a>` : ''}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<div class="card empty"><b>لا توجد ورديات حضور مسجلة.</b></div>'}
      </div>`;
      container.querySelector('#attFilterBtn').onclick = () => {
        attRepId = container.querySelector('#attRepSel').value;
        attDate = container.querySelector('#attDate').value;
        paintAttendanceTab(container);
      };
      const clr = container.querySelector('#attClearBtn');
      if (clr) clr.onclick = () => { attRepId = ''; attDate = ''; paintAttendanceTab(container); };
    }

    async function paintAlertsTab(container) {
      const res = await api('/api/reps/alerts');
      const alerts = res.alerts || [];
      container.innerHTML = `<div class="stack" style="gap:8px">
        ${alerts.length ? alerts.map((al) => `<div class="reps-alert ${al.severity === 'bad' ? 'bad' : al.severity === 'warn' ? 'warn' : ''}">
          <span style="flex:1"><b>${al.kind === 'sos' ? 'طوارئ: ' : al.kind === 'mock_location' ? 'موقع وهمي: ' : ''}</b>${esc(al.message)}${osmLink(al.geo) ? ` · <a href="${osmLink(al.geo)}" target="_blank" rel="noopener">خريطة</a>` : ''}</span>
          <span class="xs muted">${dt(al.at)}</span>
          ${!al.read ? `<button class="btn xs" type="button" data-ra="${esc(al.id)}">تمت القراءة</button>` : '<span class="xs muted">مقروء</span>'}
        </div>`).join('') : '<div class="card empty"><b>لا توجد تنبيهات.</b></div>'}
      </div>`;
      container.querySelectorAll('[data-ra]').forEach((b) => (b.onclick = async () => {
        await api(`/api/reps/alerts/${b.dataset.ra}/read`, { method: 'POST', body: {} });
        await paintAlertsTab(container);
      }));
    }

    async function paint() {
      const t = dash.totals;
      const pc = dash.pendingCounts;
      const pendTotal = (pc.stockRequests || 0) + (pc.transfers || 0) + (pc.damagedReturns || 0) + (pc.creditRequests || 0);
      const unreadAlerts = (dash.alerts || []).length;

      main.innerHTML = `<div class="page stack" style="gap:16px">
        <div class="row" style="align-items:center;flex-wrap:wrap;gap:10px">
          <div>
            <h1 style="margin:0">إدارة المناديب والمندوبات</h1>
            <div class="rep-meta-line">${num(t.repsCount)} مندوب نشط · يعمل الآن: ${num(t.activeShiftsCount || 0)} · خطورة عالية: ${num(t.highRiskCount || 0)}</div>
          </div>
          <span class="spacer"></span>
          <a class="btn sm" href="/guide" target="_blank" rel="noopener">دليل التثبيت</a>
          <a class="btn sm" href="#rep">فتح واجهة المندوب</a>
          <button class="btn primary sm" type="button" id="addRepBtn">+ إضافة مندوب</button>
        </div>

        <div class="grid4" style="gap:12px">
          <div class="kpi"><small>بضاعة في عهدة المناديب</small><b class="mono">${num(t.stockUnitsInField)} وحدة</b><div class="rep-meta-line">تالف: ${num(t.damagedUnitsInField)} · ${num(t.stockValueInField)} ${esc(cur())}</div></div>
          <div class="kpi"><small>مبيعات الفترة الحالية</small><b class="mono">${money(t.salesTotal)}</b><div class="rep-meta-line">يعمل الآن: ${num(t.activeShiftsCount || 0)}</div></div>
          <div class="kpi"><small>الكاش المتوقع توريده</small><b class="mono">${money(t.expectedCash)}</b><div class="rep-meta-line">عمولات مستحقة: ${num(t.commissionDue)} ${esc(cur())}</div></div>
          <div class="kpi"><small>اعتمادات بانتظار قرارك</small><b class="mono">${num(pendTotal)}</b><div class="rep-meta-line">آجل ${num(pc.creditRequests || 0)} · بضاعة ${num(pc.stockRequests || 0)} · تحويل ${num(pc.transfers || 0)} · تالف ${num(pc.damagedReturns || 0)}</div></div>
        </div>

        ${unreadAlerts ? `<div class="reps-alerts">${dash.alerts.slice(0, 4).map((al) => `<div class="reps-alert ${al.severity === 'bad' ? 'bad' : al.severity === 'warn' ? 'warn' : ''}">
          <span style="flex:1">${esc(al.message)}${osmLink(al.geo) ? ` · <a href="${osmLink(al.geo)}" target="_blank" rel="noopener">عرض الموقع</a>` : ''}</span>
          <span class="xs muted">${dt(al.at)}</span>
          <button class="btn xs" type="button" data-read-alert="${esc(al.id)}">تمت القراءة</button>
        </div>`).join('')}</div>` : ''}

        <div class="reps-tabs" role="tablist">
          <button class="reps-tab ${activeTab === 'overview' ? 'active' : ''}" type="button" data-rtab="overview">المناديب والعهدة</button>
          <button class="reps-tab ${activeTab === 'approvals' ? 'active' : ''}" type="button" data-rtab="approvals">الاعتمادات (${num(pendTotal)})</button>
          <button class="reps-tab ${activeTab === 'live' ? 'active' : ''}" type="button" data-rtab="live">الموقع المباشر</button>
          <button class="reps-tab ${activeTab === 'day' ? 'active' : ''}" type="button" data-rtab="day">خريطة اليوم</button>
          <button class="reps-tab ${activeTab === 'risk' ? 'active' : ''}" type="button" data-rtab="risk">الرصد الذكي</button>
          <button class="reps-tab ${activeTab === 'attendance' ? 'active' : ''}" type="button" data-rtab="attendance">سجل الحضور</button>
          <button class="reps-tab ${activeTab === 'alerts' ? 'active' : ''}" type="button" data-rtab="alerts">التنبيهات (${num(unreadAlerts)})</button>
          <button class="reps-tab ${activeTab === 'routes' ? 'active' : ''}" type="button" data-rtab="routes">خطوط السير</button>
          <button class="reps-tab ${activeTab === 'settlements' ? 'active' : ''}" type="button" data-rtab="settlements">التسويات</button>
          <button class="reps-tab ${activeTab === 'settings' ? 'active' : ''}" type="button" data-rtab="settings">الإعدادات</button>
        </div>

        <div id="repsTabBody"></div>
      </div>`;

      main.querySelector('#addRepBtn').onclick = () => openRepForm(null);
      main.querySelectorAll('[data-rtab]').forEach((btn) => {
        btn.onclick = () => { stopLiveTimer(); activeTab = btn.dataset.rtab; paint(); };
      });
      main.querySelectorAll('[data-read-alert]').forEach((btn) => {
        btn.onclick = async () => {
          await api(`/api/reps/alerts/${btn.dataset.readAlert}/read`, { method: 'POST', body: {} });
          await reload();
        };
      });

      const body = main.querySelector('#repsTabBody');

      if (activeTab === 'overview') {
        if (!dash.reps.length) {
          body.innerHTML = `<div class="card empty"><b>لا يوجد مناديب مبيعات حتى الآن</b><p class="small muted">أضف أول مندوب لإنشاء مخزن عهدته السليمة والتالفة وحساب دخوله من الموبايل فورًا.</p><button class="btn primary" type="button" id="emptyAddRep">+ إضافة أول مندوب</button></div>`;
          body.querySelector('#emptyAddRep').onclick = () => openRepForm(null);
          return;
        }
        body.innerHTML = `<div class="reps-grid">${dash.reps.map((r) => {
          const score = r.risk?.score || 0;
          const isBound = Boolean(r.boundDevice?.label || r.boundDevice?.id || r.boundDeviceLabel);
          const devLabel = r.boundDevice?.label || r.boundDeviceLabel || '';
          const shiftOn = Boolean(r.activeShift);
          return `<div class="rep-card ${r.risk?.activeSos ? 'alert-sos' : ''}">
          <div class="row" style="align-items:flex-start">
            <div>
              <b style="font-size:16px">${esc(r.name)}</b>
              <div class="rep-meta-line">
                <span class="reps-status-dot ${r.mockLocationLocked || r.risk?.activeSos ? 'bad' : shiftOn ? 'on' : 'off'}"></span>
                <span>${r.mockLocationLocked ? 'موقع وهمي — البيع موقوف' : shiftOn ? `يعمل الآن منذ ${hm(r.activeShift.startedAt)}` : 'متوقف'}</span>
                · ${esc(r.code)}
              </div>
              <div class="rep-meta-line">${esc(r.vehicle || 'بدون مركبة')} · عمولة ${num(r.commissionRate)}% · خصم أقصى ${num(r.maxDiscountPercent)}%</div>
            </div>
            <span class="spacer"></span>
            <span class="small" style="color:${riskColor(score)};font-weight:600">خطر ${num(score)}</span>
          </div>
          <div class="rep-metrics">
            <div class="rep-m"><small>المتبقي (سليم)</small><b class="mono">${num(r.stockTotals.remainingGood)}</b></div>
            <div class="rep-m"><small>المباع</small><b class="mono">${num(r.stockTotals.sold)}</b></div>
            <div class="rep-m"><small>التالف</small><b class="mono" style="color:${r.stockTotals.remainingDamaged > 0 ? 'var(--bad,#dc2626)' : 'inherit'}">${num(r.stockTotals.remainingDamaged)}</b></div>
            <div class="rep-m"><small>مبيعات الفترة</small><b class="mono">${num(r.metrics.salesTotal)}</b></div>
            <div class="rep-m"><small>الكاش المتوقع</small><b class="mono">${num(r.metrics.expectedCash)}</b></div>
            <div class="rep-m"><small>العمولة</small><b class="mono">${num(r.metrics.commissionDue)}</b></div>
          </div>
          <div class="rep-meta-line">الجهاز: ${isBound ? `<b>${esc(devLabel || 'مربوط')}</b>` : 'غير مربوط'}${r.lastLocation ? ` · <a href="${osmLink(r.lastLocation)}" target="_blank" rel="noopener">آخر موقع</a>` : ''}${r.dailyTarget > 0 ? ` · الهدف: ${num(r.dailyTarget)}` : ''}</div>
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <button class="btn sm primary" type="button" data-inv="${esc(r.id)}">العهدة</button>
            <button class="btn sm" type="button" data-settle="${esc(r.id)}">تسوية</button>
            <button class="btn sm" type="button" data-pair="${esc(r.id)}">ربط موبايل (QR)</button>
            ${isBound ? `<button class="btn sm danger" type="button" data-revoke="${esc(r.id)}">إلغاء الجهاز</button>` : ''}
            <button class="btn sm" type="button" data-edit="${esc(r.id)}">تعديل</button>
          </div>
        </div>`;
        }).join('')}</div>`;
        body.querySelectorAll('[data-inv]').forEach((b) => (b.onclick = () => openInventoryModal(b.dataset.inv)));
        body.querySelectorAll('[data-settle]').forEach((b) => (b.onclick = () => openSettlementModal(b.dataset.settle)));
        body.querySelectorAll('[data-pair]').forEach((b) => (b.onclick = () => openPairingModal(dash.reps.find((x) => x.id === b.dataset.pair))));
        body.querySelectorAll('[data-revoke]').forEach((b) => (b.onclick = async () => {
          const rep = dash.reps.find((x) => x.id === b.dataset.revoke);
          const ok = await DK().confirmDialog(`هل تريد إلغاء ربط موبايل "${rep?.name || ''}" وإنهاء جلسته فورًا؟ (يُستخدم عند ضياع الموبايل أو تبديله)`);
          if (!ok) return;
          try {
            await api(`/api/reps/${b.dataset.revoke}/device/revoke`, { method: 'POST', body: {} });
            toast('تم إلغاء ربط الجهاز وإيقاف جلسته');
            await reload();
          } catch (err) { toast(err.message); }
        }));
        body.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => openRepForm(dash.reps.find((x) => x.id === b.dataset.edit))));
      } else if (activeTab === 'approvals') {
        const pendingCredits = (reqData.creditRequests || []).filter((x) => x.status === 'pending');
        const pendingReqs = (reqData.requests || []).filter((x) => x.status === 'requested');
        const pendingTrs = (reqData.transfers || []).filter((x) => x.status === 'requested');
        const pendingRets = (reqData.returns || []).filter((x) => x.status === 'pending_approval');

        body.innerHTML = `<div class="stack" style="gap:16px">
          <div class="card stack" style="gap:10px">
            <h3 style="margin:0">طلبات موافقة البيع الآجل (${num(pendingCredits.length)})</h3>
            ${pendingCredits.length ? pendingCredits.map((cr) => `<div style="border-top:1px solid var(--line);padding-top:10px;display:grid;gap:8px">
              <div class="row"><b>${esc(cr.repName)} — ${esc(cr.partyName || 'عميل')}</b><span class="spacer"></span><b class="mono">${num(cr.total)} ${esc(cur())}</b></div>
              <div class="rep-meta-line">المبلغ الآجل: <b class="mono">${num(cr.creditAmount)}</b> · المقدم: <span class="mono">${num(cr.paid || 0)}</span> · ${dt(cr.createdAt)}${osmLink(cr.geo) ? ` · <a href="${osmLink(cr.geo)}" target="_blank" rel="noopener">موقع البيع</a>` : ''}</div>
              <div class="small">${(cr.items || []).map((it) => `${esc(it.name || '')}: ${num(it.qty)} ${esc(it.unit || '')}`).join(' · ')}</div>
              ${(cr.creditOverrideMessage || cr.creditWarning) ? `<div class="reps-alert warn">${esc(cr.creditOverrideMessage || cr.creditWarning)}</div>` : ''}
              <div class="row" style="gap:6px"><button class="btn sm primary" type="button" data-app-cr="${esc(cr.id)}">اعتماد وإصدار الفاتورة الآجلة</button><button class="btn sm danger" type="button" data-rej-cr="${esc(cr.id)}">رفض</button></div>
            </div>`).join('') : '<p class="small muted" style="margin:0">لا توجد طلبات بيع آجل معلقة.</p>'}
          </div>

          <div class="card stack" style="gap:10px">
            <h3 style="margin:0">طلبات بضاعة من المناديب (${num(pendingReqs.length)})</h3>
            ${pendingReqs.length ? pendingReqs.map((r) => `<div style="border-top:1px solid var(--line);padding-top:10px;display:grid;gap:8px">
              <div class="row"><b>طلب #${num(r.no)} — ${esc(r.repName)}</b><span class="spacer"></span><span class="small muted">${dt(r.createdAt)}</span></div>
              <div class="small">${r.items.map((it) => `${esc(it.name)}: ${num(it.qty)} ${esc(it.unit)}`).join(' · ')}</div>
              ${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ''}
              <div class="row" style="gap:6px"><button class="btn sm primary" type="button" data-app-req="${esc(r.id)}">موافقة وصرف البضاعة</button><button class="btn sm danger" type="button" data-rej-req="${esc(r.id)}">رفض</button></div>
            </div>`).join('') : '<p class="small muted" style="margin:0">لا توجد طلبات بضاعة معلقة.</p>'}
          </div>

          <div class="card stack" style="gap:10px">
            <h3 style="margin:0">طلبات تحويل بضاعة بين المناديب (${num(pendingTrs.length)})</h3>
            ${pendingTrs.length ? pendingTrs.map((tr) => `<div style="border-top:1px solid var(--line);padding-top:10px;display:grid;gap:8px">
              <div class="row"><b>تحويل #${num(tr.no)}: من ${esc(tr.fromRepName)} إلى ${esc(tr.toRepName)}</b><span class="spacer"></span><span class="small muted">${dt(tr.createdAt)}</span></div>
              <div class="small">${tr.items.map((it) => `${esc(it.name)}: ${num(it.qty)} ${esc(it.unit)}`).join(' · ')}</div>
              <div class="row" style="gap:6px"><button class="btn sm primary" type="button" data-app-tr="${esc(tr.id)}">اعتماد التحويل</button><button class="btn sm danger" type="button" data-rej-tr="${esc(tr.id)}">رفض</button></div>
            </div>`).join('') : '<p class="small muted" style="margin:0">لا توجد طلبات تحويل معلقة.</p>'}
          </div>

          <div class="card stack" style="gap:10px">
            <h3 style="margin:0">مرتجعات تالفة ومنتهية بانتظار الموافقة (${num(pendingRets.length)})</h3>
            ${pendingRets.length ? pendingRets.map((rt) => `<div style="border-top:1px solid var(--line);padding-top:10px;display:grid;gap:8px">
              <div class="row"><b>مرتجع #${num(rt.no)} — ${esc(rt.repName)} (${rt.condition === 'expired' ? 'منتهي الصلاحية' : 'تالف'})</b><span class="spacer"></span><b class="mono">${num(rt.total)} ${esc(cur())}</b></div>
              <div class="small">${rt.items.map((it) => `${esc(it.name)}: ${num(it.qty)} ${esc(it.unit)}`).join(' · ')}</div>
              <div class="row" style="gap:6px"><button class="btn sm primary" type="button" data-app-ret="${esc(rt.id)}">قبول المرتجع التالف</button><button class="btn sm danger" type="button" data-rej-ret="${esc(rt.id)}">رفض</button></div>
            </div>`).join('') : '<p class="small muted" style="margin:0">لا توجد مرتجعات تالفة معلقة.</p>'}
          </div>
        </div>`;

        body.querySelectorAll('[data-app-cr]').forEach((b) => (b.onclick = async () => {
          try { await api(`/api/reps/credit-requests/${b.dataset.appCr}/approve`, { method: 'POST', body: {} }); toast('تم اعتماد الفاتورة الآجلة وخصم العهدة'); await reload(); } catch (e) { toast(e.message); }
        }));
        body.querySelectorAll('[data-rej-cr]').forEach((b) => (b.onclick = async () => {
          const reason = await DK().promptDialog('اكتب سبب رفض البيع الآجل:', '', { title: 'رفض البيع الآجل' });
          if (reason === null) return;
          try { await api(`/api/reps/credit-requests/${b.dataset.rejCr}/reject`, { method: 'POST', body: { reason } }); toast('تم رفض طلب البيع الآجل'); await reload(); } catch (e) { toast(e.message); }
        }));
        body.querySelectorAll('[data-app-req]').forEach((b) => (b.onclick = async () => {
          try { await api(`/api/reps/requests/${b.dataset.appReq}/approve`, { method: 'POST', body: {} }); toast('تمت الموافقة وصرف البضاعة لعهدة المندوب'); await reload(); } catch (e) { toast(e.message); }
        }));
        body.querySelectorAll('[data-rej-req]').forEach((b) => (b.onclick = async () => {
          const reason = await DK().promptDialog('اكتب سبب رفض طلب البضاعة:', '', { title: 'رفض الطلب' });
          if (reason === null) return;
          try { await api(`/api/reps/requests/${b.dataset.rejReq}/reject`, { method: 'POST', body: { reason } }); toast('تم رفض الطلب'); await reload(); } catch (e) { toast(e.message); }
        }));
        body.querySelectorAll('[data-app-tr]').forEach((b) => (b.onclick = async () => {
          try { await api(`/api/reps/transfers/${b.dataset.appTr}/approve`, { method: 'POST', body: {} }); toast('تم اعتماد التحويل بين المندوبين'); await reload(); } catch (e) { toast(e.message); }
        }));
        body.querySelectorAll('[data-rej-tr]').forEach((b) => (b.onclick = async () => {
          const reason = await DK().promptDialog('سبب رفض التحويل:', '', { title: 'رفض التحويل' });
          if (reason === null) return;
          try { await api(`/api/reps/transfers/${b.dataset.rejTr}/reject`, { method: 'POST', body: { reason } }); toast('تم رفض التحويل'); await reload(); } catch (e) { toast(e.message); }
        }));
        body.querySelectorAll('[data-app-ret]').forEach((b) => (b.onclick = async () => {
          try { await api(`/api/reps/returns/${b.dataset.appRet}/approve`, { method: 'POST', body: {} }); toast('تم قبول المرتجع التالف وترحيله'); await reload(); } catch (e) { toast(e.message); }
        }));
        body.querySelectorAll('[data-rej-ret]').forEach((b) => (b.onclick = async () => {
          const reason = await DK().promptDialog('سبب رفض المرتجع التالف:', '', { title: 'رفض المرتجع' });
          if (reason === null) return;
          try { await api(`/api/reps/returns/${b.dataset.rejRet}/reject`, { method: 'POST', body: { reason } }); toast('تم رفض المرتجع'); await reload(); } catch (e) { toast(e.message); }
        }));
      } else if (['live', 'day', 'risk', 'attendance', 'alerts', 'routes'].includes(activeTab)) {
        try {
          if (activeTab === 'live') await paintLiveMapTab(body);
          else if (activeTab === 'day') await paintDayMapTab(body);
          else if (activeTab === 'risk') await paintRiskTab(body);
          else if (activeTab === 'attendance') await paintAttendanceTab(body);
          else if (activeTab === 'alerts') await paintAlertsTab(body);
          else if (activeTab === 'routes') await paintRouteTab(body);
        } catch (err) {
          stopLiveTimer();
          body.innerHTML = `<div class="card empty">
            <b>تعذر تحميل بيانات التبويب</b>
            <p class="small muted">${esc(err?.message || 'حدث خطأ غير متوقع')}</p>
            <button class="btn sm primary" type="button" id="retryRepsTab">إعادة المحاولة</button>
          </div>`;
          body.querySelector('#retryRepsTab').onclick = () => paint();
        }
      } else if (activeTab === 'settlements') {
        if (!settlements.length) {
          body.innerHTML = '<div class="card empty"><b>لا توجد تسويات مغلقة بعد.</b></div>';
          return;
        }
        body.innerHTML = `<div class="reps-tbl-wrap"><table class="reps-tbl">
          <thead><tr><th>#</th><th>المندوب</th><th>التاريخ</th><th>المبيعات</th><th>التحصيل الفعلي</th><th>المصروفات</th><th>العمولة</th><th>المسلّم</th><th>الفرق</th><th></th></tr></thead>
          <tbody>${settlements.map((s) => `<tr>
            <td class="mono">${num(s.no)}</td>
            <td><b>${esc(s.repName)}</b></td>
            <td>${dt(s.closedAt)}</td>
            <td class="mono">${num(s.salesTotal)}</td>
            <td class="mono">${num(s.actualCashCollected)}</td>
            <td class="mono">${num(s.expensesTotal)}</td>
            <td class="mono">${num(s.commissionDue)}</td>
            <td class="mono">${num(s.actualCash)}</td>
            <td class="mono" style="color:${s.cashVariance < -0.01 ? 'var(--bad,#dc2626)' : 'inherit'}">${num(s.cashVariance)}</td>
            <td><button class="btn xs" type="button" data-print-st="${esc(s.id)}">طباعة السند</button></td>
          </tr>`).join('')}</tbody>
        </table></div>`;
        body.querySelectorAll('[data-print-st]').forEach((b) => {
          b.onclick = () => printSettlementVoucher(settlements.find((x) => x.id === b.dataset.printSt));
        });
      } else if (activeTab === 'settings') {
        const s = dash.settings || {};
        body.innerHTML = `<form id="repSettingsForm" class="card stack" style="gap:12px;max-width:720px">
          <h3 style="margin:0">السياسات والأمان لتطبيق المناديب</h3>
          <div class="rep-form-grid">
            <label class="field">نسبة العمولة الافتراضية من التحصيل (%)<input name="defaultCommissionRate" type="number" step="0.1" min="0" max="100" value="${esc(s.defaultCommissionRate ?? 2)}"></label>
            <label class="field">سقف الخصم الافتراضي (%)<input name="defaultMaxDiscountPercent" type="number" step="0.1" min="0" max="100" value="${esc(s.defaultMaxDiscountPercent ?? 5)}"></label>
          </div>
          <div class="reps-checks">
            <label><input type="checkbox" name="requireCreditApproval" ${s.requireCreditApproval !== false ? 'checked' : ''}> اشتراط موافقة المالك قبل اعتماد أي بيع آجل من التطبيق</label>
            <label><input type="checkbox" name="blockMockLocation" ${s.blockMockLocation !== false ? 'checked' : ''}> حظر البيع وتنبيه المالك فورًا عند اكتشاف موقع وهمي (Fake GPS)</label>
            <label><input type="checkbox" name="requireBoundDevice" ${s.requireBoundDevice ? 'checked' : ''}> قفل صارم: منع حساب المندوب من العمل إلا من جهازه المربوط بـ QR</label>
            <label><input type="checkbox" name="requireSaleGeo" ${s.requireSaleGeo ? 'checked' : ''}> اشتراط إرسال إحداثيات GPS مع كل فاتورة بيع (بما فيها العميل العابر)</label>
            <label><input type="checkbox" name="separateDamaged" ${s.separateDamaged ? 'checked' : ''}> فصل المرتجعات التالفة والمنتهية في مخزن تالف مستقل افتراضيًا</label>
            <label><input type="checkbox" name="requireOwnerApprovalForDamaged" ${s.requireOwnerApprovalForDamaged ? 'checked' : ''}> اشتراط موافقة المالك قبل قبول المرتجع التالف افتراضيًا</label>
            <label><input type="checkbox" name="strictVarianceLock" ${s.strictVarianceLock ? 'checked' : ''}> تفعيل القفل الصارم للتسوية عند وجود فروقات غير مفسّرة افتراضيًا</label>
          </div>
          <button class="btn primary" type="submit" style="width:fit-content">حفظ السياسات</button>
        </form>`;
        body.querySelector('#repSettingsForm').onsubmit = async (e) => {
          e.preventDefault();
          const f = e.currentTarget;
          try {
            await api('/api/reps/settings', {
              method: 'PUT',
              body: {
                defaultCommissionRate: Number(f.defaultCommissionRate.value),
                defaultMaxDiscountPercent: Number(f.defaultMaxDiscountPercent.value),
                requireCreditApproval: f.requireCreditApproval.checked,
                blockMockLocation: f.blockMockLocation.checked,
                requireBoundDevice: f.requireBoundDevice.checked,
                requireSaleGeo: f.requireSaleGeo.checked,
                separateDamaged: f.separateDamaged.checked,
                requireOwnerApprovalForDamaged: f.requireOwnerApprovalForDamaged.checked,
                strictVarianceLock: f.strictVarianceLock.checked,
              },
            });
            toast('تم حفظ سياسات المناديب');
            await reload();
          } catch (err) { toast(err.message); }
        };
      }
    }

    await reload();
  };
})();
