/* Dukkan ERP — Ops health summary, active sessions manager & CSV import preview wizard — Bahaa Adam */
(function () {
  'use strict';
  const { api, $, $$, esc, num, toast, dialog, confirmDialog, loc } = DK;

  function fmtBytes(n) {
    const b = Number(n || 0);
    if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
    if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${b} B`;
  }

  function fmtUptime(sec) {
    const s = Math.max(0, Math.round(Number(sec || 0)));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d} ي ${h} س`;
    if (h > 0) return `${h} س ${m} د`;
    return `${m} د`;
  }

  function fmtDateTime(iso) {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString(loc(), { dateStyle: 'short', timeStyle: 'short' });
    } catch {
      return String(iso);
    }
  }

  function shortUa(ua) {
    const s = String(ua || '').trim();
    if (!s) return 'غير معروف';
    const browser = /Edg\//.test(s) ? 'Edge'
      : /Chrome\//.test(s) ? 'Chrome'
        : /Firefox\//.test(s) ? 'Firefox'
          : /Safari\//.test(s) ? 'Safari'
            : 'متصفح';
    const os = /Windows/.test(s) ? 'Windows'
      : /Android/.test(s) ? 'Android'
        : /iPhone|iPad|iOS/.test(s) ? 'iOS'
          : /Mac OS/.test(s) ? 'macOS'
            : /Linux/.test(s) ? 'Linux'
              : '';
    return os ? `${browser} · ${os}` : browser;
  }

  function licLabel(status, daysLeft) {
    if (status === 'active') return daysLeft != null ? `فعّال (${num(daysLeft)} يوم)` : 'فعّال دائم';
    if (status === 'trial') return `تجريبي (${num(daysLeft || 0)} يوم)`;
    return 'منتهي';
  }

  function pill(ok, okText, offText, warnIfOff) {
    const cls = ok ? 'good' : (warnIfOff ? 'warn' : 'off');
    return `<span class="pill ${cls}">${esc(ok ? okText : offText)}</span>`;
  }

  async function openCsvImportPreview(file, onDone) {
    if (!file) return;
    let raw = '';
    try {
      raw = await file.text();
    } catch {
      toast('تعذر قراءة ملف CSV');
      return;
    }
    let preview;
    try {
      preview = await api('/api/products/import/preview', { method: 'POST', raw });
    } catch (err) {
      toast(err.message || 'تعذر معاينة ملف CSV');
      return;
    }
    const sm = preview.summary || { total: 0, valid: 0, invalid: 0, creates: 0, updates: 0 };
    const rows = Array.isArray(preview.rows) ? preview.rows : [];
    const actionBadge = (action) => {
      if (action === 'create') return '<span class="pill good">جديد</span>';
      if (action === 'update') return '<span class="pill warn">تحديث</span>';
      return '<span class="pill bad">تخطي</span>';
    };
    const rowHtml = rows.map((r) => {
      const notes = [
        ...(Array.isArray(r.errors) ? r.errors.map((e) => `<span style="color:var(--bad)">${esc(e)}</span>`) : []),
        ...(Array.isArray(r.warnings) ? r.warnings.map((w) => `<span style="color:var(--warn,#b45309)">${esc(w)}</span>`) : []),
      ].join(' · ');
      const code = [r.barcode, r.sku].filter(Boolean).join(' / ') || '—';
      return `<tr>
        <td class="mono small">${num(r.line)}</td>
        <td>${actionBadge(r.action)}</td>
        <td><b>${esc(r.name || '—')}</b></td>
        <td class="mono small">${esc(code)}</td>
        <td class="num">${r.price !== '' && r.price != null ? esc(r.price) : '—'}</td>
        <td class="num">${r.stock !== '' && r.stock != null ? esc(r.stock) : '—'}</td>
        <td class="small">${notes || '—'}</td>
      </tr>`;
    }).join('');

    const d = dialog(`<div class="stack">
      <h2 style="margin:0">معاينة استيراد المنتجات (CSV)</h2>
      <p class="small muted" style="margin:0">لن يتم تعديل قاعدة البيانات قبل الضغط على تأكيد الاستيراد. الصفوف غير الصالحة سيتم تخطيها تلقائيًا.</p>
      <div class="grid4">
        <div class="card stat"><b>${num(sm.total)}</b><span>الإجمالي</span></div>
        <div class="card stat"><b>${num(sm.creates)}</b><span>جديد</span></div>
        <div class="card stat"><b>${num(sm.updates)}</b><span>تحديث</span></div>
        <div class="card stat"><b style="${sm.invalid ? 'color:var(--bad)' : ''}">${num(sm.invalid)}</b><span>غير صالح</span></div>
      </div>
      <div class="table-wrap" style="max-height:46vh;overflow:auto">
        <table>
          <thead><tr><th>السطر</th><th>الإجراء</th><th>الاسم</th><th>الباركود / الكود</th><th>السعر</th><th>الرصيد</th><th>ملاحظات</th></tr></thead>
          <tbody>${rowHtml || '<tr><td colspan="7" class="muted">لا توجد صفوف</td></tr>'}</tbody>
        </table>
      </div>
      ${preview.truncated ? '<p class="small muted" style="margin:0">تم عرض أول 200 صف فقط للمعاينة، وسيتم استيراد كامل الملف عند التأكيد.</p>' : ''}
      <div class="row">
        <button class="btn primary" type="button" id="csvConfirm" ${sm.valid > 0 ? '' : 'disabled'}>تأكيد الاستيراد (${num(sm.valid)} منتج)</button>
        <span class="spacer"></span>
        <button class="btn" type="button" data-close>إلغاء</button>
      </div>
    </div>`, true);

    const btn = $('#csvConfirm', d);
    if (btn) {
      btn.onclick = async () => {
        btn.disabled = true;
        btn.textContent = 'جاري الاستيراد...';
        try {
          const r = await api('/api/products/import', { method: 'POST', raw });
          d.close();
          toast(`تم الاستيراد: أُضيف ${num(r.created)} · حُدّث ${num(r.updated)}${r.skipped ? ` · تخطي ${num(r.skipped)}` : ''}`);
          if (typeof onDone === 'function') onDone();
        } catch (err) {
          btn.disabled = false;
          btn.textContent = `تأكيد الاستيراد (${num(sm.valid)} منتج)`;
          toast(err.message || 'فشل الاستيراد');
        }
      };
    }
  }

  async function renderOpsAndSessions(container) {
    if (!container) return;
    container.innerHTML = '<div class="card"><p class="small muted" style="margin:0">جاري تحميل حالة التشغيل والجلسات...</p></div>';
    let health;
    let sessionsResp;
    try {
      [health, sessionsResp] = await Promise.all([
        api('/api/ops/health'),
        api('/api/sessions'),
      ]);
    } catch (err) {
      container.innerHTML = `<div class="card"><h2 style="margin-top:0">حالة التشغيل والجلسات النشطة</h2><p class="small err" style="margin:0">${esc(err.message || 'تعذر تحميل البيانات')}</p></div>`;
      return;
    }

    const sessions = Array.isArray(sessionsResp?.sessions) ? sessionsResp.sessions : [];
    const backupText = health.lastBackupAt
      ? `${fmtDateTime(health.lastBackupAt)} (${num(health.backupAgeHours || 0)} س)`
      : 'لا توجد نسخ بعد';
    const licClass = health.licenseStatus === 'expired' ? 'bad' : health.licenseStatus === 'trial' ? 'warn' : 'good';

    container.innerHTML = `<div class="stack" style="max-width:780px">
      <div id="saas-billing-root"></div>
      <section class="card stack">
        <div class="row" style="align-items:center">
          <h2 style="margin:0">حالة التشغيل والنسخ الاحتياطي</h2>
          <span class="spacer"></span>
          <button class="btn sm" type="button" id="opsRefreshBtn">تحديث</button>
        </div>
        <div class="grid4">
          <div class="card stat"><b>${esc(health.storage || 'sqlite')}</b><span>التخزين · ${esc(fmtBytes(health.dbBytes))}</span></div>
          <div class="card stat"><b>${num(health.productsCount)}</b><span>منتج · ${num(health.salesCount)} فاتورة</span></div>
          <div class="card stat"><b>${num(health.activeSessions)}</b><span>جلسة نشطة</span></div>
          <div class="card stat"><b>${num(health.backupsCount)}</b><span>نسخ احتياطية</span></div>
        </div>
        <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">
          <span class="small muted">آخر نسخة احتياطية: <b>${esc(backupText)}</b></span>
          ${health.backupStale ? '<span class="pill warn">تجاوزت 48 ساعة</span>' : '<span class="pill good">حديثة</span>'}
          <span class="small muted">· وقت التشغيل: <b>${esc(fmtUptime(health.uptimeSec))}</b></span>
        </div>
        <div class="row" style="flex-wrap:wrap;gap:8px">
          <span class="small muted">التكاملات:</span>
          ${pill(health.etaConfigured, 'الفاتورة الإلكترونية مهيّأة', 'الفاتورة الإلكترونية غير مهيّأة')}
          ${pill(health.whatsappConfigured, 'واتساب مهيّأ', 'واتساب غير مهيّأ')}
          ${pill(health.geminiConfigured, 'الذكاء الاصطناعي مهيّأ', 'الذكاء الاصطناعي غير مهيّأ')}
          <span class="pill ${licClass}">الترخيص: ${esc(licLabel(health.licenseStatus, health.licenseDaysLeft))}</span>
          ${health.licenseRemoteConfigured ? '<span class="pill good">تحقق خادم الترخيص مفعّل</span>' : '<span class="pill off">تحقق محلي</span>'}
        </div>
      </section>

      <section class="card stack">
        <div class="row" style="align-items:center">
          <h2 style="margin:0">الأجهزة والجلسات النشطة</h2>
          <span class="muted small">(${num(sessions.length)})</span>
        </div>
        ${sessions.length ? `<div class="table-wrap"><table style="min-width:0">
          <thead><tr><th>المستخدم</th><th>الدور</th><th>الجهاز / المتصفح</th><th>آخر نشاط</th><th></th></tr></thead>
          <tbody>${sessions.map((s) => `<tr>
            <td><b>${esc(s.name || s.uid)}</b>${s.current ? ' <span class="pill good">هذا الجهاز</span>' : ''}</td>
            <td class="small">${esc(s.label || s.role || '—')}</td>
            <td class="small muted" title="${esc(s.ua || '')}">${esc(shortUa(s.ua))}</td>
            <td class="small muted">${esc(fmtDateTime(s.lastSeenAt))}</td>
            <td class="num"><button class="btn xs danger" type="button" data-revoke-session="${esc(s.id)}" data-is-current="${s.current ? '1' : '0'}">إنهاء</button></td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="small muted" style="margin:0">لا توجد جلسات نشطة.</p>'}
      </section>
      <div id="enterprise-ops-root"></div>
    </div>`;

    const refreshBtn = $('#opsRefreshBtn', container);
    if (refreshBtn) refreshBtn.onclick = () => renderOpsAndSessions(container);
    window.DKP?.renderSaasBilling?.($('#saas-billing-root', container));
    window.DKP?.renderEnterpriseOps?.($('#enterprise-ops-root', container));

    $$('[data-revoke-session]', container).forEach((btn) => {
      btn.onclick = async () => {
        const sid = btn.dataset.revokeSession;
        const isCurrent = btn.dataset.isCurrent === '1';
        const msg = isCurrent
          ? 'ستنهي جلسة هذا الجهاز الحالية وسيُطلب منك تسجيل الدخول مجددًا. متأكد؟'
          : 'سيتم إنهاء جلسة هذا الجهاز فورًا وإخراجه من النظام. متأكد؟';
        if (!(await confirmDialog(msg, { danger: true, okText: 'إنهاء الجلسة' }))) return;
        btn.disabled = true;
        try {
          const r = await api(`/api/sessions/${encodeURIComponent(sid)}`, { method: 'DELETE', body: {} });
          toast('تم إنهاء الجلسة ✓');
          if (r.revokedCurrent) { location.reload(); return; }
          renderOpsAndSessions(container);
        } catch (err) {
          btn.disabled = false;
          toast(err.message || 'تعذر إنهاء الجلسة');
        }
      };
    });
  }

  window.DKP = window.DKP || {};
  window.DKP.openCsvImportPreview = openCsvImportPreview;
  window.DKP.renderOpsAndSessions = renderOpsAndSessions;
})();
