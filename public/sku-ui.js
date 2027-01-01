/* Dukkan ERP — Mandatory Unique SKU/PLU UI helpers & HQ notice banner */
(function () {
  'use strict';
  const { api, $, esc, num, toast } = DK;

  function wireSkuField(dialogEl, { productId = null, isNew = false } = {}) {
    const input = $('input[name="sku"]', dialogEl);
    const genBtn = $('#sku-gen-btn', dialogEl);
    const hint = $('#sku-hint', dialogEl);
    if (!input) return;

    let timer = null;
    const check = async () => {
      const val = input.value.trim();
      if (!val) {
        if (hint) { hint.className = 'xs muted'; hint.textContent = 'مطلوب وفريد لكل منتج (يُستخدم أيضًا لكود الميزان PLU).'; }
        return;
      }
      try {
        const q = new URLSearchParams({ sku: val, ...(productId ? { excludeId: productId } : {}) });
        const r = await api('/api/products/check-sku?' + q.toString());
        if (!hint) return;
        if (r.available) {
          hint.className = 'xs status-txt good';
          hint.textContent = `الكود "${r.sku}" متاح وغير مكرر.`;
        } else if (r.conflictName) {
          hint.className = 'xs status-txt bad';
          hint.textContent = `مكرر: مستخدم بالفعل للمنتج "${r.conflictName}".`;
        }
      } catch { /* ignore transient offline check */ }
    };

    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(check, 220);
    });

    if (genBtn) {
      genBtn.onclick = async () => {
        try {
          const r = await api('/api/products/next-sku');
          if (r.sku) {
            input.value = r.sku;
            input.focus();
            await check();
          }
        } catch (err) {
          toast(err.message || 'تعذر توليد كود تلقائي');
        }
      };
    }

    if (isNew && !input.value.trim() && genBtn) {
      // Pre-fill a unique numeric code silently on new products for instant speed.
      api('/api/products/next-sku').then((r) => {
        if (r.sku && !input.value.trim()) {
          input.value = r.sku;
          if (hint) {
            hint.className = 'xs status-txt good';
            hint.textContent = `تم اقتراح الكود الفريد "${r.sku}" (يمكنك تغييره).`;
          }
        }
      }).catch(() => {});
    }
  }

  async function autoAssignMissing(onDone) {
    try {
      const r = await api('/api/products/auto-assign-skus', { method: 'POST', body: {} });
      toast(r.updated ? `تم إنشاء أكواد فريدة لـ ${num(r.updated)} منتج.` : 'كل المنتجات لها أكواد بالفعل.');
      if (typeof onDone === 'function') onDone();
    } catch (err) {
      toast(err.message);
    }
  }

  async function checkHqNotices() {
    try {
      const st = await api('/api/hq-status');
      const existing = document.getElementById('hq-notice-bar');
      if (existing) existing.remove();
      const access = st?.access;
      const notices = Array.isArray(st?.broadcasts) ? st.broadcasts : [];
      if ((!access || access.mode === 'ok') && !notices.length) return;
      const bar = document.createElement('div');
      bar.id = 'hq-notice-bar';
      const isCrit = access && (access.mode === 'suspended' || access.mode === 'read_only');
      bar.className = `hq-banner ${isCrit ? 'bad' : 'info'}`;
      if (isCrit) {
        bar.textContent = access.reason || 'تم تقييد هذه النسخة مؤقتًا من الإدارة.';
      } else {
        const top = notices[0];
        bar.innerHTML = `<b>${esc(top.title)}:</b> ${esc(top.message)}`;
      }
      const main = document.querySelector('#app .main') || document.body;
      main.prepend(bar);
    } catch { /* ignore when offline or unauthed */ }
  }

  window.DKP = window.DKP || {};
  window.DKP.skuUi = { wireSkuField, autoAssignMissing, checkHqNotices };
  // Check once shortly after login/boot (owner/staff session active)
  setTimeout(() => { if (window.DK?.session?.authed) checkHqNotices(); }, 2200);
})();
