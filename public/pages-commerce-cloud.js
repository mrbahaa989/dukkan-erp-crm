/* دكان ERP — Commercial Growth & Operations (Part 2):
 * - Growth Hub (#campaigns): Smart WhatsApp Campaigns, Marketing Leads, Customer Ratings
 * - Cloud Sync & Demo Studio (#cloud): Local backup + Firestore Sync + 4 Demo Profiles
 */
(function () {
  'use strict';
  const DK = window.DK;
  const { api, $, $$, esc, num, toast, dialog, icon, waLink } = DK;
  const P = (window.DKP = window.DKP || {});
  const err = (e) => (e && e.message) || 'حدث خطأ غير متوقع';
  const sdt = (iso) => (iso ? new Date(iso).toLocaleString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
  const copyText = (val, okMsg = 'تم النسخ ✓') => {
    const run = window.DKCopyText ? window.DKCopyText(val) : Promise.resolve(false);
    run.then((ok) => toast(ok ? okMsg : 'تعذر النسخ تلقائيًا، حدّد النص وانسخه يدويًا'));
  };

  // ------------------------------------------------------------------ Growth Hub (#campaigns)
  let growTab = 'campaigns';
  const SEG_LBL = { inactive: 'العملاء الخاملين (+30 يوم)', vip: 'عملاء VIP', debtor: 'العملاء المديونين', new: 'العملاء الجدد', all: 'جميع العملاء' };
  const LEAD_ST = { new: ['جديد', 'info'], contacted: ['تم التواصل', 'warn'], won: ['تم البيع', 'good'], archived: ['مؤرشف', 'off'] };

  P.campaigns = async function (main) {
    const [{ campaigns, segments }, { coupons }, { leads }, ratings] = await Promise.all([
      api('/api/campaigns'),
      api('/api/coupons'),
      api('/api/leads'),
      api('/api/ratings'),
    ]);
    const newLeads = leads.filter((l) => l.status === 'new').length;

    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div>
          <h1>النمو وحملات واتساب والعملاء المحتملين</h1>
          <p class="muted small" style="margin:0">حملات ذكية لاسترجاع العملاء الخاملين ومكافأة VIP، مع متابعة طلبات صفحة الهبوط وتقييمات الإيصالات.</p>
        </div>
        <button class="btn primary" id="new-camp" type="button">${icon('plus')} حملة واتساب جديدة</button>
      </div>
      <div class="grid4">
        <div class="kpi accent"><span class="lbl2">العملاء الخاملين</span><span class="val">${num(segments.inactive || 0)}</span><span class="sub">فرصة استرجاع</span></div>
        <div class="kpi"><span class="lbl2">عملاء VIP</span><span class="val">${num(segments.vip || 0)}</span><span class="sub">أعلى إنفاقًا</span></div>
        <div class="kpi"><span class="lbl2">طلبات صفحة الهبوط</span><span class="val">${num(newLeads)}</span><span class="sub">جديد من أصل ${num(leads.length)}</span></div>
        <div class="kpi"><span class="lbl2">متوسط تقييم الخدمة</span><span class="val">${ratings.count ? `${num(ratings.avg)} / 5` : '—'}</span><span class="sub">${num(ratings.count)} تقييم من الإيصال</span></div>
      </div>
      <div class="tabs" role="tablist">
        <button role="tab" data-gt="campaigns" aria-selected="${growTab === 'campaigns'}">حملات واتساب (${campaigns.length})</button>
        <button role="tab" data-gt="leads" aria-selected="${growTab === 'leads'}">طلبات الشراء / صفحة الهبوط (${leads.length})</button>
        <button role="tab" data-gt="ratings" aria-selected="${growTab === 'ratings'}">تقييمات الإيصال الرقمي (${ratings.count})</button>
      </div>
      ${growTab === 'campaigns' ? (campaigns.length ? `<div class="stack">${campaigns.map((c) => {
        const sentN = (c.recipients || []).filter((r) => r.sent).length;
        return `<div class="card stack">
          <div class="row"><div><h2 style="margin:0">${esc(c.title)}</h2><span class="xs muted">${esc(SEG_LBL[c.segment] || c.segment)} · ${c.couponCode ? `كوبون: ${esc(c.couponCode)} · ` : ''}${sdt(c.createdAt)}</span></div><span class="spacer"></span><span class="pill ${sentN === c.recipients.length && sentN > 0 ? 'good' : 'info'}">تم الإرسال ${sentN} / ${c.recipients.length}</span></div>
          <div class="list">${(c.recipients || []).slice(0, 12).map((r) => {
            const wa = r.phone ? waLink(r.phone, r.message) : '';
            return `<div><div class="grow"><b>${esc(r.name)}</b> <span class="xs muted ltr">${esc(r.phone || 'بدون رقم')}</span><div class="xs muted">${esc(r.message.slice(0, 110))}${r.message.length > 110 ? '…' : ''}</div></div><div class="row nowrap"><button class="btn xs" type="button" data-copy-msg="${esc(r.message)}">نسخ</button>${r.sent ? '<span class="pill good">أُرسلت</span>' : wa ? `<a class="btn xs primary" href="${esc(wa)}" target="_blank" rel="noopener" data-mark-c="${esc(c.id)}" data-mark-p="${esc(r.partyId)}">إرسال واتساب</a>` : '<span class="pill off">بدون رقم</span>'}</div></div>`;
          }).join('')}</div>
        </div>`;
      }).join('')}</div>` : '<div class="card empty"><b>لا توجد حملات واتساب بعد</b><p>أنشئ حملة تستهدف العملاء الخاملين مع كوبون خصم مخصص وزد مبيعاتك فورًا.</p></div>')
      : growTab === 'leads' ? (leads.length ? `<div class="table-wrap"><table>
        <thead><tr><th>الاسم</th><th>الهاتف / واتساب</th><th>النشاط</th><th>الباقة</th><th>ملاحظة</th><th>الحالة</th><th></th></tr></thead>
        <tbody>${leads.map((l) => {
          const st = LEAD_ST[l.status] || LEAD_ST.new;
          const wa = waLink(l.phone, `أهلاً ${l.name}، بخصوص طلبك لنظام دكان ERP (${l.plan}). يسعدنا ترتيب عرض سريع لك.`);
          return `<tr>
            <td><b>${esc(l.name)}</b><br><span class="xs muted">${sdt(l.at)}</span></td>
            <td class="ltr mono">${esc(l.phone)}</td>
            <td>${esc(l.businessType)}</td>
            <td>${esc(l.plan)}</td>
            <td class="small">${esc(l.note || '—')}</td>
            <td><span class="pill ${st[1]}">${st[0]}</span></td>
            <td><div class="row nowrap">
              <a class="btn xs primary" href="${esc(wa)}" target="_blank" rel="noopener">واتساب</a>
              <select class="btn xs" style="min-height:30px;padding:2px 6px" data-lead-st="${esc(l.id)}">${Object.entries(LEAD_ST).map(([k, v]) => `<option value="${k}" ${l.status === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select>
            </div></td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>` : `<div class="card empty"><b>لا توجد طلبات من صفحة الهبوط بعد</b><p>شارك رابط <a href="/landing" target="_blank">/landing</a> مع عملائك لاستقبال طلبات الشراء مباشرة هنا.</p></div>`)
      : (ratings.recent.length ? `<div class="card stack">
        <div class="grid5" style="display:grid;grid-template-columns:repeat(5,1fr);gap:8px">${[5, 4, 3, 2, 1].map((s) => `<div class="card flat" style="text-align:center;padding:10px"><b>${s} ★</b><div class="muted small">${num(ratings.dist[s] || 0)}</div></div>`).join('')}</div>
        <div class="list">${ratings.recent.map((r) => `<div><div class="grow"><b>${esc(r.customer)}</b> <span class="xs muted">· فاتورة #${esc(r.saleNo)} · ${sdt(r.at)}</span><div class="small">${esc(r.comment || 'بدون تعليق إضافي')}</div></div><span class="pill ${r.stars >= 4 ? 'good' : r.stars === 3 ? 'warn' : 'bad'}">${'★'.repeat(Math.min(5, Math.max(0, Number(r.stars) || 0)))}</span></div>`).join('')}</div>
      </div>` : '<div class="card empty"><b>لا توجد تقييمات بعد</b><p>كل إيصال رقمي يحتوي على تقييم سريع 1–5 نجوم يظهر فورًا هنا.</p></div>')}
    </div>`;

    $$('[data-gt]', main).forEach((b) => (b.onclick = () => { growTab = b.dataset.gt; P.campaigns(main); }));
    $$('[data-copy-msg]', main).forEach((b) => (b.onclick = () => {
      copyText(b.dataset.copyMsg || '', 'تم نسخ الرسالة');
    }));
    $$('[data-mark-c]', main).forEach((a) => a.addEventListener('click', () => {
      api(`/api/campaigns/${encodeURIComponent(a.dataset.markC)}/mark`, { method: 'POST', body: { partyId: a.dataset.markP } }).then(() => setTimeout(() => P.campaigns(main), 400)).catch(() => {});
    }));
    $$('[data-lead-st]', main).forEach((sel) => (sel.onchange = async () => {
      try { await api('/api/leads/' + encodeURIComponent(sel.dataset.leadSt), { method: 'PATCH', body: { status: sel.value } }); toast('تم تحديث الحالة'); P.campaigns(main); } catch (e) { toast(err(e)); }
    }));
    $('#new-camp', main).onclick = () => {
      const cOpts = `<option value="">بدون كوبون</option>` + coupons.filter((c) => c.active !== false).map((c) => `<option value="${esc(c.code)}">${esc(c.code)} (${c.type === 'percent' ? esc(c.value) + '%' : esc(c.value)})</option>`).join('');
      const d = dialog(`<form id="campf" class="stack"><h2 style="margin:0">إنشاء حملة واتساب ذكية</h2>
        <div class="grid2"><label class="field">اسم الحملة *<input name="title" required placeholder="عرض استرجاع العملاء"></label><label class="field">الشريحة المستهدفة<select name="segment">${Object.entries(SEG_LBL).map(([k, v]) => `<option value="${k}">${esc(v)} (${num(segments[k] || 0)})</option>`).join('')}</select></label></div>
        <label class="field">كوبون مرتبط (اختياري)<select name="couponCode">${cOpts}</select></label>
        <label class="field">نص الرسالة *<textarea name="template" required rows="4">أهلاً {الاسم}\nوحشتنا في {المتجر}! جهزنالك خصم خاص بكود: {الكوبون}\nرصيد نقاطك الحالي: {النقاط} نقطة.\nنسعد بزيارتك قريبًا.</textarea><span class="hint">المتغيرات المتاحة: {الاسم} · {المتجر} · {النقاط} · {المديونية} · {الكوبون}</span></label>
        <div class="card flat stack" style="gap:4px;padding:10px 12px"><span class="xs muted">معاينة مباشرة للرسالة قبل الإرسال</span><div id="camp-prev" class="small" style="white-space:pre-line"></div></div>
        <div class="err" id="campe"></div><div class="row"><button class="btn primary" type="submit">إنشاء وتجهيز قائمة الإرسال</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div></form>`, true);
      const f = $('#campf', d);
      const prevEl = $('#camp-prev', d);
      const renderPrev = () => {
        const sample = (f.template.value || '')
          .replaceAll('{الاسم}', 'أحمد')
          .replaceAll('{المتجر}', DK.B?.businessName || 'دكان')
          .replaceAll('{النقاط}', '120')
          .replaceAll('{المديونية}', '0')
          .replaceAll('{الكوبون}', f.couponCode.value || '—');
        prevEl.textContent = sample || '—';
      };
      f.template.oninput = renderPrev;
      f.couponCode.onchange = renderPrev;
      renderPrev();
      f.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api('/api/campaigns', { method: 'POST', body: { title: f.title.value, segment: f.segment.value, couponCode: f.couponCode.value, template: f.template.value } });
          d.close(); toast('تم تجهيز الحملة'); growTab = 'campaigns'; P.campaigns(main);
        } catch (x) { $('#campe', d).textContent = err(x); }
      };
    };
  };

  // ------------------------------------------------------------------ Cloud Sync & Demo Studio (#cloud)
  const DEMO_PROFILES = [
    { key: 'supermarket', title: 'سوبر ماركت وبقالة', desc: 'أصناف غذائية، باركود، عروض وكوبونات وباقة إفطار، عملاء VIP وموردين.', img: '/images/vertical_supermarket_pos.webp' },
    { key: 'restaurant', title: 'مطعم وكافيه', desc: 'وجبات ومشروبات، وصفات مرتبطة بالمخزون، طاولات وشاشة مطبخ.', img: '/images/vertical_restaurant_kds.webp' },
    { key: 'spice_shop', title: 'عطارة وأوزان', desc: 'بهارات ومكسرات بالجرام والكيلو وربع/نصف كيلو وأسعار جملة وقطاعي.', img: '/images/vertical_spice_scale.webp' },
    { key: 'retail_electronics', title: 'ملابس وإلكترونيات', desc: 'إكسسوارات ومستلزمات بالباركود مع كوبونات وباقات وأوامر شراء.', img: '/images/hero_dukkan_erp.webp' },
  ];

  let brRange = '30d';
  let brFilterId = '';
  const ORIGIN_LBL = { manual: ['يدوية', 'info'], scheduled: ['تلقائية', 'good'], pre_restore: ['قبل الاستعادة', 'warn'], pre_demo: ['قبل التجربة', 'warn'], legacy: ['قديمة', 'off'] };
  const fmtBytes = (n) => {
    const b = Number(n) || 0;
    if (b >= 1048576) return `${(b / 1048576).toFixed(2)} MB`;
    if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${b} B`;
  };
  const rangeDates = (r) => {
    const now = new Date();
    const end = now.toISOString();
    if (r === 'today') {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
      return { from: start, to: end };
    }
    if (r === '7d') return { from: new Date(Date.now() - 7 * 864e5).toISOString(), to: end };
    if (r === '30d') return { from: new Date(Date.now() - 30 * 864e5).toISOString(), to: end };
    return { from: '', to: '' };
  };

  P.cloud = async function (main) {
    const cState = window.DKCloud?.getState?.() || { signedIn: false };
    const autoCfg = window.DKCloud?.getAutoSyncConfig?.() || cState.autoSync || { enabled: false, intervalMin: 15 };
    let backups = [];
    if (cState.signedIn) {
      backups = await window.DKCloud.listBackups().catch(() => []);
    }
    const { from: brFrom, to: brTo } = rangeDates(brRange);
    const brQs = new URLSearchParams();
    if (brFrom) brQs.set('from', brFrom);
    if (brTo) brQs.set('to', brTo);
    if (brFilterId) brQs.set('branchId', brFilterId);
    const brUrl = `/api/branches/summary${brQs.toString() ? `?${brQs.toString()}` : ''}`;

    const [syncSt, devRes, pairRes, whRes, branchRes, localBkRes, netInfo] = await Promise.all([
      api('/api/sync/status').catch(() => null),
      DK.owner() ? api('/api/sync/devices').catch(() => ({ devices: [] })) : Promise.resolve({ devices: [] }),
      DK.owner() ? api('/api/sync/pair/codes').catch(() => ({ codes: [] })) : Promise.resolve({ codes: [] }),
      api('/api/erp/warehouses').catch(() => ({ items: [] })),
      (DK.owner() || DK.can?.('reports')) ? api(brUrl).catch(() => null) : Promise.resolve(null),
      DK.owner() ? api('/api/backups').catch(() => ({ backups: [], retentionDays: 14 })) : Promise.resolve({ backups: [], retentionDays: 14 }),
      api('/api/system/network').catch(() => null),
    ]);
    const devices = devRes.devices || [];
    const activeCodes = pairRes.codes || [];
    const localBackups = localBkRes?.backups || [];
    const retentionDays = Number(localBkRes?.retentionDays) || 14;
    const warehouses = (Array.isArray(whRes?.items) && whRes.items.length ? whRes.items : [{ id: 'wh-main', code: 'MAIN', name: 'المخزن الرئيسي' }]).filter((w) => w && w.active !== false);
    const whMap = new Map(warehouses.map((w) => [w.id, w]));
    const whLabel = (id) => {
      const w = whMap.get(id || warehouses[0]?.id || 'wh-main');
      return w ? w.name : (id || 'المخزن الرئيسي');
    };
    const whOptions = warehouses.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}${w.code ? ` (${esc(w.code)})` : ''}</option>`).join('');
    const branches = branchRes?.branches || [];
    const selectedBranch = branchRes?.selectedBranch || null;
    const displayBranches = selectedBranch ? [selectedBranch] : branches;
    const brTotals = selectedBranch ? {
      salesCount: selectedBranch.salesCount,
      revenue: selectedBranch.revenue,
      profit: selectedBranch.profit,
      marginPct: selectedBranch.marginPct,
      avgBasket: selectedBranch.avgBasket,
      stockUnits: selectedBranch.stockUnits,
      inventoryValue: selectedBranch.inventoryValue,
      lowStockCount: selectedBranch.lowStockCount,
      deadStockCount: selectedBranch.deadStockCount,
      devices: selectedBranch.devices,
    } : (branchRes?.totals || {});
    const maxBranchRev = Math.max(1, ...branches.map((b) => Number(b.revenue) || 0));
    const aggTopMap = new Map();
    const aggReorderMap = new Map();
    for (const br of displayBranches) {
      for (const tp of br.topProducts || []) {
        const cur = aggTopMap.get(tp.id) || { id: tp.id, name: tp.name, qty: 0, revenue: 0 };
        cur.qty += Number(tp.qty) || 0;
        cur.revenue += Number(tp.revenue) || 0;
        aggTopMap.set(tp.id, cur);
      }
      for (const rl of br.reorderList || []) {
        const cur = aggReorderMap.get(rl.id) || { ...rl, branch: br.name };
        if (Number(rl.deficit) >= Number(cur.deficit)) aggReorderMap.set(rl.id, { ...rl, branch: br.name });
      }
    }
    const topProducts = [...aggTopMap.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 6);
    const reorderItems = [...aggReorderMap.values()].sort((a, b) => b.deficit - a.deficit).slice(0, 6);
    const money = (n) => `${num(n)} ${esc(DK.B?.currency || '')}`.trim();
    const safeQr = (svg) => {
      const s = String(svg || '').trim();
      return s.startsWith('<svg') && !/<script|on\w+=/i.test(s) ? s : '';
    };
    const localSync = window.DKSync?.getState?.() || {};

    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div>
          <h1>المزامنة السحابية والتجربة السريعة</h1>
          <p class="muted small" style="margin:0">تحكم في النسخ السحابي التفاضلي عبر Google/Firebase، إقران أجهزة الكاشير والفروع، ومراجعة تعارضات الأسعار.</p>
        </div>
        <div class="row wrap" style="gap:8px">
          <button class="btn soft" id="sync-open-drawer" type="button">درج الطابور والتعارضات${(syncSt?.conflicts || localSync.pendingCount) ? ` (${num((syncSt?.conflicts || 0) + (localSync.pendingCount || 0))})` : ''}</button>
          <button class="btn" id="sync-pair-browser" type="button">إقران هذا المتصفح</button>
        </div>
      </div>

      <section class="card stack">
        <div class="row wrap">
          <div>
            <h2 style="margin:0">النسخ الاحتياطي السحابي التفاضلي (Cloud Firestore)</h2>
            <p class="small muted" style="margin:2px 0 0">تبقى بياناتك الأساسية في SQLite المحلية السريعة، وترفع المزامنة التفاضلية السجلات الجديدة أو المعدّلة فقط لتوفير حصة الكتابة السحابية.</p>
          </div>
          <span class="spacer"></span>
          ${cState.signedIn ? `<span class="pill good">${esc(cState.email)}</span>` : '<span class="pill off">غير متصل</span>'}
        </div>
        <div class="row wrap" style="align-items:center">
          ${cState.signedIn
            ? `<button class="btn primary" id="cl-sync" type="button">مزامنة تفاضلية الآن</button><button class="btn soft" id="cl-diag" type="button">فحص اتصال Firestore الحي</button><button class="btn" id="cl-out" type="button">تسجيل خروج من Google</button>`
            : `<button class="btn primary" id="cl-in" type="button">تسجيل الدخول عبر Google لربط السحابة</button>`}
          <a class="btn" href="/api/backup" download>تنزيل نسخة SQLite/JSON محلية</a>
        </div>
        ${cState.signedIn ? `<div class="card flat stack" style="gap:8px;padding:12px">
          <div class="row wrap" style="gap:12px;align-items:center">
            <label class="row small" style="gap:8px;cursor:pointer;font-weight:600"><input type="checkbox" id="cl-auto-toggle" ${autoCfg.enabled ? 'checked' : ''}> <span>مزامنة تفاضلية تلقائية في الخلفية</span></label>
            <label class="row xs muted" style="gap:6px">الفاصل:
              <select id="cl-auto-interval" class="btn xs" style="min-height:30px;padding:2px 8px">
                <option value="15" ${Number(autoCfg.intervalMin) === 15 ? 'selected' : ''}>كل 15 دقيقة</option>
                <option value="30" ${Number(autoCfg.intervalMin) === 30 ? 'selected' : ''}>كل 30 دقيقة</option>
                <option value="60" ${Number(autoCfg.intervalMin) === 60 ? 'selected' : ''}>كل 60 دقيقة</option>
              </select>
            </label>
            <span class="spacer"></span>
            <label class="row xs muted" style="gap:6px;cursor:pointer"><input type="checkbox" id="cl-force-full"> <span>رفع كامل (تجاهل ذاكرة الفروق)</span></label>
          </div>
          ${autoCfg.quotaPaused ? `<div class="notice warn small">تم إيقاف المزامنة التلقائية مؤقتًا لحماية حصة Firestore اليومية (${esc(autoCfg.lastError || 'Quota exceeded')}). يمكنك إعادة تفعيلها لاحقًا أو الترقية لباقة أعلى.</div>`
            : autoCfg.lastRunAt ? `<div class="xs muted">آخر مزامنة تلقائية: <b>${sdt(autoCfg.lastRunAt)}</b> · كُتب ${num(autoCfg.lastWritten || 0)} · تخطي ${num(autoCfg.lastSkipped || 0)} غير متغير${autoCfg.lastError ? ` · خطأ: ${esc(autoCfg.lastError)}` : ''}</div>`
              : `<div class="xs muted">تعمل فقط عند الاتصال بالإنترنت وظهور التبويب، وتُرفع السجلات المتغيرة فقط لتقليل استهلاك الحصة.</div>`}
        </div>` : ''}
        <div id="cl-delta-out"></div>
        <div class="err" id="cl-err"></div>
        <div id="cl-diag-out"></div>
        ${cState.signedIn ? (backups.length ? `<div class="table-wrap"><table><thead><tr><th>التسمية</th><th>ملخص</th><th>الأصناف</th><th>المبيعات</th><th>الوقت</th></tr></thead><tbody>${backups.map((b) => `<tr><td><b>${esc(b.label)}</b></td><td class="small muted">${esc(b.summaryNote)}</td><td class="num">${num(b.productsCount)}</td><td class="num">${num(b.salesCount)}</td><td class="small">${b.createdAt ? sdt(b.createdAt) : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="small muted" style="margin:0">لم يتم رفع أي نسخة سحابية بعد. اضغط «مزامنة تفاضلية الآن» لحفظ أول لقطة من بياناتك.</p>') : ''}
      </section>

      ${DK.owner() ? `<section class="card stack">
        <div class="row wrap" style="gap:8px;align-items:center">
          <div>
            <h2 style="margin:0">النسخ الاحتياطي التلقائي والاستعادة الآمنة (SHA-256)</h2>
            <p class="small muted" style="margin:2px 0 0">يُحتفظ بالنسخ تلقائيًا لمدة ${num(retentionDays)} يومًا (مع الإبقاء على أحدث 3 نسخ على الأقل)، ويُتحقق من بصمة SHA-256 قبل الاستعادة مع أخذ نسخة أمان مسبقة.</p>
          </div>
          <span class="spacer"></span>
          <button class="btn primary sm" id="bk-create" type="button">إنشاء نسخة فورية</button>
          <a class="btn sm" href="/api/backup.db" download>تنزيل SQLite</a>
        </div>
        <div id="bk-status"></div>
        ${localBackups.length ? `<div class="table-wrap"><table>
          <thead><tr><th>الملف</th><th>المصدر</th><th>الحجم</th><th>الأصناف / المبيعات</th><th>سلامة البصمة</th><th>الوقت</th><th></th></tr></thead>
          <tbody>${localBackups.map((bk) => {
            const og = ORIGIN_LBL[bk.origin] || ORIGIN_LBL.legacy;
            return `<tr>
              <td class="mono xs">${esc(bk.file)}</td>
              <td><span class="pill ${og[1]}">${og[0]}</span></td>
              <td class="num small">${fmtBytes(bk.size)}</td>
              <td class="num small">${bk.products != null ? `${num(bk.products)} / ${num(bk.sales || 0)}` : '—'}</td>
              <td>${bk.hasManifest ? `<span class="pill good" title="${esc(bk.sha256 || '')}">موثقة ✓</span>` : '<span class="pill off">بدون بصمة</span>'}</td>
              <td class="small">${sdt(bk.at)}</td>
              <td><div class="row nowrap" style="gap:4px">
                <button class="btn xs" type="button" data-bk-verify="${esc(bk.file)}">فحص</button>
                <a class="btn xs" href="/api/backups/${encodeURIComponent(bk.file)}" download>تنزيل</a>
                <button class="btn xs warn" type="button" data-bk-restore="${esc(bk.file)}">استعادة</button>
              </div></td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>` : '<p class="small muted" style="margin:0">لا توجد نسخ محلية محفوظة بعد. اضغط «إنشاء نسخة فورية» لأخذ أول لقطة موثقة.</p>'}
      </section>` : ''}

      ${netInfo ? `<section class="card stack">
        <div class="row wrap" style="gap:16px;align-items:center">
          ${safeQr(netInfo.qrSvg) ? `<div style="background:#fff;padding:8px;border:1px solid var(--line);border-radius:10px;line-height:0">${safeQr(netInfo.qrSvg)}</div>` : ''}
          <div class="stack" style="gap:8px;flex:1;min-width:240px">
            <div class="row wrap" style="gap:8px;align-items:center">
              <h2 style="margin:0">تشغيل المحل على أكثر من جهاز (الشبكة المحلية)</h2>
              <span class="pill ${netInfo.lanEnabled ? 'good' : 'warn'}">${netInfo.lanEnabled ? 'مفتوح لأجهزة المحل' : 'محلي فقط'}</span>
            </div>
            <p class="small muted" style="margin:0">افتح الرابط التالي أو امسح رمز QR من أي موبايل أو تابلت أو جهاز كاشير آخر على نفس الواي فاي للعمل معًا فورًا على نفس قاعدة البيانات والفواتير.</p>
            <div class="row wrap" style="gap:8px;align-items:center">
              <code class="ltr mono" id="lan-primary-url" style="padding:6px 10px;background:var(--bg);border:1px solid var(--line);border-radius:8px;font-weight:700;font-size:14px">${esc(netInfo.joinUrl || netInfo.primaryUrl)}</code>
              <button class="btn primary sm" id="copy-lan-url" type="button">نسخ رابط الشبكة</button>
              <a class="btn sm" href="#team">إدارة حسابات الموظفين</a>
              <a class="btn sm soft" href="/guide" target="_blank" rel="noopener">دليل التثبيت وتشغيل الأجهزة</a>
            </div>
            ${Array.isArray(netInfo.urls) && netInfo.urls.length > 1 ? `<div class="row wrap" style="gap:6px;align-items:center"><span class="xs muted">عناوين أخرى متاحة:</span>${netInfo.urls.map((u) => `<button class="btn xs" type="button" data-copy-lan="${esc(u.joinUrl || u.url)}" title="${esc(u.name)}">${esc(u.ip)}</button>`).join('')}</div>` : ''}
            <span class="xs muted">في حال لم يفتح الرابط من جهاز آخر على Windows، اسمح بالمنفذ <span class="mono">${num(netInfo.port || 3000)}</span> داخل جدار حماية Windows (Firewall).</span>
          </div>
        </div>
      </section>` : ''}

      ${syncSt ? `<section class="card stack">
        <div class="row wrap">
          <div>
            <h2 style="margin:0">مزامنة الأجهزة والفروع (محرك الأحداث بصلاحيات RBAC)</h2>
            <p class="small muted" style="margin:2px 0 0">يدمج حركات المخزون تلقائيًا ويوقف تعارضات الأسعار لمراجعة المالك قبل اعتمادها، مع دعم ربط كل جهاز بفرع محدد.</p>
          </div>
          <span class="spacer"></span>
          <span class="pill good">مفعّل (${num(syncSt.devices || 0)} جهاز · ${num(syncSt.pairedDevices || 0)} مقترن)</span>
        </div>
        <div class="grid4">
          <div class="kpi accent"><span class="lbl2">أحداث مطبّقة</span><span class="val">${num(syncSt.applied || 0)}</span></div>
          <div class="kpi ${syncSt.queued ? 'warn' : ''}"><span class="lbl2">بانتظار المراجعة</span><span class="val">${num(syncSt.queued || 0)}</span></div>
          <div class="kpi ${syncSt.conflicts ? 'warn' : ''}"><span class="lbl2">تعارضات الأسعار</span><span class="val">${num(syncSt.conflicts || 0)}</span></div>
          <div class="kpi"><span class="lbl2">مؤشر الخادم</span><span class="val mono">#${num(syncSt.cursor || 0)}</span></div>
        </div>
        <div class="row wrap" style="gap:8px">
          <button class="btn sm soft" id="sync-review-conflicts" type="button">${syncSt.conflicts ? `مراجعة تعارضات الأسعار (${num(syncSt.conflicts)})` : 'فتح درج الطابور والتعارضات'}</button>
          ${syncSt.queued && DK.owner() ? `<button class="btn sm" id="sync-apply-pending" type="button">إعادة تطبيق الأحداث المعلقة (${num(syncSt.queued)})</button>` : ''}
        </div>
        ${DK.owner() ? `<div class="stack" style="border-top:1px solid var(--line);padding-top:12px">
          <h3 style="margin:0;font-size:15px">ربط جهاز كاشير أو فرع جديد</h3>
          <form id="sync-pair-form" class="row wrap" style="gap:8px;align-items:end">
            <label class="field" style="min-width:170px">اسم الجهاز<input name="label" required placeholder="مثال: كاشير الباب الرئيسي"></label>
            <label class="field" style="min-width:150px">الدور<select name="role"><option value="cashier">كاشير (مبيعات فقط)</option><option value="senior">كاشير أول</option><option value="stock">أمين مخزن</option></select></label>
            <label class="field" style="min-width:160px">الفرع / المخزن<select name="warehouseId">${whOptions}</select></label>
            <button class="btn primary sm" id="sync-gen-code" type="button">توليد كود إقران + QR</button>
            <button class="btn sm" type="submit">توليد رمز جهاز مباشر</button>
          </form>
          <div id="sync-token-out"></div>
          ${activeCodes.length ? `<div class="table-wrap"><table><thead><tr><th>أكواد الإقران النشطة</th><th>الدور</th><th>الفرع</th><th>تنتهي في</th><th></th></tr></thead><tbody>
            ${activeCodes.map((c) => `<tr><td><b>${esc(c.label)}</b></td><td class="small">${esc(c.role)}</td><td class="small">${esc(whLabel(c.warehouseId))}</td><td class="small">${sdt(c.expiresAt)}</td><td><button class="btn xs danger" type="button" data-code-revoke="${esc(c.id)}">إلغاء الكود</button></td></tr>`).join('')}
          </tbody></table></div>` : ''}
          ${devices.length ? `<div class="table-wrap"><table><thead><tr><th>الجهاز</th><th>المعرّف</th><th>الدور</th><th>الفرع</th><th>الحالة</th><th>آخر مزامنة</th><th></th></tr></thead><tbody>
            ${devices.map((d) => `<tr><td><b>${esc(d.label)}</b></td><td class="mono xs">${esc(d.id)}</td><td class="small">${esc(d.role)}</td><td class="small">${esc(whLabel(d.warehouseId))}</td><td>${d.revoked ? '<span class="pill bad">ملغى</span>' : d.paired ? '<span class="pill good">مقترن</span>' : '<span class="pill off">غير مقترن</span>'}</td><td class="small">${d.lastSeenAt ? sdt(d.lastSeenAt) : '—'}</td><td>${!d.revoked && d.paired ? `<button class="btn xs danger" type="button" data-dev-revoke="${esc(d.id)}">إلغاء الرمز</button>` : ''}</td></tr>`).join('')}
          </tbody></table></div>` : '<p class="small muted" style="margin:0">لا توجد أجهزة كاشير مربوطة بعد.</p>'}
        </div>` : ''}
      </section>` : ''}

      ${branches.length ? `<section class="card stack">
        <div class="row wrap" style="gap:8px;align-items:center">
          <div>
            <h2 style="margin:0">ملخص الفروع الموحّد وتحليلات الربحية</h2>
            <p class="small muted" style="margin:2px 0 0">مقارنة المبيعات والهوامش ومتوسط السلة والنواقص والمخزون الراكد عبر الفروع.</p>
          </div>
          <span class="spacer"></span>
          <div class="tabs" role="tablist" style="margin:0">
            ${[['today', 'اليوم'], ['7d', '7 أيام'], ['30d', '30 يوم'], ['all', 'الكل']].map(([k, lbl]) => `<button type="button" role="tab" data-br-range="${k}" aria-selected="${brRange === k}">${lbl}</button>`).join('')}
          </div>
          ${branches.length > 1 ? `<select id="br-filter" class="btn sm" style="min-height:34px;padding:4px 8px">
            <option value="">كل الفروع</option>
            ${branches.map((b) => `<option value="${esc(b.id)}" ${brFilterId === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}
          </select>` : ''}
          <button class="btn sm" id="br-refresh" type="button">تحديث</button>
        </div>

        <div class="grid4">
          <div class="kpi accent"><span class="lbl2">إجمالي الإيراد</span><span class="val">${money(brTotals.revenue || 0)}</span><span class="sub">${num(brTotals.salesCount || 0)} فاتورة</span></div>
          <div class="kpi"><span class="lbl2">مجمل الربح</span><span class="val">${money(brTotals.profit || 0)}</span><span class="sub">هامش ${num(brTotals.marginPct || 0)}%</span></div>
          <div class="kpi"><span class="lbl2">متوسط السلة</span><span class="val">${money(brTotals.avgBasket || 0)}</span><span class="sub">${num(brTotals.devices || 0)} جهاز مقترن</span></div>
          <div class="kpi ${Number(brTotals.lowStockCount) > 0 ? 'warn' : ''}"><span class="lbl2">نواقص المخزون</span><span class="val">${num(brTotals.lowStockCount || 0)}</span><span class="sub">راكد: ${num(brTotals.deadStockCount || 0)} صنف</span></div>
        </div>

        ${branches.length > 1 ? `<div class="stack" style="gap:6px">
          <span class="xs muted" style="font-weight:600">مقارنة إيراد الفروع</span>
          ${branches.map((b) => {
            const pct = Math.max(2, Math.round(((Number(b.revenue) || 0) / maxBranchRev) * 100));
            return `<div class="row" style="gap:10px;align-items:center">
              <span class="small" style="min-width:130px;font-weight:600">${esc(b.name)}</span>
              <div style="flex:1;height:12px;background:var(--bg-soft, #f1f5f9);border-radius:6px;overflow:hidden"><div style="width:${pct}%;height:100%;background:var(--accent, #059669);border-radius:6px"></div></div>
              <span class="mono small" style="min-width:110px;text-align:end">${money(b.revenue)}</span>
            </div>`;
          }).join('')}
        </div>` : ''}

        <div class="table-wrap"><table>
          <thead><tr><th>الفرع</th><th>الفواتير</th><th>الإيراد</th><th>الربح / الهامش</th><th>متوسط السلة</th><th>قيمة المخزون</th><th>نواقص / راكد</th><th>أجهزة</th></tr></thead>
          <tbody>
            ${displayBranches.map((b) => `<tr>
              <td><b>${esc(b.name)}</b>${b.code ? ` <span class="xs muted mono">${esc(b.code)}</span>` : ''}</td>
              <td class="num">${num(b.salesCount)}</td>
              <td class="num">${money(b.revenue)}</td>
              <td class="num">${money(b.profit)} <span class="xs muted">(${num(b.marginPct || 0)}%)</span></td>
              <td class="num">${money(b.avgBasket || 0)}</td>
              <td class="num">${money(b.inventoryValue)}</td>
              <td class="num"><span class="${b.lowStockCount ? 'pill warn' : 'muted'}">${num(b.lowStockCount || 0)}</span> / <span class="xs muted">${num(b.deadStockCount || 0)}</span></td>
              <td class="num">${num(b.devices)}</td>
            </tr>`).join('')}
          </tbody>
        </table></div>

        <div class="grid2" style="gap:12px">
          <div class="card flat stack" style="gap:8px;padding:12px">
            <h3 style="margin:0;font-size:14px">الأصناف الأعلى إيرادًا</h3>
            ${topProducts.length ? `<div class="list">${topProducts.map((tp) => `<div><div class="grow"><b>${esc(tp.name)}</b><div class="xs muted">الكمية المباعة: ${num(tp.qty)}</div></div><span class="mono small"><b>${money(tp.revenue)}</b></span></div>`).join('')}</div>` : '<p class="xs muted" style="margin:0">لا توجد مبيعات في الفترة المحددة.</p>'}
          </div>
          <div class="card flat stack" style="gap:8px;padding:12px">
            <h3 style="margin:0;font-size:14px">قائمة إعادة الطلب المقترحة</h3>
            ${reorderItems.length ? `<div class="list">${reorderItems.map((rl) => `<div><div class="grow"><b>${esc(rl.name)}</b><div class="xs muted">${esc(rl.branch || '')} · الرصيد ${num(rl.stock)} من حد ${num(rl.minStock)}</div></div><span class="pill warn">عجز ${num(rl.deficit)}</span></div>`).join('')}</div>` : '<p class="xs muted" style="margin:0">كل الأصناف فوق حد الأمان حاليًا ✓</p>'}
          </div>
        </div>
      </section>` : ''}

      <section class="card stack">
        <div>
          <h2 style="margin:0">استوديو التجربة السريعة (بيانات عربية واقعية)</h2>
          <p class="small muted" style="margin:2px 0 0">مثالي لتجربة النظام أو عرضه أمام عميل جديد. سيتم أخذ نسخة احتياطية تلقائية قبل تحميل البيانات التجريبية.</p>
        </div>
        <div class="demo-grid">
          ${DEMO_PROFILES.map((d) => `<div class="demo-card">
            <img src="${d.img}" alt="${esc(d.title)}" referrerpolicy="no-referrer" loading="lazy">
            <b>${esc(d.title)}</b>
            <p class="xs muted" style="margin:0;flex:1">${esc(d.desc)}</p>
            <button class="btn sm soft" type="button" data-demo="${d.key}">تحميل نموذج ${esc(d.title)}</button>
          </div>`).join('')}
        </div>
      </section>
    </div>`;

    if ($('#copy-lan-url', main)) {
      $('#copy-lan-url', main).onclick = () => {
        const u = $('#lan-primary-url', main)?.textContent || '';
        if (u) copyText(u, 'تم نسخ رابط الشبكة المحلية ✓');
      };
    }
    $$('[data-copy-lan]', main).forEach((b) => (b.onclick = () => {
      const u = b.dataset.copyLan || '';
      if (u) copyText(u, `تم نسخ ${u}`);
    }));
    if ($('#sync-open-drawer', main)) {
      $('#sync-open-drawer', main).onclick = () => {
        if (window.DKSync?.openDrawer) window.DKSync.openDrawer(syncSt?.conflicts ? 'conflicts' : 'pending');
        else toast('محرك المزامنة المحلية غير محمّل بعد');
      };
    }
    if ($('#sync-review-conflicts', main)) {
      $('#sync-review-conflicts', main).onclick = () => {
        if (window.DKSync?.openDrawer) window.DKSync.openDrawer(syncSt?.conflicts ? 'conflicts' : 'pending');
        else toast('محرك المزامنة المحلية غير محمّل بعد');
      };
    }
    if ($('#sync-pair-browser', main)) {
      $('#sync-pair-browser', main).onclick = () => {
        if (window.DKSync?.openClaimDialog) window.DKSync.openClaimDialog();
        else toast('محرك المزامنة المحلية غير محمّل بعد');
      };
    }
    if ($('#br-refresh', main)) {
      $('#br-refresh', main).onclick = () => P.cloud(main);
    }
    $$('[data-br-range]', main).forEach((b) => (b.onclick = () => {
      brRange = b.dataset.brRange || '30d';
      P.cloud(main);
    }));
    if ($('#br-filter', main)) {
      $('#br-filter', main).onchange = (e) => {
        brFilterId = e.currentTarget.value || '';
        P.cloud(main);
      };
    }
    if ($('#cl-auto-toggle', main)) {
      $('#cl-auto-toggle', main).onchange = (e) => {
        const enabled = Boolean(e.currentTarget.checked);
        const intervalMin = Number($('#cl-auto-interval', main)?.value) || 15;
        window.DKCloud?.setAutoSyncConfig?.({ enabled, intervalMin, resetQuotaPause: enabled });
        toast(enabled ? `تم تفعيل المزامنة التلقائية كل ${intervalMin} دقيقة` : 'تم إيقاف المزامنة التلقائية');
        P.cloud(main);
      };
    }
    if ($('#cl-auto-interval', main)) {
      $('#cl-auto-interval', main).onchange = (e) => {
        const intervalMin = Number(e.currentTarget.value) || 15;
        window.DKCloud?.setAutoSyncConfig?.({ intervalMin });
        toast(`تم ضبط الفاصل على ${intervalMin} دقيقة`);
      };
    }
    if ($('#bk-create', main)) {
      $('#bk-create', main).onclick = async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const r = await api('/api/backups', { method: 'POST', body: {} });
          toast(`تم إنشاء النسخة الاحتياطية: ${r.file}`);
          P.cloud(main);
        } catch (x) {
          toast(err(x));
          btn.disabled = false;
        }
      };
    }
    $$('[data-bk-verify]', main).forEach((b) => (b.onclick = async () => {
      const file = b.dataset.bkVerify;
      const out = $('#bk-status', main);
      try {
        const r = await api(`/api/backups/${encodeURIComponent(file)}/verify`, { method: 'POST', body: {} });
        if (out) out.innerHTML = `<div class="notice good small">النسخة <b>${esc(r.file)}</b> سليمة ✓ · ${num(r.products)} صنف · ${num(r.sales)} فاتورة · ${r.verifiedManifest ? 'بصمة SHA-256 مطابقة' : 'البنية سليمة (بدون manifest قديم)'}</div>`;
      } catch (x) {
        if (out) out.innerHTML = `<div class="notice bad small">${esc(err(x))}</div>`;
      }
    }));
    $$('[data-bk-restore]', main).forEach((b) => (b.onclick = () => {
      const file = b.dataset.bkRestore;
      const dlg = dialog(`<form id="bk-rf" class="stack">
        <h2 style="margin:0">تأكيد استعادة النسخة الاحتياطية</h2>
        <p class="small muted" style="margin:0">سيتم أخذ نسخة أمان تلقائية من بياناتك الحالية قبل استبدالها بالملف <b class="mono">${esc(file)}</b>، وسيُطلب تسجيل الدخول مجددًا بعد الاستعادة.</p>
        <label class="field">اكتب كلمة <b>استعادة</b> للتأكيد:<input id="bk-confirm-word" required autocomplete="off" placeholder="استعادة"></label>
        <div class="err" id="bk-re"></div>
        <div class="row"><button class="btn danger" type="submit">تنفيذ الاستعادة</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
      </form>`);
      $('#bk-rf', dlg).onsubmit = async (ev) => {
        ev.preventDefault();
        if ($('#bk-confirm-word', dlg).value.trim() !== 'استعادة') {
          $('#bk-re', dlg).textContent = 'اكتب كلمة «استعادة» مطابقة تمامًا.';
          return;
        }
        try {
          const r = await api('/api/restore', { method: 'POST', body: { file } });
          dlg.close();
          toast(`تمت الاستعادة بنجاح (${r.products} صنف · نسخة الأمان: ${r.safetyFile || 'محفوظة'})`);
          setTimeout(() => location.reload(), 900);
        } catch (x) {
          $('#bk-re', dlg).textContent = err(x);
        }
      };
    }));
    if ($('#sync-apply-pending', main)) {
      $('#sync-apply-pending', main).onclick = async () => {
        try {
          const r = await api('/api/sync/apply-pending', { method: 'POST', body: {} });
          toast(`تم تطبيق ${r.applied} حدث · متبقٍ ${r.remaining}`);
          P.cloud(main);
        } catch (x) { toast(err(x)); }
      };
    }
    if ($('#sync-gen-code', main)) {
      $('#sync-gen-code', main).onclick = async () => {
        const f = $('#sync-pair-form', main);
        if (!f) return;
        const label = (f.label.value || '').trim();
        if (!label) { f.label.focus(); toast('أدخل اسم الجهاز أولاً'); return; }
        const btn = $('#sync-gen-code', main);
        btn.disabled = true;
        try {
          const r = await api('/api/sync/pair/code', {
            method: 'POST',
            body: { label, role: f.role.value, warehouseId: f.warehouseId.value },
          });
          const svgMarkup = safeQr(r.qrSvg);
          $('#sync-token-out', main).innerHTML = `<div class="notice good small stack" style="gap:10px">
            <div class="row wrap" style="gap:16px;align-items:center">
              ${svgMarkup ? `<div style="background:#fff;padding:8px;border:1px solid var(--line);border-radius:8px;line-height:0">${svgMarkup}</div>` : ''}
              <div class="stack" style="gap:6px;flex:1;min-width:200px">
                <b>كود الإقران (صالح لمدة 10 دقائق · استخدام واحد):</b>
                <div class="mono ltr" style="font-size:28px;font-weight:800;letter-spacing:0.18em;color:var(--ink)">${esc(r.code)}</div>
                <span class="xs muted">الفرع: <b>${esc(whLabel(r.warehouseId))}</b> · ينتهي في: ${sdt(r.expiresAt)}</span>
                <div class="row wrap" style="gap:6px">
                  <button class="btn xs" type="button" id="copy-pair-code">نسخ الكود</button>
                  <button class="btn xs soft" type="button" id="copy-pair-url">نسخ رابط الإقران</button>
                </div>
              </div>
            </div>
          </div>`;
          $('#copy-pair-code', main).onclick = () => copyText(String(r.code || ''), 'تم نسخ كود الإقران');
          $('#copy-pair-url', main).onclick = () => copyText(String(r.pairingUrl || ''), 'تم نسخ رابط الإقران');
          toast('تم توليد كود الإقران ورمز QR');
          f.label.value = '';
        } catch (x) {
          toast(err(x));
        } finally {
          btn.disabled = false;
        }
      };
    }
    if ($('#sync-pair-form', main)) {
      $('#sync-pair-form', main).onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target;
        try {
          const r = await api('/api/sync/devices', { method: 'POST', body: { label: f.label.value, role: f.role.value, warehouseId: f.warehouseId.value } });
          $('#sync-token-out', main).innerHTML = `<div class="notice good small stack" style="gap:4px">
            <b>تم إنشاء رمز الجهاز بنجاح (يُعرض مرة واحدة فقط):</b>
            <code class="ltr mono" style="word-break:break-all">${esc(r.token)}</code>
            <span class="xs muted">معرّف الجهاز: <span class="mono">${esc(r.device.id)}</span> · الفرع: <b>${esc(whLabel(r.device.warehouseId))}</b> · أرسله في الترويسة <span class="mono">X-Sync-Device-Token</span></span>
          </div>`;
          toast('تم ربط جهاز الكاشير بنجاح');
        } catch (x) { toast(err(x)); }
      };
    }
    $$('[data-code-revoke]', main).forEach((b) => (b.onclick = async () => {
      try {
        await api(`/api/sync/pair/codes/${encodeURIComponent(b.dataset.codeRevoke)}`, { method: 'DELETE', body: {} });
        toast('تم إلغاء كود الإقران');
        P.cloud(main);
      } catch (x) { toast(err(x)); }
    }));
    $$('[data-dev-revoke]', main).forEach((b) => (b.onclick = async () => {
      try {
        await api(`/api/sync/devices/${encodeURIComponent(b.dataset.devRevoke)}`, { method: 'DELETE', body: {} });
        toast('تم إلغاء رمز الجهاز');
        P.cloud(main);
      } catch (x) { toast(err(x)); }
    }));
    if ($('#cl-in', main)) {
      $('#cl-in', main).onclick = async (e) => {
        e.currentTarget.disabled = true;
        $('#cl-err', main).textContent = '';
        try { await window.DKCloud.signIn(); toast('تم ربط حساب Google بالسحابة'); P.cloud(main); }
        catch (x) { $('#cl-err', main).textContent = err(x); e.currentTarget.disabled = false; }
      };
    }
    if ($('#cl-out', main)) {
      $('#cl-out', main).onclick = async () => { await window.DKCloud.signOut(); toast('تم تسجيل الخروج من السحابة'); P.cloud(main); };
    }
    if ($('#cl-diag', main)) {
      $('#cl-diag', main).onclick = async (e) => {
        const btn = e.currentTarget;
        const out = $('#cl-diag-out', main);
        btn.disabled = true;
        out.innerHTML = '<div class="notice small">جاري فحص القراءة والكتابة والاستعلام على قاعدة Firestore الحقيقية…</div>';
        try {
          const r = await window.DKCloud.runDiagnostics();
          out.innerHTML = `<div class="notice ${r.ok ? 'good' : 'warn'} small stack" style="gap:4px">
            <b>نتيجة الفحص الحي (${esc(r.projectId)} / ${esc(r.databaseId)}): ${r.ok ? 'نجح بالكامل ✓' : 'توجد خطوة فشلت'}</b>
            ${(r.steps || []).map((st) => `<div>${st.ok ? '✓' : '×'} <b>${esc(st.step)}:</b> ${esc(st.detail)}</div>`).join('')}
          </div>`;
        } catch (x) {
          out.innerHTML = `<div class="notice bad small">${esc(err(x))}</div>`;
        } finally {
          btn.disabled = false;
        }
      };
    }
    if ($('#cl-sync', main)) {
      $('#cl-sync', main).onclick = async (e) => {
        const btn = e.currentTarget;
        const forceFull = Boolean($('#cl-force-full', main)?.checked);
        btn.disabled = true;
        btn.textContent = forceFull ? 'جاري الرفع الكامل...' : 'جاري المزامنة التفاضلية...';
        $('#cl-err', main).textContent = '';
        try {
          const r = await window.DKCloud.syncNow(forceFull ? 'رفع كامل من لوحة التحكم' : 'مزامنة تفاضلية من لوحة التحكم', { forceFull });
          const skipped = Number(r.skippedUnchanged) || 0;
          const written = Number(r.writtenCount) || 0;
          toast(`تمت المزامنة: كُتب ${written} سجل · تخطي ${skipped} غير متغير`);
          const deltaEl = $('#cl-delta-out', main);
          if (deltaEl) deltaEl.innerHTML = `<div class="notice good small">المزامنة التفاضلية: تم رفع <b>${num(written)}</b> سجل معدّل/جديد وتخطي <b>${num(skipped)}</b> سجل مطابق لتوفير حصة الكتابة.</div>`;
          P.cloud(main);
        } catch (x) {
          $('#cl-err', main).textContent = err(x);
          btn.disabled = false;
          btn.textContent = 'مزامنة تفاضلية الآن';
        }
      };
    }
    $$('[data-demo]', main).forEach((b) => (b.onclick = () => {
      const prof = DEMO_PROFILES.find((x) => x.key === b.dataset.demo);
      const dlg = dialog(`<div class="stack"><h2 style="margin:0">تحميل بيانات تجريبية: ${esc(prof?.title || '')}</h2><p class="small muted">سيتم حفظ نسخة احتياطية تلقائية من بياناتك الحالية قبل استبدالها ببيانات نموذج «${esc(prof?.title || '')}».</p><div class="row"><button class="btn primary" type="button" id="go-demo">نعم، تحميل النموذج</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div></div>`);
      $('#go-demo', dlg).onclick = async () => {
        dlg.close();
        try {
          const r = await api('/api/demo/load', { method: 'POST', body: { profile: b.dataset.demo } });
          DK.B = await api('/api/basics');
          toast(`تم تحميل ${r.productsCount} صنف و${r.salesCount} فاتورة`);
          location.hash = '#home';
        } catch (x) { toast(err(x)); }
      };
    }));
  };
})();
