(() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString('ar-EG', { maximumFractionDigits: 2 });
  const fmtDate = (iso) => {
    try {
      return new Date(iso).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
      return String(iso || '');
    }
  };

  const METHOD_LABEL = {
    cash: 'نقدي',
    card: 'بطاقة بنكية',
    wallet: 'محفظة إلكترونية',
    instapay: 'إنستاباي',
    transfer: 'تحويل بنكي',
    credit: 'آجل (حساب عميل)',
    mixed: 'دفع مختلط',
  };

  const params = new URLSearchParams(window.location.search);
  const token = (params.get('t') || '').trim();
  let selectedStars = 0;

  function paintStars(val) {
    selectedStars = val;
    document.querySelectorAll('#starsBox .star-btn').forEach((btn) => {
      btn.classList.toggle('on', Number(btn.dataset.star) <= val);
    });
  }

  function showRateMsg(text, kind) {
    const el = $('#rateMsg');
    el.textContent = text;
    el.className = 'msg-inline show ' + kind;
  }

  document.querySelectorAll('#starsBox .star-btn').forEach((btn) => {
    btn.addEventListener('click', () => paintStars(Number(btn.dataset.star) || 0));
  });

  $('#printThermalBtn').addEventListener('click', () => {
    document.body.classList.add('print-thermal');
    window.print();
    setTimeout(() => document.body.classList.remove('print-thermal'), 300);
  });

  $('#printA4Btn').addEventListener('click', () => {
    document.body.classList.remove('print-thermal');
    window.print();
  });

  $('#copyReceiptBtn').addEventListener('click', async () => {
    const msg = $('#shareMsg');
    try {
      await navigator.clipboard.writeText(window.location.href);
      msg.textContent = 'تم نسخ رابط الإيصال الرقمي بنجاح.';
    } catch {
      msg.textContent = window.location.href;
    }
    msg.className = 'msg-inline show ok';
    setTimeout(() => { msg.className = 'msg-inline ok'; }, 2400);
  });

  $('#submitRateBtn').addEventListener('click', async () => {
    if (!token) return;
    if (!(selectedStars >= 1 && selectedStars <= 5)) {
      showRateMsg('اختر عدد النجوم من 1 إلى 5 أولًا.', 'err');
      return;
    }
    const comment = ($('#rateComment').value || '').trim();
    const btn = $('#submitRateBtn');
    const prev = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'جاري الحفظ...';
    try {
      const res = await fetch('/api/public/receipt/rate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, stars: selectedStars, comment }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) {
        showRateMsg(d.error || 'تعذر حفظ التقييم حاليًا.', 'err');
        return;
      }
      showRateMsg('شكرًا لك! تم تسجيل تقييمك بنجاح.', 'ok');
      btn.textContent = 'تحديث التقييم';
    } catch {
      showRateMsg('تعذر الاتصال بالخادم.', 'err');
    } finally {
      btn.disabled = false;
      if (btn.textContent === 'جاري الحفظ...') btn.textContent = prev;
    }
  });

  async function boot() {
    if (!token) {
      $('#statusMsg').textContent = 'رابط الإيصال غير مكتمل.';
      return;
    }
    try {
      const res = await fetch('/api/public/receipt?t=' + encodeURIComponent(token));
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.receipt) {
        $('#statusMsg').textContent = d.error || 'لم يتم العثور على إيصال مطابق لهذا الرابط.';
        return;
      }

      const cur = d.currency || 'جنيه';
      const r = d.receipt;

      const tpl = d.receiptTemplate || {};
      if (d.brandColor && /^#[0-9a-fA-F]{6}$/.test(d.brandColor)) {
        document.documentElement.style.setProperty('--a', d.brandColor);
      }
      if (tpl.showLogo !== false && d.brandLogo) {
        $('#storeLogo').src = d.brandLogo;
        $('#storeLogo').style.display = 'block';
        $('#navLogo').innerHTML = `<img src="${esc(d.brandLogo)}" alt="${esc(d.businessName || 'شعار')}" referrerpolicy="no-referrer">`;
      } else {
        $('#storeLogo').style.display = 'none';
        $('#navLogo').textContent = (d.businessName || 'د').trim().charAt(0) || 'د';
      }
      $('#navBrand').textContent = d.businessName || 'الإيصال الرقمي';
      $('#storeName').textContent = d.businessName || 'دكان';
      document.title = `إيصال #${r.no} — ${d.businessName || 'دكان'}`;

      const metaParts = [d.address, d.phone].filter(Boolean);
      $('#storeMeta').textContent = metaParts.join(' · ');
      $('#storeTax').textContent = tpl.showTax !== false && d.taxId ? `الرقم الضريبي: ${d.taxId}` : '';
      const hn = $('#rcHeaderNote');
      if (hn && tpl.headerNote) { hn.textContent = tpl.headerNote; hn.style.display = 'block'; }
      $('#refundBanner').style.display = r.refunded ? 'block' : 'none';

      $('#rcMeta').innerHTML = [
        `<div>رقم الفاتورة: <strong class="num">#${esc(r.no)}</strong></div>`,
        `<div>التاريخ: <strong class="num">${esc(fmtDate(r.at))}</strong></div>`,
        `<div>العميل: <strong>${esc(r.customer || 'عميل نقدي')}</strong></div>`,
        `<div>طريقة الدفع: <strong>${esc(METHOD_LABEL[r.method] || r.method || 'نقدي')}</strong></div>`,
      ].join('');

      $('#rcItems').innerHTML = (r.items || [])
        .map(
          (i) => `<tr>
          <td>${esc(i.name)}</td>
          <td class="num">${fmt(i.qty)}</td>
          <td class="num">${fmt(i.price)}</td>
          <td class="num">${fmt(Number(i.qty) * Number(i.price))} ${esc(cur)}</td>
        </tr>`
        )
        .join('');

      const sums = [`<div class="sum-row"><span>المجموع الفرعي</span><span class="num">${fmt(r.subtotal ?? r.total)} ${esc(cur)}</span></div>`];
      if (Number(r.discount) > 0) {
        sums.push(`<div class="sum-row" style="color:var(--a-dark)"><span>الخصم${r.couponCode ? ` (${esc(r.couponCode)})` : ''}</span><span class="num">−${fmt(r.discount)} ${esc(cur)}</span></div>`);
      }
      if (tpl.showTax !== false && Number(r.tax) > 0) {
        sums.push(`<div class="sum-row"><span>الضريبة</span><span class="num">${fmt(r.tax)} ${esc(cur)}</span></div>`);
      }
      sums.push(`<div class="sum-row total"><span>الإجمالي النهائي</span><span class="num">${fmt(r.total)} ${esc(cur)}</span></div>`);
      if (Array.isArray(r.payments) && r.payments.length > 0) {
        for (const pm of r.payments) {
          sums.push(`<div class="sum-row"><span>${esc(METHOD_LABEL[pm.method] || pm.method)}</span><span class="num">${fmt(pm.amount)} ${esc(cur)}</span></div>`);
        }
      } else if (r.paid !== undefined) {
        sums.push(`<div class="sum-row"><span>المدفوع</span><span class="num">${fmt(r.paid)} ${esc(cur)}</span></div>`);
      }
      if (Number(r.creditAmount) > 0 && !(Array.isArray(r.payments) && r.payments.some((p) => p.method === 'credit'))) {
        sums.push(`<div class="sum-row"><span>المتبقي آجل</span><span class="num">${fmt(r.creditAmount)} ${esc(cur)}</span></div>`);
      }
      if (Number(r.change) > 0) {
        sums.push(`<div class="sum-row"><span>الباقي</span><span class="num">${fmt(r.change)} ${esc(cur)}</span></div>`);
      }
      $('#rcSums').innerHTML = sums.join('');

      const loyaltyParts = [];
      if (Number(r.pointsEarned) > 0) {
        loyaltyParts.push(`ربحت ${fmt(r.pointsEarned)} نقطة ولاء (يمكنك استبدالها في مشترياتك القادمة)`);
      }
      if (Number(r.pointsRedeemed) > 0) loyaltyParts.push(`استبدلت ${fmt(r.pointsRedeemed)} نقطة`);
      if (loyaltyParts.length) {
        $('#loyaltyBox').textContent = loyaltyParts.join(' · ');
        $('#loyaltyBox').style.display = 'block';
      }

      const ph = $('#rcPayHint');
      if (ph && tpl.paymentHint) { ph.textContent = tpl.paymentHint; ph.style.display = 'block'; }
      const pol = $('#rcPolicy');
      if (pol && tpl.returnPolicy) { pol.textContent = tpl.returnPolicy; pol.style.display = 'block'; }
      $('#rcFooter').textContent = d.footer || 'شكرًا لزيارتكم!';

      const qrBox = $('#rcQrBox');
      const qrImg = $('#rcQrImg');
      if (qrBox && qrImg && tpl.showQr !== false) {
        qrImg.src = '/api/public/qr.svg?size=120&data=' + encodeURIComponent(location.origin + '/store');
        qrBox.style.display = 'block';
      }

      const barcodeImg = $('#barcodeImg');
      if (barcodeImg && tpl.showBarcode !== false) {
        barcodeImg.src = '/api/public/receipt/barcode.svg?t=' + encodeURIComponent(token);
        $('#barcodeCap').textContent = `INV-${r.no}`;
        $('#barcodeBox').style.display = 'grid';
      }
      const waShare = $('#waShareReceiptBtn');
      if (waShare) {
        if (tpl.showWhatsapp === false) {
          waShare.style.display = 'none';
        } else {
          const shareText = `إيصال رقمي #${r.no} من ${d.businessName || 'دكان'}\nالإجمالي: ${fmt(r.total)} ${cur}\n${window.location.href}`;
          waShare.href = 'https://wa.me/?text=' + encodeURIComponent(shareText);
        }
      }

      if (d.rating && d.rating.stars) {
        paintStars(Number(d.rating.stars));
        $('#rateComment').value = d.rating.comment || '';
        $('#submitRateBtn').textContent = 'تحديث التقييم';
        showRateMsg(`تم تسجيل تقييمك (${d.rating.stars} من 5 نجوم). يمكنك تعديله في أي وقت.`, 'ok');
      }

      $('#statusMsg').style.display = 'none';
      $('#receiptMain').style.display = 'block';
    } catch {
      $('#statusMsg').textContent = 'حدث خطأ أثناء تحميل الإيصال. حاول تحديث الصفحة.';
    }
  }

  boot();
})();
