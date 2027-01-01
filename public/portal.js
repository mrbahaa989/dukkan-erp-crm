/* Dukkan ERP — Customer & Supplier Self-Service Portal */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => Number(v || 0).toLocaleString('en-US');
  const money = (v, cur = 'ج.م') => `${Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
  const fmtDate = (iso) => {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' }); } catch { return String(iso); }
  };

  let toastT = null;
  function toast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = String(msg || '');
    el.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => el.classList.remove('show'), 3200);
  }

  function readToken() {
    const params = new URLSearchParams(location.search);
    const q = params.get('token') || params.get('t') || '';
    if (q) return q.trim();
    const h = location.hash.replace(/^#/, '');
    const hp = new URLSearchParams(h);
    return (hp.get('token') || h || '').trim();
  }

  let activeToken = readToken();

  async function portalApi(path, { method = 'GET', body } = {}) {
    const opts = {
      method,
      headers: { 'x-portal-token': activeToken },
    };
    if (body !== undefined) {
      opts.headers['content-type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const r = await fetch(path, opts);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
    return data;
  }

  function renderTokenPrompt(msg = '') {
    const root = $('#portalRoot');
    $('#portalRefreshBtn').hidden = true;
    root.innerHTML = `<section class="card stack" style="max-width:460px;margin:48px auto;gap:14px">
      <h1 style="margin:0;font-size:20px">الدخول إلى بوابة الحساب</h1>
      <p class="small muted" style="margin:0">أدخل رمز الدخول الخاص بك الذي استلمته من المتجر لعرض رصيدك وفواتيرك.</p>
      ${msg ? `<div class="notice bad small">${esc(msg)}</div>` : ''}
      <form id="portalLoginForm" class="stack" style="gap:10px">
        <label class="field">رمز الدخول
          <input id="portalTokenInput" type="text" class="ltr mono" required placeholder="dkp_..." value="${esc(activeToken)}">
        </label>
        <button class="btn primary" type="submit">فتح كشف الحساب</button>
      </form>
    </section>`;
    $('#portalLoginForm').onsubmit = (e) => {
      e.preventDefault();
      activeToken = $('#portalTokenInput').value.trim();
      if (!activeToken) return;
      history.replaceState(null, '', `?token=${encodeURIComponent(activeToken)}`);
      loadPortal();
    };
  }

  async function loadPortal() {
    if (!activeToken) return renderTokenPrompt();
    const root = $('#portalRoot');
    root.innerHTML = '<div class="card empty">جاري تحميل كشف الحساب...</div>';
    let data;
    try {
      data = await portalApi('/api/portal/summary');
    } catch (e) {
      return renderTokenPrompt(e.message || 'رمز الدخول غير صالح أو منتهي.');
    }

    $('#portalRefreshBtn').hidden = false;
    $('#portalShop').textContent = data.businessName || 'بوابة العملاء والموردين';
    const cur = data.currency || 'ج.م';
    const p = data.party || {};
    const invoices = Array.isArray(data.invoices) ? data.invoices : [];
    const requests = Array.isArray(data.requests) ? data.requests : [];
    const roleLabel = p.type === 'supplier' ? 'مورد' : 'عميل';
    const bal = Number(p.balance || 0);

    root.innerHTML = `<div class="stack" style="max-width:960px;margin:0 auto;gap:16px">
      <section class="card row wrap" style="justify-content:space-between;align-items:center;gap:12px">
        <div>
          <span class="small muted">${roleLabel} · ${esc(data.label || p.name || '')}</span>
          <h1 style="margin:2px 0 0;font-size:22px">${esc(p.name || '—')}</h1>
          ${p.phone ? `<div class="small muted ltr" style="text-align:right">${esc(p.phone)}</div>` : ''}
        </div>
        <div class="kpi ${bal > 0 ? 'warn' : 'good'}" style="min-width:200px">
          <span class="lbl2">الرصيد الحالي</span>
          <span class="val num">${money(bal, cur)}</span>
          <span class="sub">${bal > 0 ? 'مستحق على الحساب' : bal < 0 ? 'رصيد دائن لصالحك' : 'الحساب متزن'}</span>
        </div>
      </section>

      <div class="grid2" style="gap:16px;align-items:start">
        <section class="card stack" style="gap:10px">
          <h2 style="margin:0;font-size:16px">آخر الفواتير (${num(invoices.length)})</h2>
          ${invoices.length ? `<div class="table-wrap"><table style="min-width:0">
            <thead><tr><th>#</th><th>التاريخ</th><th>الإجمالي</th><th>الحالة</th><th></th></tr></thead>
            <tbody>${invoices.map((inv) => `<tr>
              <td class="mono"><b>#${esc(inv.no)}</b></td>
              <td class="small muted">${esc(fmtDate(inv.at))}</td>
              <td class="num"><b>${money(inv.total, cur)}</b></td>
              <td class="small">${inv.refunded ? '<span class="status-txt bad">مرتجع</span>' : '<span class="status-txt good">سارية</span>'}</td>
              <td class="num">${inv.receiptUrl ? `<a class="btn xs" href="${esc(inv.receiptUrl)}" target="_blank" rel="noopener">الإيصال</a>` : ''}</td>
            </tr>`).join('')}</tbody>
          </table></div>` : '<p class="small muted" style="margin:0">لا توجد فواتير مسجلة لهذا الحساب بعد.</p>'}
        </section>

        <section class="card stack" style="gap:12px">
          <h2 style="margin:0;font-size:16px">إرسال طلب أو إشعار سداد</h2>
          <form id="portalReqForm" class="stack" style="gap:10px">
            <label class="field">نوع الطلب
              <select name="kind">
                <option value="payment_notice">إشعار سداد / تحويل بنكي</option>
                <option value="quote">طلب عرض سعر / توريد جديد</option>
                <option value="inquiry">استفسار عن الحساب</option>
              </select>
            </label>
            <label class="field">المبلغ (اختياري)
              <input name="amount" type="number" step="0.01" min="0" placeholder="0.00">
            </label>
            <label class="field">المرجع / التفاصيل
              <textarea name="message" required rows="3" maxlength="500" placeholder="رقم التحويل أو تفاصيل الطلب..."></textarea>
            </label>
            <button class="btn primary sm" type="submit">إرسال للإدارة</button>
          </form>
          ${requests.length ? `<div class="stack" style="gap:6px;border-top:1px solid var(--line);padding-top:10px">
            <b class="small">طلباتك السابقة (${num(requests.length)})</b>
            ${requests.slice(0, 8).map((r) => `<div class="small" style="border-bottom:1px solid var(--line);padding-bottom:6px">
              <b>${r.kind === 'payment_notice' ? 'إشعار سداد' : r.kind === 'quote' ? 'طلب عرض سعر' : 'استفسار'}</b>
              ${r.amount ? ` · <span class="num">${money(r.amount, cur)}</span>` : ''}
              <span class="muted"> · ${esc(fmtDate(r.at))}</span>
              <div class="muted">${esc(r.message)}</div>
            </div>`).join('')}
          </div>` : ''}
        </section>
      </div>
    </div>`;

    $('#portalReqForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await portalApi('/api/portal/request', {
          method: 'POST',
          body: {
            kind: fd.get('kind'),
            amount: fd.get('amount') ? Number(fd.get('amount')) : 0,
            message: fd.get('message'),
          },
        });
        toast('تم إرسال طلبك بنجاح ✓');
        loadPortal();
      } catch (err) {
        toast(err.message || 'تعذر إرسال الطلب');
      }
    };
  }

  $('#portalRefreshBtn').onclick = () => loadPortal();
  loadPortal();
})();
