// Public (unauthenticated) storefront, order tracking, digital receipt, rating & lead routes.
import crypto from 'node:crypto';
import { barcodeSvg } from './code128.js';
import { ensureGrowthState, getEffectivePrice, DEFAULT_RECEIPT_TEMPLATE } from './growth-suite.js';
import { round2 as r2, round3 as r3 } from './money.js';
import { clientIp } from './http.js';
import { RateLimiter } from './auth.js';
import { evaluateCoupon, makeToken, makeOrderCode, buildLoyaltyCard, normCode, getLoyaltyCode } from './commerce-helpers.js';
import { getActiveStoreCustomer } from './store-customers.js';

function codesMatch(submitted, expected) {
  const a = crypto.createHash('sha256').update(normCode(submitted)).digest();
  const b = crypto.createHash('sha256').update(normCode(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

function maskCustomerName(rawName) {
  const parts = String(rawName || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'عميلنا العزيز';
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[1][0]}.`;
}

function normalizePhoneTail(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return '';
  return digits.slice(-9);
}

export function createCommercePublicHandler({ data, clean, send, readJson, save, product, trustProxy = false }) {
  const loyaltyLimiter = new RateLimiter(15, 5 * 60_000);
  const orderLimiter = new RateLimiter(20, 10 * 60_000);
  return async function handlePublic(req, res, url, p, method) {
    if (p === '/api/public/loyalty/lookup' && method === 'POST') {
      const ip = clientIp(req, trustProxy);
      if (loyaltyLimiter.blocked(ip)) {
        return send(res, 429, { ok: false, error: 'تم تجاوز عدد المحاولات المسموح به. يرجى المحاولة بعد قليل.' });
      }
      loyaltyLimiter.record(ip);
      const b = await readJson(req);
      const needle = normalizePhoneTail(b.phone);
      if (!needle) {
        return send(res, 400, { ok: false, error: 'يرجى إدخال رقم هاتف صحيح (8 أرقام على الأقل).' });
      }
      const submittedCode = normCode(b.code);
      if (!submittedCode || submittedCode.length < 4) {
        return send(res, 400, { ok: false, error: 'يرجى إدخال كود بطاقة الولاء للتحقق من الهوية.' });
      }
      const party = (data.parties || []).find((x) => {
        if (x.type !== 'customer') return false;
        const tail = normalizePhoneTail(x.phone);
        return Boolean(tail) && tail === needle && codesMatch(submittedCode, getLoyaltyCode(x));
      });
      if (!party) {
        return send(res, 404, { ok: false, error: 'لم يتم العثور على بطاقة ولاء مطابقة للبيانات المدخلة.' });
      }
      const card = buildLoyaltyCard(data, party);
      if (!card) return send(res, 404, { ok: false, error: 'لم يتم العثور على بطاقة ولاء مطابقة للبيانات المدخلة.' });
      const recent = (card.history || []).slice(0, 6).map((h) => ({
        at: h.at,
        pointsEarned: h.pointsEarned,
        pointsRedeemed: h.pointsRedeemed,
        refunded: h.refunded,
      }));
      return send(res, 200, {
        ok: true,
        businessName: card.businessName,
        brandColor: /^#[0-9a-fA-F]{6}$/.test(data.settings.brandColor || '') ? data.settings.brandColor : '#059669',
        brandLogo: data.settings.brandLogo || '',
        currency: card.currency,
        loyaltyEnabled: Boolean(data.settings.loyaltyOn),
        card: {
          displayName: maskCustomerName(card.name),
          code: card.code,
          tier: card.tier,
          points: card.points,
          pointsValue: card.pointsValue,
          nextGoal: card.nextGoal,
          progress: card.progress,
          visits: card.visits,
          recent,
        },
      });
    }
    if (p === '/api/public/coupon' && method === 'POST') {
      const b = await readJson(req);
      const out = evaluateCoupon(data, b.code, b.subtotal);
      if (!out.valid) return send(res, 400, { valid: false, error: out.error });
      return send(res, 200, { valid: true, code: out.code, discount: out.discount, type: out.coupon.type, value: out.coupon.value, title: out.coupon.title || out.code });
    }
    if (p === '/api/public/order' && method === 'POST') {
      const orderIp = clientIp(req, trustProxy);
      if (orderLimiter.blocked(orderIp)) return send(res, 429, { error: 'طلبات كتير. حاول بعد شوية.' });
      orderLimiter.record(orderIp);
      const b = await readJson(req);
      const customerName = clean(b.customerName, 100);
      const phone = clean(b.phone, 32);
      const address = clean(b.address, 240);
      const note = clean(b.note, 300);
      if (!customerName || !phone) return send(res, 400, { error: 'يرجى إدخال الاسم ورقم الهاتف لإتمام الطلب' });
      const rawItems = Array.isArray(b.items) ? b.items : [];
      if (!rawItems.length) return send(res, 400, { error: 'سلة التسوق فارغة' });
      const items = [];
      for (const it of rawItems) {
        if (it.bundleId) {
          const bd = data.bundles.find((x) => x.id === it.bundleId && x.active !== false);
          if (!bd) continue;
          const qty = Math.max(1, Math.min(99, Math.floor(Number(it.qty) || 1)));
          items.push({ bundleId: bd.id, name: bd.name, qty, price: r2(bd.price), isBundle: true });
          continue;
        }
        const pr = data.products.find((x) => x.id === it.productId && x.active !== false && x.public !== false);
        if (!pr) continue;
        const qty = Math.max(0.001, Math.min(999, r3(it.qty || 1)));
        items.push({ productId: pr.id, name: pr.name, qty, price: getEffectivePrice(pr) });
      }
      if (!items.length) return send(res, 400, { error: 'لم يتم العثور على منتجات صالحة في الطلب' });
      const subtotal = r2(items.reduce((s, i) => s + i.qty * i.price, 0));
      let couponDiscount = 0;
      let couponCode = '';
      if (b.couponCode) {
        const chk = evaluateCoupon(data, b.couponCode, subtotal);
        if (chk.valid) {
          couponDiscount = Number(chk.discount || 0);
          couponCode = chk.code;
          chk.coupon.usedCount = Number(chk.coupon.usedCount || 0) + 1;
        }
      }
      ensureGrowthState(data);
      const zoneId = clean(b.zoneId, 80);
      const zone = zoneId ? (data.deliveryZones || []).find((z) => z.id === zoneId && z.active !== false) : null;
      const netBeforeDelivery = Math.max(0, r2(subtotal - couponDiscount));
      let deliveryFee = Math.max(0, r2(data.settings.deliveryFee || 0));
      let zoneName = '';
      /** @type {number | null} */
      let etaMinutes = null;
      if (zone) {
        zoneName = zone.name;
        etaMinutes = Number(zone.etaMinutes) || 45;
        deliveryFee = zone.freeOver > 0 && netBeforeDelivery >= zone.freeOver ? 0 : Math.max(0, r2(zone.fee));
      }
      const allowedPay = ['cod', 'instapay', 'wallet', 'card'];
      const paymentMethod = allowedPay.includes(String(b.paymentMethod || '')) ? String(b.paymentMethod) : 'cod';
      const paymentRef = paymentMethod === 'cod' ? '' : clean(b.paymentRef, 60);
      const total = Math.max(0, r2(netBeforeDelivery + deliveryFee));
      if (!Array.isArray(data.orders)) data.orders = [];
      const nextNo = (data.settings.nextOrderNo || 1);
      data.settings.nextOrderNo = nextNo + 1;
      const trackingToken = makeToken();
      const trackingCode = makeOrderCode('DK');
      const activeCustomer = getActiveStoreCustomer(req, data);
      const paymentStatus = paymentMethod === 'cod' ? 'cod' : 'pending_verification';
      const order = {
        id: crypto.randomUUID(),
        no: nextNo,
        trackingCode,
        trackingToken,
        source: 'storefront',
        accountId: activeCustomer?.account?.id || null,
        status: 'new',
        customerName,
        phone,
        address,
        note,
        zoneId: zone?.id || '',
        zoneName,
        etaMinutes,
        paymentMethod,
        paymentStatus,
        paymentRef,
        items,
        unmatched: [],
        subtotal,
        discount: couponDiscount,
        couponCode,
        deliveryFee,
        total,
        createdAt: new Date().toISOString(),
        history: [{ status: 'new', at: new Date().toISOString(), note: 'تم استلام الطلب من المتجر' }],
      };
      data.orders.unshift(order);
      save();
      return send(res, 201, {
        ok: true,
        orderNo: order.no,
        trackingCode: order.trackingCode,
        trackingToken: order.trackingToken,
        trackingUrl: `/track?code=${encodeURIComponent(order.trackingCode)}&t=${encodeURIComponent(order.trackingToken)}`,
        deliveryFee: order.deliveryFee,
        zoneName: order.zoneName,
        etaMinutes: order.etaMinutes,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus,
        total: order.total,
        discount: order.discount,
      });
    }
    if (p === '/api/public/track' && method === 'GET') {
      const token = clean(url.searchParams.get('t'), 64);
      const code = clean(url.searchParams.get('code'), 32).toUpperCase();
      if (!token) return send(res, 400, { error: 'رابط التتبع غير مكتمل' });
      const o = (data.orders || []).find((x) => x.trackingToken === token && (!code || String(x.trackingCode || '').toUpperCase() === code));
      if (!o) return send(res, 404, { error: 'لم نجد طلبًا مطابقًا لهذا الرابط' });
      return send(res, 200, {
        businessName: data.settings.businessName || 'دكان',
        brandColor: data.settings.brandColor || '#059669',
        brandLogo: data.settings.brandLogo || '',
        currency: data.settings.currency || 'جنيه',
        whatsappNumber: String(data.settings.whatsappNumber || data.settings.phone || '').replace(/[^0-9]/g, ''),
        order: {
          no: o.no,
          trackingCode: o.trackingCode || `ORD-${o.no}`,
          status: o.status,
          items: (o.items || []).map((i) => ({ name: i.name, qty: i.qty, price: i.price })),
          subtotal: o.subtotal ?? o.total,
          discount: o.discount || 0,
          couponCode: o.couponCode || '',
          deliveryFee: o.deliveryFee || 0,
          total: o.total,
          zoneName: o.zoneName || '',
          etaMinutes: o.etaMinutes ?? null,
          paymentMethod: o.paymentMethod || 'cod',
          paymentStatus: o.paymentStatus || (o.paymentMethod === 'cod' ? 'cod' : 'pending_verification'),
          paymentRef: o.paymentRef || '',
          createdAt: o.createdAt,
          history: o.history || [{ status: o.status, at: o.createdAt }],
        },
      });
    }
    if (p === '/api/public/receipt' && method === 'GET') {
      const token = clean(url.searchParams.get('t'), 64);
      if (!token) return send(res, 400, { error: 'رابط الإيصال غير مكتمل' });
      const s = (data.sales || []).find((x) => x.receiptToken === token);
      if (!s) return send(res, 404, { error: 'لم نجد فاتورة مطابقة لهذا الرابط' });
      const rating = (data.ratings || []).find((r) => r.saleId === s.id) || null;
      const tpl = { ...DEFAULT_RECEIPT_TEMPLATE, ...(data.settings.receiptTemplate || {}) };
      return send(res, 200, {
        businessName: data.settings.businessName || 'دكان',
        brandColor: data.settings.brandColor || '#059669',
        brandLogo: data.settings.brandLogo || '',
        address: data.settings.address || '',
        phone: data.settings.phone || '',
        taxId: data.settings.taxId || '',
        footer: data.settings.footer || '',
        currency: data.settings.currency || 'جنيه',
        receiptTemplate: tpl,
        receipt: {
          no: s.no,
          at: s.at,
          customer: s.customer || '',
          items: (s.items || []).map((i) => ({ name: i.name, qty: i.qty, price: i.price })),
          subtotal: s.subtotal,
          discount: s.discount || 0,
          couponCode: s.couponCode || '',
          tax: s.tax || 0,
          total: s.total,
          method: s.method,
          payments: Array.isArray(s.payments) ? s.payments : null,
          creditAmount: s.creditAmount || 0,
          paid: s.paid,
          change: s.change || 0,
          pointsEarned: s.pointsEarned || 0,
          pointsRedeemed: s.pointsRedeemed || 0,
          refunded: Boolean(s.refunded),
        },
        rating: rating ? { stars: rating.stars, comment: rating.comment || '', at: rating.at } : null,
      });
    }
    if (p === '/api/public/receipt/barcode.svg' && method === 'GET') {
      const token = clean(url.searchParams.get('t'), 64);
      if (!token) return send(res, 400, 'Missing token');
      const s = (data.sales || []).find((x) => x.receiptToken === token);
      if (!s) return send(res, 404, 'Not found');
      const svg = barcodeSvg(`INV${s.no}`);
      return svg ? send(res, 200, svg, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store' }) : send(res, 400, 'Invalid code');
    }
    if (p === '/api/public/receipt/rate' && method === 'POST') {
      const b = await readJson(req);
      const token = clean(b.token, 64);
      const stars = Math.round(Number(b.stars));
      const comment = clean(b.comment, 300);
      if (!token) return send(res, 400, { error: 'رمز الإيصال مفقود' });
      if (!(stars >= 1 && stars <= 5)) return send(res, 400, { error: 'اختر تقييمًا من 1 إلى 5 نجوم' });
      const s = (data.sales || []).find((x) => x.receiptToken === token);
      if (!s) return send(res, 404, { error: 'الفاتورة غير موجودة' });
      const existing = data.ratings.find((r) => r.saleId === s.id);
      if (existing) {
        existing.stars = stars;
        existing.comment = comment;
        existing.at = new Date().toISOString();
      } else {
        data.ratings.unshift({
          id: crypto.randomUUID(),
          saleId: s.id,
          saleNo: s.no,
          customer: s.customer || 'عميل',
          stars,
          comment,
          at: new Date().toISOString(),
        });
      }
      save();
      return send(res, 200, { ok: true, stars, comment });
    }
    if (p === '/api/public/lead' && method === 'POST') {
      const b = await readJson(req);
      const name = clean(b.name, 100);
      const phone = clean(b.phone, 32);
      const businessType = clean(b.businessType, 40) || 'general';
      const plan = clean(b.plan, 40) || 'pro';
      const note = clean(b.note, 400);
      if (!name || !phone || phone.replace(/\D/g, '').length < 8) {
        return send(res, 400, { error: 'يرجى كتابة الاسم ورقم هاتف/واتساب صحيح' });
      }
      const lead = {
        id: crypto.randomUUID(),
        name,
        phone,
        businessType,
        plan,
        note,
        status: 'new',
        at: new Date().toISOString(),
      };
      data.leads.unshift(lead);
      if (data.leads.length > 500) data.leads.length = 500;
      save();
      return send(res, 201, { ok: true, leadId: lead.id });
    }
    if (p === '/api/public/bundles' && method === 'GET') {
      const bundles = data.settings.storefrontEnabled === false ? [] : (data.bundles || []).filter((b) => b.active !== false).map((b) => {
        const items = (b.items || []).map((it) => {
          const pr = product(it.productId);
          return pr ? { productId: pr.id, name: pr.name, qty: it.qty, unitPrice: pr.price } : null;
        }).filter(Boolean);
        const regularTotal = r2(items.reduce((s, i) => s + i.qty * i.unitPrice, 0));
        return { id: b.id, name: b.name, description: b.description || '', price: r2(b.price), regularTotal, saving: r2(Math.max(0, regularTotal - b.price)), items };
      });
      return send(res, 200, { bundles });
    }
    return false;
  };
}
