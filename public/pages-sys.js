/* دكان — team (employees + permissions) and system (license + backup). Owner only. */
(function () {
  'use strict';
  const DK = window.DK;
  const { api, $, $$, esc, toast, dialog } = DK;
  const P = (window.DKP = window.DKP || {});
  const { help, sdt, sdate } = P.util;
  const err = (e) => (e && e.message) || 'حصلت مشكلة';

  // ------------------------------------------------------------------ team
  P.team = async function (main) {
    const [{ users, perms, roles }, whRes] = await Promise.all([
      api('/api/users'),
      api('/api/warehouses').catch(() => ({ warehouses: DK.basics?.branches || [] })),
    ]);
    const branches = Array.isArray(whRes?.warehouses) ? whRes.warehouses.filter((w) => w && w.active !== false) : (DK.basics?.branches || []);
    const whLabel = (id) => (id ? (branches.find((b) => b.id === id)?.name || id) : 'كل الفروع');
    main.innerHTML = `<div class="page stack">
      <div class="page-head"><div><h1>الموظفون والصلاحيات</h1><p class="muted small" style="margin:0">كل موظف له رقم سري خاص بيه، وكل عملية بتتسجل باسمه، وتقدر تقيّده بفرع محدد.</p></div><button class="btn primary" id="nu" type="button">${DK.icon('plus')} موظف جديد</button></div>
      ${help('إزاي بتشتغل الصلاحيات؟', ['اختار <b>الدور</b> وهو بيحدد الصلاحيات الجاهزة (كاشير، كاشير أول، أمين مخزن، محاسب، مدير)، وتقدر تعدّلها لكل موظف.', 'تقدر تربط الموظف بـ <b>فرع/مخزن محدد</b> بحيث ما يقدرش يبيع أو يجرد أو يشوف فواتير فرع تاني.', 'الموظف بيدخل بـ <b>الرقم السري بتاعه</b> (4 لـ 8 أرقام) من نفس شاشة الدخول.', 'لو موظف سابك، <b>أوقفه</b>: بيخرج فورًا وسجله بيفضل محفوظ.'])}
      ${users.length ? `<div class="card table-wrap"><table><thead><tr><th>الاسم</th><th>الدور</th><th>الفرع</th><th>الصلاحيات</th><th>الحالة</th><th></th></tr></thead><tbody>${users.map((u) => `<tr><td><b>${esc(u.name)}</b></td><td>${esc(u.roleLabel)}</td><td class="small">${esc(whLabel(u.warehouseId))}</td><td class="small muted">${u.perms.map((x) => esc(perms[x])).join(' · ') || '—'}</td><td>${u.active ? '<span class="status-txt good">شغال</span>' : '<span class="status-txt muted">موقوف</span>'}</td><td><button class="btn sm" data-e="${u.id}" type="button">تعديل</button></td></tr>`).join('')}</tbody></table></div>`
        : '<div class="card empty"><b>لسه ماضفتش موظفين</b><p>أضف موظف وادّيله دور، وهو يدخل برقمه السري.</p></div>'}
      <div class="card small muted">الكاشير القديم (رقم سري واحد من الإعدادات) لسه شغال. لما تضيف موظفين بأرقامهم، امسح الرقم القديم من الإعدادات.</div></div>`;
    const form = (u) => {
      const role0 = u?.role || 'cashier';
      const d = dialog(`<form id="uf" class="stack"><h2 style="margin:0">${u ? 'تعديل ' + esc(u.name) : 'موظف جديد'}</h2>
        <label class="field">الاسم<input name="name" required maxlength="40" value="${esc(u?.name || '')}"></label>
        <label class="field">${u ? 'رقم سري جديد (سيبه فاضي لو مش هتغيره)' : 'الرقم السري'}<input name="pin" inputmode="numeric" pattern="\\d{4,8}" ${u ? '' : 'required'} placeholder="4 لـ 8 أرقام" autocomplete="off"></label>
        <label class="field">الدور<select name="role">${Object.entries(roles).map(([k, r]) => `<option value="${k}" ${k === role0 ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select></label>
        ${branches.length ? `<label class="field">الفرع المقيّد (اختياري)<select name="warehouseId"><option value="">كل الفروع</option>${branches.map((b) => `<option value="${esc(b.id)}" ${u?.warehouseId === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>` : ''}
        <div class="field"><span>الصلاحيات</span><div class="modes" id="pm">${Object.entries(perms).map(([k, l]) => `<label class="chip-check"><input type="checkbox" value="${k}"><span>${esc(l)}</span></label>`).join('')}</div></div>
        ${u ? `<label class="row" style="gap:8px"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> الموظف شغال</label>` : ''}
        <div class="err" id="ue"></div><div class="row"><button class="btn primary" type="submit">حفظ</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div></form>`);
      const f = $('#uf', d);
      const setPerms = (list) => $$('#pm input', d).forEach((c) => (c.checked = list.includes(c.value)));
      setPerms(u ? u.perms : roles[role0].perms);
      f.role.onchange = () => setPerms(roles[f.role.value].perms);
      f.onsubmit = async (e) => {
        e.preventDefault();
        const body = { name: f.name.value, role: f.role.value, perms: $$('#pm input:checked', d).map((c) => c.value) };
        if (f.warehouseId) body.warehouseId = f.warehouseId.value || '';
        if (f.pin.value) body.pin = f.pin.value;
        if (u) body.active = f.active.checked;
        try { await api(u ? '/api/users/' + u.id : '/api/users', { method: u ? 'PUT' : 'POST', body }); d.close(); toast('اتحفظ ✓'); P.team(main); } catch (x) { $('#ue', d).textContent = err(x); }
      };
    };
    $('#nu', main).onclick = () => form(null);
    $$('[data-e]', main).forEach((b) => (b.onclick = () => form(users.find((u) => u.id === b.dataset.e))));
  };


  // ------------------------------------------------------------------ profit breakdown
  const DIMS = [['product', 'المنتجات'], ['category', 'الأقسام'], ['customer', 'العملاء'], ['employee', 'الموظفين'], ['method', 'طرق الدفع'], ['day', 'الأيام']];
  let ps = { dim: 'product', from: '', to: '' };
  P.profit = async function (main) {
    const qs = new URLSearchParams({ dim: ps.dim, from: ps.from, to: ps.to });
    const r = await api('/api/reports/breakdown?' + qs);
    const m = (n) => P.util.money(n);
    main.innerHTML = `<div class="page stack"><div class="page-head"><div><h1>تقارير الأرباح</h1><p class="muted small" style="margin:0">المبيعات بدون الضريبة، والربح = المبيعات − تكلفة البضاعة. المرتجعات مش محسوبة.</p></div><a class="btn" href="/api/reports/breakdown?${qs}&format=csv">${DK.icon('receipt')} تصدير Excel</a></div>
      <div class="card row" style="flex-wrap:wrap;gap:10px"><div class="chips">${DIMS.map(([k, l]) => `<button class="btn sm" type="button" data-d="${k}" aria-pressed="${ps.dim === k}">${l}</button>`).join('')}</div><span class="spacer"></span>
        <label class="row small">من <input type="date" id="pf" value="${ps.from}"></label><label class="row small">إلى <input type="date" id="pt" value="${ps.to}"></label></div>
      <div class="grid3"><div class="kpi"><span class="lbl2">المبيعات</span><b class="val">${m(r.totals.revenue)}</b><span class="small muted">${r.totals.invoices} فاتورة</span></div><div class="kpi"><span class="lbl2">التكلفة</span><b class="val">${m(r.totals.cost)}</b></div><div class="kpi ${r.totals.profit >= 0 ? 'good' : 'bad'}"><span class="lbl2">صافي الربح</span><b class="val">${m(r.totals.profit)}</b></div></div>
      ${r.rows.length ? `<div class="card table-wrap"><table><thead><tr><th>${DIMS.find((x) => x[0] === ps.dim)[1]}</th><th>فواتير</th><th>الكمية</th><th>المبيعات</th><th>التكلفة</th><th>الربح</th><th>هامش</th></tr></thead><tbody>${r.rows.map((x) => `<tr><td><b>${esc(x.label)}</b></td><td class="num">${x.invoices}</td><td class="num">${DK.num(x.qty)}</td><td class="num">${DK.num(x.revenue)}</td><td class="num">${DK.num(x.cost)}</td><td class="num"><b style="color:var(--${x.profit >= 0 ? 'good' : 'bad'})">${DK.num(x.profit)}</b></td><td class="num">${x.margin}%</td></tr>`).join('')}</tbody></table></div>` : '<div class="card empty"><b>مفيش مبيعات في الفترة دي</b></div>'}</div>`;
    $$('[data-d]', main).forEach((b) => (b.onclick = () => { ps.dim = b.dataset.d; P.profit(main); }));
    $('#pf', main).onchange = (e) => { ps.from = e.target.value; P.profit(main); };
    $('#pt', main).onchange = (e) => { ps.to = e.target.value; P.profit(main); };
  };

  // ------------------------------------------------------------------ system: license + backup
  const LIC_PLAN = { monthly: 'شهري', yearly: 'سنوي', lifetime: 'مدى الحياة' };
  P.system = async function (main) {
    const [{ license: l }, { backups }, { settings: S }, deep] = await Promise.all([
      api('/api/license'),
      api('/api/backups'),
      api('/api/settings'),
      api('/api/system/health-deep').catch(() => null),
    ]);
    const licHtml = l.status === 'active'
      ? `<span class="pill good">مفعّل</span> ${esc(l.customer || '')} · ${LIC_PLAN[l.plan] || ''} ${l.expires ? `· ينتهي ${sdate(l.expires)} (باقي ${l.daysLeft} يوم)` : '· بدون انتهاء'}`
      : l.status === 'trial' ? `<span class="pill warn">فترة تجربة</span> باقي ${l.daysLeft} يوم` : '<span class="pill bad">منتهي</span> البيع والتعديل واقفين. تقدر تشوف بياناتك وتنزّل نسخة احتياطية.';
    const bkHealth = deep?.backup;
    const integ = deep?.integrations;
    const healthHtml = deep ? `<div class="card stack"><div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><h2 style="margin:0;flex:1">${esc(window.DK_I18N?.t?.('op_status', 'حالة النظام والجاهزية') || 'حالة النظام والجاهزية')}</h2><span class="small muted num">v${esc(deep.version)} · RAM ${esc(deep.memoryMb?.rss || 0)} MB</span></div>
      <div class="grid3">
        <div class="kpi ${bkHealth?.ok ? 'good' : 'warn'}"><span class="lbl2">النسخ الاحتياطي</span><b class="val" style="font-size:16px">${esc(bkHealth?.status === 'healthy' ? 'سليم ومحدّث' : bkHealth?.status === 'stale' ? 'نسخة قديمة' : 'غير موجود')}</b><span class="small muted">${bkHealth?.ageHours != null ? `منذ ${bkHealth.ageHours} ساعة · ` : ''}${bkHealth?.offsiteConfigured ? 'رفع سحابي مفعّل' : 'محلي فقط'}</span></div>
        <div class="kpi"><span class="lbl2">طابور ETA</span><b class="val num" style="font-size:16px">${esc(deep.etaQueue?.queued || 0)} معلق</b><span class="small muted num">${esc(deep.etaQueue?.error || 0)} خطأ · إجمالي ${esc(deep.etaQueue?.total || 0)}</span></div>
        <div class="kpi"><span class="lbl2">التكاملات الجاهزة</span><b class="val num" style="font-size:16px">${esc(integ?.readyCount || 0)} / ${esc(integ?.totalCount || 0)}</b><span class="small muted">إلغاء واتساب: ${esc(deep.counts?.whatsappOptOuts || 0)}</span></div>
      </div>
      ${integ?.items?.length ? `<div class="table-wrap"><table><thead><tr><th>التكامل</th><th>الحالة</th><th>المتغيرات الناقصة</th></tr></thead><tbody>${integ.items.map((it) => `<tr><td><b>${esc(it.label)}</b></td><td>${esc(it.status === 'ready' ? 'جاهز' : it.status === 'offline' ? 'آمن/أوفلاين' : it.status === 'partial' ? 'جزئي' : 'غير مضبوط')}</td><td class="small ltr muted">${it.missing?.length ? esc(it.missing.join(', ')) : '—'}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <div class="row wrap small muted" style="gap:12px">
        <a href="/privacy" target="_blank" rel="noopener">سياسة الخصوصية</a>
        <span>·</span>
        <a href="/terms" target="_blank" rel="noopener">شروط الاستخدام</a>
        <span>·</span>
        <a href="/refund" target="_blank" rel="noopener">سياسة الاسترداد</a>
      </div>
    </div>` : '';
    main.innerHTML = `<div class="page stack"><div class="page-head"><div><h1>النسخ الاحتياطي والترخيص</h1></div><div class="row wrap" style="gap:8px"><a class="btn soft sm" href="#owner">لوحة المالك</a><a class="btn sm" href="/handover-kit" target="_blank" rel="noopener">العقد والتسليم</a><a class="btn sm" href="/guide" target="_blank" rel="noopener">دليل التثبيت</a></div></div>
      ${healthHtml}
      <div class="card stack"><h2 style="margin:0">الترخيص</h2><div>${licHtml}</div>
        <form id="lf" class="row" style="flex-wrap:wrap"><input name="key" placeholder="الصق كود التفعيل هنا" required style="flex:1;min-width:220px" class="ltr" autocomplete="off"><button class="btn primary" type="submit">تفعيل</button></form><div class="err" id="le"></div></div>
      <div class="card stack"><h2 style="margin:0">الفاتورة الإلكترونية (مصلحة الضرائب)</h2>
        <div class="notice small">يمكنك تصدير مسودة الفواتير شهريًا أو تفعيل طابور الربط المباشر مع مصلحة الضرائب (ETA) من صفحة <b>إعداد الربط المباشر ETA</b> بمجرد إضافة بيانات البيئة وشهادة التوقيع الإلكتروني.</div>
        <form id="ef" class="grid2"><label class="field">رقم التسجيل الضريبي<input name="taxId" class="ltr" value="${esc(S.taxId || '')}"></label><label class="field">كود النشاط (taxpayerActivityCode)<input name="etaActivityCode" class="ltr" value="${esc(S.etaActivityCode || '')}"></label>
          <label class="field">المحافظة<input name="etaGovernate" value="${esc(S.etaGovernate || '')}"></label><label class="field">المدينة / المنطقة<input name="etaCity" value="${esc(S.etaCity || '')}"></label>
          <label class="field">رقم المبنى<input name="etaBuilding" value="${esc(S.etaBuilding || '')}"></label><label class="field">كود الفرع<input name="etaBranchId" class="ltr" value="${esc(S.etaBranchId || '0')}"></label>
          <label class="field">السيريال الرقمي لجهاز الكاشير (POS Serial)<input name="etaDeviceSerial" class="ltr" placeholder="DUKKAN-POS-01" value="${esc(S.etaDeviceSerial || '')}"></label>
          <div class="row" style="grid-column:1/-1"><button class="btn primary" type="submit">حفظ البيانات</button><a class="btn" href="/api/eta/export">تنزيل فواتير الشهر (JSON)</a><a class="btn" href="#eta">إعداد الربط المباشر ETA</a></div></form></div>
      <div class="card stack"><h2 style="margin:0">الطباعة</h2><p class="muted small" style="margin:0">مقاس ورق الطابعة الحرارية على الجهاز ده (الإعداد ده خاص بالجهاز).</p>
        <div class="modes" id="paper"><label class="chip-check"><input type="radio" name="pp" value="80"><span>80 مم (عادي)</span></label><label class="chip-check"><input type="radio" name="pp" value="58"><span>58 مم (صغير)</span></label></div>
        ${window.DKDesktop?.isDesktop ? `<div class="stack" style="border-top:1px solid var(--line);padding-top:10px;gap:8px">
          <label class="field">الطابعة الحرارية الافتراضية للطباعة الصامتة (تطبيق سطح المكتب)
            <div class="row wrap" style="gap:6px">
              <select id="dk-printer-sel" style="flex:1;min-width:200px"><option value="">الطابعة الافتراضية في Windows</option></select>
              <button class="btn sm" id="dk-printer-refresh" type="button">تحديث الطابعات</button>
            </div>
          </label>
          <div class="row wrap" style="gap:8px;align-items:center">
            <button class="btn sm soft" id="dk-open-data" type="button">فتح مجلد البيانات والنسخ الاحتياطية</button>
            <button class="btn sm" id="dk-check-update" type="button">فحص التحديثات</button>
            <span class="xs muted ltr" id="dk-desk-info"></span>
          </div>
          <label class="row small" style="gap:8px;cursor:pointer">
            <input type="checkbox" id="dk-startup-toggle">
            <span>التشغيل التلقائي عند بدء تشغيل Windows</span>
          </label>
          <label class="row small" style="gap:8px;cursor:pointer">
            <input type="checkbox" id="dk-lan-toggle" checked>
            <span>السماح لأجهزة المحل بالاتصال عبر الشبكة المحلية (LAN / Wi-Fi)</span>
          </label>
          <div class="row wrap small" id="dk-lan-info" style="gap:8px;align-items:center"></div>
          <div class="small muted" id="dk-update-status" role="status" aria-live="polite"></div>
        </div>` : ''}
        <div class="row"><button class="btn" id="tp" type="button">${DK.icon('print')} جرّب طباعة فاتورة تجريبية</button></div></div>
      <div class="card stack"><h2 style="margin:0">نسخة احتياطية</h2>
        ${help('ليه ده مهم؟', ['بياناتك كلها في ملف واحد على الجهاز ده. لو الجهاز اتكسر أو اتمسح، النسخة هي اللي تنقذك.', 'دكان بياخد نسخة تلقائية كل يوم (آخر 14 يوم)، بس <b>نزّل نسخة على موبايل تاني أو درايف</b> بشكل دوري.', 'الاسترجاع بيرجّع كل حاجة زي وقت النسخة، وبياخد نسخة من الوضع الحالي قبلها.'])}
        <div class="row" style="flex-wrap:wrap"><a class="btn primary" href="/api/backup" download>${DK.icon('receipt')} تنزيل نسخة كاملة</a><button class="btn" id="bn" type="button">أخد نسخة دلوقتي على الجهاز</button><label class="btn" style="cursor:pointer">استرجاع من ملف<input type="file" id="rf" accept=".json,application/json" hidden></label></div>
        ${backups.length ? `<div class="table-wrap"><table><thead><tr><th>النسخة</th><th>الوقت</th><th>الحجم</th><th></th></tr></thead><tbody>${backups.slice(0, 15).map((b) => `<tr><td class="small ltr">${esc(b.file)}</td><td>${sdt(b.at)}</td><td>${Math.round(b.size / 1024)} ك.ب</td><td><button class="btn sm" data-r="${esc(b.file)}" type="button">استرجاع</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">مفيش نسخ على الجهاز لسه.</p>'}</div></div>`;
    let paper = '80'; try { paper = localStorage.getItem('dk_paper') || '80'; } catch {}
    $$('#paper input', main).forEach((r) => { r.checked = r.value === paper; r.onchange = () => { try { localStorage.setItem('dk_paper', r.value); } catch {} toast('اتحفظ ✓'); }; });
    if (window.DKDesktop?.isDesktop) {
      const sel = $('#dk-printer-sel', main);
      const loadPrinters = async () => {
        if (!sel) return;
        let saved = '';
        try { saved = localStorage.getItem('dk_thermal_printer') || ''; } catch {}
        try {
          const list = await window.DKDesktop.getPrinters();
          sel.innerHTML = `<option value="">الطابعة الافتراضية في Windows</option>` + (list || []).map((p) => `<option value="${esc(p.name)}" ${p.name === saved ? 'selected' : ''}>${esc(p.displayName || p.name)}${p.isDefault ? ' (الافتراضية)' : ''}</option>`).join('');
          if (saved && !(list || []).some((p) => p.name === saved)) sel.value = '';
        } catch { /* ignore */ }
      };
      loadPrinters();
      if (sel) sel.onchange = () => { try { localStorage.setItem('dk_thermal_printer', sel.value || ''); } catch {} toast('تم حفظ الطابعة الصامتة ✓'); };
      if ($('#dk-printer-refresh', main)) $('#dk-printer-refresh', main).onclick = () => { loadPrinters(); toast('تم تحديث قائمة الطابعات'); };
      if ($('#dk-open-data', main)) $('#dk-open-data', main).onclick = () => window.DKDesktop.openDataDir?.();
      const startupToggle = $('#dk-startup-toggle', main);
      if (startupToggle && window.DKDesktop.getStartup) {
        window.DKDesktop.getStartup().then((st) => {
          if (st?.ok) startupToggle.checked = Boolean(st.openAtLogin);
        }).catch(() => {});
        startupToggle.onchange = async () => {
          const want = Boolean(startupToggle.checked);
          const res = await window.DKDesktop.setStartup?.(want).catch(() => ({ ok: false }));
          if (res?.ok) toast(want ? 'تم تفعيل التشغيل التلقائي مع Windows ✓' : 'تم إيقاف التشغيل التلقائي');
          else { startupToggle.checked = !want; toast('تعذر تغيير إعداد بدء التشغيل'); }
        };
      }
      const lanToggle = $('#dk-lan-toggle', main);
      const lanInfo = $('#dk-lan-info', main);
      const renderLanInfo = (cfg) => {
        if (!lanInfo) return;
        const primary = cfg?.urls?.[0]?.url || '';
        if (cfg?.lanEnabled && primary) {
          lanInfo.innerHTML = `<span class="muted">رابط الأجهزة الأخرى:</span><code class="ltr mono">${esc(primary)}</code><button class="btn xs" type="button" id="dk-lan-copy">نسخ</button>`;
          const cp = $('#dk-lan-copy', main);
          if (cp) cp.onclick = () => {
            const run = window.DKCopyText ? window.DKCopyText(primary) : Promise.resolve(false);
            run.then((ok) => toast(ok ? 'تم نسخ رابط الشبكة ✓' : 'تعذر النسخ التلقائي، انسخ الرابط يدويًا'));
          };
        } else if (cfg?.lanEnabled) {
          lanInfo.innerHTML = '<span class="muted">الشبكة مفعّلة، وصّل الجهاز بالواي فاي أو الكابل ليظهر الرابط.</span>';
        } else {
          lanInfo.innerHTML = '<span class="muted">النظام يعمل على هذا الجهاز فقط حاليًا.</span>';
        }
      };
      if (lanToggle && window.DKDesktop.getLanConfig) {
        window.DKDesktop.getLanConfig().then((cfg) => {
          if (cfg?.ok) {
            lanToggle.checked = Boolean(cfg.lanEnabled);
            renderLanInfo(cfg);
          }
        }).catch(() => {});
        lanToggle.onchange = async () => {
          const want = Boolean(lanToggle.checked);
          lanToggle.disabled = true;
          toast('جاري تحديث وضع الشبكة المحلية...');
          const res = await window.DKDesktop.setLanConfig?.(want).catch(() => ({ ok: false }));
          lanToggle.disabled = false;
          if (res?.ok) {
            renderLanInfo(res);
            toast(want ? 'تم تفعيل الاتصال لعدة أجهزة ✓' : 'تم قصر التشغيل على هذا الجهاز فقط');
          } else {
            lanToggle.checked = !want;
            toast(res?.error || 'تعذر تغيير وضع الشبكة');
          }
        };
      }
      const updateBtn = $('#dk-check-update', main);
      const updateStatus = $('#dk-update-status', main);
      if (updateBtn && updateStatus && window.DKDesktop.checkUpdates) {
        updateBtn.onclick = async () => {
          updateBtn.disabled = true;
          updateStatus.textContent = 'جاري فحص التحديثات...';
          try {
            const res = await window.DKDesktop.checkUpdates();
            if (!res?.ok) {
              updateStatus.textContent = res?.error || 'تعذر فحص التحديثات حاليًا.';
            } else if (res.upToDate) {
              updateStatus.textContent = `أنت تستخدم أحدث إصدار (v${res.currentVersion}).`;
            } else {
              updateStatus.textContent = `يتوفر إصدار جديد: v${res.latestVersion} (الحالي v${res.currentVersion}) `;
              if (res.releaseUrl && /^https:\/\/github\.com\//.test(res.releaseUrl)) {
                const a = document.createElement('a');
                a.href = res.releaseUrl;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                a.className = 'btn sm primary';
                a.textContent = 'فتح صفحة التحميل';
                updateStatus.appendChild(a);
              }
            }
          } catch {
            updateStatus.textContent = 'تعذر الاتصال لخدمة التحديثات.';
          } finally {
            updateBtn.disabled = false;
          }
        };
      }
      window.DKDesktop.getInfo?.().then((info) => {
        const elInfo = $('#dk-desk-info', main);
        if (elInfo && info?.ok) elInfo.textContent = `v${info.version} · ${info.dataDir}`;
      }).catch(() => {});
    }
    $('#tp', main).onclick = () => DK.printReceipt({ no: 0, at: new Date().toISOString(), items: [{ name: 'منتج تجريبي', qty: 2, price: 25 }, { name: 'منتج تاني', qty: 1, price: 10 }], discount: 0, tax: 0, total: 60, method: 'cash', paid: 100, change: 40 });
    $('#ef', main).onsubmit = async (e) => { e.preventDefault(); const f = e.target; try { await api('/api/settings', { method: 'PUT', body: { settings: Object.fromEntries(['taxId', 'etaActivityCode', 'etaGovernate', 'etaCity', 'etaBuilding', 'etaBranchId', 'etaDeviceSerial'].map((k) => [k, f[k].value])) } }); toast('اتحفظ ✓'); } catch (x) { toast(err(x)); } };
    $('#lf', main).onsubmit = async (e) => { e.preventDefault(); try { await api('/api/license/activate', { method: 'POST', body: { key: e.target.key.value } }); toast('اتفعّل ✓'); P.system(main); } catch (x) { $('#le', main).textContent = err(x); } };
    $('#bn', main).onclick = async () => { await api('/api/backups', { method: 'POST', body: {} }); toast('اتاخدت نسخة ✓'); P.system(main); };
    const restore = async (body) => {
      if (!(await DK.confirmDialog('هيتم استرجاع كل البيانات زي وقت النسخة دي، وهتحتاج تدخل تاني. متأكد؟', { danger: true, okText: 'استرجاع' }))) return;
      try { const r = await api('/api/restore', { method: 'POST', body }); toast(`اترجع ✓ (${r.products} منتج، ${r.sales} فاتورة)`); setTimeout(() => location.reload(), 900); } catch (x) { toast(err(x)); }
    };
    $('#rf', main).onchange = async (e) => { const file = e.target.files[0]; if (!file) return; try { restore({ data: JSON.parse(await file.text()) }); } catch { toast('الملف مش نسخة صالحة'); } };
    $$('[data-r]', main).forEach((b) => (b.onclick = () => restore({ file: b.dataset.r })));
  };
})();
