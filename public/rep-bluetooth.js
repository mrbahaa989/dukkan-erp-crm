/* Dukkan ERP — Mobile Web Bluetooth ESC/POS thermal printer driver + 58mm browser fallback */
(function () {
  'use strict';
  const SERVICE_UUIDS = [
    '000018f0-0000-1000-8000-00805f9b34fb',
    '49535343-fe7d-4ae5-8fa9-9fafd205e455',
    'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
    '0000ff00-0000-1000-8000-00805f9b34fb',
  ];

  let cachedChar = null;
  let cachedDevice = null;

  const isSupported = () => typeof navigator !== 'undefined' && Boolean(navigator.bluetooth);

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function buildLocalEscPosBytes(sale, { businessName = 'DUKKAN ERP', phone = '', currency = 'EGP', repName = '' } = {}) {
    const enc = new TextEncoder();
    const parts = [];
    const push = (arr) => parts.push(new Uint8Array(arr));
    const line = (txt = '') => { parts.push(enc.encode(String(txt) + '\n')); };
    const sep = '--------------------------------';
    push([0x1b, 0x40]); // INIT
    push([0x1b, 0x61, 0x01]); // CENTER
    push([0x1d, 0x21, 0x11]); // DOUBLE
    line(String(businessName).slice(0, 28));
    push([0x1d, 0x21, 0x00]); // NORMAL
    if (phone) line(phone);
    line(`Invoice #${sale.no ?? 'OFFLINE'}`);
    line(String(sale.at || new Date().toISOString()).slice(0, 19).replace('T', ' '));
    if (repName) line(`Rep: ${repName}`);
    if (sale.customer) line(`Customer: ${sale.customer}`);
    line(sep);
    push([0x1b, 0x61, 0x00]); // LEFT
    for (const it of sale.items || []) {
      const sub = ((Number(it.qty) || 0) * (Number(it.price) || 0)).toFixed(2);
      line(`${String(it.name || '').slice(0, 24)}`);
      line(`  ${it.qty} ${it.unit || ''} x ${Number(it.price || 0).toFixed(2)} = ${sub}`);
    }
    line(sep);
    if (Number(sale.discount) > 0) line(`Discount: -${Number(sale.discount).toFixed(2)}`);
    if (Number(sale.tax) > 0) line(`Tax: ${Number(sale.tax).toFixed(2)}`);
    push([0x1b, 0x45, 0x01]);
    line(`TOTAL: ${Number(sale.total || 0).toFixed(2)} ${currency}`);
    push([0x1b, 0x45, 0x00]);
    line(`Method: ${sale.method || 'cash'}`);
    if (Number(sale.paid) > 0) line(`Paid: ${Number(sale.paid).toFixed(2)}`);
    if (Number(sale.creditAmount) > 0) line(`Balance Due: ${Number(sale.creditAmount).toFixed(2)}`);
    line(sep);
    push([0x1b, 0x61, 0x01]);
    line('Thank you!');
    line('\n\n');
    push([0x1d, 0x56, 0x42, 0x03]); // PARTIAL CUT
    const totalLen = parts.reduce((a, b) => a + b.length, 0);
    const merged = new Uint8Array(totalLen);
    let offset = 0;
    for (const p of parts) { merged.set(p, offset); offset += p.length; }
    return merged;
  }

  async function ensureConnection() {
    if (cachedDevice && cachedDevice.gatt?.connected && cachedChar) return cachedChar;
    if (!isSupported()) throw new Error('المتصفح الحالي لا يدعم Web Bluetooth — تم فتح بديل الطباعة الحرارية 58mm');
    const dev = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: SERVICE_UUIDS,
    });
    const server = await dev.gatt.connect();
    let writable = null;
    for (const uuid of SERVICE_UUIDS) {
      try {
        const svc = await server.getPrimaryService(uuid);
        const chars = await svc.getCharacteristics();
        writable = chars.find((c) => c.properties.write || c.properties.writeWithoutResponse) || null;
        if (writable) break;
      } catch { /* try next service */ }
    }
    if (!writable) throw new Error('لم يتم العثور على قناة كتابة ESC/POS في الطابعة');
    cachedDevice = dev;
    cachedChar = writable;
    dev.addEventListener('gattserverdisconnected', () => { cachedChar = null; });
    return writable;
  }

  async function writeChunked(char, bytes) {
    const CHUNK = 120;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const slice = bytes.slice(i, i + CHUNK);
      if (char.properties.writeWithoutResponse && char.writeValueWithoutResponse) {
        await char.writeValueWithoutResponse(slice);
      } else {
        await char.writeValue(slice);
      }
      await new Promise((r) => setTimeout(r, 25));
    }
  }

  function printThermalFallback(sale, { businessName = 'Dukkan ERP', phone = '', currency = 'جنيه', repName = '' } = {}) {
    const pr = document.getElementById('print');
    if (!pr) return;
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num = (n) => Number(n || 0).toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 2 });
    pr.className = 'thermal58';
    pr.innerHTML = `<div dir="rtl" style="font-family:'IBM Plex Sans Arabic',Tahoma,sans-serif">
      <div style="text-align:center">
        <b style="font-size:13px">${esc(businessName)}</b>
        ${phone ? `<div>${esc(phone)}</div>` : ''}
        <div>فاتورة #${esc(sale.no ?? 'أوفلاين')}</div>
        <div>${esc(String(sale.at || new Date().toISOString()).slice(0, 16).replace('T', ' '))}</div>
        ${repName ? `<div>المندوب: ${esc(repName)}</div>` : ''}
        ${sale.customer ? `<div>العميل: ${esc(sale.customer)}</div>` : ''}
      </div>
      <hr>
      ${(sale.items || []).map((it) => `<div style="margin:3px 0"><div><b>${esc(it.name)}</b></div><div class="r"><span>${num(it.qty)} ${esc(it.unit || '')} × ${num(it.price)}</span><span>${num((Number(it.qty) || 0) * (Number(it.price) || 0))}</span></div></div>`).join('')}
      <hr>
      <div class="r"><span>المجموع</span><span>${num(sale.subtotal ?? sale.total)}</span></div>
      ${Number(sale.discount) > 0 ? `<div class="r"><span>الخصم</span><span>-${num(sale.discount)}</span></div>` : ''}
      ${Number(sale.tax) > 0 ? `<div class="r"><span>الضريبة</span><span>${num(sale.tax)}</span></div>` : ''}
      <div class="r" style="font-weight:700;font-size:12px"><span>الإجمالي</span><span>${num(sale.total)} ${esc(currency)}</span></div>
      <div class="r"><span>الدفع</span><span>${esc(sale.method === 'credit' ? 'آجل' : sale.method === 'cash' ? 'نقدي' : sale.method || 'نقدي')}</span></div>
      ${Number(sale.creditAmount) > 0 ? `<div class="r"><span>المتبقي آجل</span><span>${num(sale.creditAmount)}</span></div>` : ''}
      <hr>
      <div style="text-align:center">شكرًا لتعاملكم معنا</div>
    </div>`;
    window.print();
  }

  async function printInvoice(sale, meta = {}) {
    if (!isSupported()) {
      printThermalFallback(sale, meta);
      return { mode: 'fallback' };
    }
    try {
      const char = await ensureConnection();
      let bytes;
      if (meta.saleId && navigator.onLine && window.DK?.api) {
        try {
          const res = await window.DK.api('/api/rep/print/escpos', { method: 'POST', body: { saleId: meta.saleId, printerMode: 'thermal58', repId: meta.repId } });
          bytes = base64ToBytes(res.base64);
        } catch {
          bytes = buildLocalEscPosBytes(sale, meta);
        }
      } else {
        bytes = buildLocalEscPosBytes(sale, meta);
      }
      await writeChunked(char, bytes);
      return { mode: 'bluetooth', device: cachedDevice?.name || 'Bluetooth Printer' };
    } catch (err) {
      printThermalFallback(sale, meta);
      return { mode: 'fallback', reason: err?.message || '' };
    }
  }

  window.DKBluetooth = {
    isSupported,
    printInvoice,
    printThermalFallback,
    get deviceName() { return cachedDevice?.name || ''; },
  };
})();
