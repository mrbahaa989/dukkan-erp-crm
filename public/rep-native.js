/* Dukkan ERP — Native Android (Capacitor) Bridge for Field Sales Rep App with clean Web fallbacks */
(function () {
  'use strict';

  const getPlugin = () => window.Capacitor?.Plugins?.DukkanNative || null;
  const isNative = () => Boolean(window.Capacitor?.isNativePlatform?.() || getPlugin());

  async function getDeviceInfo() {
    const p = getPlugin();
    if (p && typeof p.getDeviceInfo === 'function') {
      try { return await p.getDeviceInfo(); } catch { /* fallback */ }
    }
    return {
      native: false,
      platform: 'web',
      label: (navigator.userAgent || '').slice(0, 60) || 'متصفح موبايل',
      appVersion: 'web',
      buildCode: 0,
    };
  }

  async function getBatteryLevel() {
    const p = getPlugin();
    if (p && typeof p.getBatteryLevel === 'function') {
      try {
        const res = await p.getBatteryLevel();
        if (Number.isFinite(Number(res?.level))) return Math.round(Number(res.level));
      } catch { /* fallback */ }
    }
    if (typeof navigator.getBattery === 'function') {
      try {
        const bat = await navigator.getBattery();
        return Math.round((bat.level || 0) * 100);
      } catch { /* ignore */ }
    }
    return null;
  }

  async function getLocation(opts = {}) {
    const p = getPlugin();
    if (p && typeof p.getLocation === 'function') {
      try {
        const pos = await p.getLocation({ highAccuracy: opts.highAccuracy !== false, timeout: opts.timeout || 8000 });
        if (pos && Number.isFinite(Number(pos.lat)) && Number.isFinite(Number(pos.lng))) {
          return {
            lat: Number(Number(pos.lat).toFixed(6)),
            lng: Number(Number(pos.lng).toFixed(6)),
            accuracy: Number.isFinite(Number(pos.accuracy)) ? Math.round(Number(pos.accuracy)) : null,
            speed: Number.isFinite(Number(pos.speed)) ? Number(pos.speed) : null,
            isMock: Boolean(pos.isMock),
            capturedAt: pos.capturedAt || new Date().toISOString(),
          };
        }
      } catch { /* fallback to web */ }
    }
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null,
          speed: Number.isFinite(pos.coords.speed) ? pos.coords.speed : null,
          isMock: false,
          capturedAt: new Date(pos.timestamp || Date.now()).toISOString(),
        }),
        () => resolve(null),
        { enableHighAccuracy: opts.highAccuracy !== false, timeout: opts.timeout || 6000, maximumAge: opts.maximumAge ?? 30000 }
      );
    });
  }

  async function startTracking({ apiUrl, deviceToken, intervalMs = 60000, shiftId = '' } = {}) {
    const p = getPlugin();
    if (p && typeof p.startTracking === 'function') {
      try {
        await p.startTracking({ apiUrl, deviceToken, intervalMs, shiftId });
        return { native: true };
      } catch { /* fallback */ }
    }
    return { native: false };
  }

  async function stopTracking() {
    const p = getPlugin();
    if (p && typeof p.stopTracking === 'function') {
      try { await p.stopTracking(); } catch { /* ignore */ }
    }
    return { ok: true };
  }

  async function scanBarcode() {
    const p = getPlugin();
    if (p && typeof p.scanBarcode === 'function') {
      try {
        const res = await p.scanBarcode();
        return res?.value ? String(res.value).trim() : null;
      } catch { /* fallback */ }
    }
    // Web BarcodeDetector fallback if available
    if (typeof window.BarcodeDetector === 'function' && navigator.mediaDevices?.getUserMedia) {
      return scanWithWebCamera();
    }
    return null;
  }

  function scanWithWebCamera() {
    return new Promise((resolve) => {
      const dlg = document.createElement('dialog');
      dlg.style.cssText = 'border:1px solid var(--line,#dbe4e1);border-radius:14px;background:var(--surface,#fff);color:var(--ink,#132220);width:min(92vw,420px);padding:14px';
      dlg.innerHTML = `<div style="display:grid;gap:10px;direction:rtl">
        <div style="display:flex;align-items:center;justify-content:space-between"><b>مسح الباركود بالكاميرا</b><button type="button" class="btn xs" id="camStopBtn">إغلاق</button></div>
        <video id="camVideo" autoplay playsinline style="width:100%;max-height:280px;border-radius:10px;background:#0f172a;object-fit:cover"></video>
        <div class="small muted">وجّه الكاميرا نحو الباركود أو رمز QR</div>
      </div>`;
      document.body.appendChild(dlg);
      dlg.showModal();
      let stream = null;
      let stopped = false;
      const done = (val) => {
        if (stopped) return;
        stopped = true;
        try { stream?.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
        try { dlg.close(); dlg.remove(); } catch { /* ignore */ }
        resolve(val);
      };
      dlg.querySelector('#camStopBtn').onclick = () => done(null);
      dlg.addEventListener('close', () => done(null));
      navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        .then((s) => {
          stream = s;
          const v = dlg.querySelector('#camVideo');
          v.srcObject = s;
          const detector = new window.BarcodeDetector();
          const tick = async () => {
            if (stopped) return;
            try {
              const found = await detector.detect(v);
              if (found && found.length && found[0].rawValue) return done(String(found[0].rawValue).trim());
            } catch { /* retry */ }
            setTimeout(tick, 350);
          };
          tick();
        })
        .catch(() => done(null));
    });
  }

  async function scanQr() {
    return scanBarcode();
  }

  async function printEscPos(base64, deviceName = '') {
    const p = getPlugin();
    if (p && typeof p.printEscPos === 'function') {
      return await p.printEscPos({ base64, deviceName });
    }
    throw new Error('طابعة التطبيق الأصلية غير متاحة على المتصفح');
  }

  window.DKRepNative = {
    isNative,
    getDeviceInfo,
    getBatteryLevel,
    getLocation,
    startTracking,
    stopTracking,
    scanBarcode,
    scanQr,
    printEscPos,
  };
})();
