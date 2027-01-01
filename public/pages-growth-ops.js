/* دكان ERP — Phase 3 Growth Suite (Part 2):
 * - #flyer    : مصمم بوستر العروض وبطاقة QR للمتجر (طباعة + PNG)
 * - #dispatch : مناطق التوصيل والطيارين ولوحة توزيع الطلبات وعهدة الكاش
 */
(function () {
  'use strict';
  const DK = window.DK;
  const { api, $, $$, esc, num, toast, dialog } = DK;
  const P = (window.DKP = window.DKP || {});
  const cur = () => esc(DK.B?.currency || 'جنيه');
  const err = (e) => (e && e.message) || 'حدث خطأ غير متوقع';
  const safeImg = (u) => (/^(\/|https?:\/\/)/i.test(String(u || '')) ? String(u) : '');
  const PAY_LABELS = { cod: 'كاش عند الاستلام', cash: 'كاش', instapay: 'إنستاباي', wallet: 'محفظة', card: 'كارت', transfer: 'تحويل' };

  function toWaNumber(phone) {
    let d = String(phone || '').replace(/\D/g, '');
    if (d.startsWith('00')) d = d.slice(2);
    else if (d.startsWith('0')) d = '20' + d.slice(1);
    else if (d.length === 10 && d.startsWith('1')) d = '20' + d;
    return d;
  }

  // =========================================================================
  // 3. Shareable Offer Flyer / Poster & QR Card Generator (#flyer)
  // =========================================================================
  P.flyer = async function (main) {
    const data = await api('/api/offers/poster-data');
    const brand = data.brand || {};
    const allProds = data.featuredProducts || [];
    const selected = new Set((data.clearanceProducts.length ? data.clearanceProducts : allProds).slice(0, 4).map((x) => x.id));
    const storeUrl = location.origin + '/store';
    const themes = {
      emerald: { bg: '#ecfdf5', ink: '#064e3b', accent: '#059669', border: '#a7f3d0' },
      slate: { bg: '#f8fafc', ink: '#0f172a', accent: '#0f766e', border: '#cbd5e1' },
      amber: { bg: '#fffbeb', ink: '#78350f', accent: '#b45309', border: '#fde68a' },
    };
    let themeKey = 'emerald';
    let flyerTitle = data.clearanceProducts.length ? 'عروض التصفية والتوفير الحصرية' : 'أقوى عروض الأسبوع';
    let flyerSub = 'اطلب مباشرة من متجرنا الإلكتروني أو امسح رمز QR';

    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div>
          <h1>مصمم بوستر العروض وبطاقة QR للمتجر</h1>
          <p class="muted small" style="margin:0">اختر المنتجات أو عروض التصفية وأنشئ بوستر جاهز للطباعة أو المشاركة الفورية على واتساب وحالة إنستجرام.</p>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <button class="btn" type="button" id="fl-copy-wa">نسخ رسالة واتساب</button>
          <button class="btn" type="button" id="fl-print">طباعة A4</button>
          <button class="btn primary" type="button" id="fl-dl-png">تحميل صورة PNG</button>
        </div>
      </div>

      <div class="grid2" style="align-items:start;gap:16px">
        <div class="card stack" style="gap:12px">
          <label class="field">عنوان البوستر<input id="fl-title" maxlength="60" value="${esc(flyerTitle)}"></label>
          <label class="field">سطر فرعي<input id="fl-sub" maxlength="100" value="${esc(flyerSub)}"></label>
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <span class="small muted">اللون:</span>
            <button class="btn sm" type="button" data-th="emerald">زمردي</button>
            <button class="btn sm" type="button" data-th="slate">كلاسيكي</button>
            <button class="btn sm" type="button" data-th="amber">عروض ذهبية</button>
          </div>
          <div class="small muted">اختر حتى 6 منتجات لإظهارها في البوستر (${selected.size}/6):</div>
          <div class="stack" id="fl-list" style="max-height:360px;overflow:auto;gap:6px">
            ${allProds.length ? allProds.map((p) => `<label class="row small" style="padding:8px;border:1px solid var(--line);border-radius:8px;cursor:pointer">
              <input type="checkbox" data-fl-prod="${esc(p.id)}" ${selected.has(p.id) ? 'checked' : ''}>
              <span class="grow"><b>${esc(p.name)}</b> ${p.clearanceActive ? `<span class="pill good">-${esc(p.clearancePercent)}%</span>` : ''}</span>
              <span class="num">${num(p.price)} ${esc(brand.currency || 'جنيه')}</span>
            </label>`).join('') : '<p class="muted small">أضف منتجات أولًا لعرضها في البوستر.</p>'}
          </div>
        </div>

        <div id="fl-preview-wrap" class="card" style="padding:20px;background:var(--bg);display:flex;justify-content:center">
          <div id="fl-poster" style="width:100%;max-width:460px;border-radius:14px;padding:24px;border:1px solid var(--line)"></div>
        </div>
      </div>
    </div>`;

    const chosenItems = () => allProds.filter((p) => selected.has(p.id)).slice(0, 6);

    const buildPosterHtml = () => {
      const th = themes[themeKey];
      const items = chosenItems();
      const logoSrc = safeImg(brand.brandLogo);
      return `<div style="background:${th.bg};color:${th.ink};border:2px solid ${th.border};border-radius:14px;padding:20px;direction:rtl;font-family:'IBM Plex Sans Arabic',sans-serif">
        <div style="text-align:center;margin-bottom:14px">
          ${logoSrc ? `<img src="${esc(logoSrc)}" alt="logo" style="max-height:46px;max-width:120px;margin:0 auto 6px;display:block;object-fit:contain">` : ''}
          <div style="font-size:13px;font-weight:700;color:${th.accent}">${esc(brand.businessName || 'دكان')}</div>
          <h2 style="margin:4px 0;font-size:22px;line-height:1.3">${esc(flyerTitle)}</h2>
          <p style="margin:0;font-size:12.5px;opacity:.85">${esc(flyerSub)}</p>
        </div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-bottom:16px">
          ${items.map((p) => {
            const imgSrc = safeImg(p.imageUrl);
            return `<div style="background:#fff;border:1px solid ${th.border};border-radius:10px;padding:10px;text-align:center;color:#132220">
              ${imgSrc ? `<img src="${esc(imgSrc)}" alt="" style="width:100%;height:76px;object-fit:cover;border-radius:6px;margin-bottom:6px">` : ''}
              <div style="font-weight:700;font-size:13px;line-height:1.3">${esc(p.name)}</div>
              <div style="margin-top:4px;font-weight:700;color:${th.accent};font-size:15px" class="num">${num(p.price)} ${esc(brand.currency || 'جنيه')}</div>
              ${p.originalPrice ? `<div style="font-size:11px;color:#64748b"><s class="num">${num(p.originalPrice)}</s> · وفر ${esc(p.clearancePercent)}%</div>` : ''}
            </div>`;
          }).join('') || '<div style="grid-column:1/-1;text-align:center;padding:18px;opacity:.7">اختر منتجات من القائمة لعرضها هنا</div>'}
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;background:#fff;border:1px solid ${th.border};border-radius:10px;padding:10px 14px;color:#132220">
          <div>
            <div style="font-weight:700;font-size:13px">امسح الكود للطلب الفوري</div>
            ${brand.phone ? `<div class="mono" style="font-size:12px;color:#475569">${esc(brand.phone)}</div>` : ''}
            ${brand.address ? `<div style="font-size:11px;color:#64748b">${esc(brand.address)}</div>` : ''}
          </div>
          <img id="fl-qr-img" src="/api/public/qr.svg?size=120&data=${encodeURIComponent(storeUrl)}&color=${encodeURIComponent(th.ink)}" width="76" height="76" alt="QR">
        </div>
      </div>`;
    };

    const draw = () => {
      $('#fl-poster', main).innerHTML = buildPosterHtml();
      $$('[data-th]', main).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.th === themeKey)));
    };

    $('#fl-title', main).oninput = (e) => { flyerTitle = e.target.value; draw(); };
    $('#fl-sub', main).oninput = (e) => { flyerSub = e.target.value; draw(); };
    $$('[data-th]', main).forEach((b) => (b.onclick = () => { themeKey = b.dataset.th; draw(); }));
    $$('[data-fl-prod]', main).forEach((cb) => (cb.onchange = () => {
      if (cb.checked) {
        if (selected.size >= 6) { cb.checked = false; toast('الحد الأقصى 6 منتجات في البوستر'); return; }
        selected.add(cb.dataset.flProd);
      } else selected.delete(cb.dataset.flProd);
      draw();
    }));

    $('#fl-copy-wa', main).onclick = async () => {
      const lines = chosenItems().map((p) => `• ${p.name}: ${num(p.price)} ${brand.currency || 'جنيه'}${p.originalPrice ? ` (بدل ${num(p.originalPrice)})` : ''}`);
      const txt = `${flyerTitle} — ${brand.businessName || 'دكان'}\n${lines.join('\n')}\n\nاطلب الآن مباشرة:\n${storeUrl}`;
      try { await navigator.clipboard.writeText(txt); toast('تم نسخ رسالة العرض لواتساب ✓'); } catch { toast(txt); }
    };
    $('#fl-print', main).onclick = () => {
      const p = $('#print');
      p.className = 'a4';
      p.innerHTML = buildPosterHtml();
      window.print();
    };
    $('#fl-dl-png', main).onclick = async () => {
      try {
        const th = themes[themeKey];
        const items = chosenItems();
        const canvas = document.createElement('canvas');
        canvas.width = 900;
        canvas.height = 1120;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = th.bg;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.strokeStyle = th.border;
        ctx.lineWidth = 8;
        ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);

        ctx.textAlign = 'center';
        ctx.fillStyle = th.accent;
        ctx.font = 'bold 28px "IBM Plex Sans Arabic", sans-serif';
        ctx.fillText(brand.businessName || 'دكان', 450, 90);
        ctx.fillStyle = th.ink;
        ctx.font = 'bold 42px "IBM Plex Sans Arabic", sans-serif';
        ctx.fillText(flyerTitle, 450, 152);
        ctx.fillStyle = '#475569';
        ctx.font = '24px "IBM Plex Sans Arabic", sans-serif';
        ctx.fillText(flyerSub, 450, 198);

        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          const col = i % 2;
          const row = Math.floor(i / 2);
          const x = col === 0 ? 470 : 60;
          const y = 240 + row * 210;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(x, y, 370, 185);
          ctx.strokeStyle = th.border;
          ctx.lineWidth = 2;
          ctx.strokeRect(x, y, 370, 185);
          ctx.fillStyle = '#132220';
          ctx.font = 'bold 26px "IBM Plex Sans Arabic", sans-serif';
          ctx.fillText(String(it.name || '').slice(0, 22), x + 185, y + 72);
          ctx.fillStyle = th.accent;
          ctx.font = 'bold 34px "IBM Plex Sans Arabic", sans-serif';
          ctx.fillText(`${it.price} ${brand.currency || 'جنيه'}`, x + 185, y + 124);
          if (it.originalPrice) {
            ctx.fillStyle = '#64748b';
            ctx.font = '20px "IBM Plex Sans Arabic", sans-serif';
            ctx.fillText(`بدل ${it.originalPrice} · خصم ${it.clearancePercent}%`, x + 185, y + 160);
          }
        }

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(60, 895, 780, 165);
        ctx.strokeStyle = th.border;
        ctx.strokeRect(60, 895, 780, 165);
        ctx.textAlign = 'right';
        ctx.fillStyle = th.ink;
        ctx.font = 'bold 28px "IBM Plex Sans Arabic", sans-serif';
        ctx.fillText('امسح الكود للطلب الفوري من المتجر', 810, 960);
        ctx.fillStyle = '#475569';
        ctx.font = '22px "IBM Plex Mono", monospace';
        ctx.fillText(brand.phone || storeUrl, 810, 1005);

        const qrImg = await new Promise((resolve) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => resolve(null);
          im.src = `/api/public/qr.svg?size=140&data=${encodeURIComponent(storeUrl)}&color=${encodeURIComponent(th.ink)}`;
        });
        if (qrImg) ctx.drawImage(qrImg, 85, 912, 130, 130);

        const a = document.createElement('a');
        a.download = 'dukkan-offer-flyer.png';
        a.href = canvas.toDataURL('image/png');
        a.click();
        toast('تم تحميل صورة البوستر PNG ✓');
      } catch (x) { toast(err(x)); }
    };
    draw();
  };

  // =========================================================================
  // 4. Delivery Zones, Couriers & Live Dispatch Board (#dispatch)
  // =========================================================================
  P.dispatch = async function (main) {
    const data = await api('/api/delivery/dispatch');
    const isOwner = DK.owner();
    const sm = data.summary || {};

    main.innerHTML = `<div class="page stack">
      <div class="page-head">
        <div>
          <h1>مناطق التوصيل وتوزيع الطلبات على الطيارين</h1>
          <p class="muted small" style="margin:0">حساب رسوم التوصيل حسب المنطقة تلقائيًا في المتجر، ومتابعة عهدة الكاش مع كل مندوب.</p>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <a class="btn sm" href="#orders">الطلبات الواردة</a>
          <button class="btn sm" type="button" id="dp-add-courier">+ إضافة مندوب / طيار</button>
          ${isOwner ? '<button class="btn primary sm" type="button" id="dp-add-zone">+ إضافة منطقة توصيل</button>' : ''}
        </div>
      </div>

      <div class="grid4">
        <div class="kpi"><span class="lbl2">بانتظار التعيين</span><span class="val num">${num(sm.unassignedCount || 0)}</span></div>
        <div class="kpi"><span class="lbl2">مع الطيارين الآن</span><span class="val num">${num(sm.outCount || 0)}</span></div>
        <div class="kpi"><span class="lbl2">عهدة كاش بالخارج</span><span class="val num" style="color:var(--accent)">${num(sm.totalCodOut || 0)}</span><span class="xs muted">${cur()}</span></div>
        <div class="kpi"><span class="lbl2">تم تسليمه اليوم</span><span class="val num">${num(sm.deliveredTodayCount || 0)}</span></div>
      </div>

      <section class="grid2" style="align-items:start;gap:16px">
        <div class="card stack" style="gap:10px">
          <h2 style="margin:0;font-size:1.05rem">مناطق التوصيل والرسوم (${data.zones.length})</h2>
          ${data.zones.length ? `<div class="stack" style="gap:6px">${data.zones.map((z) => `<div class="row" style="border:1px solid var(--line);border-radius:8px;padding:8px 10px">
            <div class="grow"><b>${esc(z.name)}</b><br><span class="xs muted">الرسوم: <b class="num">${num(z.fee)}</b> ${cur()} · ${esc(z.etaMinutes)} دقيقة${z.freeOver > 0 ? ` · مجاني فوق ${num(z.freeOver)}` : ''}</span></div>
            ${isOwner ? `<button class="btn sm ghost" type="button" data-del-zone="${esc(z.id)}">حذف</button>` : ''}
          </div>`).join('')}</div>` : '<p class="muted small" style="margin:0">لم تضف مناطق بعد. يتم استخدام رسوم التوصيل العامة في الإعدادات.</p>'}
        </div>

        <div class="card stack" style="gap:10px">
          <h2 style="margin:0;font-size:1.05rem">طلبات بانتظار تعيين طيار (${data.unassigned.length})</h2>
          ${data.unassigned.length ? `<div class="stack" style="gap:8px">${data.unassigned.map((o) => `<div class="row" style="border:1px solid var(--line);border-radius:8px;padding:10px;gap:8px;flex-wrap:wrap">
            <div class="grow">
              <b>#${esc(o.no)} — ${esc(o.customerName)}</b> <span class="xs muted">${esc(PAY_LABELS[o.paymentMethod] || o.paymentMethod)}</span>
              <div class="xs muted">${o.zoneName ? `📍 ${esc(o.zoneName)} · ` : ''}${esc(o.address || 'بدون عنوان')}</div>
              <div class="small"><b class="num">${num(o.total)} ${cur()}</b> ${o.paymentRef ? `<span class="mono xs">Ref: ${esc(o.paymentRef)}</span>` : ''}</div>
            </div>
            <button class="btn sm primary" type="button" data-assign-order="${esc(o.id)}" data-no="${esc(o.no)}" data-tot="${esc(o.total)}">تعيين طيار</button>
          </div>`).join('')}</div>` : '<p class="muted small" style="margin:0">كل الطلبات المفتوحة معيّنة للطيارين حاليًا.</p>'}
        </div>
      </section>

      <section class="card stack" style="gap:12px">
        <h2 style="margin:0;font-size:1.05rem">لوحة الطيارين وعهدة الكاش</h2>
        ${data.board.length ? `<div class="grid3" style="gap:12px">${data.board.map((c) => {
          const wa = toWaNumber(c.phone);
          const handoffTxt = c.outOrders.length
            ? `أهلاً ${c.name}، دي طلباتك الحالية:\n` + c.outOrders.map((o) => `#${o.no} ${o.customerName} (${o.address || o.zoneName || ''}) - ${o.paymentMethod === 'cod' ? 'تحصيل ' + o.total : 'مدفوع ' + (PAY_LABELS[o.paymentMethod] || '')}`).join('\n')
            : '';
          return `<article class="card stack" style="gap:8px;background:var(--bg)">
            <div class="row">
              <div class="grow"><b>🛵 ${esc(c.name)}</b><br><span class="xs muted mono">${esc(c.phone || 'بدون رقم')}</span></div>
              ${wa && c.outOrders.length ? `<a class="btn sm soft" href="https://wa.me/${wa}?text=${encodeURIComponent(handoffTxt)}" target="_blank" rel="noopener">واتساب</a>` : ''}
            </div>
            <div class="row small" style="justify-content:space-between;padding:6px 8px;background:var(--surface);border-radius:8px;border:1px solid var(--line)">
              <span>عهدة كاش بالخارج:</span><b class="num" style="color:var(--accent)">${num(c.codExpected)} ${cur()}</b>
            </div>
            <div class="xs muted">معه الآن: <b class="num">${c.outOrders.length}</b> · مسلّم اليوم: <b class="num">${c.deliveredToday.length}</b> (${num(c.codCollectedToday)} ${cur()} كاش)</div>
            ${c.outOrders.map((o) => `<div class="row small" style="border-top:1px dashed var(--line);padding-top:6px">
              <div class="grow"><b>#${esc(o.no)}</b> ${esc(o.customerName)}<br><span class="xs muted">${esc(PAY_LABELS[o.paymentMethod] || o.paymentMethod)} · ${num(o.total)}</span></div>
              <button class="btn sm primary" type="button" data-deliver="${esc(o.id)}" data-pm="${esc(o.paymentMethod)}">تم التسليم</button>
            </div>`).join('')}
          </article>`;
        }).join('')}</div>` : '<p class="muted small" style="margin:0">أضف طيارًا أولًا لبدء توزيع الطلبات ومتابعة عهدة الكاش.</p>'}
      </section>
    </div>`;

    if ($('#dp-add-zone', main)) {
      $('#dp-add-zone', main).onclick = () => {
        const d = dialog(`<form class="stack"><h2 style="margin:0">منطقة توصيل جديدة</h2>
          <label class="field">اسم المنطقة / الحي<input name="name" required maxlength="80" placeholder="مثال: مدينة نصر"></label>
          <div class="grid3">
            <label class="field">رسوم التوصيل<input name="fee" type="number" min="0" step="any" required value="25"></label>
            <label class="field">المدة (دقيقة)<input name="etaMinutes" type="number" min="5" max="300" value="45"></label>
            <label class="field">مجاني فوق<input name="freeOver" type="number" min="0" step="any" value="0"></label>
          </div>
          <div class="row"><button class="btn primary" type="submit">حفظ المنطقة</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div></form>`);
        $('form', d).onsubmit = async (e) => {
          e.preventDefault();
          const f = e.target;
          try {
            await api('/api/delivery/zones', { method: 'POST', body: { name: f.name.value, fee: f.fee.value, etaMinutes: f.etaMinutes.value, freeOver: f.freeOver.value } });
            d.close(); toast('تمت إضافة المنطقة ✓'); P.dispatch(main);
          } catch (x) { toast(err(x)); }
        };
      };
    }

    $('#dp-add-courier', main).onclick = () => {
      const d = dialog(`<form class="stack"><h2 style="margin:0">إضافة مندوب / طيار</h2>
        <label class="field">الاسم<input name="name" required maxlength="60"></label>
        <div class="grid2"><label class="field">رقم الموبايل / واتساب<input name="phone" inputmode="tel" maxlength="30"></label><label class="field">الوسيلة<input name="vehicle" maxlength="40" value="موتوسيكل"></label></div>
        <div class="row"><button class="btn primary" type="submit">حفظ المندوب</button><span class="spacer"></span><button class="btn" type="button" data-close>إلغاء</button></div></form>`);
      $('form', d).onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target;
        try {
          await api('/api/delivery/couriers', { method: 'POST', body: { name: f.name.value, phone: f.phone.value, vehicle: f.vehicle.value } });
          d.close(); toast('تمت إضافة المندوب ✓'); P.dispatch(main);
        } catch (x) { toast(err(x)); }
      };
    };

    $$('[data-del-zone]', main).forEach((b) => (b.onclick = async () => {
      if (!(await DK.confirmDialog('حذف منطقة التوصيل هذه؟', { danger: true, okText: 'حذف' }))) return;
      try { await api('/api/delivery/zones/' + b.dataset.delZone, { method: 'DELETE' }); toast('تم الحذف'); P.dispatch(main); } catch (x) { toast(err(x)); }
    }));

    $$('[data-assign-order]', main).forEach((b) => (b.onclick = () => {
      const opts = data.couriers.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.phone || '')})</option>`).join('');
      const d = dialog(`<form class="stack"><h2 style="margin:0">تعيين طيار للطلب #${esc(b.dataset.no)}</h2>
        ${data.couriers.length ? `<label class="field">اختر طيارًا مسجلًا<select name="courierId"><option value="">— أو اكتب الاسم بالأسفل —</option>${opts}</select></label>` : ''}
        <div class="grid2"><label class="field">اسم المندوب<input name="courierName" maxlength="60"></label><label class="field">موبايل المندوب<input name="courierPhone" inputmode="tel" maxlength="30"></label></div>
        <div class="row"><button class="btn primary" type="submit">تعيين وإخراج الطلب</button><span class="spacer"></span><button class="btn" type="button" data-close>رجوع</button></div></form>`);
      $('form', d).onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target;
        try {
          await api(`/api/orders/${b.dataset.assignOrder}/status`, {
            method: 'POST',
            body: { status: 'out', courierId: f.courierId?.value || undefined, courierName: f.courierName.value, courierPhone: f.courierPhone.value },
          });
          d.close(); toast('تم تعيين الطيار وإخراج الطلب ✓'); P.dispatch(main);
        } catch (x) { toast(err(x)); }
      };
    }));

    $$('[data-deliver]', main).forEach((b) => (b.onclick = async () => {
      const pm = b.dataset.pm || 'cod';
      const defaultMethod = ['instapay', 'wallet', 'card'].includes(pm) ? pm : 'cash';
      try {
        const r = await api(`/api/orders/${b.dataset.deliver}/status`, { method: 'POST', body: { status: 'delivered', method: defaultMethod } });
        toast(`تم تسجيل التسليم ✓ فاتورة #${r.order.saleNo}`);
        P.dispatch(main);
      } catch (x) { toast(err(x)); }
    }));
  };
})();
