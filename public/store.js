(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const i18n = window.DK_I18N;
  const t = (k, fb) => (i18n ? i18n.t(k, fb) : (fb || k));
  const isEn = () => i18n?.getLang() === 'en';
  const loc = () => (isEn() ? 'en-GB' : 'ar-EG-u-nu-latn');
  const fmt = (n) => Number(n || 0).toLocaleString(loc(), { maximumFractionDigits: 2 });
  const fmtDate = (iso) => {
    try { return new Date(iso).toLocaleString(loc(), { dateStyle: 'medium', timeStyle: 'short' }); } catch { return String(iso || ''); }
  };

  const state = {
    catalog: { products: [], currency: 'جنيه', deliveryFee: 0, deliveryZones: [], paymentHint: '', paymobEnabled: false, phone: '', businessName: 'متجري' },
    bundles: [],
    category: '',
    cart: [], // { key, productId?, bundleId?, isBundle?, name, price, qty }
    coupon: null,
    zoneId: '',
    paymentMethod: 'cod',
    lastTrackUrl: '',
    qvProduct: null,
    qvQty: 1,
    toastTimer: null,
    account: null,
    acctTab: 'orders',
    authMode: 'login',
  };

  function showToast(text) {
    const el = $('#storeToast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
  }

  function cur() {
    return state.catalog.currency || (isEn() ? 'EGP' : 'جنيه');
  }

  function waPhone() {
    let p = String(state.catalog.phone || '').replace(/\D/g, '');
    if (p.startsWith('0')) p = '20' + p.slice(1);
    if (p.length === 10 && p.startsWith('1')) p = '20' + p;
    return p;
  }

  function waHref(msg) {
    const p = waPhone();
    if (!p) return '';
    return 'https://wa.me/' + p + '?text=' + encodeURIComponent(msg);
  }

  function showInline(el, text, kind) {
    if (!el) return;
    el.textContent = text;
    el.className = 'msg-inline show ' + kind;
  }

  function hideInline(el) {
    if (!el) return;
    el.className = 'msg-inline';
  }

  function payStatusClass(st) {
    if (st === 'paid') return 'ok';
    if (st === 'failed') return 'err';
    if (st === 'pending_payment' || st === 'pending_verification') return 'warn';
    return '';
  }

  function cartSubtotal() {
    return Math.round(state.cart.reduce((s, x) => s + x.qty * x.price, 0) * 100) / 100;
  }

  function cartCount() {
    return state.cart.reduce((s, x) => s + x.qty, 0);
  }

  function cartSummary() {
    const subtotal = cartSubtotal();
    const discount = state.coupon ? Math.min(subtotal, Number(state.coupon.discount) || 0) : 0;
    const netBefore = Math.max(0, subtotal - discount);
    const zones = state.catalog.deliveryZones || [];
    const zone = state.zoneId ? zones.find((z) => z.id === state.zoneId) : null;
    let deliveryFee = 0;
    let etaMinutes = null;
    if (state.cart.length) {
      if (zone) {
        etaMinutes = zone.etaMinutes || 45;
        deliveryFee = zone.freeOver > 0 && netBefore >= zone.freeOver ? 0 : Math.max(0, Number(zone.fee) || 0);
      } else {
        deliveryFee = Math.max(0, Number(state.catalog.deliveryFee) || 0);
      }
    }
    const total = Math.max(0, Math.round((netBefore + deliveryFee) * 100) / 100);
    return { subtotal, discount, deliveryFee, etaMinutes, zoneName: zone?.name || '', total };
  }

  function cartMessageText(extra = '') {
    const sum = cartSummary();
    const lines = state.cart.map((x) => `${x.isBundle ? (isEn() ? '[Bundle] ' : '[باقة] ') : ''}${x.name} × ${x.qty} = ${fmt(x.qty * x.price)} ${cur()}`).join('\n');
    const parts = [
      isEn() ? `Hello ${state.catalog.businessName || ''}, I would like to confirm this order:` : `مرحبًا ${state.catalog.businessName || ''}، أريد تأكيد الطلب التالي:`,
      lines,
      `${t('storeSubtotal')}: ${fmt(sum.subtotal)} ${cur()}`,
    ];
    if (sum.discount > 0 && state.coupon) parts.push(`${t('storeDiscount')} (${state.coupon.code}): -${fmt(sum.discount)} ${cur()}`);
    if (sum.deliveryFee > 0) parts.push(`${t('storeDelivery')}: ${fmt(sum.deliveryFee)} ${cur()}`);
    parts.push(`${t('storeTotal')}: ${fmt(sum.total)} ${cur()}`);
    if (extra) parts.push(extra);
    return parts.join('\n');
  }

  function addProductToCart(p, qty = 1) {
    if (!p) return;
    const key = 'p:' + p.id;
    const ex = state.cart.find((c) => c.key === key);
    if (ex) ex.qty += qty;
    else state.cart.push({ key, productId: p.id, name: p.name, price: Number(p.price) || 0, qty });
    revalidateCouponIfAny();
    updateCartUI();
    showToast(isEn() ? `Added "${p.name}" to cart` : `تمت إضافة "${p.name}" للسلة`);
  }

  function openQuickView(p) {
    if (!p) return;
    state.qvProduct = p;
    state.qvQty = 1;
    $('#qvCat').textContent = p.category || (isEn() ? 'Product' : 'منتج');
    $('#qvName').textContent = p.name || '';
    $('#qvDesc').textContent = p.description || (isEn() ? 'Available for direct order via storefront or WhatsApp.' : 'منتج متوفر للطلب المباشر عبر المتجر أو واتساب.');
    $('#qvPrice').textContent = `${fmt(p.price)} ${cur()}`;
    $('#qvQty').textContent = '1';
    const meta = [];
    if (p.sku) meta.push(`<span>SKU: <strong class="mono">${esc(p.sku)}</strong></span>`);
    if (p.unit) meta.push(`<span>${isEn() ? 'Unit' : 'الوحدة'}: <strong>${esc(p.unit)}</strong></span>`);
    if (p.stock !== undefined) meta.push(`<span class="num">${esc(t('storeInStock'))}: <strong>${fmt(p.stock)}</strong></span>`);
    $('#qvMeta').innerHTML = meta.join('');
    const bagSvg = '<svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>';
    $('#qvPhoto').innerHTML = p.imageUrl ? `<img src="${esc(p.imageUrl)}" alt="${esc(p.name)}" referrerpolicy="no-referrer">` : bagSvg;
    const img = $('#qvPhoto img');
    if (img) img.addEventListener('error', () => { $('#qvPhoto').innerHTML = bagSvg; });
    const waUrl = waHref(isEn() ? `Hello, I want to ask about: ${p.name} (${fmt(p.price)} ${cur()})` : `مرحبًا، أريد الاستفسار عن المنتج: ${p.name}\nالسعر: ${fmt(p.price)} ${cur()}\nالكود: ${p.sku || '-'}`);
    const waBtn = $('#qvWaLink');
    if (waUrl) { waBtn.href = waUrl; waBtn.style.display = 'inline-flex'; } else { waBtn.style.display = 'none'; }
    $('#quickViewModal').classList.add('open');
  }

  function closeQuickView() {
    $('#quickViewModal').classList.remove('open');
    state.qvProduct = null;
  }

  function renderCatTabs() {
    const cats = [...new Set((state.catalog.products || []).map((p) => p.category).filter(Boolean))];
    const tabs = [{ val: '', label: t('all') }, ...cats.map((c) => ({ val: c, label: c }))];
    const box = $('#catTabs');
    box.innerHTML = tabs
      .map((tab) => `<button type="button" role="tab" class="cat-tab${state.category === tab.val ? ' active' : ''}" data-cat="${esc(tab.val)}">${esc(tab.label)}</button>`)
      .join('');
    box.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.category = btn.dataset.cat;
        renderCatTabs();
        renderProducts();
      });
    });
  }

  function renderBundles() {
    const sec = $('#bundlesSection');
    const grid = $('#bundlesGrid');
    const list = state.bundles || [];
    if (!list.length) { sec.style.display = 'none'; return; }
    sec.style.display = 'block';
    grid.innerHTML = list
      .map((b) => {
        const itemsHtml = (b.items || []).map((i) => `<li>${esc(i.name)} × ${fmt(i.qty)}</li>`).join('');
        return `<article class="bundle-card">
          <div class="bundle-top">
            <h3>${esc(b.name)}</h3>
            ${b.saving > 0 ? `<span class="bundle-saving num">${esc(t('storeSaveAmount'))} ${fmt(b.saving)} ${esc(cur())}</span>` : ''}
          </div>
          ${b.description ? `<p style="margin:0;font-size:13px;color:var(--muted)">${esc(b.description)}</p>` : ''}
          ${itemsHtml ? `<ul class="bundle-items">${itemsHtml}</ul>` : ''}
          <div class="bundle-price-row">
            <strong class="num">${fmt(b.price)} ${esc(cur())}</strong>
            ${b.regularTotal > b.price ? `<s class="num">${fmt(b.regularTotal)} ${esc(cur())}</s>` : ''}
          </div>
          <button class="btn btn-primary btn-full" type="button" data-add-bundle="${esc(b.id)}">${esc(t('storeAddBundle'))}</button>
        </article>`;
      })
      .join('');

    grid.querySelectorAll('[data-add-bundle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const b = state.bundles.find((x) => x.id === btn.dataset.addBundle);
        if (!b) return;
        const key = 'b:' + b.id;
        const ex = state.cart.find((c) => c.key === key);
        if (ex) ex.qty += 1;
        else state.cart.push({ key, bundleId: b.id, isBundle: true, name: b.name, price: Number(b.price) || 0, qty: 1 });
        revalidateCouponIfAny();
        updateCartUI();
        showToast(isEn() ? `Added bundle "${b.name}" to cart` : `تمت إضافة باقة "${b.name}" للسلة`);
      });
    });
  }

  function renderProducts() {
    const q = ($('#q')?.value || '').trim().toLowerCase();
    const ps = (state.catalog.products || []).filter((p) => {
      const catOk = !state.category || p.category === state.category;
      const qOk = !q || `${p.name} ${p.sku || ''} ${p.category || ''} ${p.description || ''}`.toLowerCase().includes(q);
      return catOk && qOk;
    });

    const title = $('#prodSecTitle');
    if (title) title.textContent = `${state.category ? state.category : t('storeAllProducts')} (${fmt(ps.length)})`;

    const grid = $('#grid');
    grid.innerHTML = ps
      .map((p) => {
        const waUrl = waHref(isEn() ? `Hello, I want to ask about: ${p.name} (${fmt(p.price)} ${cur()})` : `مرحبًا، أريد الاستفسار عن المنتج: ${p.name}\nالسعر: ${fmt(p.price)} ${cur()}\nالكود: ${p.sku || '-'}`);
        const photo = p.imageUrl
          ? `<img src="${esc(p.imageUrl)}" alt="${esc(p.name)}" loading="lazy" referrerpolicy="no-referrer" data-fallback-img="1">`
          : `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>`;
        return `<article class="prod-card">
          <div class="prod-photo" data-qv-prod="${esc(p.id)}">${photo}</div>
          <div class="prod-body">
            <div class="prod-cat">${esc(p.category || '')}</div>
            <div class="prod-name" data-qv-prod="${esc(p.id)}">${esc(p.name)}</div>
            ${p.description ? `<div class="prod-desc">${esc(p.description)}</div>` : ''}
            <div class="prod-price num">${fmt(p.price)} ${esc(cur())}${p.originalPrice ? ` <s style="font-size:12px;color:var(--muted);font-weight:500">${fmt(p.originalPrice)}</s> <span class="status-badge ok">${esc(t('storeClearance'))} -${fmt(p.clearancePercent)}%</span>` : ''}</div>
            ${p.stock !== undefined ? `<div class="prod-stock num">${esc(t('storeInStock'))}: ${fmt(p.stock)} ${esc(p.unit || '')}</div>` : ''}
            <div class="prod-actions">
              <button class="btn btn-primary btn-sm" type="button" data-add-prod="${esc(p.id)}">${esc(t('storeAddToCart'))}</button>
              ${waUrl ? `<a class="btn btn-soft btn-sm" href="${esc(waUrl)}" target="_blank" rel="noopener noreferrer">${esc(t('storeWhatsapp'))}</a>` : ''}
            </div>
          </div>
        </article>`;
      })
      .join('');

    grid.querySelectorAll('img[data-fallback-img]').forEach((img) => {
      img.addEventListener('error', () => {
        const parent = img.parentElement;
        if (parent) {
          parent.innerHTML = '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>';
        }
      });
    });

    grid.querySelectorAll('[data-qv-prod]').forEach((el) => {
      el.addEventListener('click', () => {
        const p = state.catalog.products.find((x) => x.id === el.dataset.qvProd);
        if (p) openQuickView(p);
      });
    });

    grid.querySelectorAll('[data-add-prod]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = state.catalog.products.find((x) => x.id === btn.dataset.addProd);
        addProductToCart(p, 1);
      });
    });

    const status = $('#status');
    status.style.display = ps.length ? 'none' : 'block';
    status.textContent = state.catalog.products.length
      ? (isEn() ? 'No matching products found.' : 'لا توجد منتجات مطابقة للبحث.')
      : (isEn() ? 'No published products yet.' : 'لا توجد منتجات منشورة حاليًا.');
  }

  async function revalidateCouponIfAny() {
    if (!state.coupon || !state.coupon.code) return;
    const sub = cartSubtotal();
    if (sub <= 0) {
      state.coupon = null;
      hideInline($('#couponMsg'));
      updateCartUI();
      return;
    }
    try {
      const res = await fetch('/api/public/coupon', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: state.coupon.code, subtotal: sub }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.valid) {
        state.coupon = { code: d.code, discount: d.discount, title: d.title };
        showInline($('#couponMsg'), `${d.code}: −${fmt(d.discount)} ${cur()}`, 'ok');
      } else {
        state.coupon = null;
        showInline($('#couponMsg'), d.error || t('errorGeneric'), 'err');
      }
      updateCartUI();
    } catch { /* keep silently */ }
  }

  function refreshPayUI() {
    const pmSel = $('#custPayMethod');
    if (!pmSel) return;
    state.paymentMethod = pmSel.value || 'cod';
    const needsRef = state.paymentMethod === 'instapay' || state.paymentMethod === 'wallet';
    const payRefField = $('#payRefField');
    const payHintBox = $('#payHintBox');
    const submitBtn = $('#submitOrderBtn');
    if (payRefField) payRefField.style.display = needsRef ? 'grid' : 'none';
    if (payHintBox) {
      if (needsRef) {
        const hint = state.catalog.paymentHint || t('storePayRefHint');
        payHintBox.textContent = hint;
        payHintBox.style.display = 'block';
      } else {
        payHintBox.style.display = 'none';
      }
    }
    if (submitBtn) {
      submitBtn.textContent = state.paymentMethod === 'paymob' ? t('storeSubmitPaymob') : t('storeSubmitOrder');
    }
  }

  function syncSavedAddressPicker() {
    const field = $('#savedAddrField');
    const sel = $('#savedAddrSel');
    if (!field || !sel) return;
    const addrs = state.account?.addresses || [];
    if (!state.account || !addrs.length) {
      field.style.display = 'none';
      return;
    }
    sel.innerHTML = `<option value="">${esc(t('storeNoSavedAddr'))}</option>` +
      addrs.map((a) => `<option value="${esc(a.id)}">${esc(a.label)} — ${esc(a.address.slice(0, 48))}${a.isDefault ? ` (${esc(t('acctAddrDefault'))})` : ''}</option>`).join('');
    field.style.display = 'grid';
  }

  function applyAddressToCheckout(addr) {
    if (!addr) return;
    if (state.account?.name && !$('#custName').value) $('#custName').value = state.account.name;
    if (state.account?.phone && !$('#custPhone').value) $('#custPhone').value = state.account.phone;
    $('#custAddress').value = addr.address || '';
    if (addr.zoneId && $('#custZone')) {
      const hasOpt = [...$('#custZone').options].some((o) => o.value === addr.zoneId);
      if (hasOpt) {
        $('#custZone').value = addr.zoneId;
        state.zoneId = addr.zoneId;
        updateCartUI();
      }
    }
  }

  function applyAccountDefaults() {
    const btn = $('#openAccountBtn');
    if (btn) {
      btn.textContent = state.account ? state.account.name.split(' ')[0] : t('storeNavAccount');
    }
    if (state.account) {
      if (!$('#custName').value) $('#custName').value = state.account.name || '';
      if (!$('#custPhone').value) $('#custPhone').value = state.account.phone || '';
      const def = (state.account.addresses || []).find((a) => a.isDefault) || (state.account.addresses || [])[0];
      if (def && !$('#custAddress').value) applyAddressToCheckout(def);
    }
    syncSavedAddressPicker();
  }

  function updateCartUI() {
    const count = cartCount();
    const sum = cartSummary();
    $('#cartcount').textContent = isEn() ? `${fmt(count)} ${count === 1 ? 'item' : 'items'}` : `${fmt(count)} ${count === 1 ? 'منتج' : 'منتجات'}`;
    $('#carttotal').textContent = `${fmt(sum.total)} ${cur()}`;
    $('#cartbar').classList.toggle('show', count > 0);

    const listEl = $('#cartItems');
    if (!state.cart.length) {
      listEl.innerHTML = `<div class="notice">${esc(t('storeCartEmpty'))}</div>`;
    } else {
      listEl.innerHTML = state.cart
        .map(
          (x) => `<div class="cart-item">
          <div class="cart-item-meta">
            <div class="cart-item-name">${x.isBundle ? (isEn() ? 'Bundle: ' : 'باقة: ') : ''}${esc(x.name)}</div>
            <div class="cart-item-sub num">${fmt(x.price)} × ${fmt(x.qty)} = ${fmt(x.price * x.qty)} ${esc(cur())}</div>
          </div>
          <div class="qty-ctrl">
            <button class="qty-btn" type="button" data-dec="${esc(x.key)}" aria-label="Decrease">−</button>
            <strong class="num" style="min-width:20px;text-align:center">${fmt(x.qty)}</strong>
            <button class="qty-btn" type="button" data-inc="${esc(x.key)}" aria-label="Increase">+</button>
          </div>
        </div>`
        )
        .join('');
      listEl.querySelectorAll('[data-inc]').forEach((b) =>
        b.addEventListener('click', () => {
          const item = state.cart.find((c) => c.key === b.dataset.inc);
          if (item) { item.qty += 1; revalidateCouponIfAny(); updateCartUI(); }
        })
      );
      listEl.querySelectorAll('[data-dec]').forEach((b) =>
        b.addEventListener('click', () => {
          const idx = state.cart.findIndex((c) => c.key === b.dataset.dec);
          if (idx === -1) return;
          if (state.cart[idx].qty > 1) state.cart[idx].qty -= 1;
          else state.cart.splice(idx, 1);
          revalidateCouponIfAny();
          updateCartUI();
        })
      );
    }

    const rows = [`<div class="sum-row"><span>${esc(t('storeSubtotal'))}</span><span class="num">${fmt(sum.subtotal)} ${esc(cur())}</span></div>`];
    if (sum.discount > 0 && state.coupon) {
      rows.push(`<div class="sum-row" style="color:var(--a-dark)"><span>${esc(t('storeDiscount'))} (${esc(state.coupon.code)})</span><span class="num">−${fmt(sum.discount)} ${esc(cur())}</span></div>`);
    }
    if (sum.deliveryFee > 0) {
      rows.push(`<div class="sum-row"><span>${esc(t('storeDelivery'))}${sum.zoneName ? ` (${esc(sum.zoneName)})` : ''}</span><span class="num">${fmt(sum.deliveryFee)} ${esc(cur())}</span></div>`);
    } else if (sum.zoneName && state.cart.length) {
      rows.push(`<div class="sum-row" style="color:var(--a-dark)"><span>${esc(t('storeDelivery'))} (${esc(sum.zoneName)})</span><span>${esc(t('storeDeliveryFree'))}</span></div>`);
    }
    rows.push(`<div class="sum-row total"><span>${esc(t('storeTotal'))}</span><span class="num">${fmt(sum.total)} ${esc(cur())}</span></div>`);
    $('#sumRows').innerHTML = rows.join('');

    const waLink = $('#waOrderLink');
    const href = state.cart.length ? waHref(cartMessageText()) : '';
    if (href) { waLink.href = href; waLink.style.display = 'inline-flex'; } else { waLink.style.display = 'none'; }

    $('#submitOrderBtn').disabled = !state.cart.length;
    refreshPayUI();
  }

  function openCart() {
    $('#cartBackdrop').classList.add('open');
    $('#cartBackdrop').setAttribute('aria-hidden', 'false');
    updateCartUI();
  }

  function closeCart() {
    $('#cartBackdrop').classList.remove('open');
    $('#cartBackdrop').setAttribute('aria-hidden', 'true');
  }

  // ---------- Customer Account Modal ----------
  async function loadAccountMe() {
    try {
      const res = await fetch('/api/public/account/me');
      if (!res.ok) { state.account = null; applyAccountDefaults(); return; }
      const d = await res.json().catch(() => ({}));
      state.account = d.ok ? d.account : null;
      applyAccountDefaults();
    } catch {
      state.account = null;
      applyAccountDefaults();
    }
  }

  function openAccountModal() {
    $('#accountModal').classList.add('open');
    renderAccountModal();
  }

  function closeAccountModal() {
    $('#accountModal').classList.remove('open');
  }

  function renderAccountAuthView() {
    const body = $('#acctBody');
    const isReg = state.authMode === 'register';
    body.innerHTML = `
      <div class="acct-tabs" role="tablist">
        <button type="button" class="acct-tab${!isReg ? ' active' : ''}" id="tabLogin">${esc(t('acctLoginTab'))}</button>
        <button type="button" class="acct-tab${isReg ? ' active' : ''}" id="tabReg">${esc(t('acctRegTab'))}</button>
      </div>
      <form id="acctAuthForm" style="display:grid;gap:10px">
        ${isReg ? `<div class="field"><label for="acctName">${esc(t('storeNameLabel'))}</label><input class="input" id="acctName" required maxlength="100" placeholder="${esc(t('storeNamePh'))}"></div>` : ''}
        <div class="field">
          <label for="acctId">${esc(isReg ? t('storePhoneLabel') : t('acctIdentifierLabel'))}</label>
          <input class="input" id="acctId" required maxlength="120" placeholder="${isReg ? '01XXXXXXXXX' : '01XXXXXXXXX / email'}">
        </div>
        ${isReg ? `<div class="field"><label for="acctEmail">${esc(t('acctEmailLabel'))}</label><input class="input" id="acctEmail" type="email" maxlength="120" placeholder="you@example.com"></div>` : ''}
        <div class="field">
          <label for="acctPass">${esc(t('acctPasswordLabel'))}${isReg ? ` <span style="font-size:12px;color:var(--muted)">(${esc(t('acctPasswordHint'))})</span>` : ''}</label>
          <input class="input" id="acctPass" type="password" required minlength="${isReg ? 6 : 1}">
        </div>
        <div class="msg-inline" id="acctAuthMsg"></div>
        <button class="btn btn-primary btn-full" type="submit" id="acctAuthSubmit">${esc(isReg ? t('acctRegBtn') : t('acctLoginBtn'))}</button>
      </form>`;
    $('#tabLogin').onclick = () => { state.authMode = 'login'; renderAccountAuthView(); };
    $('#tabReg').onclick = () => { state.authMode = 'register'; renderAccountAuthView(); };
    $('#acctAuthForm').onsubmit = async (e) => {
      e.preventDefault();
      const msg = $('#acctAuthMsg');
      hideInline(msg);
      const btn = $('#acctAuthSubmit');
      btn.disabled = true;
      try {
        const endpoint = isReg ? '/api/public/account/register' : '/api/public/account/login';
        const idVal = ($('#acctId').value || '').trim();
        const payload = isReg
          ? { name: ($('#acctName').value || '').trim(), phone: idVal, email: ($('#acctEmail').value || '').trim(), password: $('#acctPass').value }
          : { phone: idVal, identifier: idVal, password: $('#acctPass').value };
        const res = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.ok) { showInline(msg, d.error || t('errorGeneric'), 'err'); return; }
        state.account = d.account;
        state.acctTab = 'orders';
        applyAccountDefaults();
        renderAccountModal();
      } catch {
        showInline(msg, t('offlineErr'), 'err');
      } finally {
        btn.disabled = false;
      }
    };
  }

  async function renderAccountOrdersTab(container) {
    container.innerHTML = `<div class="notice">${esc(t('loading'))}</div>`;
    try {
      const res = await fetch('/api/public/account/orders');
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) { container.innerHTML = `<div class="notice">${esc(d.error || t('errorGeneric'))}</div>`; return; }
      const list = d.orders || [];
      if (!list.length) { container.innerHTML = `<div class="notice">${esc(t('acctNoOrders'))}</div>`; return; }
      container.innerHTML = list.map((o) => {
        const pm = String(o.paymentMethod || 'cod');
        const ps = String(o.paymentStatus || (pm === 'cod' ? 'cod' : 'pending_verification'));
        const stLbl = t('status_' + String(o.status || 'new').toLowerCase(), o.status);
        return `<div class="acct-card">
          <div class="acct-card-head">
            <strong class="num">#${o.no} · <span class="mono">${esc(o.trackingCode)}</span></strong>
            <span class="status-badge">${esc(stLbl)}</span>
          </div>
          <div class="acct-meta-line">
            <span class="num">${esc(fmtDate(o.createdAt))}</span>
            <span>${esc(t('payMethod_' + pm, pm))}</span>
            <span class="status-badge ${payStatusClass(ps)}">${esc(t('payStatus_' + ps, ps))}</span>
          </div>
          <div style="font-size:13px;color:var(--muted)">${(o.items || []).map((i) => `${esc(i.name)} × ${fmt(i.qty)}`).join(' · ')}</div>
          <div class="acct-card-head">
            <strong class="num" style="color:var(--a-dark)">${fmt(o.total)} ${esc(cur())}</strong>
            <div class="acct-actions">
              ${o.trackingUrl ? `<a class="btn btn-outline btn-sm" href="${esc(o.trackingUrl)}">${esc(t('acctTrackBtn'))}</a>` : ''}
              <button class="btn btn-primary btn-sm" type="button" data-reorder="${esc(o.id)}">${esc(t('acctReorderBtn'))}</button>
            </div>
          </div>
        </div>`;
      }).join('');
      container.querySelectorAll('[data-reorder]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            const r = await fetch('/api/public/account/reorder', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ orderId: btn.dataset.reorder }),
            });
            const rd = await r.json().catch(() => ({}));
            if (!r.ok || !rd.ok) {
              showToast(rd.error || t('errorGeneric'));
              return;
            }
            for (const it of rd.items || []) {
              const ex = state.cart.find((c) => c.key === it.key);
              if (ex) { ex.qty += it.qty; ex.price = it.price; }
              else state.cart.push({ key: it.key, productId: it.productId, bundleId: it.bundleId, isBundle: Boolean(it.isBundle), name: it.name, price: Number(it.price) || 0, qty: Number(it.qty) || 1 });
            }
            revalidateCouponIfAny();
            updateCartUI();
            closeAccountModal();
            openCart();
            if (Array.isArray(rd.warnings) && rd.warnings.length) {
              showInline($('#orderMsg'), rd.warnings.join(' · '), 'err');
            } else {
              showToast(isEn() ? 'Order items added to cart' : 'تمت إعادة إضافة المنتجات للسلة');
            }
          } catch {
            showToast(t('offlineErr'));
          } finally {
            btn.disabled = false;
          }
        });
      });
    } catch {
      container.innerHTML = `<div class="notice">${esc(t('offlineErr'))}</div>`;
    }
  }

  function renderAccountAddressesTab(container) {
    const addrs = state.account?.addresses || [];
    const zones = state.catalog.deliveryZones || [];
    const listHtml = addrs.length
      ? addrs.map((a) => `<div class="acct-card">
          <div class="acct-card-head">
            <strong>${esc(a.label)}${a.isDefault ? ` <span class="status-badge ok">${esc(t('acctAddrDefault'))}</span>` : ''}</strong>
            <div class="acct-actions">
              <button class="btn btn-soft btn-sm" type="button" data-use-addr="${esc(a.id)}">${esc(t('acctAddrUse'))}</button>
              ${!a.isDefault ? `<button class="btn btn-outline btn-sm" type="button" data-def-addr="${esc(a.id)}">${esc(t('acctAddrSetDefault'))}</button>` : ''}
              <button class="btn btn-outline btn-sm" type="button" data-del-addr="${esc(a.id)}">${esc(t('delete'))}</button>
            </div>
          </div>
          <div style="font-size:13.5px;color:var(--muted)">${esc(a.address)}</div>
        </div>`).join('')
      : `<div class="notice">${esc(t('acctNoAddr'))}</div>`;

    container.innerHTML = `${listHtml}
      <form id="addAddrForm" class="acct-card" style="gap:10px">
        <strong style="font-size:14.5px">${esc(t('acctAddrAddBtn'))}</strong>
        <div class="field"><label for="addrLbl">${esc(t('acctAddrLabel'))}</label><input class="input" id="addrLbl" maxlength="40" placeholder="${esc(t('acctAddrLabelPh'))}"></div>
        <div class="field"><label for="addrText">${esc(t('acctAddrDetail'))}</label><input class="input" id="addrText" required maxlength="240" placeholder="${esc(t('storeAddressPh'))}"></div>
        ${zones.length ? `<div class="field"><label for="addrZone">${esc(t('storeZoneLabel'))}</label><select class="input" id="addrZone"><option value="">${esc(t('storePickupOption'))}</option>${zones.map((z) => `<option value="${esc(z.id)}">${esc(z.name)}</option>`).join('')}</select></div>` : ''}
        <label style="display:flex;align-items:center;gap:8px;font-size:13px"><input type="checkbox" id="addrDef"> <span>${esc(t('acctAddrSetDefault'))}</span></label>
        <div class="msg-inline" id="addrMsg"></div>
        <button class="btn btn-primary btn-sm" type="submit">${esc(t('save'))}</button>
      </form>`;

    container.querySelectorAll('[data-use-addr]').forEach((btn) => {
      btn.onclick = () => {
        const hit = addrs.find((a) => a.id === btn.dataset.useAddr);
        applyAddressToCheckout(hit);
        closeAccountModal();
        openCart();
      };
    });
    container.querySelectorAll('[data-def-addr]').forEach((btn) => {
      btn.onclick = async () => {
        const res = await fetch(`/api/public/account/addresses/${encodeURIComponent(btn.dataset.defAddr)}/default`, { method: 'PUT' });
        const d = await res.json().catch(() => ({}));
        if (res.ok && d.ok) { state.account.addresses = d.addresses; applyAccountDefaults(); renderAccountAddressesTab(container); }
      };
    });
    container.querySelectorAll('[data-del-addr]').forEach((btn) => {
      btn.onclick = async () => {
        const res = await fetch(`/api/public/account/addresses/${encodeURIComponent(btn.dataset.delAddr)}`, { method: 'DELETE' });
        const d = await res.json().catch(() => ({}));
        if (res.ok && d.ok) { state.account.addresses = d.addresses; applyAccountDefaults(); renderAccountAddressesTab(container); }
      };
    });
    $('#addAddrForm').onsubmit = async (e) => {
      e.preventDefault();
      const msg = $('#addrMsg');
      hideInline(msg);
      const res = await fetch('/api/public/account/addresses', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          label: ($('#addrLbl').value || '').trim(),
          address: ($('#addrText').value || '').trim(),
          zoneId: $('#addrZone')?.value || '',
          isDefault: Boolean($('#addrDef')?.checked),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) { showInline(msg, d.error || t('errorGeneric'), 'err'); return; }
      state.account.addresses = d.addresses;
      applyAccountDefaults();
      renderAccountAddressesTab(container);
    };
  }

  function renderAccountProfileTab(container) {
    container.innerHTML = `
      <form id="acctProfForm" class="acct-card" style="gap:10px">
        <div class="field"><label for="profName">${esc(t('storeNameLabel'))}</label><input class="input" id="profName" required maxlength="100" value="${esc(state.account.name || '')}"></div>
        <div class="field"><label for="profPhone">${esc(t('storePhoneLabel'))}</label><input class="input mono" id="profPhone" disabled value="${esc(state.account.phone || '')}"></div>
        <div class="field"><label for="profEmail">${esc(t('acctEmailLabel'))}</label><input class="input" id="profEmail" type="email" maxlength="120" value="${esc(state.account.email || '')}"></div>
        <div class="msg-inline" id="profMsg"></div>
        <button class="btn btn-primary btn-sm" type="submit">${esc(t('save'))}</button>
      </form>
      <button class="btn btn-outline btn-sm" type="button" id="acctLogoutBtn">${esc(t('acctLogout'))}</button>
      <form id="acctDelForm" class="acct-card" style="gap:8px;margin-top:10px;border-color:rgba(220,38,38,.3)">
        <strong style="font-size:13.5px;color:#b91c1c">${esc(t('acctDeleteTitle', 'حذف الحساب نهائيًا'))}</strong>
        <p style="margin:0;font-size:12px;color:var(--muted)">${esc(t('acctDeleteHint', 'سيتم حذف بيانات الدخول والعناوين المحفوظة وإخفاء بياناتك الشخصية من الطلبات السابقة مع الاحتفاظ بسجلات الفواتير المحاسبية.'))}</p>
        <input class="input" id="delAcctPass" type="password" required autocomplete="current-password" placeholder="${esc(t('acctDeletePassPh', 'أدخل كلمة المرور للتأكيد'))}">
        <div class="msg-inline" id="delAcctMsg"></div>
        <button class="btn btn-outline btn-sm" type="submit" style="color:#b91c1c;border-color:rgba(220,38,38,.45)">${esc(t('acctDeleteBtn', 'تأكيد حذف الحساب'))}</button>
      </form>`;
    $('#acctProfForm').onsubmit = async (e) => {
      e.preventDefault();
      const msg = $('#profMsg');
      hideInline(msg);
      const res = await fetch('/api/public/account/profile', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: ($('#profName').value || '').trim(), email: ($('#profEmail').value || '').trim() }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) { showInline(msg, d.error || t('errorGeneric'), 'err'); return; }
      state.account = d.account;
      applyAccountDefaults();
      showInline(msg, t('acctProfileSaved'), 'ok');
    };
    $('#acctLogoutBtn').onclick = async () => {
      await fetch('/api/public/account/logout', { method: 'POST' });
      state.account = null;
      applyAccountDefaults();
      renderAccountModal();
    };
    $('#acctDelForm').onsubmit = async (e) => {
      e.preventDefault();
      const msg = $('#delAcctMsg');
      hideInline(msg);
      const pw = $('#delAcctPass').value;
      if (!pw) { showInline(msg, t('acctDeletePassPh', 'أدخل كلمة المرور للتأكيد'), 'err'); return; }
      const res = await fetch('/api/public/account/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: pw }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) { showInline(msg, d.error || t('errorGeneric'), 'err'); return; }
      state.account = null;
      applyAccountDefaults();
      renderAccountModal();
    };
  }

  function renderAccountModal() {
    if (!state.account) {
      $('#acctModalTitle').textContent = t('acctTitle');
      renderAccountAuthView();
      return;
    }
    $('#acctModalTitle').textContent = `${t('acctWelcome')}، ${state.account.name}`;
    const body = $('#acctBody');
    body.innerHTML = `
      <div class="acct-tabs" role="tablist">
        <button type="button" class="acct-tab${state.acctTab === 'orders' ? ' active' : ''}" data-atab="orders">${esc(t('acctOrdersTab'))}</button>
        <button type="button" class="acct-tab${state.acctTab === 'addresses' ? ' active' : ''}" data-atab="addresses">${esc(t('acctAddrTab'))}</button>
        <button type="button" class="acct-tab${state.acctTab === 'profile' ? ' active' : ''}" data-atab="profile">${esc(t('acctProfileTab'))}</button>
      </div>
      <div id="acctTabContent" style="display:grid;gap:10px"></div>`;
    body.querySelectorAll('[data-atab]').forEach((btn) => {
      btn.onclick = () => { state.acctTab = btn.dataset.atab; renderAccountModal(); };
    });
    const content = $('#acctTabContent');
    if (state.acctTab === 'orders') renderAccountOrdersTab(content);
    else if (state.acctTab === 'addresses') renderAccountAddressesTab(content);
    else renderAccountProfileTab(content);
  }

  // ---------- Wire UI events ----------
  $('#q').addEventListener('input', renderProducts);
  $('#openCartBtn').addEventListener('click', openCart);
  $('#closeCartBtn').addEventListener('click', closeCart);
  $('#cartBackdrop').addEventListener('click', (e) => { if (e.target === $('#cartBackdrop')) closeCart(); });

  $('#openAccountBtn')?.addEventListener('click', openAccountModal);
  $('#closeAccountBtn')?.addEventListener('click', closeAccountModal);
  $('#accountModal')?.addEventListener('click', (e) => { if (e.target === $('#accountModal')) closeAccountModal(); });

  $('#savedAddrSel')?.addEventListener('change', (e) => {
    const id = e.target.value;
    const hit = (state.account?.addresses || []).find((a) => a.id === id);
    if (hit) applyAddressToCheckout(hit);
  });

  $('#langToggleBtn')?.addEventListener('click', () => i18n?.toggleLang());
  window.addEventListener('dk:langchange', () => {
    renderCatTabs();
    renderBundles();
    renderProducts();
    updateCartUI();
    applyAccountDefaults();
    if ($('#accountModal').classList.contains('open')) renderAccountModal();
  });

  $('#applyCouponBtn').addEventListener('click', async () => {
    const code = ($('#couponInput').value || '').trim();
    if (!code) { showInline($('#couponMsg'), isEn() ? 'Enter a coupon code first.' : 'أدخل كود الكوبون أولًا.', 'err'); return; }
    if (!state.cart.length) { showInline($('#couponMsg'), isEn() ? 'Add an item to your cart first.' : 'أضف منتجًا للسلة قبل تطبيق الكوبون.', 'err'); return; }
    try {
      const res = await fetch('/api/public/coupon', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, subtotal: cartSubtotal() }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.valid) {
        state.coupon = null;
        showInline($('#couponMsg'), d.error || t('errorGeneric'), 'err');
      } else {
        state.coupon = { code: d.code, discount: d.discount, title: d.title };
        showInline($('#couponMsg'), `${d.code}: −${fmt(d.discount)} ${cur()}`, 'ok');
      }
      updateCartUI();
    } catch {
      showInline($('#couponMsg'), t('offlineErr'), 'err');
    }
  });

  $('#submitOrderBtn').addEventListener('click', async () => {
    if (!state.cart.length) return;
    const customerName = ($('#custName').value || '').trim();
    const phone = ($('#custPhone').value || '').trim();
    const address = ($('#custAddress').value || '').trim();
    const note = ($('#custNote').value || '').trim();
    const msgEl = $('#orderMsg');

    if (!customerName || phone.replace(/\D/g, '').length < 7) {
      showInline(msgEl, isEn() ? 'Please enter your full name and a valid phone number.' : 'يرجى إدخال الاسم الكامل ورقم هاتف صحيح.', 'err');
      return;
    }

    const btn = $('#submitOrderBtn');
    const prev = btn.textContent;
    btn.disabled = true;
    btn.textContent = isEn() ? 'Placing order...' : 'جاري تسجيل الطلب...';
    hideInline(msgEl);

    try {
      const isPaymob = state.paymentMethod === 'paymob';
      const payload = {
        customerName,
        phone,
        address,
        note,
        zoneId: state.zoneId || undefined,
        paymentMethod: state.paymentMethod || 'cod',
        paymentRef: ($('#custPayRef')?.value || '').trim(),
        couponCode: state.coupon?.code || '',
        items: state.cart.map((x) => (x.isBundle ? { bundleId: x.bundleId, qty: x.qty } : { productId: x.productId, qty: x.qty })),
      };
      const endpoint = isPaymob ? '/api/public/order/paymob' : '/api/public/order';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) {
        showInline(msgEl, d.error || t('errorGeneric'), 'err');
        return;
      }

      if (isPaymob && d.checkoutUrl) {
        state.cart = [];
        state.coupon = null;
        window.location.href = d.checkoutUrl;
        return;
      }

      const fullTrackUrl = new URL(d.trackingUrl, window.location.origin).toString();
      state.lastTrackUrl = fullTrackUrl;
      const waConf = waHref(
        cartMessageText(`${t('trackOrderNo')}: #${d.orderNo}\n${t('trackCodeLabel')}: ${d.trackingCode}\n${customerName} · ${phone}${address ? `\n${address}` : ''}\n${fullTrackUrl}`)
      );

      $('#confNo').textContent = '#' + d.orderNo;
      $('#confCode').textContent = d.trackingCode;
      $('#confTotal').textContent = `${t('storeTotal')}: ${fmt(d.total)} ${cur()}`;
      $('#confTrackLink').href = d.trackingUrl;
      hideInline($('#copyMsg'));

      const confWa = $('#confWaLink');
      if (waConf) { confWa.href = waConf; confWa.style.display = 'inline-flex'; } else { confWa.style.display = 'none'; }

      state.cart = [];
      state.coupon = null;
      $('#couponInput').value = '';
      hideInline($('#couponMsg'));
      updateCartUI();
      closeCart();
      $('#confirmModal').classList.add('open');
    } catch {
      showInline(msgEl, t('offlineErr'), 'err');
    } finally {
      btn.disabled = !state.cart.length;
      btn.textContent = prev;
    }
  });

  $('#copyTrackBtn').addEventListener('click', async () => {
    if (!state.lastTrackUrl) return;
    try {
      await navigator.clipboard.writeText(state.lastTrackUrl);
      showInline($('#copyMsg'), t('copied'), 'ok');
    } catch {
      showInline($('#copyMsg'), state.lastTrackUrl, 'ok');
    }
  });

  $('#closeConfirmBtn').addEventListener('click', () => { $('#confirmModal').classList.remove('open'); });
  $('#qvCloseBtn').addEventListener('click', closeQuickView);
  $('#quickViewModal').addEventListener('click', (e) => { if (e.target === $('#quickViewModal')) closeQuickView(); });
  $('#qvInc').addEventListener('click', () => { state.qvQty = Math.min(99, state.qvQty + 1); $('#qvQty').textContent = fmt(state.qvQty); });
  $('#qvDec').addEventListener('click', () => { state.qvQty = Math.max(1, state.qvQty - 1); $('#qvQty').textContent = fmt(state.qvQty); });
  $('#qvAddBtn').addEventListener('click', () => { if (!state.qvProduct) return; addProductToCart(state.qvProduct, state.qvQty); closeQuickView(); });

  // Boot: load catalog, bundles, and active customer session
  Promise.all([
    fetch('/api/public/catalog').then((r) => r.json()),
    fetch('/api/public/bundles').then((r) => r.json()).catch(() => ({ bundles: [] })),
    loadAccountMe(),
  ])
    .then(([cat, bData]) => {
      state.catalog = cat || state.catalog;
      state.bundles = Array.isArray(bData?.bundles) ? bData.bundles : [];
      if (cat.brandColor && /^#[0-9a-fA-F]{6}$/.test(cat.brandColor)) {
        document.documentElement.style.setProperty('--a', cat.brandColor);
      }
      if (cat.brandLogo) {
        $('#logo').src = cat.brandLogo;
        $('#logo').style.display = 'block';
        $('#navLogo').innerHTML = `<img src="${esc(cat.brandLogo)}" alt="${esc(cat.businessName || '')}" referrerpolicy="no-referrer">`;
      } else {
        $('#navLogo').textContent = (cat.businessName || 'د').trim().charAt(0) || 'د';
      }
      $('#navBrand').textContent = cat.businessName || 'متجري';
      $('#brand').textContent = cat.businessName || 'متجري';
      $('#title').textContent = cat.title || t('storeDefaultTitle');
      $('#desc').textContent = cat.description || t('storeDefaultDesc');
      $('#bizfoot').textContent = cat.businessName || 'دكان';
      document.title = `${cat.businessName || 'Dukkan'} — ${t('storeDefaultTitle')}`;

      const chips = [];
      const zones = Array.isArray(cat.deliveryZones) ? cat.deliveryZones : [];
      if (zones.length) chips.push(`<span class="hero-chip num">${isEn() ? `Delivery to ${fmt(zones.length)} zones` : `توصيل لـ ${fmt(zones.length)} مناطق`}</span>`);
      else if (Number(cat.deliveryFee) > 0) chips.push(`<span class="hero-chip num">${esc(t('storeDelivery'))}: ${fmt(cat.deliveryFee)} ${esc(cur())}</span>`);
      else chips.push(`<span class="hero-chip">${isEn() ? 'Store pickup or fast delivery' : 'استلام من المحل أو توصيل سريع'}</span>`);
      if (state.bundles.length) chips.push(`<span class="hero-chip num">${fmt(state.bundles.length)} ${isEn() ? 'bundles' : 'باقات توفير'}</span>`);
      $('#heroMeta').innerHTML = chips.join('');

      const zoneField = $('#zoneField');
      const zoneSel = $('#custZone');
      const zoneHint = $('#zoneHint');
      if (zoneField && zoneSel && zones.length) {
        zoneSel.innerHTML = `<option value="">${esc(t('storePickupOption'))}</option>` +
          zones.map((z) => `<option value="${esc(z.id)}">${esc(z.name)} — ${fmt(z.fee)} ${esc(cur())} (~${z.etaMinutes} ${esc(t('trackMinutes'))})</option>`).join('');
        zoneSel.addEventListener('change', () => {
          state.zoneId = zoneSel.value;
          const z = zones.find((x) => x.id === state.zoneId);
          if (z) showInline(zoneHint, `~${z.etaMinutes} ${t('trackMinutes')}${z.freeOver > 0 ? ` · ${t('storeDeliveryFree')} > ${fmt(z.freeOver)} ${cur()}` : ''}`, 'ok');
          else hideInline(zoneHint);
          updateCartUI();
        });
        zoneField.style.display = 'grid';
      }

      const pmSel = $('#custPayMethod');
      if (pmSel) {
        if (cat.paymobEnabled && !pmSel.querySelector('option[value="paymob"]')) {
          const opt = document.createElement('option');
          opt.value = 'paymob';
          opt.setAttribute('data-i18n', 'storePayPaymob');
          opt.textContent = t('storePayPaymob');
          pmSel.appendChild(opt);
        }
        pmSel.addEventListener('change', refreshPayUI);
        refreshPayUI();
      }

      applyAccountDefaults();
      renderCatTabs();
      renderBundles();
      renderProducts();
      updateCartUI();
    })
    .catch(() => {
      $('#status').textContent = t('offlineErr');
    });
})();
