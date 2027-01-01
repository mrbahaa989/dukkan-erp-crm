/* Runs before the app scripts, only inside the rep APK. The UI is bundled in the APK so it opens with
   no network; API calls go to the shop server, and fail as "offline" when it cannot be reached. */
(function () {
  'use strict';
  const cap = window.Capacitor;
  if (!cap?.isNativePlatform?.()) return;
  const http = cap.Plugins.CapacitorHttp;
  const plugin = cap.Plugins.DukkanNative;
  const localFetch = window.fetch.bind(window);
  const get = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const put = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
  const token = () => get('dukkan_rep_device_token');
  window.DK_SERVER = get('dk_server');

  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  // Before the device token goes over plain HTTP, the server must prove it is the shop that paired this phone.
  const trusted = new Set();
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  async function isMyShop(base) {
    if (/^https:/i.test(base) || trusted.has(base)) return true;
    const id = get('dk_device_id');
    if (!id) return false;
    const enc = new TextEncoder();
    const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
    const res = await http.request({ url: `${base}/api/rep/hello?device=${encodeURIComponent(id)}&nonce=${nonce}`, method: 'GET', connectTimeout: 4000, readTimeout: 8000 }).catch(() => null);
    if (res?.status !== 200) return false;
    const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
    const secret = hex(await crypto.subtle.digest('SHA-256', enc.encode(token())));
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    if (hex(await crypto.subtle.sign('HMAC', key, enc.encode(nonce))) !== data?.proof) return false;
    trusted.add(base);
    return true;
  }

  async function send(base, path, opts) {
    if (token() && path !== '/api/rep/pair/claim' && !(await isMyShop(base))) throw new TypeError('unknown server');
    const headers = {};
    new Headers(opts.headers || {}).forEach((v, k) => { headers[k === 'content-type' ? 'Content-Type' : k] = v; });
    if (path === '/api/rep/pair/claim') delete headers['x-rep-device-token'];
    else if (token()) headers['x-rep-device-token'] = token();
    const res = await http.request({
      url: base + path, method: opts.method || 'GET', headers,
      data: typeof opts.body === 'string' ? opts.body : undefined,
      connectTimeout: 4000, readTimeout: 20000,
    });
    const empty = res.status === 204 || res.status === 304;
    const text = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? {});
    return new Response(empty ? null : text, { status: res.status, headers: res.headers });
  }

  let searching = null;
  function findServer() {
    searching ||= plugin.findServer({ port: 3000 }).then((r) => r.url || '').catch(() => '').finally(() => { searching = null; });
    return searching;
  }
  function useServer(url) { window.DK_SERVER = url; put('dk_server', url); }
  window.DK_REMOTE = get('dk_remote');
  // Plain HTTP is accepted only for Tailscale addresses (100.64.0.0/10, encrypted by the VPN); anything else needs HTTPS.
  function normalizeRemote(raw) {
    const text = String(raw || '').trim();
    if (!text) return '';
    const tailnet = /^(http:\/\/)?100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}(:\d+)?\/?$/i;
    try {
      if (tailnet.test(text)) {
        const u = new URL(/^http:/i.test(text) ? text : `http://${text}`);
        return `http://${u.hostname}:${u.port || 3000}`;
      }
      if (/^http:/i.test(text)) return null;
      return new URL(/^https:/i.test(text) ? text : `https://${text}`).origin;
    } catch { return null; }
  }

  async function request(path, opts) {
    try {
      if (!window.DK_SERVER) throw new TypeError('no server');
      const res = await send(window.DK_SERVER, path, opts);
      // Pairing again from inside the app must refresh the stored identity too.
      if (path === '/api/rep/pair/claim' && res.ok) {
        const out = await res.clone().json().catch(() => ({}));
        if (out.deviceToken) { put('dukkan_rep_device_token', out.deviceToken); put('dk_device_id', out.deviceId); }
      }
      return res;
    } catch (err) {
      trusted.clear(); // the network may have changed: check the server again
      // Away from the hotspot (or back on it) the address changes: try the remote one, then search the LAN.
      // An address is kept only if the server there knows this device.
      if (token()) {
        for (const next of [() => window.DK_REMOTE, findServer]) {
          const found = await next();
          if (!found || found === window.DK_SERVER) continue;
          const check = await send(found, '/api/basics', {}).catch(() => null);
          if (check?.ok) { useServer(found); return send(found, path, opts); }
        }
      }
      throw new TypeError(err?.message || 'offline');
    }
  }

  window.fetch = async (input, opts = {}) => {
    const path = typeof input === 'string' ? input : '';
    if (!/^\/(api|hooks)\//.test(path)) return localFetch(input, opts);
    // A paired phone is the rep's identity: no password login.
    if (path === '/api/session') {
      if (!token()) return json(200, { needsSetup: false, authed: false });
      const res = await request('/api/basics', {}).catch(() => null);
      if (res?.status === 401) return res;
      if (!res && !get('dk_basics')) throw new TypeError('offline');
      if (res?.ok) return json(200, { needsSetup: false, authed: true });
      throw new TypeError('offline');
    }
    return request(path, opts);
  };

  // Images written as /api/... must load from the server.
  new MutationObserver(() => {
    if (!window.DK_SERVER) return;
    document.querySelectorAll('img[src^="/api/"]').forEach((img) => { img.src = window.DK_SERVER + img.getAttribute('src'); });
  }).observe(document.documentElement, { childList: true, subtree: true });

  function showPairing() {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#f4f7f6;color:#132220;display:grid;place-items:center;padding:24px;font-family:Tahoma,sans-serif;text-align:center;overflow:auto';
    const field = 'min-height:48px;border:1px solid #dbe4e1;border-radius:10px;padding:0 10px;font:inherit;text-align:center';
    const button = 'min-height:52px;border:0;border-radius:12px;background:#059669;color:#fff;font:inherit;font-weight:700';
    box.innerHTML = `<form style="display:grid;gap:12px;width:100%;max-width:340px">
      <h2 style="margin:0">تطبيق المندوبات</h2>
      <p style="margin:0">امسح رمز الربط من عند صاحب المحل، واكتب الرقم السري.</p>
      <button type="button" id="scan" style="${button}">مسح رمز الربط</button>
      <input name="code" inputmode="numeric" maxlength="6" placeholder="أو اكتب الكود (6 أرقام)" style="${field}">
      <input name="pin" type="password" inputmode="numeric" maxlength="8" placeholder="الرقم السري PIN" style="${field}">
      <details><summary>الشغل من بره المحل</summary>
      <input name="remote" dir="ltr" placeholder="100.x.x.x" aria-label="عنوان صاحب المحل من بعيد" style="${field}">
      <small>عنوان صاحب المحل من بعيد (من تطبيق NetBird). من غيره المندوب مش هيوصلك من بره.</small></details>
      <button type="submit" style="${button}">ربط</button>
      <div role="alert" style="color:#b91c1c"></div>
    </form>`;
    document.body.appendChild(box);
    const form = box.querySelector('form');
    const msg = box.querySelector('[role="alert"]');
    let scanned = '';
    box.querySelector('#scan').onclick = async () => {
      const raw = (await plugin.scanBarcode().catch(() => null))?.value;
      if (!raw) return;
      try { const q = JSON.parse(raw); form.code.value = q.c || ''; scanned = q.u || ''; } catch { form.code.value = raw.replace(/\D/g, '').slice(0, 6); }
      msg.textContent = '';
      form.pin.focus();
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      msg.textContent = 'جاري البحث عن السيرفر...';
      try {
        const alive = (u) => (u ? send(u, '/health', {}).then((r) => r.ok).catch(() => false) : false);
        const remote = normalizeRemote(form.remote.value);
        if (remote === null) throw new Error('العنوان البعيد غير صحيح. اكتب عنوان NetBird (يبدأ بـ 100.) أو رابط https.');
        const server = (await alive(scanned)) ? scanned : (await alive(remote)) ? remote : await findServer();
        if (!server) throw new Error('مش لاقي السيرفر. اتأكد إن النت شغال وامسح الرمز تاني.');
        const info = await plugin.getDeviceInfo().catch(() => ({}));
        const res = await send(server, '/api/rep/pair/claim', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code: form.code.value.trim(), pin: form.pin.value.trim(), deviceLabel: info.label || 'موبايل مندوبة', appVersion: info.appVersion || '', deviceInfo: info }),
        });
        const out = await res.json();
        if (!res.ok || !out.deviceToken) throw new Error(out.error || 'فشل الربط');
        useServer(server);
        window.DK_REMOTE = remote;
        put('dk_remote', remote);
        put('dukkan_rep_device_token', out.deviceToken);
        put('dk_device_id', out.deviceId);
        location.hash = '#rep';
        location.reload();
      } catch (err) { msg.textContent = err.message; }
    };
  }

  document.addEventListener('DOMContentLoaded', () => { if (!token()) showPairing(); });
})();
