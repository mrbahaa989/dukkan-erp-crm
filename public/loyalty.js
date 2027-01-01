(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);

  const form = $('#loyaltyForm');
  const phoneInput = $('#phoneInput');
  const codeInput = $('#codeInput');
  const lookupBtn = $('#lookupBtn');
  const msgEl = $('#loyaltyMsg');
  const cardArea = $('#cardArea');
  const historyList = $('#historyList');
  const disabledHint = $('#disabledHint');

  const fmtNum = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const fmtDate = (iso) => {
    try {
      return new Intl.DateTimeFormat('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
    } catch {
      return String(iso || '').slice(0, 10);
    }
  };

  function showMsg(text, kind = 'err') {
    if (!msgEl) return;
    msgEl.textContent = text;
    msgEl.className = `msg-inline show ${kind}`;
    msgEl.style.display = 'block';
  }

  function clearMsg() {
    if (!msgEl) return;
    msgEl.textContent = '';
    msgEl.style.display = 'none';
  }

  function safeColor(hex) {
    return /^#[0-9a-fA-F]{6}$/.test(String(hex || '')) ? hex : '#059669';
  }

  function renderCard(payload) {
    const { businessName, brandColor, currency, loyaltyEnabled, card } = payload;
    const color = safeColor(brandColor);

    if ($('#navBrand')) $('#navBrand').textContent = businessName || 'نقاط الولاء';
    if ($('#bizName')) $('#bizName').textContent = businessName || 'دكان';
    if ($('#navLogo') && businessName) $('#navLogo').textContent = businessName.trim().slice(0, 1) || 'د';
    if ($('#loyaltyCardBox')) {
      $('#loyaltyCardBox').style.background = `linear-gradient(135deg, ${color}, #047857)`;
    }

    $('#memberName').textContent = card.displayName || 'عميلنا العزيز';
    $('#memberCode').textContent = card.code || '—';
    const qrEl = $('#memberQr');
    if (qrEl && card.code) {
      qrEl.src = `/api/public/qr.svg?data=${encodeURIComponent(card.code)}&size=144&color=%23065f46`;
      qrEl.style.display = 'block';
    } else if (qrEl) {
      qrEl.style.display = 'none';
    }
    $('#tierBadge').textContent = `الفئة: ${card.tier || 'برونزي'}`;
    $('#pointsCount').textContent = fmtNum(card.points);
    $('#pointsValue').textContent = `${fmtNum(card.pointsValue)} ${currency || 'جنيه'}`;
    $('#visitsCount').textContent = fmtNum(card.visits);

    const pct = Math.max(0, Math.min(100, Number(card.progress) || 0));
    $('#progressPct').textContent = `${pct}%`;
    $('#progressFill').style.width = `${pct}%`;
    $('#progressLabel').textContent =
      card.tier === 'ذهبي' ? 'وصلت لأعلى فئة عضوية!' : `التقدم نحو الفئة التالية (${fmtNum(card.nextGoal)} ${currency || 'جنيه'})`;

    if (disabledHint) {
      disabledHint.style.display = loyaltyEnabled === false ? 'block' : 'none';
    }

    const items = Array.isArray(card.recent) ? card.recent : [];
    if (!items.length) {
      const empty = document.createElement('p');
      empty.style.cssText = 'margin:0;color:var(--muted);font-size:13.5px';
      empty.textContent = 'لا توجد حركات نقاط مسجلة حتى الآن.';
      historyList.replaceChildren(empty);
    } else {
      historyList.replaceChildren(
        ...items.map((h) => {
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--bg)';

          const left = document.createElement('div');
          const title = document.createElement('div');
          title.style.cssText = 'font-weight:600;font-size:13.5px';
          if (h.refunded) title.textContent = 'عملية مرتجعة';
          else if (h.pointsRedeemed > 0 && h.pointsEarned > 0) title.textContent = 'كسب واستبدال نقاط';
          else if (h.pointsRedeemed > 0) title.textContent = 'استبدال نقاط';
          else title.textContent = 'كسب نقاط من مشتريات';

          const dateEl = document.createElement('div');
          dateEl.style.cssText = 'font-size:12px;color:var(--muted)';
          dateEl.textContent = fmtDate(h.at);
          left.append(title, dateEl);

          const right = document.createElement('div');
          right.className = 'num';
          right.style.cssText = 'font-weight:700;font-size:13.5px;white-space:nowrap';
          if (h.pointsRedeemed > 0 && !h.pointsEarned) {
            right.style.color = '#b91c1c';
            right.textContent = `−${fmtNum(h.pointsRedeemed)} نقطة`;
          } else if (h.pointsEarned > 0 && h.pointsRedeemed > 0) {
            right.style.color = '#047857';
            right.textContent = `+${fmtNum(h.pointsEarned)} / −${fmtNum(h.pointsRedeemed)}`;
          } else if (h.pointsEarned > 0) {
            right.style.color = '#047857';
            right.textContent = `+${fmtNum(h.pointsEarned)} نقطة`;
          } else {
            right.style.color = 'var(--muted)';
            right.textContent = '0 نقطة';
          }

          row.append(left, right);
          return row;
        })
      );
    }

    cardArea.style.display = 'block';
    cardArea.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  try {
    const qs = new URLSearchParams(window.location.search);
    if (qs.get('code') && codeInput) codeInput.value = qs.get('code').trim().toUpperCase();
  } catch { /* ignore */ }

  if (form) {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      clearMsg();
      const phone = (phoneInput?.value || '').trim();
      const code = (codeInput?.value || '').trim().toUpperCase();
      const digits = phone.replace(/\D/g, '');
      if (digits.length < 8) {
        showMsg('يرجى إدخال رقم هاتف صحيح (8 أرقام على الأقل).', 'err');
        phoneInput?.focus();
        return;
      }
      if (code.length < 4) {
        showMsg('يرجى إدخال كود بطاقة الولاء للتأكيد (مثال: LY-A1B2C3).', 'err');
        codeInput?.focus();
        return;
      }

      const prev = lookupBtn.textContent;
      lookupBtn.disabled = true;
      lookupBtn.textContent = 'جاري البحث...';

      try {
        const res = await fetch('/api/public/loyalty/lookup', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ phone, code }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) {
          cardArea.style.display = 'none';
          showMsg(data.error || 'تعذر العثور على بطاقة الولاء حاليًا.', 'err');
          return;
        }
        renderCard(data);
      } catch {
        showMsg('تعذر الاتصال بالخادم. يرجى المحاولة مرة أخرى.', 'err');
      } finally {
        lookupBtn.disabled = false;
        lookupBtn.textContent = prev;
      }
    });
  }

  if ($('#copyCodeBtn')) {
    $('#copyCodeBtn').addEventListener('click', async () => {
      const code = ($('#memberCode')?.textContent || '').trim();
      const copyMsg = $('#copyCodeMsg');
      if (!code || code === '—') return;
      try {
        await navigator.clipboard.writeText(code);
        if (copyMsg) {
          copyMsg.textContent = `تم نسخ كود العضوية: ${code}`;
          copyMsg.style.display = 'block';
          setTimeout(() => { copyMsg.style.display = 'none'; }, 2400);
        }
      } catch {
        if (copyMsg) {
          copyMsg.textContent = code;
          copyMsg.style.display = 'block';
        }
      }
    });
  }

  if ($('#printCardBtn')) {
    $('#printCardBtn').addEventListener('click', () => window.print());
  }

  if ($('#resetBtn')) {
    $('#resetBtn').addEventListener('click', () => {
      cardArea.style.display = 'none';
      if (phoneInput) {
        phoneInput.value = '';
        phoneInput.focus();
      }
      if (codeInput) codeInput.value = '';
      clearMsg();
    });
  }
})();
