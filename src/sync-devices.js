// Paired POS sync device registration, branch scoping, QR/6-digit pairing codes,
// listing, revocation, and timing-safe token verification.
import crypto from 'node:crypto';

const clean = (v, max = 120) => String(v ?? '').trim().slice(0, max);
const hashSecret = (token) => crypto.createHash('sha256').update(String(token || '')).digest('hex');

export const PAIRING_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_PAIRING_ATTEMPTS = 5;

export function ensureSyncState(data) {
  data.syncEvents ||= [];
  data.syncDevices ||= [];
  data.syncPairingCodes ||= [];
  data.syncCursor ||= 0;
  return data;
}

export function registerSyncDevice(data, { deviceId = '', label = '', role = 'cashier', perms = ['sell'], warehouseId = '', createdBy = 'owner' } = {}) {
  ensureSyncState(data);
  const id = clean(deviceId || `pos-${crypto.randomBytes(4).toString('hex')}`, 80);
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(id)) {
    return { ok: false, error: 'معرّف الجهاز يجب أن يكون 8 إلى 80 حرفًا إنجليزيًا أو رقمًا أو - أو _.' };
  }
  const rawToken = `dkdev_${crypto.randomBytes(24).toString('base64url')}`;
  const tokenHash = hashSecret(rawToken);
  const nowIso = new Date().toISOString();
  const safePerms = Array.isArray(perms) ? [...new Set(perms.filter((x) => typeof x === 'string' && x.length > 0))] : ['sell'];
  if (!safePerms.includes('sell')) safePerms.push('sell');
  const cleanWhId = clean(warehouseId, 80) || '';

  let rec = data.syncDevices.find((d) => d.id === id);
  if (rec) {
    rec.label = clean(label || rec.label || id, 80);
    rec.role = clean(role || 'cashier', 40);
    rec.perms = safePerms;
    rec.warehouseId = cleanWhId || rec.warehouseId || '';
    rec.tokenHash = tokenHash;
    rec.revoked = false;
    rec.rotatedAt = nowIso;
    rec.createdBy = createdBy;
  } else {
    rec = {
      id, label: clean(label || id, 80), role: clean(role || 'cashier', 40),
      perms: safePerms, warehouseId: cleanWhId, tokenHash, revoked: false, createdBy,
      firstSeenAt: nowIso, lastSeenAt: nowIso, lastCursor: data.syncCursor || 0,
    };
    data.syncDevices.push(rec);
  }
  return {
    ok: true,
    token: rawToken,
    device: {
      id: rec.id, label: rec.label, role: rec.role, perms: rec.perms,
      warehouseId: rec.warehouseId || '',
      revoked: false, firstSeenAt: rec.firstSeenAt, lastSeenAt: rec.lastSeenAt,
      lastCursor: rec.lastCursor || 0,
    },
  };
}

export function createPairingCode(data, { label = '', role = 'cashier', perms = ['sell'], warehouseId = '', createdBy = 'owner', now = Date.now() } = {}) {
  ensureSyncState(data);
  // Prune expired or consumed codes older than 24h
  data.syncPairingCodes = data.syncPairingCodes.filter((c) => c && (c.expiresAt > now - 864e5));

  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = hashSecret(code);
  const id = `pair-${crypto.randomUUID()}`;
  const safePerms = Array.isArray(perms) ? [...new Set(perms.filter((x) => typeof x === 'string' && x.length > 0))] : ['sell'];
  if (!safePerms.includes('sell')) safePerms.push('sell');

  const rec = {
    id,
    codeHash,
    label: clean(label || 'جهاز كاشير جديد', 80),
    role: clean(role || 'cashier', 40),
    perms: safePerms,
    warehouseId: clean(warehouseId, 80),
    createdBy: clean(createdBy, 60),
    createdAt: now,
    expiresAt: now + PAIRING_CODE_TTL_MS,
    usedAt: null,
    deviceId: null,
    attempts: 0,
  };
  data.syncPairingCodes.unshift(rec);
  if (data.syncPairingCodes.length > 50) data.syncPairingCodes.length = 50;

  return {
    ok: true,
    id: rec.id,
    code,
    label: rec.label,
    role: rec.role,
    perms: rec.perms,
    warehouseId: rec.warehouseId,
    expiresAt: new Date(rec.expiresAt).toISOString(),
  };
}

export function listActivePairingCodes(data, now = Date.now()) {
  ensureSyncState(data);
  return data.syncPairingCodes
    .filter((c) => c && !c.usedAt && c.expiresAt > now)
    .map((c) => ({
      id: c.id,
      label: c.label,
      role: c.role,
      perms: c.perms,
      warehouseId: c.warehouseId || '',
      createdAt: new Date(c.createdAt).toISOString(),
      expiresAt: new Date(c.expiresAt).toISOString(),
    }));
}

export function revokePairingCode(data, id) {
  ensureSyncState(data);
  const idx = data.syncPairingCodes.findIndex((c) => c && c.id === id && !c.usedAt);
  if (idx < 0) return false;
  data.syncPairingCodes.splice(idx, 1);
  return true;
}

export function claimPairingCode(data, { code = '', deviceId = '', label = '', now = Date.now() } = {}) {
  ensureSyncState(data);
  const rawCode = String(code || '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(rawCode)) {
    return { ok: false, status: 400, error: 'أدخل كود إقران مكونًا من 6 أرقام.' };
  }
  const givenHash = Buffer.from(hashSecret(rawCode), 'hex');
  const active = data.syncPairingCodes.filter((c) => c && !c.usedAt && c.expiresAt > now);
  /** @type {any} */
  let matched = null;
  for (const c of active) {
    const stored = Buffer.from(String(c.codeHash || ''), 'hex');
    if (stored.length === givenHash.length && crypto.timingSafeEqual(stored, givenHash)) {
      matched = c;
      break;
    }
  }
  if (!matched) {
    return { ok: false, status: 401, error: 'كود الإقران غير صحيح أو منتهي الصلاحية.' };
  }
  if ((matched.attempts || 0) >= MAX_PAIRING_ATTEMPTS) {
    matched.usedAt = now;
    return { ok: false, status: 429, error: 'تم استهلاك محاولات هذا الكود، اطلب كودًا جديدًا من المالك.' };
  }

  const finalLabel = clean(label || matched.label || 'جهاز كاشير', 80);
  const registered = registerSyncDevice(data, {
    deviceId: deviceId || undefined,
    label: finalLabel,
    role: matched.role,
    perms: matched.perms,
    warehouseId: matched.warehouseId || '',
    createdBy: matched.createdBy || 'pairing',
  });
  if (!registered.ok || !registered.device) return { ok: false, status: 400, error: registered.error };

  matched.usedAt = now;
  matched.deviceId = registered.device.id;
  return {
    ok: true,
    token: registered.token,
    device: registered.device,
  };
}

export function listSyncDevices(data) {
  ensureSyncState(data);
  return data.syncDevices.map((d) => ({
    id: d.id, label: d.label || d.id, role: d.role || 'cashier',
    perms: Array.isArray(d.perms) ? d.perms : ['sell'],
    warehouseId: d.warehouseId || '',
    paired: Boolean(d.tokenHash), revoked: Boolean(d.revoked),
    firstSeenAt: d.firstSeenAt || null, lastSeenAt: d.lastSeenAt || null,
    lastCursor: d.lastCursor || 0, lastActor: d.lastActor || null,
  }));
}

export function revokeSyncDevice(data, deviceId) {
  ensureSyncState(data);
  const rec = data.syncDevices.find((d) => d.id === deviceId);
  if (!rec) return null;
  rec.revoked = true;
  rec.revokedAt = new Date().toISOString();
  // A rep phone keeps the hash so the server can still prove itself and then answer "revoked".
  if (!rec.repId) delete rec.tokenHash;
  return { id: rec.id, revoked: true, revokedAt: rec.revokedAt };
}

export function verifySyncDeviceToken(data, token) {
  ensureSyncState(data);
  const raw = String(token || '').trim();
  if (!raw || raw.length < 16 || raw.length > 200) return null;
  const given = Buffer.from(hashSecret(raw), 'hex');
  for (const d of data.syncDevices) {
    if (!d || d.revoked || !d.tokenHash) continue;
    const stored = Buffer.from(String(d.tokenHash), 'hex');
    if (stored.length === given.length && crypto.timingSafeEqual(stored, given)) {
      return {
        id: d.id,
        label: d.label || d.id,
        role: d.role || 'cashier',
        perms: Array.isArray(d.perms) ? d.perms : ['sell'],
        warehouseId: d.warehouseId || '',
      };
    }
  }
  return null;
}
