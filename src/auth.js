import crypto from 'node:crypto';

const SESSION_DAYS = 30;

function scryptAsync(password, salt, keylen) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, (err, derived) => (err ? reject(err) : resolve(derived)));
  });
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export async function hashPasswordAsync(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = (await scryptAsync(password, salt, 64)).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password, admin) {
  if (!admin) return false;
  const hash = crypto.scryptSync(password, admin.salt, 64);
  const expected = Buffer.from(admin.hash, 'hex');
  return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
}

export async function verifyPasswordAsync(password, admin) {
  if (!admin) return false;
  const hash = await scryptAsync(password, admin.salt, 64);
  const expected = Buffer.from(admin.hash, 'hex');
  return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
}

export function createSession(secret, passwordHash, uid = 'owner') {
  // Legacy HMAC token helper (kept for compatibility; live HTTP auth uses server-side sessions).
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + SESSION_DAYS * 864e5, u: uid, v: passwordHash.slice(0, 16) })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function hashSessionToken(secretPart) {
  return crypto.createHash('sha256').update(String(secretPart || '')).digest('hex');
}

export function pruneSessions(sessions, now = Date.now(), maxSessions = 500) {
  if (!Array.isArray(sessions)) return [];
  for (let i = sessions.length - 1; i >= 0; i--) {
    const s = sessions[i];
    if (!s || !s.id || !s.tokenHash || !(Number(s.expiresAt) > now)) {
      sessions.splice(i, 1);
    }
  }
  if (sessions.length > maxSessions) {
    sessions.sort((a, b) => (Number(a.lastSeenAt || a.createdAt) || 0) - (Number(b.lastSeenAt || b.createdAt) || 0));
    sessions.splice(0, sessions.length - maxSessions);
  }
  return sessions;
}

export function createServerSession(sessions, uid = 'owner', { ttlDays = SESSION_DAYS, role = '', ua = '', now = Date.now(), maxSessions = 500 } = {}) {
  pruneSessions(sessions, now, maxSessions - 1);
  const id = crypto.randomBytes(12).toString('base64url');
  const secret = crypto.randomBytes(24).toString('base64url');
  const record = {
    id,
    tokenHash: hashSessionToken(secret),
    uid: String(uid || 'owner'),
    role: String(role || (uid === 'owner' ? 'owner' : 'staff')),
    createdAt: now,
    lastSeenAt: now,
    expiresAt: now + ttlDays * 864e5,
    ua: String(ua || '').slice(0, 120),
  };
  sessions.push(record);
  return `${id}.${secret}`;
}

/**
 * @param {any[]} sessions
 * @param {string | undefined | null} token
 * @param {{ now?: number, isValid?: ((uid: string, rec: any) => boolean) | null }} [opts]
 */
export function verifyServerSession(sessions, token, { now = Date.now(), isValid = null } = {}) {
  if (!Array.isArray(sessions) || !token || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const id = token.slice(0, dot);
  const secret = token.slice(dot + 1);
  if (!id || !secret || secret.length < 16) return null;
  const rec = sessions.find((s) => s && s.id === id);
  if (!rec || !(Number(rec.expiresAt) > now)) return null;
  const given = Buffer.from(hashSessionToken(secret), 'hex');
  const expected = Buffer.from(String(rec.tokenHash || ''), 'hex');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  if (typeof isValid === 'function' && !isValid(rec.uid, rec)) return null;
  return { uid: rec.uid, session: rec };
}

export function revokeServerSession(sessions, token) {
  if (!Array.isArray(sessions) || !token || typeof token !== 'string') return false;
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const id = token.slice(0, dot);
  const idx = sessions.findIndex((s) => s && s.id === id);
  if (idx < 0) return false;
  sessions.splice(idx, 1);
  return true;
}

export function revokeUserSessions(sessions, uid, keepId = null) {
  if (!Array.isArray(sessions)) return 0;
  let removed = 0;
  for (let i = sessions.length - 1; i >= 0; i--) {
    const s = sessions[i];
    if (s && s.uid === uid && (!keepId || s.id !== keepId)) {
      sessions.splice(i, 1);
      removed += 1;
    }
  }
  return removed;
}

export function revokeAllSessions(sessions, keepId = null) {
  if (!Array.isArray(sessions)) return 0;
  let removed = 0;
  for (let i = sessions.length - 1; i >= 0; i--) {
    const s = sessions[i];
    if (!keepId || !s || s.id !== keepId) {
      sessions.splice(i, 1);
      removed += 1;
    }
  }
  return removed;
}

/**
 * @param hashFor (uid) => password hash of that user, or null
 * @returns the user id ('owner' or a staff id) or null
 */
export function checkSession(secret, token, hashFor) {
  if (!token) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    const uid = data.u || 'owner';
    const hash = hashFor(uid);
    return hash && data.exp > Date.now() && data.v === hash.slice(0, 16) ? uid : null;
  } catch {
    return null;
  }
}

export function parseCookies(header) {
  const out = {};
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const raw = part.slice(i + 1).trim();
    // A malformed cookie (even one set by another app on this host) must not turn every request into a 500.
    try { out[part.slice(0, i).trim()] = decodeURIComponent(raw); } catch { out[part.slice(0, i).trim()] = raw; }
  }
  return out;
}

// Bounds memory by dropping the oldest entries. Never wipes everything: that would let an attacker
// flood made-up names to erase the lock on a real account. Locked entries are kept while possible.
/** @param {Map<any, any>} map @param {(v: any) => boolean} [keep] @param {number} [max] */
function trim(map, keep = (_v) => false, max = 10000) {
  if (map.size <= max) return;
  for (const [k, v] of map) {
    if (map.size <= max * 0.9) return;
    if (!keep(v)) map.delete(k);
  }
  for (const k of map.keys()) {
    if (map.size <= max) return;
    map.delete(k);
  }
}

// Simple fixed-window limiter keyed by IP (or anything else).
export class RateLimiter {
  constructor(limit, windowMs) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.hits = new Map();
  }
  allow(key) {
    const now = Date.now();
    let h = this.hits.get(key);
    if (!h || now - h.start > this.windowMs) {
      h = { start: now, count: 0 };
      this.hits.set(key, h);
    }
    h.count += 1;
    trim(this.hits);
    return h.count <= this.limit;
  }
  // Failure-only counting: `blocked` asks without consuming a slot, `record` adds one failed attempt.
  blocked(key) {
    const h = this.hits.get(key);
    return Boolean(h) && Date.now() - h.start <= this.windowMs && h.count >= this.limit;
  }
  record(key) {
    const now = Date.now();
    let h = this.hits.get(key);
    if (!h || now - h.start > this.windowMs) { h = { start: now, count: 0 }; this.hits.set(key, h); }
    h.count += 1;
    trim(this.hits);
  }
}

// Per-key limiter with exponential backoff after `freeAttempts` failed tries.
// Avoids global denial-of-service lockouts while stopping targeted brute force.
export class BackoffLimiter {
  constructor({ freeAttempts = 10, baseDelayMs = 30_000, maxDelayMs = 15 * 60_000, resetAfterMs = 30 * 60_000 } = {}) {
    this.freeAttempts = freeAttempts;
    this.baseDelayMs = baseDelayMs;
    this.maxDelayMs = maxDelayMs;
    this.resetAfterMs = resetAfterMs;
    this.state = new Map();
  }
  retryAfterMs(key, now = Date.now()) {
    const s = this.state.get(key);
    if (!s) return 0;
    if (now - s.lastFail > this.resetAfterMs && now >= s.lockedUntil) {
      this.state.delete(key);
      return 0;
    }
    return s.lockedUntil > now ? s.lockedUntil - now : 0;
  }
  blocked(key, now = Date.now()) {
    return this.retryAfterMs(key, now) > 0;
  }
  record(key, now = Date.now()) {
    let s = this.state.get(key);
    if (!s || (now - s.lastFail > this.resetAfterMs && now >= s.lockedUntil)) {
      s = { failures: 0, lastFail: now, lockedUntil: 0 };
      this.state.set(key, s);
    }
    s.failures += 1;
    s.lastFail = now;
    if (s.failures >= this.freeAttempts) {
      const exp = Math.max(0, s.failures - this.freeAttempts);
      const delay = Math.min(this.maxDelayMs, this.baseDelayMs * Math.pow(2, exp));
      s.lockedUntil = now + delay;
    }
    trim(this.state, (v) => v.lockedUntil > now);
    return s.lockedUntil > now ? s.lockedUntil - now : 0;
  }
  reset(key) {
    this.state.delete(key);
  }
}
