/* Dukkan ERP — Field Sales Rep Android/Mobile App (Opens on Sell, QR+PIN Pairing, Attendance, Live GPS, Mock Lock, SOS, Camera Scan, Native Bluetooth, Offline-first) */
(function () {
  'use strict';
  const DK = () => window.DK;
  const api = (...a) => DK().api(...a);
  const esc = (s) => DK().esc(s);
  const num = (n) => DK().num(n);
  const money = (n) => DK().money(n);
  const toast = (m) => DK().toast(m);
  const cur = () => DK().B?.currency || 'ج.م';
  const native = () => window.DKRepNative;
  const LS_CACHE = 'dukkan_rep_cache_v2';
  const LS_DEV_TOK = 'dukkan_rep_device_token';

  const saveCache = (d) => { try { localStorage.setItem(LS_CACHE, JSON.stringify({ ...d, cachedAt: new Date().toISOString() })); } catch { /* ignore */ } };
  const loadCache = () => { try { return JSON.parse(localStorage.getItem(LS_CACHE) || 'null'); } catch { return null; } };
  const newUuid = () => (window.crypto?.randomUUID ? window.crypto.randomUUID() : `rep-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`);
  const hm = (iso) => {
    if (!iso) return '';
    try { return new Date(iso).toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
  };

  let trackingTimer = null;
  let hashCleanupFn = null;

  function ensureStyles() {
    if (document.getElementById('dk-rep-app-style')) return;
    const st = document.createElement('style');
    st.id = 'dk-rep-app-style';
    st.textContent = `
      .rpa-wrap{display:grid;gap:10px;padding-bottom:88px}
      .rpa-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:var(--surface,#fff);border:1px solid var(--line,#e2e8e6);border-radius:12px;padding:10px 12px}
      .rpa-tabs{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;background:var(--surface,#fff);border:1px solid var(--line,#e2e8e6);border-radius:12px;padding:5px}
      .rpa-tab{border:0;background:transparent;color:var(--muted,#52605d);border-radius:9px;min-height:44px;font:inherit;font-size:12px;font-weight:600;cursor:pointer;padding:6px 4px;white-space:nowrap}
      .rpa-tab.active{background:var(--accent,#059669);color:#fff}
      .rpa-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(268px,1fr));gap:10px}
      .rpa-card{background:var(--surface,#fff);border:1px solid var(--line,#e2e8e6);border-radius:12px;padding:13px;display:grid;gap:8px}
      .rpa-warn{background:#fffbeb;border:1px solid #f59e0b66;color:#92400e;border-radius:10px;padding:10px 12px;font-size:12.5px}
      .rpa-bad{background:#fef2f2;border:1px solid #dc262666;color:#991b1b;border-radius:10px;padding:10px 12px;font-size:12.5px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .rpa-upd{background:#ecfdf5;border:1px solid #05966955;color:#065f46;border-radius:10px;padding:10px 12px;font-size:12.5px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .rpa-goal{background:var(--surface,#fff);border:1px solid var(--line,#e2e8e6);border-radius:12px;padding:11px 13px;display:grid;gap:6px}
      .rpa-goal-bar{height:8px;background:var(--surface2,#e8efec);border-radius:99px;overflow:hidden}
      .rpa-goal-bar > b{display:block;height:100%;background:var(--accent,#059669)}
      .rpa-row-btn{min-height:44px}
      .rpa-sos-btn{background:#dc2626;color:#fff;border:1px solid #b91c1c;min-height:40px;padding:0 12px;border-radius:9px;font:inherit;font-size:12.5px;font-weight:700;cursor:pointer;white-space:nowrap}
      .rpa-cart-line{display:grid;grid-template-columns:1fr auto;gap:6px;padding:8px 0;border-bottom:1px solid var(--line,#e2e8e6)}
      .rpa-meta{font-size:12px;color:var(--muted,#5b6b68)}
      .rpa-search-row{display:flex;gap:6px;align-items:stretch}
      .rpa-search-row input{flex:1;min-height:44px}
      .rpa-shift-on{color:#047857;font-weight:600}
      @media(max-width:720px){
        .rpa-tabs{position:fixed;bottom:0;left:0;right:0;z-index:80;border-radius:0;border-inline:0;border-bottom:0;padding:4px 6px calc(4px + env(safe-area-inset-bottom,0px));box-shadow:0 -4px 16px rgba(0,0,0,.06)}
        .rpa-tab{font-size:11.5px;min-height:46px}
        .rpa-wrap{padding-bottom:96px}
      }
      @media(min-width:960px){
        .rpa-sell-layout{display:grid;grid-template-columns:1.3fr .9fr;gap:14px;align-items:start}
      }
    `;
    document.head.appendChild(st);
  }

  async function getGeoWithMeta(opts = {}) {
    if (native()?.getLocation) {
      return await native().getLocation(opts);
    }
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null,
          isMock: false,
          capturedAt: new Date(pos.timestamp || Date.now()).toISOString(),
        }),
        () => resolve(null),
        { enableHighAccuracy: opts.highAccuracy !== false, timeout: 5000, maximumAge: 30000 }
      );
    });
  }

  function buildWhatsAppText(sale, repName) {
    const biz = DK().B?.businessName || 'Dukkan ERP';
    const lines = [
      `*${biz}*`,
      `فاتورة رقم: #${sale.no ?? 'أوفلاين'}`,
      repName ? `المندوبة: ${repName}` : '',
      sale.customer ? `العميل: ${sale.customer}` : '',
      '---',
      ...(sale.items || []).map((it) => `• ${it.name} (${num(it.qty)} ${it.unit || ''}) = ${num((Number(it.qty) || 0) * (Number(it.price) || 0))} ${cur()}`),
      '---',
      Number(sale.discount) > 0 ? `الخصم: ${num(sale.discount)} ${cur()}` : '',
      `*الإجمالي: ${num(sale.total)} ${cur()}*`,
      sale.method === 'credit' ? `المدفوع: ${num(sale.paid || 0)} | المتبقي آجل: ${num(sale.creditAmount || 0)}` : `طريقة الدفع: ${sale.method === 'cash' ? 'نقدي' : sale.method}`,
      'شكرًا لتعاملكم معنا',
    ].filter(Boolean);
    return lines.join('\n');
  }

  function showPostSaleDialog(sale, rep, customerPhone = '', warnings = []) {
    const waText = buildWhatsAppText(sale, rep.name);
    const waUrl = DK().waLink(customerPhone, waText);
    const d = DK().dialog(`<div class="stack" style="gap:12px">
      <h2 style="margin:0">تم تسجيل الفاتورة #${esc(sale.no ?? 'أوفلاين')}</h2>
      ${warnings.length ? `<div class="rpa-warn">${warnings.map((w) => `<div>${esc(w)}</div>`).join('')}</div>` : ''}
      <div class="kpi"><small>الإجمالي</small><b class="mono">${money(sale.total)}</b><div class="rpa-meta">${sale.customer ? esc(sale.customer) + ' · ' : ''}${sale.method === 'credit' ? 'آجل — متبقي: ' + num(sale.creditAmount) : 'نقدي / مدفوع'}</div></div>
      <div class="grid2" style="gap:8px">
        <button class="btn primary rpa-row-btn" type="button" id="btPrintBtn">طباعة بلوتوث حرارية</button>
        <button class="btn rpa-row-btn" type="button" id="fbPrintBtn">طباعة 58mm</button>
      </div>
      ${waUrl ? `<a class="btn rpa-row-btn" href="${esc(waUrl)}" target="_blank" rel="noopener" style="text-align:center">إرسال الفاتورة عبر واتساب</a>` : `<button class="btn rpa-row-btn" type="button" id="waCopyBtn">نسخ ملخص واتساب</button>`}
      <button class="btn" type="button" data-close>إغلاق</button>
    </div>`);
    const meta = {
      businessName: DK().B?.businessName || 'Dukkan ERP',
      phone: DK().B?.phone || '',
      currency: cur(),
      repName: rep.name,
      saleId: sale.id && !String(sale.id).startsWith('offline-') ? sale.id : null,
      repId: rep.id,
    };
    d.querySelector('#btPrintBtn').onclick = async () => {
      // 1) Prefer native Android Bluetooth ESC/POS bridge inside Capacitor APK
      if (native()?.isNative?.()) {
        try {
          const payload = meta.saleId ? { saleId: meta.saleId, printerMode: 'thermal58' } : { sale, printerMode: 'thermal58' };
          const escData = await api('/api/rep/print/escpos', { method: 'POST', body: payload });
          await native().printEscPos(escData.base64);
          toast('تمت الطباعة على طابعة البلوتوث');
          return;
        } catch (err) {
          toast(err?.message || 'تعذرت طباعة البلوتوث، جاري فتح بديل 58mm');
        }
      }
      // 2) Web Bluetooth or 58mm fallback
      const res = await window.DKBluetooth?.printInvoice(sale, meta);
      toast(res?.mode === 'bluetooth' ? `تمت الطباعة على ${res.device}` : 'تم فتح بديل الطباعة الحرارية 58mm');
    };
    d.querySelector('#fbPrintBtn').onclick = () => window.DKBluetooth?.printThermalFallback(sale, meta);
    const copyBtn = d.querySelector('#waCopyBtn');
    if (copyBtn) copyBtn.onclick = () => { navigator.clipboard?.writeText(waText); toast('تم نسخ ملخص الفاتورة للإرسال عبر واتساب'); };
  }

  function openPairingDialog(onSuccess) {
    const d = DK().dialog(`<form id="pairForm" class="stack" style="gap:10px">
      <div class="row" style="align-items:center"><h2 style="margin:0">ربط هذا الموبايل بحساب مندوبة</h2><span class="spacer"></span><button class="btn xs" type="button" data-close>إغلاق</button></div>
      <p class="small muted" style="margin:0">امسح رمز QR من لوحة صاحب المحل أو أدخل كود الربط المكوّن من 6 أرقام مع الرقم السري PIN.</p>
      <button class="btn sm" type="button" id="scanQrPairBtn">مسح QR بالكاميرا</button>
      <label class="field">كود الربط (6 أرقام)<input name="code" class="ltr mono" inputmode="numeric" pattern="\\d{6}" maxlength="6" required placeholder="123456"></label>
      <label class="field">الرقم السري PIN<input name="pin" type="password" class="ltr mono" inputmode="numeric" minlength="4" maxlength="8" required placeholder="****"></label>
      <div class="err small" id="pairErr"></div>
      <button class="btn primary rpa-row-btn" type="submit">تأكيد وربط الجهاز</button>
    </form>`);
    d.querySelector('#scanQrPairBtn').onclick = async () => {
      const raw = await native()?.scanQr?.();
      if (!raw) return toast('لم يتم التقاط QR — يمكنك إدخال الكود يدويًا');
      try {
        const parsed = JSON.parse(raw);
        if (parsed?.c) d.querySelector('input[name="code"]').value = String(parsed.c).replace(/\D/g, '').slice(0, 6);
        else d.querySelector('input[name="code"]').value = String(raw).replace(/\D/g, '').slice(0, 6);
      } catch {
        d.querySelector('input[name="code"]').value = String(raw).replace(/\D/g, '').slice(0, 6);
      }
    };
    d.querySelector('#pairForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const errEl = d.querySelector('#pairErr');
      errEl.textContent = '';
      try {
        const dev = (await native()?.getDeviceInfo?.()) || {};
        const out = await api('/api/rep/pair/claim', {
          method: 'POST',
          body: {
            code: f.code.value.trim(),
            pin: f.pin.value.trim(),
            deviceLabel: dev.label || 'موبايل مندوبة',
            appVersion: dev.appVersion || 'web',
            deviceInfo: dev,
          },
        });
        if (out.deviceToken) {
          try { localStorage.setItem(LS_DEV_TOK, out.deviceToken); } catch { /* ignore */ }
        }
        d.close();
        toast(`تم ربط الجهاز بنجاح بحساب ${out.rep?.name || ''}`);
        if (onSuccess) await onSuccess();
      } catch (err) {
        errEl.textContent = err.message;
      }
    };
  }

  window.DKP = window.DKP || {};
  window.DKP.rep = async function renderRepApp(main) {
    ensureStyles();
    // Opens DIRECTLY on Sell tab!
    let activeTab = 'sell';
    let selectedRepId = '';
    let state = null;
    let catalog = [];
    let cart = [];
    let selectedCustomerId = '';
    let searchTerm = '';
    let payMethod = 'cash';
    let discountVal = 0;
    let paidVal = '';
    let currentBuildCode = 0;
    let lastMockBlocked = false;

    native()?.getDeviceInfo?.().then((info) => {
      if (info && Number.isFinite(Number(info.buildCode))) currentBuildCode = Number(info.buildCode);
    }).catch(() => {});

    async function sendLocationPing(geoOverride = null) {
      if (!state?.activeShift) return;
      const geo = geoOverride || await getGeoWithMeta({ highAccuracy: true });
      if (!geo) return;
      const battery = await native()?.getBatteryLevel?.();
      const payload = {
        repId: state.rep.id,
        lat: geo.lat,
        lng: geo.lng,
        accuracy: geo.accuracy,
        speed: geo.speed,
        isMock: Boolean(geo.isMock),
        battery,
        capturedAt: geo.capturedAt,
        clientId: newUuid(),
      };
      try {
        const res = await api('/api/rep/location', { method: 'POST', body: payload });
        const wasLocked = lastMockBlocked || Boolean(state.rep.mockLocationLocked);
        lastMockBlocked = Boolean(res.mockLocationLocked);
        state.rep.mockLocationLocked = lastMockBlocked;
        if (wasLocked && !lastMockBlocked) {
          toast('تم التحقق من موقعك الحقيقي وإعادة تفعيل البيع');
          paint();
        }
      } catch (err) {
        if (err.offline && window.DKSync?.enqueue) {
          await window.DKSync.enqueue({ entity: 'rep-location', operation: 'create', entityId: payload.clientId, payload });
        } else if (err.status === 403 && err.data?.code === 'mock_location') {
          lastMockBlocked = true;
          state.rep.mockLocationLocked = true;
          toast(err.message);
          paint();
        }
      }
    }

    function syncTrackingLoop() {
      if (trackingTimer) { clearInterval(trackingTimer); trackingTimer = null; }
      if (hashCleanupFn) { window.removeEventListener('hashchange', hashCleanupFn); hashCleanupFn = null; }
      if (state?.activeShift) {
        const devTok = (() => { try { return localStorage.getItem(LS_DEV_TOK) || ''; } catch { return ''; } })();
        native()?.startTracking?.({ apiUrl: window.DK_REMOTE || window.DK_SERVER || (location.origin + (window.DK_TENANT_BASE || '')), deviceToken: devTok, intervalMs: 60000, shiftId: state.activeShift.id }).catch(() => {});
        sendLocationPing();
        trackingTimer = setInterval(() => {
          if (!document.body.contains(main) || !/^#rep(?:$|[/?])/.test(location.hash || '')) {
            clearInterval(trackingTimer);
            trackingTimer = null;
            return;
          }
          sendLocationPing();
        }, 60000);
        hashCleanupFn = () => {
          if (!/^#rep(?:$|[/?])/.test(location.hash || '')) {
            if (trackingTimer) { clearInterval(trackingTimer); trackingTimer = null; }
            window.removeEventListener('hashchange', hashCleanupFn);
            hashCleanupFn = null;
          }
        };
        window.addEventListener('hashchange', hashCleanupFn);
      } else {
        native()?.stopTracking?.().catch(() => {});
      }
    }

    async function loadData(repIdOverride = '') {
      const q = repIdOverride ? `?repId=${encodeURIComponent(repIdOverride)}` : '';
      try {
        const [me, cat] = await Promise.all([api(`/api/rep/me${q}`), api(`/api/rep/catalog${q}`)]);
        state = me;
        catalog = cat.products || [];
        selectedRepId = me.rep.id;
        lastMockBlocked = Boolean(me.rep.mockLocationLocked);
        saveCache({ state, catalog });
        syncTrackingLoop();
      } catch (err) {
        const cached = loadCache();
        if (err.offline && cached?.state) {
          state = cached.state;
          catalog = cached.catalog || [];
          selectedRepId = state.rep.id;
          lastMockBlocked = Boolean(state.rep.mockLocationLocked);
          toast('وضع الأوفلاين: تعمل الآن بآخر بيانات محلية محفوظة');
        } else {
          main.innerHTML = `<div class="page"><div class="card empty">
            <b>تعذر فتح تطبيق المندوبة</b>
            <p class="small muted">${esc(err.message)}</p>
            <div class="row" style="gap:8px;justify-content:center;flex-wrap:wrap">
              <button class="btn primary" type="button" id="openPairOnErr">ربط جهاز جديد بـ QR</button>
              ${DK().owner() ? '<a class="btn" href="#reps">اذهب لإضافة مندوب أولًا</a>' : ''}
            </div>
          </div></div>`;
          const pb = main.querySelector('#openPairOnErr');
          if (pb) pb.onclick = () => openPairingDialog(async () => { const ok = await loadData(); if (ok) paint(); });
          return false;
        }
      }
      return true;
    }

    async function sendOrQueue(apiPath, entity, payload, optimisticMsg) {
      const clientId = newUuid();
      const body = { ...payload, clientId, repId: state.rep.id };
      try {
        const out = await api(apiPath, { method: 'POST', body });
        return { online: true, out };
      } catch (err) {
        if (err.offline && window.DKSync?.enqueue) {
          await window.DKSync.enqueue({ entity, operation: 'create', entityId: clientId, payload: body });
          toast(optimisticMsg || 'تم الحفظ أوفلاين وسيُزامَن تلقائيًا عند عودة الإنترنت');
          return { online: false, clientId };
        }
        throw err;
      }
    }

    async function handleToggleShift() {
      const rep = state.rep;
      if (state.activeShift) {
        const ok = await DK().confirmDialog('هل تريد إنهاء يوم العمل وإيقاف تتبع الموقع فورًا؟');
        if (!ok) return;
        const geo = await getGeoWithMeta({ highAccuracy: true });
        try {
          await sendOrQueue('/api/rep/shift/end', 'rep-shift-end', { geo }, 'تم تسجيل نهاية اليوم أوفلاين');
          state.activeShift = null;
          syncTrackingLoop();
          toast('تم إنهاء اليوم وإيقاف التتبع');
          await loadData(selectedRepId); paint();
        } catch (err) { toast(err.message); }
        return;
      }
      let consentAccepted = Boolean(rep.trackingConsentAt);
      if (!consentAccepted) {
        const agreed = await DK().confirmDialog('موافقة على تتبع الموقع: سيتم إرسال موقعك الجغرافي أثناء ساعات العمل فقط (بين «ابدأ اليوم» و«أنهي اليوم») لحماية المندوبات ومتابعة خطوط السير، ويتوقف التتبع تلقائيًا عند إنهاء اليوم مع ظهور إشعار دائم طوال تشغيله. هل توافقين؟');
        if (!agreed) return;
        consentAccepted = true;
      }
      const geo = await getGeoWithMeta({ highAccuracy: true });
      if (geo?.isMock) {
        lastMockBlocked = true;
        state.rep.mockLocationLocked = true;
        paint();
        return toast('تم اكتشاف موقع وهمي (Fake GPS) — يرجى إيقافه قبل بدء اليوم');
      }
      try {
        const res = await sendOrQueue('/api/rep/shift/start', 'rep-shift-start', { geo, isMock: Boolean(geo?.isMock), consentAccepted }, 'تم تسجيل بداية اليوم أوفلاين');
        state.activeShift = res.online ? res.out.shift : { id: 'offline-shift', startedAt: new Date().toISOString() };
        syncTrackingLoop();
        toast('بدأ يوم العمل — التتبع يعمل الآن');
        await loadData(selectedRepId); paint();
      } catch (err) {
        if (err.data?.code === 'mock_location') { lastMockBlocked = true; state.rep.mockLocationLocked = true; paint(); }
        toast(err.message);
      }
    }

    async function handleSos() {
      const ok = await DK().confirmDialog('تأكيد إرسال نداء طوارئ فوري مع موقعك الحالي لصاحب المحل؟');
      if (!ok) return;
      const geo = await getGeoWithMeta({ highAccuracy: true, timeout: 6000 });
      try {
        await sendOrQueue('/api/rep/sos', 'rep-sos', { geo, note: 'نداء طوارئ من تطبيق المندوبة' }, 'تم حفظ نداء الطوارئ أوفلاين وسيُرسل فورًا عند عودة الشبكة');
        toast('تم إرسال نداء الطوارئ وموقعك لصاحب المحل');
      } catch (err) { toast(err.message); }
    }

    function openAddCustomerModal() {
      const d = DK().dialog(`<form id="repAddCust" class="stack" style="gap:10px">
        <h2 style="margin:0">إضافة عميل جديد</h2>
        <label class="field">اسم العميل / المحل<input name="name" required maxlength="120"></label>
        <label class="field">رقم الهاتف<input name="phone" class="ltr" required maxlength="30"></label>
        <label class="field">العنوان<input name="address" maxlength="200"></label>
        <div class="row" style="gap:8px;align-items:center">
          <button class="btn sm" type="button" id="grabGeoBtn">تحديد موقعي الحالي (GPS)</button>
          <span class="small muted" id="geoTxt">اختياري</span>
        </div>
        <div class="err small" id="rcErr"></div>
        <div class="row"><button class="btn primary rpa-row-btn" type="submit">حفظ العميل</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
      </form>`);
      let geo = null;
      d.querySelector('#grabGeoBtn').onclick = async () => {
        d.querySelector('#geoTxt').textContent = 'جاري تحديد الموقع...';
        geo = await getGeoWithMeta();
        d.querySelector('#geoTxt').textContent = geo ? `${geo.lat}, ${geo.lng}` : 'تعذر التقاط الموقع';
      };
      d.querySelector('#repAddCust').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        try {
          const res = await sendOrQueue('/api/rep/customers', 'rep-customer', {
            name: f.name.value.trim(), phone: f.phone.value.trim(), address: f.address.value.trim(), geo,
          }, 'تم حفظ العميل أوفلاين وسيُزامَن تلقائيًا');
          if (res.online && res.out?.party?.id) selectedCustomerId = res.out.party.id;
          d.close();
          toast('تم إضافة العميل لقائمتك');
          await loadData(selectedRepId); paint();
        } catch (err) { d.querySelector('#rcErr').textContent = err.message; }
      };
    }

    function openCollectionModal(party) {
      const d = DK().dialog(`<form id="repColForm" class="stack" style="gap:10px">
        <h2 style="margin:0">تحصيل من ${esc(party.name)}</h2>
        <div class="rpa-meta">المديونية الحالية: <b class="mono">${num(party.balance)} ${esc(cur())}</b></div>
        <label class="field">المبلغ المحصّل<input name="amount" type="number" step="0.01" min="0.01" required value="${esc(Math.max(0, party.balance || 0))}"></label>
        <label class="field">طريقة التحصيل<select name="method"><option value="cash">نقدي (يُحتسب في العمولة)</option><option value="bank">تحويل / محفظة</option></select></label>
        <label class="field">ملاحظة<input name="note" maxlength="160"></label>
        <div class="err small" id="colErr"></div>
        <div class="row"><button class="btn primary rpa-row-btn" type="submit">تأكيد التحصيل</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
      </form>`);
      d.querySelector('#repColForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        try {
          await sendOrQueue('/api/rep/collections', 'rep-collection', {
            partyId: party.id, amount: Number(f.amount.value), method: f.method.value, note: f.note.value.trim(),
          }, 'تم حفظ التحصيل أوفلاين وسيُزامَن تلقائيًا');
          d.close();
          toast('تم تسجيل التحصيل بنجاح');
          await loadData(selectedRepId); paint();
        } catch (err) { d.querySelector('#colErr').textContent = err.message; }
      };
    }

    function openNoSaleModal(party) {
      const reasons = state.noSaleReasons || ['المحل مغلق', 'لا يحتاج بضاعة حاليًا', 'سبب آخر'];
      const d = DK().dialog(`<form id="noSaleForm" class="stack" style="gap:10px">
        <h2 style="margin:0">تسجيل زيارة بدون بيع — ${esc(party.name)}</h2>
        <label class="field">سبب عدم البيع<select name="reason">${reasons.map((r) => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}</select></label>
        <label class="field">ملاحظة<textarea name="note" rows="2" maxlength="200"></textarea></label>
        <div class="row"><button class="btn primary rpa-row-btn" type="submit">حفظ الزيارة مع الموقع</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
      </form>`);
      d.querySelector('#noSaleForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        const geo = await getGeoWithMeta();
        try {
          await sendOrQueue('/api/rep/visits', 'rep-visit', {
            partyId: party.id, outcome: 'no_sale', reason: f.reason.value, note: f.note.value.trim(), geo,
          }, 'تم تسجيل الزيارة أوفلاين');
          d.close();
          toast('تم تسجيل الزيارة بنجاح');
          await loadData(selectedRepId); paint();
        } catch (err) { toast(err.message); }
      };
    }

    function openStockRequestModal(isTransfer = false) {
      const peers = state.peers || [];
      if (isTransfer && !peers.length) return toast('لا يوجد مندوبون آخرون للتحويل إليهم');
      const d = DK().dialog(`<form id="srForm" class="stack" style="gap:10px">
        <h2 style="margin:0">${isTransfer ? 'طلب تحويل بضاعة لمندوبة أخرى' : 'طلب بضاعة من المخزن الرئيسي'}</h2>
        ${isTransfer ? `<label class="field">المندوبة المستلِمة<select name="toRepId" required>${peers.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.code)})</option>`).join('')}</select></label>` : ''}
        <div id="srLines" class="stack" style="gap:6px"></div>
        <button class="btn sm" type="button" id="addSrLine">+ إضافة صنف</button>
        <label class="field">ملاحظة للمالك<input name="note" maxlength="200"></label>
        <div class="err small" id="srErr"></div>
        <div class="row"><button class="btn primary rpa-row-btn" type="submit">إرسال الطلب للموافقة</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
      </form>`, true);
      const linesEl = d.querySelector('#srLines');
      const addLine = () => {
        const row = document.createElement('div');
        row.className = 'row';
        row.style.gap = '6px';
        row.innerHTML = `<select data-sr-pid style="flex:2">${catalog.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (متاح: ${num(p.vanStock)})</option>`).join('')}</select>
          <select data-sr-unit style="flex:1"></select>
          <input data-sr-qty type="number" step="0.001" min="0.001" value="1" style="width:80px">
          <button class="btn xs danger" type="button" data-rm>×</button>`;
        const pidSel = row.querySelector('[data-sr-pid]');
        const unitSel = row.querySelector('[data-sr-unit]');
        const syncUnits = () => {
          const prod = catalog.find((x) => x.id === pidSel.value);
          const opts = prod ? [{ name: prod.unit }, ...(prod.unitConversions || [])] : [{ name: 'قطعة' }];
          unitSel.innerHTML = opts.map((u) => `<option value="${esc(u.name)}">${esc(u.name)}</option>`).join('');
        };
        pidSel.onchange = syncUnits;
        row.querySelector('[data-rm]').onclick = () => row.remove();
        syncUnits();
        linesEl.appendChild(row);
      };
      addLine();
      d.querySelector('#addSrLine').onclick = addLine;
      d.querySelector('#srForm').onsubmit = async (e) => {
        e.preventDefault();
        const items = [...linesEl.children].map((row) => ({
          productId: row.querySelector('[data-sr-pid]').value,
          unit: row.querySelector('[data-sr-unit]').value,
          qty: Number(row.querySelector('[data-sr-qty]').value),
        })).filter((it) => it.productId && it.qty > 0);
        if (!items.length) { d.querySelector('#srErr').textContent = 'أضف صنفًا واحدًا على الأقل'; return; }
        const f = e.currentTarget;
        try {
          if (isTransfer) {
            await sendOrQueue('/api/rep/transfers', 'rep-transfer', { toRepId: f.toRepId.value, items, note: f.note.value.trim() }, 'تم حفظ طلب التحويل أوفلاين');
          } else {
            await sendOrQueue('/api/rep/requests', 'rep-request', { items, note: f.note.value.trim() }, 'تم حفظ طلب البضاعة أوفلاين');
          }
          d.close();
          toast('تم إرسال الطلب للمالك للموافقة');
          await loadData(selectedRepId); paint();
        } catch (err) { d.querySelector('#srErr').textContent = err.message; }
      };
    }

    function openReturnModal(prePartyId = '') {
      const custs = state.customers || [];
      const d = DK().dialog(`<form id="retForm" class="stack" style="gap:10px">
        <h2 style="margin:0">تسجيل مرتجع من عميل</h2>
        <label class="field">العميل<select name="partyId"><option value="">بدون عميل محدد</option>${custs.map((c) => `<option value="${esc(c.id)}" ${c.id === prePartyId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <div class="grid2" style="gap:8px">
          <label class="field">حالة البضاعة<select name="condition"><option value="good">سليمة (تعود لعهدة البيع)</option><option value="damaged">تالفة (خانة التالف)</option><option value="expired">منتهية الصلاحية (خانة التالف)</option></select></label>
          <label class="field">رد القيمة<select name="refundMethod"><option value="cash">نقدي من العهدة</option><option value="credit">خصم من رصيد العميل</option></select></label>
        </div>
        <label class="field">الصنف<select name="productId" id="retPid">${catalog.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>
        <div class="grid2" style="gap:8px">
          <label class="field">الوحدة<select name="unit" id="retUnit"></select></label>
          <label class="field">الكمية<input name="qty" type="number" step="0.001" min="0.001" value="1" required></label>
        </div>
        <label class="field">ملاحظة<input name="note" maxlength="200"></label>
        <div class="err small" id="retErr"></div>
        <div class="row"><button class="btn primary rpa-row-btn" type="submit">تسجيل المرتجع</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
      </form>`);
      const syncU = () => {
        const pr = catalog.find((x) => x.id === d.querySelector('#retPid').value);
        const opts = pr ? [{ name: pr.unit }, ...(pr.unitConversions || [])] : [{ name: 'قطعة' }];
        d.querySelector('#retUnit').innerHTML = opts.map((u) => `<option value="${esc(u.name)}">${esc(u.name)}</option>`).join('');
      };
      d.querySelector('#retPid').onchange = syncU;
      syncU();
      d.querySelector('#retForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        try {
          const res = await sendOrQueue('/api/rep/returns', 'rep-return', {
            partyId: f.partyId.value || null,
            condition: f.condition.value,
            refundMethod: f.refundMethod.value,
            items: [{ productId: f.productId.value, unit: f.unit.value, qty: Number(f.qty.value) }],
            note: f.note.value.trim(),
          }, 'تم حفظ المرتجع أوفلاين');
          d.close();
          toast(res.out?.repReturn?.status === 'pending_approval' ? 'تم رفع المرتجع التالف لموافقة المالك' : 'تم تسجيل المرتجع بنجاح');
          await loadData(selectedRepId); paint();
        } catch (err) { d.querySelector('#retErr').textContent = err.message; }
      };
    }

    function addToCart(prod, unitName = null) {
      const unitObj = unitName && (prod.unitConversions || []).find((u) => u.name === unitName);
      const uName = unitObj ? unitObj.name : prod.unit;
      const uFactor = unitObj ? Number(unitObj.factor) : 1;
      const uPrice = unitObj ? Number(unitObj.price) : Number(prod.price);
      const idx = cart.findIndex((c) => c.productId === prod.id && c.unit === uName);
      if (idx >= 0) cart[idx].qty += 1;
      else cart.push({ productId: prod.id, name: prod.name, unit: uName, unitFactor: uFactor, price: uPrice, qty: 1 });
      paint();
    }

    function paint() {
      const rep = state.rep;
      const m = state.metrics;
      const custs = state.customers || [];
      const selectedCust = custs.find((c) => c.id === selectedCustomerId) || null;
      const subtotal = Math.round(cart.reduce((a, l) => a + l.qty * l.price, 0) * 100) / 100;
      const discNum = Math.min(subtotal, Math.max(0, Number(discountVal) || 0));
      const discPct = subtotal > 0 ? Math.round((discNum / subtotal) * 10000) / 100 : 0;
      const total = Math.max(0, Math.round((subtotal - discNum) * 100) / 100);
      const creditAdd = payMethod === 'credit' ? Math.max(0, total - (Number(paidVal) || 0)) : 0;
      const showCreditWarn = selectedCust && creditAdd > 0 && selectedCust.creditLimit > 0 && (selectedCust.balance + creditAdd) > selectedCust.creditLimit + 0.01;
      const needsCreditApproval = payMethod === 'credit' && creditAdd > 0 && state.settings?.requireCreditApproval !== false;
      const isMockBlocked = (lastMockBlocked || Boolean(rep.mockLocationLocked)) && state.settings?.blockMockLocation !== false;
      const rel = state.appRelease;
      const hasUpdate = rel && Number(rel.buildCode) > 0 && native()?.isNative?.() && Number(rel.buildCode) > currentBuildCode;
      const dailyTarget = Number(rep.dailyTarget || 0);
      const targetPct = dailyTarget > 0 ? Math.min(100, Math.round((Number(m.salesTotal || 0) / dailyTarget) * 100)) : 0;

      main.innerHTML = `<div class="page rpa-wrap">
        ${hasUpdate ? `<div class="rpa-upd">
          <span style="flex:1">يتوفر تحديث جديد للتطبيق (نسخة ${esc(rel.latestVersion || rel.buildCode)})${rel.notes ? ' — ' + esc(rel.notes) : ''}</span>
          ${rel.downloadUrl ? `<a class="btn sm primary" href="${esc(rel.downloadUrl)}" target="_blank" rel="noopener">تحديث الآن</a>` : ''}
        </div>` : ''}

        ${isMockBlocked ? `<div class="rpa-bad">
          <span style="flex:1"><b>تم إيقاف البيع مؤقتًا:</b> تم اكتشاف موقع وهمي (Fake GPS) على جهازك وإبلاغ صاحب المحل. أوقفي تطبيق الموقع الوهمي ثم اضغطي إعادة الفحص.</span>
          <button class="btn sm" type="button" id="recheckGpsBtn">إعادة فحص الموقع</button>
        </div>` : ''}

        <div class="rpa-head">
          <div>
            <b style="font-size:15.5px">${esc(rep.name)}</b>
            <div class="rpa-meta">${state.activeShift ? `<span class="rpa-shift-on">يوم العمل جارٍ منذ ${hm(state.activeShift.startedAt)}</span>` : 'خارج يوم العمل'} · ${navigator.onLine ? 'متصل' : 'أوفلاين'}</div>
          </div>
          <span class="spacer"></span>
          ${state.allReps?.length > 1 ? `<select id="switchRepSel" style="min-height:38px">${state.allReps.map((r) => `<option value="${esc(r.id)}" ${r.id === rep.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>` : ''}
          <button class="btn sm ${state.activeShift ? '' : 'primary'}" type="button" id="shiftToggleBtn" style="min-height:40px">${state.activeShift ? 'أنهي اليوم' : 'ابدأ اليوم'}</button>
          <button class="rpa-sos-btn" type="button" id="sosBtn">طوارئ</button>
          <button class="btn sm" type="button" id="repRefreshBtn" style="min-height:40px">تحديث</button>
        </div>

        <nav class="rpa-tabs" role="tablist">
          <button class="rpa-tab ${activeTab === 'sell' ? 'active' : ''}" type="button" data-atab="sell">البيع (${num(cart.length)})</button>
          <button class="rpa-tab ${activeTab === 'route' ? 'active' : ''}" type="button" data-atab="route">العملاء</button>
          <button class="rpa-tab ${activeTab === 'stock' ? 'active' : ''}" type="button" data-atab="stock">عهدتي</button>
          <button class="rpa-tab ${activeTab === 'expenses' ? 'active' : ''}" type="button" data-atab="expenses">مصروفات</button>
          <button class="rpa-tab ${activeTab === 'summary' ? 'active' : ''}" type="button" data-atab="summary">يومي</button>
        </nav>

        <div id="rpaBody"></div>
      </div>`;

      const sw = main.querySelector('#switchRepSel');
      if (sw) sw.onchange = async () => { selectedRepId = sw.value; cart = []; await loadData(selectedRepId); paint(); };
      main.querySelector('#repRefreshBtn').onclick = async () => { await loadData(selectedRepId); paint(); toast('تم التحديث'); };
      main.querySelector('#shiftToggleBtn').onclick = handleToggleShift;
      main.querySelector('#sosBtn').onclick = handleSos;
      const recheck = main.querySelector('#recheckGpsBtn');
      if (recheck) recheck.onclick = async () => {
        const g = await getGeoWithMeta({ highAccuracy: true });
        if (!g) return toast('تعذر التقاط إشارة GPS');
        if (g.isMock) return toast('ما زال الموقع الوهمي مفعّلًا على الجهاز');
        if (state.activeShift) await sendLocationPing(g);
        else toast('الموقع الحقيقي سليم — اضغطي ابدأ اليوم');
      };
      main.querySelectorAll('[data-atab]').forEach((b) => { b.onclick = () => { activeTab = b.dataset.atab; paint(); }; });

      const body = main.querySelector('#rpaBody');

      if (activeTab === 'sell') {
        const filtered = catalog.filter((p) => !searchTerm || p.name.includes(searchTerm) || (p.barcode || '').includes(searchTerm) || (p.sku || '').includes(searchTerm));
        const pendingCredits = (state.creditRequests || []).filter((c) => c.status === 'pending');

        body.innerHTML = `<div class="stack" style="gap:10px">
          <div class="rpa-goal">
            <div class="row" style="font-size:13px">
              <span>مبيعات اليوم: <b class="mono">${num(m.salesTotal)}</b> ${dailyTarget > 0 ? `/ الهدف <span class="mono">${num(dailyTarget)}</span> (${num(targetPct)}%)` : esc(cur())}</span>
              <span class="spacer"></span>
              <span>عمولتك: <b class="mono" style="color:var(--accent,#059669)">${num(m.commissionDue)} ${esc(cur())}</b></span>
            </div>
            ${dailyTarget > 0 ? `<div class="rpa-goal-bar"><b style="width:${targetPct}%"></b></div>` : ''}
          </div>

          ${pendingCredits.length ? `<div class="rpa-warn">لديك <b>${num(pendingCredits.length)}</b> طلب بيع آجل بانتظار موافقة صاحب المحل.</div>` : ''}

          <div class="rpa-sell-layout">
            <div class="stack" style="gap:10px">
              <div class="rpa-search-row">
                <input id="repSearch" placeholder="ابحث باسم الصنف أو الباركود..." value="${esc(searchTerm)}">
                ${searchTerm ? '<button class="btn sm rpa-row-btn" type="button" id="clearRepSearch">مسح</button>' : ''}
                <button class="btn sm rpa-row-btn" type="button" id="scanBcBtn">مسح باركود</button>
              </div>
              ${filtered.length ? `<div class="rpa-grid">${filtered.slice(0, 40).map((p) => `<div class="rpa-card">
                <div class="row"><b>${esc(p.name)}</b><span class="spacer"></span><b class="mono">${num(p.price)}</b></div>
                <div class="rpa-meta">المتاح بعهدتك: <b class="mono">${num(p.vanStock)}</b> ${esc(p.unit)}</div>
                <div class="row" style="gap:6px;flex-wrap:wrap">
                  <button class="btn sm primary rpa-row-btn" type="button" data-add-p="${esc(p.id)}" data-add-u="" ${p.vanStock <= 0 ? 'disabled' : ''}>+ ${esc(p.unit)}</button>
                  ${(p.unitConversions || []).map((u) => `<button class="btn sm rpa-row-btn" type="button" data-add-p="${esc(p.id)}" data-add-u="${esc(u.name)}" ${p.vanStock < u.factor ? 'disabled' : ''}>+ ${esc(u.name)} (${num(u.price)})</button>`).join('')}
                </div>
              </div>`).join('')}</div>` : `<div class="card empty">
                <b>${catalog.length ? 'لا توجد أصناف مطابقة للبحث' : 'لا توجد أصناف متاحة بعهدتك حاليًا'}</b>
                <p class="small muted">${catalog.length ? 'جرّب اسمًا أو باركودًا مختلفًا أو امسح مربع البحث.' : 'يمكنك طلب بضاعة من تبويب «الطلبات» ليعتمدها صاحب المحل.'}</p>
                ${searchTerm ? '<button class="btn sm" type="button" id="emptyClearSearch">إظهار كل الأصناف</button>' : ''}
              </div>`}
            </div>

            <div class="card stack" style="gap:10px;margin-top:10px">
              <h3 style="margin:0">فاتورة البيع</h3>
              <label class="field">العميل<select id="sellCustSel"><option value="">عميل نقدي عابر</option>${custs.map((c) => `<option value="${esc(c.id)}" ${c.id === selectedCustomerId ? 'selected' : ''}>${esc(c.name)} (رصيد: ${num(c.balance)}${c.assigned === false ? ' · خارج الخط' : ''})</option>`).join('')}</select></label>
              ${cart.length ? cart.map((l, i) => `<div class="rpa-cart-line">
                <div><b>${esc(l.name)}</b><div class="rpa-meta">${esc(l.unit)} × <span class="mono">${num(l.price)}</span></div></div>
                <div class="row" style="gap:4px">
                  <input type="number" step="0.5" min="0.1" value="${esc(l.qty)}" data-cart-q="${i}" style="width:68px;min-height:40px">
                  <button class="btn xs danger" type="button" data-cart-rm="${i}" style="min-height:40px">×</button>
                </div>
              </div>`).join('') : '<p class="rpa-meta">اختر أصنافًا من القائمة لإضافتها للفاتورة.</p>'}
              <div class="grid2" style="gap:8px">
                <label class="field">الخصم (بحد ${num(rep.maxDiscountPercent)}%)<input id="sellDisc" type="number" step="0.01" min="0" value="${esc(discountVal)}"></label>
                <label class="field">طريقة الدفع<select id="sellMethod"><option value="cash" ${payMethod === 'cash' ? 'selected' : ''}>نقدي</option><option value="wallet" ${payMethod === 'wallet' ? 'selected' : ''}>محفظة / تحويل</option><option value="credit" ${payMethod === 'credit' ? 'selected' : ''}>آجل (بموافقة المالك)</option></select></label>
              </div>
              ${payMethod === 'credit' ? `<label class="field">المدفوع مقدمًا (اختياري)<input id="sellPaid" type="number" step="0.01" min="0" value="${esc(paidVal)}" placeholder="0"></label>` : ''}
              ${discPct > rep.maxDiscountPercent ? `<div class="rpa-warn">الخصم (${discPct}%) أعلى من الحد المسموح لك (${rep.maxDiscountPercent}%)</div>` : ''}
              ${needsCreditApproval ? `<div class="rpa-warn">البيع الآجل سيُرسل لصاحب المحل للاعتماد قبل إصدار الفاتورة.</div>` : ''}
              ${showCreditWarn ? `<div class="rpa-warn">تنبيه ائتماني: سيتجاوز العميل حد الائتمان (${num(selectedCust.creditLimit)}).</div>` : ''}
              <div class="row" style="font-size:16px"><b>الإجمالي</b><span class="spacer"></span><b class="mono">${money(total)}</b></div>
              <button class="btn primary rpa-row-btn" type="button" id="repCheckoutBtn" ${!cart.length || discPct > rep.maxDiscountPercent || isMockBlocked ? 'disabled' : ''}>${needsCreditApproval ? 'إرسال طلب البيع الآجل للمالك' : 'تأكيد البيع وإصدار الفاتورة'}</button>
            </div>
          </div>
        </div>`;

        const searchEl = body.querySelector('#repSearch');
        searchEl.oninput = (e) => {
          const pos = e.target.selectionStart || 0;
          searchTerm = e.target.value;
          paint();
          const next = main.querySelector('#repSearch');
          if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch { /* ignore */ } }
        };
        const clrSearch = body.querySelector('#clearRepSearch') || body.querySelector('#emptyClearSearch');
        if (clrSearch) clrSearch.onclick = () => { searchTerm = ''; paint(); main.querySelector('#repSearch')?.focus(); };
        body.querySelector('#scanBcBtn').onclick = async () => {
          const code = await native()?.scanBarcode?.();
          if (!code) return toast('لم يتم التقاط باركود');
          const match = catalog.find((p) => p.barcode === code || p.sku === code);
          if (match) {
            addToCart(match);
            toast(`تمت إضافة: ${match.name}`);
          } else {
            searchTerm = code;
            paint();
            toast(`لم يُعثر على صنف بالباركود ${code}`);
          }
        };
        body.querySelector('#sellCustSel').onchange = (e) => { selectedCustomerId = e.target.value; paint(); };
        body.querySelector('#sellDisc').onchange = (e) => { discountVal = Number(e.target.value) || 0; paint(); };
        body.querySelector('#sellMethod').onchange = (e) => { payMethod = e.target.value; paint(); };
        const paidEl = body.querySelector('#sellPaid'); if (paidEl) paidEl.oninput = (e) => { paidVal = e.target.value; };
        body.querySelectorAll('[data-add-p]').forEach((b) => (b.onclick = () => {
          const prod = catalog.find((x) => x.id === b.dataset.addP);
          if (prod) addToCart(prod, b.dataset.addU || null);
        }));
        body.querySelectorAll('[data-cart-q]').forEach((inp) => (inp.onchange = () => {
          const v = Number(inp.value);
          if (v > 0) cart[Number(inp.dataset.cartQ)].qty = v;
          paint();
        }));
        body.querySelectorAll('[data-cart-rm]').forEach((b) => (b.onclick = () => { cart.splice(Number(b.dataset.cartRm), 1); paint(); }));
        body.querySelector('#repCheckoutBtn').onclick = async () => {
          // ALWAYS capture GPS + isMock on every sale (including walk-in cash)
          const geo = await getGeoWithMeta({ highAccuracy: true });
          if (geo?.isMock) {
            lastMockBlocked = true;
            state.rep.mockLocationLocked = true;
            paint();
            return toast('تم إيقاف البيع لاكتشاف موقع وهمي (Fake GPS) وتم إبلاغ المالك');
          }
          const payload = {
            partyId: selectedCustomerId || null,
            items: cart.map((l) => ({ productId: l.productId, unit: l.unit, qty: l.qty, price: l.price })),
            discount: discNum,
            method: payMethod,
            ...(payMethod === 'credit' ? { paid: Number(paidVal) || 0 } : {}),
            geo,
            isMock: Boolean(geo?.isMock),
          };
          try {
            const res = await sendOrQueue('/api/rep/sales', 'rep-sale', payload, 'تم حفظ الفاتورة أوفلاين وستُزامَن تلقائيًا');
            if (res.online && res.out?.pendingApproval) {
              cart = []; discountVal = 0; paidVal = '';
              toast('تم رفع طلب البيع الآجل للمالك — ستظهر الفاتورة فور اعتمادها');
              await loadData(selectedRepId); paint();
              return;
            }
            const saleObj = res.online
              ? res.out.sale
              : { id: 'offline-' + res.clientId, no: 'أوفلاين', at: new Date().toISOString(), items: cart, subtotal, discount: discNum, total, method: payMethod, paid: payMethod === 'credit' ? Number(paidVal) || 0 : total, creditAmount: creditAdd, customer: selectedCust?.name || '' };
            const warnings = res.online ? (res.out.warnings || []) : (showCreditWarn ? ['تم تسجيل تنبيه ائتماني محليًا'] : []);
            cart = []; discountVal = 0; paidVal = '';
            showPostSaleDialog(saleObj, rep, selectedCust?.phone || '', warnings);
            await loadData(selectedRepId); paint();
          } catch (err) {
            if (err.data?.code === 'mock_location') { lastMockBlocked = true; state.rep.mockLocationLocked = true; paint(); }
            toast(err.message);
          }
        };
      } else if (activeTab === 'route') {
        const visitedSet = new Set((state.todayVisits || []).map((v) => v.partyId));
        const routeCusts = custs.filter((c) => c.assigned !== false);
        const otherCusts = custs.filter((c) => c.assigned === false);
        const renderCustCard = (c) => `<div class="rpa-card">
            <div class="row"><b>${esc(c.name)}</b><span class="spacer"></span><span class="rpa-meta">${visitedSet.has(c.id) ? 'تمت زيارته اليوم' : (c.assigned === false ? 'خارج خط السير' : 'لم يُزر بعد')}</span></div>
            <div class="rpa-meta">${esc(c.phone || 'بدون هاتف')}${c.address ? ' · ' + esc(c.address) : ''}</div>
            <div class="rpa-meta">المديونية: <b class="mono">${num(c.balance)}</b>${c.creditLimit > 0 ? ` · حد الائتمان: <span class="mono">${num(c.creditLimit)}</span>` : ''}</div>
            <div class="row" style="gap:6px;flex-wrap:wrap">
              <button class="btn sm primary rpa-row-btn" type="button" data-sell-c="${esc(c.id)}">بيع</button>
              <button class="btn sm rpa-row-btn" type="button" data-col-c="${esc(c.id)}">تحصيل</button>
              <button class="btn sm rpa-row-btn" type="button" data-ret-c="${esc(c.id)}">مرتجع</button>
              <button class="btn sm rpa-row-btn" type="button" data-ns-c="${esc(c.id)}">عدم بيع</button>
            </div>
          </div>`;
        body.innerHTML = `<div class="stack" style="gap:10px">
          <div class="row" style="align-items:center"><h3 style="margin:0">عملاء خط السير (${num(routeCusts.length)})</h3><span class="spacer"></span><button class="btn primary sm rpa-row-btn" type="button" id="repNewCustBtn">+ عميل جديد</button></div>
          ${routeCusts.length
            ? `<div class="rpa-grid">${routeCusts.map(renderCustCard).join('')}</div>`
            : (otherCusts.length
              ? '<div class="rpa-meta">لا يوجد عملاء مخصصون لخط سيرك بعد — يمكنك البيع لأي عميل بالأسفل أو إضافة عميل جديد.</div>'
              : '<div class="card empty"><b>لا يوجد عملاء بعد.</b><button class="btn primary" type="button" id="emptyNewCust">+ أضف أول عميل</button></div>')}
          ${otherCusts.length ? `<h3 style="margin:8px 0 0">عملاء آخرون متاحون للبيع (${num(otherCusts.length)})</h3><div class="rpa-grid">${otherCusts.map(renderCustCard).join('')}</div>` : ''}
        </div>`;
        body.querySelector('#repNewCustBtn').onclick = openAddCustomerModal;
        const ec = body.querySelector('#emptyNewCust'); if (ec) ec.onclick = openAddCustomerModal;
        body.querySelectorAll('[data-sell-c]').forEach((b) => (b.onclick = () => { selectedCustomerId = b.dataset.sellC; activeTab = 'sell'; paint(); }));
        body.querySelectorAll('[data-col-c]').forEach((b) => (b.onclick = () => openCollectionModal(custs.find((x) => x.id === b.dataset.colC))));
        body.querySelectorAll('[data-ret-c]').forEach((b) => (b.onclick = () => openReturnModal(b.dataset.retC)));
        body.querySelectorAll('[data-ns-c]').forEach((b) => (b.onclick = () => openNoSaleModal(custs.find((x) => x.id === b.dataset.nsC))));
      } else if (activeTab === 'stock') {
        const items = state.inventory || [];
        body.innerHTML = `<div class="stack" style="gap:12px">
          <div class="row" style="gap:8px;flex-wrap:wrap">
            <button class="btn primary sm rpa-row-btn" type="button" id="reqStockBtn">+ طلب بضاعة من المخزن</button>
            <button class="btn sm rpa-row-btn" type="button" id="trRepBtn">تحويل لمندوبة أخرى</button>
            <button class="btn sm rpa-row-btn" type="button" id="retCustBtn">مرتجع عميل</button>
          </div>
          ${items.length ? `<div class="rpa-grid">${items.map((it) => `<div class="rpa-card">
            <div class="row"><b>${esc(it.name)}</b><span class="spacer"></span><b class="mono">${num(it.remainingGood)} ${esc(it.unit)}</b></div>
            <div class="rpa-meta">مستلم: ${num(it.received)} · مباع: ${num(it.sold)} · مرتجع سليم: ${num(it.returnedGood)} · تالف: ${num(it.remainingDamaged)}</div>
          </div>`).join('')}</div>` : '<div class="card empty"><b>لا توجد بضاعة بعهدتك حاليًا.</b></div>'}
          <div class="card stack" style="gap:6px">
            <h3 style="margin:0">آخر طلبات البضاعة</h3>
            ${(state.requests || []).length ? (state.requests || []).slice(0, 8).map((r) => `<div class="rpa-meta">#${num(r.no)} · ${r.status === 'requested' ? 'بانتظار موافقة المالك' : r.status === 'received' ? 'معتمد ومستلم' : 'مرفوض'} · ${r.items.map((x) => `${esc(x.name)} (${num(x.qty)} ${esc(x.unit)})`).join('، ')}</div>`).join('') : '<div class="rpa-meta">لا توجد طلبات.</div>'}
          </div>
        </div>`;
        body.querySelector('#reqStockBtn').onclick = () => openStockRequestModal(false);
        body.querySelector('#trRepBtn').onclick = () => openStockRequestModal(true);
        body.querySelector('#retCustBtn').onclick = () => openReturnModal('');
      } else if (activeTab === 'expenses') {
        const kinds = state.expenseKinds || [];
        const exps = state.expenses || [];
        body.innerHTML = `<div class="stack" style="gap:12px">
          <form id="repExpForm" class="card stack" style="gap:10px;max-width:540px">
            <h3 style="margin:0">تسجيل مصروف طريق</h3>
            <div class="grid2" style="gap:8px">
              <label class="field">النوع<select name="kind">${kinds.map((k) => `<option value="${esc(k.key)}">${esc(k.label)}</option>`).join('')}</select></label>
              <label class="field">المبلغ (${esc(cur())})<input name="amount" type="number" step="0.01" min="0.01" required></label>
            </div>
            <label class="field">ملاحظة / تفاصيل<input name="note" maxlength="200" placeholder="مثال: مواصلات أو مصروف طريق"></label>
            <button class="btn primary rpa-row-btn" type="submit">حفظ المصروف (يُخصم عند التسوية)</button>
          </form>
          <div class="card stack" style="gap:8px">
            <h3 style="margin:0">مصروفات الفترة الحالية (${money(m.expensesTotal)})</h3>
            ${exps.length ? exps.map((ex) => `<div class="row" style="padding:6px 0;border-bottom:1px solid var(--line)"><span><b>${esc(ex.kindLabel)}</b> <span class="rpa-meta">${esc(ex.note || '')}</span></span><span class="spacer"></span><b class="mono">${num(ex.amount)}</b></div>`).join('') : '<div class="rpa-meta">لا توجد مصروفات مسجلة في هذه الفترة.</div>'}
          </div>
        </div>`;
        body.querySelector('#repExpForm').onsubmit = async (e) => {
          e.preventDefault();
          const f = e.currentTarget;
          try {
            await sendOrQueue('/api/rep/expenses', 'rep-expense', { kind: f.kind.value, amount: Number(f.amount.value), note: f.note.value.trim() }, 'تم حفظ المصروف أوفلاين');
            f.reset();
            toast('تم تسجيل مصروف الطريق');
            await loadData(selectedRepId); paint();
          } catch (err) { toast(err.message); }
        };
      } else if (activeTab === 'summary') {
        const sales = state.recentSales || [];
        const credits = state.creditRequests || [];
        body.innerHTML = `<div class="stack" style="gap:12px">
          <div class="grid2" style="gap:10px">
            <div class="kpi"><small>مبيعات اليوم (${num(m.invoicesCount)} فاتورة)</small><b class="mono">${money(m.salesTotal)}</b></div>
            <div class="kpi"><small>التحصيل النقدي الفعلي</small><b class="mono">${money(m.actualCashCollected)}</b></div>
            <div class="kpi"><small>مصروفات الطريق</small><b class="mono">${money(m.expensesTotal)}</b></div>
            <div class="kpi"><small>الكاش المطلوب توريده</small><b class="mono">${money(m.expectedCash)}</b></div>
            <div class="kpi"><small>عمولتك المتوقعة (${num(m.commissionRate)}%)</small><b class="mono">${money(m.commissionDue)}</b></div>
            <div class="kpi"><small>رصيد الفروقات المرحلة</small><b class="mono">${money(rep.cashVarianceBalance || 0)}</b></div>
          </div>
          ${credits.length ? `<div class="card stack" style="gap:6px">
            <h3 style="margin:0">طلبات البيع الآجل</h3>
            ${credits.slice(0, 10).map((cr) => `<div class="row" style="padding:6px 0;border-bottom:1px solid var(--line);gap:6px">
              <span><b>${esc(cr.partyName || 'عميل')}</b> · <span class="mono">${num(cr.creditAmount)}</span> ${esc(cur())}</span>
              <span class="spacer"></span>
              <span class="rpa-meta">${cr.status === 'pending' ? 'بانتظار الموافقة' : cr.status === 'approved' ? 'معتمد' : 'مرفوض'}</span>
            </div>`).join('')}
          </div>` : ''}
          <div class="card stack" style="gap:8px">
            <h3 style="margin:0">آخر فواتيرك</h3>
            ${sales.length ? sales.slice(0, 15).map((s) => `<div class="row" style="padding:6px 0;border-bottom:1px solid var(--line);gap:6px">
              <div><b>#${num(s.no)}</b> <span class="rpa-meta">${esc(s.customer || 'نقدي')} · ${num(s.total)} ${esc(cur())}</span></div>
              <span class="spacer"></span>
              <button class="btn xs" type="button" data-reprint="${esc(s.id)}">طباعة / واتساب</button>
            </div>`).join('') : '<div class="rpa-meta">لا توجد فواتير بعد.</div>'}
          </div>
          <div class="card row" style="align-items:center;gap:8px;flex-wrap:wrap">
            <span class="small muted">الجهاز: ${esc(rep.boundDeviceLabel || 'متصفح / غير مربوط')}</span>
            <span class="spacer"></span>
            <button class="btn sm" type="button" id="pairDeviceBtn">ربط جهاز بـ QR</button>
          </div>
        </div>`;
        body.querySelectorAll('[data-reprint]').forEach((b) => (b.onclick = () => {
          const s = sales.find((x) => x.id === b.dataset.reprint);
          const c = custs.find((x) => x.name === s?.customer);
          if (s) showPostSaleDialog(s, rep, c?.phone || '');
        }));
        body.querySelector('#pairDeviceBtn').onclick = () => openPairingDialog(async () => { await loadData(selectedRepId); paint(); });
      }
    }

    const ok = await loadData();
    if (ok) paint();
  };
})();
