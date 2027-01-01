/* Dukkan (دكان): point of sale and inventory shell — Bahaa Adam */
(function () {
  'use strict';
  const STR = {
    ar: {
      pos: 'الكاشير', products: 'المنتجات', sales: 'المبيعات', report: 'التقارير', settings: 'الإعدادات', restaurant: 'المطاعم',
      ops: 'الجهات والعمليات', logout: 'خروج', lang: 'English',
      setupTitle: 'أهلاً بيك في دكان', setupLead: 'كاشير ودكان لمحلك: باركود من الكاميرا أو الجهاز، فاتورة، مخزون بينقص لوحده، وتنبيه لما حاجة تخلص.', biz: 'اسم المحل', password: 'كلمة السر', pwHint: '8 حروف على الأقل', start: 'ابدأ', loginTitle: 'تسجيل الدخول', login: 'دخول', loginHint: 'للمالك: اكتب «owner» أو «المالك». للموظفين: اكتب اسمك أو «staff» مع الرقم السري.',
      scanPh: 'امسح الباركود أو اكتب اسم المنتج', camera: '📷 كاميرا', camOff: 'المتصفح ده مش بيدعم قراية الباركود بالكاميرا. استخدم قارئ باركود USB أو اكتب الكود.', all: 'الكل', notFound: 'المنتج ده مش موجود', stockLeft: 'باقي', cart: 'الفاتورة', empty: 'ابحث عن منتج أو امسح الباركود', discount: 'خصم', subtotal: 'المجموع', tax: 'ضريبة', total: 'الإجمالي', m_cash: 'كاش', m_card: 'كارت', m_wallet: 'محفظة', m_instapay: 'إنستاباي', m_transfer: 'تحويل', m_credit: 'آجل', m_mixed: 'دفع مختلط', received: 'المدفوع', change: 'الباقي للعميل', customer: 'اسم العميل (اختياري)', payBtn: 'دفع وطباعة', clear: 'مسح', saleDone: 'فاتورة #{n} ✓', receipt: 'فاتورة', cashier: 'الكاشير', noStock: 'مفيش رصيد كفاية',
      name: 'الاسم', barcode: 'الباركود', sku: 'الكود', category: 'القسم', unit: 'الوحدة', price: 'سعر البيع', cost: 'التكلفة', stock: 'الرصيد', minStock: 'الحد الأدنى', addProduct: '+ منتج', save: 'حفظ', saved: 'اتحفظ ✓', close: 'إغلاق', del: 'إيقاف', delQ: 'متأكد؟', lowOnly: 'اللي قرب يخلص بس', search: 'دوّر', importCsv: 'استيراد CSV', importHint: 'أعمدة: الاسم، الباركود، الكود، القسم، الوحدة، السعر، التكلفة، الكمية، الحد الأدنى', imported: 'اتضاف {c} واتحدّث {u}', receive: 'استلام بضاعة', count: 'جرد', labels: 'طباعة ملصقات', supplier: 'المورد', ref: 'رقم الفاتورة', qty: 'الكمية', addLine: '+ صنف', moves: 'حركة المنتج', mv_sale: 'بيع', mv_purchase: 'شراء', mv_adjust: 'تسوية', mv_return: 'مرتجع', mv_online: 'أونلاين', countHint: 'اكتب الكمية الحقيقية اللي على الرف، والفرق هيتسجّل تسوية.', margin: 'هامش', exportCsv: 'تصدير CSV', copies: 'عدد النسخ', print: 'اطبع', lowBadge: 'قرب يخلص', outBadge: 'خلص',
      day: 'اليوم', count2: 'عدد الفواتير', cashTotal: 'كاش في الدرج', refund: 'مرتجع', refunded: 'اترجعت', refundQ: 'ترجّع الفاتورة كلها وتزوّد المخزون؟', reprint: 'إعادة طباعة', items: 'الأصناف', time: 'الوقت', method: 'الدفع', noSales: 'مفيش مبيعات في اليوم ده.',
      today: 'النهارده', month: 'الشهر ده', revenue: 'المبيعات', profit: 'المكسب', avgTicket: 'متوسط الفاتورة', invoices: 'فاتورة', last30: 'المبيعات آخر 30 يوم', top: 'الأكثر مبيعاً', byCat: 'حسب القسم', lowList: 'محتاج تطلبه', stockValue: 'قيمة المخزون بالتكلفة', retail: 'بسعر البيع', outN: 'منتج خلص', from: 'من', to: 'لحد', byHour: 'المبيعات حسب الساعة', byMethod: 'طرق الدفع', refunds: 'مرتجعات',
      general: 'عام', phone: 'التليفون', address: 'العنوان', currency: 'العملة', tz: 'المنطقة الزمنية', taxRate: 'الضريبة %', taxIncluded: 'الأسعار شاملة الضريبة', allowNegative: 'اسمح بالبيع لو الرصيد صفر', footer: 'آخر سطر في الفاتورة', categories: 'الأقسام (سطر لكل قسم)', units: 'الوحدات (سطر لكل وحدة)', staffPin: 'رقم سري للكاشير (فاضي = مقفول)', staffHint: 'الكاشير يبيع ويستلم بضاعة ويجرد. مايشوفش التكلفة ولا التقارير، ومايقدرش يعمل مرتجع.', integrations: 'الربط', webhook: 'ابعت كل فاتورة لـ (مثلاً رابط الطلبات في رصيد)', hook: 'طلبات Dukkan أو Wakeel تنقّص المخزون: حط الرابط ده في إعدادات الـ Webhook', copy: 'نسخ', copied: 'اتنسخ ✓', pwTitle: 'تغيير كلمة السر', current: 'الحالية', next: 'الجديدة', changePw: 'تغيير',
    },
    en: {
      pos: 'Checkout', products: 'Products', sales: 'Sales', report: 'Reports', settings: 'Settings', restaurant: 'Restaurant',
      ops: 'Parties & Ops', logout: 'Sign out', lang: 'العربية',
      setupTitle: 'Welcome to Dukkan', setupLead: 'Checkout and stock for your shop: barcodes from a scanner or the camera, receipts, stock that updates itself, and alerts when something runs low.', biz: 'Shop name', password: 'Password', pwHint: 'At least 8 characters', start: 'Get started', loginTitle: 'Sign in', login: 'Sign in', loginHint: 'Owner: enter "owner". Employees: enter your name or "staff" and your PIN.',
      scanPh: 'Scan a barcode or type a product name', camera: '📷 Camera', camOff: 'This browser cannot read barcodes with the camera. Use a USB scanner or type the code.', all: 'All', notFound: 'Product not found', stockLeft: 'left', cart: 'Sale', empty: 'Search or scan a product', discount: 'Discount', subtotal: 'Subtotal', tax: 'Tax', total: 'Total', m_cash: 'Cash', m_card: 'Card', m_wallet: 'Wallet', m_credit: 'On credit', received: 'Received', change: 'Change', customer: 'Customer name (optional)', payBtn: 'Pay and print', clear: 'Clear', saleDone: 'Sale #{n} ✓', receipt: 'Receipt', cashier: 'Cashier', noStock: 'Not enough stock',
      name: 'Name', barcode: 'Barcode', sku: 'Code', category: 'Category', unit: 'Unit', price: 'Price', cost: 'Cost', stock: 'Stock', minStock: 'Reorder at', addProduct: '+ Product', save: 'Save', saved: 'Saved ✓', close: 'Close', del: 'Deactivate', delQ: 'Are you sure?', lowOnly: 'Running low only', search: 'Search', importCsv: 'Import CSV', importHint: 'Columns: name, barcode, sku, category, unit, price, cost, stock, min', imported: '{c} added, {u} updated', receive: 'Receive stock', count: 'Stock count', labels: 'Print labels', supplier: 'Supplier', ref: 'Invoice no.', qty: 'Qty', addLine: '+ Line', moves: 'Stock history', mv_sale: 'Sale', mv_purchase: 'Purchase', mv_adjust: 'Adjustment', mv_return: 'Return', mv_online: 'Online', countHint: 'Type the real quantity on the shelf; the difference is recorded as an adjustment.', margin: 'Margin', exportCsv: 'Export CSV', copies: 'Copies', print: 'Print', lowBadge: 'Low', outBadge: 'Out',
      day: 'Day', count2: 'Sales', cashTotal: 'Cash in drawer', refund: 'Return', refunded: 'Returned', refundQ: 'Return the whole sale and put the items back in stock?', reprint: 'Reprint', items: 'Items', time: 'Time', method: 'Payment', noSales: 'No sales on this day.',
      today: 'Today', month: 'This month', revenue: 'Sales', profit: 'Profit', avgTicket: 'Average sale', invoices: 'sales', last30: 'Sales, last 30 days', top: 'Best sellers', byCat: 'By category', lowList: 'To reorder', stockValue: 'Stock value at cost', retail: 'at retail', outN: 'sold out', from: 'From', to: 'To', byHour: 'Sales by hour', byMethod: 'Payment methods', refunds: 'Returns',
      general: 'General', phone: 'Phone', address: 'Address', currency: 'Currency', tz: 'Time zone', taxRate: 'Tax %', taxIncluded: 'Prices include tax', allowNegative: 'Allow selling with zero stock', footer: 'Receipt footer', categories: 'Categories (one per line)', units: 'Units (one per line)', staffPin: 'Cashier PIN (empty = off)', staffHint: 'Cashiers can sell, receive stock and count. They cannot see costs or reports, or make returns.', integrations: 'Connections', webhook: 'Send every sale to (for example Raseed’s order link)', hook: 'Dukkan or Wakeel orders reduce stock: paste this in their webhook setting', copy: 'Copy', copied: 'Copied ✓', pwTitle: 'Change password', current: 'Current', next: 'New', changePw: 'Change',
    },
  };
  const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
  const saveCatalogDeferred = (list) => {
    const run = () => set('dk_catalog', JSON.stringify(list));
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 1500 });
    else setTimeout(run, 0);
  };
  let lang = window.DK_I18N?.getLang?.() || (get('dk_lang') === 'en' ? 'en' : 'ar');
  const t = (k) => (STR[lang]?.[k] ?? window.DK_I18N?.t?.(k) ?? k);
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const app = $('#app');
  let session = null, B = null, catalog = [];

  async function api(p, opts = {}) {
    let res;
    const headers = { ...(opts.raw ? {} : opts.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(opts.headers || {}) };
    try { const dt = localStorage.getItem('dukkan_rep_device_token'); if (dt) headers['x-rep-device-token'] = dt; } catch { /* ignore */ }
    try {
      res = await fetch(p, { method: opts.method || 'GET', headers, body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined), signal: opts.signal });
    } catch (e) { if (e && e.name === 'AbortError') throw e; throw Object.assign(new Error('مفيش اتصال بالسيرفر'), { offline: true }); }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && p !== '/api/login' && p !== '/api/password' && p !== '/api/rep/pair/claim') {
      if (data.code === 'device_revoked') { try { localStorage.removeItem('dukkan_rep_device_token'); } catch { /* ignore */ } }
      boot(); throw Object.assign(new Error(data.error || 'يلزم تسجيل الدخول'), { data, status: 401 });
    }
    if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { data, status: res.status });
    return data;
  }

  let toastTimer = null;
  const toast = (m) => { const el = $('#toast'); if (!el) return; el.textContent = m; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600); };
  const skeleton = (rows = 4) => `<div class="page skel-wrap" aria-busy="true" aria-label="جاري التحميل"><div class="skel skel-lg"></div>${Array.from({ length: rows }, () => '<div class="skel"></div>').join('')}</div>`;
  window.addEventListener('unhandledrejection', (ev) => {
    if (ev?.reason?.name === 'AbortError') return;
    const msg = ev?.reason?.message;
    if (msg && !/ResizeObserver/i.test(msg)) toast(msg);
  });
  window.addEventListener('error', (ev) => {
    const msg = ev?.message || '';
    if (msg && !/ResizeObserver|Script error/i.test(msg)) toast('حدث خطأ غير متوقع، حاول إعادة المحاولة');
  });
  const loc = () => (lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');
  const num = (n) => Number(n || 0).toLocaleString(loc(), { maximumFractionDigits: 2 });
  const money = (n) => `${num(n)} <span class="small muted">${esc(B?.currency || '')}</span>`;
  const owner = () => B?.role === 'owner';
  const can = (perm) => owner() || (B?.perms || []).includes(perm);
  const waLink = (phone, text) => { let d = String(phone || '').replace(/\D/g, ''); if (d.startsWith('00')) d = d.slice(2); else if (d.startsWith('0')) d = '20' + d.slice(1); return d ? `https://wa.me/${d}${text ? '?text=' + encodeURIComponent(text) : ''}` : ''; };
  function beep(ok) { try { const c = new (window.AudioContext || window.webkitAudioContext)(); const o = c.createOscillator(); o.frequency.value = ok ? 1200 : 300; o.connect(c.destination); o.start(); o.stop(c.currentTime + 0.08); } catch { /* no audio */ } }

  function dialog(html, wide) {
    const d = document.createElement('dialog');
    d.innerHTML = html;
    d.style.cssText = `border:1px solid var(--line);border-radius:16px;background:var(--surface);color:var(--ink);width:min(94vw,${wide ? 900 : 560}px)`;
    document.body.appendChild(d);
    d.showModal();
    d.addEventListener('close', () => d.remove());
    $$('[data-close]', d).forEach((b) => (b.onclick = () => d.close()));
    return d;
  }

  function confirmDialog(message, opts = {}) {
    const o = typeof message === 'object' && message ? message : { message, ...opts };
    const title = o.title || (o.danger ? 'تأكيد الإجراء' : 'تأكيد');
    const okText = o.okText || 'تأكيد';
    const cancelText = o.cancelText || 'إلغاء';
    const btnCls = o.danger ? 'btn danger' : 'btn primary';
    const prev = document.activeElement;
    return new Promise((resolve) => {
      let settled = false;
      const done = (v) => { if (settled) return; settled = true; resolve(v); if (prev && prev.focus) try { prev.focus(); } catch { /* ignore */ } };
      const d = dialog(`<form class="stack" id="cfForm" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><h2 style="margin:0">${esc(title)}</h2><p class="small" style="margin:0;white-space:pre-line;line-height:1.6">${esc(o.message || '')}</p><div class="row" style="margin-top:8px"><button class="${btnCls}" type="submit" id="cfOk">${esc(okText)}</button><span class="spacer"></span><button class="btn" type="button" id="cfNo">${esc(cancelText)}</button></div></form>`);
      d.addEventListener('close', () => done(false));
      $('#cfNo', d).onclick = () => { d.close(); done(false); };
      $('#cfForm', d).onsubmit = (e) => { e.preventDefault(); $('#cfOk', d).disabled = true; d.close(); done(true); };
      setTimeout(() => { try { $('#cfOk', d).focus(); } catch { /* ignore */ } }, 10);
    });
  }

  function promptDialog(message, defaultValue = '', opts = {}) {
    const o = typeof message === 'object' && message ? message : { message, defaultValue, ...opts };
    const title = o.title || 'إدخال قيمة';
    const okText = o.okText || 'موافق';
    const cancelText = o.cancelText || 'إلغاء';
    const type = o.type || 'text';
    const prev = document.activeElement;
    return new Promise((resolve) => {
      let settled = false;
      const done = (v) => { if (settled) return; settled = true; resolve(v); if (prev && prev.focus) try { prev.focus(); } catch { /* ignore */ } };
      const d = dialog(`<form class="stack" id="prForm" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><h2 style="margin:0">${esc(title)}</h2>${o.message ? `<label class="field" for="prIn">${esc(o.message)}</label>` : ''}<input id="prIn" type="${esc(type)}" ${o.inputMode ? `inputmode="${esc(o.inputMode)}"` : ''} ${o.min !== undefined ? `min="${esc(o.min)}"` : ''} ${o.step !== undefined ? `step="${esc(o.step)}"` : ''} ${o.required ? 'required' : ''} placeholder="${esc(o.placeholder || '')}" value="${esc(o.defaultValue ?? '')}" autocomplete="off"><div class="err" id="prErr"></div><div class="row" style="margin-top:8px"><button class="btn primary" type="submit" id="prOk">${esc(okText)}</button><span class="spacer"></span><button class="btn" type="button" id="prNo">${esc(cancelText)}</button></div></form>`);
      d.addEventListener('close', () => done(null));
      $('#prNo', d).onclick = () => { d.close(); done(null); };
      $('#prForm', d).onsubmit = (e) => {
        e.preventDefault();
        const val = $('#prIn', d).value;
        if (o.required && !val.trim()) { $('#prErr', d).textContent = 'هذا الحقل مطلوب'; return; }
        $('#prOk', d).disabled = true;
        d.close();
        done(val);
      };
      setTimeout(() => { try { const el = $('#prIn', d); el.focus(); el.select?.(); } catch { /* ignore */ } }, 10);
    });
  }

  // ---------- offline sales queue ----------
  const roundHalfUp = (n) => {
    const v = Number(n) || 0;
    return v >= 0 ? Math.floor(v + 0.5 + 1e-12) : -Math.floor(-v + 0.5 + 1e-12);
  };
  const toMinor = (n) => roundHalfUp((Number(n) || 0) * 100);
  const fromMinor = (m) => roundHalfUp(m) / 100;
  const round2 = (n) => fromMinor(toMinor(n));

  function localQuote(cartLines = [], discountVal = 0) {
    const subM = cartLines.reduce((x, l) => x + toMinor((Number(l.qty) || 0) * (Number(l.price) || 0)), 0);
    const dM = Math.min(subM, Math.max(0, toMinor(discountVal)));
    const r = Number(B?.taxRate || 0) / 100;
    const netM = subM - dM;
    const taxM = r ? (B.taxIncluded ? netM - roundHalfUp(netM / (1 + r)) : roundHalfUp(netM * r)) : 0;
    return {
      subtotal: fromMinor(subM),
      discount: fromMinor(dM),
      tax: fromMinor(taxM),
      total: fromMinor(r && !B.taxIncluded ? netM + taxM : netM),
    };
  }

  const readQ = () => { try { return JSON.parse(get('dk_queue') || '[]'); } catch { return []; } };
  const writeQ = (q) => { set('dk_queue', JSON.stringify(q)); drawSyncBar(); };
  let syncing = false;

  async function syncQueue() {
    if (syncing || !session?.authed) return;
    syncing = true;
    try {
      for (const it of readQ().filter((x) => !x.error)) {
        try {
          await api('/api/sales', { method: 'POST', body: { ...it.body, clientId: it.clientId } });
          writeQ(readQ().filter((x) => x.clientId !== it.clientId));
        } catch (e) {
          if (e.offline) break;
          writeQ(readQ().map((x) => (x.clientId === it.clientId ? { ...x, error: e.message } : x)));
        }
      }
    } finally { syncing = false; }
  }

  function drawSyncBar() {
    $('.syncbar')?.remove();
    const q = readQ();
    if (!q.length && navigator.onLine) return;
    const bad = q.filter((x) => x.error).length;
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'syncbar' + (bad ? ' bad' : '');
    el.textContent = !navigator.onLine ? `أوفلاين${q.length ? ` · ${q.length} فاتورة مستنية` : ''}` : bad ? `${bad} فاتورة محتاجة مراجعة` : `بنرفع ${q.length} فاتورة...`;
    el.onclick = () => {
      const d = dialog(`<div class="stack"><h2 style="margin:0">فواتير مستنية الرفع</h2>${q.length ? q.map((x) => `<div class="card"><b>${num(x.total)} ${esc(B?.currency || '')}</b> · ${new Date(x.at).toLocaleString(loc())}<div class="small muted">${x.items.map((i) => esc(i)).join('، ')}</div>${x.error ? `<div class="err">${esc(x.error)}</div>` : '<div class="small muted">مستنية الاتصال</div>'}<div class="row" style="margin-top:6px"><button class="btn sm" data-retry="${x.clientId}" type="button">إعادة المحاولة</button><button class="btn sm danger" data-drop="${x.clientId}" type="button">حذف</button></div></div>`).join('') : '<p class="muted">مفيش حاجة مستنية ✓</p>'}<button class="btn" data-close type="button">إغلاق</button></div>`);
      $$('[data-retry]', d).forEach((b) => (b.onclick = () => { writeQ(readQ().map((x) => (x.clientId === b.dataset.retry ? { ...x, error: '' } : x))); d.close(); syncQueue(); }));
      $$('[data-drop]', d).forEach((b) => (b.onclick = async () => { if (await confirmDialog('تحذف الفاتورة دي نهائيًا؟ لن تتسجل.', { danger: true, okText: 'حذف' })) { writeQ(readQ().filter((x) => x.clientId !== b.dataset.drop)); d.close(); } }));
    };
    document.body.appendChild(el);
  }
  window.addEventListener('online', () => { drawSyncBar(); syncQueue(); });
  window.addEventListener('offline', drawSyncBar);
  setInterval(() => { if (readQ().length && navigator.onLine) syncQueue(); }, 20000);

  // ---------- new-order watcher ----------
  let orderTimer = null, lastNew = null;
  function orderBeep() { try { const c = new (window.AudioContext || window.webkitAudioContext)(); const o = c.createOscillator(), g = c.createGain(); o.connect(g); g.connect(c.destination); o.frequency.value = 880; g.gain.value = 0.15; o.start(); setTimeout(() => { o.stop(); c.close(); }, 350); } catch { /* ignore */ } }
  function setBadge(n) {
    $$('a[href="#orders"]').forEach((a) => { let b = a.querySelector('.nbadge'); if (n && !b) { b = document.createElement('b'); b.className = 'nbadge'; a.appendChild(b); } if (b) { b.textContent = n; b.hidden = !n; } });
    document.title = (n ? `(${n}) ` : '') + document.title.replace(/^\(\d+\) /, '');
  }
  window.DK_ordersBadge = () => { lastNew = null; pollOrders(true); };
  async function pollOrders(quiet) {
    try {
      if (!session?.authed || !can('sell')) return;
      const s = await api('/api/orders/summary');
      const n = s.new || 0;
      setBadge(n);
      if (!quiet && lastNew !== null && n > lastNew) { orderBeep(); toast(`وصل طلب جديد (${n})`); if (page() === 'orders') route(); }
      lastNew = n;
    } catch { /* ignore */ }
  }
  function startOrderWatch() { clearInterval(orderTimer); lastNew = null; if (!can('sell')) return; pollOrders(true); orderTimer = setInterval(() => pollOrders(false), 15000); }

  async function boot() {
    lang = window.DK_I18N?.getLang?.() || lang;
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    try {
      session = await api('/api/session').catch((e) => (e.offline && get('dk_basics') ? { authed: true, offline: true } : { _err: e.message || 'تعذر الاتصال بالخادم' }));
      if (session._err) {
        app.innerHTML = `<div class="auth"><div class="card"><h1>تعذر تحميل Dukkan ERP</h1><p class="muted small">${esc(session._err)}</p><div class="row"><button class="btn primary" id="retryBoot" type="button">إعادة المحاولة</button></div></div></div>`;
        $('#retryBoot').onclick = boot;
        return;
      }
      if (session.needsSetup) return auth(true);
      if (!session.authed) return auth(false);
      if (session.offline) { B = JSON.parse(get('dk_basics')); toast('شغال أوفلاين'); } else { B = await api('/api/basics'); set('dk_basics', JSON.stringify(B)); }
      shell(); route(); syncQueue(); drawSyncBar(); startOrderWatch();
      $('.licbar')?.remove();
      if (owner()) api('/api/license').then(({ license: l }) => {
        const msg = l.status === 'expired' ? 'انتهى الترخيص: البيع واقف. فعّل نسخة من «النسخ الاحتياطي والترخيص».' : l.status === 'trial' && l.daysLeft <= 7 ? `فترة التجربة هتخلص بعد ${l.daysLeft} يوم.` : l.status === 'active' && l.daysLeft != null && l.daysLeft <= 7 ? `الترخيص هيخلص بعد ${l.daysLeft} يوم.` : '';
        if (msg) document.body.insertAdjacentHTML('afterbegin', `<a class="licbar" href="#system">${msg} اضغط للتفعيل</a>`);
      }).catch(() => {});
    } catch (e) {
      app.innerHTML = `<div class="auth"><div class="card"><h1>حدث خطأ أثناء تشغيل الواجهة</h1><p class="muted small">${esc(e?.message || 'خطأ غير معروف')}</p><button class="btn primary" id="retryBoot" type="button">إعادة المحاولة</button></div></div>`;
      $('#retryBoot').onclick = boot;
    }
  }

  function auth(setup) {
    const linkToken = new URLSearchParams(location.hash.slice(1)).get('setup') || '';
    app.innerHTML = `<div class="auth"><form class="card" id="f"><div class="row"><div class="brand" dir="ltr"><img src="/favicon.svg" alt="Dukkan ERP" style="width:32px;height:32px;border-radius:9px;display:block"><span style="font-weight:800;letter-spacing:0.05em">DUKKAN <span class="mono" style="color:var(--accent);font-weight:700">ERP</span></span></div><span class="spacer"></span><button class="btn sm" id="authLangBtn" type="button">${esc(lang === 'ar' ? 'EN' : 'عربي')}</button></div>
      <h1>${setup ? t('setupTitle') : t('loginTitle')}</h1>${setup ? `<p class="muted small">${t('setupLead')}</p><div class="row" style="flex-wrap:wrap;gap:8px"><button class="btn sm soft" type="button" id="quickDemoFill">تعبئة سريعة: سوبر ماركت تجريبي</button><a class="btn sm" href="/store">المتجر العام</a><a class="btn sm" href="/track">تتبع طلب</a></div><label class="field" for="b">${t('biz')}<input type="text" id="b" required placeholder="مثال: أسواق النور"></label>
      <label class="field">نوع النشاط<select id="businessType"><option value="general">محل تجاري عام</option><option value="pharmacy">صيدلية</option><option value="clothing">ملابس وأحذية</option><option value="electronics">موبايلات وإلكترونيات</option><option value="hardware">أدوات ومواد بناء</option><option value="bookshop">مكتبة وهدايا</option><option value="auto_parts">قطع غيار سيارات</option><option value="spice_shop">عطارة وأوزان</option><option value="mini_market">ميني ماركت</option><option value="supermarket">سوبر ماركت</option><option value="hypermarket">هايبر ماركت</option><option value="wholesale">تجارة جملة وتوزيع</option><option value="retail_wholesale">جملة وقطاعي</option><option value="restaurant">مطعم</option><option value="cafe">كافيه</option></select></label>
      <label class="field">حجم المحل<select id="businessSize"><option value="single_small">صغير</option><option value="single_medium">متوسط</option><option value="single_large" selected>كبير — محل واحد</option></select></label>
      <label class="field">بدء سريع ببيانات تجريبية واقعية (اختياري)<select id="demoProfile"><option value="">بدون بيانات تجريبية (ابدأ فارغًا)</option><option value="supermarket">سوبر ماركت (أصناف + عروض + باقات + عملاء)</option><option value="restaurant">مطعم وكافيه (طاولات + وجبات + طلبات)</option><option value="spice_shop">عطارة وأوزان (بهارات + مكسرات بالوزن)</option><option value="retail_electronics">ملابس وإلكترونيات (باركود + أوامر شراء)</option></select></label>
      <div class="field"><span>طرق البيع المستخدمة</span><div class="modes"><label class="chip-check"><input type="checkbox" name="salesMode" value="piece" checked><span>بالقطعة</span></label><label class="chip-check"><input type="checkbox" name="salesMode" value="weight" checked><span>بالوزن / الكيلو</span></label><label class="chip-check"><input type="checkbox" name="salesMode" value="wholesale" checked><span>جملة</span></label><label class="chip-check"><input type="checkbox" name="salesMode" value="retail" checked><span>قطاعي</span></label><label class="chip-check"><input type="checkbox" name="salesMode" value="dine_in"><span>داخل المطعم</span></label><label class="chip-check"><input type="checkbox" name="salesMode" value="takeaway"><span>تيك أواي</span></label><label class="chip-check"><input type="checkbox" name="salesMode" value="delivery"><span>توصيل</span></label></div></div>` : ''}
      ${!setup ? `<label class="field" for="un">${lang === 'ar' ? 'اسم المستخدم' : 'Username'}<input type="text" id="un" autocomplete="username" maxlength="40" required placeholder="${lang === 'ar' ? 'owner أو المالك أو اسم الموظف' : 'owner, staff, or employee name'}"></label>` : ''}
      <label class="field" for="pw">${t('password')} ${setup ? `<span class="hint">${t('pwHint')}</span>` : ''}<input type="password" id="pw" autocomplete="${setup ? 'new-password' : 'current-password'}" required></label>
      ${!setup ? `<p class="small muted" style="margin:0">${t('loginHint')}</p>` : ''}
      ${setup && session.setupTokenRequired && !linkToken ? `<label class="field" for="st">Setup token<input type="password" id="st" class="ltr"></label>` : setup && session.setupLocalOnly ? `<p class="small muted" style="margin:0">${lang === 'ar' ? 'لحماية الإعداد الأول: لا يعمل التجهيز عن بُعد إلا بعد ضبط SETUP_TOKEN على الخادم، أو من localhost فقط.' : 'For safety, remote setup requires SETUP_TOKEN on the server; otherwise use localhost.'}</p>` : ''}
      <div class="err" id="err"></div><div class="row"><button class="btn primary" style="flex:1" type="submit">${setup ? t('start') : t('login')}</button></div>
      <div class="row small muted" style="justify-content:center;gap:14px;padding-top:6px;border-top:1px solid var(--line)"><a href="/store">المتجر الإلكتروني</a><a href="/track">تتبع الطلب</a></div></form></div>`;
    const authLangBtn = $('#authLangBtn');
    if (authLangBtn) authLangBtn.onclick = () => { lang = window.DK_I18N ? window.DK_I18N.toggleLang() : (lang === 'ar' ? 'en' : 'ar'); set('dk_lang', lang); document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; auth(setup); };
    const qdf = $('#quickDemoFill');
    if (qdf) qdf.onclick = () => { $('#b').value = 'سوبر ماركت النور'; $('#businessType').value = 'supermarket'; $('#demoProfile').value = 'supermarket'; $('#pw').focus(); toast('تم اختيار بيانات السوبر ماركت — اكتب كلمة سر من 8 حروف واضغط ابدأ'); };
    $('#f').onsubmit = async (e) => {
      e.preventDefault();
      try {
        if (setup) await api('/api/setup', { method: 'POST', body: { businessName: $('#b').value, businessType: $('#businessType').value, businessSize: $('#businessSize').value, demoProfile: $('#demoProfile')?.value || '', salesModes: $$('input[name="salesMode"]:checked').map((x) => x.value), password: $('#pw').value, lang, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, setupToken: linkToken || $('#st')?.value } });
        if (linkToken) history.replaceState(null, '', location.pathname);
        else if (!setup) {
          const username = $('#un')?.value.trim() || '';
          if (!username) { $('#err').textContent = lang === 'ar' ? 'أدخل اسم المستخدم أولًا.' : 'Username is required.'; return; }
          await api('/api/login', { method: 'POST', body: { username, password: $('#pw').value } });
        }
        location.hash = ''; boot();
      } catch (err) { $('#err').textContent = err.message; }
    };
  }

  const ICONS = {
    home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>', cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.6 12.4a1 1 0 001 .8h9.3a1 1 0 001-.8L21 7H6"/>',
    receipt: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 7h6M9 11h6M9 15h4"/>', box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
    truck: '<path d="M2 6h11v10H2zM13 9h5l3 3v4h-8z"/><circle cx="6.5" cy="18" r="1.8"/><circle cx="17.5" cy="18" r="1.8"/>', warehouse: '<path d="M3 21V9l9-6 9 6v12"/><path d="M8 21v-7h8v7M8 17h8"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.5-3.6 3.2-5.5 6.5-5.5s6 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 010 7M18 14.8c2 .6 3.2 2.3 3.5 5.2"/>', factory: '<path d="M3 21V10l6 4V10l6 4V6h6v15z"/>',
    wallet: '<path d="M3 7a2 2 0 012-2h13v4"/><path d="M3 7v11a2 2 0 002 2h16V9H5a2 2 0 01-2-2z"/><circle cx="16.5" cy="14.5" r="1.2"/>', book: '<path d="M4 4h12a3 3 0 013 3v13H7a3 3 0 01-3-3z"/><path d="M4 17a3 3 0 013-3h12M9 8h6"/>',
    chart: '<path d="M4 20V4M4 20h16"/><path d="M8 16v-5M13 16V8M18 16v-9"/>', shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>', chef: '<path d="M7 14a4 4 0 01-1-7.7A5 5 0 0116 5a4 4 0 011 8.3V20H7z"/><path d="M7 17h10"/>',
    more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>', plus: '<path d="M12 5v14M5 12h14"/>', logout: '<path d="M9 4H5a2 2 0 00-2 2v12a2 2 0 002 2h4M16 17l5-5-5-5M21 12H9"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z"/>', chat: '<path d="M4 5h16v11H9l-5 4z"/>', print: '<path d="M6 9V3h12v6M6 18H4v-7h16v7h-2M7 14h10v7H7z"/>',
  };
  const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;
  const NAV = [
    { g: '', items: [['home', 'الرئيسية', 'home'], ['owner', 'لوحة المالك', 'shield']] },
    { g: 'البيع والنمو', items: [['pos', 'الكاشير', 'cart'], ['growth', 'نمو المبيعات وCRM', 'chart'], ['reps', 'المناديب والعهدة', 'truck'], ['rep', 'واجهة المندوب', 'phone'], ['orders', 'الطلبات', 'phone'], ['dispatch', 'مناطق التوصيل والطيارين', 'truck'], ['sales', 'فواتير المبيعات', 'receipt'], ['promotions', 'العروض والكوبونات', 'box'], ['flyer', 'بوستر العروض وQR', 'print'], ['campaigns', 'حملات واتساب والتقييمات', 'chat'], ['customers', 'العملاء والولاء', 'users'], ['quotes', 'عروض الأسعار', 'receipt'], ['deals', 'فرص البيع', 'chart']] },
    { g: 'المطعم والكافيه', items: [['floor', 'صالة الطاولات', 'chef'], ['kitchen', 'شاشة المطبخ', 'chef']] },
    { g: 'المخزون والمشتريات', items: [['products', 'المنتجات', 'box'], ['expiry', 'منبّه الصلاحية والتصفية', 'shield'], ['po', 'أوامر الشراء والمقارنة', 'truck'], ['purchases', 'فواتير الشراء', 'truck'], ['suppliers', 'الموردون', 'factory'], ['warehouses', 'المخازن والتحويلات', 'warehouse']] },
    { g: 'المالية والتقارير', items: [['command', 'مركز القرار الذكي', 'chart'], ['expenses', 'المصروفات', 'wallet'], ['accounting', 'الحسابات والمالية', 'book'], ['taxpack', 'الحزمة الضريبية والمحاسبية', 'book'], ['eta', 'الفاتورة الإلكترونية ETA', 'receipt'], ['report', 'تحليل المبيعات', 'chart'], ['profit', 'تقارير الأرباح', 'chart'], ['audit', 'الورديات والمراجعة', 'shield']] },
    { g: 'الذكاء والسحابة', items: [['assistant', 'المساعد الذكي', 'chat'], ['notify', 'التنبيهات والواتساب', 'phone'], ['cloud', 'السحابة والتجربة السريعة', 'shield']] },
    { g: 'النظام', items: [['launch', 'تجهيز المحل', 'shield'], ['receipts', 'مصمم الفواتير والإيصالات', 'print'], ['hardware', 'اختبار الطابعات والميزان', 'gear'], ['settings', 'الإعدادات', 'gear'], ['team', 'الموظفون والصلاحيات', 'users'], ['system', 'النسخ الاحتياطي والترخيص', 'shield'], ['help', 'المساعدة', 'chat'], ['restaurant', 'المطعم والكافيه', 'chef']] },
  ];
  const PRIMARY_OWNER_PAGES = ['home', 'pos', 'growth', 'sales', 'products', 'customers', 'purchases', 'expenses', 'accounting', 'audit', 'settings', 'team', 'system', 'help'];
  const PAGE_PERMS = { pos: ['sell'], growth: ['crm', 'customers', 'sell'], reps: ['reps'], rep: ['rep_sell'], orders: ['sell'], dispatch: ['sell'], sales: ['sell', 'reports', 'refund'], promotions: ['sell'], flyer: ['sell', 'products'], po: ['purchases'], campaigns: ['crm'], cloud: ['audit'], products: ['sell', 'products', 'stock', 'cost'], expiry: ['stock', 'products'], purchases: ['purchases'], warehouses: ['warehouses'], customers: ['sell', 'customers', 'collect'], suppliers: ['purchases'], expenses: ['expenses'], accounting: ['accounting'], command: ['reports', 'accounting'], taxpack: ['accounting'], eta: ['accounting'], receipts: ['sell'], hardware: ['sell', 'stock'], report: ['reports', 'cost'], profit: ['cost'], deals: ['crm'], quotes: ['crm'], audit: ['audit'], floor: ['restaurant'], kitchen: ['kitchen', 'restaurant'] };
  const RESTAURANT_ONLY = ['restaurant', 'floor', 'kitchen'];
  const isFoodBusiness = () => ['restaurant', 'cafe'].includes(B?.businessType);
  const pages = () => {
    const all = NAV.flatMap((s) => s.items.map((i) => i[0]));
    if (!owner()) return all.filter((p) => (p === 'home' || p === 'help' || (PAGE_PERMS[p] || []).some((x) => can(x))) && (!RESTAURANT_ONLY.includes(p) || isFoodBusiness()));
    return all.filter((p) => !RESTAURANT_ONLY.includes(p) || isFoodBusiness());
  };
  const label = (p) => NAV.flatMap((s) => s.items).find((i) => i[0] === p);
  const defaultPage = () => (owner() ? 'home' : can('rep_sell') ? 'rep' : can('sell') ? 'pos' : 'home');
  const hashParts = () => { const [h, q] = location.hash.slice(1).split('?'); return [decodeURIComponent(h || ''), new URLSearchParams(q || '')]; };

  const navLabel = (item) => window.DK_I18N?.t?.('nav_' + item[0], item[1]) || item[1];
  const grpKey = { 'البيع والنمو': 'sales', 'المطعم والكافيه': 'food', 'المخزون والمشتريات': 'inv', 'المالية والتقارير': 'fin', 'الذكاء والسحابة': 'ai', 'النظام': 'sys' };
  const grpLabel = (g) => (g ? (window.DK_I18N?.t?.('navGrp_' + (grpKey[g] || ''), g) || g) : '');
  const tr = (k, fb) => window.DK_I18N?.t?.(k, fb) || fb;

  function shell() {
    const savedTheme = get('dk_theme');
    if (savedTheme === 'dark' || savedTheme === 'light') document.documentElement.setAttribute('data-theme', savedTheme);
    const nav = NAV.map((s) => {
      const items = s.items.filter((i) => pages().includes(i[0]) && (!owner() || PRIMARY_OWNER_PAGES.includes(i[0])));
      return items.length ? `${s.g ? `<div class="grp">${esc(grpLabel(s.g))}</div>` : ''}${items.map((i) => `<a class="nav" href="#${i[0]}" data-page="${i[0]}" title="${esc(navLabel(i))}">${icon(i[2])}<span>${esc(navLabel(i))}</span></a>`).join('')}` : '';
    }).join('');
    const tabs = (owner() ? (isFoodBusiness() ? ['home', 'floor', 'kitchen', 'pos'] : ['home', 'pos', 'orders', 'products']) : ['home', 'floor', 'kitchen', 'pos', 'orders', 'sales', 'products', 'customers', 'purchases', 'expenses', 'accounting'].filter((x) => pages().includes(x)).slice(0, 4)).map((p) => { const l = label(p); const txt = navLabel(l); return `<a class="nav" href="#${p}" data-page="${p}">${icon(l[2])}<span>${esc(txt.replace(' والولاء', '').replace('فواتير ', ''))}</span></a>`; }).join('');
    app.innerHTML = `<div class="shell" id="shell"><nav class="rail" aria-label="${esc(tr('erpAllPages', 'القائمة الرئيسية'))}"><div class="brand-row"><a class="brand" href="#home" dir="ltr" aria-label="Dukkan ERP"><img class="brand-mark" src="/favicon.svg" alt="" style="width:30px;height:30px;border-radius:8px;background:none;padding:0;display:block;flex-shrink:0"><span style="font-weight:800;letter-spacing:0.05em;font-size:.98rem">DUKKAN <span class="mono" style="color:var(--accent-strong);font-weight:700;font-size:.82rem">ERP</span></span></a><button class="icon-btn" id="collapse-btn" type="button" title="${esc(tr('erpCollapse', 'طي القائمة'))}" aria-label="${esc(tr('erpCollapse', 'طي القائمة'))}">☰</button></div>${nav}
      <div class="rail-foot">
        <div class="rail-ext">${owner() ? `${B.saasAdminAvailable ? `<a href="/admin" target="_blank" rel="noopener">${esc(tr('erpAdmin', 'إدارة المنصة'))}</a>` : ''}<a href="/handover-kit" target="_blank" rel="noopener">${esc(tr('erpHandover', 'العقد والتسليم'))}</a><a href="/guide" target="_blank" rel="noopener">${esc(tr('erpGuide', 'دليل التثبيت'))}</a><a href="/inbox" target="_blank" rel="noopener">${esc(tr('erpInbox', 'واتساب'))}</a>` : ''}<a href="/store" target="_blank" rel="noopener">${esc(tr('erpStorefront', 'المتجر العام'))}</a></div>
        <div class="rail-user">${esc(B.businessName || '')} · ${owner() ? esc(tr('erpOwner', 'المالك')) : esc(B.me || tr('erpStaff', 'موظف'))}</div>
        <button class="nav" id="lo" type="button">${icon('logout')}<span>${esc(tr('erpSignOut', 'تسجيل الخروج'))}</span></button>
      </div></nav>
      <div class="main-wrap">
        <header class="desk-bar">
          <button class="cmd-trigger" id="gs2" type="button"><span>${esc(tr('erpSearchPh', 'بحث سريع عن منتج، عميل، فاتورة أو صفحة...'))}</span><span class="spacer"></span><span class="kbd">Ctrl+K</span></button>
          <span class="spacer"></span>
          <a class="btn sm soft" href="#pos">${icon('cart')} ${esc(tr('erpQuickSale', 'بيع سريع'))}</a>
          <button class="btn sm" id="lang-btn" type="button" title="${esc(tr('langToggleTitle', 'Switch language'))}">${esc(tr('langToggle', 'EN'))}</button>
          <button class="icon-btn" id="theme-btn" type="button" title="${esc(tr('erpTheme', 'تبديل المظهر'))}" aria-label="${esc(tr('erpTheme', 'تبديل المظهر'))}">◐</button>
        </header>
        <header class="topbar"><div class="brand" dir="ltr" aria-label="Dukkan ERP"><img class="brand-mark" src="/favicon.svg" alt="" style="width:28px;height:28px;border-radius:8px;background:none;padding:0;display:block;flex-shrink:0"></div><h1 id="ptitle" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></h1><button class="btn sm" id="lang-btn2" type="button" aria-label="${esc(tr('langToggleTitle', 'Switch language'))}">${esc(tr('langToggle', 'EN'))}</button><button class="icon-btn" id="theme-btn2" type="button" aria-label="${esc(tr('erpTheme', 'المظهر'))}">◐</button><button class="icon-btn" id="gs" type="button" aria-label="${esc(tr('search', 'بحث'))} (Ctrl+K)">⌘</button></header>
        <main class="main" id="main"></main>
      </div>
      <nav class="tabbar" aria-label="Quick navigation">${tabs}<button class="nav" id="moreb" type="button">${icon('more')}<span>${esc(tr('erpMore', 'المزيد'))}</span></button></nav></div>`;
    $('#lo').onclick = logout;
    $('#gs').onclick = $('#gs2').onclick = () => window.DKP?.search?.();
    const toggleTheme = () => { const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'; document.documentElement.setAttribute('data-theme', next); set('dk_theme', next); };
    const toggleLang = () => { lang = window.DK_I18N ? window.DK_I18N.toggleLang() : (lang === 'ar' ? 'en' : 'ar'); set('dk_lang', lang); document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; shell(); route(); };
    $('#lang-btn').onclick = $('#lang-btn2').onclick = toggleLang;
    $('#theme-btn').onclick = $('#theme-btn2').onclick = toggleTheme;
    $('#collapse-btn').onclick = () => { $('#shell').classList.toggle('collapsed'); };
    $('.brand-mark', app).closest('a')?.addEventListener('click', (e) => { if ($('#shell').classList.contains('collapsed')) { e.preventDefault(); $('#shell').classList.remove('collapsed'); } });
    $('#moreb').onclick = () => {
      const d = dialog(`<div class="stack"><div class="sheet-grip"></div><h2 style="margin:0">كل الصفحات</h2><div class="grid2 more-pages-grid">${pages().map((p) => { const l = label(p); return `<a class="btn sm" href="#${p}" data-close>${icon(l[2])} <span>${l[1]}</span></a>`; }).join('')}</div><div class="grid2">${owner() ? `${B.saasAdminAvailable ? '<a class="btn sm primary" href="/admin" target="_blank" rel="noopener">بوابة المنصة (/admin)</a>' : ''}<a class="btn sm soft" href="/handover-kit" target="_blank" rel="noopener">العقد والتسليم</a><a class="btn sm soft" href="/guide" target="_blank" rel="noopener">دليل التثبيت</a><a class="btn sm soft" href="/inbox" target="_blank" rel="noopener">صندوق واتساب</a><a class="btn sm soft" href="/landing" target="_blank" rel="noopener">صفحة الهبوط</a><a class="btn sm soft" href="/loyalty" target="_blank" rel="noopener">بوابة الولاء</a><a class="btn sm soft" href="/track" target="_blank" rel="noopener">تتبع الطلب</a>` : ''}<a class="btn sm soft" href="/store" target="_blank" rel="noopener">المتجر العام</a></div><button class="btn danger" id="lo3" type="button">${icon('logout')} تسجيل الخروج</button><button class="btn" data-close type="button">إغلاق</button></div>`);
      $('#lo3', d).onclick = () => { d.close(); logout(); };
    };
  }

  async function logout() { await api('/api/logout', { method: 'POST', body: {} }); location.hash = ''; boot(); }
  const page = () => { const h = hashParts()[0]; return pages().includes(h) ? h : defaultPage(); };

  function route() {
    window.DKP?._pos?.stopCam?.();
    const p = page();
    $$('.nav[data-page]').forEach((a) => a.setAttribute('aria-current', a.dataset.page === p ? 'page' : 'false'));
    const l = label(p); if ($('#ptitle')) $('#ptitle').textContent = l ? navLabel(l) : '';
    const pos = window.DKP?._pos || {};
    const core = window.DKP?._core || {};
    const legacy = {
      pos: pos.pPos,
      products: core.pProducts,
      sales: core.pSales,
      report: core.pReport,
      settings: core.pSettings,
      restaurant: core.pRestaurant,
    };
    const fn = legacy[p] || window.DKP?.[p];
    const main = $('#main');
    window.scrollTo(0, 0);
    Promise.resolve(fn ? fn(main) : (main.innerHTML = '<div class="page"><div class="card empty"><b>الصفحة غير متاحة</b></div></div>')).catch((err) => {
      main.innerHTML = `<div class="page"><div class="card empty"><b>حصلت مشكلة في تحميل الصفحة</b>${esc(err.message)}<br><button class="btn" id="retry" type="button" style="margin-top:10px">حاول تاني</button></div></div>`;
      $('#retry').onclick = route;
    });
  }
  window.addEventListener('hashchange', () => session?.authed && route());

  const printReceipt = (x, mode) => window.DKP?._pos?.printReceipt?.(x, mode);

  window.DK = {
    api, $, $$, esc, num, money, toast, skeleton, dialog, confirmDialog, promptDialog, t, loc, owner, can, icon, waLink,
    printReceipt, hashParts, route, boot, get, set, beep, localQuote, round2, readQ, writeQ, saveCatalogDeferred,
    get session() { return session; },
    get B() { return B; },
    set B(v) { B = v; },
    get catalog() { return catalog; },
    set catalog(v) { catalog = v; },
    go: (h) => { location.hash = h; },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else setTimeout(boot, 0);
})();
