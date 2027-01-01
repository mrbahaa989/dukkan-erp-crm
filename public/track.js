(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const i18n = window.DK_I18N;
  const t = (k, fb) => (i18n ? i18n.t(k, fb) : (fb || k));
  const loc = () => (i18n?.getLang() === 'en' ? 'en-GB' : 'ar-EG-u-nu-latn');
  const fmt = (n) => Number(n || 0).toLocaleString(loc(), { maximumFractionDigits: 2 });
  const fmtDate = (iso) => {
    try {
      return new Date(iso).toLocaleString(loc(), { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
      return String(iso || '');
    }
  };

  const STEP_KEYS = {
    new: 0, pending: 0,
    confirmed: 1, preparing: 1, packing: 1,
    ready: 2, shipping: 2, shipped: 2, out_for_delivery: 2,
    delivered: 3, done: 3, completed: 3,
    cancelled: -1,
  };

  function statusInfo(raw) {
    const k = String(raw || 'new').toLowerCase();
    const step = k in STEP_KEYS ? STEP_KEYS[k] : 0;
    const label = t('status_' + k, raw || '');
    return { label, step };
  }

  function payStatusClass(st) {
    if (st === 'paid') return 'ok';
    if (st === 'failed') return 'err';
    if (st === 'pending_payment' || st === 'pending_verification') return 'warn';
    return '';
  }

  function showMsg(text, kind) {
    const el = $('#trackMsg');
    el.textContent = text;
    el.className = 'msg-inline show ' + kind;
  }

  function hideMsg() {
    $('#trackMsg').className = 'msg-inline';
  }

  function waHref(phone, text) {
    let p = String(phone || '').replace(/\D/g, '');
    if (!p) return '';
    if (p.startsWith('0')) p = '20' + p.slice(1);
    if (p.length === 10 && p.startsWith('1')) p = '20' + p;
    return 'https://wa.me/' + p + '?text=' + encodeURIComponent(text);
  }

  let currentCode = '';
  let currentToken = '';
  let lastPayload = null;
  let pollTimer = null;

  function schedulePoll(step) {
    clearTimeout(pollTimer);
    pollTimer = null;
    const note = $('#autoLiveNote');
    const stamp = new Date().toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' });
    const isEn = i18n?.getLang() === 'en';
    if (step >= 0 && step < 3 && currentToken) {
      if (note) note.textContent = isEn ? `Last update: ${stamp} · Auto-refreshes every 30s` : `آخر تحديث: ${stamp} · يتم التحديث تلقائيًا كل 30 ثانية`;
      pollTimer = setTimeout(() => loadOrder(currentCode, currentToken), 30000);
    } else if (note) {
      note.textContent = isEn ? `Last update: ${stamp}` : `آخر تحديث: ${stamp}`;
    }
  }

  function renderOrder(d) {
    if (!d || !d.order) return;
    lastPayload = d;
    const cur = d.currency || (i18n?.getLang() === 'en' ? 'EGP' : 'جنيه');
    const ord = d.order;

    if (d.brandColor && /^#[0-9a-fA-F]{6}$/.test(d.brandColor)) {
      document.documentElement.style.setProperty('--a', d.brandColor);
    }
    if (d.brandLogo) {
      $('#navLogo').innerHTML = `<img src="${esc(d.brandLogo)}" alt="${esc(d.businessName || '')}" referrerpolicy="no-referrer">`;
    } else {
      $('#navLogo').textContent = (d.businessName || 'د').trim().charAt(0) || 'د';
    }
    $('#navBrand').textContent = d.businessName || t('trackTitle');
    document.title = `${t('trackOrderNo')} #${ord.no} — ${d.businessName || 'Dukkan'}`;

    const stInfo = statusInfo(ord.status);
    $('#ordNo').textContent = '#' + ord.no;
    $('#ordCode').textContent = ord.trackingCode;
    $('#ordStatusLabel').textContent = stInfo.label;
    $('#cancelBanner').style.display = stInfo.step === -1 ? 'block' : 'none';

    const metaParts = [];
    const pm = String(ord.paymentMethod || 'cod');
    const ps = String(ord.paymentStatus || (pm === 'cod' ? 'cod' : 'pending_verification'));
    metaParts.push(`<span>${esc(t('storePayMethodLabel'))}: <strong>${esc(t('payMethod_' + pm, pm))}</strong></span>`);
    metaParts.push(`<span>${esc(t('trackPayLabel'))}: <span class="status-badge ${payStatusClass(ps)}">${esc(t('payStatus_' + ps, ps))}</span></span>`);
    if (ord.paymentRef) metaParts.push(`<span>Ref: <strong class="mono">${esc(ord.paymentRef)}</strong></span>`);
    if (ord.zoneName) metaParts.push(`<span>${esc(t('trackZone'))}: <strong>${esc(ord.zoneName)}</strong></span>`);
    if (ord.etaMinutes) metaParts.push(`<span>${esc(t('trackEta'))}: <strong class="num">~${fmt(ord.etaMinutes)} ${esc(t('trackMinutes'))}</strong></span>`);
    $('#ordMetaRow').innerHTML = metaParts.join('');

    const steps = [t('step_received'), t('step_preparing'), t('step_shipping'), t('step_delivered')];
    $('#timeline').innerHTML = steps.map((label, idx) => {
      const cls = stInfo.step === -1 ? '' : idx < stInfo.step ? 'done' : idx === stInfo.step ? 'active' : '';
      return `<div class="tstep ${cls}">
        <div class="tstep-dot">${idx < stInfo.step && stInfo.step !== -1 ? '✓' : idx + 1}</div>
        <span>${esc(label)}</span>
      </div>`;
    }).join('');

    const isEn = i18n?.getLang() === 'en';
    const waMsg = isEn
      ? `Hello ${d.businessName || ''}, I would like an update on my order #${ord.no} (${ord.trackingCode}).`
      : `مرحبًا ${d.businessName || ''}، أريد الاستفسار عن طلبي رقم #${ord.no} (كود: ${ord.trackingCode}).`;
    const waUrl = waHref(d.whatsappNumber, waMsg);
    const waBtn = $('#waSupportLink');
    if (waUrl) {
      waBtn.href = waUrl;
      waBtn.style.display = 'inline-flex';
    } else {
      waBtn.style.display = 'none';
    }

    $('#ordItems').innerHTML = (ord.items || [])
      .map(
        (i) => `<tr>
        <td>${esc(i.name)}</td>
        <td class="num">${fmt(i.qty)}</td>
        <td class="num">${fmt(Number(i.qty) * Number(i.price))} ${esc(cur)}</td>
      </tr>`
      )
      .join('');

    const sums = [`<div class="sum-row"><span>${esc(t('storeSubtotal'))}</span><span class="num">${fmt(ord.subtotal)} ${esc(cur)}</span></div>`];
    if (Number(ord.discount) > 0) {
      sums.push(`<div class="sum-row" style="color:var(--a-dark)"><span>${esc(t('storeDiscount'))}${ord.couponCode ? ` (${esc(ord.couponCode)})` : ''}</span><span class="num">−${fmt(ord.discount)} ${esc(cur)}</span></div>`);
    }
    if (Number(ord.deliveryFee) > 0) {
      sums.push(`<div class="sum-row"><span>${esc(t('storeDelivery'))}</span><span class="num">${fmt(ord.deliveryFee)} ${esc(cur)}</span></div>`);
    }
    sums.push(`<div class="sum-row total"><span>${esc(t('storeTotal'))}</span><span class="num">${fmt(ord.total)} ${esc(cur)}</span></div>`);
    $('#ordSums').innerHTML = sums.join('');

    const hist = Array.isArray(ord.history) && ord.history.length ? ord.history : [{ status: ord.status, at: ord.createdAt }];
    $('#ordHistory').innerHTML = [...hist]
      .reverse()
      .map((h) => {
        const hs = statusInfo(h.status).label;
        return `<div class="history-row">
          <div>
            <strong>${esc(hs)}</strong>
            ${h.note ? `<div style="font-size:12.5px;color:var(--muted)">${esc(h.note)}</div>` : ''}
          </div>
          <span class="num" style="color:var(--muted);font-size:12.5px;white-space:nowrap">${esc(fmtDate(h.at))}</span>
        </div>`;
      })
      .join('');

    $('#resultArea').style.display = 'block';
    schedulePoll(stInfo.step);
  }

  async function loadOrder(code, token) {
    if (!token) {
      showMsg(t('trackLead'), 'err');
      return;
    }
    hideMsg();
    const qs = new URLSearchParams({ t: token });
    if (code) qs.set('code', code);

    try {
      const res = await fetch('/api/public/track?' + qs.toString());
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.order) {
        $('#resultArea').style.display = 'none';
        showMsg(d.error || t('errorGeneric'), 'err');
        return;
      }
      currentCode = code || d.order.trackingCode || '';
      currentToken = token;
      renderOrder(d);
    } catch {
      showMsg(t('offlineErr'), 'err');
    }
  }

  $('#langToggleBtn')?.addEventListener('click', () => i18n?.toggleLang());
  window.addEventListener('dk:langchange', () => {
    if (lastPayload) renderOrder(lastPayload);
  });

  $('#lookupForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = ($('#codeInput').value || '').trim().toUpperCase();
    const token = ($('#tokenInput').value || '').trim();
    const qs = new URLSearchParams();
    if (code) qs.set('code', code);
    if (token) qs.set('t', token);
    window.history.replaceState({}, '', '/track?' + qs.toString());
    loadOrder(code, token);
  });

  $('#refreshBtn').addEventListener('click', () => {
    if (currentToken) loadOrder(currentCode, currentToken);
  });

  $('#copyTrackPageBtn').addEventListener('click', async () => {
    const msg = $('#copyTrackMsg');
    try {
      await navigator.clipboard.writeText(window.location.href);
      msg.textContent = t('copied');
    } catch {
      msg.textContent = window.location.href;
    }
    msg.className = 'msg-inline show ok';
    setTimeout(() => { msg.className = 'msg-inline ok'; }, 2400);
  });

  const params = new URLSearchParams(window.location.search);
  const initCode = (params.get('code') || '').trim().toUpperCase();
  const initToken = (params.get('t') || '').trim();
  if (initCode) $('#codeInput').value = initCode;
  if (initToken) {
    $('#tokenInput').value = initToken;
    loadOrder(initCode, initToken);
  }
})();
