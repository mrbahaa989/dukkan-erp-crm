// Growth Suite HTTP routes & facade: media upload/serving, receipt designer,
// delivery zones & couriers, expiry clearance, and shareable offer poster data.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { send, readJson } from './http.js';
import { recordAudit } from './audit-shifts.js';
import { round2 } from './money.js';
import { qrSvg } from './qr-svg.js';
import {
  ALLOWED_PAY_METHODS,
  STORE_PAY_METHODS,
  METHOD_LABELS_AR,
  DEFAULT_RECEIPT_TEMPLATE,
  ensureGrowthState,
  getEffectivePrice,
  decorateProductPricing,
  normalizeSalePayments,
  getSaleMethodAmount,
  getExpiryAlerts,
  getDispatchBoard,
} from './growth-helpers.js';

export {
  ALLOWED_PAY_METHODS,
  STORE_PAY_METHODS,
  METHOD_LABELS_AR,
  DEFAULT_RECEIPT_TEMPLATE,
  ensureGrowthState,
  getEffectivePrice,
  decorateProductPricing,
  normalizeSalePayments,
  getSaleMethodAmount,
  getExpiryAlerts,
  getDispatchBoard,
};

const MAX_MEDIA_BYTES = 350 * 1024;
const MIME_TO_EXT = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' };
const EXT_TO_MIME = { webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };

function matchesMagicBytes(buf, mime) {
  if (!buf || buf.length < 12) return false;
  if (mime === 'image/png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'image/webp') return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  return false;
}

export function createGrowthSuite({ data, dataDir, clean, normDigits, save, product }) {
  ensureGrowthState(data);
  const mediaDir = path.join(dataDir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });
  const SAFE_MEDIA_FILE = /^[a-f0-9-]{8,64}\.(webp|jpg|jpeg|png)$/i;

  function findZone(zoneId) {
    if (!zoneId) return null;
    return (data.deliveryZones || []).find((z) => z.id === zoneId && z.active !== false) || null;
  }

  async function handlePublic(req, res, url, p, method) {
    const mediaMatch = p.match(/^\/api\/media\/([^/]+)$/);
    if (mediaMatch && method === 'GET') {
      const filename = path.basename(mediaMatch[1]);
      if (!SAFE_MEDIA_FILE.test(filename)) return send(res, 404, { error: 'Not found' });
      const target = path.join(mediaDir, filename);
      if (!target.startsWith(mediaDir + path.sep) || !fs.existsSync(target)) {
        return send(res, 404, { error: 'Not found' });
      }
      const ext = (filename.split('.').pop() || '').toLowerCase();
      res.writeHead(200, {
        'content-type': EXT_TO_MIME[ext] || 'application/octet-stream',
        'x-content-type-options': 'nosniff',
        'cache-control': 'public, max-age=31536000, immutable',
      });
      res.end(fs.readFileSync(target));
      return true;
    }

    if (p === '/api/public/qr.svg' && method === 'GET') {
      const raw = String(url.searchParams.get('data') || '').trim();
      if (!raw || raw.length > 130) return send(res, 400, 'Invalid QR data');
      const size = Math.min(480, Math.max(96, Number(url.searchParams.get('size')) || 180));
      const dark = /^#[0-9a-fA-F]{6}$/.test(url.searchParams.get('color') || '') ? url.searchParams.get('color') : '#132220';
      const svg = qrSvg(raw, { size, dark });
      if (!svg) return send(res, 400, 'QR too large');
      res.writeHead(200, {
        'content-type': 'image/svg+xml; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'public, max-age=3600',
      });
      res.end(svg);
      return true;
    }

    if (p === '/api/public/delivery-zones' && method === 'GET') {
      ensureGrowthState(data);
      const zones = data.deliveryZones
        .filter((z) => z.active !== false)
        .map((z) => ({ id: z.id, name: z.name, fee: round2(z.fee), etaMinutes: Number(z.etaMinutes) || 45, freeOver: round2(z.freeOver || 0) }));
      return send(res, 200, {
        defaultFee: round2(data.settings.deliveryFee || 0),
        zones,
        paymentHint: String(data.settings.receiptTemplate?.paymentHint || ''),
      });
    }

    return false;
  }

  async function handleAuthed(req, res, url, p, method, who) {
    ensureGrowthState(data);
    const owner = who === 'owner';
    const canManageProducts = owner || req.perms?.includes('products');
    const canManageOrders = owner || req.perms?.includes('sell');
    const canManageStock = owner || req.perms?.includes('stock') || req.perms?.includes('products');
    const denied = (msg = 'ليس لديك صلاحية لهذا الإجراء') => send(res, 403, { error: msg });
    const by = req.actor || who;
    let m;

    if (p === '/api/media/upload' && method === 'POST') {
      if (!canManageProducts) return denied('صلاحية إدارة المنتجات أو المالك مطلوبة لرفع الصور');
      const b = await readJson(req);
      const match = String(b.dataUrl || '').trim().match(/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) return send(res, 400, { error: 'صيغة الصورة غير مدعومة. استخدم WebP أو JPEG أو PNG.' });
      const mime = match[1];
      const buf = Buffer.from(match[2], 'base64');
      if (!buf.length || buf.length > MAX_MEDIA_BYTES) {
        return send(res, 400, { error: 'حجم الصورة يتجاوز الحد المسموح (350 كيلوبايت بعد الضغط).' });
      }
      if (!matchesMagicBytes(buf, mime)) return send(res, 400, { error: 'محتوى الملف لا يطابق نوع الصورة المعلن.' });
      const filename = `${crypto.randomUUID()}.${MIME_TO_EXT[mime]}`;
      fs.writeFileSync(path.join(mediaDir, filename), buf);
      recordAudit(data, { action: 'media.upload', entity: 'media', entityId: filename, actor: by, after: { size: buf.length, mime } });
      save();
      return send(res, 201, { ok: true, url: `/api/media/${filename}`, size: buf.length, mime });
    }

    if (p === '/api/receipt-template' && method === 'GET') {
      return send(res, 200, {
        template: data.settings.receiptTemplate,
        brand: {
          businessName: data.settings.businessName || '',
          phone: data.settings.phone || '',
          address: data.settings.address || '',
          taxId: data.settings.taxId || '',
          footer: data.settings.footer || '',
          brandLogo: data.settings.brandLogo || '',
          brandColor: /^#[0-9a-fA-F]{6}$/.test(data.settings.brandColor || '') ? data.settings.brandColor : '#059669',
          currency: data.settings.currency || 'جنيه',
        },
      });
    }
    if (p === '/api/receipt-template' && method === 'PUT') {
      if (!owner) return denied('للمالك فقط');
      const b = await readJson(req);
      const t = b.template || b;
      const rt = data.settings.receiptTemplate;
      if (['58', '80', 'a4'].includes(String(t.printerMode || ''))) rt.printerMode = String(t.printerMode);
      if (t.headerNote !== undefined) rt.headerNote = clean(t.headerNote, 240);
      if (t.returnPolicy !== undefined) rt.returnPolicy = clean(t.returnPolicy, 400);
      if (t.paymentHint !== undefined) rt.paymentHint = clean(t.paymentHint, 240);
      for (const k of ['showLogo', 'showTax', 'showBarcode', 'showQr', 'showWhatsapp']) {
        if (typeof t[k] === 'boolean') rt[k] = t[k];
      }
      if (b.brandColor && /^#[0-9a-fA-F]{6}$/.test(String(b.brandColor))) data.settings.brandColor = String(b.brandColor);
      if (b.brandLogo !== undefined) {
        const logoStr = clean(b.brandLogo, 1000);
        if (!logoStr || logoStr.startsWith('/api/media/') || /^https?:\/\//i.test(logoStr)) data.settings.brandLogo = logoStr;
      }
      if (b.footer !== undefined) data.settings.footer = clean(b.footer, 300);
      recordAudit(data, { action: 'receipt.template.update', entity: 'settings', actor: by, after: { printerMode: rt.printerMode } });
      save();
      return send(res, 200, { ok: true, template: rt, brandColor: data.settings.brandColor, brandLogo: data.settings.brandLogo, footer: data.settings.footer });
    }

    if (p === '/api/delivery/zones' && method === 'GET') {
      return send(res, 200, { zones: data.deliveryZones, defaultFee: round2(data.settings.deliveryFee || 0) });
    }
    if (p === '/api/delivery/zones' && method === 'POST') {
      if (!owner) return denied('للمالك فقط');
      const b = await readJson(req);
      const name = clean(b.name, 80);
      if (!name) return send(res, 400, { error: 'اكتب اسم المنطقة أو الحي' });
      const zone = {
        id: crypto.randomUUID(), name,
        fee: Math.max(0, round2(normDigits(b.fee ?? 0))),
        etaMinutes: Math.min(300, Math.max(5, Math.round(Number(normDigits(b.etaMinutes ?? 45)) || 45))),
        freeOver: Math.max(0, round2(normDigits(b.freeOver ?? 0))),
        active: b.active !== false, createdAt: new Date().toISOString(),
      };
      data.deliveryZones.push(zone);
      recordAudit(data, { action: 'delivery.zone.create', entity: 'zone', entityId: zone.id, actor: by, after: zone });
      save();
      return send(res, 201, { zone });
    }
    if ((m = p.match(/^\/api\/delivery\/zones\/([\w-]+)$/))) {
      const idx = data.deliveryZones.findIndex((z) => z.id === m[1]);
      if (idx < 0) return send(res, 404, { error: 'المنطقة غير موجودة' });
      if (!owner) return denied('للمالك فقط');
      if (method === 'PUT') {
        const b = await readJson(req);
        const z = data.deliveryZones[idx];
        if (b.name !== undefined) { const nm = clean(b.name, 80); if (!nm) return send(res, 400, { error: 'الاسم مطلوب' }); z.name = nm; }
        if (b.fee !== undefined) z.fee = Math.max(0, round2(normDigits(b.fee)));
        if (b.etaMinutes !== undefined) z.etaMinutes = Math.min(300, Math.max(5, Math.round(Number(normDigits(b.etaMinutes)) || 45)));
        if (b.freeOver !== undefined) z.freeOver = Math.max(0, round2(normDigits(b.freeOver)));
        if (typeof b.active === 'boolean') z.active = b.active;
        save();
        return send(res, 200, { zone: z });
      }
      if (method === 'DELETE') {
        const [removed] = data.deliveryZones.splice(idx, 1);
        recordAudit(data, { action: 'delivery.zone.delete', entity: 'zone', entityId: removed.id, actor: by, after: { name: removed.name } });
        save();
        return send(res, 200, { ok: true });
      }
    }

    if (p === '/api/delivery/couriers' && method === 'GET') return send(res, 200, { couriers: data.couriers });
    if (p === '/api/delivery/couriers' && method === 'POST') {
      if (!owner && !canManageOrders) return denied();
      const b = await readJson(req);
      const name = clean(b.name, 60);
      if (!name) return send(res, 400, { error: 'اكتب اسم المندوب / الطيار' });
      const courier = {
        id: crypto.randomUUID(), name,
        phone: clean(normDigits(b.phone || ''), 30),
        vehicle: clean(b.vehicle || 'موتوسيكل', 40),
        active: b.active !== false, createdAt: new Date().toISOString(),
      };
      data.couriers.push(courier);
      recordAudit(data, { action: 'delivery.courier.create', entity: 'courier', entityId: courier.id, actor: by, after: courier });
      save();
      return send(res, 201, { courier });
    }
    if ((m = p.match(/^\/api\/delivery\/couriers\/([\w-]+)$/))) {
      const idx = data.couriers.findIndex((c) => c.id === m[1]);
      if (idx < 0) return send(res, 404, { error: 'المندوب غير موجود' });
      if (!owner) return denied('للمالك فقط');
      if (method === 'PUT') {
        const b = await readJson(req);
        const c = data.couriers[idx];
        if (b.name !== undefined) { const nm = clean(b.name, 60); if (!nm) return send(res, 400, { error: 'الاسم مطلوب' }); c.name = nm; }
        if (b.phone !== undefined) c.phone = clean(normDigits(b.phone), 30);
        if (b.vehicle !== undefined) c.vehicle = clean(b.vehicle, 40);
        if (typeof b.active === 'boolean') c.active = b.active;
        save();
        return send(res, 200, { courier: c });
      }
      if (method === 'DELETE') {
        const [removed] = data.couriers.splice(idx, 1);
        recordAudit(data, { action: 'delivery.courier.delete', entity: 'courier', entityId: removed.id, actor: by, after: { name: removed.name } });
        save();
        return send(res, 200, { ok: true });
      }
    }
    if (p === '/api/delivery/dispatch' && method === 'GET') {
      if (!canManageOrders) return denied();
      return send(res, 200, getDispatchBoard(data));
    }

    if (p === '/api/expiry/alerts' && method === 'GET') {
      if (!canManageStock && !canManageProducts) return denied();
      const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days')) || 60));
      return send(res, 200, getExpiryAlerts(data, days));
    }
    if (p === '/api/expiry/clearance' && method === 'POST') {
      if (!canManageProducts) return denied('صلاحية تعديل المنتجات مطلوبة لتفعيل خصم التصفية');
      const b = await readJson(req);
      const pr = product(b.productId);
      if (!pr) return send(res, 404, { error: 'المنتج غير موجود' });
      const active = b.active !== false;
      const pct = active ? Math.min(90, Math.max(1, round2(normDigits(b.percent ?? 20)))) : 0;
      const note = active ? clean(b.note || 'تصفية قبل انتهاء الصلاحية', 120) : '';
      pr.clearanceActive = active;
      pr.clearancePercent = pct;
      pr.clearanceNote = note;
      pr.clearanceUpdatedAt = new Date().toISOString();
      recordAudit(data, {
        action: active ? 'product.clearance.enable' : 'product.clearance.clear',
        entity: 'product', entityId: pr.id, actor: by,
        after: { name: pr.name, active, percent: pct, effectivePrice: getEffectivePrice(pr) },
      });
      save();
      return send(res, 200, { ok: true, product: { ...pr, ...decorateProductPricing(pr) } });
    }

    if (p === '/api/offers/poster-data' && method === 'GET') {
      const clearanceProducts = (data.products || [])
        .filter((x) => x.active !== false && x.clearanceActive && Number(x.clearancePercent) > 0)
        .map((x) => ({ id: x.id, name: x.name, category: x.category || '', unit: x.unit || '', imageUrl: x.imageUrl || '', ...decorateProductPricing(x) }));
      const featuredProducts = (data.products || [])
        .filter((x) => x.active !== false && x.public !== false)
        .sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0) || (b.clearanceActive ? 1 : 0) - (a.clearanceActive ? 1 : 0))
        .slice(0, 60)
        .map((x) => ({ id: x.id, name: x.name, category: x.category || '', unit: x.unit || '', imageUrl: x.imageUrl || '', ...decorateProductPricing(x) }));
      const bundles = (data.bundles || [])
        .filter((x) => x.active !== false)
        .map((bd) => ({ id: bd.id, name: bd.name, price: round2(bd.price), regularTotal: round2(bd.regularTotal || bd.price) }));
      return send(res, 200, {
        brand: {
          businessName: data.settings.businessName || 'دكان',
          phone: data.settings.whatsappNumber || data.settings.phone || '',
          address: data.settings.address || '',
          brandLogo: data.settings.brandLogo || '',
          brandColor: /^#[0-9a-fA-F]{6}$/.test(data.settings.brandColor || '') ? data.settings.brandColor : '#059669',
          currency: data.settings.currency || 'جنيه',
        },
        clearanceProducts, featuredProducts, bundles,
      });
    }

    return false;
  }

  return { handlePublic, handleAuthed, findZone, getExpiryAlerts, getDispatchBoard };
}
