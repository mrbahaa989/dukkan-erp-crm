/* Dukkan ERP — Durable offline outbox (IndexedDB + localStorage fallback),
   automatic device push/pull sync, live status bar, and 3-tab queue/conflict drawer — Bahaa Adam */
(function () {
  'use strict';

  const tenantKey = (window.DK_TENANT_SLUG || 'default').replace(/[^a-z0-9_-]/gi, '');
  const DB_NAME = `dukkan_sync_${tenantKey}`;
  const LS_CREDS = `dukkan_sync_creds_${tenantKey}`;
  const LS_OUTBOX = `dukkan_sync_outbox_${tenantKey}`;
  const LS_CATALOG = `dukkan_sync_catalog_${tenantKey}`;
  const LS_BRANCH = `dukkan_sync_branch_${tenantKey}`;
  const BASE = window.DK_TENANT_BASE || (window.DK_TENANT_SLUG ? `/t/${window.DK_TENANT_SLUG}` : '');

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 2 });
  const sdt = (iso) => {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'short', timeStyle: 'short' }); } catch { return String(iso); }
  };

  function uuidv4() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    const b = new Uint8Array(16);
    window.crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  function safeJsonParse(raw, fallback) {
    try { return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
  }

  // ---- IndexedDB tiny wrapper (falls back cleanly to localStorage) ----
  let idbPromise = null;
  function openIdb() {
    if (idbPromise) return idbPromise;
    if (!('indexedDB' in window)) { idbPromise = Promise.resolve(null); return idbPromise; }
    idbPromise = new Promise((resolve) => {
      try {
        const req = window.indexedDB.open(DB_NAME, 2);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
          if (!db.objectStoreNames.contains('catalog')) db.createObjectStore('catalog', { keyPath: 'id' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return idbPromise;
  }

  async function idbGetAllOutbox() {
    const db = await openIdb();
    if (!db) return safeJsonParse(localStorage.getItem(LS_OUTBOX), []);
    return new Promise((resolve) => {
      const tx = db.transaction('outbox', 'readonly');
      const req = tx.objectStore('outbox').getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? req.result : [];
        list.sort((a, b) => (a.sequence || 0) - (b.sequence || 0));
        resolve(list);
      };
      req.onerror = () => resolve(safeJsonParse(localStorage.getItem(LS_OUTBOX), []));
    });
  }

  async function idbPutOutbox(item) {
    const db = await openIdb();
    if (!db) {
      const list = safeJsonParse(localStorage.getItem(LS_OUTBOX), []);
      const idx = list.findIndex((x) => x.id === item.id);
      if (idx >= 0) list[idx] = item; else list.push(item);
      localStorage.setItem(LS_OUTBOX, JSON.stringify(list));
      return;
    }
    return new Promise((resolve) => {
      const tx = db.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  async function idbDeleteOutbox(id) {
    const db = await openIdb();
    if (!db) {
      const list = safeJsonParse(localStorage.getItem(LS_OUTBOX), []).filter((x) => x.id !== id);
      localStorage.setItem(LS_OUTBOX, JSON.stringify(list));
      return;
    }
    return new Promise((resolve) => {
      const tx = db.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  function loadCreds() {
    return safeJsonParse(localStorage.getItem(LS_CREDS), {
      deviceId: '',
      token: '',
      label: '',
      role: '',
      warehouseId: '',
      lastCursor: 0,
      sequence: 0,
    });
  }

  function saveCreds(c) {
    localStorage.setItem(LS_CREDS, JSON.stringify(c));
  }

  // ---- Reactive Sync State ----
  const state = {
    online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
    syncing: false,
    creds: loadCreds(),
    outbox: [],
    serverQueue: { pending: [], conflicts: [], recent: [], cursor: 0 },
    lastSyncAt: null,
    lastError: '',
    retryDelayMs: 0,
    nextRetryAt: 0,
    drawerOpen: false,
    activeTab: 'pending',
  };

  const listeners = new Set();
  function notify() {
    renderBar();
    if (state.drawerOpen) renderDrawer();
    for (const fn of listeners) { try { fn(getState()); } catch { /* ignore */ } }
  }

  function getState() {
    return {
      online: state.online,
      syncing: state.syncing,
      paired: Boolean(state.creds?.token && state.creds?.deviceId),
      device: state.creds?.deviceId ? {
        id: state.creds.deviceId,
        label: state.creds.label,
        role: state.creds.role,
        warehouseId: state.creds.warehouseId || '',
        lastCursor: state.creds.lastCursor || 0,
      } : null,
      outboxCount: state.outbox.length,
      pendingCount: state.outbox.length + (state.serverQueue.pending || []).length,
      conflictCount: (state.serverQueue.conflicts || []).length,
      lastSyncAt: state.lastSyncAt,
      lastError: state.lastError,
    };
  }

  function authHeaders() {
    const h = { 'content-type': 'application/json' };
    if (state.creds?.token) h['x-sync-device-token'] = state.creds.token;
    return h;
  }

  // A paired rep phone identifies itself when the batch holds only rep events.
  function withRepToken(headers, body) {
    let token = '';
    try { token = localStorage.getItem('dukkan_rep_device_token') || ''; } catch { /* storage blocked */ }
    const events = body?.events;
    if (!token || !events?.length || !events.every((e) => String(e.entity || '').startsWith('rep-'))) return headers;
    return { ...headers, 'x-rep-device-token': token };
  }

  async function apiSync(path, opts = {}) {
    const res = await fetch(`${BASE}${path}`, {
      method: opts.method || 'GET',
      headers: withRepToken(opts.headers || (opts.body !== undefined ? authHeaders() : (state.creds?.token ? { 'x-sync-device-token': state.creds.token } : {})), opts.body),
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
    return data;
  }

  async function refreshOutbox() {
    state.outbox = await idbGetAllOutbox();
    notify();
  }

  async function enqueue({ entity, operation = 'create', entityId, payload = {} }) {
    const c = state.creds;
    if (!c.deviceId) {
      c.deviceId = `pos-${uuidv4().slice(0, 12)}`;
    }
    c.sequence = (Number(c.sequence) || 0) + 1;
    saveCreds(c);
    const ev = {
      id: uuidv4(),
      deviceId: c.deviceId,
      sequence: c.sequence,
      entity,
      operation,
      entityId: String(entityId || uuidv4()).slice(0, 100),
      payload: c.warehouseId && !payload.warehouseId ? { ...payload, warehouseId: c.warehouseId } : payload,
      createdAt: new Date().toISOString(),
      _attempts: 0,
    };
    await idbPutOutbox(ev);
    state.outbox.push(ev);
    notify();
    if (state.online) {
      setTimeout(() => flush().catch(() => {}), 50);
    }
    return ev;
  }

  async function fetchServerQueue() {
    if (!state.online) return;
    if (!state.creds?.token && !(window.DK && window.DK.session)) return;
    try {
      const q = await apiSync('/api/sync/queue?limit=40');
      state.serverQueue = {
        pending: Array.isArray(q.pending) ? q.pending : [],
        conflicts: Array.isArray(q.conflicts) ? q.conflicts : [],
        recent: Array.isArray(q.recent) ? q.recent : [],
        cursor: Number(q.cursor) || 0,
      };
      notify();
    } catch { /* ignore when signed out */ }
  }

  async function flush({ force = false } = {}) {
    if (state.syncing || !state.online) return { ok: false, skipped: true };
    if (!force && state.nextRetryAt && Date.now() < state.nextRetryAt) return { ok: false, backoff: true };
    if (!state.outbox.length && !state.creds?.token) {
      await fetchServerQueue();
      return { ok: true, pushed: 0, pulled: 0 };
    }
    state.syncing = true;
    state.lastError = '';
    notify();

    let pushed = 0;
    let pulled = 0;
    try {
      if (state.outbox.length > 0) {
        const batch = state.outbox.slice(0, 50).map(({ _attempts, _lastError, ...ev }) => ev);
        const deviceId = state.creds.deviceId || batch[0].deviceId;
        const res = await apiSync('/api/sync/push', {
          method: 'POST',
          body: { deviceId, events: batch },
        });
        const accepted = Array.isArray(res.accepted) ? res.accepted : [];
        for (const a of accepted) {
          await idbDeleteOutbox(a.id);
          pushed += 1;
        }
        state.outbox = await idbGetAllOutbox();
        if (res.cursor != null) {
          state.creds.lastCursor = Math.max(Number(state.creds.lastCursor) || 0, Number(res.cursor) || 0);
          saveCreds(state.creds);
        }
      }
      if (state.creds?.token) {
        const pullRes = await apiSync(`/api/sync/pull?after=${Number(state.creds.lastCursor) || 0}&limit=100`);
        pulled = Array.isArray(pullRes.events) ? pullRes.events.length : 0;
        if (pullRes.nextCursor != null) {
          state.creds.lastCursor = Math.max(Number(state.creds.lastCursor) || 0, Number(pullRes.nextCursor) || 0);
          saveCreds(state.creds);
        }
      }
      state.lastSyncAt = new Date().toISOString();
      state.retryDelayMs = 0;
      state.nextRetryAt = 0;
      await fetchServerQueue();
      return { ok: true, pushed, pulled };
    } catch (err) {
      state.lastError = err.message || 'تعذر المزامنة حاليًا';
      state.retryDelayMs = Math.min(5 * 60_000, Math.max(5_000, (state.retryDelayMs || 2_500) * 2));
      state.nextRetryAt = Date.now() + state.retryDelayMs;
      return { ok: false, error: state.lastError };
    } finally {
      state.syncing = false;
      notify();
    }
  }

  async function claimPairingCode({ code, label = '' }) {
    const deviceId = state.creds.deviceId || `pos-${uuidv4().slice(0, 12)}`;
    const res = await fetch(`${BASE}/api/sync/pair/claim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: String(code || '').replace(/\D/g, ''), deviceId, label }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || 'تعذر إقران الجهاز.');
    state.creds = {
      deviceId: data.device.id,
      token: data.token,
      label: data.device.label,
      role: data.device.role,
      warehouseId: data.device.warehouseId || '',
      lastCursor: data.device.lastCursor || 0,
      sequence: Number(state.creds.sequence) || 0,
    };
    saveCreds(state.creds);
    notify();
    await flush({ force: true });
    return data;
  }

  function unpairLocal() {
    state.creds = { deviceId: '', token: '', label: '', role: '', warehouseId: '', lastCursor: 0, sequence: 0 };
    saveCreds(state.creds);
    notify();
  }

  async function resolveConflict(eventId, resolution) {
    const api = window.DK?.api;
    if (typeof api === 'function') {
      await api(`/api/sync/conflicts/${encodeURIComponent(eventId)}/resolve`, {
        method: 'POST',
        body: { resolution },
      });
    } else {
      await apiSync(`/api/sync/conflicts/${encodeURIComponent(eventId)}/resolve`, {
        method: 'POST',
        body: { resolution },
      });
    }
    await fetchServerQueue();
  }

  // ---- UI: Single-line Live Sync Status Bar + 3-Tab Queue & Conflict Drawer ----
  let barEl = null;
  let drawerEl = null;

  function ensureStyles() {
    if (document.getElementById('dk-sync-style')) return;
    const style = document.createElement('style');
    style.id = 'dk-sync-style';
    style.textContent = `
      .dk-sync-bar{position:fixed;left:12px;bottom:12px;z-index:85;display:inline-flex;align-items:center;gap:8px;padding:6px 10px;border:1px solid var(--line,#e2e8e6);border-radius:10px;background:var(--surface,#fff);color:var(--ink,#132220);box-shadow:0 6px 20px -12px rgba(0,0,0,.22);font-size:12px;max-width:calc(100vw - 24px)}
      .dk-sync-dot{width:8px;height:8px;border-radius:99px;flex-shrink:0;background:var(--good,#059669)}
      .dk-sync-dot.off{background:var(--bad,#dc2626)}
      .dk-sync-dot.busy{background:var(--warn,#d97706)}
      .dk-sync-drawer-bg{position:fixed;inset:0;z-index:120;background:rgba(15,23,22,.36);display:flex;justify-content:flex-start}
      .dk-sync-drawer{width:min(94vw,430px);height:100%;background:var(--surface,#fff);border-inline-end:1px solid var(--line,#e2e8e6);display:flex;flex-direction:column;padding:16px;gap:12px;overflow:hidden}
      .dk-sync-tabs{display:flex;gap:6px;border-bottom:1px solid var(--line,#e2e8e6);padding-bottom:8px}
      .dk-sync-list{flex:1;overflow:auto;display:grid;gap:8px;align-content:start}
      .dk-sync-item{border:1px solid var(--line,#e2e8e6);border-radius:10px;padding:10px;background:var(--bg,#f4f7f6);display:grid;gap:6px;font-size:12.5px}
      .dk-sync-cmp{display:grid;grid-template-columns:1fr 1fr;gap:6px;background:var(--surface,#fff);border:1px solid var(--line,#e2e8e6);border-radius:8px;padding:8px}
      @media(max-width:900px){.dk-sync-bar{bottom:calc(68px + env(safe-area-inset-bottom));left:8px;max-width:calc(100% - 16px)}}
    `;
    document.head.appendChild(style);
  }

  function renderBar() {
    const st = getState();
    // Keep UI minimal: show bar when paired, offline, syncing, or items/conflicts exist.
    const shouldShow = st.paired || !st.online || st.syncing || st.pendingCount > 0 || st.conflictCount > 0;
    if (!shouldShow) {
      if (barEl) { barEl.remove(); barEl = null; }
      return;
    }
    ensureStyles();
    if (!barEl) {
      barEl = document.createElement('div');
      barEl.className = 'dk-sync-bar';
      barEl.setAttribute('role', 'status');
      barEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(barEl);
    }
    const dotCls = !st.online ? 'off' : (st.syncing || st.pendingCount > 0) ? 'busy' : (st.conflictCount > 0 ? 'off' : '');
    const statusTxt = !st.online
      ? 'دون إنترنت'
      : st.syncing
        ? 'جاري المزامنة...'
        : st.conflictCount > 0
          ? `${num(st.conflictCount)} تعارض سعر`
          : st.pendingCount > 0
            ? `${num(st.pendingCount)} معلّق`
            : 'متزامن';

    barEl.innerHTML = `
      <span class="dk-sync-dot ${dotCls}" aria-hidden="true"></span>
      <b style="white-space:nowrap">${esc(statusTxt)}</b>
      ${st.device ? `<span class="muted xs" style="white-space:nowrap">${esc(st.device.label)}</span>` : ''}
      <button class="btn xs" type="button" data-dksync-open>الطابور</button>
      ${st.online ? `<button class="btn xs primary" type="button" data-dksync-now ${st.syncing ? 'disabled' : ''}>مزامنة</button>` : ''}
    `;
    const openBtn = barEl.querySelector('[data-dksync-open]');
    if (openBtn) openBtn.onclick = () => openDrawer(st.conflictCount > 0 ? 'conflicts' : 'pending');
    const nowBtn = barEl.querySelector('[data-dksync-now]');
    if (nowBtn) nowBtn.onclick = () => flush({ force: true }).then((r) => {
      if (window.DK?.toast) {
        window.DK.toast(r.ok ? `تمت المزامنة (${num(r.pushed || 0)} مرفوع · ${num(r.pulled || 0)} مسحوب)` : (r.error || 'تعذرت المزامنة'));
      }
    });
  }

  function renderDrawer() {
    if (!state.drawerOpen) {
      if (drawerEl) { drawerEl.remove(); drawerEl = null; }
      return;
    }
    ensureStyles();
    if (!drawerEl) {
      drawerEl = document.createElement('div');
      drawerEl.className = 'dk-sync-drawer-bg';
      drawerEl.onclick = (e) => { if (e.target === drawerEl) closeDrawer(); };
      document.body.appendChild(drawerEl);
    }
    const localPending = state.outbox;
    const srvPending = state.serverQueue.pending || [];
    const conflicts = state.serverQueue.conflicts || [];
    const recent = state.serverQueue.recent || [];
    const isOwner = Boolean(window.DK?.owner?.());
    const tab = state.activeTab;

    let bodyHtml = '';
    if (tab === 'pending') {
      if (!localPending.length && !srvPending.length) {
        bodyHtml = '<p class="small muted" style="margin:12px 0">لا توجد عمليات معلّقة حاليًا.</p>';
      } else {
        bodyHtml = [
          ...localPending.map((ev) => `<div class="dk-sync-item">
            <div class="row"><b>محلي: ${esc(ev.entity)}</b><span class="spacer"></span><span class="pill warn">بانتظار الرفع</span></div>
            <div class="xs muted mono">${esc(ev.entityId)} · ${sdt(ev.createdAt)}</div>
          </div>`),
          ...srvPending.map((ev) => `<div class="dk-sync-item">
            <div class="row"><b>خادم: ${esc(ev.entity)}</b><span class="spacer"></span><span class="pill warn">مراجعة</span></div>
            <div class="xs muted">${esc(ev.applyReason || '—')}</div>
            <div class="xs muted mono">${esc(ev.deviceId)} · ${sdt(ev.receivedAt)}</div>
          </div>`),
        ].join('');
      }
    } else if (tab === 'conflicts') {
      if (!conflicts.length) {
        bodyHtml = '<p class="small muted" style="margin:12px 0">لا توجد تعارضات أسعار بانتظار المراجعة.</p>';
      } else {
        bodyHtml = conflicts.map((ev) => {
          const c = ev.conflict || {};
          return `<div class="dk-sync-item">
            <div class="row"><b>${esc(c.productName || ev.entityId)}</b><span class="spacer"></span><span class="pill bad">تعارض سعر</span></div>
            <div class="dk-sync-cmp">
              <div><div class="xs muted">على الخادم</div><b class="mono">${num(c.serverPrice)} ج.م</b>${c.serverCost !== undefined ? `<div class="xs muted mono">تكلفة: ${num(c.serverCost)}</div>` : ''}</div>
              <div><div class="xs muted">الوارد من الجهاز</div><b class="mono" style="color:var(--accent-strong,#047857)">${num(c.incomingPrice)} ج.م</b>${c.incomingCost !== undefined ? `<div class="xs muted mono">تكلفة: ${num(c.incomingCost)}</div>` : ''}</div>
            </div>
            <div class="xs muted">الجهاز: <span class="mono">${esc(ev.deviceId)}</span> · ${sdt(ev.receivedAt)}</div>
            ${isOwner ? `<div class="row" style="gap:6px">
              <button class="btn xs primary" type="button" data-c-id="${esc(ev.id)}" data-c-res="accept_incoming">اعتماد سعر الجهاز</button>
              <button class="btn xs" type="button" data-c-id="${esc(ev.id)}" data-c-res="keep_server">الإبقاء على سعر الخادم</button>
            </div>` : '<div class="xs muted">بانتظار قرار المالك.</div>'}
          </div>`;
        }).join('');
      }
    } else {
      if (!recent.length) {
        bodyHtml = '<p class="small muted" style="margin:12px 0">لا يوجد سجل مزامنة حديث.</p>';
      } else {
        bodyHtml = recent.slice(0, 30).map((ev) => `<div class="dk-sync-item">
          <div class="row"><b>${esc(ev.entity)} (${esc(ev.operation)})</b><span class="spacer"></span><span class="pill ${ev.status === 'applied' ? 'good' : 'off'}">${ev.status === 'applied' ? 'مطبّق' : 'أُبقي على الخادم'}</span></div>
          <div class="xs muted mono">${esc(ev.deviceId)} · #${num(ev.cursor)} · ${sdt(ev.resolvedAt || ev.appliedAt || ev.receivedAt)}</div>
        </div>`).join('');
      }
    }

    drawerEl.innerHTML = `<aside class="dk-sync-drawer" role="dialog" aria-label="درج المزامنة والتعارضات">
      <div class="row" style="align-items:center">
        <h2 style="margin:0;font-size:18px">المزامنة والطابور</h2>
        <span class="spacer"></span>
        <button class="btn xs primary" type="button" id="dkSyncDrawerNow" ${!state.online || state.syncing ? 'disabled' : ''}>مزامنة الآن</button>
        <button class="btn xs" type="button" id="dkSyncDrawerClose">إغلاق</button>
      </div>
      <div class="xs muted" style="display:flex;flex-wrap:wrap;gap:8px">
        <span>الحالة: <b>${state.online ? 'متصل' : 'دون إنترنت'}</b></span>
        ${state.lastSyncAt ? `<span>آخر مزامنة: ${sdt(state.lastSyncAt)}</span>` : ''}
        ${state.lastError ? `<span style="color:var(--bad)">${esc(state.lastError)}</span>` : ''}
      </div>
      <div class="dk-sync-tabs">
        <button class="btn xs ${tab === 'pending' ? 'primary' : ''}" type="button" data-sync-tab="pending">قيد الانتظار (${num(localPending.length + srvPending.length)})</button>
        <button class="btn xs ${tab === 'conflicts' ? 'primary' : ''}" type="button" data-sync-tab="conflicts">تعارضات الأسعار (${num(conflicts.length)})</button>
        <button class="btn xs ${tab === 'recent' ? 'primary' : ''}" type="button" data-sync-tab="recent">السجل</button>
      </div>
      <div class="dk-sync-list">${bodyHtml}</div>
    </aside>`;

    drawerEl.querySelector('#dkSyncDrawerClose').onclick = closeDrawer;
    drawerEl.querySelector('#dkSyncDrawerNow').onclick = () => flush({ force: true });
    drawerEl.querySelectorAll('[data-sync-tab]').forEach((b) => {
      b.onclick = () => { state.activeTab = b.dataset.syncTab; renderDrawer(); };
    });
    drawerEl.querySelectorAll('[data-c-id]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try {
          await resolveConflict(b.dataset.cId, b.dataset.cRes);
          if (window.DK?.toast) window.DK.toast(b.dataset.cRes === 'accept_incoming' ? 'تم اعتماد السعر الجديد ✓' : 'تم الإبقاء على سعر الخادم ✓');
        } catch (err) {
          b.disabled = false;
          if (window.DK?.toast) window.DK.toast(err.message || 'تعذر تنفيذ القرار');
        }
      };
    });
  }

  function openDrawer(tab = 'pending') {
    state.activeTab = tab;
    state.drawerOpen = true;
    renderDrawer();
    fetchServerQueue();
  }

  function closeDrawer() {
    state.drawerOpen = false;
    renderDrawer();
  }

  function openClaimDialog(prefillCode = '') {
    if (!window.DK?.dialog) return;
    const d = window.DK.dialog(`<form id="dkPairClaimForm" class="stack" style="gap:10px">
      <h2 style="margin:0">إقران هذا الجهاز بالكاشير</h2>
      <p class="small muted" style="margin:0">أدخل كود الإقران المكون من 6 أرقام الظاهر لدى المالك في صفحة المزامنة.</p>
      <label class="field">كود الإقران (6 أرقام)<input name="code" class="ltr mono" required pattern="\\d{6}" maxlength="6" inputmode="numeric" value="${esc(prefillCode)}" placeholder="123456" style="font-size:20px;text-align:center;letter-spacing:0.25em"></label>
      <label class="field">اسم هذا الجهاز (اختياري)<input name="label" maxlength="80" placeholder="مثال: تابلت كاشير 2"></label>
      <div class="err small" id="dkPairErr"></div>
      <div class="row">
        <button class="btn primary" type="submit">تفعيل الإقران الآن</button>
        <span class="spacer"></span>
        <button class="btn" type="button" data-close>إلغاء</button>
      </div>
    </form>`);
    d.querySelector('#dkPairClaimForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.currentTarget;
      const errEl = d.querySelector('#dkPairErr');
      errEl.textContent = '';
      try {
        await claimPairingCode({ code: f.code.value, label: f.label.value });
        d.close();
        if (window.DK?.toast) window.DK.toast('تم إقران الجهاز وتفعيل المزامنة بنجاح ✓');
      } catch (err) {
        errEl.textContent = err.message || 'تعذر الإقران.';
      }
    };
  }

  window.addEventListener('online', () => {
    state.online = true;
    notify();
    flush({ force: true }).catch(() => {});
  });
  window.addEventListener('offline', () => {
    state.online = false;
    notify();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.online) flush().catch(() => {});
  });

  setInterval(() => {
    if (state.online && (state.outbox.length > 0 || state.creds?.token)) {
      flush().catch(() => {});
    }
  }, 60_000);

  function getSelectedWarehouseId() {
    try { return localStorage.getItem(LS_BRANCH) || state.creds?.warehouseId || ''; } catch { return state.creds?.warehouseId || ''; }
  }

  function setSelectedWarehouseId(id) {
    try {
      const cleanId = String(id || '').trim().slice(0, 80);
      if (cleanId) localStorage.setItem(LS_BRANCH, cleanId);
      else localStorage.removeItem(LS_BRANCH);
    } catch { /* ignore */ }
  }

  async function saveCatalog(items) {
    if (!Array.isArray(items)) return 0;
    const lite = items.filter((p) => p && p.id).map((p) => ({
      id: p.id, name: p.name || '', sku: p.sku || '', barcode: p.barcode || '',
      price: Number(p.price) || 0, unit: p.unit || '', category: p.category || '',
      stock: Number(p.stock) || 0, stocks: p.stocks && typeof p.stocks === 'object' ? p.stocks : null,
      minStock: Number(p.minStock) || 0, low: Boolean(p.low), fav: Boolean(p.fav),
      sold30: Number(p.sold30) || 0, clearanceActive: Boolean(p.clearanceActive),
      clearancePercent: Number(p.clearancePercent) || 0, originalPrice: p.originalPrice ?? null,
      imageUrl: p.imageUrl || '', active: p.active !== false,
    }));
    const db = await openIdb();
    if (!db) {
      try { localStorage.setItem(LS_CATALOG, JSON.stringify(lite)); } catch { /* ignore */ }
      return lite.length;
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction('catalog', 'readwrite');
        const store = tx.objectStore('catalog');
        store.clear();
        for (const row of lite) store.put(row);
        tx.oncomplete = () => resolve(lite.length);
        tx.onerror = () => resolve(0);
      } catch {
        resolve(0);
      }
    });
  }

  async function loadCatalog() {
    const db = await openIdb();
    if (!db) return safeJsonParse(localStorage.getItem(LS_CATALOG), []);
    return new Promise((resolve) => {
      try {
        const tx = db.transaction('catalog', 'readonly');
        const req = tx.objectStore('catalog').getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) && req.result.length ? req.result : safeJsonParse(localStorage.getItem(LS_CATALOG), []));
        req.onerror = () => resolve(safeJsonParse(localStorage.getItem(LS_CATALOG), []));
      } catch {
        resolve(safeJsonParse(localStorage.getItem(LS_CATALOG), []));
      }
    });
  }

  async function enqueueSaleOffline({ clientId, body, total, itemsSummary, warehouseId }) {
    const whId = String(warehouseId || getSelectedWarehouseId() || '').trim();
    const payload = {
      ...(body || {}),
      ...(whId ? { warehouseId: whId } : {}),
      _localTotal: Number(total) || 0,
      _itemsSummary: itemsSummary || '',
    };
    return enqueue({
      entity: 'sale',
      operation: 'create',
      entityId: clientId || uuidv4(),
      payload,
    });
  }

  window.DKSync = {
    enqueue,
    enqueueSaleOffline,
    saveCatalog,
    loadCatalog,
    getSelectedWarehouseId,
    setSelectedWarehouseId,
    flush,
    fetchServerQueue,
    claimPairingCode,
    unpairLocal,
    resolveConflict,
    getState,
    openDrawer,
    closeDrawer,
    openClaimDialog,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };

  refreshOutbox().then(() => {
    if (state.online && state.creds?.token) flush().catch(() => {});
    const qs = new URLSearchParams(window.location.search);
    const pairCode = qs.get('pair');
    if (pairCode && /^\d{6}$/.test(pairCode)) {
      setTimeout(() => openClaimDialog(pairCode), 350);
    }
  });
})();
