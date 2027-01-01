/* Dukkan ERP Cloud — Self-serve SaaS tenant signup client script */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function showMsg(el, text, kind) {
    if (!el) return;
    el.textContent = text;
    el.className = 'msg-inline show ' + (kind || '');
  }

  function suggestSlug(name) {
    return String(name || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);
  }

  async function loadPlans() {
    const box = $('#plansList');
    if (!box) return;
    const qs = new URLSearchParams(window.location.search);
    const chosenPlan = String(qs.get('plan') || '').toLowerCase();
    const chosenCycle = qs.get('cycle') === 'yearly' ? 'yearly' : 'monthly';
    try {
      const res = await fetch('/api/saas/plans');
      const data = await res.json();
      const plans = Array.isArray(data.plans) ? data.plans : [];
      box.innerHTML = `<div class="card" style="display:grid;gap:10px">
        <h2 style="margin:0;font-size:17px">الباقات المتاحة بعد التجربة المجانية</h2>
        ${chosenPlan && chosenPlan !== 'trial' ? `<p class="small" style="margin:0;color:var(--accent-strong, #047857)">تم اختيار باقة <b>${esc(chosenPlan)}</b> (${chosenCycle === 'yearly' ? 'سنوي' : 'شهري'}) للترقية بعد انتهاء التجربة المجانية (14 يومًا).</p>` : ''}
        ${plans.map((p) => {
          const isPicked = chosenPlan ? p.id === chosenPlan : Boolean(p.popular);
          const price = chosenCycle === 'yearly' ? p.yearlyPrice : p.monthlyPrice;
          const unit = chosenCycle === 'yearly' ? 'ج.م/سنة' : 'ج.م/شهر';
          return `
          <div style="border:1px solid ${isPicked ? 'var(--accent)' : 'var(--line)'};border-radius:12px;padding:12px;background:${isPicked ? 'var(--accent-soft, #ecfdf5)' : 'transparent'}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <strong>${esc(p.nameAr)}${chosenPlan && p.id === chosenPlan ? ' · مختارة' : ''}</strong>
              <span class="mono" style="font-weight:700;color:var(--accent-strong, #047857)">${price ? `${Number(price).toLocaleString('en-US')} ${unit}` : 'مجاني'}</span>
            </div>
            <ul style="margin:8px 0 0;padding-inline-start:18px;font-size:13px;color:var(--muted);line-height:1.7">
              ${(p.highlights || []).map((h) => `<li>${esc(h)}</li>`).join('')}
            </ul>
          </div>
        `;
        }).join('')}
      </div>`;
    } catch {
      box.innerHTML = '';
    }
  }

  let slugTimer = null;
  let slugValid = false;

  const nameIn = $('#businessName');
  const slugIn = $('#slug');
  const slugPreview = $('#slugPreview');
  const slugStatus = $('#slugStatus');
  const form = $('#signupForm');
  const formMsg = $('#formMsg');
  const submitBtn = $('#submitBtn');
  let slugEditedManually = false;

  async function checkSlug() {
    const raw = (slugIn.value || '').trim().toLowerCase();
    slugPreview.textContent = `/t/${raw || 'your-shop'}/`;
    if (!raw) {
      slugValid = false;
      slugStatus.style.color = 'var(--muted)';
      slugStatus.textContent = 'اكتب رابطًا إنجليزيًا قصيرًا لمتجرك.';
      return;
    }
    try {
      const res = await fetch('/api/saas/check-slug?slug=' + encodeURIComponent(raw));
      const d = await res.json();
      slugValid = Boolean(d.available);
      slugStatus.style.color = d.available ? 'var(--accent-strong, #047857)' : '#b42318';
      slugStatus.textContent = d.available ? `متاح ✓ — رابط متجرك: /t/${d.slug}/` : (d.error || 'هذا الرابط غير متاح.');
    } catch {
      slugStatus.style.color = 'var(--muted)';
      slugStatus.textContent = 'تعذر التحقق من الرابط الآن.';
    }
  }

  nameIn.addEventListener('input', () => {
    if (slugEditedManually) return;
    const s = suggestSlug(nameIn.value);
    if (s.length >= 3) {
      slugIn.value = s;
      clearTimeout(slugTimer);
      slugTimer = setTimeout(checkSlug, 250);
    }
  });

  slugIn.addEventListener('input', () => {
    slugEditedManually = true;
    slugIn.value = slugIn.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
    clearTimeout(slugTimer);
    slugTimer = setTimeout(checkSlug, 250);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    formMsg.className = 'msg-inline';
    const payload = {
      businessName: nameIn.value.trim(),
      slug: slugIn.value.trim().toLowerCase(),
      businessType: $('#businessType').value,
      email: $('#email').value.trim(),
      phone: $('#phone').value.trim(),
      password: $('#password').value,
      demoProfile: $('#demoProfile').value,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
    };
    if (payload.businessName.length < 2) {
      showMsg(formMsg, 'اكتب اسم المتجر (حرفين على الأقل).', 'err');
      return;
    }
    if (!payload.slug || slugValid === false) {
      await checkSlug();
      if (!slugValid) {
        showMsg(formMsg, 'اختر رابط متجر متاحًا وصالحًا أولاً.', 'err');
        return;
      }
    }
    if (payload.password.length < 8) {
      showMsg(formMsg, 'كلمة السر يجب أن تكون 8 أحرف على الأقل.', 'err');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'جاري إنشاء مساحة متجرك...';
    try {
      const res = await fetch('/api/saas/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showMsg(formMsg, data.error || 'تعذر إنشاء المتجر، حاول مرة أخرى.', 'err');
        submitBtn.disabled = false;
        submitBtn.textContent = 'إنشاء متجري وبدء التجربة المجانية';
        return;
      }
      showMsg(formMsg, 'تم إنشاء متجرك بنجاح! جاري تحويلك...', 'ok');
      window.location.assign(data.workspaceUrl || `/t/${payload.slug}/`);
    } catch {
      showMsg(formMsg, 'تعذر الاتصال بالخادم، تأكد من الاتصال وحاول مجددًا.', 'err');
      submitBtn.disabled = false;
      submitBtn.textContent = 'إنشاء متجري وبدء التجربة المجانية';
    }
  });

  loadPlans();
})();
