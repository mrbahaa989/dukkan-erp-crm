/* دكان ERP — Commercial Growth & Operations Suite (Part 1):
 * - Loyalty Card Modal (P.loyaltyCard)
 * - Promotions Hub (#promotions): Coupons & Product Bundles
 * - Procurement & Supplier Price Comparison (#po)
 */
(function () {
  'use strict';
  const DK = window.DK;
  const { api, $, $$, esc, num, money, toast, dialog, confirmDialog, icon, waLink } = DK;
  const P = (window.DKP = window.DKP || {});
  const cur = () => esc(DK.B?.currency || 'جنيه');
  const err = (e) => (e && e.message) || 'حدث خطأ غير متوقع';
  const sdt = (iso) => (iso ? new Date(iso).toLocaleString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
  const sdate = (iso) => (iso ? new Date(iso).toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  const printHtml = (html, mode = '') => {
    if (P.util?.printHtml) return P.util.printHtml(html, mode);
    const el = $('#print');
    if (!el) return;
    el.className = mode || '';
    el.dir = 'rtl';
    el.innerHTML = html;
    window.print();
  };

  // ------------------------------------------------------------------ Loyalty Card
  P.loyaltyCard = async function (partyId) {
    try {
      const { card } = await api('/api/loyalty/card/' + encodeURIComponent(partyId));
      const tierCls = card.tier === 'ذهبي' ? 'good' : card.tier === 'فضي' ? 'info' : 'warn';
      const pct = Math.min(100, Math.max(0, Number(card.progress) || 0));
      const waMsg = `أهلاً ${card.name}، بطاقة ولائك في ${card.businessName}\nكود التحقق: ${card.code}\nالفئة: ${card.tier}\nرصيد النقاط: ${card.points} نقطة (تساوي ${card.pointsValue} ${card.currency})\nيمكنك متابعة نقاطك في أي وقت من صفحة الولاء باستخدام رقم هاتفك وكود التحقق.`;
      const wa = card.phone ? waLink(card.phone, waMsg) : '';

      const d = dialog(`<div class="stack">
        <div class="row">
          <div>
            <h2 style="margin:0">بطاقة الولاء الرقمية</h2>
            <span class="xs muted">${esc(card.businessName)} · <span class="mono">${esc(card.code)}</span></span>
          </div>
          <span class="spacer"></span>
          <span class="pill ${tierCls}">${esc(card.tier)}</span>
          <button class="btn sm" type="button" data-close aria-label="إغلاق">✕</button>
        </div>

        <div class="card stack" style="background:linear-gradient(135deg,#064e3b,#059669);color:#fff;border:0">
          <div class="row">
            <div>
              <div class="xs" style="opacity:.85">العميل</div>
              <div style="font-size:1.25rem;font-weight:700">${esc(card.name)}</div>
              ${card.phone ? `<div class="xs ltr" style="opacity:.85">${esc(card.phone)}</div>` : ''}
            </div>
            <span class="spacer"></span>
            <div style="text-align:end">
              <div class="xs" style="opacity:.85">رصيد النقاط</div>
              <div style="font-size:1.6rem;font-weight:700" class="num">${num(card.points)}</div>
              <div class="xs" style="opacity:.9">≈ ${num(card.pointsValue)} ${esc(card.currency)}</div>
            </div>
          </div>
          <div>
            <div class="row xs" style="opacity:.9;margin-bottom:4px">
              <span>إجمالي المشتريات: ${num(card.totalSpent)} ${esc(card.currency)} (${num(card.visits)} زيارة)</span>
              <span class="spacer"></span>
              <span>${card.tier === 'ذهبي' ? 'أعلى فئة ✓' : `${pct}% نحو ${num(card.nextGoal)}`}</span>
            </div>
            <div style="height:8px;border-radius:99px;background:rgba(255,255,255,.25);overflow:hidden">
              <div style="width:${pct}%;height:100%;background:#fff"></div>
            </div>
          </div>
        </div>

        <div class="row" style="flex-wrap:wrap;gap:8px">
          ${wa ? `<a class="btn sm primary" href="${esc(wa)}" target="_blank" rel="noopener">${icon('chat')} إرسال واتساب</a>` : ''}
          <button class="btn sm" type="button" id="ly-print">${icon('print')} طباعة البطاقة</button>
          <button class="btn sm soft" type="button" id="ly-pos">${icon('cart')} استبدال في الكاشير</button>
        </div>

        <div>
          <h3 style="margin:0 0 8px">آخر حركات النقاط</h3>
          ${(card.history || []).length ? `<div class="table-wrap"><table>
            <thead><tr><th>الفاتورة</th><th>التاريخ</th><th>الإجمالي</th><th>مكتسب</th><th>مستبدل</th></tr></thead>
            <tbody>${card.history.map((h) => `<tr${h.refunded ? ' style="opacity:.5"' : ''}>
              <td class="mono">S-${esc(h.no)}</td>
              <td class="small">${sdt(h.at)}</td>
              <td class="num">${num(h.total)}</td>
              <td class="num" style="color:var(--good,#059669)">${h.pointsEarned ? `+${num(h.pointsEarned)}` : '—'}</td>
              <td class="num" style="color:var(--bad,#b42318)">${h.pointsRedeemed ? `−${num(h.pointsRedeemed)}` : '—'}</td>
            </tr>`).join('')}</tbody>
          </table></div>` : '<p class="muted small">لا توجد حركات نقاط مسجلة بعد.</p>'}
        </div>
      </div>`);

      $('#ly-print', d).onclick = () => printHtml(
        `<div style="text-align:center;border:2px solid #059669;border-radius:12px;padding:18px;max-width:340px;margin:auto">
          <h2 style="margin:0 0 4px">${esc(card.businessName)}</h2>
          <div style="font-size:12px;color:#555">بطاقة ولاء — الفئة: ${esc(card.tier)}</div>
          <hr>
          <div style="font-size:18px;font-weight:700;margin:8px 0">${esc(card.name)}</div>
          <div style="font-family:monospace;font-size:15px;letter-spacing:1px">${esc(card.code)}</div>
          <div style="margin:12px 0;font-size:20px;font-weight:700">${num(card.points)} نقطة</div>
          <div style="font-size:12px">قيمتها: ${num(card.pointsValue)} ${esc(card.currency)}</div>
        </div>`,
        'thermal'
      );
      $('#ly-pos', d).onclick = () => {
        d.close();
        location.hash = '#pos';
      };
    } catch (e) {
      toast(err(e));
    }
  };

  // ------------------------------------------------------------------ Promotions Hub (#promotions)
  let promoTab = 'coupons';

  P.promotions = async function (main) {
    const [{ coupons }, { bundles }, prodRes] = await Promise.all([
      api('/api/coupons'),
      api('/api/bundles'),
      api('/api/products'),
    ]);
    const products = (prodRes.products || []).filter((x) => x.active !== false);
    const isOwner = DK.owner();
    const activeCoupons = coupons.filter((c) => c.active !== false).length;
    const totalUses = coupons.reduce((s, c) => s + (Number(c.usedCount) || 0), 0);

    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div>
          <h1>العروض والكوبونات والباقات المخفضة</h1>
          <p class="muted small" style="margin:0">محرك خصومات موحّد يعمل تلقائيًا داخل الكاشير والمتجر الإلكتروني مع خصم مكونات الباقات من المخزون.</p>
        </div>
        ${isOwner ? `<div class="row" style="gap:8px;flex-wrap:wrap">
          <button class="btn" type="button" id="new-bundle">${icon('plus')} باقة جديدة</button>
          <button class="btn primary" type="button" id="new-coupon">${icon('plus')} كوبون جديد</button>
        </div>` : ''}
      </div>

      <div class="grid4">
        <div class="kpi accent"><span class="lbl2">الكوبونات الفعّالة</span><span class="val">${num(activeCoupons)}</span><span class="sub">من أصل ${num(coupons.length)}</span></div>
        <div class="kpi"><span class="lbl2">مرات الاستخدام</span><span class="val">${num(totalUses)}</span><span class="sub">إجمالي الاستخدامات</span></div>
        <div class="kpi"><span class="lbl2">الباقات المخفضة</span><span class="val">${num(bundles.length)}</span><span class="sub">متاحة للبيع</span></div>
        <div class="kpi"><span class="lbl2">الأصناف النشطة</span><span class="val">${num(products.length)}</span><span class="sub">جاهزة للعروض</span></div>
      </div>

      <div class="tabs" role="tablist">
        <button role="tab" type="button" data-pt="coupons" aria-selected="${promoTab === 'coupons'}">الكوبونات (${coupons.length})</button>
        <button role="tab" type="button" data-pt="bundles" aria-selected="${promoTab === 'bundles'}">الباقات المخفضة (${bundles.length})</button>
      </div>

      ${promoTab === 'coupons'
        ? (coupons.length ? `<div class="table-wrap"><table>
          <thead><tr><th>الكود</th><th>العنوان</th><th>الخصم</th><th>الحد الأدنى</th><th>الاستخدام</th><th>ينتهي في</th><th>الحالة</th>${isOwner ? '<th></th>' : ''}</tr></thead>
          <tbody>${coupons.map((c) => `<tr>
            <td class="mono"><b>${esc(c.code)}</b></td>
            <td>${esc(c.title || c.code)}</td>
            <td class="num">${c.type === 'percent' ? `${num(c.value)}%` : `${num(c.value)} ${cur()}`}${c.maxDiscount > 0 ? `<br><span class="xs muted">حد أقصى ${num(c.maxDiscount)}</span>` : ''}</td>
            <td class="num">${c.minOrder > 0 ? `${num(c.minOrder)} ${cur()}` : '—'}</td>
            <td class="num">${num(c.usedCount || 0)}${c.maxUses > 0 ? ` / ${num(c.maxUses)}` : ''}</td>
            <td class="small">${c.expiresAt ? esc(sdate(c.expiresAt)) : 'مفتوح'}</td>
            <td><span class="pill ${c.active !== false ? 'good' : 'off'}">${c.active !== false ? 'فعّال' : 'موقوف'}</span></td>
            ${isOwner ? `<td class="row nowrap" style="gap:6px">
              <button class="btn xs" type="button" data-toggle-c="${esc(c.id)}" data-active="${c.active !== false ? '1' : '0'}">${c.active !== false ? 'إيقاف' : 'تفعيل'}</button>
              <button class="btn xs danger" type="button" data-del-c="${esc(c.id)}">حذف</button>
            </td>` : ''}
          </tr>`).join('')}</tbody>
        </table></div>` : '<div class="card empty"><b>لا توجد كوبونات بعد</b><p>أنشئ أول كود خصم لاستخدامه في الكاشير وحملات واتساب والمتجر الإلكتروني.</p></div>')
        : (bundles.length ? `<div class="grid2">${bundles.map((b) => `<div class="card stack">
          <div class="row">
            <div>
              <h2 style="margin:0">${esc(b.name)}</h2>
              ${b.description ? `<span class="xs muted">${esc(b.description)}</span>` : ''}
            </div>
            <span class="spacer"></span>
            <span class="pill good">توفير ${num(b.saving || 0)} ${cur()}</span>
          </div>
          <div class="list">${(b.items || []).map((it) => `<div><span class="grow">${esc(it.name)}</span><span class="mono small">× ${num(it.qty)}</span></div>`).join('')}</div>
          <div class="row">
            <div><b style="font-size:1.1rem">${money(b.price)}</b> <span class="xs muted" style="text-decoration:line-through">${money(b.regularTotal || 0)}</span></div>
            <span class="spacer"></span>
            ${isOwner ? `<button class="btn xs danger" type="button" data-del-b="${esc(b.id)}">حذف</button>` : ''}
          </div>
        </div>`).join('')}</div>` : '<div class="card empty"><b>لا توجد باقات بعد</b><p>اجمع عدة منتجات في باقة واحدة بسعر مميز لزيادة متوسط الفاتورة.</p></div>')}
    </div>`;

    $$('[data-pt]', main).forEach((b) => (b.onclick = () => { promoTab = b.dataset.pt; P.promotions(main); }));

    $$('[data-toggle-c]', main).forEach((b) => (b.onclick = async () => {
      const id = b.dataset.toggleC;
      const next = b.dataset.active !== '1';
      try {
        await api('/api/coupons/' + encodeURIComponent(id), { method: 'PATCH', body: { active: next } });
        toast(next ? 'تم تفعيل الكوبون ✓' : 'تم إيقاف الكوبون');
        P.promotions(main);
      } catch (e) { toast(err(e)); }
    }));

    $$('[data-del-c]', main).forEach((b) => (b.onclick = async () => {
      const ok = await confirmDialog('هل تريد حذف هذا الكوبون نهائيًا؟', { title: 'تأكيد الحذف', okText: 'حذف', danger: true });
      if (!ok) return;
      try {
        await api('/api/coupons/' + encodeURIComponent(b.dataset.delC), { method: 'DELETE' });
        toast('تم حذف الكوبون');
        P.promotions(main);
      } catch (e) { toast(err(e)); }
    }));

    $$('[data-del-b]', main).forEach((b) => (b.onclick = async () => {
      const ok = await confirmDialog('هل تريد حذف هذه الباقة نهائيًا؟', { title: 'تأكيد الحذف', okText: 'حذف', danger: true });
      if (!ok) return;
      try {
        await api('/api/bundles/' + encodeURIComponent(b.dataset.delB), { method: 'DELETE' });
        toast('تم حذف الباقة');
        P.promotions(main);
      } catch (e) { toast(err(e)); }
    }));

    if ($('#new-coupon', main)) {
      $('#new-coupon', main).onclick = () => {
        const d = dialog(`<form class="stack">
          <div class="row"><h2 style="margin:0">إنشاء كوبون خصم جديد</h2><span class="spacer"></span><button class="btn sm" type="button" data-close aria-label="إغلاق">✕</button></div>
          <div class="grid2">
            <label class="field">الكود (إنجليزي وأرقام)<input name="code" required maxlength="32" class="ltr" placeholder="SAVE10"></label>
            <label class="field">عنوان مختصر<input name="title" maxlength="100" placeholder="خصم 10% للعملاء الجدد"></label>
          </div>
          <div class="grid2">
            <label class="field">نوع الخصم<select name="type"><option value="percent">نسبة مئوية (%)</option><option value="fixed">مبلغ ثابت</option></select></label>
            <label class="field">القيمة<input name="value" type="number" step="0.01" min="0.01" required placeholder="10"></label>
          </div>
          <div class="grid2">
            <label class="field">الحد الأدنى للفاتورة<input name="minOrder" type="number" step="0.01" min="0" value="0"></label>
            <label class="field">أقصى خصم (0 = مفتوح)<input name="maxDiscount" type="number" step="0.01" min="0" value="0"></label>
          </div>
          <div class="grid2">
            <label class="field">عدد الاستخدامات (0 = مفتوح)<input name="maxUses" type="number" min="0" step="1" value="0"></label>
            <label class="field">تاريخ الانتهاء (اختياري)<input name="expiresAt" type="date"></label>
          </div>
          <p class="err" id="ce"></p>
          <div class="row"><button class="btn primary" type="submit">حفظ الكوبون</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
        </form>`);
        $('form', d).onsubmit = async (e) => {
          e.preventDefault();
          const f = e.target;
          try {
            await api('/api/coupons', {
              method: 'POST',
              body: {
                code: f.code.value,
                title: f.title.value,
                type: f.type.value,
                value: f.value.value,
                minOrder: f.minOrder.value,
                maxDiscount: f.maxDiscount.value,
                maxUses: f.maxUses.value,
                expiresAt: f.expiresAt.value,
              },
            });
            d.close();
            toast('تم إنشاء الكوبون ✓');
            promoTab = 'coupons';
            P.promotions(main);
          } catch (x) { $('#ce', d).textContent = err(x); }
        };
      };
    }

    if ($('#new-bundle', main)) {
      $('#new-bundle', main).onclick = () => {
        if (!products.length) return toast('أضف منتجات أولًا قبل إنشاء باقة');
        const opts = products.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${num(p.price)} ${cur()})</option>`).join('');
        const d = dialog(`<form class="stack">
          <div class="row"><h2 style="margin:0">إنشاء باقة مخفضة</h2><span class="spacer"></span><button class="btn sm" type="button" data-close aria-label="إغلاق">✕</button></div>
          <div class="grid2">
            <label class="field">اسم الباقة<input name="name" required maxlength="120" placeholder="باقة الفطور العائلية"></label>
            <label class="field">سعر الباقة<input name="price" type="number" step="0.01" min="0" required placeholder="99"></label>
          </div>
          <label class="field">وصف مختصر<input name="description" maxlength="240" placeholder="توفير على الأصناف الأكثر طلبًا"></label>
          <div id="bi-list" class="stack"></div>
          <button class="btn sm" type="button" id="bi-add" style="justify-self:start">${icon('plus')} إضافة صنف للباقة</button>
          <p class="err" id="be"></p>
          <div class="row"><button class="btn primary" type="submit">حفظ الباقة</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
        </form>`);
        const addRow = () => {
          const r = document.createElement('div');
          r.className = 'row';
          r.style.gap = '8px';
          r.innerHTML = `<select class="bi-p grow">${opts}</select><input class="bi-q" type="number" step="any" min="0.001" value="1" style="width:90px" aria-label="الكمية"><button class="btn sm danger" type="button" aria-label="إزالة">✕</button>`;
          $('button', r).onclick = () => r.remove();
          $('#bi-list', d).appendChild(r);
        };
        addRow();
        $('#bi-add', d).onclick = addRow;
        $('form', d).onsubmit = async (e) => {
          e.preventDefault();
          const f = e.target;
          const items = $$('#bi-list > div', d).map((row) => ({ productId: $('.bi-p', row).value, qty: $('.bi-q', row).value }));
          try {
            await api('/api/bundles', { method: 'POST', body: { name: f.name.value, description: f.description.value, price: f.price.value, items } });
            d.close();
            toast('تم إنشاء الباقة ✓');
            promoTab = 'bundles';
            P.promotions(main);
          } catch (x) { $('#be', d).textContent = err(x); }
        };
      };
    }
  };

  // ------------------------------------------------------------------ Procurement & PO (#po)
  let poTab = 'orders';
  const PO_ST = { draft: ['مسودة', 'off'], sent: ['مُرسل للمورد', 'info'], partial: ['استلام جزئي', 'warn'], received: ['تم الاستلام', 'good'], cancelled: ['ملغي', 'bad'] };

  P.po = async function (main) {
    const [{ orders, comparison }, prodRes, supRes] = await Promise.all([
      api('/api/po'),
      api('/api/products'),
      api('/api/books/parties?type=supplier'),
    ]);
    const products = (prodRes.products || []).filter((x) => x.active !== false);
    const suppliers = supRes.parties || [];
    const openCount = orders.filter((o) => o.status === 'draft' || o.status === 'sent' || o.status === 'partial').length;
    const totalValue = orders.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + (Number(o.total) || 0), 0);
    const savingAlerts = comparison.filter((c) => c.savingPerUnit > 0).length;

    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div>
          <h1>أوامر الشراء ومقارنة أسعار الموردين</h1>
          <p class="muted small" style="margin:0">أنشئ أوامر شراء وتابع الاستلام الجزئي والكامل مع تحديث المخزون والتكلفة تلقائيًا.</p>
        </div>
        <button class="btn primary" type="button" id="new-po">${icon('plus')} أمر شراء جديد</button>
      </div>

      <div class="grid4">
        <div class="kpi accent"><span class="lbl2">أوامر قيد المتابعة</span><span class="val">${num(openCount)}</span><span class="sub">مسودة / مُرسل / جزئي</span></div>
        <div class="kpi"><span class="lbl2">إجمالي الأوامر</span><span class="val">${num(orders.length)}</span><span class="sub">باستثناء الملغي</span></div>
        <div class="kpi"><span class="lbl2">قيمة المشتريات المخططة</span><span class="val" style="font-size:1.25rem">${money(totalValue)}</span><span class="sub">${cur()}</span></div>
        <div class="kpi"><span class="lbl2">فرص توفير</span><span class="val">${num(savingAlerts)}</span><span class="sub">أصناف بأسعار متباينة</span></div>
      </div>

      <div class="tabs" role="tablist">
        <button role="tab" type="button" data-pot="orders" aria-selected="${poTab === 'orders'}">أوامر الشراء (${orders.length})</button>
        <button role="tab" type="button" data-pot="compare" aria-selected="${poTab === 'compare'}">مقارنة أسعار الموردين (${comparison.length})</button>
      </div>

      ${poTab === 'orders'
        ? (orders.length ? `<div class="table-wrap"><table>
          <thead><tr><th>#</th><th>المورد</th><th>الأصناف</th><th>الإجمالي</th><th>التاريخ المتوقع</th><th>الحالة</th><th></th></tr></thead>
          <tbody>${orders.map((o) => {
            const st = PO_ST[o.status] || PO_ST.draft;
            const summary = (o.items || []).map((it) => `${it.name} (${it.receivedQty || 0}/${it.qty})`).slice(0, 2).join('، ') + ((o.items || []).length > 2 ? '…' : '');
            return `<tr>
              <td class="mono">PO-${esc(o.no)}</td>
              <td><b>${esc(o.supplierName)}</b>${o.note ? `<br><span class="xs muted">${esc(o.note)}</span>` : ''}</td>
              <td class="small">${esc(summary)}</td>
              <td class="num"><b>${money(o.total)}</b></td>
              <td class="small">${o.expectedDate ? esc(sdate(o.expectedDate)) : '—'}</td>
              <td><span class="pill ${st[1]}">${st[0]}</span></td>
              <td class="row nowrap" style="gap:6px">
                ${o.status === 'draft' ? `<button class="btn xs" type="button" data-po-st="${esc(o.id)}" data-st="sent">إرسال</button>` : ''}
                ${(o.status === 'draft' || o.status === 'sent' || o.status === 'partial') ? `<button class="btn xs primary" type="button" data-po-rx="${esc(o.id)}">استلام</button><button class="btn xs danger" type="button" data-po-st="${esc(o.id)}" data-st="cancelled">إلغاء</button>` : ''}
              </td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>` : '<div class="card empty"><b>لا توجد أوامر شراء بعد</b><p>ابدأ بإنشاء أمر شراء لتنظيم التوريد ومقارنة أسعار الموردين.</p></div>')
        : (comparison.length ? `<div class="table-wrap"><table>
          <thead><tr><th>الصنف</th><th>أفضل مورد</th><th>أقل سعر</th><th>أعلى سعر</th><th>وفر الوحدة</th><th>تفاصيل الموردين</th></tr></thead>
          <tbody>${comparison.map((row) => `<tr>
            <td><b>${esc(row.productName)}</b><br><span class="xs muted">تكلفة حالية: ${num(row.currentCost)} · بيع: ${num(row.salePrice)}</span></td>
            <td><span class="pill good">${esc(row.bestSupplier)}</span></td>
            <td class="num"><b>${num(row.bestCost)}</b> ${cur()}</td>
            <td class="num">${num(row.maxCost)} ${cur()}</td>
            <td class="num" style="color:${row.savingPerUnit > 0 ? 'var(--good,#059669)' : 'inherit'}">${row.savingPerUnit > 0 ? `${num(row.savingPerUnit)} ${cur()}` : '—'}</td>
            <td class="xs">${(row.suppliers || []).map((s) => `${esc(s.supplierName)}: <b>${num(s.lastCost)}</b> (${num(s.ordersCount)})`).join(' · ')}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<div class="card empty"><b>لا توجد بيانات مقارنة بعد</b><p>تظهر مقارنة الأسعار تلقائيًا بعد تسجيل أوامر شراء أو فواتير شراء.</p></div>')}
    </div>`;

    $$('[data-pot]', main).forEach((b) => (b.onclick = () => { poTab = b.dataset.pot; P.po(main); }));

    $$('[data-po-st]', main).forEach((b) => (b.onclick = async () => {
      const id = b.dataset.poSt;
      const st = b.dataset.st;
      if (st === 'cancelled') {
        const ok = await confirmDialog('هل تريد إلغاء أمر الشراء؟', { title: 'تأكيد الإلغاء', okText: 'إلغاء الأمر', danger: true });
        if (!ok) return;
      }
      try {
        await api(`/api/po/${encodeURIComponent(id)}/status`, { method: 'POST', body: { status: st } });
        toast(st === 'sent' ? 'تم تحديد الأمر كمُرسل ✓' : 'تم إلغاء أمر الشراء');
        P.po(main);
      } catch (e) { toast(err(e)); }
    }));

    $$('[data-po-rx]', main).forEach((b) => (b.onclick = () => {
      const po = orders.find((x) => x.id === b.dataset.poRx);
      if (!po) return;
      const d = dialog(`<form class="stack">
        <div class="row"><h2 style="margin:0">استلام أمر شراء PO-${esc(po.no)}</h2><span class="spacer"></span><button class="btn sm" type="button" data-close aria-label="إغلاق">✕</button></div>
        <p class="small muted" style="margin:0">المورد: <b>${esc(po.supplierName)}</b> — أدخل الكمية المستلمة فعليًا وتكلفة الوحدة.</p>
        <div class="stack" id="rx-rows">${(po.items || []).map((it) => {
          const remain = Math.max(0, Number(it.qty) - Number(it.receivedQty || 0));
          return `<div class="row" style="gap:8px;flex-wrap:wrap" data-pid="${esc(it.productId)}">
            <span class="grow"><b>${esc(it.name)}</b> <span class="xs muted">(متبقي ${num(remain)})</span></span>
            <input class="rx-q" type="number" step="any" min="0" max="${remain}" value="${remain}" style="width:90px" aria-label="الكمية المستلمة">
            <input class="rx-c" type="number" step="0.01" min="0" value="${Number(it.unitCost) || 0}" style="width:105px" aria-label="سعر الوحدة">
          </div>`;
        }).join('')}</div>
        <p class="err" id="rxe"></p>
        <div class="row"><button class="btn primary" type="submit">تأكيد الاستلام</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
      </form>`);
      $('form', d).onsubmit = async (e) => {
        e.preventDefault();
        const items = $$('#rx-rows > div', d).map((row) => ({
          productId: row.dataset.pid,
          qty: $('.rx-q', row).value,
          unitCost: $('.rx-c', row).value,
        }));
        try {
          await api(`/api/po/${encodeURIComponent(po.id)}/receive`, { method: 'POST', body: { items } });
          d.close();
          toast('تم استلام البضاعة وتحديث المخزون ✓');
          P.po(main);
        } catch (x) { $('#rxe', d).textContent = err(x); }
      };
    }));

    $('#new-po', main).onclick = () => {
      if (!products.length) return toast('أضف منتجات أولًا قبل إنشاء أمر شراء');
      const supOpts = suppliers.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
      const prodOpts = products.map((p) => `<option value="${esc(p.id)}" data-cost="${Number(p.cost) || 0}">${esc(p.name)}</option>`).join('');
      const d = dialog(`<form class="stack">
        <div class="row"><h2 style="margin:0">أمر شراء جديد</h2><span class="spacer"></span><button class="btn sm" type="button" data-close aria-label="إغلاق">✕</button></div>
        <div class="grid2">
          <label class="field">المورد المسجل<select name="supplierId"><option value="">— أو اكتب اسمًا بالأسفل —</option>${supOpts}</select></label>
          <label class="field">اسم مورد جديد<input name="supplierName" maxlength="120" placeholder="شركة التوريدات الحديثة"></label>
        </div>
        <div class="grid2">
          <label class="field">تاريخ التسليم المتوقع<input name="expectedDate" type="date"></label>
          <label class="field">الحالة الأولية<select name="status"><option value="draft">مسودة</option><option value="sent">مُرسل للمورد</option></select></label>
        </div>
        <label class="field">ملاحظة<input name="note" maxlength="300" placeholder="شروط الدفع أو التسليم"></label>
        <div id="po-items" class="stack"></div>
        <button class="btn sm" type="button" id="po-add" style="justify-self:start">${icon('plus')} إضافة صنف</button>
        <p class="err" id="poe"></p>
        <div class="row"><button class="btn primary" type="submit">حفظ أمر الشراء</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div>
      </form>`);
      const addRow = () => {
        const row = document.createElement('div');
        row.className = 'row';
        row.style.gap = '8px';
        row.innerHTML = `<select class="po-p grow">${prodOpts}</select><input class="po-q" type="number" step="any" min="0.001" value="1" style="width:85px" aria-label="الكمية"><input class="po-c" type="number" step="0.01" min="0" value="${Number(products[0]?.cost) || 0}" style="width:100px" aria-label="سعر التكلفة"><button class="btn sm danger" type="button" aria-label="إزالة">✕</button>`;
        const sel = $('.po-p', row);
        const costInp = $('.po-c', row);
        sel.onchange = () => {
          const opt = sel.options[sel.selectedIndex];
          if (opt) costInp.value = opt.dataset.cost || 0;
        };
        $('button', row).onclick = () => row.remove();
        $('#po-items', d).appendChild(row);
      };
      addRow();
      $('#po-add', d).onclick = addRow;
      $('form', d).onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target;
        const items = $$('#po-items > div', d).map((row) => ({
          productId: $('.po-p', row).value,
          qty: $('.po-q', row).value,
          unitCost: $('.po-c', row).value,
        }));
        try {
          await api('/api/po', {
            method: 'POST',
            body: {
              supplierId: f.supplierId.value,
              supplierName: f.supplierName.value,
              expectedDate: f.expectedDate.value,
              status: f.status.value,
              note: f.note.value,
              items,
            },
          });
          d.close();
          toast('تم إنشاء أمر الشراء ✓');
          poTab = 'orders';
          P.po(main);
        } catch (x) { $('#poe', d).textContent = err(x); }
      };
    };
  };
})();
