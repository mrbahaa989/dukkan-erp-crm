// Public storefront customer accounts (isolated from staff/owner sessions),
// saved addresses, order history, 1-click reorder, and Paymob online checkout.
import crypto from 'node:crypto';
import {
  hashPasswordAsync,
  verifyPasswordAsync,
  createServerSession,
  verifyServerSession,
  revokeServerSession,
  revokeUserSessions,
  parseCookies,
  RateLimiter,
  BackoffLimiter,
} from './auth.js';
import { cookie, clientIp, originOf } from './http.js';
import { ensureGrowthState, getEffectivePrice } from './growth-suite.js';
import { round2 as r2, round3 as r3, toMinor, fromMinor } from './money.js';
import { evaluateCoupon, makeToken, makeOrderCode } from './commerce-helpers.js';
import { getPaymobConfig, createPaymobIntention, verifyPaymobHmac, isPaymobEventFresh, validatePaymobAmountCurrency } from './saas-paymob.js';

export const CUSTOMER_COOKIE = 'dukkan_customer_session';

function normalizePhone(raw) {
  const digits = String(raw || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return '';
  return digits;
}

function phoneTail(raw) {
  const d = normalizePhone(raw);
  return d ? d.slice(-9) : '';
}

function ensureStoreAccountState(data) {
  if (!Array.isArray(data.storeAccounts)) data.storeAccounts = [];
  if (!Array.isArray(data.storeSessions)) data.storeSessions = [];
}

function sanitizeAccount(acct) {
  return {
    id: acct.id,
    name: acct.name,
    phone: acct.phone,
    email: acct.email || '',
    partyId: acct.partyId || null,
    addresses: Array.isArray(acct.addresses) ? acct.addresses : [],
    createdAt: acct.createdAt,
  };
}

export function getActiveStoreCustomer(req, data) {
  ensureStoreAccountState(data);
  const cookies = parseCookies(req.headers?.cookie || '');
  const rawToken = cookies[CUSTOMER_COOKIE] || '';
  const authHeader = String(req.headers?.authorization || '');
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const token = rawToken || bearer;
  if (!token) return null;
  const hit = verifyServerSession(data.storeSessions, token, {
    isValid: (uid) => data.storeAccounts.some((a) => a.id === uid && a.active !== false),
  });
  if (!hit) return null;
  const acct = data.storeAccounts.find((a) => a.id === hit.uid && a.active !== false);
  return acct ? { account: acct, token, sessionId: hit.session?.id || '' } : null;
}

/** @param {any} data @param {any} b @param {any} clean @param {any} [account] */
function buildValidatedOrder(data, b, clean, account = null) {
  const customerName = clean(b.customerName || account?.name || '', 100);
  const phone = clean(b.phone || account?.phone || '', 32);
  const address = clean(b.address, 240);
  const note = clean(b.note, 300);
  if (!customerName || !phone || !normalizePhone(phone)) {
    return { error: 'يرجى إدخال الاسم ورقم هاتف صحيح لإتمام الطلب', status: 400 };
  }
  const rawItems = Array.isArray(b.items) ? b.items : [];
  if (!rawItems.length) return { error: 'سلة التسوق فارغة', status: 400 };
  const items = [];
  for (const it of rawItems) {
    if (it.bundleId) {
      const bd = (data.bundles || []).find((x) => x.id === it.bundleId && x.active !== false);
      if (!bd) continue;
      const qty = Math.max(1, Math.min(99, Math.floor(Number(it.qty) || 1)));
      items.push({ bundleId: bd.id, name: bd.name, qty, price: r2(bd.price), isBundle: true });
      continue;
    }
    const pr = (data.products || []).find((x) => x.id === it.productId && x.active !== false && x.public !== false);
    if (!pr) continue;
    const qty = Math.max(0.001, Math.min(999, r3(it.qty || 1)));
    items.push({ productId: pr.id, name: pr.name, qty, price: getEffectivePrice(pr) });
  }
  if (!items.length) return { error: 'لم يتم العثور على منتجات صالحة في الطلب', status: 400 };

  const subtotalMinor = items.reduce((s, i) => s + toMinor(i.qty * i.price), 0);
  const subtotal = fromMinor(subtotalMinor);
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
  const netBeforeDelivery = fromMinor(Math.max(0, subtotalMinor - toMinor(couponDiscount)));
  let deliveryFee = Math.max(0, r2(data.settings.deliveryFee || 0));
  let zoneName = '';
  /** @type {number | null} */
  let etaMinutes = null;
  if (zone) {
    zoneName = zone.name;
    etaMinutes = Number(zone.etaMinutes) || 45;
    deliveryFee = zone.freeOver > 0 && netBeforeDelivery >= zone.freeOver ? 0 : Math.max(0, r2(zone.fee));
  }
  const total = fromMinor(Math.max(0, toMinor(netBeforeDelivery) + toMinor(deliveryFee)));
  return {
    customerName,
    phone,
    address,
    note,
    zoneId: zone?.id || '',
    zoneName,
    etaMinutes,
    items,
    subtotal,
    couponDiscount,
    couponCode,
    deliveryFee,
    total,
  };
}

function checkSameOriginIfPresent(req) {
  if (!req.headers.origin) return true;
  try {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    return new URL(req.headers.origin).host === host;
  } catch {
    return false;
  }
}

export function createStoreCustomerHandler({ data, clean, send, readJson, save, recordAudit, env = process.env, fetchImpl = globalThis.fetch, trustProxy = false }) {
  ensureStoreAccountState(data);
  const registerLimiter = new RateLimiter(10, 15 * 60_000);
  const loginLimiter = new BackoffLimiter({ freeAttempts: 5, baseDelayMs: 2000, maxDelayMs: 120_000 });
  const paymobLimiter = new RateLimiter(15, 10 * 60_000);

  return async function handleStoreCustomer(req, res, url, p, method) {
    ensureStoreAccountState(data);

    // Public storefront feature configuration (no secrets exposed)
    if (p === '/api/public/store/config' && method === 'GET') {
      const cfg = getPaymobConfig(env);
      return send(res, 200, {
        paymobEnabled: cfg.configured,
        customerAccountsEnabled: true,
        currency: data.settings.currency || 'جنيه',
      });
    }

    // Paymob processed-transaction webhook (server-side HMAC-SHA512 verified)
    if (p === '/api/public/webhooks/paymob' && method === 'POST') {
      const cfg = getPaymobConfig(env);
      if (!cfg.configured) {
        return send(res, 503, { error: 'Paymob not configured' });
      }
      const body = await readJson(req);
      const tx = body?.obj && typeof body.obj === 'object' ? body.obj : null;
      const receivedHmac = url.searchParams.get('hmac') || req.headers['x-paymob-hmac'] || body?.hmac || '';
      if (!tx || !verifyPaymobHmac(tx, receivedHmac, cfg.hmacSecret)) {
        return send(res, 403, { error: 'Invalid webhook signature' });
      }
      if (!isPaymobEventFresh(tx)) {
        return send(res, 400, { error: 'Stale webhook event' });
      }
      const specialRef = String(tx.order?.merchant_order_id || tx.special_reference || '').trim();
      const extraOrderId = String(tx.payment_key_claims?.extra?.orderId || '').trim();
      const orderIdMatch = specialRef.match(/^DKORD-([\w-]+)$/);
      const order = orderIdMatch
        ? (data.orders || []).find((o) => o.id === orderIdMatch[1])
        : extraOrderId
          ? (data.orders || []).find((o) => o.id === extraOrderId)
          : (data.orders || []).find((o) => o.paymobRef && o.paymobRef === specialRef);
      if (!order) return send(res, 404, { error: 'Order not found' });
      if (order.paymentStatus === 'paid') return send(res, 200, { ok: true, idempotent: true });

      const expectedCents = toMinor(order.total);
      const success = Boolean(tx.success) && !Boolean(tx.pending) && !Boolean(tx.is_voided) && !Boolean(tx.is_refunded);
      if (!success) {
        order.paymentStatus = 'failed';
        order.history = Array.isArray(order.history) ? order.history : [];
        order.history.push({ status: order.status, at: new Date().toISOString(), note: 'لم يكتمل الدفع الإلكتروني عبر Paymob' });
        save();
        return send(res, 200, { ok: true, status: 'failed' });
      }
      const checkAmt = validatePaymobAmountCurrency(tx, expectedCents, 'EGP');
      if (!checkAmt.ok) {
        return send(res, 400, { error: checkAmt.reason === 'currency_mismatch' ? 'Currency mismatch' : 'Amount mismatch' });
      }
      order.paymentStatus = 'paid';
      order.paymentRef = String(tx.id || '');
      order.paidAt = new Date().toISOString();
      order.history = Array.isArray(order.history) ? order.history : [];
      order.history.push({ status: order.status, at: order.paidAt, note: `تم تأكيد الدفع الإلكتروني عبر Paymob (#${order.paymentRef})` });
      if (recordAudit) {
        recordAudit(data, { action: 'store.paymob.paid', entity: 'order', entityId: order.id, actor: 'paymob_webhook', after: { no: order.no, total: order.total, txId: order.paymentRef } });
      }
      save();
      return send(res, 200, { ok: true, status: 'paid' });
    }

    // Create online-payment storefront order via Paymob Intention v1
    if (p === '/api/public/order/paymob' && method === 'POST') {
      const ip = clientIp(req, trustProxy);
      if (paymobLimiter.blocked(ip)) return send(res, 429, { error: 'محاولات كثيرة، حاول بعد قليل.' });
      paymobLimiter.record(ip);
      const cfg = getPaymobConfig(env);
      if (!cfg.configured) {
        return send(res, 503, { error: 'الدفع الإلكتروني غير مفعل حاليًا. يمكنك الدفع عند الاستلام أو التحويل اليدوي.', code: 'paymob_not_configured' });
      }
      const b = await readJson(req);
      const active = getActiveStoreCustomer(req, data);
      const built = buildValidatedOrder(data, b, clean, active?.account || null);
      if (built.error) return send(res, built.status || 400, { error: built.error });

      if (!Array.isArray(data.orders)) data.orders = [];
      const nextNo = data.settings.nextOrderNo || 1;
      data.settings.nextOrderNo = nextNo + 1;
      const trackingToken = makeToken();
      const trackingCode = makeOrderCode('DK');
      const orderId = crypto.randomUUID();
      const merchantOrderId = `DKORD-${orderId}`;
      const order = {
        id: orderId,
        no: nextNo,
        trackingCode,
        trackingToken,
        source: 'storefront',
        accountId: active?.account?.id || null,
        status: 'new',
        customerName: built.customerName,
        phone: built.phone,
        address: built.address,
        note: built.note,
        zoneId: built.zoneId,
        zoneName: built.zoneName,
        etaMinutes: built.etaMinutes,
        paymentMethod: 'paymob',
        paymentStatus: 'pending_payment',
        paymentRef: '',
        paymobRef: merchantOrderId,
        items: built.items,
        unmatched: [],
        subtotal: built.subtotal,
        discount: built.couponDiscount,
        couponCode: built.couponCode,
        deliveryFee: built.deliveryFee,
        total: built.total,
        createdAt: new Date().toISOString(),
        history: [{ status: 'new', at: new Date().toISOString(), note: 'تم إنشاء الطلب وبانتظار الدفع الإلكتروني' }],
      };
      const origin = String(env.APP_URL || originOf(req)).replace(/\/+$/, '');
      const trackUrlPath = `/track?code=${encodeURIComponent(trackingCode)}&t=${encodeURIComponent(trackingToken)}`;
      const intent = await createPaymobIntention({
        env,
        fetchImpl,
        amountCents: toMinor(order.total),
        currency: 'EGP',
        merchantOrderId,
        itemName: `${data.settings.businessName || 'Dukkan'} Order #${order.no}`,
        customerEmail: active?.account?.email || 'customer@example.com',
        customerName: order.customerName,
        customerPhone: order.phone,
        redirectionUrl: `${origin}${trackUrlPath}`,
        notificationUrl: `${origin}/api/public/webhooks/paymob`,
        extras: { orderId: order.id, orderNo: order.no },
      });
      if (!intent.ok) {
        return send(res, intent.status || 502, { error: intent.error, code: intent.code });
      }
      order.paymobIntentionId = intent.intentionId || null;
      data.orders.unshift(order);
      save();
      return send(res, 201, {
        ok: true,
        orderNo: order.no,
        trackingCode: order.trackingCode,
        trackingToken: order.trackingToken,
        trackingUrl: trackUrlPath,
        checkoutUrl: intent.checkoutUrl,
        total: order.total,
        discount: order.discount,
        deliveryFee: order.deliveryFee,
        paymentMethod: 'paymob',
        paymentStatus: 'pending_payment',
      });
    }

    // Customer account endpoints
    if (!p.startsWith('/api/public/account/')) return false;

    if (p === '/api/public/account/register' && method === 'POST') {
      if (!checkSameOriginIfPresent(req)) return send(res, 403, { error: 'Cross-origin request refused' });
      const ip = clientIp(req, trustProxy);
      if (registerLimiter.blocked(ip)) return send(res, 429, { error: 'محاولات تسجيل كثيرة. حاول بعد قليل.' });
      registerLimiter.record(ip);
      const b = await readJson(req);
      const name = clean(b.name, 100);
      const phone = normalizePhone(b.phone);
      const email = clean(b.email, 120).toLowerCase();
      const password = String(b.password || '');
      if (!name) return send(res, 400, { error: 'الاسم الكامل مطلوب.' });
      if (!phone) return send(res, 400, { error: 'يرجى إدخال رقم هاتف صحيح (8 أرقام على الأقل).' });
      if (password.length < 6) return send(res, 400, { error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.' });
      const tail = phoneTail(phone);
      const exists = data.storeAccounts.find((a) => phoneTail(a.phone) === tail || (email && a.email && a.email === email));
      if (exists) return send(res, 409, { error: 'يوجد حساب مسجل بهذا الرقم أو البريد بالفعل. يمكنك تسجيل الدخول.' });

      const passwordHash = await hashPasswordAsync(password);
      // Link existing customer party record if one matches the phone
      const existingParty = (data.parties || []).find((x) => x.type === 'customer' && x.active !== false && phoneTail(x.phone) === tail);
      const account = {
        id: crypto.randomUUID(),
        name,
        phone,
        email,
        passwordHash,
        partyId: existingParty?.id || null,
        addresses: [],
        active: true,
        createdAt: new Date().toISOString(),
      };
      data.storeAccounts.push(account);
      const token = createServerSession(data.storeSessions, account.id, { ttlDays: 30, role: 'customer', ua: String(req.headers['user-agent'] || '').slice(0, 120), maxSessions: 1000 });
      save();
      return send(res, 201, { ok: true, account: sanitizeAccount(account) }, { 'set-cookie': cookie(req, CUSTOMER_COOKIE, token, 30 * 86400, '/', env) });
    }

    if (p === '/api/public/account/login' && method === 'POST') {
      if (!checkSameOriginIfPresent(req)) return send(res, 403, { error: 'Cross-origin request refused' });
      const b = await readJson(req);
      const phone = normalizePhone(b.phone);
      const email = clean(b.identifier || b.email || '', 120).toLowerCase();
      const password = String(b.password || '');
      const key = `${clientIp(req, trustProxy)}:${phone || email}`;
      const waitMs = loginLimiter.retryAfterMs(key);
      if (waitMs > 0) {
        const retryAfterSec = Math.max(1, Math.ceil(waitMs / 1000));
        return send(res, 429, { error: 'محاولات دخول خاطئة متعددة. حاول لاحقًا.', retryAfterSec }, { 'retry-after': String(retryAfterSec) });
      }
      const tail = phone ? phoneTail(phone) : '';
      const account = data.storeAccounts.find((a) => a.active !== false && ((tail && phoneTail(a.phone) === tail) || (email && a.email && a.email === email)));
      const ok = account && await verifyPasswordAsync(password, account.passwordHash);
      if (!ok) {
        loginLimiter.record(key);
        return send(res, 401, { error: 'بيانات الدخول غير صحيحة.' });
      }
      loginLimiter.reset(key);
      const token = createServerSession(data.storeSessions, account.id, { ttlDays: 30, role: 'customer', ua: String(req.headers['user-agent'] || '').slice(0, 120), maxSessions: 1000 });
      save();
      return send(res, 200, { ok: true, account: sanitizeAccount(account) }, { 'set-cookie': cookie(req, CUSTOMER_COOKIE, token, 30 * 86400, '/', env) });
    }

    if (p === '/api/public/account/logout' && method === 'POST') {
      const active = getActiveStoreCustomer(req, data);
      if (active) {
        revokeServerSession(data.storeSessions, active.token);
        save();
      }
      return send(res, 200, { ok: true }, { 'set-cookie': cookie(req, CUSTOMER_COOKIE, '', 0, '/', env) });
    }

    const active = getActiveStoreCustomer(req, data);
    if (!active) return send(res, 401, { error: 'يرجى تسجيل الدخول لحسابك أولًا.' });
    const acct = active.account;

    if (p === '/api/public/account/me' && method === 'GET') {
      return send(res, 200, {
        ok: true,
        account: sanitizeAccount(acct),
        paymobEnabled: getPaymobConfig(env).configured,
      });
    }

    if (p === '/api/public/account/profile' && method === 'PUT') {
      const b = await readJson(req);
      if (b.name !== undefined) {
        const nm = clean(b.name, 100);
        if (!nm) return send(res, 400, { error: 'الاسم مطلوب.' });
        acct.name = nm;
      }
      if (b.email !== undefined) acct.email = clean(b.email, 120).toLowerCase();
      acct.updatedAt = new Date().toISOString();
      save();
      return send(res, 200, { ok: true, account: sanitizeAccount(acct) });
    }

    if ((p === '/api/public/account/delete' && method === 'POST') || (p === '/api/public/account' && method === 'DELETE')) {
      const b = await readJson(req);
      const pw = String(b.password || '');
      if (!pw) return send(res, 400, { error: 'يرجى إدخال كلمة المرور لتأكيد حذف الحساب.' });
      const ok = await verifyPasswordAsync(pw, acct.passwordHash);
      if (!ok) return send(res, 403, { error: 'كلمة المرور غير صحيحة.' });
      const acctId = acct.id;
      if (Array.isArray(data.orders)) {
        for (const o of data.orders) {
          if (o && o.accountId === acctId) {
            o.accountId = null;
            o.customerName = 'عميل محذوف';
            o.phone = '';
            o.address = '';
            o.note = '';
            o.anonymizedAt = new Date().toISOString();
          }
        }
      }
      revokeUserSessions(data.storeSessions, acctId);
      data.storeAccounts = (data.storeAccounts || []).filter((x) => x.id !== acctId);
      save();
      return send(res, 200, { ok: true, deleted: true }, { 'set-cookie': cookie(req, CUSTOMER_COOKIE, '', 0, '/', env) });
    }

    if (p === '/api/public/account/addresses' && method === 'POST') {
      const b = await readJson(req);
      const label = clean(b.label, 40) || 'المنزل';
      const address = clean(b.address, 240);
      if (!address) return send(res, 400, { error: 'اكتب تفاصيل العنوان أولًا.' });
      if (!Array.isArray(acct.addresses)) acct.addresses = [];
      if (acct.addresses.length >= 10) return send(res, 400, { error: 'وصلت للحد الأقصى للعناوين المحفوظة (10).' });
      const makeDefault = Boolean(b.isDefault) || acct.addresses.length === 0;
      if (makeDefault) acct.addresses.forEach((x) => { x.isDefault = false; });
      const entry = {
        id: crypto.randomUUID(),
        label,
        address,
        zoneId: clean(b.zoneId, 80),
        note: clean(b.note, 200),
        isDefault: makeDefault,
        createdAt: new Date().toISOString(),
      };
      acct.addresses.push(entry);
      save();
      return send(res, 201, { ok: true, address: entry, addresses: acct.addresses });
    }

    let m;
    if ((m = p.match(/^\/api\/public\/account\/addresses\/([\w-]+)\/default$/)) && method === 'PUT') {
      if (!Array.isArray(acct.addresses)) acct.addresses = [];
      const hit = acct.addresses.find((x) => x.id === m[1]);
      if (!hit) return send(res, 404, { error: 'العنوان غير موجود.' });
      acct.addresses.forEach((x) => { x.isDefault = x.id === hit.id; });
      save();
      return send(res, 200, { ok: true, addresses: acct.addresses });
    }

    if ((m = p.match(/^\/api\/public\/account\/addresses\/([\w-]+)$/)) && method === 'DELETE') {
      if (!Array.isArray(acct.addresses)) acct.addresses = [];
      const idx = acct.addresses.findIndex((x) => x.id === m[1]);
      if (idx === -1) return send(res, 404, { error: 'العنوان غير موجود.' });
      const [removed] = acct.addresses.splice(idx, 1);
      if (removed?.isDefault && acct.addresses.length > 0) acct.addresses[0].isDefault = true;
      save();
      return send(res, 200, { ok: true, addresses: acct.addresses });
    }

    if (p === '/api/public/account/orders' && method === 'GET') {
      const orders = (data.orders || [])
        .filter((o) => o.accountId === acct.id)
        .slice(0, 50)
        .map((o) => ({
          id: o.id,
          no: o.no,
          trackingCode: o.trackingCode,
          trackingUrl: o.trackingToken ? `/track?code=${encodeURIComponent(o.trackingCode)}&t=${encodeURIComponent(o.trackingToken)}` : '',
          status: o.status,
          paymentMethod: o.paymentMethod || 'cod',
          paymentStatus: o.paymentStatus || (o.paymentMethod === 'cod' ? 'cod' : 'pending_verification'),
          paymentRef: o.paymentRef || '',
          subtotal: o.subtotal ?? o.total,
          discount: o.discount || 0,
          deliveryFee: o.deliveryFee || 0,
          total: o.total,
          zoneName: o.zoneName || '',
          createdAt: o.createdAt,
          items: (o.items || []).map((i) => ({ productId: i.productId || '', bundleId: i.bundleId || '', name: i.name, qty: i.qty, price: i.price, isBundle: Boolean(i.isBundle) })),
        }));
      return send(res, 200, { ok: true, orders });
    }

    if (p === '/api/public/account/reorder' && method === 'POST') {
      const b = await readJson(req);
      const order = (data.orders || []).find((o) => o.id === b.orderId && o.accountId === acct.id);
      if (!order) return send(res, 404, { error: 'الطلب غير موجود.' });
      const cartItems = [];
      const warnings = [];
      for (const it of order.items || []) {
        if (it.bundleId) {
          const bd = (data.bundles || []).find((x) => x.id === it.bundleId && x.active !== false);
          if (!bd) { warnings.push(`الباقة «${it.name}» لم تعد متاحة.`); continue; }
          const curPrice = r2(bd.price);
          if (Math.abs(curPrice - r2(it.price)) > 0.01) warnings.push(`تغير سعر «${bd.name}» إلى ${curPrice}.`);
          cartItems.push({ bundleId: bd.id, key: `b:${bd.id}`, name: bd.name, qty: Math.max(1, Number(it.qty) || 1), price: curPrice, isBundle: true });
          continue;
        }
        const pr = (data.products || []).find((x) => x.id === it.productId && x.active !== false && x.public !== false);
        if (!pr) { warnings.push(`المنتج «${it.name}» غير متاح حاليًا.`); continue; }
        if (pr.stock <= 0 && !data.settings.allowNegative) { warnings.push(`نفدت كمية «${pr.name}» حاليًا.`); continue; }
        const curPrice = getEffectivePrice(pr);
        if (Math.abs(curPrice - r2(it.price)) > 0.01) warnings.push(`تغير سعر «${pr.name}» من ${it.price} إلى ${curPrice}.`);
        cartItems.push({ id: pr.id, productId: pr.id, key: `p:${pr.id}`, name: pr.name, qty: Math.max(1, Number(it.qty) || 1), price: curPrice, imageUrl: pr.imageUrl || '', unit: pr.unit || '' });
      }
      if (!cartItems.length) return send(res, 400, { error: 'لم تعد أي من منتجات هذا الطلب متاحة حاليًا.', warnings });
      return send(res, 200, { ok: true, items: cartItems, warnings });
    }

    return send(res, 404, { error: 'Not found' });
  };
}
