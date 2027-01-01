/* Dukkan ERP — Enterprise Operations Hub:
 * Customer/Supplier Portal tokens, Scoped API Keys (/api/v1/*), HMAC-signed Webhooks,
 * SHA-256 Audit Chain Verification, and AES-256-GCM Encrypted Backup Export/Verify.
 */
(function () {
  'use strict';
  const DK = window.DK;
  const { api, $, $$, esc, num, toast, dialog, confirmDialog } = DK;
  const P = (window.DKP = window.DKP || {});
  const { sdt } = P.util;
  const errMsg = (e) => (e && e.message) || 'حدث خطأ غير متوقع';

  function showSecretOnce(title, secret, hint) {
    const d = dialog(`<div class="stack" style="gap:10px">
      <h2 style="margin:0">${esc(title)}</h2>
      <div class="notice warn small">احفظ هذه القيمة الآن — لن تظهر كاملة مرة أخرى لأسباب أمنية.</div>
      <div class="ltr mono small" style="padding:10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);word-break:break-all">${esc(secret)}</div>
      ${hint ? `<p class="xs muted" style="margin:0">${esc(hint)}</p>` : ''}
      <div class="row"><button class="btn primary sm" type="button" id="secCopyBtn">نسخ الآن</button><span class="spacer"></span><button class="btn sm" type="button" data-close>إغلاق</button></div>
    </div>`);
    $('#secCopyBtn', d).onclick = () => navigator.clipboard?.writeText(secret).then(() => toast('تم النسخ ✓')).catch(() => toast('انسخ يدويًا'));
  }

  P.renderEnterpriseOps = async function (container) {
    if (!container) return;
    container.innerHTML = '<div class="card small muted">جاري تحميل مركز المؤسسات والتكاملات...</div>';
    let portalRes, apiKeysRes, hooksRes, auditRes, partiesRes;
    try {
      [portalRes, apiKeysRes, hooksRes, auditRes, partiesRes] = await Promise.all([
        api('/api/enterprise/portal/tokens').catch(() => ({ tokens: [] })),
        api('/api/enterprise/api-keys').catch(() => ({ keys: [], availableScopes: [] })),
        api('/api/enterprise/webhooks').catch(() => ({ webhooks: [], deliveries: [], availableEvents: [] })),
        api('/api/audit-logs/verify').catch(() => null),
        api('/api/books/parties').catch(() => ({ parties: [] })),
      ]);
    } catch (e) {
      container.innerHTML = `<div class="card"><p class="small err" style="margin:0">${esc(errMsg(e))}</p></div>`;
      return;
    }

    const tokens = portalRes.tokens || [];
    const keys = apiKeysRes.keys || [];
    const scopes = apiKeysRes.scopes ? Object.keys(apiKeysRes.scopes) : ['products:read', 'sales:read', 'reports:read', 'eta:read', 'orders:write'];
    const hooks = hooksRes.webhooks || [];
    const events = Array.isArray(hooksRes.events) && hooksRes.events.length ? hooksRes.events : ['sale.created', 'sale.refunded', 'eta.accepted', 'eta.rejected'];
    const deliveries = hooksRes.deliveries || [];
    const parties = partiesRes.parties || [];

    container.innerHTML = `<div class="stack" style="max-width:920px;gap:16px">
      <section class="card stack" style="gap:10px">
        <div class="row wrap" style="justify-content:space-between;align-items:center">
          <div>
            <h2 style="margin:0">الأمان وسلسلة التدقيق والنسخ المشفر</h2>
            <p class="small muted" style="margin:2px 0 0">سلسلة SHA-256 غير قابلة للتلاعب ونسخ احتياطية مشفّرة بـ AES-256-GCM.</p>
          </div>
          <div class="row wrap" style="gap:8px">
            <button class="btn sm" type="button" id="entVerifyAuditBtn">فحص سلسلة التدقيق</button>
            <button class="btn sm primary" type="button" id="entEncBackupBtn">تصدير نسخة مشفرة</button>
            <button class="btn sm soft" type="button" id="entVerifyBackupBtn">فحص نسخة مشفرة</button>
          </div>
        </div>
        ${auditRes ? `<div class="notice ${auditRes.ok ? 'good' : 'bad'} small" id="entAuditBox">
          <b>${auditRes.ok ? '✓ سلسلة التدقيق سليمة' : '⚠ تنبيه: خلل في سلسلة التدقيق'}</b>
          · تم فحص <b class="num">${num(auditRes.checked || 0)}</b> سجل${auditRes.brokenAt != null ? ` · موضع الكسر: ${esc(auditRes.brokenAt)}` : ''}
        </div>` : ''}
      </section>

      <section class="card stack" style="gap:10px">
        <div class="row wrap" style="justify-content:space-between;align-items:center">
          <div>
            <h2 style="margin:0">روابط بوابة العملاء والموردين (<span class="mono">/portal</span>)</h2>
            <p class="small muted" style="margin:2px 0 0">رابط معزول لكل عميل أو مورد يرى به رصيده وفواتيره ويرسل طلباته.</p>
          </div>
          <button class="btn sm primary" type="button" id="entAddPortalBtn">+ إنشاء رابط بوابة</button>
        </div>
        ${tokens.length ? `<div class="table-wrap"><table style="min-width:0">
          <thead><tr><th>العميل / المورد</th><th>التسمية</th><th>البادئة</th><th>آخر استخدام</th><th>الحالة</th><th></th></tr></thead>
          <tbody>${tokens.map((t) => `<tr>
            <td><b>${esc(t.partyName || t.partyId)}</b></td>
            <td class="small">${esc(t.label || '—')}</td>
            <td class="mono xs">${esc(t.prefix || 'dkp_')}…</td>
            <td class="small muted">${t.lastUsedAt ? sdt(t.lastUsedAt) : 'لم يُستخدم'}</td>
            <td class="small">${t.active ? '<span class="status-txt good">فعّال</span>' : '<span class="status-txt bad">ملغى</span>'}</td>
            <td class="num">${t.active ? `<button class="btn xs danger" type="button" data-del-portal="${esc(t.id)}">إلغاء</button>` : ''}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="small muted" style="margin:0">لا توجد روابط بوابة بعد.</p>'}
      </section>

      <section class="card stack" style="gap:10px">
        <div class="row wrap" style="justify-content:space-between;align-items:center">
          <div>
            <h2 style="margin:0">مفاتيح API الخارجية (<span class="mono">/api/v1/*</span>)</h2>
            <p class="small muted" style="margin:2px 0 0">لربط المتجر الإلكتروني أو أنظمة الـ ERP الخارجية بنطاقات صلاحيات محددة ومعدل 120 طلب/دقيقة.</p>
          </div>
          <button class="btn sm primary" type="button" id="entAddKeyBtn">+ إصدار مفتاح API</button>
        </div>
        ${keys.length ? `<div class="table-wrap"><table style="min-width:0">
          <thead><tr><th>الاسم</th><th>البادئة</th><th>الصلاحيات</th><th>الحالة</th><th></th></tr></thead>
          <tbody>${keys.map((k) => `<tr>
            <td><b>${esc(k.name)}</b></td>
            <td class="mono xs">${esc(k.prefix || 'dk_api_')}…</td>
            <td class="mono xs muted">${esc((k.scopes || []).join(', '))}</td>
            <td class="small">${k.active ? '<span class="status-txt good">فعّال</span>' : '<span class="status-txt bad">ملغى</span>'}</td>
            <td class="num">${k.active ? `<button class="btn xs danger" type="button" data-del-key="${esc(k.id)}">إلغاء</button>` : ''}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="small muted" style="margin:0">لا توجد مفاتيح API بعد.</p>'}
      </section>

      <section class="card stack" style="gap:10px">
        <div class="row wrap" style="justify-content:space-between;align-items:center">
          <div>
            <h2 style="margin:0">الويب هوك الموقّعة (<span class="mono">HMAC-SHA256</span>)</h2>
            <p class="small muted" style="margin:2px 0 0">إشعارات فورية لأنظمتك الخارجية مع حظر تلقائي للعناوين الداخلية.</p>
          </div>
          <button class="btn sm primary" type="button" id="entAddHookBtn">+ إضافة Webhook</button>
        </div>
        ${hooks.length ? `<div class="table-wrap"><table style="min-width:0">
          <thead><tr><th>الرابط</th><th>الأحداث</th><th>الحالة</th><th></th></tr></thead>
          <tbody>${hooks.map((w) => `<tr>
            <td class="ltr mono xs" style="max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(w.url)}</td>
            <td class="mono xs muted">${esc((w.events || []).join(', '))}</td>
            <td class="small">${w.active ? '<span class="status-txt good">فعّال</span>' : '<span class="status-txt muted">متوقف</span>'}</td>
            <td class="num"><div class="row nowrap" style="gap:4px">
              <button class="btn xs" type="button" data-test-hook="${esc(w.id)}">اختبار</button>
              <button class="btn xs danger" type="button" data-del-hook="${esc(w.id)}">حذف</button>
            </div></td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="small muted" style="margin:0">لا توجد webhooks مضافة بعد.</p>'}
        ${deliveries.length ? `<details class="small"><summary style="cursor:pointer">آخر عمليات الإرسال (${num(deliveries.length)})</summary>
          <div class="stack" style="gap:4px;margin-top:6px">${deliveries.slice(0, 10).map((d) => `<div class="xs muted"><span class="mono">${esc(d.event)}</span> · HTTP ${esc(d.status || 'ERR')} · ${sdt(d.at)}${d.error ? ` · ${esc(d.error)}` : ''}</div>`).join('')}</div>
        </details>` : ''}
      </section>
    </div>`;

    $('#entVerifyAuditBtn', container).onclick = async () => {
      try {
        const r = await api('/api/audit-logs/verify');
        toast(r.ok ? `سلسلة التدقيق سليمة (${r.checked} سجل) ✓` : `خلل في السلسلة عند ${r.brokenAt}`);
        P.renderEnterpriseOps(container);
      } catch (e) { toast(errMsg(e)); }
    };

    $('#entEncBackupBtn', container).onclick = () => {
      const d = dialog(`<form class="stack" style="gap:10px" id="encBkForm">
        <h2 style="margin:0">تصدير نسخة احتياطية مشفرة</h2>
        <p class="small muted" style="margin:0">تُشفَّر النسخة بخوارزمية AES-256-GCM + scrypt. احتفظ بكلمة المرور جيدًا لأنه لا يمكن استرجاع الملف بدونها.</p>
        <label class="field">كلمة مرور التشفير (8 أحرف على الأقل)
          <input name="passphrase" type="password" required minlength="8" autocomplete="new-password">
        </label>
        <div class="row"><button class="btn primary sm" type="submit">تصدير الآن</button><span class="spacer"></span><button class="btn sm" type="button" data-close>إلغاء</button></div>
      </form>`);
      $('#encBkForm', d).onsubmit = async (ev) => {
        ev.preventDefault();
        const passphrase = new FormData(ev.target).get('passphrase');
        try {
          const out = await api('/api/backups/encrypted', { method: 'POST', body: { passphrase } });
          const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          const _d = new Date();
          const _localDate = `${_d.getFullYear()}-${String(_d.getMonth() + 1).padStart(2, '0')}-${String(_d.getDate()).padStart(2, '0')}`;
          a.download = `dukkan-backup-encrypted-${_localDate}.json`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          d.close();
          toast('تم تصدير النسخة المشفرة بنجاح ✓');
        } catch (e) { toast(errMsg(e)); }
      };
    };

    $('#entVerifyBackupBtn', container).onclick = () => {
      const d = dialog(`<form class="stack" style="gap:10px" id="verBkForm">
        <h2 style="margin:0">فحص سلامة نسخة احتياطية مشفرة</h2>
        <label class="field">ملف النسخة (.json)<input name="file" type="file" accept=".json,application/json" required></label>
        <label class="field">كلمة مرور التشفير<input name="passphrase" type="password" required minlength="8"></label>
        <div class="row"><button class="btn primary sm" type="submit">تحقق الآن</button><span class="spacer"></span><button class="btn sm" type="button" data-close>إلغاء</button></div>
      </form>`);
      $('#verBkForm', d).onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        const f = fd.get('file');
        const passphrase = fd.get('passphrase');
        try {
          const envelope = JSON.parse(await f.text());
          const res = await api('/api/backups/encrypted/verify', { method: 'POST', body: { envelope, passphrase } });
          d.close();
          toast(`النسخة سليمة ✓ (${res.products || 0} منتج · ${res.sales || 0} فاتورة)`);
        } catch (e) { toast(errMsg(e)); }
      };
    };

    $('#entAddPortalBtn', container).onclick = () => {
      if (!parties.length) return toast('أضف عميلًا أو موردًا أولًا من قائمة العملاء والموردين.');
      const d = dialog(`<form class="stack" style="gap:10px" id="addPtForm">
        <h2 style="margin:0">إنشاء رابط بوابة عميل / مورد</h2>
        <label class="field">الحساب<select name="partyId" required>
          ${parties.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${p.type === 'supplier' ? 'مورد' : 'عميل'})</option>`).join('')}
        </select></label>
        <label class="field">تسمية الرابط<input name="label" placeholder="مثال: حساب الشركة الرئيسي" maxlength="80"></label>
        <div class="row"><button class="btn primary sm" type="submit">إنشاء الرابط</button><span class="spacer"></span><button class="btn sm" type="button" data-close>إلغاء</button></div>
      </form>`);
      $('#addPtForm', d).onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        try {
          const r = await api('/api/enterprise/portal/tokens', { method: 'POST', body: { partyId: fd.get('partyId'), label: fd.get('label') } });
          d.close();
          showSecretOnce('رابط البوابة الجاهز للمشاركة', `${location.origin}${r.portalUrl || `/portal?t=${encodeURIComponent(r.token)}`}`, 'أرسل هذا الرابط للعميل أو المورد فقط. يمكنك إلغاؤه في أي لحظة.');
          P.renderEnterpriseOps(container);
        } catch (e) { toast(errMsg(e)); }
      };
    };

    $('#entAddKeyBtn', container).onclick = () => {
      const d = dialog(`<form class="stack" style="gap:10px" id="addKeyForm">
        <h2 style="margin:0">إصدار مفتاح API خارجي</h2>
        <label class="field">اسم التكامل<input name="name" required maxlength="80" placeholder="مثال: ربط متجر WooCommerce"></label>
        <fieldset style="border:1px solid var(--line);border-radius:8px;padding:10px"><legend class="small">الصلاحيات (Scopes)</legend>
          <div class="grid2" style="gap:6px">${scopes.map((sc) => `<label class="row small" style="gap:6px"><input type="checkbox" name="scopes" value="${esc(sc)}" checked><span class="mono">${esc(sc)}</span></label>`).join('')}</div>
        </fieldset>
        <div class="row"><button class="btn primary sm" type="submit">إصدار المفتاح</button><span class="spacer"></span><button class="btn sm" type="button" data-close>إلغاء</button></div>
      </form>`);
      $('#addKeyForm', d).onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        const sel = fd.getAll('scopes');
        try {
          const r = await api('/api/enterprise/api-keys', { method: 'POST', body: { name: fd.get('name'), scopes: sel } });
          d.close();
          showSecretOnce('مفتاح API الجديد', r.key, 'أرسله في الهيدر: Authorization: Bearer <key> أو X-API-Key: <key>');
          P.renderEnterpriseOps(container);
        } catch (e) { toast(errMsg(e)); }
      };
    };

    $('#entAddHookBtn', container).onclick = () => {
      const d = dialog(`<form class="stack" style="gap:10px" id="addHookForm">
        <h2 style="margin:0">إضافة Webhook موقّع</h2>
        <label class="field">اسم التكامل<input name="name" required maxlength="80" placeholder="مثال: مزامنة المتجر"></label>
        <label class="field">رابط الاستقبال (HTTPS)<input name="url" type="url" class="ltr" required placeholder="https://example.com/webhooks/dukkan"></label>
        <fieldset style="border:1px solid var(--line);border-radius:8px;padding:10px"><legend class="small">الأحداث</legend>
          <div class="grid2" style="gap:6px">${events.map((evName) => `<label class="row small" style="gap:6px"><input type="checkbox" name="events" value="${esc(evName)}" checked><span class="mono">${esc(evName)}</span></label>`).join('')}</div>
        </fieldset>
        <div class="row"><button class="btn primary sm" type="submit">حفظ الـ Webhook</button><span class="spacer"></span><button class="btn sm" type="button" data-close>إلغاء</button></div>
      </form>`);
      $('#addHookForm', d).onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        try {
          const r = await api('/api/enterprise/webhooks', { method: 'POST', body: { name: fd.get('name'), url: fd.get('url'), events: fd.getAll('events') } });
          d.close();
          showSecretOnce('سر توقيع HMAC-SHA256', r.secret, 'يُرسل التوقيع في الهيدر X-Dukkan-Signature بصيغة t=...,v1=...');
          P.renderEnterpriseOps(container);
        } catch (e) { toast(errMsg(e)); }
      };
    };

    $$('[data-del-portal]', container).forEach((b) => (b.onclick = async () => {
      if (!(await confirmDialog('إلغاء رابط البوابة نهائيًا؟'))) return;
      try { await api(`/api/enterprise/portal/tokens/${b.dataset.delPortal}`, { method: 'DELETE', body: {} }); toast('تم الإلغاء'); P.renderEnterpriseOps(container); } catch (e) { toast(errMsg(e)); }
    }));
    $$('[data-del-key]', container).forEach((b) => (b.onclick = async () => {
      if (!(await confirmDialog('إلغاء مفتاح API فورًا؟'))) return;
      try { await api(`/api/enterprise/api-keys/${b.dataset.delKey}`, { method: 'DELETE', body: {} }); toast('تم الإلغاء'); P.renderEnterpriseOps(container); } catch (e) { toast(errMsg(e)); }
    }));
    $$('[data-del-hook]', container).forEach((b) => (b.onclick = async () => {
      if (!(await confirmDialog('حذف هذا الـ Webhook؟'))) return;
      try { await api(`/api/enterprise/webhooks/${b.dataset.delHook}`, { method: 'DELETE', body: {} }); toast('تم الحذف'); P.renderEnterpriseOps(container); } catch (e) { toast(errMsg(e)); }
    }));
    $$('[data-test-hook]', container).forEach((b) => (b.onclick = async () => {
      b.disabled = true;
      try {
        const r = await api(`/api/enterprise/webhooks/${b.dataset.testHook}/test`, { method: 'POST', body: {} });
        toast(r.ok ? `تم الاختبار بنجاح (HTTP ${r.status})` : `فشل الاختبار: ${r.error || r.status}`);
        P.renderEnterpriseOps(container);
      } catch (e) { toast(errMsg(e)); b.disabled = false; }
    }));
  };
})();
