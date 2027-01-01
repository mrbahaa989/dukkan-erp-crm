// Setup, login, logout, Origin CSRF check, and device/rep pairing routes.
import crypto from 'node:crypto';
import { hashPasswordAsync, verifyPasswordAsync, revokeServerSession, parseCookies } from './auth.js';
import { send, readJson, clientIp, isDirectLocalRequest, cookie, VERSION } from './http.js';
import { recordAudit } from './audit-shifts.js';
import { claimPairingCode } from './sync-protocol.js';
import { loadDemoProfile, syncDemoBooks } from './demo-data.js';
import { ensureCommerce } from './commerce.js';
import { claimRepPairing, repServerProof, getRepAppRelease } from './rep-security.js';
import { defaultData, PROFILE_DEFAULTS, passwordProblem, clean } from './app-bootstrap.js';

const SMALL_BODY = 64 * 1024;
const ALLOWED_TYPES = [
  'general',
  'spice_shop',
  'mini_market',
  'supermarket',
  'hypermarket',
  'wholesale',
  'retail_wholesale',
  'restaurant',
  'cafe',
  'pharmacy',
  'clothing',
  'electronics',
  'hardware',
  'bookshop',
  'auto_parts',
];
const ALLOWED_MODES = ['piece', 'weight', 'volume', 'wholesale', 'retail', 'dine_in', 'takeaway', 'delivery'];
const ALLOWED_DEMOS = ['supermarket', 'restaurant', 'spice_shop', 'retail_electronics'];

export function createAuthRoutesHandler({
  data,
  env,
  setupToken,
  trustProxy,
  setupLimiter,
  userLoginLimiter,
  ipUserLoginLimiter,
  pairingLimiter,
  pairingGlobal,
  loginInFlight,
  whoIs,
  actorInfo,
  newSession,
  getBooks,
  flush,
}) {
  return async function handleAuthAndPairing(req, res, url, p, method) {
    if (p === '/api/session' && method === 'GET') {
      const who = whoIs(req);
      send(res, 200, {
        needsSetup: !data.admin,
        authed: Boolean(who),
        role: who === 'owner' ? 'owner' : who ? 'staff' : null,
        me: who ? { name: actorInfo(who)?.name, label: actorInfo(who)?.label, perms: actorInfo(who)?.perms } : null,
        staffEnabled: Boolean(data.meta.staffPinHash) || data.users.some((u) => u.active !== false),
        setupTokenRequired: Boolean(setupToken),
        setupLocalOnly: !setupToken,
        version: VERSION,
        demo: null,
      });
      return true;
    }

    if (p === '/api/setup' && method === 'POST') {
      if (data.admin) {
        send(res, 409, { error: 'Already set up' });
        return true;
      }
      if (!(req.headers['content-type'] || '').includes('application/json')) {
        send(res, 415, { error: 'Send JSON' });
        return true;
      }
      if (req.headers.origin) {
        let same = false;
        try {
          const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
            .split(',')[0]
            .trim();
          same = new URL(req.headers.origin).host === expectedHost;
        } catch {
          /* malformed */
        }
        if (!same) {
          send(res, 403, { error: 'Cross-origin request refused' });
          return true;
        }
      }
      const b = await readJson(req, SMALL_BODY);
      const ip = clientIp(req, trustProxy);
      if (setupToken) {
        const waitMs = setupLimiter.retryAfterMs(ip);
        if (waitMs > 0) {
          const retryAfterSec = Math.max(1, Math.ceil(waitMs / 1000));
          send(
            res,
            429,
            { error: 'Too many attempts. Try again later.', retryAfterSec },
            { 'retry-after': String(retryAfterSec) }
          );
          return true;
        }
        const given = Buffer.from(String(b.setupToken || ''));
        const want = Buffer.from(setupToken);
        if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
          const lockMs = setupLimiter.record(ip);
          const extra = lockMs > 0 ? { 'retry-after': String(Math.ceil(lockMs / 1000)) } : {};
          send(res, 403, { error: 'Wrong setup token' }, extra);
          return true;
        }
        setupLimiter.reset(ip);
      } else if (!isDirectLocalRequest(req)) {
        send(res, 403, {
          error:
            'تم إيقاف الإعداد عن بُعد لحماية النظام. اضبط متغير SETUP_TOKEN على الخادم أو افتح الإعداد الأول مباشرةً من localhost.',
        });
        return true;
      }
      const weak = passwordProblem(b.password);
      if (weak) {
        send(res, 400, { error: weak });
        return true;
      }
      const lang = b.lang === 'en' ? 'en' : 'ar';
      const businessType = ALLOWED_TYPES.includes(String(b.businessType || '')) ? String(b.businessType) : 'general';
      const businessSize = ['single_small', 'single_medium', 'single_large'].includes(String(b.businessSize || ''))
        ? String(b.businessSize)
        : 'single_large';
      const salesModes = Array.isArray(b.salesModes)
        ? [...new Set(b.salesModes.filter((x) => ALLOWED_MODES.includes(x)))]
        : ['piece', 'weight', 'wholesale'];
      const defaults = PROFILE_DEFAULTS[businessType] || {
        categories: defaultData(lang).settings.categories,
        units: defaultData(lang).settings.units,
      };
      Object.assign(data.settings, defaultData(lang).settings, {
        hookKey: data.settings.hookKey,
        businessName: clean(b.businessName, 80),
        timezone: clean(b.timezone, 60),
        businessType,
        businessSize,
        salesModes,
        categories: defaults.categories,
        units: defaults.units,
      });
      data.admin = await hashPasswordAsync(String(b.password));
      if (b.demoProfile && ALLOWED_DEMOS.includes(String(b.demoProfile))) {
        loadDemoProfile(data, String(b.demoProfile));
        ensureCommerce(data);
        syncDemoBooks(data, getBooks());
      }
      flush();
      send(res, 200, { ok: true }, { 'set-cookie': newSession(req, 'owner') });
      return true;
    }

    if (p === '/api/login' && method === 'POST') {
      const ip = clientIp(req, trustProxy);
      const b = await readJson(req, SMALL_BODY);
      const pw = String(b.password ?? b.pin ?? '');
      const username = clean(b.username || b.user || b.name || '', 40);
      if (!username) {
        send(res, 400, { error: 'Username is required' });
        return true;
      }
      const uNorm = username.toLowerCase();
      const userRateKey = `u:${uNorm}`;
      const ipUserRateKey = `iu:${ip}|${uNorm}`;
      const isOwnerName = uNorm === 'owner' || uNorm === 'المالك';
      const localOwner = isOwnerName && isDirectLocalRequest(req);
      const waitMs = Math.max(
        localOwner ? 0 : userLoginLimiter.retryAfterMs(userRateKey),
        ipUserLoginLimiter.retryAfterMs(ipUserRateKey)
      );
      if (waitMs > 0) {
        const retryAfterSec = Math.max(1, Math.ceil(waitMs / 1000));
        send(
          res,
          429,
          { error: `Too many attempts. Try again in ${retryAfterSec}s.`, retryAfterSec },
          { 'retry-after': String(retryAfterSec) }
        );
        return true;
      }
      const limits = [[ipUserLoginLimiter, ipUserRateKey]];
      if (!isOwnerName) limits.push([userLoginLimiter, userRateKey]);
      for (const [limiter, key] of limits) {
        const room = Math.max(1, limiter.freeAttempts - (limiter.state.get(key)?.failures || 0));
        if ((loginInFlight.get(key) || 0) >= room) {
          send(res, 429, { error: 'Another attempt is being checked. Try again.' }, { 'retry-after': '1' });
          return true;
        }
      }
      for (const [, key] of limits) loginInFlight.set(key, (loginInFlight.get(key) || 0) + 1);
      try {
        if (isOwnerName) {
          if (await verifyPasswordAsync(pw, data.admin)) {
            userLoginLimiter.reset(userRateKey);
            ipUserLoginLimiter.reset(ipUserRateKey);
            send(res, 200, { ok: true, role: 'owner' }, { 'set-cookie': newSession(req, 'owner') });
            return true;
          }
        } else {
          const matchedUser = data.users.find((u) => u.active !== false && u.name.trim().toLowerCase() === uNorm);
          if (matchedUser && /^\d{4,8}$/.test(pw) && (await verifyPasswordAsync(pw, matchedUser.pin))) {
            userLoginLimiter.reset(userRateKey);
            ipUserLoginLimiter.reset(ipUserRateKey);
            send(
              res,
              200,
              { ok: true, role: 'staff', user: matchedUser.name },
              { 'set-cookie': newSession(req, matchedUser.id) }
            );
            return true;
          }
          if (
            (uNorm === 'staff' || uNorm === 'كاشير') &&
            data.meta.staffPinHash &&
            (await verifyPasswordAsync(pw, data.meta.staffPinHash))
          ) {
            userLoginLimiter.reset(userRateKey);
            ipUserLoginLimiter.reset(ipUserRateKey);
            send(res, 200, { ok: true, role: 'staff' }, { 'set-cookie': newSession(req, 'staff') });
            return true;
          }
        }
        const nextWait = Math.max(userLoginLimiter.record(userRateKey), ipUserLoginLimiter.record(ipUserRateKey));
        const extra = nextWait > 0 ? { 'retry-after': String(Math.max(1, Math.ceil(nextWait / 1000))) } : {};
        send(res, 401, { error: 'Wrong username or password' }, extra);
        return true;
      } finally {
        for (const [, key] of limits) {
          const left = (loginInFlight.get(key) || 1) - 1;
          if (left > 0) loginInFlight.set(key, left);
          else loginInFlight.delete(key);
        }
      }
    }

    if (p === '/api/logout' && method === 'POST') {
      const revoked = revokeServerSession(data.sessions, parseCookies(req.headers.cookie).dukkan_session);
      if (revoked) flush();
      send(res, 200, { ok: true }, { 'set-cookie': cookie(req, 'dukkan_session', '', 0, '/', env) });
      return true;
    }

    if (p.startsWith('/api/') && method !== 'GET' && method !== 'HEAD' && req.headers.origin) {
      let sameOrigin = false;
      try {
        const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
          .split(',')[0]
          .trim();
        sameOrigin = new URL(req.headers.origin).host === expectedHost;
      } catch {
        /* malformed origin */
      }
      if (!sameOrigin) {
        send(res, 403, { error: 'Cross-origin request refused' });
        return true;
      }
    }

    if (p === '/api/sync/pair/claim' && method === 'POST') {
      if (!(req.headers['content-type'] || '').includes('application/json')) {
        send(res, 415, { error: 'Send JSON' });
        return true;
      }
      const b = await readJson(req, SMALL_BODY);
      const ip = clientIp(req, trustProxy);
      const waitMs = pairingGlobal.blocked('all') ? 10 * 60_000 : pairingLimiter.retryAfterMs(ip);
      if (waitMs > 0) {
        const retryAfterSec = Math.max(1, Math.ceil(waitMs / 1000));
        send(
          res,
          429,
          { error: `محاولات إقران كثيرة، حاول بعد ${retryAfterSec} ثانية.` },
          { 'retry-after': String(retryAfterSec) }
        );
        return true;
      }
      const claimed = claimPairingCode(data, { code: b.code, deviceId: b.deviceId, label: b.label });
      if (!claimed.ok) {
        if (claimed.status === 401) {
          pairingLimiter.record(ip);
          pairingGlobal.record('all');
        }
        send(res, claimed.status || 400, { error: claimed.error });
        return true;
      }
      pairingLimiter.reset(ip);
      recordAudit(data, {
        action: 'sync.device.pair_code_claimed',
        entity: 'syncDevice',
        entityId: claimed.device.id,
        actor: claimed.device.label || 'device',
        after: { role: claimed.device.role, warehouseId: claimed.device.warehouseId || null },
      });
      flush();
      send(res, 200, claimed);
      return true;
    }

    if (p === '/api/rep/hello' && method === 'GET') {
      const proof = repServerProof(data, url.searchParams.get('device') || '', url.searchParams.get('nonce') || '');
      if (proof) send(res, 200, { proof });
      else send(res, 404, { error: 'Unknown device' });
      return true;
    }
    if (p === '/api/public/rep-app-release' && method === 'GET') {
      send(res, 200, getRepAppRelease(env));
      return true;
    }
    if (p === '/api/rep/pair/claim' && method === 'POST') {
      const b = await readJson(req, SMALL_BODY);
      const ip = clientIp(req, trustProxy);
      const waitMs = pairingGlobal.blocked('all') ? 10 * 60_000 : pairingLimiter.retryAfterMs(ip);
      if (waitMs > 0) {
        const retryAfterSec = Math.max(1, Math.ceil(waitMs / 1000));
        send(
          res,
          429,
          { error: `محاولات ربط كثيرة، حاول بعد ${retryAfterSec} ثانية.` },
          { 'retry-after': String(retryAfterSec) }
        );
        return true;
      }
      if (!(req.headers['content-type'] || '').includes('application/json')) {
        send(res, 415, { error: 'Send JSON' });
        return true;
      }
      try {
        const out = await claimRepPairing(data, {
          code: b.code,
          pin: b.pin,
          deviceLabel: b.deviceLabel,
          deviceInfo: b.deviceInfo || null,
          appVersion: b.appVersion || '',
        });
        pairingLimiter.reset(ip);
        flush();
        send(res, 200, out);
      } catch (err) {
        if (err.status === 401) {
          pairingLimiter.record(ip);
          pairingGlobal.record('all');
        }
        send(res, err.status || 400, { error: err.message });
      }
      return true;
    }

    return false;
  };
}
