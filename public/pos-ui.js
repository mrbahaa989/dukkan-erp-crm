/* Dukkan ERP — Search-only fast POS cashier UI — Bahaa Adam */
(function () {
  'use strict';
  const { api, $, $$, esc, num, toast, dialog, confirmDialog, t, loc, owner, icon, waLink, get, set, beep, localQuote, round2, readQ, writeQ } = DK;
  const MAX_RESULTS = 40;
  let bundles = [], prodIndex = [], bundleIndex = [];
  let cart = [], disc = 0, down = 0, rp = 0, couponCode = '', couponDiscount = 0;
  let payMethod = 'cash', cat = '', cust = null, lastTot = { total: 0 };
  let splitRows = { cash: 0, instapay: 0, wallet: 0, card: 0, credit: 0 };
  let stream = null, scanTimer = null, quoteCtrl = null, searchTimer = null;
  let activeIdx = -1, submitting = false, cartClientId = '';
  let warehouses = [], activeWhId = '';
  const stockOf = (pr) => (activeWhId && pr?.stocks && Object.prototype.hasOwnProperty.call(pr.stocks, activeWhId) ? Number(pr.stocks[activeWhId]) || 0 : Number(pr?.stock) || 0);

  const ensureClientId = () => {
    if (!cartClientId) {
      cartClientId = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }
    return cartClientId;
  };
  const resetCartState = () => {
    cart = []; disc = 0; down = 0; rp = 0; couponCode = ''; couponDiscount = 0;
    payMethod = 'cash'; cust = null; cartClientId = '';
    splitRows = { cash: 0, instapay: 0, wallet: 0, card: 0, credit: 0 };
  };
  const announce = (msg) => {
    const el = $('#posLive');
    if (el) el.textContent = msg;
  };

  function buildIndex() {
    const catalog = DK.catalog || [];
    prodIndex = new Array(catalog.length);
    for (let i = 0; i < catalog.length; i++) {
      const p = catalog[i];
      const name = String(p.name || '');
      const bc = String(p.barcode || '');
      const sku = String(p.sku || '');
      prodIndex[i] = {
        p,
        bc,
        bcLow: bc.toLowerCase(),
        skuLow: sku.toLowerCase(),
        hay: `${name} ${bc} ${sku}`.toLowerCase(),
      };
    }
    bundleIndex = bundles.map((b) => ({ b, hay: String(b.name || '').toLowerCase() }));
  }

  function stopCam() {
    clearInterval(scanTimer);
    scanTimer = null;
    if (stream) {
      stream.getTracks().forEach((x) => x.stop());
      stream = null;
    }
  }

  function addToCart(pr) {
    const B = DK.B;
    const line = cart.find((l) => !l.bundleId && l.productId === pr.id);
    const want = (line ? line.qty : 0) + 1;
    const st = stockOf(pr);
    if (!B.allowNegative && st < want) {
      beep(false);
      toast(`${t('noStock')}: ${pr.name}`);
      return;
    }
    if (line) line.qty = want;
    else {
      ensureClientId();
      cart.push({ productId: pr.id, name: pr.name, price: pr.price, qty: 1, stock: st, unit: pr.unit || '' });
    }
    beep(true);
    announce(`تمت إضافة ${pr.name} إلى الفاتورة`);
    drawCart();
  }

  function addBundleToCart(bd) {
    const line = cart.find((l) => l.bundleId === bd.id);
    if (line) line.qty += 1;
    else {
      ensureClientId();
      cart.push({ bundleId: bd.id, productId: `bundle:${bd.id}`, name: `باقة: ${bd.name}`, price: bd.price, qty: 1, stock: 999, unit: 'باقة' });
    }
    beep(true);
    announce(`تمت إضافة باقة ${bd.name} إلى الفاتورة`);
    drawCart();
  }

  async function scanCode(code) {
    const c = String(code).trim();
    if (!c) return;
    const cLow = c.toLowerCase();
    const hit = prodIndex.find((x) => x.bc === c || x.skuLow === cLow);
    if (hit) return addToCart(hit.p);
    try {
      const r = await api('/api/scan?code=' + encodeURIComponent(c));
      addToCart(r.product);
    } catch {
      beep(false);
      toast(t('notFound'));
    }
  }

  function rank(x, y) {
    return (y.fav ? 1 : 0) - (x.fav ? 1 : 0) || (y.sold30 || 0) - (x.sold30 || 0) || x.name.localeCompare(y.name);
  }

  async function pPos(main) {
    const B = DK.B;
    try {
      const [pr, bd, whRes] = await Promise.all([
        api('/api/products'),
        api('/api/bundles').catch(() => ({ bundles: [] })),
        api('/api/erp/warehouses').catch(() => ({ items: [] })),
      ]);
      DK.catalog = pr.products || [];
      bundles = (bd.bundles || []).filter((x) => x.active !== false);
      warehouses = (Array.isArray(whRes?.items) ? whRes.items : []).filter((w) => w && w.active !== false);
      const savedWh = window.DKSync?.getSelectedWarehouseId?.() || '';
      activeWhId = warehouses.some((w) => w.id === savedWh) ? savedWh : (warehouses[0]?.id || '');
      if (activeWhId) window.DKSync?.setSelectedWarehouseId?.(activeWhId);
      buildIndex();
      DK.saveCatalogDeferred(DK.catalog);
      window.DKSync?.saveCatalog?.(DK.catalog).catch(() => {});
    } catch (e) {
      if (!e.offline) throw e;
      const idbCat = await window.DKSync?.loadCatalog?.().catch(() => []);
      const cached = Array.isArray(idbCat) && idbCat.length ? idbCat : (get('dk_catalog') ? JSON.parse(get('dk_catalog')) : []);
      if (!cached.length) throw e;
      DK.catalog = cached;
      bundles = [];
      activeWhId = window.DKSync?.getSelectedWarehouseId?.() || '';
      buildIndex();
      toast('وضع دون اتصال: تم تحميل الكتالوج من الذاكرة المحلية');
    }

    try {
      const fq = JSON.parse(sessionStorage.getItem('dk_from_quote') || 'null');
      if (fq) {
        sessionStorage.removeItem('dk_from_quote');
        cart = [];
        for (const it of fq.items) {
          const pr = DK.catalog.find((x) => x.id === it.productId);
          if (pr) cart.push({ productId: pr.id, name: pr.name, price: it.price, qty: it.qty, stock: pr.stock, unit: pr.unit });
        }
        disc = fq.discount || 0;
        if (fq.partyId) {
          const r = await api('/api/books/parties/' + fq.partyId).catch(() => null);
          if (r) cust = r.party;
        }
        window._quoteId = fq.id;
        toast('اتحمّل عرض السعر في الفاتورة');
      }
    } catch { /* ignore invalid session quote */ }

    main.innerHTML = `<div class="page"><div class="pos">
      <section class="stack"><div id="shiftbar"></div>
        <form class="scan" id="sf" role="search"><input type="search" id="sc" placeholder="${t('scanPh')}" autocomplete="off" aria-label="${t('scanPh')}" aria-controls="tiles" aria-autocomplete="list" style="flex:1">${warehouses.length > 1 ? `<select id="posBranch" aria-label="الفرع" style="min-height:42px;max-width:170px">${warehouses.map((w) => `<option value="${esc(w.id)}" ${w.id === activeWhId ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select>` : ''}<button class="btn" type="button" id="cam">${icon('camera')} ${t('camera')}</button></form>
        <div id="posLive" class="sr-only" aria-live="polite" aria-atomic="true"></div>
        <div id="camBox"></div>
        <div id="bundlesBox"></div>
        <div id="catsBox"></div>
        <div class="row" id="tilehint" style="flex-wrap:wrap;gap:8px"></div>
        <div class="grid-p" id="tiles" role="listbox" aria-label="نتائج البحث"></div></section>
      <aside class="card cart" id="cart" aria-label="فاتورة البيع"></aside></div>
      <button class="cartbar" id="cartbar" type="button" hidden></button></div>`;

    const applyActive = (nextIdx) => {
      const items = $$('[data-p]:not([disabled])', $('#tiles'));
      if (!items.length) { activeIdx = -1; return; }
      activeIdx = ((nextIdx % items.length) + items.length) % items.length;
      items.forEach((btn, idx) => {
        const isAct = idx === activeIdx;
        btn.classList.toggle('is-active', isAct);
        btn.setAttribute('aria-selected', String(isAct));
        if (isAct) {
          btn.scrollIntoView({ block: 'nearest' });
          announce(`${btn.querySelector('b')?.textContent || ''}`);
        }
      });
    };

    const drawResults = () => {
      const scEl = $('#sc');
      const tilesEl = $('#tiles');
      const hintEl = $('#tilehint');
      const catsBox = $('#catsBox');
      const bundlesBox = $('#bundlesBox');
      if (!scEl || !tilesEl) return;

      const q = scEl.value.trim().toLowerCase();

      // Strict search-only cashier rule: render zero products and zero bundles when search input is empty.
      if (!q) {
        cat = '';
        activeIdx = -1;
        if (bundlesBox) bundlesBox.innerHTML = '';
        if (catsBox) catsBox.innerHTML = '';
        if (hintEl) hintEl.innerHTML = '';
        tilesEl.innerHTML = `<div class="card pos-welcome" style="grid-column:1/-1"><span class="empty-ico" aria-hidden="true">${icon('search')}</span><b style="font-size:1.08rem">ابحث باسم المنتج أو الكود أو امسح الباركود</b><span class="small muted">${DK.catalog.length ? `${num(DK.catalog.length)} صنف جاهز للبحث الفوري — لا يتم عرض أي منتج إلا بعد الكتابة أو المسح لضمان سرعة الكاشير` : (owner() ? 'لسه مفيش منتجات — <a href="#products">ضيف أول منتج</a>' : 'اطلب من المالك يضيف المنتجات.')}</span><div class="pos-shortcuts"><span><kbd class="kbd">F2</kbd> بحث</span><span><kbd class="kbd">↑↓</kbd> تنقل</span><span><kbd class="kbd">Enter</kbd> إضافة</span><span><kbd class="kbd">Esc</kbd> مسح</span><span><kbd class="kbd">Ctrl+Enter</kbd> دفع</span></div></div>`;
        return;
      }

      const matchedBundles = bundleIndex.filter((x) => x.hay.includes(q)).slice(0, 8);
      if (bundlesBox) {
        bundlesBox.innerHTML = matchedBundles.length
          ? `<div class="bundles-strip">${matchedBundles.map(({ b }) => `<button class="bundle-chip" type="button" data-bd="${esc(b.id)}"><span>باقة: ${esc(b.name)}</span><b>${num(b.price)}</b>${b.regularTotal > b.price ? `<span class="old">${num(b.regularTotal)}</span>` : ''}</button>`).join('')}</div>`
          : '';
        $$('[data-bd]', bundlesBox).forEach((btn) => (btn.onclick = () => {
          const bd = bundles.find((x) => x.id === btn.dataset.bd);
          if (bd) {
            addBundleToCart(bd);
            scEl.value = '';
            drawResults();
            scEl.focus();
          }
        }));
      }

      if (catsBox) {
        const catsList = B.categories || [];
        catsBox.innerHTML = catsList.length
          ? `<div class="cats"><button class="btn sm" type="button" data-cat="" aria-pressed="${!cat}">${t('all')}</button>${catsList.map((c) => `<button class="btn sm" type="button" data-cat="${esc(c)}" aria-pressed="${cat === c}">${esc(c)}</button>`).join('')}</div>`
          : '';
        $$('[data-cat]', catsBox).forEach((b) => (b.onclick = () => {
          cat = b.dataset.cat;
          drawResults();
        }));
      }

      const matches = [];
      for (let i = 0; i < prodIndex.length; i++) {
        const entry = prodIndex[i];
        if (!entry.hay.includes(q)) continue;
        if (cat && entry.p.category !== cat) continue;
        matches.push(entry.p);
      }
      matches.sort(rank);
      const totalMatches = matches.length;
      const list = matches.slice(0, MAX_RESULTS);

      activeIdx = -1;
      if (hintEl) {
        hintEl.innerHTML = totalMatches > MAX_RESULTS
          ? `<span class="small muted">عرض أول ${MAX_RESULTS} نتيجة من أصل ${totalMatches} — اكتب أكثر لتضييق البحث</span>`
          : totalMatches
            ? `<span class="small muted">${totalMatches} نتيجة مطابقة · ↑↓ للتنقل وEnter للإضافة</span>`
            : '';
      }
      announce(totalMatches ? `${totalMatches} نتيجة مطابقة` : 'لا توجد نتائج مطابقة');

      const star = (p) => (owner()
        ? `<button class="favbtn" type="button" data-fav="${p.id}" aria-label="${p.fav ? 'شيل من المفضلة' : 'ثبّت في المفضلة'}" aria-pressed="${Boolean(p.fav)}">${p.fav ? '★' : '☆'}</button>`
        : (p.fav ? '<span class="favbtn on" aria-hidden="true">★</span>' : ''));

      tilesEl.innerHTML = list.length
        ? list.map((p) => { const st = stockOf(p); return `<div class="tilew"><button ${st <= 0 && !B.allowNegative ? 'disabled aria-disabled="true"' : ''} class="tile ${st <= 0 ? 'out' : ''}" type="button" role="option" aria-selected="false" data-p="${p.id}">${p.imageUrl ? `<img src="${esc(p.imageUrl)}" alt="" loading="lazy" style="width:100%;height:56px;object-fit:cover;border-radius:6px;margin-bottom:4px">` : ''}<b>${esc(p.name)}</b><span class="pr num">${num(p.price)}${p.clearanceActive ? ` <span class="xs" style="color:var(--good)">-${p.clearancePercent}%</span>` : ''}</span>${p.originalPrice ? `<s class="xs muted num">${num(p.originalPrice)}</s>` : ''}<span class="st ${p.low || (p.minStock > 0 && st <= p.minStock) ? 'low' : ''}">${st <= 0 ? 'خلص' : (p.low || (p.minStock > 0 && st <= p.minStock) ? 'قرب يخلص · ' : '') + t('stockLeft') + ' ' + num(st)}</span></button>${star(p)}</div>`; }).join('')
        : `<div class="card empty" style="grid-column:1/-1"><b>${DK.catalog.length ? 'مفيش منتج بالاسم ده' : 'لسه مفيش منتجات'}</b>${DK.catalog.length ? '' : owner() ? '<a class="btn primary" href="#products">ضيف أول منتج</a>' : 'اطلب من المالك يضيف المنتجات.'}</div>`;

      $$('[data-fav]', tilesEl).forEach((b) => (b.onclick = async () => {
        const pr = DK.catalog.find((x) => x.id === b.dataset.fav);
        if (!pr) return;
        try {
          await api(`/api/products/${pr.id}/fav`, { method: 'POST', body: { fav: !pr.fav } });
          pr.fav = !pr.fav;
          DK.saveCatalogDeferred(DK.catalog);
          drawResults();
        } catch (e) { toast(e.message); }
      }));

      $$('[data-p]:not([disabled])', tilesEl).forEach((b) => (b.onclick = () => {
        const pr = DK.catalog.find((p) => p.id === b.dataset.p);
        if (pr) addToCart(pr);
      }));
    };

    $('#sf').onsubmit = (e) => {
      e.preventDefault();
      clearTimeout(searchTimer);
      const scEl = $('#sc');
      const items = $$('[data-p]:not([disabled])', $('#tiles'));
      if (activeIdx >= 0 && items[activeIdx]) {
        const pr = DK.catalog.find((p) => p.id === items[activeIdx].dataset.p);
        if (pr) {
          addToCart(pr);
          scEl.value = '';
          drawResults();
          scEl.focus();
          return;
        }
      }
      const v = scEl.value.trim();
      if (!v) return;
      const vLow = v.toLowerCase();
      const exact = prodIndex.find((x) => x.bc === v || x.skuLow === vLow);
      if (exact) {
        addToCart(exact.p);
      } else {
        const bySearch = prodIndex.filter((x) => x.hay.includes(vLow));
        if (bySearch.length === 1) addToCart(bySearch[0].p);
        else scanCode(v);
      }
      scEl.value = '';
      drawResults();
      scEl.focus();
    };

    $('#sc').onkeydown = (e) => {
      if (e.key === 'ArrowDown') {
        const items = $$('[data-p]:not([disabled])', $('#tiles'));
        if (items.length) { e.preventDefault(); applyActive(activeIdx + 1); }
      } else if (e.key === 'ArrowUp') {
        const items = $$('[data-p]:not([disabled])', $('#tiles'));
        if (items.length) { e.preventDefault(); applyActive(activeIdx <= 0 ? items.length - 1 : activeIdx - 1); }
      } else if (e.key === 'Escape' && $('#sc').value) {
        e.preventDefault();
        clearTimeout(searchTimer);
        $('#sc').value = '';
        drawResults();
      }
    };

    $('#sc').oninput = () => {
      clearTimeout(searchTimer);
      if (!$('#sc').value.trim()) {
        drawResults();
        return;
      }
      searchTimer = setTimeout(drawResults, 60);
    };

    if ($('#posBranch')) $('#posBranch').onchange = (e) => { activeWhId = e.target.value; window.DKSync?.setSelectedWarehouseId?.(activeWhId); drawResults(); toast('تم تبديل الفرع النشط'); };
    $('#cartbar').onclick = () => $('#cart').classList.add('open');

    $('#cam').onclick = async () => {
      if (stream) { stopCam(); $('#camBox').innerHTML = ''; return; }
      if (!('BarcodeDetector' in window)) { $('#camBox').innerHTML = `<p class="notice small">${t('camOff')}</p>`; return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        $('#camBox').innerHTML = '<video class="cam" autoplay playsinline muted></video>';
        const v = $('video', main);
        v.srcObject = stream;
        const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'upc_a', 'upc_e', 'code_39', 'qr_code'] });
        let last = '', lastAt = 0;
        scanTimer = setInterval(async () => {
          try {
            const r = await det.detect(v);
            if (r[0] && (r[0].rawValue !== last || Date.now() - lastAt > 2000)) {
              last = r[0].rawValue;
              lastAt = Date.now();
              scanCode(last);
            }
          } catch { /* frame not ready */ }
        }, 350);
      } catch (err) {
        $('#camBox').innerHTML = `<p class="notice small">${esc(err.message)}</p>`;
      }
    };

    drawResults();
    drawCart();
    window.DKP?.shiftBar?.($('#shiftbar'));
    if (matchMedia('(min-width: 901px)').matches) $('#sc').focus();
  }

  // ---------- held (parked) bills ----------
  const held = () => { try { return JSON.parse(get('dk_held') || '[]'); } catch { return []; } };
  const saveHeld = (l) => set('dk_held', JSON.stringify(l));

  function holdBill() {
    if (!cart.length) { toast('الفاتورة فارغة'); return; }
    const l = held();
    l.unshift({ id: String(Date.now()), at: new Date().toISOString(), cart, cust, disc, payMethod: 'cash' });
    saveHeld(l.slice(0, 12));
    resetCartState();
    toast('تم تعليق الفاتورة');
    drawCart();
  }

  function heldDialog() {
    const l = held();
    const d = dialog(`<div class="stack"><div class="row"><h2 style="margin:0">فواتير معلّقة</h2><span class="spacer"></span><button class="btn sm" data-close>إغلاق</button></div>${l.length ? l.map((h) => `<div class="card row" data-h="${h.id}"><div class="grow"><b>${h.cust ? esc(h.cust.name) : 'عميل نقدي'}</b> <span class="small muted">${new Date(h.at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })} · ${h.cart.reduce((s, x) => s + x.qty, 0)} قطعة</span><div class="small muted">${h.cart.slice(0, 3).map((x) => esc(x.name)).join('، ')}${h.cart.length > 3 ? '…' : ''}</div></div><button class="btn sm primary" data-act="open">استرجاع</button><button class="btn sm" data-act="del">مسح</button></div>`).join('') : '<p class="muted">مفيش فواتير معلّقة.</p>'}</div>`);
    $$('[data-h]', d).forEach((row) => {
      const id = row.dataset.h;
      $('[data-act=del]', row).onclick = () => { saveHeld(held().filter((x) => x.id !== id)); d.close(); drawCart(); if (held().length) heldDialog(); };
      $('[data-act=open]', row).onclick = async () => {
        const h = held().find((x) => x.id === id);
        if (!h) return;
        if (cart.length && !(await confirmDialog('الفاتورة الحالية هتتمسح. تكمل؟', { danger: true, okText: 'متابعة' }))) return;
        const miss = [];
        cart = h.cart.map((x) => {
          const pr = (DK.catalog || []).find((c) => c.id === x.productId);
          if (!pr) { miss.push(x.name); return null; }
          return { ...x, price: pr.price, stock: pr.stock };
        }).filter(Boolean);
        cust = h.cust; disc = h.disc || 0; down = 0; payMethod = 'cash'; cartClientId = '';
        if (cart.length) ensureClientId();
        saveHeld(held().filter((x) => x.id !== id));
        d.close();
        toast(miss.length ? `اتشالت أصناف مش موجودة: ${miss.join('، ')}` : 'اتسترجعت الفاتورة');
        drawCart();
      };
    });
  }

  async function drawCart() {
    const B = DK.B;
    const box = $('#cart');
    if (!box) return;
    const wasOpen = box.classList.contains('open');
    const quoteItems = cart.map((l) => (l.bundleId ? { bundleId: l.bundleId, qty: l.qty } : { productId: l.productId, qty: l.qty }));

    if (quoteCtrl) {
      quoteCtrl.abort();
      quoteCtrl = null;
    }

    let tot = { subtotal: 0, discount: 0, tax: 0, total: 0, couponDiscount: 0 };
    if (cart.length) {
      const ctrl = new AbortController();
      quoteCtrl = ctrl;
      try {
        tot = await api('/api/quote', {
          method: 'POST',
          body: { items: quoteItems, discount: disc, couponCode: couponCode || undefined, partyId: cust?.id, redeemPoints: rp },
          signal: ctrl.signal,
        });
      } catch (e) {
        if (e.name === 'AbortError') return;
        if (e.offline) tot = localQuote(cart, disc);
        else { toast(e.message); tot = lastTot; }
      }
      if (quoteCtrl !== ctrl) return;
      quoteCtrl = null;
    }

    lastTot = tot;
    couponDiscount = Number(tot?.couponDiscount || 0);
    if (tot?.couponError && couponCode) { toast(tot.couponError); couponCode = ''; couponDiscount = 0; }
    if (tot && tot.redeemPoints !== undefined && tot.redeemPoints !== rp) rp = tot.redeemPoints;
    const credit = payMethod === 'credit';
    const isWeighted = (l) => /كيلو|جرام|وزن/.test(l.unit || '') || B?.businessType === 'spice_shop';
    const bar = $('#cartbar');
    if (bar) {
      const n = cart.reduce((s, l) => s + l.qty, 0);
      bar.hidden = !cart.length;
      bar.innerHTML = `${icon('cart')}<span>الفاتورة (${num(n)})</span><span class="spacer"></span><span>${num(tot.total)} ${esc(B.currency || '')}</span>`;
    }
    const heldN = held().length;
    box.innerHTML = `<div class="sheet-grip"></div>
      <div class="row"><h2 style="margin:0">فاتورة البيع</h2><span class="spacer"></span>${heldN ? `<button class="btn xs" type="button" id="held">المعلّقة (${heldN})</button>` : ''}${cart.length ? `<button class="btn xs soft" type="button" id="hold" title="علّق الفاتورة وابدأ فاتورة جديدة">تعليق</button>` : ''}${cart.length ? `<button class="btn xs" type="button" id="clr">${t('clear')}</button>` : ''}<button class="btn xs sheet-x" type="button" id="cx" aria-label="إغلاق">✕</button></div>
      <button class="btn custbtn sm" type="button" id="cu"><span>${icon('users')} ${cust ? `<b>${esc(cust.name)}</b>` : 'العميل: نقدي (بدون تسجيل)'}</span><span class="xs muted">${cust ? 'تغيير' : 'اختيار / إضافة'}</span></button>
      ${cust && cust.balance ? `<div class="notice small ${cust.balance > 0 ? 'warn' : 'good'}">${cust.balance > 0 ? 'عليه مستحقات' : 'له رصيد'}: <b>${num(Math.abs(cust.balance))}</b>${cust.creditLimit ? ` · حد الائتمان ${num(cust.creditLimit)}` : ''}</div>` : ''}
      ${B.loyalty?.on && cust && cust.points > 0 ? `<div class="notice small good row" style="gap:8px"><span class="grow">نقاط ${esc(cust.name)}: <b>${num(cust.points)}</b> (القيمة ${num(B.loyalty.pointValue)}/نقطة)</span><label class="row xs" style="gap:4px">استخدم<input type="number" id="rpi" min="0" max="${cust.points}" step="1" value="${rp || ''}" style="width:66px;min-height:32px"></label></div>` : ''}
      <div class="cart-lines">${cart.length ? cart.map((l, i) => `<div class="line"><span><b>${esc(l.name)}</b><br><span class="xs muted">${num(l.price)} × ${num(l.qty)} = ${num(l.price * l.qty)}</span>${!l.bundleId && isWeighted(l) ? `<div class="line-w">${[0.125, 0.25, 0.5, 1].map((w) => `<button type="button" data-wq="${i}" data-wv="${w}">${w === 0.125 ? 'ثمن' : w === 0.25 ? 'ربع' : w === 0.5 ? 'نصف' : '1 كجم'}</button>`).join('')}</div>` : ''}</span><span class="qty"><button type="button" data-dec="${i}" aria-label="نقص">−</button><input type="number" min="0" step="any" value="${l.qty}" data-q="${i}" aria-label="الكمية"><button type="button" data-inc="${i}" aria-label="زيادة">+</button></span><button class="btn xs ghost" type="button" data-rm="${i}" aria-label="حذف">✕</button></div>`).join('') : `<div class="empty small"><b>الفاتورة فارغة</b>ابحث عن منتج أو امسح الباركود</div>`}</div>
      <div id="posCrossSell"></div>
      <div class="row nowrap" style="gap:6px"><input type="text" id="cp-in" class="ltr" placeholder="كود كوبون خصم..." value="${esc(couponCode)}" style="min-height:38px;font-size:.86rem"><button class="btn sm soft" type="button" id="cp-apply">تطبيق</button>${couponCode ? `<button class="btn xs ghost" type="button" id="cp-clr">✕</button>` : ''}</div>
      ${couponDiscount > 0 ? `<div class="row xs" style="color:var(--good);font-weight:700"><span>خصم الكوبون (${esc(couponCode)})</span><span class="spacer"></span><span>− ${num(couponDiscount)}</span></div>` : ''}
      <div class="row small"><span>${t('subtotal')}</span><span class="spacer"></span><span class="num">${num(tot.subtotal)}</span></div>
      <div class="row small"><label for="ds">${t('discount')}</label><span class="spacer"></span><input type="number" id="ds" min="0" step="any" value="${disc || ''}" style="width:105px;min-height:36px"></div>
      ${tot.tax ? `<div class="row small"><span>${t('tax')} ${B.taxIncluded ? '(مضمنة)' : ''}</span><span class="spacer"></span><span class="num">${num(tot.tax)}</span></div>` : ''}
      <div class="row"><b>${t('total')}</b><span class="spacer"></span><span class="total">${num(tot.total)}</span></div>
      <div class="methods" style="flex-wrap:wrap">${[['cash', 'كاش'], ['card', 'كارت'], ['wallet', 'محفظة'], ['instapay', 'إنستاباي'], ['credit', 'آجل'], ['mixed', 'مختلط']].map(([m, l]) => `<button class="btn sm" type="button" data-m="${m}" aria-pressed="${payMethod === m}">${l}</button>`).join('')}</div>
      ${payMethod === 'cash' ? `<div class="grid2"><label class="field xs">المبلغ المستلم<input type="number" id="rc" min="0" step="any" inputmode="decimal" style="min-height:40px"></label><div class="field xs">الباقي للعميل<b id="chg" class="total" style="font-size:1.35rem">0</b></div></div><div class="quick-cash"><button type="button" data-qc="${tot.total}">بالضبط</button>${[50, 100, 200, 500, 1000].map((v) => `<button type="button" data-qc="${v}">${v}</button>`).join('')}</div>`
        : payMethod === 'mixed' ? `<div class="card stack" style="gap:6px;padding:10px;background:var(--bg)">
          <div class="xs muted">وزّع الإجمالي (<b class="num">${num(tot.total)}</b>) على أكثر من طريقة دفع:</div>
          ${[['cash', 'كاش'], ['instapay', 'إنستاباي'], ['wallet', 'محفظة'], ['card', 'كارت'], ['credit', 'آجل (على العميل)']].map(([sm, sl]) => `<div class="row xs" style="gap:6px"><span style="width:95px">${sl}</span><input type="number" min="0" step="any" inputmode="decimal" data-sp="${sm}" value="${splitRows[sm] || ''}" placeholder="0" style="flex:1;min-height:36px"></div>`).join('')}
          <div class="row xs" style="justify-content:space-between;padding-top:4px;border-top:1px dashed var(--line)"><span>المتبقي للتوزيع:</span><b id="sp-rem" class="num">0</b></div>
          ${!cust ? '<div class="xs muted">ملاحظة: الجزء الآجل يتطلب اختيار عميل أولًا.</div>' : ''}
        </div>`
        : credit ? `<div class="grid2"><label class="field xs">دفعة مقدمة (اختياري)<input type="number" id="dp" min="0" step="any" inputmode="decimal" value="${down || ''}" style="min-height:40px"></label><div class="field xs">على حساب العميل<b id="rem" class="total" style="font-size:1.35rem">${num(Math.max(0, tot.total - down))}</b></div></div>${cust ? '' : '<p class="notice warn xs" style="margin:0">اختر العميل أولاً لتسجيل البيع الآجل على حسابه.</p>'}` : ''}
      <button class="btn primary pay" type="button" id="pay" ${cart.length ? '' : 'disabled'}>${credit ? 'تسجيل بيع آجل' : payMethod === 'mixed' ? 'تأكيد الدفع المختلط' : 'تأكيد الدفع والطباعة'} · ${num(tot.total)}</button>`;

    if (wasOpen) box.classList.add('open');
    $$('[data-wq]', box).forEach((b) => (b.onclick = () => { const l = cart[b.dataset.wq]; if (l) { l.qty = Number(b.dataset.wv); drawCart(); } }));
    $$('[data-inc]', box).forEach((b) => (b.onclick = () => { const l = cart[b.dataset.inc]; if (!l.bundleId && !B.allowNegative && l.qty + 1 > l.stock) { toast(t('noStock')); return; } l.qty += 1; drawCart(); }));
    $$('[data-dec]', box).forEach((b) => (b.onclick = () => { const l = cart[b.dataset.dec]; l.qty = Math.round((l.qty - 1) * 1000) / 1000; if (l.qty <= 0) cart.splice(b.dataset.dec, 1); drawCart(); }));
    $$('[data-rm]', box).forEach((b) => (b.onclick = () => { cart.splice(b.dataset.rm, 1); drawCart(); }));
    $$('[data-q]', box).forEach((inp) => (inp.onchange = () => { const v = Number(inp.value); if (v <= 0) cart.splice(inp.dataset.q, 1); else cart[inp.dataset.q].qty = v; drawCart(); }));
    $$('[data-m]', box).forEach((b) => (b.onclick = () => {
      payMethod = b.dataset.m;
      if (payMethod === 'mixed' && !Object.values(splitRows).some((v) => Number(v) > 0)) {
        splitRows = { cash: tot.total, instapay: 0, wallet: 0, card: 0, credit: 0 };
      }
      if (payMethod === 'credit' && !cust) window.DKP?.pickCustomer?.((c) => { cust = c; drawCart(); });
      drawCart();
    }));

    const updateSplitRem = () => {
      const remEl = $('#sp-rem', box);
      if (!remEl) return;
      const sum = Math.round(Object.values(splitRows).reduce((a, v) => a + (Number(v) || 0), 0) * 100) / 100;
      const diff = Math.round((tot.total - sum) * 100) / 100;
      remEl.textContent = diff === 0 ? 'مكتمل ✓' : (diff > 0 ? `متبقي ${num(diff)}` : `زيادة ${num(Math.abs(diff))}`);
      remEl.style.color = diff === 0 ? 'var(--good)' : 'var(--bad)';
    };
    $$('[data-sp]', box).forEach((inp) => (inp.oninput = () => { splitRows[inp.dataset.sp] = Math.max(0, Number(inp.value) || 0); updateSplitRem(); }));
    updateSplitRem();

    const xsIds = [...new Set(cart.filter((l) => !l.bundleId && l.productId).map((l) => l.productId))];
    const xsBox = $('#posCrossSell', box);
    if (xsBox && xsIds.length) {
      api(`/api/crm/growth/cross-sell?productIds=${encodeURIComponent(xsIds.join(','))}&limit=3`)
        .then((res) => {
          const items = res?.items || [];
          if (!items.length || !document.body.contains(xsBox)) return;
          xsBox.innerHTML = `<div class="card stack" style="gap:4px;padding:7px 9px;background:var(--bg)"><span class="xs muted"><b>يُباع معاً عادةً:</b></span><div class="row" style="flex-wrap:wrap;gap:4px">${items.map((x) => `<button class="btn xs soft" type="button" data-xs-add="${esc(x.productId)}">+ ${esc(x.name)} (${num(x.price)})</button>`).join('')}</div></div>`;
          $$('[data-xs-add]', xsBox).forEach((btn) => (btn.onclick = () => {
            const pr = (DK.catalog || []).find((p) => p.id === btn.dataset.xsAdd);
            if (pr) addToCart(pr);
          }));
        })
        .catch(() => {});
    }

    $('#cp-apply', box).onclick = async () => {
      const code = $('#cp-in', box).value.trim().toUpperCase();
      if (!code) { couponCode = ''; couponDiscount = 0; return drawCart(); }
      try {
        const chk = await api('/api/coupons/validate', { method: 'POST', body: { code, subtotal: Math.max(0, (tot.subtotal || 0) - disc) } });
        couponCode = chk.code; couponDiscount = chk.discount; toast(`تم تطبيق الكوبون (${num(chk.discount)})`); drawCart();
      } catch (e) { toast(e.message); }
    };
    if ($('#cp-clr', box)) $('#cp-clr', box).onclick = () => { couponCode = ''; couponDiscount = 0; drawCart(); };
    if ($('#hold', box)) $('#hold', box).onclick = holdBill;
    if ($('#held', box)) $('#held', box).onclick = () => heldDialog();
    if ($('#clr', box)) $('#clr', box).onclick = () => {
      resetCartState();
      drawCart();
    };
    $('#cx', box).onclick = () => box.classList.remove('open');
    $('#cu', box).onclick = () => window.DKP?.pickCustomer?.((c) => { cust = c; if (!c && payMethod === 'credit') payMethod = 'cash'; drawCart(); }, cust);
    if ($('#rpi', box)) $('#rpi', box).onchange = () => { rp = Math.max(0, Math.floor(Number($('#rpi', box).value || 0))); drawCart(); };
    $('#ds', box).onchange = () => { disc = Math.max(0, Number($('#ds', box).value || 0)); drawCart(); };
    if ($('#rc', box)) $('#rc', box).oninput = () => { const r = Number($('#rc', box).value || 0); $('#chg', box).textContent = num(Math.max(0, r - tot.total)); };
    $$('[data-qc]', box).forEach((b) => (b.onclick = () => { const v = Number(b.dataset.qc); if ($('#rc', box)) { $('#rc', box).value = v; $('#chg', box).textContent = num(Math.max(0, v - tot.total)); } }));
    if ($('#dp', box)) $('#dp', box).oninput = () => { down = Math.min(tot.total, Math.max(0, Number($('#dp', box).value || 0))); $('#rem', box).textContent = num(Math.max(0, tot.total - down)); };

    $('#pay', box).onclick = async (ev) => {
      if (submitting || !cart.length) return;
      if (credit && !cust) { toast('اختر العميل أولاً'); return window.DKP?.pickCustomer?.((c) => { cust = c; drawCart(); }); }
      let paymentsPayload = undefined;
      if (payMethod === 'mixed') {
        paymentsPayload = Object.entries(splitRows).filter(([, v]) => Number(v) > 0).map(([method, amount]) => ({ method, amount: Number(amount) }));
        const sumSp = Math.round(paymentsPayload.reduce((a, x) => a + x.amount, 0) * 100);
        if (sumSp !== Math.round(tot.total * 100)) { toast('مجموع الدفع المختلط يجب أن يساوي الإجمالي تمامًا'); return; }
        if (paymentsPayload.some((x) => x.method === 'credit') && !cust) { toast('اختر العميل للجزء الآجل'); return; }
      }
      const rcv = Number($('#rc', box)?.value || 0);
      const clientId = ensureClientId();
      submitting = true;
      ev.target.disabled = true;
      try {
        const body = { clientId, items: quoteItems, discount: disc, couponCode: couponCode || undefined, method: payMethod === 'mixed' ? 'cash' : payMethod, partyId: cust?.id, customer: cust?.name, redeemPoints: rp || undefined, ...(activeWhId ? { warehouseId: activeWhId } : {}) };
        if (paymentsPayload) body.payments = paymentsPayload;
        if (payMethod === 'cash') body.paid = rcv || undefined;
        if (credit) body.paid = down || 0;
        const r = await api('/api/sales', { method: 'POST', body });
        const saleCust = cust;
        resetCartState();
        box.classList.remove('open');
        await pPos($('#main'));
        if (window._quoteId) { api(`/api/crm/quotes/${window._quoteId}/status`, { method: 'POST', body: { status: 'converted', saleNo: r.sale.no } }).catch(() => {}); window._quoteId = null; }
        saleDone(r.sale, saleCust, r.receiptUrl);
        if (r.sale.pointsEarned || r.sale.pointsRedeemed) toast(`نقاط الولاء: ${r.sale.pointsRedeemed ? 'استبدل ' + r.sale.pointsRedeemed + ' · ' : ''}${r.sale.pointsEarned ? 'كسب ' + r.sale.pointsEarned : ''}`);
      } catch (err) {
        ev.target.disabled = false;
        if (err.offline && !credit && payMethod !== 'mixed') {
          const body = { items: quoteItems, discount: disc, method: payMethod, ...(activeWhId ? { warehouseId: activeWhId } : {}) };
          if (payMethod === 'cash') body.paid = rcv || undefined;
          const q = localQuote(cart, disc);
          const local = { no: 'أوفلاين', offlineQueued: true, at: new Date().toISOString(), items: cart.map((l) => ({ name: l.name, qty: l.qty, price: l.price })), subtotal: q.subtotal, discount: q.discount, tax: q.tax, total: q.total, method: payMethod, paid: payMethod === 'cash' ? Math.max(q.total, rcv || q.total) : q.total, change: payMethod === 'cash' ? Math.max(0, round2((rcv || q.total) - q.total)) : 0 };
          if (window.DKSync?.enqueueSaleOffline) {
            await window.DKSync.enqueueSaleOffline({ clientId, body: { ...body, items: cart.map((l) => ({ productId: l.productId, name: l.name, qty: l.qty, price: l.price })) }, total: q.total, itemsSummary: local.items.map((i) => `${i.name} ×${i.qty}`).join('، '), warehouseId: activeWhId });
          } else {
            writeQ([...readQ(), { clientId, body, total: q.total, at: local.at, items: local.items.map((i) => `${i.name} ×${i.qty}`) }]);
          }
          resetCartState();
          box.classList.remove('open');
          await pPos($('#main'));
          saleDone(local, null, '');
          toast('حُفظت في طابور المزامنة وسيتم رفعها تلقائيًا عند عودة الاتصال');
        } else toast((credit || payMethod === 'mixed') && err.offline ? 'هذه الطريقة تحتاج اتصال بالسيرفر' : err.message);
      } finally {
        submitting = false;
      }
    };
  }

  function saleDone(x, c, receiptUrl) {
    const B = DK.B;
    const fullReceipt = receiptUrl ? location.origin + receiptUrl : '';
    const msg = `${B.businessName}\nفاتورة #${x.no}\nالإجمالي: ${num(x.total)} ${B.currency || ''}${x.creditAmount ? `\nالمتبقي عليك: ${num(x.creditAmount)}` : ''}${fullReceipt ? `\nالإيصال الرقمي وتقييم الخدمة:\n${fullReceipt}` : ''}\n${B.footer || 'شكرًا لزيارتكم'}`;
    const wa = c?.phone ? waLink(c.phone, msg) : '';
    const d = dialog(`<div class="stack" style="text-align:center">
      <div class="notice good"><b>تم البيع بنجاح · فاتورة #${x.no}</b></div>
      <div class="total">${num(x.total)} <span class="small muted">${esc(B.currency || '')}</span></div>
      ${x.method === 'cash' && x.change > 0 ? `<div class="notice warn"><b>الباقي للعميل: ${num(x.change)}</b></div>` : ''}
      ${x.creditAmount ? `<div class="notice warn">مسجّل على ${esc(c?.name || 'العميل')}: <b>${num(x.creditAmount)}</b></div>` : ''}
      <div class="grid3">
        <button class="btn sm" id="pr80" type="button">${icon('print')} حراري 80مم</button>
        <button class="btn sm" id="pr58" type="button">${icon('print')} حراري 58مم</button>
        <button class="btn sm" id="pra4" type="button">${icon('print')} فاتورة A4</button>
      </div>
      <div class="row wrap" style="justify-content:center">
        ${receiptUrl ? `<a class="btn sm soft" href="${esc(receiptUrl)}" target="_blank" rel="noopener">الإيصال الرقمي + التقييم</a>` : ''}
        ${receiptUrl ? `<button class="btn sm" id="cp-rc" type="button">نسخ رابط الإيصال</button>` : ''}
        ${wa ? `<a class="btn sm primary" href="${esc(wa)}" target="_blank" rel="noopener">${icon('chat')} إرسال واتساب</a>` : ''}
      </div>
      <button class="btn primary" data-close type="button">فاتورة جديدة</button>
    </div>`);
    $('#pr80', d).onclick = () => printReceipt(x, 'thermal');
    $('#pr58', d).onclick = () => printReceipt(x, 'thermal58');
    $('#pra4', d).onclick = () => printReceipt(x, 'a4');
    if ($('#cp-rc', d)) $('#cp-rc', d).onclick = () => { navigator.clipboard?.writeText(fullReceipt); toast('تم نسخ رابط الإيصال الرقمي'); };
  }

  function printReceipt(x, mode) {
    const B = DK.B;
    const el = $('#print');
    const tpl = B.receiptTemplate || {};
    const accent = /^#[0-9a-fA-F]{6}$/.test(B.brandColor || '') ? B.brandColor : '#059669';
    let paper = tpl.printerMode || '80';
    try { if (!tpl.printerMode) paper = localStorage.getItem('dk_paper') || '80'; } catch { /* ignore */ }
    const cls = mode || (paper === '58' ? 'thermal58' : paper === 'a4' ? 'a4' : 'thermal');
    el.className = cls;
    el.dir = 'rtl';
    el.style.width = '';
    const logoTag = tpl.showLogo !== false && B.brandLogo ? `<img src="${esc(B.brandLogo)}" alt="" style="max-height:${cls === 'a4' ? 54 : 42}px;max-width:120px;object-fit:contain;margin:0 auto 6px;display:block">` : '';
    const headerNote = tpl.headerNote ? `<div style="color:${accent};font-weight:600;margin-top:4px">${esc(tpl.headerNote)}</div>` : '';
    const payHint = tpl.paymentHint ? `<div style="margin-top:6px;padding:4px 6px;border:1px dashed ${accent};text-align:center;font-size:10.5px">${esc(tpl.paymentHint)}</div>` : '';
    const policy = tpl.returnPolicy ? `<div style="margin-top:6px;text-align:center;font-size:10.5px;color:#475569">${esc(tpl.returnPolicy)}</div>` : '';
    const qrBlock = tpl.showQr !== false ? `<div style="margin-top:8px;text-align:center"><img src="/api/public/qr.svg?size=100&data=${encodeURIComponent(location.origin + '/store')}&color=${encodeURIComponent(accent)}" width="74" height="74" alt="QR" style="display:inline-block"></div>` : '';
    const payLines = Array.isArray(x.payments) && x.payments.length > 0
      ? x.payments.map((pm) => `<div class="r"><span>${esc(t('m_' + pm.method) || pm.method)}</span><span>${num(pm.amount)}</span></div>`).join('')
      : `<div class="r"><span>${esc(t('m_' + x.method) || x.method)}</span><span>${num(x.paid)}</span></div>`;
    if (cls === 'a4') {
      el.innerHTML = `<div style="border-bottom:2px solid ${accent};padding-bottom:12px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center">
        <div>${logoTag}<h1 style="margin:0;color:${accent};font-size:22px">${esc(B.businessName)}</h1>${B.address ? `<div>${esc(B.address)}</div>` : ''}${B.phone ? `<div dir="ltr">${esc(B.phone)}</div>` : ''}${tpl.showTax !== false && B.taxId ? `<div>الرقم الضريبي: ${esc(B.taxId)}</div>` : ''}${headerNote}</div>
        <div style="text-align:left"><b style="font-size:18px">فاتورة ضريبية / بيع #${x.no}</b><div>${new Date(x.at).toLocaleString(loc(), { dateStyle: 'medium', timeStyle: 'short' })}</div>${x.customer ? `<div>العميل: <b>${esc(x.customer)}</b></div>` : ''}</div>
      </div>
      <table><thead><tr><th>#</th><th>الصنف</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th></tr></thead><tbody>
        ${x.items.map((i, idx) => `<tr><td>${idx + 1}</td><td>${esc(i.name)}</td><td>${num(i.qty)}</td><td>${num(i.price)}</td><td><b>${num(i.qty * i.price)}</b></td></tr>`).join('')}
      </tbody></table>
      <div style="max-width:280px;margin-inline-start:auto">
        <div class="r"><span>المجموع الفرعي</span><b>${num(x.subtotal ?? x.total)}</b></div>
        ${x.discount ? `<div class="r"><span>الخصم${x.couponCode ? ` (${esc(x.couponCode)})` : ''}</span><b>− ${num(x.discount)}</b></div>` : ''}
        ${tpl.showTax !== false && x.tax ? `<div class="r"><span>الضريبة</span><b>${num(x.tax)}</b></div>` : ''}
        <hr><div class="r" style="font-size:16px"><b>الإجمالي النهائي</b><b>${num(x.total)} ${esc(B.currency)}</b></div>
        ${payLines}
        ${x.change ? `<div class="r"><span>الباقي</span><span>${num(x.change)}</span></div>` : ''}
        ${x.creditAmount ? `<div class="r"><b>المتبقي آجل</b><b>${num(x.creditAmount)}</b></div>` : ''}
      </div>
      ${payHint}${policy}<div style="margin-top:16px;text-align:center;color:#475569">${esc(B.footer)}</div>${qrBlock}`;
    } else {
      el.innerHTML = `<div style="text-align:center">${logoTag}<b style="font-size:15px">${esc(B.businessName)}</b>${B.address ? `<div>${esc(B.address)}</div>` : ''}${B.phone ? `<div dir="ltr">${esc(B.phone)}</div>` : ''}${tpl.showTax !== false && B.taxId ? `<div>رقم التسجيل الضريبي: <span dir="ltr">${esc(B.taxId)}</span></div>` : ''}${headerNote}</div><hr>
        <div class="r"><b>${t('receipt')} <span dir="ltr">#${x.no}</span></b><span dir="ltr">${new Date(x.at).toLocaleString(loc(), { dateStyle: 'short', timeStyle: 'short' })}</span></div><hr>
        ${x.items.map((i) => `<div>${esc(i.name)}</div><div class="r"><span>${num(i.qty)} × ${num(i.price)}</span><span>${num(i.qty * i.price)}</span></div>`).join('')}<hr>
        ${x.discount ? `<div class="r"><span>${t('discount')}${x.couponCode ? ` (${esc(x.couponCode)})` : ''}</span><span>− ${num(x.discount)}</span></div>` : ''}${tpl.showTax !== false && x.tax ? `<div class="r"><span>${t('tax')}</span><span>${num(x.tax)}</span></div>` : ''}
        <div class="r" style="font-size:15px"><b>${t('total')}</b><b>${num(x.total)} ${esc(B.currency)}</b></div>
        ${payLines}${x.change ? `<div class="r"><span>${t('change')}</span><span>${num(x.change)}</span></div>` : ''}${x.creditAmount ? `<div class="r"><b>المتبقي على الحساب</b><b>${num(x.creditAmount)}</b></div>` : ''}
        ${x.customer ? `<div>${esc(x.customer)}</div>` : ''}${payHint}${policy}<hr><div style="text-align:center">${esc(B.footer)}</div>${qrBlock}`;
    }
    if (window.DKDesktop?.printReceiptSilent && (cls === 'thermal' || cls === 'thermal58')) {
      const widthMm = cls === 'thermal58' ? 58 : 80;
      const styled = `<html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>@page{margin:2mm;size:${widthMm}mm auto}body{margin:0;padding:2mm;color:#000;background:#fff;font:12px/1.45 "IBM Plex Sans Arabic","Segoe UI",Tahoma,sans-serif;width:${widthMm === 58 ? '48mm' : '72mm'}}.r{display:flex;justify-content:space-between;gap:8px}hr{border:0;border-top:1px dashed #000;margin:6px 0}img{max-width:100%}</style></head><body>${el.innerHTML}</body></html>`;
      const printerName = (() => { try { return localStorage.getItem('dk_thermal_printer') || ''; } catch { return ''; } })();
      window.DKDesktop.printReceiptSilent({ html: styled, widthMm, printerName })
        .then((r) => { if (!r?.ok) window.print(); })
        .catch(() => window.print());
      return;
    }
    window.print();
  }

  window.DKP = window.DKP || {};
  window.DKP._pos = { pPos, stopCam, printReceipt, holdBill, openHeld: heldDialog };
})();
