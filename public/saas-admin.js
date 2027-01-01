/* Dukkan HQ — Unified Fleet Command Console & SaaS Admin Portal.
 * Manages both self-hosted sold customer copies (via HQ heartbeats) and hosted SaaS tenants.
 */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v) => Number(v || 0).toLocaleString('en-US');
  const money = (v, cur = 'ج.م') => `${Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${cur}`;

  const METHOD_LABELS = {
    instapay: 'إنستاباي (InstaPay)',
    vodafone_cash: 'فودافون كاش / محفظة',
    bank: 'تحويل بنكي',
    manual: 'تحويل يدوي',
  };
  const PLAN_LABELS = {
    trial: 'تجريبية',
    starter: 'البداية الذكية (750 ج)',
    pro: 'احترافي قديم (599 ج)',
    business: 'أعمال قديم (1,800 ج)',
    scale: 'النمو والسلاسل (2,900 ج)',
    enterprise: 'المؤسسات (7,900 ج)',
  };
  const DEPLOY_LABELS = {
    desktop: 'جهاز محل (EXE/محلي)',
    local: 'شبكة محلية',
    vps: 'سيرفر خاص (VPS)',
    cloud: 'سحابي',
  };

  let activeTab = 'fleet';
  let fleetFilter = 'all';
  let fleetQuery = '';
  let manualQuery = '';
  let lastIssuedKey = null;
  let cachedSaas = null;
  let cachedHq = null;
  let cachedLicenses = { serverSigningEnabled: false, licenses: [] };

  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = String(msg || '');
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3400);
  }

  async function api(url, { method = 'GET', body } = {}) {
    const opts = { method, headers: {} };
    if (body !== undefined) {
      opts.headers['content-type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const r = await fetch(url, opts);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error(data.error || `HTTP ${r.status}`);
      err.status = r.status;
      throw err;
    }
    return data;
  }

  function showDialog(html, wide = false) {
    const d = document.createElement('dialog');
    if (wide) d.className = 'wide';
    d.innerHTML = html;
    document.body.appendChild(d);
    d.addEventListener('close', () => d.remove());
    d.addEventListener('click', (e) => {
      if (e.target === d || e.target.closest('[data-close]')) d.close();
    });
    d.showModal();
    return d;
  }

  async function copyText(text, okMsg = 'تم النسخ') {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg);
    } catch {
      toast('حدد النص وانسخه يدويًا');
    }
  }

  function relTime(iso) {
    if (!iso) return 'لم يتصل بعد';
    const ms = Date.now() - Date.parse(iso);
    if (!Number.isFinite(ms) || ms < 0) return 'الآن';
    const m = Math.floor(ms / 60000);
    if (m < 1) return 'الآن';
    if (m < 60) return `منذ ${m} د`;
    const h = Math.floor(m / 60);
    if (h < 24) return `منذ ${h} س`;
    return `منذ ${Math.floor(h / 24)} ي`;
  }

  function fmtBytes(bytes) {
    const b = Number(bytes || 0);
    if (!b) return '—';
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
    return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  }

  function healthText(inst) {
    if (inst.status === 'killed') return '<span class="status-txt bad">موقوف فورًا</span>';
    if (inst.status === 'suspended') return '<span class="status-txt bad">موقوف</span>';
    if (inst.status === 'read_only') return '<span class="status-txt warn">قراءة فقط</span>';
    if (inst.isExpired) return '<span class="status-txt bad">اشتراك منتهي</span>';
    if (inst.hasErrors) return `<span class="status-txt bad">أعطال (${num(inst.openErrors)})</span>`;
    if (inst.isOnline) return '<span class="status-txt good">أونلاين</span>';
    if (inst.isStale) return '<span class="status-txt warn">متأخر (+24س)</span>';
    if (inst.lastSeenAt) return '<span class="status-txt muted">أوفلاين</span>';
    return '<span class="status-txt muted">بانتظار الربط</span>';
  }

  function saasStatusText(t) {
    const st = t.subscriptionStatus || t.status;
    if (st === 'suspended') return '<span class="status-txt bad">موقوف</span>';
    if (st === 'soft_suspended') return '<span class="status-txt bad">إيقاف ناعم</span>';
    if (st === 'grace') return '<span class="status-txt warn">فترة سماح</span>';
    if (st === 'trialing') return '<span class="status-txt warn">تجريبي</span>';
    return '<span class="status-txt good">نشط</span>';
  }

  function renderAuth(session) {
    $('#adminLogoutBtn').hidden = true;
    const setup = Boolean(session.needsSetup);
    $('#adminRoot').innerHTML = `<form class="card stack" id="adminAuthForm" style="max-width:440px;margin:7vh auto">
      <div class="stack" style="gap:6px">
        <h1 style="margin:0;font-size:22px">${setup ? 'إعداد كلمة سر مالك المنصة' : 'دخول مركز القيادة (Dukkan HQ)'}</h1>
        <p class="small muted" style="margin:0">${setup ? 'اختر كلمة سر قوية (10 أحرف على الأقل) لحماية لوحة إدارة كل النسخ والعملاء.' : 'أدخل كلمة سر مدير المنصة أو SAAS_ADMIN_KEY.'}</p>
      </div>
      <label class="field">كلمة السر<input type="password" id="admPw" autocomplete="${setup ? 'new-password' : 'current-password'}" required ${setup ? 'minlength="10"' : ''}></label>
      <div class="err" id="admErr"></div>
      <button class="btn primary" type="submit">${setup ? 'حفظ والدخول' : 'دخول'}</button>
    </form>`;

    $('#adminAuthForm').onsubmit = async (e) => {
      e.preventDefault();
      $('#admErr').textContent = '';
      try {
        await api(setup ? '/api/saas/admin/setup' : '/api/saas/admin/login', {
          method: 'POST',
          body: { password: $('#admPw').value },
        });
        boot();
      } catch (err) {
        $('#admErr').textContent = err.message;
      }
    };
  }

  function showTokenModal(businessName, storeCode, token) {
    const envSnippet = `HQ_SERVER_URL=${location.origin}\nHQ_INSTANCE_TOKEN=${token}\nHQ_HEARTBEAT_INTERVAL_MS=180000`;
    const d = showDialog(`<div class="stack" style="gap:12px">
      <h2 style="margin:0">تم تجهيز بيانات ربط النسخة</h2>
      <p class="small muted" style="margin:0">احفظ هذا الرمز الآن للعميل <b>${esc(businessName)}</b> (${esc(storeCode)})؛ لن يظهر مرة أخرى لأسباب أمنية.</p>
      <div class="copy"><pre class="mono ltr" style="margin:0">${esc(envSnippet)}</pre><button class="btn sm primary" type="button" id="cpEnvBtn">نسخ</button></div>
      <div class="row">
        <span class="spacer"></span>
        <button class="btn" type="button" data-close>تم الحفظ</button>
      </div>
    </div>`);
    $('#cpEnvBtn', d).onclick = () => copyText(envSnippet, 'تم نسخ إعدادات الربط');
  }

  function openCreateInstanceModal(onDone) {
    const d = showDialog(`<form id="hqNewInstForm" class="stack" style="gap:12px">
      <h2 style="margin:0">تسجيل نسخة عميل جديدة</h2>
      <div class="grid2">
        <label class="field">اسم المحل / العميل<input name="businessName" required maxlength="100" placeholder="سوبر ماركت النور"></label>
        <label class="field">كود النسخة (فريد)<input name="storeCode" class="ltr" maxlength="40" placeholder="NOOR-01"></label>
      </div>
      <div class="grid2">
        <label class="field">اسم المسؤول<input name="ownerName" maxlength="100"></label>
        <label class="field">رقم الهاتف<input name="ownerPhone" class="ltr" maxlength="40"></label>
      </div>
      <div class="grid3">
        <label class="field">المدينة<input name="city" maxlength="80"></label>
        <label class="field">نوع التشغيل<select name="deploymentType">
          <option value="desktop">جهاز محل (EXE/محلي)</option>
          <option value="vps">سيرفر خاص (VPS)</option>
          <option value="local">شبكة محلية</option>
          <option value="cloud">سحابي</option>
        </select></label>
        <label class="field">الباقة<select name="plan">
          <option value="trial">تجريبية (14 يوم)</option>
          <option value="starter">البداية الذكية (750 ج)</option>
          <option value="scale" selected>النمو والسلاسل (2,900 ج)</option>
          <option value="enterprise">المؤسسات (7,900 ج)</option>
        </select></label>
      </div>
      <div class="grid2">
        <label class="field">مدة الصلاحية (أيام)<input name="validDays" type="number" min="1" max="3650" value="365"></label>
        <label class="field">فترة السماح بدون نت (أيام)<input name="graceDays" type="number" min="0" max="60" value="7"></label>
      </div>
      <label class="field">ملاحظات داخلية<textarea name="notes" rows="2" maxlength="500"></textarea></label>
      <div class="err" id="hqInstErr"></div>
      <div class="row">
        <button class="btn primary" type="submit">إنشاء وتوليد رمز الربط</button>
        <span class="spacer"></span>
        <button class="btn" type="button" data-close>إلغاء</button>
      </div>
    </form>`, true);

    $('#hqNewInstForm', d).onsubmit = async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      $('#hqInstErr', d).textContent = '';
      try {
        const out = await api('/api/saas/admin/hq/instances', {
          method: 'POST',
          body: {
            businessName: f.businessName.value,
            storeCode: f.storeCode.value,
            ownerName: f.ownerName.value,
            ownerPhone: f.ownerPhone.value,
            city: f.city.value,
            deploymentType: f.deploymentType.value,
            plan: f.plan.value,
            validDays: Number(f.validDays.value || 365),
            graceDays: Number(f.graceDays.value || 7),
            notes: f.notes.value,
          },
        });
        d.close();
        showTokenModal(out.instance.businessName, out.instance.storeCode, out.token);
        onDone();
      } catch (err) {
        $('#hqInstErr', d).textContent = err.message;
      }
    };
  }

  async function openInstanceDetail(id, onChanged) {
    let detail;
    try {
      detail = await api(`/api/saas/admin/hq/instances/${encodeURIComponent(id)}`);
    } catch (err) {
      return toast(err.message);
    }
    const inst = detail.instance;
    const m = inst.metrics || {};
    const errs = Array.isArray(detail.errors) ? detail.errors : [];
    const daily = Array.isArray(detail.dailyMetrics) ? detail.dailyMetrics : [];

    const d = showDialog(`<div class="stack" style="gap:14px">
      <div class="row" style="align-items:flex-start;flex-wrap:wrap;gap:10px">
        <div>
          <h2 style="margin:0">${esc(inst.businessName)}</h2>
          <div class="small muted">${esc(inst.storeCode)} · ${esc(DEPLOY_LABELS[inst.deploymentType] || inst.deploymentType)} · ${esc(PLAN_LABELS[inst.plan] || inst.plan)}${inst.city ? ` · ${esc(inst.city)}` : ''}</div>
        </div>
        <span class="spacer"></span>
        <div>${healthText(inst)}</div>
      </div>

      <div class="grid4">
        <div class="kpi"><span class="lbl2">مبيعات اليوم</span><span class="val">${money(m.salesTodayTotal, m.currency || 'ج.م')}</span><span class="sub">${num(m.salesTodayCount)} فاتورة</span></div>
        <div class="kpi"><span class="lbl2">مبيعات الشهر</span><span class="val">${money(m.salesMonthTotal, m.currency || 'ج.م')}</span><span class="sub">${num(m.salesMonthCount)} فاتورة</span></div>
        <div class="kpi"><span class="lbl2">المنتجات / الموظفون</span><span class="val">${num(m.productsCount)}</span><span class="sub">${num(m.staffCount)} موظف · ${num(m.lowStockCount)} ناقص</span></div>
        <div class="kpi"><span class="lbl2">الأجهزة / قاعدة البيانات</span><span class="val">${num((m.activeSessions || 0) + (m.syncDevices || 0))}</span><span class="sub">${fmtBytes(m.dbBytes)} · ${esc(inst.appVersion || '—')}</span></div>
      </div>

      <div class="small muted" style="display:flex;flex-wrap:wrap;gap:14px">
        <span>آخر نبض: <b>${esc(relTime(inst.lastSeenAt))}</b></span>
        <span>الصلاحية: <b>${inst.expiresAt ? esc(String(inst.expiresAt).slice(0, 10)) : 'مفتوحة'}</b>${inst.daysLeft !== null ? ` (${num(inst.daysLeft)} ي)` : ''}</span>
        <span>زمن الاستجابة: <b>${m.avgLatencyMs ? `${num(m.avgLatencyMs)} ms` : '—'}</b></span>
        <span>المسؤول: <b>${esc(inst.ownerName || '—')}</b> ${esc(inst.ownerPhone || '')}</span>
      </div>

      <div class="card stack" style="gap:10px;background:var(--bg)">
        <strong class="small">تحكم عن بُعد في النسخة</strong>
        <div class="row" style="flex-wrap:wrap;gap:6px">
          <button class="btn sm" type="button" data-act="ext30">تمديد +30 يوم</button>
          <button class="btn sm" type="button" data-act="ext365">تمديد +سنة</button>
          <button class="btn sm" type="button" data-act="readonly">وضع قراءة فقط</button>
          <button class="btn sm primary" type="button" data-act="activate">تفعيل كامل</button>
          <button class="btn sm danger" type="button" data-act="kill">إيقاف فوري</button>
          <button class="btn sm" type="button" data-act="rotate">تدوير رمز الربط</button>
        </div>
        <form id="hqDirectMsg" class="row" style="gap:8px;flex-wrap:wrap">
          <input name="message" placeholder="إرسال تنبيه مباشر يظهر داخل نسخة العميل..." style="flex:1;min-width:220px" required>
          <button class="btn sm primary" type="submit">إرسال</button>
        </form>
      </div>

      ${errs.length ? `<div class="stack" style="gap:6px">
        <strong class="small">سجل الأعطال (${num(errs.filter((x) => !x.resolved).length)} مفتوح)</strong>
        <div class="table-wrap"><table style="min-width:0">
          <thead><tr><th>الرسالة</th><th>المسار</th><th>التكرار</th><th>الحالة</th></tr></thead>
          <tbody>${errs.slice(0, 12).map((e) => `<tr>
            <td class="small">${esc(e.message)}</td>
            <td class="mono xs muted">${esc(e.route || '—')}</td>
            <td class="num small">${num(e.count)}</td>
            <td>${e.resolved ? '<span class="status-txt good">محلول</span>' : `<button class="btn xs" type="button" data-fix-err="${esc(e.id)}">تم الحل</button>`}</td>
          </tr>`).join('')}</tbody>
        </table></div>
      </div>` : '<p class="small muted" style="margin:0">لا توجد أعطال مسجّلة لهذه النسخة.</p>'}

      ${daily.length ? `<div class="stack" style="gap:6px">
        <strong class="small">ملخص آخر الأيام</strong>
        <div class="table-wrap"><table style="min-width:0">
          <thead><tr><th>اليوم</th><th>فواتير</th><th>المبيعات</th><th>المنتجات</th><th>الأجهزة</th><th>أخطاء</th></tr></thead>
          <tbody>${daily.slice(0, 7).map((r) => `<tr>
            <td class="mono small">${esc(r.day)}</td>
            <td class="num small">${num(r.salesCount)}</td>
            <td class="num small">${num(r.salesTotal)}</td>
            <td class="num small">${num(r.productsCount)}</td>
            <td class="num small">${num(r.devicesOnline)}</td>
            <td class="num small">${r.errorsCount ? `<span class="status-txt bad">${num(r.errorsCount)}</span>` : '0'}</td>
          </tr>`).join('')}</tbody>
        </table></div>
      </div>` : ''}

      <div class="row">
        <button class="btn sm danger" type="button" id="hqDelInstBtn">حذف السجل</button>
        <span class="spacer"></span>
        <button class="btn" type="button" data-close>إغلاق</button>
      </div>
    </div>`, true);

    const runPatch = async (body, msg) => {
      try {
        await api(`/api/saas/admin/hq/instances/${encodeURIComponent(id)}`, { method: 'PATCH', body });
        toast(msg);
        d.close();
        onChanged();
      } catch (err) { toast(err.message); }
    };

    $$('[data-act]', d).forEach((btn) => {
      btn.onclick = async () => {
        const act = btn.dataset.act;
        if (act === 'ext30') return runPatch({ extendDays: 30, status: 'active' }, 'تم تمديد الاشتراك 30 يوم');
        if (act === 'ext365') return runPatch({ extendDays: 365, status: 'active' }, 'تم تمديد الاشتراك سنة');
        if (act === 'readonly') return runPatch({ status: 'read_only', suspendReason: 'تم تحويل النسخة إلى وضع القراءة فقط لحين المراجعة.' }, 'تم التحويل إلى وضع القراءة فقط');
        if (act === 'activate') return runPatch({ status: 'active', suspendReason: '' }, 'تم تفعيل النسخة');
        if (act === 'kill') {
          const reasonBox = showDialog(`<form id="killForm" class="stack">
            <h3 style="margin:0">تأكيد إيقاف النسخة</h3>
            <label class="field">سبب الإيقاف (يظهر لصاحب المحل)<input name="reason" value="انتهاء الاشتراك أو مخالفة شروط الاستخدام" required></label>
            <div class="row"><button class="btn danger" type="submit">تأكيد الإيقاف</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
          </form>`);
          $('#killForm', reasonBox).onsubmit = async (ev) => {
            ev.preventDefault();
            const reason = ev.currentTarget.reason.value.trim();
            reasonBox.close();
            await runPatch({ status: 'killed', suspendReason: reason }, 'تم إيقاف النسخة وإرسال الأمر');
          };
          return;
        }
        if (act === 'rotate') {
          try {
            const out = await api(`/api/saas/admin/hq/instances/${encodeURIComponent(id)}/token/rotate`, { method: 'POST', body: {} });
            showTokenModal(inst.businessName, inst.storeCode, out.token);
          } catch (err) { toast(err.message); }
        }
      };
    });

    $('#hqDirectMsg', d).onsubmit = async (e) => {
      e.preventDefault();
      const message = e.currentTarget.message.value.trim();
      if (!message) return;
      try {
        await api(`/api/saas/admin/hq/instances/${encodeURIComponent(id)}/command`, {
          method: 'POST',
          body: { type: 'notice', payload: { title: 'رسالة من إدارة دكان', message, severity: 'info' } },
        });
        toast('تم جدولة الرسالة للنسخة');
        e.currentTarget.reset();
      } catch (err) { toast(err.message); }
    };

    $$('[data-fix-err]', d).forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/saas/admin/hq/errors/${encodeURIComponent(b.dataset.fixErr)}/resolve`, { method: 'POST', body: {} });
          toast('تم إغلاق العطل');
          d.close();
          onChanged();
        } catch (err) { toast(err.message); }
      };
    });

    $('#hqDelInstBtn', d).onclick = async () => {
      const conf = showDialog(`<div class="stack">
        <h3 style="margin:0">حذف سجل «${esc(inst.businessName)}»؟</h3>
        <p class="small muted" style="margin:0">سيُحذف السجل والقياسات من لوحة القيادة فقط ولن تتأثر بيانات المحل المحلية.</p>
        <div class="row"><button class="btn danger" type="button" id="doDelInst">نعم، حذف</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
      </div>`);
      $('#doDelInst', conf).onclick = async () => {
        try {
          await api(`/api/saas/admin/hq/instances/${encodeURIComponent(id)}`, { method: 'DELETE' });
          conf.close();
          d.close();
          toast('تم حذف السجل');
          onChanged();
        } catch (err) { toast(err.message); }
      };
    };
  }

  function openCreateTenantModal(onDone) {
    const d = showDialog(`<form id="newTenantForm" class="stack">
      <h2 style="margin:0">إنشاء متجر سحابي جديد</h2>
      <label class="field">اسم المتجر<input name="businessName" required maxlength="80"></label>
      <label class="field">رابط المتجر (slug)<input name="slug" class="ltr" required maxlength="32" placeholder="my-shop"></label>
      <label class="field">البريد الإلكتروني للمالك<input name="email" type="email" class="ltr" required></label>
      <label class="field">كلمة سر المالك (8+ أحرف)<input name="password" type="password" required minlength="8"></label>
      <div class="grid2">
        <label class="field">الباقة<select name="plan">
          <option value="trial">تجريبية (14 يوم)</option>
          <option value="starter" selected>البداية الذكية (750 ج)</option>
          <option value="scale">النمو والسلاسل (2,900 ج)</option>
          <option value="enterprise">المؤسسات (7,900 ج)</option>
        </select></label>
        <label class="field">الدورة<select name="billingCycle">
          <option value="monthly">شهري</option>
          <option value="yearly">سنوي</option>
        </select></label>
      </div>
      <div class="err" id="ntErr"></div>
      <div class="row">
        <button class="btn primary" type="submit">إنشاء المتجر</button>
        <span class="spacer"></span>
        <button class="btn" type="button" data-close>إلغاء</button>
      </div>
    </form>`);
    $('#newTenantForm', d).onsubmit = async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      $('#ntErr', d).textContent = '';
      try {
        await api('/api/saas/admin/tenants', {
          method: 'POST',
          body: {
            businessName: f.businessName.value,
            slug: f.slug.value,
            email: f.email.value,
            password: f.password.value,
            plan: f.plan.value,
            billingCycle: f.billingCycle.value,
          },
        });
        d.close();
        toast('تم إنشاء المتجر السحابي');
        onDone();
      } catch (err) { $('#ntErr', d).textContent = err.message; }
    };
  }

  function openProofModal(reqId) {
    showDialog(`<div class="stack">
      <h3 style="margin:0">إيصال التحويل</h3>
      <img src="/api/saas/admin/proofs/${encodeURIComponent(reqId)}" alt="إيصال التحويل" style="max-width:100%;max-height:70vh;object-fit:contain;border-radius:10px;border:1px solid var(--line)">
      <div class="row"><span class="spacer"></span><button class="btn" type="button" data-close>إغلاق</button></div>
    </div>`, true);
  }

  function openRejectModal(reqId, onDone) {
    const d = showDialog(`<form id="admRejectForm" class="stack">
      <h3 style="margin:0">رفض طلب الترقية</h3>
      <label class="field">سبب الرفض (يظهر لصاحب المتجر)<textarea name="reason" rows="3" maxlength="300" placeholder="مثال: صورة التحويل غير واضحة أو المبلغ غير مطابق"></textarea></label>
      <div class="err" id="rejErr"></div>
      <div class="row"><button class="btn danger" type="submit">تأكيد الرفض</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
    </form>`);
    $('#admRejectForm', d).onsubmit = async (e) => {
      e.preventDefault();
      try {
        await api(`/api/saas/admin/upgrade-requests/${encodeURIComponent(reqId)}/resolve`, {
          method: 'POST',
          body: { action: 'reject', reason: e.currentTarget.reason.value.trim() },
        });
        d.close();
        toast('تم رفض الطلب');
        onDone();
      } catch (err) { $('#rejErr', d).textContent = err.message; }
    };
  }

  function filterInstances(list) {
    const q = fleetQuery.trim().toLowerCase();
    return list.filter((i) => {
      if (fleetFilter === 'online' && !i.isOnline) return false;
      if (fleetFilter === 'attention' && !(i.isStale || i.isExpired || i.hasErrors || (i.daysLeft !== null && i.daysLeft <= 7))) return false;
      if (fleetFilter === 'suspended' && !['suspended', 'killed', 'read_only', 'cancelled'].includes(i.status)) return false;
      if (fleetFilter === 'error' && !i.hasErrors) return false;
      if (q) {
        const hay = `${i.businessName} ${i.storeCode} ${i.ownerName} ${i.ownerPhone} ${i.city}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderFleetTab() {
    const hq = cachedHq || { summary: {}, instances: [], alerts: [] };
    const s = hq.summary || {};
    const rows = filterInstances(hq.instances || []);
    const filters = [
      ['all', `الكل (${num(s.totalInstances || 0)})`],
      ['online', `أونلاين (${num(s.online || 0)})`],
      ['attention', `يحتاج متابعة (${num(s.attention || 0)})`],
      ['error', `به أعطال (${num(s.openErrors || 0)})`],
      ['suspended', `موقوف (${num(s.suspended || 0)})`],
    ];

    return `<div class="stack" style="gap:16px">
      <div class="grid4">
        <div class="kpi accent"><span class="lbl2">إجمالي النسخ المباعة</span><span class="val">${num(s.totalInstances || 0)}</span><span class="sub">${num(s.online || 0)} أونلاين الآن</span></div>
        <div class="kpi good"><span class="lbl2">مبيعات اليوم (الأسطول)</span><span class="val">${money(s.salesTodayTotal || 0)}</span><span class="sub">${num(s.salesTodayCount || 0)} فاتورة</span></div>
        <div class="kpi"><span class="lbl2">الأجهزة المتصلة</span><span class="val">${num(s.totalDevices || 0)}</span><span class="sub">${num(s.offline || 0)} نسخة أوفلاين</span></div>
        <div class="kpi ${s.openErrors ? 'bad' : ''}"><span class="lbl2">أعطال وتنبيهات مفتوحة</span><span class="val">${num(s.openErrors || 0)}</span><span class="sub">${num(s.attention || 0)} نسخة تحتاج متابعة</span></div>
      </div>

      ${(hq.alerts || []).length ? `<section class="card stack" style="gap:8px">
        <strong class="small">تنبيهات تلقائية (${num(hq.alerts.length)})</strong>
        <div class="stack" style="gap:6px">${hq.alerts.slice(0, 6).map((a) => `<div class="row small" style="justify-content:space-between;border-bottom:1px solid var(--line);padding-bottom:6px">
          <span><b class="status-txt ${a.severity === 'critical' ? 'bad' : 'warn'}">${esc(a.businessName)}</b> · ${esc(a.message)}</span>
          <button class="btn xs" type="button" data-open-inst="${esc(a.instanceId)}">فحص</button>
        </div>`).join('')}</div>
      </section>` : ''}

      <section class="card stack" style="gap:12px">
        <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">
          <div class="search-wrap" style="min-width:220px"><input type="search" id="hqSearch" value="${esc(fleetQuery)}" placeholder="ابحث باسم المحل أو الكود أو الهاتف..."></div>
          <div class="row" style="gap:6px;flex-wrap:wrap">
            ${filters.map(([k, lbl]) => `<button class="btn xs ${fleetFilter === k ? 'primary' : ''}" type="button" data-flt="${k}">${esc(lbl)}</button>`).join('')}
          </div>
          <span class="spacer"></span>
          <button class="btn sm primary" type="button" id="hqNewInstBtn">+ نسخة عميل جديدة</button>
        </div>

        ${rows.length ? `<div class="table-wrap"><table>
          <thead><tr><th>المحل / الكود</th><th>الحالة</th><th>آخر نبض</th><th>مبيعات اليوم</th><th>الموظفون / الأجهزة</th><th>الباقة والصلاحية</th><th></th></tr></thead>
          <tbody>${rows.map((i) => {
            const m = i.metrics || {};
            return `<tr>
              <td><b>${esc(i.businessName)}</b><br><span class="mono xs muted">${esc(i.storeCode)} · ${esc(i.appVersion || '—')}</span></td>
              <td>${healthText(i)}</td>
              <td class="small muted">${esc(relTime(i.lastSeenAt))}</td>
              <td class="num small">${m.salesTodayCount !== undefined ? `<b>${num(m.salesTodayTotal)}</b><br><span class="xs muted">${num(m.salesTodayCount)} فاتورة</span>` : '—'}</td>
              <td class="num small muted">${m.staffCount !== undefined ? `${num(m.staffCount)} موظف · ${num((m.activeSessions || 0) + (m.syncDevices || 0))} جهاز` : '—'}</td>
              <td class="small">${esc(PLAN_LABELS[i.plan] || i.plan)}<br><span class="xs muted">${i.expiresAt ? esc(String(i.expiresAt).slice(0, 10)) : 'مفتوحة'}</span></td>
              <td><button class="btn xs" type="button" data-open-inst="${esc(i.id)}">إدارة</button></td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>` : `<div class="empty"><b>لا توجد نسخ مطابقة</b><span class="small muted">سجّل أول نسخة مباعة لعميل وستبدأ بمتابعة نشاطها تلقائيًا فور ربطها بالرمز.</span></div>`}
      </section>
    </div>`;
  }

  function renderSaasTab() {
    const data = cachedSaas || { summary: {}, tenants: [] };
    const sm = data.summary || {};
    const tenants = data.tenants || [];
    return `<div class="stack" style="gap:16px">
      <div class="grid4">
        <div class="kpi accent"><span class="lbl2">المتاجر السحابية</span><span class="val">${num(sm.totalTenants)}</span><span class="sub">${num(sm.activePaid)} مدفوع</span></div>
        <div class="kpi"><span class="lbl2">تجريبية</span><span class="val">${num(sm.trialing)}</span></div>
        <div class="kpi"><span class="lbl2">سماح / إيقاف ناعم</span><span class="val">${num(sm.inGrace || 0)} / ${num(sm.softSuspended || 0)}</span></div>
        <div class="kpi good"><span class="lbl2">الإيراد الشهري (MRR)</span><span class="val">${money(sm.mrr)}</span><span class="sub">${num(sm.paidPayments || 0)} دفعة</span></div>
      </div>

      <section class="card stack" style="gap:12px">
        <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center">
          <strong class="small">المتاجر المسجّلة (${num(tenants.length)})</strong>
          <span class="xs muted">نشط بالذاكرة: ${num(sm.activeWorkspaces || 0)}</span>
          <span class="spacer"></span>
          <button class="btn sm" type="button" id="admRemindersBtn">تشغيل التذكيرات</button>
          <button class="btn sm primary" type="button" id="admNewTenantBtn">+ متجر سحابي</button>
        </div>
        ${tenants.length ? `<div class="table-wrap"><table>
          <thead><tr><th>المتجر</th><th>المالك</th><th>الحالة</th><th>الباقة</th><th>الاستهلاك</th><th>إجراءات</th></tr></thead>
          <tbody>${tenants.map((t) => `<tr>
            <td><b>${esc(t.businessName)}</b><br><a class="mono xs" href="${esc(t.workspaceUrl)}" target="_blank" rel="noopener">/t/${esc(t.slug)}/</a> · <a class="xs muted" href="${esc(t.storeUrl)}" target="_blank" rel="noopener">المتجر</a></td>
            <td class="small ltr">${esc(t.ownerEmail)}</td>
            <td>${saasStatusText(t)}</td>
            <td><select data-plan-slug="${esc(t.slug)}" style="min-height:32px;padding:4px 8px">
              ${['trial', 'starter', 'pro', 'business', 'scale', 'enterprise'].map((p) => `<option value="${p}" ${t.plan === p ? 'selected' : ''}>${esc(PLAN_LABELS[p])}</option>`).join('')}
            </select></td>
            <td class="small muted">${t.usage?.products != null ? `${num(t.usage.products)} منتج · ${num(t.usage.monthlySales)} فاتورة` : 'خامل'}</td>
            <td><div class="row nowrap" style="gap:5px">
              <button class="btn xs" type="button" data-ext-slug="${esc(t.slug)}" data-ext-days="30">+30ي</button>
              <button class="btn xs ${t.status === 'suspended' ? 'primary' : 'danger'}" type="button" data-tog-slug="${esc(t.slug)}" data-tog-status="${t.status === 'suspended' ? 'active' : 'suspended'}">${t.status === 'suspended' ? 'تفعيل' : 'إيقاف'}</button>
            </div></td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<div class="empty"><b>لا توجد متاجر سحابية بعد</b></div>'}
      </section>
    </div>`;
  }

  function renderRequestsTab() {
    const reqs = (cachedSaas?.upgradeRequests || []).filter((r) => r.status === 'pending');
    return `<section class="card stack" style="gap:12px">
      <h2 style="margin:0">طلبات الترقية والتحويلات (${num(reqs.length)})</h2>
      ${reqs.length ? `<div class="table-wrap"><table style="min-width:0">
        <thead><tr><th>المتجر</th><th>الترقية</th><th>الطريقة</th><th>المرجع والإيصال</th><th>ملاحظة</th><th>إجراء</th></tr></thead>
        <tbody>${reqs.map((r) => `<tr>
          <td><b>${esc(r.businessName)}</b><br><span class="mono xs muted">${esc(r.tenantSlug)}</span></td>
          <td class="small">${esc(PLAN_LABELS[r.fromPlan] || r.fromPlan)} ← <b>${esc(PLAN_LABELS[r.requestedPlan] || r.requestedPlan)}</b><br><span class="muted">${r.billingCycle === 'yearly' ? 'سنوي' : 'شهري'}</span></td>
          <td class="small">${esc(METHOD_LABELS[r.method] || r.method)}</td>
          <td class="small">${r.reference ? `<span class="mono">${esc(r.reference)}</span>` : '—'}${r.hasProof ? `<br><button class="btn xs" type="button" data-proof-id="${esc(r.id)}" style="margin-top:4px">عرض الإيصال</button>` : ''}</td>
          <td class="small muted">${esc(r.note || '—')}</td>
          <td><div class="row nowrap" style="gap:6px">
            <button class="btn xs primary" type="button" data-res-approve="${esc(r.id)}">قبول</button>
            <button class="btn xs danger" type="button" data-res-reject="${esc(r.id)}">رفض</button>
          </div></td>
        </tr>`).join('')}</tbody>
      </table></div>` : '<div class="empty"><b>لا توجد طلبات معلّقة حاليًا</b></div>'}
    </section>`;
  }

  function renderErrorsTab() {
    const errs = cachedHq?.errors || [];
    return `<section class="card stack" style="gap:12px">
      <h2 style="margin:0">الأعطال المفتوحة في نسخ العملاء (${num(errs.length)})</h2>
      ${errs.length ? `<div class="table-wrap"><table style="min-width:0">
        <thead><tr><th>المحل</th><th>الخطأ</th><th>المسار</th><th>مرات الحدوث</th><th>آخر ظهور</th><th></th></tr></thead>
        <tbody>${errs.map((e) => `<tr>
          <td><b>${esc(e.businessName)}</b><br><span class="mono xs muted">${esc(e.storeCode)}</span></td>
          <td class="small">${esc(e.message)}</td>
          <td class="mono xs muted">${esc(e.route || '—')}</td>
          <td class="num small">${num(e.count)}</td>
          <td class="small muted">${esc(relTime(e.lastSeenAt))}</td>
          <td><button class="btn xs primary" type="button" data-fix-err="${esc(e.id)}">تم الحل</button></td>
        </tr>`).join('')}</tbody>
      </table></div>` : '<div class="empty"><b>ممتاز — لا توجد أعطال مفتوحة</b></div>'}
    </section>`;
  }

  function renderBroadcastsTab() {
    const list = cachedHq?.broadcasts || [];
    return `<div class="grid2" style="gap:16px;align-items:start">
      <form class="card stack" id="hqBroadcastForm" style="gap:10px">
        <h2 style="margin:0">إرسال رسالة جماعية لكل النسخ</h2>
        <label class="field">العنوان<input name="title" required maxlength="120" placeholder="تحديث جديد متاح"></label>
        <label class="field">نص الرسالة<textarea name="message" required rows="3" maxlength="800"></textarea></label>
        <div class="grid2">
          <label class="field">الأهمية<select name="severity"><option value="info">معلومة</option><option value="warning">تنبيه</option><option value="critical">هام جدًا</option></select></label>
          <label class="field">الفئة المستهدفة<select name="targetPlan"><option value="all">كل الباقات</option><option value="trial">تجريبية</option><option value="starter">البداية الذكية (750 ج)</option><option value="scale">النمو والسلاسل (2,900 ج)</option><option value="enterprise">المؤسسات (7,900 ج)</option></select></label>
        </div>
        <button class="btn primary sm" type="submit">نشر الرسالة</button>
      </form>

      <section class="card stack" style="gap:10px">
        <h2 style="margin:0">الرسائل المنشورة (${num(list.length)})</h2>
        ${list.length ? `<div class="stack" style="gap:8px">${list.map((b) => `<div class="row" style="align-items:flex-start;justify-content:space-between;border-bottom:1px solid var(--line);padding-bottom:8px;gap:10px">
          <div>
            <b class="status-txt ${b.severity === 'critical' ? 'bad' : b.severity === 'warning' ? 'warn' : 'good'}">${esc(b.title)}</b>
            <div class="small muted">${esc(b.message)}</div>
            <div class="xs muted">${esc(b.targetPlan === 'all' ? 'الكل' : (PLAN_LABELS[b.targetPlan] || b.targetPlan))} · ${esc(relTime(b.createdAt))}</div>
          </div>
          <button class="btn xs danger" type="button" data-del-bc="${esc(b.id)}">حذف</button>
        </div>`).join('')}</div>` : '<p class="small muted" style="margin:0">لا توجد رسائل جماعية بعد.</p>'}
      </section>
    </div>`;
  }

  function renderSettingsTab() {
    const ps = cachedSaas?.paymentSettings || {};
    const payments = cachedSaas?.payments || [];
    const integrations = cachedSaas?.integrations?.items || [];
    const readyCount = cachedSaas?.integrations?.readyCount ?? 0;
    const totalCount = cachedSaas?.integrations?.totalCount ?? integrations.length;
    const statusBadge = (st) => {
      if (st === 'ready') return '<span class="status-txt good">جاهز</span>';
      if (st === 'offline') return '<span class="status-txt good">آمن (أوفلاين)</span>';
      if (st === 'partial') return '<span class="status-txt warn">ناقص جزئيًا</span>';
      return '<span class="status-txt warn">بانتظار المفاتيح</span>';
    };
    return `<div class="stack" style="gap:16px">
      <div class="grid2" style="gap:16px;align-items:start">
        <form class="card stack" id="admPaySettingsForm" style="gap:10px">
          <div class="row" style="align-items:center;gap:8px;flex-wrap:wrap">
            <h2 style="margin:0">إعدادات التحصيل اليدوي</h2>
            <span class="spacer"></span>
            <span class="xs muted">Paymob: <b>${cachedSaas?.paymobConfigured ? 'مفعّل' : 'غير مهيّأ'}</b></span>
          </div>
          <label class="field">عنوان إنستاباي<input name="instapayHandle" class="ltr" value="${esc(ps.instapayHandle || '')}" placeholder="example@instapay"></label>
          <label class="field">رقم فودافون كاش / المحفظة<input name="vodafoneCashNumber" class="ltr" value="${esc(ps.vodafoneCashNumber || '')}"></label>
          <label class="field">بيانات الحساب البنكي<textarea name="bankAccountText" rows="2">${esc(ps.bankAccountText || '')}</textarea></label>
          <label class="field">تعليمات التحويل<textarea name="instructions" rows="2">${esc(ps.instructions || '')}</textarea></label>
          <button class="btn primary sm" type="submit">حفظ</button>
        </form>
        <section class="card stack" style="gap:10px">
          <h2 style="margin:0">سجل دفعات Paymob (${num(payments.length)})</h2>
          ${payments.length ? `<div class="table-wrap"><table>
            <thead><tr><th>المتجر</th><th>المبلغ</th><th>الحالة</th><th>التاريخ</th></tr></thead>
            <tbody>${payments.slice(0, 15).map((pay) => `<tr>
              <td class="mono small">${esc(pay.tenantSlug)}</td>
              <td class="num small">${money((pay.amountCents || 0) / 100)}</td>
              <td><span class="status-txt ${pay.status === 'paid' ? 'good' : pay.status === 'failed' ? 'bad' : 'warn'}">${pay.status === 'paid' ? 'مدفوع' : pay.status === 'failed' ? 'فشل' : 'معلّق'}</span></td>
              <td class="small muted num">${esc(String(pay.paidAt || pay.createdAt || '').slice(0, 10))}</td>
            </tr>`).join('')}</tbody>
          </table></div>` : '<p class="small muted" style="margin:0">لا توجد عمليات دفع إلكتروني بعد.</p>'}
        </section>
      </div>

      <section class="card stack" style="gap:12px">
        <div class="row" style="align-items:center;gap:8px;flex-wrap:wrap">
          <h2 style="margin:0">جاهزية التكاملات الخارجية</h2>
          <span class="spacer"></span>
          <span class="xs muted num">${num(readyCount)} / ${num(totalCount)} جاهز (بدون كشف أي أسرار)</span>
        </div>
        ${integrations.length ? `<div class="table-wrap"><table>
          <thead><tr><th>التكامل</th><th>الوضع</th><th>الحالة</th><th>المتغيرات المطلوبة</th><th>الإجراء التالي</th></tr></thead>
          <tbody>${integrations.map((it) => `<tr>
            <td><b>${esc(it.label)}</b></td>
            <td class="mono xs muted">${esc(it.mode)}</td>
            <td>${statusBadge(it.status)}</td>
            <td class="mono xs muted">${it.missing?.length ? esc(it.missing.join('، ')) : 'مكتمل'}</td>
            <td class="small">${esc(it.note)}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="small muted" style="margin:0">شغّل npm run check:integrations على الخادم لفحص كل التكاملات.</p>'}
      </section>

      <section class="card stack" style="gap:10px">
        <h2 style="margin:0">حزمة النسخ والتسليم للمحلات</h2>
        <div class="table-wrap"><table>
          <thead><tr><th>النسخة</th><th>الاستخدام الأنسب</th><th>مصدر التجهيز</th></tr></thead>
          <tbody>
            <tr><td><b>الويب وPWA</b></td><td class="small">تشغيل فوري على الكمبيوتر والتابلت والموبايل بدون إنترنت</td><td class="mono xs muted">/ (جاهز الآن)</td></tr>
            <tr><td><b>Windows EXE</b></td><td class="small">تثبيت مباشر بضغطة واحدة داخل المحل مع خادم محلي</td><td class="mono xs muted">desktop/ · build-windows-exe.yml</td></tr>
            <tr><td><b>تطبيق المندوبات APK</b></td><td class="small">بيع ميداني وطباعة بلوتوث ومزامنة مع المحل</td><td class="mono xs muted">mobile/rep-app/ · build-rep-apk.yml</td></tr>
            <tr><td><b>خادم أندرويد APK</b></td><td class="small">تشغيل دكان بالكامل على هاتف المالك بدون كمبيوتر</td><td class="mono xs muted">mobile/server-app/ · release.yml</td></tr>
            <tr><td><b>دليل التسليم الموحد</b></td><td class="small">قائمة فحص الأجهزة والنسخ الاحتياطي وتفعيل المفاتيح</td><td class="mono xs muted">docs/DELIVERY_CHECKLIST_AR.md</td></tr>
          </tbody>
        </table></div>
      </section>
    </div>`;
  }

  const OWNER_MANUAL_SECTIONS = [
    {
      title: '1. فهم البرنامج بالكامل (خريطة النظام من الألف إلى الياء)',
      body: 'دكان ERP مبني على Node.js 22 وSQLite WAL مع واجهة PWA تعمل أوفلاين وخطوط عربية محلية. أهم الشاشات: #pos (الكاشير والميزان والدفع المختلط)، #command (مركز القرار التنفيذي: المدير المالي، موازنة الفروع، استرجاع العملاء، حزمة المحاسب وقفل الشهر، رادار مكافحة التلاعب، فحص دقة النظام بالقرش)، #eta (الضرائب المصرية v1.0 & v1.2)، #accounting (القيد المزدوج)، #warehouses (الفروع والتحويلات)، #reps (المناديب وAPK)، /portal (بوابة العملاء والموردين)، /store (المتجر العام)، /admin (بوابة المالك HQ ومصنع التراخيص).',
    },
    {
      title: '2. متطلبات التسطيب والأجهزة ومتغيرات البيئة الدقيقة',
      body: 'الأجهزة: كمبيوتر Windows 10/11 (رام 4GB+، 10GB مساحة)، متصفح Chrome/Edge، قارئ باركود USB/HID، طابعة حرارية 80mm أو 58mm، ميزان باركود EAN-13، ودرج نقدية. أهم المتغيرات في .env: DUKKAN_VAULT_KEY (تشفير AES-256-GCM لأسرار الضرائب)، SAAS_ADMIN_KEY (دخول /admin)، HQ_SERVER_URL وHQ_INSTANCE_TOKEN وHQ_PUBLIC_KEY_PEM (ربط نسخ العملاء ببوابة HQ)، TRUST_PROXY=true (خلف HTTPS/Cloudflare)، BACKUP_RCLONE_REMOTE (النسخ السحابي التلقائي).',
    },
    {
      title: '3. إزاي تسطّبه للمحلات (4 أوضاع عملية خطوة بخطوة)',
      body: '(1) محل واحد ويندوز: شغّل INSTALL-ONE-CLICK.bat أو Windows EXE وفعّل التشغيل التلقائي عبر ENABLE-AUTOSTART.bat. (2) شبكة محل داخلية (LAN): الجهاز الرئيسي يفتح الخادم، وباقي الكاشيرات والتابلت تفتح عنوان IP المحلي بدون إنترنت. (3) موبايل صاحب المحل + مناديب: ثبّت dukkan-server.apk على موبايل المالك، وNetBird على نفس الشبكة، وdukkan-rep.apk للمندوب (راجع START-HERE.md). (4) سحابي لسلاسل الفروع: أنشئ نسخة العميل من /admin، سلّمه HQ_INSTANCE_TOKEN وHQ_SERVER_URL ومفتاح ترخيص Ed25519 مربوط بـ storeCode، وجرّب أول فاتورة ومرتجع ونسخة احتياطية مشفّرة قبل التسليم.',
    },
    {
      title: '4. إصدار مفاتيح التراخيص (Ed25519) والتحكم عن بُعد',
      body: 'المفتاح العام فقط داخل src/license.js، والمفتاح الخاص تملكه أنت وحدك أوفلاين. توليد زوج مفاتيح مرة واحدة: node scripts/license-keygen.mjs keypair --out ./owner-secrets. إصدار مفتاح مربوط بكود متجر العميل: node scripts/license-keygen.mjs sign --key ./owner-secrets/dukkan-license-private.pem --shop "اسم المحل" --store-code "STR-XXXXXX" --plan enterprise --days 365. لإيقاف عميل عن بُعد فورًا: من تبويب «النسخ المباعة» اضغط Suspend أو Read-only. لإلغاء مفتاح أوفلاين: Revoke من سجل التراخيص.',
    },
    {
      title: '5. تفعيل الضرائب المصرية (ETA v1.0 & v1.2)',
      body: 'اطلب من صاحب المحل التسجيل في بوابة مصلحة الضرائب والحصول على Client ID / Client Secret أو POS Serial / Pre-shared Key. أدخلها من داخل دكان (#eta ← إعداد الربط)، اختر Pre-Prod أولًا للتجربة واضغط «اختبار الاتصال»، ثم فعّل الإنتاج والإرسال التلقائي في الخلفية كل 60 ثانية. للقبول الحي في الإنتاج يلزم شهادة ختم إلكتروني (USB Token PKCS#11 أو Cloud HSM). كل الأسرار مشفّرة بـ AES-256-GCM.',
    },
    {
      title: '6. دليل البيع والإقناع والرد على الاعتراضات (Sales Playbook)',
      body: 'استهدف محلات ومجموعات مبيعاتها اليومية فوق 30 ألف جنيه أو لديها فرعين فأكثر. اعرض النظام في 5 دقائق من زاوية «حماية الأرباح» لا الكاشير: افتح المدير المالي، رادار مكافحة التلاعب، وقفل الشهر للمحاسب، واستخدم حاسبة ROI في /landing لإثبات أن النظام يسترد ثمنه في أيام. الردود السريعة: «السعر غالي» ← بيمنع خصومات وهدر ومرتجعات بأضعاف الاشتراك. «النت بيقطع» ← يشتغل أوفلاين 100%. «خايف على بياناتي» ← تشفير AES-256-GCM وسلسلة تدقيق SHA-256 ونسخ احتياطي مشفر. السلم الرسمي: البداية الذكية 750 ج/شهر (7,500/سنة) · النمو والسلاسل 2,900 ج/شهر (29,000/سنة) · المؤسسات 7,900 ج/شهر (79,000/سنة).',
    },
    {
      title: '7. قائمة التحقق السريعة قبل تسليم العميل ومتابعة ما بعد البيع',
      body: 'افتح #command ← «فحص الدقة والصحة» وتأكد من نتيجة 100% (تطابق الفواتير بالقرش + توازن القيود + تفرد SKU + سلامة SHA-256). اختبر باركود الميزان، الطابعة، أول فاتورة ومرتجع، ثم أصدِر نسخة احتياطية مشفّرة. راجع كل عميل كبير مرة شهريًا عبر تقرير المدير المالي وحزمة المحاسب لتضمن التجديد السنوي المستمر. المرجع الكامل للطباعة موجود في docs/OWNER_MANUAL_AR.md وGUIDE-AR.md وvendor/README.md.',
    },
  ];

  function renderLicensesTab() {
    const list = cachedLicenses.licenses || [];
    const srvSign = Boolean(cachedLicenses.serverSigningEnabled);
    return `<div class="stack" style="gap:16px">
      <div class="notice ${srvSign ? 'good' : 'warn'} small">
        <b>وضع التوقيع الحالي:</b> ${srvSign ? 'التوقيع الفوري مفعّل عبر مفتاح الخادم (LICENSE_PRIVATE_KEY_PEM).' : 'الوضع الآمن (توقيع أوفلاين): لا يوجد مفتاح خاص على السيرفر. عند الإنشاء نسجّل الطلب ونعطيك أمر CLI جاهزًا للتوقيع على جهازك.'}
      </div>
      <div class="grid2" style="gap:16px;align-items:start">
        <form class="card stack" id="hqLicenseForm" style="gap:10px">
          <h2 style="margin:0">إصدار مفتاح ترخيص جديد</h2>
          <label class="field">اسم المحل / العميل<input name="shopName" required maxlength="120" placeholder="سوبر ماركت النور"></label>
          <div class="grid2">
            <label class="field">كود المتجر (storeCode)<input name="storeCode" class="ltr mono" maxlength="40" placeholder="STR-A1B2C3"></label>
            <label class="field">الباقة<select name="plan">
              <option value="starter">البداية الذكية (750 ج)</option>
              <option value="scale">النمو والسلاسل (2,900 ج)</option>
              <option value="enterprise" selected>المؤسسات (7,900 ج)</option>
            </select></label>
          </div>
          <div class="grid3">
            <label class="field">المدة (أيام)<input name="days" type="number" min="1" max="3650" value="365"></label>
            <label class="field">حد الفروع<input name="maxBranches" type="number" min="0" placeholder="بلا حد"></label>
            <label class="field">حد الموظفين<input name="maxUsers" type="number" min="0" placeholder="بلا حد"></label>
          </div>
          <label class="field">ملاحظة<input name="note" maxlength="200" placeholder="رقم الفاتورة أو العقد"></label>
          <button class="btn primary sm" type="submit">${srvSign ? 'إصدار وتوقيع المفتاح الآن' : 'تسجيل الترخيص وتجهيز أمر التوقيع'}</button>
        </form>

        <section class="card stack" style="gap:10px">
          <h2 style="margin:0">نتيجة الإصدار الأخير</h2>
          ${lastIssuedKey ? `<div class="stack" style="gap:8px">
            <div class="small"><b>المعرف:</b> <span class="mono">${esc(lastIssuedKey.license.id)}</span> · <b>العميل:</b> ${esc(lastIssuedKey.license.shopName)}</div>
            ${lastIssuedKey.licenseKey ? `<label class="field">مفتاح الترخيص الموقّع<textarea class="ltr mono xs" rows="4" readonly>${esc(lastIssuedKey.licenseKey)}</textarea></label>
              <button class="btn primary sm" type="button" id="copyIssuedKeyBtn">نسخ مفتاح الترخيص</button>` : ''}
            <label class="field">أمر التوقيع الأوفلاين (CLI)<textarea class="ltr mono xs" rows="3" readonly>${esc(lastIssuedKey.cliCommand)}</textarea></label>
            <button class="btn sm" type="button" id="copyCliBtn">نسخ أمر التوقيع</button>
          </div>` : '<p class="small muted" style="margin:0">أكمل النموذج المقابل لإصدار مفتاح ترخيص أو تجهيز أمر التوقيع الأوفلاين.</p>'}
        </section>
      </div>

      <section class="card stack" style="gap:10px">
        <h2 style="margin:0">سجل التراخيص المُصدرة (${num(list.length)})</h2>
        ${list.length ? `<div class="table-wrap"><table style="min-width:0">
          <thead><tr><th>المعرف</th><th>المحل</th><th>كود المتجر</th><th>الباقة</th><th>ينتهي في</th><th>الحالة</th><th></th></tr></thead>
          <tbody>${list.map((l) => `<tr>
            <td class="mono xs"><b>${esc(l.id)}</b></td>
            <td>${esc(l.shopName)}</td>
            <td class="mono xs muted">${esc(l.storeCode || 'غير مربوط')}</td>
            <td class="small">${esc(PLAN_LABELS[l.plan] || l.plan)}</td>
            <td class="small muted num">${esc(String(l.expiresAt || '').slice(0, 10))}</td>
            <td class="small">${l.status === 'revoked' ? '<span class="status-txt bad">ملغى</span>' : l.status === 'issued' ? '<span class="status-txt good">موقّع</span>' : '<span class="status-txt warn">بانتظار توقيع أوفلاين</span>'}</td>
            <td class="num">${l.status !== 'revoked' ? `<button class="btn xs danger" type="button" data-rev-lic="${esc(l.id)}">إلغاء</button>` : ''}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="small muted" style="margin:0">لا توجد تراخيص مسجلة بعد.</p>'}
      </section>
    </div>`;
  }

  function renderManualTab() {
    const q = manualQuery.trim().toLowerCase();
    const sections = OWNER_MANUAL_SECTIONS.filter((s) => !q || s.title.toLowerCase().includes(q) || s.body.toLowerCase().includes(q));
    return `<section class="card stack" style="gap:12px">
      <div class="row wrap" style="justify-content:space-between;align-items:center;gap:10px">
        <div>
          <h2 style="margin:0">دليل مالك مشروع دكان (من 1 إلى ي)</h2>
          <p class="small muted" style="margin:2px 0 0">المرجع الكامل لتشغيل المشروع، إصدار المفاتيح، ربط الضرائب المصرية، وإدارة العملاء. الملف الكامل: <span class="mono">docs/OWNER_MANUAL_AR.md</span></p>
        </div>
        <input type="search" id="hqManualSearch" value="${esc(manualQuery)}" placeholder="ابحث داخل الدليل..." style="min-width:220px">
      </div>
      <div class="stack" style="gap:10px">
        ${sections.map((s) => `<article style="padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--bg)">
          <h3 style="margin:0 0 6px;font-size:15px">${esc(s.title)}</h3>
          <p class="small" style="margin:0;line-height:1.8">${esc(s.body)}</p>
        </article>`).join('') || '<p class="small muted">لا توجد نتائج مطابقة لبحثك.</p>'}
      </div>
    </section>`;
  }

  async function refreshData() {
    const [saas, hq, lics] = await Promise.all([
      api('/api/saas/admin/overview'),
      api('/api/saas/admin/hq/overview'),
      api('/api/saas/admin/hq/licenses').catch(() => ({ serverSigningEnabled: false, licenses: [] })),
    ]);
    cachedSaas = saas;
    cachedHq = hq;
    cachedLicenses = lics;
  }

  function draw() {
    $('#adminLogoutBtn').hidden = false;
    const pendingReqs = (cachedSaas?.upgradeRequests || []).filter((r) => r.status === 'pending').length;
    const openErrs = cachedHq?.summary?.openErrors || 0;
    const tabs = [
      ['fleet', 'النسخ المباعة (HQ)'],
      ['saas', 'المتاجر السحابية'],
      ['licenses', 'مصنع التراخيص'],
      ['manual', 'دليل المالك (1-ي)'],
      ['requests', `طلبات الترقية${pendingReqs ? ` (${num(pendingReqs)})` : ''}`],
      ['errors', `الأعطال${openErrs ? ` (${num(openErrs)})` : ''}`],
      ['broadcasts', 'الرسائل الجماعية'],
      ['settings', 'التحصيل والإعدادات'],
    ];

    let bodyHtml = '';
    if (activeTab === 'fleet') bodyHtml = renderFleetTab();
    else if (activeTab === 'saas') bodyHtml = renderSaasTab();
    else if (activeTab === 'licenses') bodyHtml = renderLicensesTab();
    else if (activeTab === 'manual') bodyHtml = renderManualTab();
    else if (activeTab === 'requests') bodyHtml = renderRequestsTab();
    else if (activeTab === 'errors') bodyHtml = renderErrorsTab();
    else if (activeTab === 'broadcasts') bodyHtml = renderBroadcastsTab();
    else bodyHtml = renderSettingsTab();

    $('#adminRoot').innerHTML = `<div class="stack" style="gap:16px">
      <div class="hq-tabs-bar">
        <div class="hq-tabs" role="tablist">
          ${tabs.map(([k, lbl]) => `<button class="hq-tab ${activeTab === k ? 'on' : ''}" type="button" data-tab="${k}">${esc(lbl)}</button>`).join('')}
        </div>
        <button class="btn sm" type="button" id="hqRefreshBtn">تحديث</button>
      </div>
      ${bodyHtml}
    </div>`;

    $$('[data-tab]').forEach((b) => { b.onclick = () => { activeTab = b.dataset.tab; draw(); }; });
    $('#hqRefreshBtn').onclick = () => renderDashboard().catch((err) => toast(err.message));

    if ($('#hqNewInstBtn')) $('#hqNewInstBtn').onclick = () => openCreateInstanceModal(() => renderDashboard());
    if ($('#hqSearch')) {
      $('#hqSearch').oninput = (e) => {
        fleetQuery = e.target.value;
        draw();
        const i = $('#hqSearch');
        if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
      };
    }
    $$('[data-flt]').forEach((b) => { b.onclick = () => { fleetFilter = b.dataset.flt; draw(); }; });
    $$('[data-open-inst]').forEach((b) => { b.onclick = () => openInstanceDetail(b.dataset.openInst, () => renderDashboard()); });

    if ($('#admNewTenantBtn')) $('#admNewTenantBtn').onclick = () => openCreateTenantModal(() => renderDashboard());
    if ($('#admRemindersBtn')) {
      $('#admRemindersBtn').onclick = async () => {
        try {
          const res = await api('/api/saas/admin/reminders/run', { method: 'POST', body: {} });
          toast(`تم فحص ${num(res.checked)} متجر وإرسال ${num((res.dispatched || []).length)} تذكير.`);
        } catch (err) { toast(err.message); }
      };
    }
    $$('[data-plan-slug]').forEach((sel) => {
      sel.onchange = async () => {
        try {
          await api(`/api/saas/admin/tenants/${encodeURIComponent(sel.dataset.planSlug)}`, {
            method: 'PATCH',
            body: { plan: sel.value, status: sel.value === 'trial' ? 'trialing' : 'active' },
          });
          toast('تم تحديث الباقة');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    });
    $$('[data-ext-slug]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/saas/admin/tenants/${encodeURIComponent(b.dataset.extSlug)}`, {
            method: 'PATCH',
            body: { extendDays: Number(b.dataset.extDays), status: 'active' },
          });
          toast('تم تمديد الاشتراك');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    });
    $$('[data-tog-slug]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/saas/admin/tenants/${encodeURIComponent(b.dataset.togSlug)}`, {
            method: 'PATCH',
            body: { status: b.dataset.togStatus },
          });
          toast('تم تحديث حالة المتجر');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    });
    $$('[data-proof-id]').forEach((b) => { b.onclick = () => openProofModal(b.dataset.proofId); });
    $$('[data-res-approve]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/saas/admin/upgrade-requests/${encodeURIComponent(b.dataset.resApprove)}/resolve`, {
            method: 'POST',
            body: { action: 'approve' },
          });
          toast('تم قبول الترقية');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    });
    $$('[data-res-reject]').forEach((b) => { b.onclick = () => openRejectModal(b.dataset.resReject, () => renderDashboard()); });

    $$('[data-fix-err]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/saas/admin/hq/errors/${encodeURIComponent(b.dataset.fixErr)}/resolve`, { method: 'POST', body: {} });
          toast('تم إغلاق العطل');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    });

    if ($('#hqBroadcastForm')) {
      $('#hqBroadcastForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        try {
          await api('/api/saas/admin/hq/broadcasts', {
            method: 'POST',
            body: {
              title: f.title.value,
              message: f.message.value,
              severity: f.severity.value,
              targetPlan: f.targetPlan.value,
            },
          });
          toast('تم نشر الرسالة لكل النسخ المستهدفة');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    }
    $$('[data-del-bc]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/saas/admin/hq/broadcasts/${encodeURIComponent(b.dataset.delBc)}`, { method: 'DELETE' });
          toast('تم حذف الرسالة');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    });

    if ($('#hqLicenseForm')) {
      $('#hqLicenseForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        try {
          const out = await api('/api/saas/admin/hq/licenses/issue', {
            method: 'POST',
            body: {
              shopName: f.shopName.value,
              storeCode: f.storeCode.value,
              plan: f.plan.value,
              days: Number(f.days.value || 365),
              maxBranches: f.maxBranches.value ? Number(f.maxBranches.value) : null,
              maxUsers: f.maxUsers.value ? Number(f.maxUsers.value) : null,
              note: f.note.value,
            },
          });
          lastIssuedKey = out;
          toast(out.serverSigned ? 'تم إصدار وتوقيع المفتاح ✓' : 'تم تسجيل الترخيص وتجهيز أمر التوقيع الأوفلاين ✓');
          await refreshData();
          draw();
        } catch (err) { toast(err.message); }
      };
    }
    if ($('#copyIssuedKeyBtn') && lastIssuedKey?.licenseKey) {
      $('#copyIssuedKeyBtn').onclick = () => copyText(lastIssuedKey.licenseKey, 'تم نسخ مفتاح الترخيص');
    }
    if ($('#copyCliBtn') && lastIssuedKey?.cliCommand) {
      $('#copyCliBtn').onclick = () => copyText(lastIssuedKey.cliCommand, 'تم نسخ أمر التوقيع');
    }
    $$('[data-rev-lic]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/api/saas/admin/hq/licenses/${encodeURIComponent(b.dataset.revLic)}/revoke`, { method: 'POST', body: {} });
          toast('تم إلغاء الترخيص');
          renderDashboard();
        } catch (err) { toast(err.message); }
      };
    });
    if ($('#hqManualSearch')) {
      $('#hqManualSearch').oninput = (e) => {
        manualQuery = e.target.value;
        draw();
        const i = $('#hqManualSearch');
        if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
      };
    }

    if ($('#admPaySettingsForm')) {
      $('#admPaySettingsForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        try {
          await api('/api/saas/admin/payment-settings', {
            method: 'PUT',
            body: {
              instapayHandle: f.instapayHandle.value,
              vodafoneCashNumber: f.vodafoneCashNumber.value,
              bankAccountText: f.bankAccountText.value,
              instructions: f.instructions.value,
            },
          });
          toast('تم حفظ إعدادات التحصيل');
        } catch (err) { toast(err.message); }
      };
    }
  }

  async function renderDashboard() {
    await refreshData();
    draw();
  }

  $('#adminLogoutBtn').onclick = async () => {
    try { await api('/api/saas/admin/logout', { method: 'POST', body: {} }); } catch { /* ignore */ }
    boot();
  };

  async function boot() {
    try {
      const s = await api('/api/saas/admin/session');
      if (!s.authed) return renderAuth(s);
      await renderDashboard();
    } catch (err) {
      $('#adminRoot').innerHTML = `<div class="card"><p class="err" style="margin:0">${esc(err.message)}</p></div>`;
    }
  }

  boot();
})();
