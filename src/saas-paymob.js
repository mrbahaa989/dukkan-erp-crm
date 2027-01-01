// Paymob Egypt Intention API (v1) client and HMAC-SHA512 webhook verifier.
// All secrets are read exclusively from process.env; never hardcoded or exposed to clients.
import crypto from 'node:crypto';

const DEFAULT_PAYMOB_BASE_URL = 'https://accept.paymob.com';

// Exact lexicographically ordered transaction keys required by Paymob HMAC-SHA512 verification.
export const PAYMOB_HMAC_KEYS = Object.freeze([
  'amount_cents',
  'created_at',
  'currency',
  'error_occured',
  'has_parent_transaction',
  'id',
  'integration_id',
  'is_3d_secure',
  'is_auth',
  'is_capture',
  'is_refunded',
  'is_standalone_payment',
  'is_voided',
  'order',
  'owner',
  'pending',
  'source_data.pan',
  'source_data.sub_type',
  'source_data.type',
  'success',
]);

export function getPaymobConfig(env = process.env) {
  const secretKey = String(env.PAYMOB_SECRET_KEY || '').trim();
  const publicKey = String(env.PAYMOB_PUBLIC_KEY || '').trim();
  const hmacSecret = String(env.PAYMOB_HMAC_SECRET || '').trim();
  const baseUrl = String(env.PAYMOB_BASE_URL || DEFAULT_PAYMOB_BASE_URL).trim().replace(/\/+$/, '');
  const integrationIds = String(env.PAYMOB_INTEGRATION_IDS || '')
    .split(',')
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  const configured = Boolean(secretKey && publicKey && hmacSecret && integrationIds.length > 0);
  return { configured, secretKey, publicKey, hmacSecret, baseUrl, integrationIds };
}

function getNestedValue(obj, keyPath) {
  const parts = keyPath.split('.');
  let cur = obj;
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object') return '';
    cur = cur[part];
  }
  if (cur === null || cur === undefined) return '';
  if (typeof cur === 'object' && cur.id !== undefined) return String(cur.id);
  if (typeof cur === 'boolean') return cur ? 'true' : 'false';
  return String(cur);
}

/**
 * Verifies a Paymob processed-transaction webhook payload using HMAC-SHA512
 * over Paymob's lexicographically ordered fields with timing-safe comparison.
 */
export function verifyPaymobHmac(transactionObj, receivedHmac, hmacSecret) {
  if (!transactionObj || typeof transactionObj !== 'object') return false;
  const sigHex = String(receivedHmac || '').trim().toLowerCase();
  const secret = String(hmacSecret || '').trim();
  if (!sigHex || !secret || !/^[0-9a-f]{128}$/.test(sigHex)) return false;

  const concatenated = PAYMOB_HMAC_KEYS.map((k) => getNestedValue(transactionObj, k)).join('');
  const expectedHex = crypto.createHmac('sha512', secret).update(concatenated).digest('hex');

  const a = Buffer.from(sigHex, 'hex');
  const b = Buffer.from(expectedHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Guards against replayed webhooks with stale or implausibly future timestamps.
 * Returns true if created_at is absent (some test payloads omit it) or within bounds.
 */
export function isPaymobEventFresh(transactionObj, { maxAgeSec = 86_400, maxFutureSec = 600, nowMs = Date.now() } = {}) {
  const raw = transactionObj?.created_at;
  if (!raw) return true;
  const ts = Date.parse(String(raw));
  if (!Number.isFinite(ts)) return false;
  const deltaSec = (nowMs - ts) / 1000;
  return deltaSec <= maxAgeSec && deltaSec >= -maxFutureSec;
}

/**
 * Confirms paid amount_cents and currency match the expected order/subscription.
 */
export function validatePaymobAmountCurrency(transactionObj, expectedAmountCents, expectedCurrency = 'EGP') {
  const paidCents = Math.round(Number(transactionObj?.amount_cents ?? NaN));
  const wantCents = Math.round(Number(expectedAmountCents ?? NaN));
  if (!Number.isFinite(paidCents) || !Number.isFinite(wantCents) || paidCents !== wantCents) {
    return { ok: false, reason: 'amount_mismatch' };
  }
  const gotCur = String(transactionObj?.currency || expectedCurrency).trim().toUpperCase();
  const wantCur = String(expectedCurrency || 'EGP').trim().toUpperCase();
  if (gotCur !== wantCur) {
    return { ok: false, reason: 'currency_mismatch' };
  }
  return { ok: true };
}


/**
 * Creates a Paymob unified checkout Intention and returns the hosted checkout URL.
 */
export async function createPaymobIntention({
  env = process.env,
  fetchImpl = globalThis.fetch,
  amountCents,
  currency = 'EGP',
  merchantOrderId,
  itemName,
  customerEmail,
  customerName,
  customerPhone,
  redirectionUrl,
  notificationUrl,
  extras = {},
}) {
  const cfg = getPaymobConfig(env);
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      code: 'paymob_not_configured',
      error: 'بوابة Paymob غير مهيأة بعد على الخادم. يمكنك رفع إثبات تحويل يدوي (إنستاباي / محفظة / بنك) الآن.',
    };
  }
  const safeNameParts = String(customerName || 'Dukkan Owner').trim().split(/\s+/);
  const firstName = safeNameParts[0] || 'Dukkan';
  const lastName = safeNameParts.slice(1).join(' ') || 'Owner';
  const phone = String(customerPhone || '').replace(/[^\d+]/g, '') || '+201000000000';

  const payload = {
    amount: Math.round(Number(amountCents)),
    currency,
    payment_methods: cfg.integrationIds,
    items: [
      {
        name: String(itemName || 'Dukkan ERP Subscription').slice(0, 80),
        amount: Math.round(Number(amountCents)),
        description: String(itemName || 'SaaS Subscription').slice(0, 120),
        quantity: 1,
      },
    ],
    billing_data: {
      apartment: 'NA',
      first_name: firstName.slice(0, 50),
      last_name: lastName.slice(0, 50),
      street: 'NA',
      building: 'NA',
      phone_number: phone,
      city: 'Cairo',
      country: 'EG',
      email: String(customerEmail || 'owner@example.com').slice(0, 120),
      floor: 'NA',
      state: 'NA',
    },
    special_reference: String(merchantOrderId || '').slice(0, 100),
    extras,
    ...(redirectionUrl ? { redirection_url: redirectionUrl } : {}),
    ...(notificationUrl ? { notification_url: notificationUrl } : {}),
  };

  try {
    const res = await fetchImpl(`${cfg.baseUrl}/v1/intention/`, {
      method: 'POST',
      headers: {
        authorization: `Token ${cfg.secretKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.client_secret) {
      return {
        ok: false,
        status: 502,
        code: 'paymob_error',
        error: json.detail || json.message || `تعذر إنشاء جلسة الدفع من Paymob (HTTP ${res.status}).`,
      };
    }
    const checkoutUrl = `${cfg.baseUrl}/unifiedcheckout/?publicKey=${encodeURIComponent(cfg.publicKey)}&clientSecret=${encodeURIComponent(json.client_secret)}`;
    return {
      ok: true,
      intentionId: json.id || null,
      clientSecret: json.client_secret,
      checkoutUrl,
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      code: 'paymob_unreachable',
      error: err.message || 'تعذر الاتصال ببوابة Paymob حاليًا.',
    };
  }
}
