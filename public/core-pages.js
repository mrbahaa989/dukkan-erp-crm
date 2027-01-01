/* Dukkan ERP — Core pages (products, sales, reports, restaurant, settings) — Bahaa Adam */
(function () {
  'use strict';
  const { api, $, $$, esc, num, money, toast, dialog, confirmDialog, t, loc, owner, can, printReceipt } = DK;

  // ---------- products ----------
  let prodQ = { q: '', low: '' };
  async function pProducts(main) {
    if (!main.querySelector('table') && DK.skeleton) main.innerHTML = DK.skeleton(5);
    const { products } = await api('/api/products?' + new URLSearchParams(prodQ));
    const missingSku = can('products') && !prodQ.q ? products.filter((x) => !String(x.sku || '').trim()).length : 0;
    main.innerHTML = `<div class="page"><div class="page-head"><h1>${t('products')} <span class="muted small">(${products.length})</span></h1><div class="row">
        ${can('products') ? `<button class="btn primary" id="np" type="button">${t('addProduct')}</button>` : ''}<button class="btn" id="rv" type="button">${t('receive')}</button><button class="btn" id="ct" type="button">${t('count')}</button><button class="btn" id="lb2" type="button">${t('labels')}</button>
        ${can('products') ? `<label class="btn" style="cursor:pointer">${t('importCsv')}<input type="file" id="imp" accept=".csv,text/csv" hidden></label><a class="btn" href="/api/products.csv">${t('exportCsv')}</a>` : ''}</div></div>
      ${missingSku ? `<div class="alert warn" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><span>يوجد <b>${num(missingSku)}</b> منتج قديم بدون كود فريد (PLU).</span><button class="btn sm primary" id="sku-bulk" type="button">إكمال الأكواد تلقائيًا</button></div>` : ''}
      <div class="row"><div class="search-wrap"><input type="search" id="q" value="${esc(prodQ.q)}" placeholder="${t('search')}">${prodQ.q ? '<button class="search-clear" id="qc" type="button" aria-label="مسح البحث">✕</button>' : ''}</div><label class="row small"><input type="checkbox" id="lo" ${prodQ.low ? 'checked' : ''}> ${t('lowOnly')}</label></div>
      ${products.length ? `<div class="table-wrap"><table><thead><tr><th>${t('name')}</th><th>الكود</th><th>${t('barcode')}</th><th>${t('category')}</th><th>${t('price')}</th>${can('cost') ? `<th>${t('cost')}</th><th>${t('margin')}</th>` : ''}<th>${t('stock')}</th></tr></thead><tbody>
      ${products.map((p) => `<tr data-id="${p.id}"><td><b>${esc(p.name)}</b></td><td class="mono small">${p.sku ? esc(p.sku) : '<span class="status-txt warn">بدون كود</span>'}</td><td class="mono small muted">${esc(p.barcode || '—')}</td><td>${esc(p.category)}</td><td class="num"><b>${num(p.price)}</b></td>
        ${can('cost') ? `<td class="num muted">${num(p.cost)}</td><td class="num">${p.price ? Math.round(((p.price - p.cost) / p.price) * 100) : 0}%</td>` : ''}<td class="num">${p.low ? `<b class="status-txt bad">${num(p.stock)}</b> <span class="status-txt ${p.stock <= 0 ? 'bad' : 'warn'}">· ${p.stock <= 0 ? t('outBadge') : t('lowBadge')}</span>` : num(p.stock)} <span class="xs muted">${esc(p.unit)}</span></td></tr>`).join('')}
      </tbody></table></div>` : `<div class="card empty"><b>${prodQ.q || prodQ.low ? 'لا توجد منتجات مطابقة' : 'لا توجد منتجات بعد'}</b><span class="small muted">${prodQ.q || prodQ.low ? 'جرّب تغيير كلمة البحث أو إلغاء التصفية.' : 'أضف أول منتج أو استورد ملف CSV للبدء سريعًا.'}</span>${prodQ.q || prodQ.low ? '<button class="btn sm" id="qrst" type="button">عرض كل المنتجات</button>' : ''}</div>`}<p class="small muted">${t('importHint')}</p></div>`;
    let tm;
    $('#q').oninput = () => {
      clearTimeout(tm);
      tm = setTimeout(() => {
        prodQ.q = $('#q').value;
        pProducts(main).then(() => { const i = $('#q'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } });
      }, 260);
    };
    if ($('#qc')) $('#qc').onclick = () => { prodQ.q = ''; pProducts(main); };
    if ($('#qrst')) $('#qrst').onclick = () => { prodQ = { q: '', low: '' }; pProducts(main); };
    $('#lo').onchange = () => { prodQ.low = $('#lo').checked ? '1' : ''; pProducts(main); };
    const reload = () => pProducts(main);
    if ($('#sku-bulk')) $('#sku-bulk').onclick = () => window.DKP?.skuUi?.autoAssignMissing(reload);
    if ($('#np')) $('#np').onclick = () => productForm(null, reload);
    $$('[data-id]', main).forEach((r) => (r.onclick = () => productForm(products.find((p) => p.id === r.dataset.id), reload)));
    $('#rv').onclick = () => (window.DKP?.purchaseForm ? window.DKP.purchaseForm({ done: reload }) : stockForm('receive', products, reload));
    $('#ct').onclick = () => stockForm('count', products, reload);
    $('#lb2').onclick = () => labelsForm(products);
    if ($('#imp')) $('#imp').onchange = async () => {
      const f = $('#imp').files[0];
      $('#imp').value = '';
      if (!f) return;
      if (window.DKP?.openCsvImportPreview) return window.DKP.openCsvImportPreview(f, reload);
      try {
        const r = await api('/api/products/import', { method: 'POST', raw: await f.text() });
        toast(t('imported').replace('{c}', r.created).replace('{u}', r.updated));
        reload();
      } catch (err) { toast(err.message); }
    };
  }

  async function productForm(p, done) {
    const B = DK.B;
    const moves = p ? (await api('/api/products/' + p.id)).moves : [];
    const ro = !can('products') ? 'disabled' : '';
    const d = dialog(`<form id="pf" class="stack"><h2 style="margin:0">${p ? esc(p.name) : t('addProduct')}</h2>
      <label class="field">${t('name')}<input type="text" name="name" value="${esc(p?.name || '')}" required ${ro}></label>
      <div class="grid2"><label class="field">كود المنتج الفريد (مطلوب)<div class="sku-row"><input type="text" name="sku" class="ltr mono" value="${esc(p?.sku || '')}" placeholder="1001" required ${ro}>${can('products') ? `<button class="btn sm" type="button" id="sku-gen-btn">كود تلقائي</button>` : ''}</div><span id="sku-hint" class="xs muted">مطلوب وفريد لكل منتج (يُستخدم أيضًا لكود الميزان PLU).</span></label><label class="field">${t('barcode')} (اختياري)<input type="text" name="barcode" class="ltr mono" value="${esc(p?.barcode || '')}" placeholder="622..." ${ro}></label></div>
      <div class="grid2"><label class="field">${t('category')}<input type="text" name="category" list="cats" value="${esc(p?.category || B.categories[0] || '')}" ${ro}><datalist id="cats">${B.categories.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label><label class="field">${t('unit')}<input type="text" name="unit" list="units" value="${esc(p?.unit || B.units[0] || '')}" ${ro}><datalist id="units">${B.units.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label></div>
      <label class="field">وصف المنتج<input type="text" name="description" maxlength="500" value="${esc(p?.description || '')}" ${ro}></label>
      <div class="field">صورة المنتج (رفع مباشر مضغوط أو رابط خارجي)
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <input type="text" name="imageUrl" class="ltr" placeholder="/api/media/... أو https://..." value="${esc(p?.imageUrl || '')}" ${ro} style="flex:1;min-width:160px">
          ${can('products') ? `<label class="btn sm" style="cursor:pointer">رفع صورة<input type="file" id="pf-img-file" accept="image/*" hidden></label>` : ''}
        </div>
        <div id="pf-img-prev">${p?.imageUrl ? `<img src="${esc(p.imageUrl)}" alt="" style="max-height:76px;border-radius:8px;border:1px solid var(--line);margin-top:6px">` : ''}</div>
      </div>
      <label class="row" style="justify-content:space-between">عرض المنتج في صفحة المنتجات العامة <span class="switch"><input type="checkbox" name="public" ${p?.public !== false ? 'checked' : ''} ${ro}></span></label>
      <div class="grid4"><label class="field">${t('price')}<input type="number" name="price" min="0" step="any" value="${p?.basePrice ?? p?.price ?? ''}" ${ro}></label>${can('cost') ? `<label class="field">${t('cost')}<input type="number" name="cost" min="0" step="any" value="${p?.cost ?? ''}"></label>` : ''}<label class="field">${t('minStock')}<input type="number" name="minStock" min="0" step="any" value="${p?.minStock ?? ''}" ${ro}></label>${p ? '' : `<label class="field">${t('stock')}<input type="number" name="stock" min="0" step="any"></label>`}</div>
      <div class="err" id="pe"></div>${can('products') ? `<div class="row"><button class="btn primary" type="submit">${t('save')}</button>${p ? `<button class="btn danger" type="button" id="pd">${t('del')}</button>` : ''}<span class="spacer"></span><button class="btn" type="button" data-close>${t('close')}</button></div>` : `<div class="row"><span class="spacer"></span><button class="btn" type="button" data-close>${t('close')}</button></div>`}
      ${moves.length ? `<h3 style="margin:8px 0 0">${t('moves')}</h3><div class="stack small">${moves.slice(0, 25).map((m) => `<div class="row"><span class="muted">${new Date(m.at).toLocaleString(loc(), { dateStyle: 'short', timeStyle: 'short' })}</span><span>${t('mv_' + m.type)}</span><b style="color:${m.qty < 0 ? 'var(--bad)' : 'var(--good)'}">${m.qty > 0 ? '+' : ''}${num(m.qty)}</b><span class="muted">${esc(m.ref ? '#' + m.ref : '')} ${esc(m.note)}</span></div>`).join('')}</div>` : ''}</form>`);
    const f = $('#pf', d);
    window.DKP?.skuUi?.wireSkuField(d, { productId: p?.id || null, isNew: !p });
    if ($('#pf-img-file', d)) {
      $('#pf-img-file', d).onchange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          toast('جاري ضغط الصورة ورفعها...');
          const url = await window.DKP.uploadCompressedImage(file, { maxDim: 640, quality: 0.8 });
          f.imageUrl.value = url;
          $('#pf-img-prev', d).innerHTML = `<img src="${esc(url)}" alt="" style="max-height:76px;border-radius:8px;border:1px solid var(--line);margin-top:6px">`;
          toast('تم رفع الصورة بنجاح ✓');
        } catch (err) { toast(err.message); }
      };
    }
    f.onsubmit = async (e) => {
      e.preventDefault();
      const body = { name: f.name.value, barcode: f.barcode.value, sku: f.sku.value, category: f.category.value, unit: f.unit.value, price: f.price.value, cost: f.cost?.value, minStock: f.minStock.value, stock: f.stock?.value, description: f.description.value, imageUrl: f.imageUrl.value, public: f.public.checked };
      try {
        if (p) await api('/api/products/' + p.id, { method: 'PUT', body });
        else await api('/api/products', { method: 'POST', body });
        d.close();
        toast(t('saved'));
        DK.B = await api('/api/basics');
        done();
      } catch (err) { $('#pe', d).textContent = err.message; }
    };
    if ($('#pd', d)) $('#pd', d).onclick = async () => {
      if (!(await confirmDialog(t('delQ'), { danger: true, okText: t('del') }))) return;
      await api('/api/products/' + p.id, { method: 'DELETE', body: {} });
      d.close();
      done();
    };
  }

  function stockForm(kind, products, done) {
    const opts = products.map((p) => `<option value="${p.id}">${esc(p.name)} (${num(p.stock)})</option>`).join('');
    const row = () => `<div class="grid4" data-row><label class="field small">${t('name')}<select>${opts}</select></label><label class="field small">${t('qty')}<input type="number" min="0" step="any"></label>${kind === 'receive' && owner() ? `<label class="field small">${t('cost')}<input type="number" min="0" step="any"></label>` : ''}</div>`;
    const d = dialog(`<form id="sf2" class="stack"><h2 style="margin:0">${t(kind)}</h2>${kind === 'count' ? `<p class="small muted" style="margin:0">${t('countHint')}</p>` : `<div class="grid2"><label class="field">${t('supplier')}<input type="text" name="supplier"></label><label class="field">${t('ref')}<input type="text" name="ref"></label></div>`}
      <div class="stack" id="rows">${row()}</div><button class="btn sm" type="button" id="ar" style="justify-self:start">${t('addLine')}</button>
      <div class="row"><button class="btn primary" type="submit">${t('save')}</button><span class="spacer"></span><button class="btn" type="button" data-close>${t('close')}</button></div></form>`, true);
    $('#ar', d).onclick = () => $('#rows', d).insertAdjacentHTML('beforeend', row());
    $('#sf2', d).onsubmit = async (e) => {
      e.preventDefault();
      const items = $$('[data-row]', d).map((r) => {
        const [sel, q, c] = [$('select', r), ...$$('input', r)];
        return { productId: sel.value, qty: q.value === '' ? null : Number(q.value), cost: c && c.value !== '' ? Number(c.value) : undefined };
      }).filter((x) => x.qty != null);
      try {
        await api(kind === 'receive' ? '/api/stock/receive' : '/api/stock/count', { method: 'POST', body: { items, supplier: e.target.supplier?.value, ref: e.target.ref?.value } });
        d.close();
        toast(t('saved'));
        done();
      } catch (err) { toast(err.message); }
    };
  }

  function labelsForm(products) {
    const B = DK.B;
    const withCode = products.filter((p) => p.barcode || p.sku);
    const d = dialog(`<form id="lf" class="stack"><h2 style="margin:0">${t('labels')}</h2><div class="stack" style="max-height:50vh;overflow:auto">${withCode.map((p) => `<label class="row small"><input type="number" min="0" value="0" data-l="${p.id}" style="width:70px" aria-label="${t('copies')}"> ${esc(p.name)} <span class="muted mono">${esc(p.barcode || p.sku)}</span></label>`).join('')}</div>
      <div class="row"><button class="btn primary" type="submit">${t('print')}</button><span class="spacer"></span><button class="btn" type="button" data-close>${t('close')}</button></div></form>`);
    $('#lf', d).onsubmit = (e) => {
      e.preventDefault();
      const out = [];
      $$('[data-l]', d).forEach((i) => {
        const p = withCode.find((x) => x.id === i.dataset.l);
        for (let k = 0; k < Number(i.value || 0); k++) out.push(`<div class="lbl"><div>${esc(p.name)}</div><img src="/api/barcode.svg?code=${encodeURIComponent(p.barcode || p.sku)}" alt=""><b>${num(p.price)} ${esc(B.currency)}</b></div>`);
      });
      if (!out.length) return;
      const el = $('#print');
      el.className = '';
      el.innerHTML = `<div class="labels">${out.join('')}</div>`;
      d.close();
      const imgs = $$('img', el);
      let left = imgs.length;
      imgs.forEach((im) => { if (im.complete) left--; else im.onload = im.onerror = () => { if (--left <= 0) window.print(); }; });
      if (left <= 0) window.print();
    };
  }

  // ---------- sales ----------
  async function pSales(main, day) {
    if (!main.querySelector('table') && DK.skeleton) main.innerHTML = DK.skeleton(4);
    const r = await api('/api/sales' + (day ? '?day=' + day : ''));
    const avg = r.totals.count ? r.totals.total / r.totals.count : 0;
    main.innerHTML = `<div class="page"><div class="page-head"><h1>${t('sales')}</h1><div class="row"><input type="date" id="d" value="${esc(r.day)}" aria-label="${t('day')}" style="width:auto">${can('reports') ? `<a class="btn sm" href="/api/sales.csv">${t('exportCsv')}</a>` : ''}</div></div>
      <div class="grid4"><div class="kpi accent"><span class="lbl2">${t('revenue')}</span><span class="val">${money(r.totals.total)}</span></div><div class="kpi"><span class="lbl2">${t('count2')}</span><span class="val">${num(r.totals.count)}</span></div><div class="kpi"><span class="lbl2">${t('cashTotal')}</span><span class="val">${money(r.totals.cash)}</span></div><div class="kpi"><span class="lbl2">${t('avgTicket')}</span><span class="val">${money(avg)}</span></div></div>
      ${r.sales.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>${t('time')}</th><th>${t('items')}</th><th>${t('method')}</th><th>${t('total')}</th><th></th></tr></thead><tbody>
      ${r.sales.map((x) => `<tr${x.refunded ? ' style="opacity:.55"' : ''}><td class="mono"><b>${x.no}</b></td><td class="small">${new Date(x.at).toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' })}</td><td class="small">${x.items.map((i) => `${esc(i.name)} × ${num(i.qty)}`).join('، ')}</td><td>${t('m_' + x.method)}</td><td class="num"><b>${num(x.total)}</b></td>
        <td><div class="row nowrap" style="gap:6px">${x.refunded ? `<span class="status-txt muted">${t('refunded')}</span>` : ''}${x.receiptToken ? `<a class="btn xs soft" href="/receipt?t=${encodeURIComponent(x.receiptToken)}" target="_blank" rel="noopener">إيصال رقمي</a>` : ''}<button class="btn xs" type="button" data-rp="${x.no}">${t('reprint')}</button>${can('refund') && !x.refunded ? `<button class="btn xs danger" type="button" data-rf="${x.no}">${t('refund')}</button>` : ''}</div></td></tr>`).join('')}
      </tbody></table></div>` : `<div class="card empty"><b>${t('noSales')}</b><span class="small muted">اختر تاريخًا آخر أو ابدأ عملية بيع جديدة من الكاشير.</span><a class="btn sm primary" href="#pos">فتح الكاشير</a></div>`}</div>`;
    $('#d').onchange = () => pSales(main, $('#d').value);
    $$('[data-rp]', main).forEach((b) => (b.onclick = () => printReceipt(r.sales.find((x) => x.no === Number(b.dataset.rp)))));
    $$('[data-rf]', main).forEach((b) => (b.onclick = async () => {
      if (!(await confirmDialog(t('refundQ'), { danger: true, okText: t('refund') }))) return;
      const reason = await DK.promptDialog('اكتب سبب المرتجع بوضوح:', '', { title: 'اعتماد المرتجع' });
      if (reason === null) return;
      if (!String(reason || '').trim()) { toast('سبب المرتجع مطلوب'); return; }
      try { await api(`/api/sales/${b.dataset.rf}/refund`, { method: 'POST', body: { reason: String(reason).trim() } }); toast(t('saved')); pSales(main, r.day); } catch (err) { toast(err.message); }
    }));
  }

  // ---------- reports ----------
  async function pReport(main) {
    if (DK.skeleton) main.innerHTML = DK.skeleton(4);
    const o = await api('/api/overview');
    const max = Math.max(1, ...o.perDay.map((d) => d.total));
    const hmax = Math.max(1, ...o.month.hours);
    main.innerHTML = `<div class="page"><div class="page-head"><h1>${t('report')}</h1><button class="btn sm" type="button" id="rrf">تحديث</button></div>
      <div class="grid4"><div class="kpi accent"><span class="lbl2">${t('today')}</span><span class="val">${money(o.today.revenue)}</span><span class="sub">${num(o.today.count)} ${t('invoices')}</span></div><div class="kpi good"><span class="lbl2">${t('profit')} ${t('today')}</span><span class="val">${money(o.today.profit)}</span><span class="sub">بعد الخصم والمرتجعات</span></div>
        <div class="kpi"><span class="lbl2">${t('month')}</span><span class="val">${money(o.month.revenue)}</span><span class="sub">${t('avgTicket')} ${num(o.month.avgTicket)}</span></div><div class="kpi good"><span class="lbl2">${t('profit')} ${t('month')}</span><span class="val">${money(o.month.profit)}</span><span class="sub">${num(o.month.refunds)} ${t('refunds')}</span></div></div>
      <section class="card"><h2>${t('last30')}</h2><div class="bars" style="grid-template-columns:repeat(30,1fr);gap:4px">${o.perDay.map((d, i) => `<div class="bar ${i === 29 ? 'today' : ''}" title="${esc(d.day)}: ${num(d.total)}"><i style="height:${Math.max(2, Math.round((d.total / max) * 116))}px"></i></div>`).join('')}</div><div class="row xs muted" style="margin-top:6px"><span>${esc(o.perDay[0]?.day || '')}</span><span class="spacer"></span><span>${esc(o.perDay[o.perDay.length - 1]?.day || '')}</span></div></section>
      <div class="grid2"><section class="card"><h2>${t('lowList')} <span class="muted small">· ${o.out} ${t('outN')}</span></h2>${o.low.length ? `<table style="min-width:0"><tbody>${o.low.map((p) => `<tr><td>${esc(p.name)}</td><td class="num"><b style="color:var(--bad)">${num(p.stock)}</b> / ${num(p.minStock)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">—</p>'}</section>
        <section class="card"><h2>${t('top')} · ${t('month')}</h2><table style="min-width:0"><tbody>${o.month.top.map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${num(p.qty)}</td><td class="num">${money(p.revenue)}</td><td class="num muted">${num(p.profit)}</td></tr>`).join('')}</tbody></table></section></div>
      <div class="grid2"><section class="card"><h2>${t('byCat')}</h2><table style="min-width:0"><tbody>${o.month.byCategory.map((c) => `<tr><td>${esc(c.k)}</td><td class="num">${money(c.v)}</td></tr>`).join('')}</tbody></table>
          <h2>${t('byMethod')}</h2><table style="min-width:0"><tbody>${o.month.byMethod.map((c) => `<tr><td>${t('m_' + c.k)}</td><td class="num">${money(c.v)}</td></tr>`).join('')}</tbody></table></section>
        <section class="card"><h2>${t('byHour')}</h2><div class="bars" style="grid-template-columns:repeat(24,1fr)">${o.month.hours.map((h, i) => `<div class="bar" title="${i}:00 · ${num(h)}"><i style="height:${Math.max(2, Math.round((h / hmax) * 110))}px"></i></div>`).join('')}</div><div class="row small muted"><span>0:00</span><span class="spacer"></span><span>23:00</span></div>
          <p>${t('stockValue')}: <b>${money(o.stockValue)}</b> · ${t('retail')} ${money(o.retailValue)}</p><p class="small muted">${t('refunds')}: ${o.month.refunds} · ${t('discount')}: ${num(o.month.discounts)}</p></section></div></div>`;
    $('#rrf', main).onclick = () => pReport(main);
  }

  // ---------- legacy restaurant fallback ----------
  async function pRestaurant(main) {
    const refresh = async () => {
      const [overview, products] = await Promise.all([api('/api/erp/restaurant/overview'), api('/api/products')]);
      const active = overview.orders.filter((o) => !['closed', 'cancelled'].includes(o.status));
      main.innerHTML = `<div class="page"><div class="page-head"><div><h1>إدارة المطعم والكافيه</h1><p class="muted small">الطاولات · قائمة الطعام · الوصفات · طلبات المطبخ · التحصيل</p></div><button class="btn" id="restaurant-refresh">تحديث</button></div>
        <div class="grid4"><div class="card"><div class="muted small">الطلبات النشطة</div><div class="total">${active.length}</div></div><div class="card"><div class="muted small">المبالغ المتبقية</div><div class="total">${money(overview.unpaid)}</div></div><div class="card"><div class="muted small">الطاولات</div><div class="total">${overview.tables.length}</div></div><div class="card"><div class="muted small">أصناف القائمة</div><div class="total">${overview.menu.length}</div></div></div>
        <div class="grid2"><form class="card stack" id="restaurant-table-form"><h2>إضافة طاولة</h2><label class="field">اسم الطاولة<input name="name" required maxlength="80" placeholder="طاولة 1"></label><label class="field">عدد المقاعد<input name="seats" type="number" min="1" max="100" value="4"></label><label class="field">المنطقة<input name="zone" value="الداخل"></label><button class="btn primary">حفظ الطاولة</button></form>
        <form class="card stack" id="restaurant-menu-form"><h2>إضافة صنف للقائمة</h2><label class="field">اسم الصنف<input name="name" required maxlength="120"></label><label class="field">القسم<input name="category" value="رئيسي"></label><label class="field">السعر<input name="price" type="number" min="0" step="0.01" required></label><button class="btn primary">حفظ الصنف</button></form></div>
        <form class="card stack" id="restaurant-recipe-form"><h2>وصفة وربطها بالمخزون</h2><p class="small muted">حدد كمية المكون التي تُستهلك عند بيع وحدة واحدة من الصنف.</p><div class="grid3"><label class="field">صنف القائمة<select name="menuItemId" required>${overview.menu.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label><label class="field">مكون المخزون<select name="productId" required>${products.products.map((x) => `<option value="${esc(x.id)}">${esc(x.name)} — رصيد ${num(x.stock)}</option>`).join('')}</select></label><label class="field">الكمية لكل وجبة<input name="qty" type="number" min="0.001" step="0.001" required></label></div><button class="btn">حفظ الوصفة</button></form>
        <form class="card stack" id="restaurant-order-form"><h2>فتح طلب جديد</h2><div class="grid3"><label class="field">طريقة الخدمة<select name="serviceType"><option value="dine_in">داخل المطعم</option><option value="takeaway">تيك أواي</option><option value="delivery">توصيل</option></select></label><label class="field">الطاولة<select name="tableId"><option value="">بدون طاولة</option>${overview.tables.filter((tb) => tb.active && tb.status === 'available').map((tb) => `<option value="${esc(tb.id)}">${esc(tb.name)}</option>`).join('')}</select></label><label class="field">العميل<input name="customerName" placeholder="اختياري"></label></div><div class="grid3"><label class="field">الصنف<select name="menuItemId" required>${overview.menu.filter((x) => x.active).map((x) => `<option value="${esc(x.id)}">${esc(x.name)} — ${money(x.price)}</option>`).join('')}</select></label><label class="field">الكمية<input name="qty" type="number" min="0.001" step="0.001" value="1" required></label><label class="field">ملاحظات للمطبخ<input name="notes" maxlength="300"></label></div><button class="btn primary">إرسال الطلب</button></form>
        <section class="card stack"><h2>الطاولات</h2><div class="grid3">${overview.tables.map((tb) => `<div class="card"><b>${esc(tb.name)}</b><div class="small muted">${esc(tb.zone || '')} · ${num(tb.seats)} مقاعد</div><span class="badge">${tb.status === 'occupied' ? 'مشغولة' : 'متاحة'}</span></div>`).join('') || '<p class="muted">لا توجد طاولات بعد.</p>'}</div></section>
        <section class="card stack"><h2>طلبات المطبخ والطلبات المفتوحة</h2>${active.length ? active.map((o) => `<div class="card stack"><div class="row"><b>طلب #${o.number}</b><span class="spacer"></span><b>${money(o.total)}</b></div><div class="small muted">${o.tableName ? `طاولة ${esc(o.tableName)} · ` : ''}${o.serviceType === 'delivery' ? 'توصيل' : o.serviceType === 'dine_in' ? 'داخل المطعم' : 'تيك أواي'} · ${o.status} · ${o.paymentStatus || 'unpaid'}</div><div>${o.items.map((i) => `${esc(i.name)} × ${num(i.qty)}`).join('، ')}</div><div class="row wrap"><button class="btn sm" data-order-status="${esc(o.id)}" data-next-status="${o.status === 'new' ? 'preparing' : o.status === 'preparing' ? 'ready' : o.status === 'ready' ? 'served' : 'closed'}">${o.status === 'new' ? 'إرسال للمطبخ' : o.status === 'preparing' ? 'جاهز' : o.status === 'ready' ? 'تم التقديم' : 'إغلاق الطلب'}</button><button class="btn sm" data-order-pay="${esc(o.id)}" data-remaining="${Math.max(0, o.total - o.paid)}">تحصيل المتبقي (${money(Math.max(0, o.total - o.paid))})</button></div></div>`).join('') : '<p class="muted">لا توجد طلبات مفتوحة.</p>'}</section></div>`;
      $('#restaurant-refresh').onclick = refresh;
      $('#restaurant-table-form').onsubmit = async (e) => { e.preventDefault(); const f = e.currentTarget; try { await api('/api/erp/restaurant/tables', { method: 'POST', body: { name: f.name.value, seats: Number(f.seats.value), zone: f.zone.value } }); toast('تم حفظ الطاولة'); refresh(); } catch (err) { toast(err.message); } };
      $('#restaurant-menu-form').onsubmit = async (e) => { e.preventDefault(); const f = e.currentTarget; try { await api('/api/erp/restaurant/menu', { method: 'POST', body: { name: f.name.value, category: f.category.value, price: Number(f.price.value) } }); toast('تم حفظ الصنف'); refresh(); } catch (err) { toast(err.message); } };
      $('#restaurant-recipe-form').onsubmit = async (e) => { e.preventDefault(); const f = e.currentTarget; try { await api('/api/erp/restaurant/recipes', { method: 'POST', body: { menuItemId: f.menuItemId.value, ingredients: [{ productId: f.productId.value, qty: Number(f.qty.value) }] } }); toast('تم حفظ الوصفة'); } catch (err) { toast(err.message); } };
      $('#restaurant-order-form').onsubmit = async (e) => { e.preventDefault(); const f = e.currentTarget; try { await api('/api/erp/restaurant/orders', { method: 'POST', body: { serviceType: f.serviceType.value, tableId: f.tableId.value || undefined, customerName: f.customerName.value, items: [{ menuItemId: f.menuItemId.value, qty: Number(f.qty.value), notes: f.notes.value }] } }); toast('تم فتح الطلب'); refresh(); } catch (err) { toast(err.message); } };
      $$('[data-order-status]', main).forEach((b) => (b.onclick = async () => { try { await api(`/api/erp/restaurant/orders/${encodeURIComponent(b.dataset.orderStatus)}/status`, { method: 'PATCH', body: { status: b.dataset.nextStatus } }); refresh(); } catch (err) { toast(err.message); } }));
      $$('[data-order-pay]', main).forEach((b) => (b.onclick = async () => {
        const amount = Number(b.dataset.remaining);
        if (!(amount > 0)) return;
        const d = dialog(`<form id="restaurant-payment" class="stack"><h2>تحصيل الطلب</h2><label class="field">المبلغ<input name="amount" type="number" min="0.01" max="${amount}" step="0.01" value="${amount}" required></label><label class="field">طريقة الدفع<select name="method"><option value="cash">نقدي</option><option value="card">بطاقة</option><option value="bank">تحويل بنكي</option><option value="wallet">محفظة</option></select></label><div class="row"><button class="btn primary">تأكيد التحصيل</button><button class="btn" type="button" data-close>إلغاء</button></div></form>`);
        $('#restaurant-payment', d).onsubmit = async (e) => {
          e.preventDefault();
          const f = e.currentTarget;
          try { await api(`/api/erp/restaurant/orders/${encodeURIComponent(b.dataset.orderPay)}/payments`, { method: 'POST', body: { amount: Number(f.amount.value), method: f.method.value } }); d.close(); toast('تم تسجيل التحصيل'); refresh(); } catch (err) { toast(err.message); }
        };
      }));
    };
    try { await refresh(); } catch (err) { main.innerHTML = `<div class="card"><h2>تعذر تحميل وحدة المطاعم</h2><p>${esc(err.message)}</p></div>`; }
  }

  // ---------- settings ----------
  async function pSettings(main) {
    const B = DK.B;
    const { settings: s } = await api('/api/settings');
    const hook = `${location.origin}/hooks/order?key=${s.hookKey}`;
    main.innerHTML = `<div class="page"><div class="page-head"><h1>${t('settings')}</h1><div class="row wrap" style="gap:8px"><a class="btn sm soft" href="#owner">لوحة المالك</a><a class="btn sm" href="#system">الترخيص والنسخ</a></div></div>
      <form class="card" id="sf" style="max-width:780px"><h2>${t('general')}</h2>
        <h3>نوع النشاط وإعدادات التشغيل</h3><div class="grid2"><label class="field">نوع النشاط<select name="businessType"><option value="general" ${s.businessType === 'general' ? 'selected' : ''}>محل تجاري عام</option><option value="spice_shop" ${s.businessType === 'spice_shop' ? 'selected' : ''}>عطارة</option><option value="pharmacy" ${s.businessType === 'pharmacy' ? 'selected' : ''}>صيدلية</option><option value="clothing" ${s.businessType === 'clothing' ? 'selected' : ''}>ملابس وأحذية</option><option value="electronics" ${s.businessType === 'electronics' ? 'selected' : ''}>موبايلات وإلكترونيات</option><option value="hardware" ${s.businessType === 'hardware' ? 'selected' : ''}>أدوات ومواد بناء</option><option value="bookshop" ${s.businessType === 'bookshop' ? 'selected' : ''}>مكتبة وهدايا</option><option value="auto_parts" ${s.businessType === 'auto_parts' ? 'selected' : ''}>قطع غيار سيارات</option><option value="mini_market" ${s.businessType === 'mini_market' ? 'selected' : ''}>ميني ماركت</option><option value="supermarket" ${s.businessType === 'supermarket' ? 'selected' : ''}>سوبر ماركت</option><option value="hypermarket" ${s.businessType === 'hypermarket' ? 'selected' : ''}>سوبر ماركت كبير / هايبر ماركت</option><option value="wholesale" ${s.businessType === 'wholesale' ? 'selected' : ''}>تجارة جملة وتوزيع</option><option value="retail_wholesale" ${s.businessType === 'retail_wholesale' ? 'selected' : ''}>جملة وقطاعي</option><option value="restaurant" ${s.businessType === 'restaurant' ? 'selected' : ''}>مطعم</option><option value="cafe" ${s.businessType === 'cafe' ? 'selected' : ''}>كافيه</option></select></label><label class="field">حجم النشاط<select name="businessSize"><option value="single_small" ${s.businessSize === 'single_small' ? 'selected' : ''}>صغير — محل واحد</option><option value="single_medium" ${s.businessSize === 'single_medium' ? 'selected' : ''}>متوسط — محل واحد</option><option value="single_large" ${(!s.businessSize || s.businessSize === 'single_large') ? 'selected' : ''}>كبير — محل واحد</option></select></label></div>
        <fieldset style="border:1px solid var(--line);border-radius:12px;padding:10px"><legend>طرق البيع والخدمة</legend><div class="grid2">${[['piece', 'بالقطعة'], ['weight', 'بالوزن / الكيلو'], ['volume', 'باللتر / الحجم'], ['wholesale', 'جملة'], ['retail', 'قطاعي'], ['dine_in', 'داخل المطعم'], ['takeaway', 'تيك أواي'], ['delivery', 'توصيل']].map(([v, l]) => `<label><input type="checkbox" name="salesMode" value="${v}" ${(s.salesModes || ['piece', 'weight', 'wholesale']).includes(v) ? 'checked' : ''}> ${l}</label>`).join('')}</div></fieldset>
        <div class="grid2"><label class="field">اسم المحل / النشاط<input type="text" name="businessName" value="${esc(s.businessName)}"></label><label class="field">${t('phone')}<input type="tel" name="phone" class="ltr" value="${esc(s.phone)}"></label></div>
        <div class="card stack" style="gap:6px"><label class="row" style="gap:8px"><input type="checkbox" name="loyaltyOn" ${B.loyalty?.on ? 'checked' : ''}><b>نقاط الولاء للعملاء</b></label><p class="small muted" style="margin:0">العميل المسجّل يكسب نقط على كل فاتورة، ويستبدلها بخصم في فاتورة بعدها. المرتجع بيرجّع النقاط.</p><div class="grid2"><label class="field">كل كام جنيه = نقطة<input name="loyaltyEarnEvery" inputmode="decimal" value="${B.loyalty?.earnEvery ?? 10}"></label><label class="field">قيمة النقطة بالجنيه<input name="loyaltyPointValue" inputmode="decimal" value="${B.loyalty?.pointValue ?? 0.5}"></label></div></div>
        <label class="field">رقم التسجيل الضريبي (بيظهر على الفاتورة وفي الفاتورة الإلكترونية)<input type="text" name="taxId" class="ltr" value="${esc(s.taxId || '')}"></label>
        <label class="field">${t('address')}<input type="text" name="address" value="${esc(s.address)}"></label>
        <div class="grid4"><label class="field">${t('currency')}<input type="text" name="currency" value="${esc(s.currency)}"></label><label class="field">${t('taxRate')}<input type="number" name="taxRate" min="0" max="50" step="any" value="${s.taxRate}"></label><label class="field">رسوم التوصيل<input type="number" name="deliveryFee" min="0" step="any" value="${s.deliveryFee || 0}"></label><label class="field">${t('tz')}<input type="text" name="timezone" class="ltr" value="${esc(s.timezone)}"></label></div>
        <label class="field">اللغة الافتراضية للنظام<select name="lang" style="max-width:220px"><option value="ar" ${s.lang !== 'en' ? 'selected' : ''}>العربية (RTL)</option><option value="en" ${s.lang === 'en' ? 'selected' : ''}>English</option></select></label>
        <label class="row" style="justify-content:space-between">${t('taxIncluded')}<span class="switch"><input type="checkbox" name="taxIncluded" ${s.taxIncluded ? 'checked' : ''}></span></label>
        <label class="row" style="justify-content:space-between">${t('allowNegative')}<span class="switch"><input type="checkbox" name="allowNegative" ${s.allowNegative ? 'checked' : ''}></span></label>
        <label class="field">${t('footer')}<input type="text" name="footer" value="${esc(s.footer)}"></label>
        <div class="grid2"><label class="field">${t('categories')}<textarea name="categories" rows="5">${esc(s.categories.join('\n'))}</textarea></label><label class="field">${t('units')}<textarea name="units" rows="5">${esc(s.units.join('\n'))}</textarea></label></div>
        <label class="field">${t('staffPin')}<input type="password" name="staffPin" class="ltr" inputmode="numeric" autocomplete="new-password" placeholder="${s.hasStaffPin ? 'تم التعيين — اتركه فارغًا للإبقاء' : '4 إلى 8 أرقام'}" value="" style="max-width:260px"></label>${s.hasStaffPin ? `<label class="row small" style="gap:6px;margin:0"><input type="checkbox" name="clearStaffPin"> مسح رمز الكاشير المشترك</label>` : ''}<p class="small muted" style="margin:0">${t('staffHint')}</p>
        <h2>هوية المحل والمتجر</h2>
        <p class="small muted">اكتب اسم نشاطك وارفع شعاره؛ سيظهران للعملاء في صفحة المتجر.</p>
        <div class="grid2"><label class="field">شعار المحل (PNG / JPG / WebP)<input type="file" id="brandLogoFile" accept="image/png,image/jpeg,image/webp"><small class="muted">حتى 1.5 ميجابايت</small></label><label class="field">لون المتجر الأساسي<input type="color" name="brandColor" value="${esc(s.brandColor || '#0f766e')}" style="height:44px;padding:4px"></label></div>
        <div class="row" style="align-items:center;gap:12px"><img id="brandLogoPreview" src="${esc(s.brandLogo || '')}" alt="معاينة الشعار" style="${s.brandLogo ? '' : 'display:none;'}width:64px;height:64px;object-fit:contain;border:1px solid var(--line);border-radius:12px;background:#fff;padding:5px"><button class="btn sm" type="button" id="clearBrandLogo">إزالة الشعار</button><a class="btn sm" href="/store" target="_blank" rel="noopener">معاينة المتجر</a></div>
        <h2>واتساب والمتجر الإلكتروني</h2>
        <p class="small muted">صندوق استقبال والرد على رسائل واتساب: <a href="/inbox" target="_blank" rel="noopener">افتح صندوق الرسائل</a>. لإكمال الربط الرسمي راجع دليل WhatsApp Cloud API واضبط أسرار Meta على الخادم فقط.</p>
        <label class="field">رقم واتساب الطلبات والعملاء (بصيغة دولية أو رقم مصري)<input type="tel" name="whatsappNumber" class="ltr" inputmode="tel" placeholder="2010xxxxxxxx" value="${esc(s.whatsappNumber || s.phone || '')}"></label>
        <label class="field">عنوان صفحة المنتجات<input type="text" name="storefrontTitle" value="${esc(s.storefrontTitle || 'منتجاتنا')}"></label>
        <label class="field">وصف صفحة المنتجات<input type="text" name="storefrontDescription" value="${esc(s.storefrontDescription || 'تصفح المنتجات واطلب مباشرة عبر واتساب')}"></label>
        <label class="row" style="justify-content:space-between">تفعيل صفحة المنتجات العامة <span class="switch"><input type="checkbox" name="storefrontEnabled" ${s.storefrontEnabled !== false ? 'checked' : ''}></span></label>
        <label class="row" style="justify-content:space-between">إظهار الكميات المتاحة للعملاء <span class="switch"><input type="checkbox" name="storefrontShowStock" ${s.storefrontShowStock ? 'checked' : ''}></span></label>
        <p class="small muted">رابط صفحة المنتجات: <a href="/store" target="_blank" rel="noopener">${esc(location.origin)}/store</a> — العملاء يختارون المنتجات ويرسلون الطلب إلى واتساب، ولا يتم خصم المخزون إلا بعد تسجيل البيع/تأكيد الطلب داخل دكان.</p>
        <h2>${t('integrations')}</h2><label class="field">${t('webhook')}<input type="url" name="webhookUrl" class="ltr" value="${esc(s.webhookUrl)}"></label>
        <p class="small muted" style="margin:0">${t('hook')}</p><div class="copy"><pre>${esc(hook)}</pre><button class="btn sm" type="button" id="hc">${t('copy')}</button></div>
        <div class="row"><button class="btn primary" type="submit">${t('save')}</button></div></form>
      <form class="card" id="pf" style="max-width:480px"><h2>${t('pwTitle')}</h2><label class="field" for="pc">${t('current')}<input type="password" id="pc" autocomplete="current-password"></label><label class="field" for="pn">${t('next')}<input type="password" id="pn" autocomplete="new-password"></label><div class="err" id="pe"></div><div class="row" style="flex-wrap:wrap"><button class="btn primary" type="submit">${t('changePw')}</button><button class="btn" type="button" id="logoutAll">تسجيل الخروج من كل الأجهزة</button></div><p class="muted small" style="margin:0">لو ضاع جهاز أو شاركت كلمة المرور، ده بيقفل كل الجلسات المفتوحة ما عدا جلستك الحالية.</p></form>
      <div id="ops-sessions-root"></div>
      <p class="muted small">دكان · ${esc(DK.session?.version || '')} · جميع الحقوق محفوظة · Bahaa Adam</p></div>`;
    const f = $('#sf');
    let brandLogo = s.brandLogo || '';
    $('#brandLogoFile').onchange = () => {
      const file = $('#brandLogoFile').files[0];
      if (!file) return;
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 1.5 * 1024 * 1024) {
        toast('اختر صورة PNG أو JPG أو WebP بحجم لا يتجاوز 1.5 ميجابايت');
        $('#brandLogoFile').value = '';
        return;
      }
      const reader = new FileReader();
      reader.onload = () => { brandLogo = String(reader.result); $('#brandLogoPreview').src = brandLogo; $('#brandLogoPreview').style.display = ''; };
      reader.readAsDataURL(file);
    };
    $('#clearBrandLogo').onclick = () => { brandLogo = ''; $('#brandLogoPreview').removeAttribute('src'); $('#brandLogoPreview').style.display = 'none'; $('#brandLogoFile').value = ''; };
    const lines = (v) => v.split('\n').map((x) => x.trim()).filter(Boolean);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const pinVal = f.staffPin.value.trim();
      const clearPin = Boolean(f.clearStaffPin?.checked);
      try {
        await api('/api/settings', { method: 'PUT', body: { settings: { lang: f.lang.value, loyaltyOn: f.loyaltyOn.checked, loyaltyEarnEvery: f.loyaltyEarnEvery.value, loyaltyPointValue: f.loyaltyPointValue.value, taxId: f.taxId.value, businessName: f.businessName.value, businessType: f.businessType.value, businessSize: f.businessSize.value, salesModes: $$('input[name="salesMode"]:checked', f).map((x) => x.value), brandLogo, brandColor: f.brandColor.value, phone: f.phone.value, address: f.address.value, currency: f.currency.value, taxRate: Number(f.taxRate.value || 0), deliveryFee: Number(f.deliveryFee?.value || 0), timezone: f.timezone.value, taxIncluded: f.taxIncluded.checked, allowNegative: f.allowNegative.checked, footer: f.footer.value, categories: lines(f.categories.value), units: lines(f.units.value), ...(pinVal ? { staffPin: pinVal } : {}), ...(clearPin ? { clearStaffPin: true } : {}), webhookUrl: f.webhookUrl.value, whatsappNumber: f.whatsappNumber.value, storefrontTitle: f.storefrontTitle.value, storefrontDescription: f.storefrontDescription.value, storefrontEnabled: f.storefrontEnabled.checked, storefrontShowStock: f.storefrontShowStock.checked } } });
        DK.B = await api('/api/basics');
        toast(t('saved'));
        if (pinVal || clearPin) pSettings(main);
      } catch (err) { toast(err.message); }
    };
    $('#hc').onclick = async () => { try { await navigator.clipboard.writeText(hook); toast(t('copied')); } catch { toast(hook); } };
    $('#logoutAll').onclick = async () => {
      if (!(await confirmDialog('هتتقفل كل الجلسات على كل الأجهزة (غير الجهاز ده). متأكد؟', { danger: true, okText: 'إغلاق الجلسات' }))) return;
      try { await api('/api/logout-all', { method: 'POST', body: {} }); toast('اتقفلت كل الجلسات الأخرى ✓'); } catch (err) { toast(err.message); }
    };
    $('#pf').onsubmit = async (e) => {
      e.preventDefault();
      try { await api('/api/password', { method: 'POST', body: { current: $('#pc').value, next: $('#pn').value } }); toast(t('saved')); } catch (err) { $('#pe').textContent = err.message; }
    };
    window.DKP?.renderOpsAndSessions?.($('#ops-sessions-root', main));
  }

  window.DKP = window.DKP || {};
  window.DKP._core = { pProducts, pSales, pReport, pRestaurant, pSettings };
})();
