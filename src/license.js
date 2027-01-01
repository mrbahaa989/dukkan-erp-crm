// Offline + hardened license verification:
// - Ed25519 asymmetric signature verification ("payload.signature")
// - Store binding check (storeCode) to prevent cross-shop key cloning
// - Local revocation list enforcement (data.revokedLicenseIds)
// - Monotonic clock-rollback detection (data.meta.lastSeenAt + HMAC seal)
// - Optional remote license server verification (LICENSE_SERVER_URL)
// NOTE — Honest licensing decision:
// This self-hosted Node.js edition runs on customer-controlled hardware.
// - Local mode (default): Ed25519 signature + store binding + revocation list +
//   monotonic clock guard + per-install HMAC integrity seal protect against
//   accidental corruption, casual editing, and key copying between shops.
//   It does NOT claim unbreakable protection against a skilled local administrator
//   with full access to the server source code and database.
// - Strong enforcement mode: configure LICENSE_SERVER_URL to verify licenses
//   online against your remote vendor server.
import crypto from 'node:crypto';
import { isSafePublicUrl } from './net-safety.js';

const PUBLIC_KEY = 'MCowBQYDK2VwAyEA4x8lQBk9XRSk4DcG4zqiRumbsJ0mL3JMY80BLwuDeKA=';
export const TRIAL_DAYS = 30;
const CLOCK_SKEW_TOLERANCE_MS = 24 * 3600 * 1000; // Allow 24h timezone/NTP skew

const pub = () => crypto.createPublicKey({ key: Buffer.from(PUBLIC_KEY, 'base64'), format: 'der', type: 'spki' });

function sealSecret(data, env = process.env) {
  const fromEnv = String(env.LICENSE_INTEGRITY_SECRET || '').trim();
  if (fromEnv) return fromEnv;
  const perInstall = String(data?.meta?.licenseSealSecret || '').trim();
  if (perInstall) return perInstall;
  const metaSecret = String(data?.meta?.secret || '').trim();
  return metaSecret || null;
}

export function computeLicenseSeal(data, env = process.env) {
  const secret = sealSecret(data, env);
  if (!secret) return null;
  const payload = JSON.stringify({
    createdAt: data?.meta?.createdAt || '',
    lastSeenAt: data?.meta?.lastSeenAt || '',
    storeCode: data?.settings?.storeCode || '',
    key: data?.license?.key || '',
    revoked: Array.isArray(data?.revokedLicenseIds) ? [...data.revokedLicenseIds].sort() : [],
  });
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function ensureLicenseMeta(data, now = Date.now(), env = process.env) {
  data.meta ||= {};
  if (!data.meta.createdAt) data.meta.createdAt = new Date(now).toISOString();
  if (!String(env.LICENSE_INTEGRITY_SECRET || '').trim() && !data.meta.licenseSealSecret && !data.meta.secret) {
    data.meta.licenseSealSecret = crypto.randomBytes(32).toString('hex');
  }
  if (!Array.isArray(data.revokedLicenseIds)) data.revokedLicenseIds = [];
  data.settings ||= {};
  if (!data.settings.storeCode) {
    data.settings.storeCode = `STR-${crypto.createHash('sha256').update(String(data.meta.licenseSealSecret || data.meta.secret || '') + String(data.meta.createdAt)).digest('hex').slice(0, 6).toUpperCase()}`;
  }
  const lastMs = Date.parse(data.meta.lastSeenAt || '') || 0;
  if (now > lastMs) {
    data.meta.lastSeenAt = new Date(now).toISOString();
  }
  data.meta.licenseSeal = computeLicenseSeal(data, env);
  return data;
}

/** @returns {Record<string, any>|null} the payload when the signature is valid */
export function readKey(key) {
  try {
    const [payload, sig] = String(key || '').trim().split('.');
    if (!payload || !sig) return null;
    if (!crypto.verify(null, Buffer.from(payload), pub(), Buffer.from(sig, 'base64url'))) return null;
    return JSON.parse(Buffer.from(payload, 'base64url').toString());
  } catch {
    return null;
  }
}

export function isRevoked(data, licenseId) {
  if (!licenseId) return false;
  if (Array.isArray(data?.revokedLicenseIds) && data.revokedLicenseIds.includes(licenseId)) return true;
  if (Array.isArray(data?.issuedLicenses) && data.issuedLicenses.some((x) => x.id === licenseId && x.status === 'revoked')) return true;
  return false;
}

export function checkClockTamper(data, now = Date.now()) {
  const lastSeenMs = Date.parse(data?.meta?.lastSeenAt || '') || 0;
  if (lastSeenMs > 0 && now + CLOCK_SKEW_TOLERANCE_MS < lastSeenMs) {
    return {
      clockTampered: true,
      lastSeenAt: data.meta.lastSeenAt,
      skewHours: Math.round((lastSeenMs - now) / 36e5),
    };
  }
  return { clockTampered: false, lastSeenAt: data?.meta?.lastSeenAt || null, skewHours: 0 };
}

export function checkStoreBinding(data, parsedKey) {
  const keyStore = String(parsedKey?.storeCode || '').trim().toUpperCase();
  const localStore = String(data?.settings?.storeCode || '').trim().toUpperCase();
  if (!keyStore || !localStore) return { bound: true, storeCode: localStore || keyStore || null };
  return {
    bound: keyStore === localStore,
    storeCode: localStore,
    keyStoreCode: keyStore,
  };
}

/** Current license state from the saved key, store binding, revocation list, and monotonic clock. */
export function licenseState(data, now = Date.now(), env = process.env) {
  const clock = checkClockTamper(data, now);
  const sealExpected = data?.meta?.licenseSeal;
  const sealComputed = computeLicenseSeal(data, env);
  const sealValid = Boolean(sealComputed) && (!sealExpected || sealExpected === sealComputed);
  const storeCode = String(data?.settings?.storeCode || '').trim().toUpperCase() || null;
  const remoteConfigured = Boolean(String(env.LICENSE_SERVER_URL || '').trim());

  const k = data.license?.key ? readKey(data.license.key) : null;
  if (k) {
    if (isRevoked(data, k.id)) {
      return {
        status: 'expired',
        revoked: true,
        reason: 'تم إلغاء هذا الترخيص من قِبل المورّد.',
        id: k.id,
        customer: k.customer,
        plan: k.plan,
        daysLeft: 0,
        storeCode,
        isPerpetual: false,
        supportActive: false,
        remoteConfigured,
        hardening: { signature: 'Ed25519', storeBinding: true, revocationCheck: true, clockGuard: true, sealValid },
      };
    }
    const binding = checkStoreBinding(data, k);
    if (!binding.bound) {
      return {
        status: 'expired',
        storeMismatch: true,
        reason: `هذا المفتاح مخصص للمحل (${binding.keyStoreCode}) ولا يطابق كود هذا المحل (${binding.storeCode}).`,
        id: k.id,
        customer: k.customer,
        plan: k.plan,
        daysLeft: 0,
        storeCode,
        keyStoreCode: binding.keyStoreCode,
        isPerpetual: false,
        supportActive: false,
        remoteConfigured,
        hardening: { signature: 'Ed25519', storeBinding: true, revocationCheck: true, clockGuard: true, sealValid },
      };
    }
    const exp = k.expires ? Date.parse(k.expires) : null;
    const isPerpetual = !exp || k.duration === 'lifetime';
    const supportExp = k.supportExpires ? Date.parse(k.supportExpires) : null;
    const supportDaysLeft = supportExp ? Math.max(0, Math.ceil((supportExp - now) / 864e5)) : null;
    const supportActive = supportExp ? supportExp > now : false;
    const base = {
      customer: k.customer,
      plan: k.plan,
      duration: k.duration || (isPerpetual ? 'lifetime' : 'yearly'),
      isPerpetual,
      expires: k.expires || null,
      daysLeft: exp ? Math.max(0, Math.ceil((exp - now) / 864e5)) : null,
      supportExpires: k.supportExpires || null,
      supportActive,
      supportDaysLeft,
      storeCode,
      keyStoreCode: k.storeCode || null,
      id: k.id,
      remoteConfigured,
      hardening: { signature: 'Ed25519', storeBinding: true, revocationCheck: true, clockGuard: true, sealValid, clockTampered: clock.clockTampered },
    };
    if (clock.clockTampered && !isPerpetual) {
      return { status: 'expired', clockTampered: true, reason: 'تم اكتشاف رجوع غير طبيعي في ساعة الجهاز.', ...base, daysLeft: 0 };
    }
    if (!exp || exp > now) return { status: 'active', ...base };
    return { status: 'expired', ...base, daysLeft: 0 };
  }
  if (clock.clockTampered) {
    return {
      status: 'expired',
      trial: true,
      clockTampered: true,
      reason: 'تم اكتشاف رجوع غير طبيعي في ساعة الجهاز خلال الفترة التجريبية.',
      daysLeft: 0,
      storeCode,
      isPerpetual: false,
      supportActive: false,
      supportExpires: null,
      remoteConfigured,
      hardening: { signature: 'Ed25519', storeBinding: true, revocationCheck: true, clockGuard: true, sealValid, clockTampered: true },
    };
  }
  const start = Date.parse(data.meta?.createdAt || '') || now;
  const left = Math.ceil((start + TRIAL_DAYS * 864e5 - now) / 864e5);
  return left > 0
    ? {
      status: 'trial',
      daysLeft: left,
      storeCode,
      isPerpetual: false,
      supportActive: false,
      supportExpires: null,
      remoteConfigured,
      hardening: { signature: 'Ed25519', storeBinding: true, revocationCheck: true, clockGuard: true, sealValid, clockTampered: false },
    }
    : {
      status: 'expired',
      daysLeft: 0,
      trial: true,
      storeCode,
      isPerpetual: false,
      supportActive: false,
      supportExpires: null,
      remoteConfigured,
      hardening: { signature: 'Ed25519', storeBinding: true, revocationCheck: true, clockGuard: true, sealValid, clockTampered: false },
    };
}

/** Optional online license verification against a remote vendor license server. */
export async function verifyRemoteLicense({ key, storeCode, env = process.env, fetchImpl = globalThis.fetch }) {
  const baseUrl = String(env.LICENSE_SERVER_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl) return { configured: false, ok: false, reason: 'لم يُضبط خادم التحقق عن بُعد (LICENSE_SERVER_URL).' };
  if (!isSafePublicUrl(baseUrl, { allowLocal: env.NODE_ENV !== 'production' })) {
    return { configured: true, ok: false, reason: 'رابط خادم الترخيص غير مسموح به.' };
  }
  try {
    const res = await fetchImpl(`${baseUrl}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key, storeCode }),
      signal: AbortSignal.timeout(8000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { configured: true, ok: false, status: res.status, reason: json.error || `HTTP ${res.status}` };
    return { configured: true, ok: Boolean(json.valid), revoked: Boolean(json.revoked), payload: json.payload || null };
  } catch (e) {
    return { configured: true, ok: false, offline: true, reason: e.message || 'تعذر الوصول إلى خادم الترخيص.' };
  }
}
