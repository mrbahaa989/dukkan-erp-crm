/* دكان — pages: home, customers (CRM), suppliers. Finance pages live in pages-fin.js. */
(function () {
  'use strict';
  const DK = window.DK;
  const { api, $, $$, esc, num, toast, dialog, icon, waLink } = DK;
  const P = (window.DKP = window.DKP || {});
  const B = () => DK.B;
  const cur = () => esc(B()?.currency || '');
  const money = (n) => `${num(n)} <span class="small muted">${cur()}</span>`;
  const sdate = (iso) => (iso ? new Date(iso).toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  const sdt = (iso) => (iso ? new Date(iso).toLocaleString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
  const daysAgo = (iso) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 864e5) : null);
  const ago = (iso) => { const d = daysAgo(iso); return d == null ? 'لم يشترِ بعد' : d === 0 ? 'النهارده' : d === 1 ? 'امبارح' : `من ${d} يوم`; };
  const ymdFmt = new Intl.DateTimeFormat('en-CA');
  const ymd = (d = new Date()) => ymdFmt.format(d);
  const help = (title, items) => `<details class="help"><summary>${esc(title)}</summary><ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul></details>`;
  const empty = (title, text, action = '') => `<div class="card empty"><span class="empty-ico" aria-hidden="true">${icon('box')}</span><b>${esc(title)}</b>${text ? `<p class="small muted" style="margin:0;max-width:380px">${text}</p>` : ''}${action}</div>`;
  const SEG_CLASS = { VIP: 'warn', 'نشط': 'good', 'جديد': 'info', 'خامل': 'off', 'مديون': 'bad', 'عميل محتمل': 'info', 'بدون مشتريات': 'off' };
  const segPills = (segs) => (segs || []).map((s) => `<span class="pill ${SEG_CLASS[s] || ''}">${esc(s)}</span>`).join(' ');
  const KINDS = { call: ['📞', 'مكالمة'], visit: ['🏪', 'زيارة'], whatsapp: ['💬', 'واتساب'], note: ['📝', 'ملاحظة'], complaint: ['⚠️', 'شكوى'], offer: ['🎁', 'عرض'] };
  const LEDGER_KINDS = { opening: 'رصيد افتتاحي', debit: 'فاتورة', payment: 'دفعة', refund: 'مرتجع', return: 'مرتجع مشتريات', adjust: 'تسوية' };
  const printHtml = (html, mode = '') => { const el = $('#print'); el.className = mode || ''; el.dir = 'rtl'; el.innerHTML = html; window.print(); };
  P.util = { money, sdate, sdt, ymd, help, empty, printHtml, esc, num };
  const bodyErr = (e) => (e && e.message) || 'حصلت مشكلة';

  // ------------------------------------------------------------------ home
  let homeRange = 7;
  function buildSvgChart(series) {
    if (!series.length) return '<p class="muted small">لا توجد بيانات للعرض في هذه الفترة.</p>';
    const w = 720, h = 228, padL = 48, padR = 14, padT = 18, padB = 30;
    const iw = w - padL - padR, ih = h - padT - padB;
    const maxV = Math.max(10, ...series.map((d) => Math.max(d.total || 0, d.profit || 0)));
    const step = iw / Math.max(1, series.length);
    const barW = Math.max(7, Math.min(30, step * 0.56));
    const yOf = (v) => padT + ih - (Math.max(0, v) / maxV) * ih;
    const gridLines = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const y = padT + ih - t * ih;
      const val = Math.round(maxV * t);
      return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--line)" stroke-dasharray="${t === 0 ? '' : '3 4'}" /><text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="var(--muted)" font-size="10">${num(val)}</text>`;
    }).join('');
    const bars = series.map((d, i) => {
      const cx = padL + i * step + step / 2;
      const bh = Math.max(3, (Math.max(0, d.total || 0) / maxV) * ih);
      const isLast = i === series.length - 1;
      const lbl = series.length <= 10 || i % Math.ceil(series.length / 7) === 0 || isLast
        ? `<text x="${cx}" y="${h - 8}" text-anchor="middle" fill="${isLast ? 'var(--ink)' : 'var(--muted)'}" font-weight="${isLast ? '700' : '400'}" font-size="10">${esc(String(d.day || '').slice(5))}</text>` : '';
      return `<g class="ch-col" data-idx="${i}" style="cursor:pointer">
        <rect class="ch-bar" x="${cx - barW / 2}" y="${padT + ih - bh}" width="${barW}" height="${bh}" rx="5" fill="${isLast ? 'var(--accent)' : 'var(--accent-line)'}" opacity="${isLast ? '1' : '0.88'}" />
        <rect x="${cx - step / 2}" y="${padT}" width="${step}" height="${ih}" fill="transparent" />
        ${lbl}
      </g>`;
    }).join('');
    const hasProfit = series.some((d) => d.profit > 0);
    const linePts = series.map((d, i) => `${(padL + i * step + step / 2).toFixed(1)},${yOf(d.profit || 0).toFixed(1)}`).join(' ');
    const dots = hasProfit && series.length <= 16 ? series.map((d, i) => `<circle cx="${(padL + i * step + step / 2).toFixed(1)}" cy="${yOf(d.profit || 0).toFixed(1)}" r="3" fill="var(--surface)" stroke="var(--accent-strong)" stroke-width="2" />`).join('') : '';
    const profitLine = hasProfit ? `<polyline points="${linePts}" fill="none" stroke="var(--accent-strong)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />${dots}` : '';
    return `<div class="chart-wrap">
      <svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="رسم بياني للمبيعات والأرباح">
        ${gridLines}${bars}${profitLine}
      </svg>
      <div class="chart-tip" hidden></div>
    </div>`;
  }

  P.home = async function (main) {
    const owner = DK.owner();
    const hour = new Date().getHours();
    const hello = hour < 12 ? 'صباح الخير' : hour < 18 ? 'مساء الخير' : 'مساء النور';
    const dateStr = new Date().toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long' });
    const bt = B()?.businessType || 'general';
    if (!owner) {
      main.innerHTML = `<div class="page"><div class="page-head"><div><h1>${hello}</h1><p class="muted" style="margin:0">${dateStr}</p></div></div>
        <div class="quick"><a class="btn primary" href="#pos">${icon('cart')} بيع جديد</a>${['restaurant', 'cafe'].includes(bt) ? `<a class="btn" href="#floor">${icon('chef')} صالة الطاولات</a><a class="btn" href="#kitchen">${icon('chef')} شاشة المطبخ</a>` : ''}<a class="btn" href="#customers">${icon('users')} العملاء</a><a class="btn" href="#sales">${icon('receipt')} فواتير اليوم</a><a class="btn" href="#products">${icon('box')} المنتجات</a></div></div>`;
      return;
    }
    main.innerHTML = `<div class="page stack"><div class="skel" style="height:44px;width:45%"></div><div class="grid4">${'<div class="skel" style="height:98px"></div>'.repeat(4)}</div><div class="skel" style="height:240px"></div></div>`;
    let d, ov;
    try {
      [d, ov] = await Promise.all([api('/api/books/dashboard'), api('/api/overview').catch(() => null)]);
    } catch (err) {
      main.innerHTML = `<div class="page">${empty('تعذر تحميل لوحة الرئيسية', esc(bodyErr(err)), '<button class="btn primary" id="rfErr" type="button" style="margin-top:8px">إعادة المحاولة</button>')}</div>`;
      $('#rfErr', main).onclick = () => P.home(main);
      return;
    }
    const allDays = ov?.perDay || d.week.map((x) => ({ day: x.day, total: x.total, profit: 0 }));
    const chartSeries = allDays.slice(-homeRange);
    const steps = [
      ['أضف منتجاتك (أو حمّل نموذج نشاط تجريبي من المزامنة والتجربة)', '#cloud', d.productsCount > 0],
      ['سجّل الموردين والعملاء الذين تتعامل معهم', '#suppliers', d.customersCount + d.suppliersCount > 0],
      ['أنجز أول عملية بيع من الكاشير', '#pos', d.salesCount > 0],
      ['اضبط الضريبة وبيانات المتجر الإلكتروني من الإعدادات', '#settings', false],
    ];
    const showSteps = d.productsCount === 0 || d.salesCount === 0;
    const isFood = ['restaurant', 'cafe'].includes(bt);

    main.innerHTML = `<div class="page stack-lg">
      <div class="page-head">
        <div>
          <h1>${hello}، ${esc(B().businessName || '')}</h1>
          <p class="muted small" style="margin:0">${dateStr} · ملخص تنفيذي مباشر لأداء نشاطك</p>
        </div>
        <div class="row">
          <a class="btn sm soft" href="#cloud">تحميل بيانات تجريبية</a>
          <button class="btn sm" id="rf" type="button">تحديث</button>
        </div>
      </div>
      ${showSteps ? `<section class="card stack"><h2>ابدأ بسرعة — 4 خطوات</h2><div class="steps">${steps.map(([l, h, done]) => `<a class="step ${done ? 'done' : ''}" href="${h}"><span>${l}</span></a>`).join('')}</div></section>` : ''}
      <section style="min-width:0;max-width:100%"><div class="quick">
        <a class="btn primary" href="#pos">${icon('cart')} بيع جديد</a>
        ${isFood ? `<a class="btn" href="#floor">${icon('chef')} صالة الطاولات</a><a class="btn" href="#kitchen">${icon('chef')} شاشة المطبخ</a>` : `<button class="btn" id="q-recv" type="button">${icon('truck')} استلام بضاعة</button>`}
        <button class="btn" id="q-coll" type="button">${icon('wallet')} تحصيل من عميل</button>
        <button class="btn" id="q-exp" type="button">${icon('receipt')} تسجيل مصروف</button>
        <a class="btn" href="#po">${icon('truck')} أوامر الشراء</a>
        <a class="btn" href="#reps">${icon('truck')} المناديب والعهدة</a>
        <a class="btn" href="#promotions">${icon('box')} كوبون أو باقة</a>
        <a class="btn soft" href="#owner">${icon('shield')} لوحة المالك</a>
        <a class="btn" href="/handover-kit" target="_blank" rel="noopener">${icon('receipt')} العقد والتسليم</a>
        <a class="btn" href="/guide" target="_blank" rel="noopener">${icon('book')} دليل التثبيت</a>
      </div></section>
      ${d.alerts.length ? `<section class="stack">${d.alerts.map((a) => `<a class="alert ${a.level}" href="${a.href}">${esc(a.text)}</a>`).join('')}</section>` : `<div class="notice good">كل المؤشرات مطمئنة ولا توجد تنبيهات عاجلة حاليًا.</div>`}
      <div class="grid4">
        <div class="kpi accent"><span class="lbl2">مبيعات اليوم (شامل الضريبة)</span><span class="val">${money(d.today.grossTotal ?? d.today.total)}</span><span class="sub">صافي ${money(d.today.netRevenue ?? d.today.total)} · ضريبة ${money(d.today.vatTotal || 0)}<br>${num(d.today.count)} فاتورة · ربح ${money(d.today.profit)}</span></div>
        <div class="kpi"><span class="lbl2">نقدية الخزنة</span><span class="val">${money(d.cash)}</span><span class="sub">بنك ومحافظ: ${money(d.bank)}</span></div>
        <a class="kpi" href="#customers?segment=${encodeURIComponent('مديون')}"><span class="lbl2">مستحقات لك عند العملاء</span><span class="val">${money(d.receivables)}</span><span class="sub">عرض المديونين والتحصيل</span></a>
        <a class="kpi" href="#campaigns"><span class="lbl2">تقييم الخدمة</span><span class="val">${ov?.ratings?.count ? `${num(ov.ratings.avg)} / 5` : '—'}</span><span class="sub">${ov?.ratings?.count ? `${num(ov.ratings.count)} تقييم من الإيصال` : 'تبدأ مع الإيصال الرقمي'}</span></a>
      </div>
      <div class="grid4">
        <div class="kpi ${d.month.netIncome >= 0 ? 'good' : 'bad'}"><span class="lbl2">صافي ربح الشهر</span><span class="val">${money(d.month.netIncome)}</span><span class="sub">بعد المصروفات</span></div>
        <div class="kpi"><span class="lbl2">مبيعات الشهر (شامل الضريبة)</span><span class="val">${money(d.month.grossTotal ?? d.month.revenue)}</span><span class="sub">صافي ${money(d.month.netRevenue ?? d.month.revenue)} · ضريبة ${money(d.month.vatTotal || 0)}<br>مجمل الربح ${money(d.month.grossProfit)}</span></div>
        <a class="kpi" href="#po"><span class="lbl2">أوامر شراء مفتوحة</span><span class="val">${num(ov?.openPoCount || 0)}</span><span class="sub">مستحق للموردين: ${num(d.payables)}</span></a>
        <a class="kpi" href="#products"><span class="lbl2">قيمة المخزون</span><span class="val">${money(d.inventoryValue)}</span><span class="sub">${d.lowStock ? `${num(d.lowStock)} صنف قرب النفاد` : 'المخزون متوازن'}</span></a>
      </div>
      <section class="card stack" style="min-width:0;max-width:100%">
        <div class="row wrap" style="gap:10px;align-items:center;justify-content:space-between">
          <div>
            <h2 style="margin:0">حركة المبيعات والأرباح</h2>
            <div class="chart-legend" style="margin-top:4px;flex-wrap:wrap">
              <span><i style="background:var(--accent-line)"></i>المبيعات</span>
              <span><i style="background:var(--accent)"></i>اليوم</span>
              <span><i style="background:var(--accent-strong);height:3px;border-radius:99px"></i>الربح التقديري</span>
            </div>
          </div>
          <div class="seg-tabs" role="group" aria-label="الفترة">
            <button type="button" data-hr="7" aria-pressed="${homeRange === 7}">7 أيام</button>
            <button type="button" data-hr="14" aria-pressed="${homeRange === 14}">14 يومًا</button>
            <button type="button" data-hr="30" aria-pressed="${homeRange === 30}">30 يومًا</button>
          </div>
        </div>
        ${buildSvgChart(chartSeries)}
      </section>
      <div class="grid2">
        <section class="card"><h2>الأكثر مبيعًا هذا الشهر</h2>${d.topProducts.length ? `<div class="list">${d.topProducts.map((p, i) => `<div><span class="rank-num ${i < 3 ? 'top' : ''}">${i + 1}</span><span class="grow">${esc(p.name)}</span><span class="xs muted num">${num(p.qty)}</span><b class="num">${num(p.revenue)}</b></div>`).join('')}</div>` : '<p class="muted small">لا توجد مبيعات مسجلة هذا الشهر.</p>'}</section>
        <section class="card"><h2>أكبر مديونيات العملاء</h2>${d.topDebtors.length ? `<div class="list">${d.topDebtors.map((r) => `<div data-debtor="${r.id}" style="cursor:pointer"><span class="grow"><b>${esc(r.name)}</b>${r.d30 + r.d60 + r.d90 > 0 ? ` <span class="status-txt warn">· متأخر</span>` : ''}</span><b class="num">${num(r.balance)}</b><button class="btn xs soft" data-collect="${r.id}" type="button">تحصيل</button></div>`).join('')}</div>` : '<p class="muted small">لا توجد مديونيات متأخرة.</p>'}</section>
      </div>
      <div class="grid2">
        <section class="card"><h2>متابعات العملاء المستحقة</h2>${d.tasks.length ? `<div class="list">${d.tasks.map((x) => `<div><span class="grow"><b>${esc(x.partyName)}</b><br><span class="small muted">${esc(x.text)}</span></span><span class="status-txt ${x.overdue ? 'bad' : 'good'}">${x.overdue ? 'متأخرة' : 'اليوم'}</span></div>`).join('')}</div><a class="btn sm" href="#customers?tab=tasks" style="margin-top:10px">كل المتابعات</a>` : '<p class="muted small">لا توجد متابعات مستحقة اليوم.</p>'}</section>
        <section class="card"><h2>أصناف قريبة من النفاد</h2>${d.lowItems.length ? `<div class="list">${d.lowItems.map((p) => `<div><span class="grow">${esc(p.name)}</span><span class="xs muted">الحد الأدنى ${num(p.min)}</span><b class="status-txt bad num">${num(p.stock)}</b></div>`).join('')}</div><a class="btn sm soft" href="#po" style="margin-top:10px">إنشاء أمر شراء</a>` : '<p class="muted small">جميع الأصناف أعلى من الحد الأدنى.</p>'}</section>
      </div>
    </div>`;

    const tip = $('.chart-tip', main);
    $$('.ch-col', main).forEach((g) => {
      const idx = Number(g.dataset.idx);
      const item = chartSeries[idx];
      const showTip = (ev) => {
        if (!tip || !item) return;
        const wrapRect = g.closest('.chart-wrap').getBoundingClientRect();
        const x = (ev.clientX || (ev.touches?.[0]?.clientX ?? wrapRect.left + wrapRect.width / 2)) - wrapRect.left;
        tip.hidden = false;
        tip.style.left = Math.max(60, Math.min(wrapRect.width - 60, x)) + 'px';
        tip.style.top = '48px';
        tip.textContent = `${item.day} · مبيعات: ${num(item.total)} · ربح: ${num(item.profit || 0)}`;
      };
      g.addEventListener('mouseenter', showTip);
      g.addEventListener('mousemove', showTip);
      g.addEventListener('mouseleave', () => { if (tip) tip.hidden = true; });
      g.addEventListener('click', showTip);
    });

    $$('[data-hr]', main).forEach((b) => (b.onclick = () => { homeRange = Number(b.dataset.hr); P.home(main); }));
    $('#rf').onclick = () => P.home(main);
    const reload = () => P.home(main);
    if ($('#q-recv')) $('#q-recv').onclick = () => P.purchaseForm({ done: reload });
    $('#q-exp').onclick = () => P.expenseForm({ done: reload });
    $('#q-coll').onclick = () => P.pickCustomer((c) => c && P.paymentForm(c.id, reload), null, { noCash: true, title: 'تحصيل من أي عميل؟' });
    $$('[data-collect]', main).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); P.paymentForm(b.dataset.collect, reload); }));
    $$('[data-debtor]', main).forEach((r) => (r.onclick = () => P.partyDetail(r.dataset.debtor, reload)));
  };

  // ------------------------------------------------------------------ parties list pages
  const SEGMENTS = ['الكل', 'نشط', 'جديد', 'VIP', 'خامل', 'مديون', 'بدون مشتريات', 'عميل محتمل'];
  let custState = { segment: '', q: '', tab: 'list' };

  P.customers = async function (main) {
    const qs = DK.hashParts()[1];
    if (qs.get('segment')) custState.segment = qs.get('segment');
    if (qs.get('tab')) custState.tab = qs.get('tab');
    const all = (await api('/api/books/parties?type=customer')).parties;
    const tasks = (await api('/api/books/tasks')).tasks;
    const debt = all.reduce((s, c) => s + Math.max(0, c.balance), 0);
    const count = (s) => all.filter((c) => c.segments.includes(s)).length;
    const list = all.filter((c) => (!custState.segment || c.segments.includes(custState.segment)) && (!custState.q || (c.name + ' ' + c.phone + ' ' + (c.tags || []).join(' ')).toLowerCase().includes(custState.q.toLowerCase())));
    const row = (c) => `<tr data-id="${c.id}"><td><b>${esc(c.name)}</b><br><span class="small muted ltr">${esc(c.phone || '')}</span></td><td>${segPills(c.segments)}</td><td class="small">${ago(c.stats.last)}</td><td class="num">${c.stats.count ? num(c.stats.total) : '—'}</td><td class="num">${c.balance ? `<b style="color:${c.balance > 0 ? 'var(--bad)' : 'var(--good)'}">${num(c.balance)}</b>` : '—'}</td></tr>`;
    const card = (c) => `<div class="pcard" data-id="${c.id}"><div class="row"><span class="avatar">${esc((c.name || '?').trim().charAt(0))}</span><div style="flex:1;min-width:0"><b>${esc(c.name)}</b><div class="small muted ltr" style="text-align:start">${esc(c.phone || '')}</div></div>${c.balance ? `<b style="color:${c.balance > 0 ? 'var(--bad)' : 'var(--good)'}">${num(c.balance)}</b>` : ''}</div><div class="row">${segPills(c.segments)}<span class="small muted">${ago(c.stats.last)}</span></div></div>`;
    main.innerHTML = `<div class="page"><div class="page-head"><div><h1>العملاء (CRM)</h1><p class="muted small" style="margin:0">${num(all.length)} عميل · مديونيات ${money(debt)}</p></div><div class="row"><button class="btn primary" id="nc" type="button">${icon('plus')} عميل جديد</button></div></div>
      ${help('إزاي أستخدم صفحة العملاء؟', ['اضغط على أي عميل لتشوف كشف حسابه وفواتيره وكل تواصل حصل معاه.', 'التصنيفات (نشط / خامل / VIP / مديون) بتتحسب لوحدها من مشترياته.', 'سجّل مكالمة أو زيارة وحدد <b>موعد متابعة</b>، وهيظهرلك في «المتابعات» وفي الرئيسية.', 'البيع الآجل بيتم من الكاشير باختيار العميل، وبيتراجع حد الائتمان تلقائيًا.', 'تحصيل أي مبلغ من العميل بيتسجل في الخزنة وفي حسابات العملاء مباشرة.'])}
      <div class="tabs" role="tablist"><button role="tab" data-tab="list" aria-selected="${custState.tab === 'list'}">كل العملاء</button><button role="tab" data-tab="tasks" aria-selected="${custState.tab === 'tasks'}">المتابعات ${tasks.length ? `<span class="pill bad">${tasks.length}</span>` : ''}</button></div>
      ${custState.tab === 'tasks' ? (tasks.length ? `<div class="stack">${tasks.map((x) => `<div class="card row"><span style="flex:1"><b>${esc(x.partyName)}</b> <span class="pill ${x.overdue ? 'bad' : x.today ? 'warn' : 'info'}">${x.overdue ? 'متأخرة' : x.today ? 'النهارده' : sdate(x.followUpAt)}</span><br><span class="small muted">${KINDS[x.kind]?.[0] || ''} ${esc(x.text)}</span></span>${x.phone ? `<a class="btn sm" href="tel:${esc(x.phone)}">${icon('phone')}</a><a class="btn sm" href="${waLink(x.phone)}" target="_blank" rel="noopener">${icon('chat')}</a>` : ''}<button class="btn sm primary" data-done="${x.id}" type="button">تمت</button><button class="btn sm" data-open="${x.partyId}" type="button">فتح</button></div>`).join('')}</div>` : empty('مفيش متابعات مستحقة', 'لما تسجّل تواصل مع عميل وتحدد موعد متابعة هيظهر هنا.'))
      : `<div class="chips">${SEGMENTS.map((s) => { const v = s === 'الكل' ? '' : s; return `<button class="btn sm" type="button" data-seg="${v}" aria-pressed="${custState.segment === v}">${s}${v ? ` (${num(count(v))})` : ''}</button>`; }).join('')}</div>
      <input type="search" id="cq" placeholder="ابحث بالاسم أو رقم التليفون أو الوسم" value="${esc(custState.q)}">
      ${list.length ? `<div class="table-wrap cust-table"><table><thead><tr><th>العميل</th><th>التصنيف</th><th>آخر شراء</th><th>إجمالي المشتريات</th><th>الرصيد</th></tr></thead><tbody>${list.map(row).join('')}</tbody></table></div><div class="cust-cards">${list.map(card).join('')}</div>` : empty(all.length ? 'مفيش عملاء بالتصنيف ده' : 'لسه مفيش عملاء', all.length ? '' : 'ضيف عملاءك عشان تقدر تبيع آجل وتتابع مشترياتهم.', all.length ? '' : '<button class="btn primary" id="nc2" type="button">ضيف أول عميل</button>')}`}
      </div>`;
    const reload = () => P.customers(main);
    $('#nc').onclick = () => P.partyForm('customer', null, reload);
    if ($('#nc2')) $('#nc2').onclick = () => P.partyForm('customer', null, reload);
    $$('.tabs [data-tab]', main).forEach((b) => (b.onclick = () => { custState.tab = b.dataset.tab; reload(); }));
    $$('[data-seg]', main).forEach((b) => (b.onclick = () => { custState.segment = b.dataset.seg; reload(); }));
    if ($('#cq')) { let tm; $('#cq').oninput = () => { clearTimeout(tm); tm = setTimeout(() => { custState.q = $('#cq').value; reload().then?.(() => { const i = $('#cq'); i && (i.focus(), i.setSelectionRange(i.value.length, i.value.length)); }); }, 250); }; }
    $$('[data-id]', main).forEach((r) => (r.onclick = () => P.partyDetail(r.dataset.id, reload)));
    $$('[data-open]', main).forEach((b) => (b.onclick = () => P.partyDetail(b.dataset.open, reload)));
    $$('[data-done]', main).forEach((b) => (b.onclick = async () => { try { await api(`/api/books/interactions/${b.dataset.done}/done`, { method: 'POST', body: {} }); toast('تم ✓'); reload(); } catch (e) { toast(bodyErr(e)); } }));
  };

  let supState = { q: '' };
  P.suppliers = async function (main) {
    const all = (await api('/api/books/parties?type=supplier')).parties;
    const owe = all.reduce((s, c) => s + Math.max(0, c.balance), 0);
    const list = all.filter((c) => !supState.q || (c.name + ' ' + c.phone).toLowerCase().includes(supState.q.toLowerCase()));
    main.innerHTML = `<div class="page"><div class="page-head"><div><h1>الموردون</h1><p class="muted small" style="margin:0">${num(all.length)} مورد · مستحق عليك ${money(owe)}</p></div><div class="row"><button class="btn" id="np" type="button">${icon('truck')} فاتورة شراء</button><button class="btn primary" id="ns" type="button">${icon('plus')} مورد جديد</button></div></div>
      ${help('إزاي أستخدم صفحة الموردين؟', ['سجّل المورد مرة واحدة، وبعدها كل فاتورة شراء بتتسجل عليه وبتزود المخزون وبتحدّث تكلفة الصنف.', 'لو دفعت جزء من الفاتورة، الباقي بيتسجل مستحق للمورد تلقائيًا.', 'اضغط على المورد تشوف كشف حسابه وكل فواتيره، وتسجّل دفعة سداد من الخزنة أو البنك.', 'مرتجع المشتريات بيتعمل من تفاصيل فاتورة الشراء في صفحة «المشتريات».'])}
      <input type="search" id="sq" placeholder="ابحث باسم المورد أو التليفون" value="${esc(supState.q)}">
      ${list.length ? `<div class="table-wrap cust-table"><table><thead><tr><th>المورد</th><th>عدد الفواتير</th><th>إجمالي المشتريات</th><th>آخر توريد</th><th>مستحق له</th></tr></thead><tbody>${list.map((c) => `<tr data-id="${c.id}"><td><b>${esc(c.name)}</b><br><span class="small muted ltr">${esc(c.phone || '')}</span></td><td class="num">${num(c.stats.count)}</td><td class="num">${num(c.stats.total)}</td><td class="small">${c.stats.last ? sdate(c.stats.last) : '—'}</td><td class="num">${c.balance ? `<b style="color:${c.balance > 0 ? 'var(--bad)' : 'var(--good)'}">${num(c.balance)}</b>` : '—'}</td></tr>`).join('')}</tbody></table></div>
        <div class="cust-cards">${list.map((c) => `<div class="pcard" data-id="${c.id}"><div class="row"><span class="avatar">${esc(c.name.trim().charAt(0))}</span><div style="flex:1"><b>${esc(c.name)}</b><div class="small muted ltr" style="text-align:start">${esc(c.phone || '')}</div></div>${c.balance ? `<b style="color:var(--bad)">${num(c.balance)}</b>` : ''}</div></div>`).join('')}</div>` : empty('لسه مفيش موردين', 'سجّل موردينك عشان تتابع مشترياتك والمستحقات عليك.', '<button class="btn primary" id="ns2" type="button">ضيف أول مورد</button>')}</div>`;
    const reload = () => P.suppliers(main);
    $('#ns').onclick = () => P.partyForm('supplier', null, reload);
    if ($('#ns2')) $('#ns2').onclick = () => P.partyForm('supplier', null, reload);
    $('#np').onclick = () => P.purchaseForm({ done: reload });
    $('#sq').oninput = (() => { let tm; return () => { clearTimeout(tm); tm = setTimeout(() => { supState.q = $('#sq').value; reload().then?.(() => { const i = $('#sq'); i && (i.focus(), i.setSelectionRange(i.value.length, i.value.length)); }); }, 250); }; })();
    $$('[data-id]', main).forEach((r) => (r.onclick = () => P.partyDetail(r.dataset.id, reload)));
  };

  // ------------------------------------------------------------------ party forms & detail
  P.partyForm = function (type, p, done, { quick = false } = {}) {
    const isSup = type === 'supplier';
    const d = dialog(`<form id="pf" class="stack"><h2 style="margin:0">${p ? 'تعديل' : isSup ? 'مورد جديد' : 'عميل جديد'}</h2>
      <div class="grid2"><label class="field">الاسم *<input name="name" required maxlength="120" value="${esc(p?.name || '')}" autocomplete="off"></label><label class="field">رقم التليفون<input name="phone" class="ltr" inputmode="tel" maxlength="20" value="${esc(p?.phone || '')}"></label></div>
      ${quick ? '' : `<div class="grid2"><label class="field">العنوان<input name="address" value="${esc(p?.address || '')}"></label><label class="field">المدينة / المنطقة<input name="city" value="${esc(p?.city || '')}"></label></div>
      <div class="grid2"><label class="field">البريد الإلكتروني<input name="email" type="email" class="ltr" value="${esc(p?.email || '')}"></label><label class="field">الرقم الضريبي (اختياري)<input name="taxNo" class="ltr" value="${esc(p?.taxNo || '')}"></label></div>
      ${isSup ? '' : `<div class="grid2"><label class="field">حد الائتمان (أقصى مديونية)<input name="creditLimit" type="number" min="0" step="any" value="${p?.creditLimit || ''}"><span class="hint">0 = بدون حد</span></label><label class="field">الحالة<select name="stage"><option value="customer" ${p?.stage !== 'lead' ? 'selected' : ''}>عميل</option><option value="lead" ${p?.stage === 'lead' ? 'selected' : ''}>عميل محتمل</option></select></label></div>`}
      ${p ? '' : `<label class="field">رصيد افتتاحي<input name="openingBalance" type="number" step="any" placeholder="0"><span class="hint">${isSup ? 'المبلغ اللي علينا للمورد من قبل ما نستخدم البرنامج' : 'المبلغ اللي على العميل من قبل ما نستخدم البرنامج (بالسالب لو ليه فلوس عندنا)'}</span></label>`}
      <label class="field">وسوم (افصل بفاصلة)<input name="tags" value="${esc((p?.tags || []).join('، '))}" placeholder="جملة، جيران، مطعم"></label>
      <label class="field">ملاحظات<textarea name="notes" rows="2">${esc(p?.notes || '')}</textarea></label>`}
      <div class="err" id="perr"></div><div class="row"><button class="btn primary" type="submit">حفظ</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div></form>`);
    $('#pf', d).onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target, body = { type };
      for (const el of f.elements) if (el.name) body[el.name] = el.value;
      const send = async (force) => (p ? api('/api/books/parties/' + p.id, { method: 'PUT', body: { ...body, force } }) : api('/api/books/parties', { method: 'POST', body: { ...body, force } }));
      try {
        let r;
        try { r = await send(false); } catch (err) { if (err.data?.code === 'duplicate' && (await DK.confirmDialog(err.message + '\nتسجّله برضه؟', { okText: 'تسجيل' }))) r = await send(true); else throw err; }
        d.close(); toast('اتحفظ ✓'); done?.(r.party);
      } catch (err) { $('#perr', d).textContent = bodyErr(err); }
    };
  };

  P.pickCustomer = function (cb, current, opts = {}) {
    const d = dialog(`<div class="stack"><h2 style="margin:0">${opts.title || 'اختار العميل'}</h2><input type="search" id="pq" placeholder="ابحث بالاسم أو التليفون" autocomplete="off"><div id="pl" class="list" style="max-height:48vh;overflow-y:auto"></div>
      <div class="row">${opts.noCash ? '' : '<button class="btn" id="pn" type="button">نقدي (بدون عميل)</button>'}<button class="btn primary" id="pa" type="button">${icon('plus')} عميل جديد</button><span class="spacer"></span><button class="btn" data-close type="button">إغلاق</button></div></div>`);
    let tm;
    const load = async () => {
      const r = await api('/api/books/parties?type=customer&q=' + encodeURIComponent($('#pq', d).value.trim()));
      $('#pl', d).innerHTML = r.parties.length ? r.parties.slice(0, 40).map((c) => `<div data-c="${c.id}" style="cursor:pointer"><span class="avatar">${esc(c.name.trim().charAt(0))}</span><span style="flex:1"><b>${esc(c.name)}</b><br><span class="small muted ltr">${esc(c.phone || '')}</span></span>${c.balance ? `<span class="pill ${c.balance > 0 ? 'bad' : 'good'}">${num(c.balance)}</span>` : ''}</div>`).join('') : '<p class="muted">مفيش نتائج. اضغط «عميل جديد».</p>';
      $$('[data-c]', d).forEach((el) => (el.onclick = () => { cb(r.parties.find((x) => x.id === el.dataset.c)); d.close(); }));
    };
    $('#pq', d).oninput = () => { clearTimeout(tm); tm = setTimeout(load, 200); };
    if ($('#pn', d)) $('#pn', d).onclick = () => { cb(null); d.close(); };
    $('#pa', d).onclick = () => { d.close(); P.partyForm('customer', null, (party) => cb(party), { quick: true }); };
    load();
  };

  P.paymentForm = async function (id, done) {
    const { party } = await api('/api/books/parties/' + id);
    const isC = party.type === 'customer';
    const d = dialog(`<form id="pay" class="stack"><h2 style="margin:0">${isC ? 'تحصيل من' : 'سداد إلى'} ${esc(party.name)}</h2>
      <div class="notice ${party.balance > 0 ? 'warn' : 'info'}">${party.balance > 0 ? (isC ? 'عليه' : 'له عندك') : party.balance < 0 ? (isC ? 'له عندك' : 'عليه ليك') : 'الرصيد صفر'}: <b>${num(Math.abs(party.balance))}</b></div>
      <label class="field">المبلغ<input name="amount" type="number" min="0.01" step="any" required inputmode="decimal" value="${party.balance > 0 ? party.balance : ''}"></label>
      <label class="field">${isC ? 'اتحصّل فين؟' : 'اتدفع منين؟'}<select name="method"><option value="cash">الخزنة (كاش)</option><option value="bank">البنك / المحفظة</option></select></label>
      <label class="field">ملاحظة (اختياري)<input name="note" maxlength="120"></label><div class="notice small" id="after"></div><div class="err" id="perr"></div>
      <div class="row"><button class="btn primary" type="submit">${isC ? 'تأكيد التحصيل' : 'تأكيد السداد'}</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div></form>`);
    const f = $('#pay', d);
    const upd = () => { const a = Number(f.amount.value || 0); $('#after', d).textContent = a ? `الرصيد بعد العملية: ${num(party.balance - a)}${party.balance - a < 0 ? (isC ? ' (العميل هيبقى له رصيد دائن)' : ' (دفعة مقدمة للمورد)') : ''}` : ''; };
    f.amount.oninput = upd; upd();
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await api(`/api/books/parties/${id}/payment`, { method: 'POST', body: { amount: f.amount.value, method: f.method.value, note: f.note.value } }); d.close(); toast('اتسجلت ✓'); done?.(); } catch (err) { $('#perr', d).textContent = bodyErr(err); }
    };
  };

  function adjustForm(party, done) {
    const d = dialog(`<form id="adj" class="stack"><h2 style="margin:0">تسوية رصيد ${esc(party.name)}</h2><p class="muted small" style="margin:0">للأخطاء أو الإعفاءات أو الغرامات فقط. التسوية بتتسجل في الحسابات وبتظهر في كشف الحساب.</p>
      <label class="field">نوع التسوية<select name="dir"><option value="-1">تخفيض الرصيد (إعفاء / خصم / تصحيح)</option><option value="1">زيادة الرصيد (غرامة / تصحيح)</option></select></label>
      <label class="field">المبلغ<input name="amount" type="number" min="0.01" step="any" required></label><label class="field">السبب *<input name="note" required maxlength="150"></label><div class="err" id="perr"></div>
      <div class="row"><button class="btn primary" type="submit">تسجيل</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div></form>`);
    $('#adj', d).onsubmit = async (e) => {
      e.preventDefault(); const f = e.target;
      try { await api(`/api/books/parties/${party.id}/adjust`, { method: 'POST', body: { delta: Number(f.dir.value) * Number(f.amount.value), note: f.note.value } }); d.close(); toast('اتسجلت ✓'); done?.(); } catch (err) { $('#perr', d).textContent = bodyErr(err); }
    };
  }

  function interactionForm(party, done) {
    const d = dialog(`<form id="inf" class="stack"><h2 style="margin:0">تسجيل تواصل مع ${esc(party.name)}</h2>
      <label class="field">نوع التواصل<select name="kind">${Object.entries(KINDS).map(([k, [ic, l]]) => `<option value="${k}">${ic} ${l}</option>`).join('')}</select></label>
      <label class="field">اللي حصل *<textarea name="text" required rows="3" placeholder="مثال: اتصلت بيه وهيسدد الأسبوع الجاي"></textarea></label>
      <label class="field">موعد المتابعة (اختياري)<input type="date" name="followUpAt" min="${ymd()}"></label><div class="err" id="perr"></div>
      <div class="row"><button class="btn primary" type="submit">حفظ</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div></form>`);
    $('#inf', d).onsubmit = async (e) => {
      e.preventDefault(); const f = e.target;
      try { await api(`/api/books/parties/${party.id}/interactions`, { method: 'POST', body: { kind: f.kind.value, text: f.text.value, followUpAt: f.followUpAt.value || null } }); d.close(); toast('اتسجل ✓'); done?.(); } catch (err) { $('#perr', d).textContent = bodyErr(err); }
    };
  }

  P.partyDetail = async function (id, onChange) {
    const owner = DK.owner();
    const load = async () => api('/api/books/parties/' + id);
    let data = await load();
    let tab = 'a';
    const d = dialog('<div id="pd"></div>', true);
    const draw = () => {
      const p = data.party, isC = p.type === 'customer';
      const led = data.ledger.slice().reverse();
      const kpis = isC ? [['إجمالي المشتريات', money(p.stats.total)], ['عدد الفواتير', num(p.stats.count)], ['آخر شراء', ago(p.stats.last)], ['الرصيد', `<b style="color:${p.balance > 0 ? 'var(--bad)' : 'var(--good)'}">${money(p.balance)}</b>`]]
        : [['إجمالي المشتريات', money(p.stats.total)], ['عدد الفواتير', num(p.stats.count)], ['آخر توريد', p.stats.last ? sdate(p.stats.last) : '—'], ['مستحق للمورد', `<b style="color:${p.balance > 0 ? 'var(--bad)' : 'var(--good)'}">${money(p.balance)}</b>`]];
      const tabs = [['a', 'كشف الحساب'], ['b', isC ? 'الفواتير' : 'فواتير الشراء'], ...(isC ? [['c', `التواصل (${data.interactions.length})`]] : []), ['d', 'البيانات']].filter(([k]) => owner || k !== 'a');
      if (!tabs.find(([k]) => k === tab)) tab = tabs[0][0];
      const body = tab === 'a' ? (led.length ? `<div class="table-wrap"><table><thead><tr><th>التاريخ</th><th>البيان</th><th>مدين (+)</th><th>دائن (−)</th><th>الرصيد</th></tr></thead><tbody>${led.map((e) => `<tr><td class="small">${sdt(e.at)}</td><td>${LEDGER_KINDS[e.kind] || e.kind}${e.ref ? ` <span class="mono muted">${esc(e.ref)}</span>` : ''}${e.note ? `<br><span class="small muted">${esc(e.note)}</span>` : ''}</td><td class="num">${e.delta > 0 ? num(e.delta) : ''}</td><td class="num">${e.delta < 0 ? num(-e.delta) : ''}</td><td class="num"><b>${num(e.balanceAfter)}</b></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">مفيش حركات لسه.</p>')
        : tab === 'b' ? (data.docs.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>التاريخ</th><th>الإجمالي</th><th>${isC ? 'الدفع' : 'المدفوع'}</th></tr></thead><tbody>${data.docs.map((x) => `<tr${x.refunded ? ' style="opacity:.5"' : ''}><td class="mono">${isC ? 'S-' : 'B-'}${x.no}</td><td class="small">${sdt(x.at)}</td><td class="num">${num(x.total)}</td><td class="small">${isC ? ({ cash: 'كاش', card: 'كارت', wallet: 'محفظة', credit: 'آجل' }[x.method] || '') + (x.refunded ? ' · مرتجع' : '') : num(x.paid)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">مفيش فواتير لسه.</p>')
        : tab === 'c' ? `<div class="stack"><button class="btn primary" id="ni" type="button" style="justify-self:start">${icon('plus')} تسجيل تواصل جديد</button>${data.interactions.length ? `<div class="tl">${data.interactions.map((i) => `<div><b>${KINDS[i.kind]?.[0] || ''} ${KINDS[i.kind]?.[1] || ''}</b> <span class="small muted">${sdt(i.at)}${i.by ? ' · ' + (i.by === 'owner' ? 'المالك' : 'كاشير') : ''}</span><br>${esc(i.text)}${i.followUpAt ? `<br><span class="pill ${i.done ? 'good' : 'warn'}">${i.done ? 'تمت المتابعة' : 'متابعة ' + sdate(i.followUpAt)}</span> ${i.done ? '' : `<button class="btn sm" data-done="${i.id}" type="button">تمت</button>`}` : ''}</div>`).join('')}</div>` : '<p class="muted">مفيش تواصل مسجل. سجّل أول مكالمة أو زيارة.</p>'}</div>`
        : `<div class="grid2"><div class="card stack"><div><span class="muted small">التليفون</span><br><span class="ltr">${esc(p.phone || '—')}</span></div><div><span class="muted small">العنوان</span><br>${esc([p.address, p.city].filter(Boolean).join('، ') || '—')}</div><div><span class="muted small">البريد</span><br><span class="ltr">${esc(p.email || '—')}</span></div></div><div class="card stack">${isC ? `<div><span class="muted small">حد الائتمان</span><br>${p.creditLimit ? money(p.creditLimit) : 'بدون حد'}</div>` : ''}<div><span class="muted small">الكود</span><br>${esc(p.code || '')}</div><div><span class="muted small">وسوم</span><br>${(p.tags || []).map((x) => `<span class="pill">${esc(x)}</span>`).join(' ') || '—'}</div><div><span class="muted small">ملاحظات</span><br>${esc(p.notes || '—')}</div></div></div>`;
      $('#pd', d).innerHTML = `<div class="stack"><div class="row"><span class="avatar">${esc(p.name.trim().charAt(0))}</span><div style="flex:1;min-width:0"><h2 style="margin:0">${esc(p.name)}</h2><span class="small muted">${esc(p.code || '')} ${segPills(p.segments)}</span></div><button class="btn sm" data-close type="button" aria-label="إغلاق">✕</button></div>
        <div class="row">${p.phone ? `<a class="btn sm" href="tel:${esc(p.phone)}">${icon('phone')} اتصال</a><a class="btn sm" href="${waLink(p.phone)}" target="_blank" rel="noopener">${icon('chat')} واتساب</a>` : ''}
          ${DK.can('collect') ? `<button class="btn sm primary" id="bp" type="button">${isC ? 'تحصيل دفعة' : 'سداد دفعة'}</button>` : ''}${!isC ? `<button class="btn sm" id="bb" type="button">${icon('truck')} فاتورة شراء</button>` : `<button class="btn sm" id="bi" type="button">تسجيل تواصل</button><button class="btn sm soft" id="bly" type="button">بطاقة الولاء</button>`}
          ${DK.can('customers') ? `<button class="btn sm" id="be" type="button">تعديل</button><button class="btn sm" id="ba" type="button">تسوية</button><button class="btn sm" id="bs" type="button">${icon('print')} كشف حساب</button>` : ''}</div>
        <div class="grid4">${kpis.map(([l, v]) => `<div class="kpi"><span class="lbl2">${l}</span><span class="val" style="font-size:1.25rem">${v}</span></div>`).join('')}</div>
        <div class="tabs">${tabs.map(([k, l]) => `<button type="button" data-t="${k}" aria-selected="${tab === k}">${l}</button>`).join('')}</div>${body}</div>`;
      const r = async () => { data = await load(); draw(); onChange?.(); };
      $$('[data-t]', d).forEach((b) => (b.onclick = () => { tab = b.dataset.t; draw(); }));
      $$('[data-close]', d).forEach((b) => (b.onclick = () => d.close()));
      if ($('#bp', d)) $('#bp', d).onclick = () => P.paymentForm(id, r);
      if ($('#bb', d)) $('#bb', d).onclick = () => P.purchaseForm({ supplierId: id, done: r });
      if ($('#bi', d)) $('#bi', d).onclick = () => interactionForm(p, () => { tab = 'c'; r(); });
      if ($('#bly', d)) $('#bly', d).onclick = () => P.loyaltyCard?.(id);
      if ($('#ni', d)) $('#ni', d).onclick = () => interactionForm(p, r);
      if ($('#be', d)) $('#be', d).onclick = () => P.partyForm(p.type, p, r);
      if ($('#ba', d)) $('#ba', d).onclick = () => adjustForm(p, r);
      if ($('#bs', d)) $('#bs', d).onclick = () => printHtml(`<h2 style="text-align:center">كشف حساب — ${esc(p.name)}</h2><p style="text-align:center">${esc(B().businessName)} · ${new Date().toLocaleDateString('ar-EG')}</p><table style="width:100%;border-collapse:collapse" border="1" cellpadding="5"><tr><th>التاريخ</th><th>البيان</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr>${led.map((e) => `<tr><td>${new Date(e.at).toLocaleDateString('ar-EG')}</td><td>${LEDGER_KINDS[e.kind] || e.kind} ${esc(e.ref || '')}</td><td>${e.delta > 0 ? num(e.delta) : ''}</td><td>${e.delta < 0 ? num(-e.delta) : ''}</td><td>${num(e.balanceAfter)}</td></tr>`).join('')}</table><h3>الرصيد الحالي: ${num(p.balance)} ${esc(B().currency || '')}</h3>`);
      $$('[data-done]', d).forEach((b) => (b.onclick = async () => { try { await api(`/api/books/interactions/${b.dataset.done}/done`, { method: 'POST', body: {} }); r(); } catch (err) { toast(bodyErr(err)); } }));
    };
    draw();
    d.addEventListener('close', () => onChange?.());
  };
})();
