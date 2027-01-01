// Dukkan HQ HTTP route handlers.
// Handles:
//   - POST /api/hq/heartbeat (authenticated by per-instance scrypt-hashed bearer token)
//   - /api/saas/admin/hq/* (authenticated by super-admin session + sameOriginOk)
import crypto from 'node:crypto';
import { send, readJson, clientIp } from './http.js';
import { RateLimiter } from './auth.js';

function createKeySigner(env = process.env) {
  const rawPem = String(env.HQ_PRIVATE_KEY_PEM || env.LICENSE_PRIVATE_KEY_PEM || '').trim();
  if (!rawPem) return null;
  try {
    const keyObj = crypto.createPrivateKey(rawPem.includes('BEGIN') ? rawPem : rawPem.replace(/\\n/g, '\n'));
    return {
      signPolicy(policyObj) {
        const payloadB64 = Buffer.from(JSON.stringify(policyObj)).toString('base64url');
        const sigB64 = crypto.sign(null, Buffer.from(payloadB64), keyObj).toString('base64url');
        return { payload: payloadB64, signature: sigB64, alg: 'Ed25519' };
      },
      signLicense(payloadObj) {
        const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
        const sigB64 = crypto.sign(null, Buffer.from(payloadB64), keyObj).toString('base64url');
        return `${payloadB64}.${sigB64}`;
      },
    };
  } catch {
    return null;
  }
}

export function createHqHandlers({ hqStore, env = process.env, isAdminAuthed, sameOriginOk }) {
  const trustProxy = env.TRUST_PROXY === 'true';
  const hbLimiter = new RateLimiter(60, 60_000); // max 60 heartbeats/min per IP
  const signer = createKeySigner(env);
  const signPolicy = signer ? (p) => signer.signPolicy(p) : null;

  function extractBearer(req) {
    const h = String(req.headers.authorization || req.headers['x-hq-token'] || '').trim();
    if (h.toLowerCase().startsWith('bearer ')) return h.slice(7).trim();
    return h;
  }

  return async function handleHq(req, res, url, p, method) {
    // 1. Public/instance-token heartbeat ingestion
    if (p === '/api/hq/heartbeat' && method === 'POST') {
      const ip = clientIp(req, trustProxy);
      if (hbLimiter.blocked(ip)) {
        send(res, 429, { error: 'Rate limit exceeded' });
        return true;
      }
      const token = extractBearer(req);
      const instance = hqStore.authenticateInstance(token);
      if (!instance) {
        hbLimiter.record(ip);
        send(res, 401, { error: 'Invalid instance token' });
        return true;
      }
      const body = await readJson(req);
      const result = hqStore.recordHeartbeat(instance, body, ip);
      const signedPolicy = signPolicy ? signPolicy(result.policy) : null;
      send(res, 200, {
        ...result,
        ...(signedPolicy ? { signedPolicy } : {}),
      });
      return true;
    }

    // 2. Super-admin HQ console routes
    if (!p.startsWith('/api/saas/admin/hq/')) return false;

    if (method !== 'GET' && !sameOriginOk(req)) {
      send(res, 403, { error: 'Cross-origin request refused' });
      return true;
    }
    if (!isAdminAuthed(req)) {
      send(res, 401, { error: 'يلزم تسجيل الدخول كمدير منصة.' });
      return true;
    }

    if (p === '/api/saas/admin/hq/overview' && method === 'GET') {
      send(res, 200, hqStore.getOverview());
      return true;
    }

    if (p === '/api/saas/admin/hq/instances' && method === 'GET') {
      send(res, 200, { instances: hqStore.listInstances() });
      return true;
    }

    if (p === '/api/saas/admin/hq/instances' && method === 'POST') {
      const body = await readJson(req);
      const out = hqStore.createInstance(body, 'hq-admin');
      if (!out.ok) {
        send(res, out.status || 400, { error: out.error });
        return true;
      }
      send(res, 201, out);
      return true;
    }

    let m;
    if ((m = p.match(/^\/api\/saas\/admin\/hq\/instances\/([\w-]+)$/))) {
      const id = m[1];
      if (method === 'GET') {
        const detail = hqStore.getInstanceDetail(id);
        if (!detail) { send(res, 404, { error: 'النسخة غير موجودة.' }); return true; }
        send(res, 200, detail);
        return true;
      }
      if (method === 'PATCH') {
        const body = await readJson(req);
        const updated = hqStore.updateInstance(id, body, 'hq-admin');
        if (!updated) { send(res, 404, { error: 'النسخة غير موجودة.' }); return true; }
        send(res, 200, { ok: true, instance: updated });
        return true;
      }
      if (method === 'DELETE') {
        const ok = hqStore.deleteInstance(id, 'hq-admin');
        if (!ok) { send(res, 404, { error: 'النسخة غير موجودة.' }); return true; }
        send(res, 200, { ok: true });
        return true;
      }
    }

    if ((m = p.match(/^\/api\/saas\/admin\/hq\/instances\/([\w-]+)\/token\/rotate$/)) && method === 'POST') {
      const out = hqStore.rotateToken(m[1], 'hq-admin');
      if (!out) { send(res, 404, { error: 'النسخة غير موجودة.' }); return true; }
      send(res, 200, { ok: true, ...out });
      return true;
    }

    if ((m = p.match(/^\/api\/saas\/admin\/hq\/instances\/([\w-]+)\/command$/)) && method === 'POST') {
      const body = await readJson(req);
      const out = hqStore.queueCommand(m[1], String(body.type || ''), body.payload || {}, 'hq-admin');
      if (!out.ok) { send(res, out.status || 400, { error: out.error }); return true; }
      send(res, 201, out);
      return true;
    }

    if (p === '/api/saas/admin/hq/errors' && method === 'GET') {
      const includeResolved = url.searchParams.get('all') === '1';
      send(res, 200, { errors: hqStore.listErrors({ includeResolved }) });
      return true;
    }

    if ((m = p.match(/^\/api\/saas\/admin\/hq\/errors\/([\w-]+)\/resolve$/)) && method === 'POST') {
      const out = hqStore.resolveError(m[1], 'hq-admin');
      if (!out) { send(res, 404, { error: 'التنبيه غير موجود.' }); return true; }
      send(res, 200, out);
      return true;
    }

    if (p === '/api/saas/admin/hq/broadcasts' && method === 'GET') {
      send(res, 200, { broadcasts: hqStore.listBroadcasts() });
      return true;
    }

    if (p === '/api/saas/admin/hq/broadcasts' && method === 'POST') {
      const body = await readJson(req);
      const out = hqStore.createBroadcast(body, 'hq-admin');
      if (!out.ok) { send(res, out.status || 400, { error: out.error }); return true; }
      send(res, 201, out);
      return true;
    }

    if ((m = p.match(/^\/api\/saas\/admin\/hq\/broadcasts\/([\w-]+)$/)) && method === 'DELETE') {
      hqStore.deleteBroadcast(m[1], 'hq-admin');
      send(res, 200, { ok: true });
      return true;
    }

    if (p === '/api/saas/admin/hq/audit' && method === 'GET') {
      send(res, 200, { audit: hqStore.listAudit(80) });
      return true;
    }

    if (p === '/api/saas/admin/hq/licenses' && method === 'GET') {
      send(res, 200, {
        serverSigningEnabled: Boolean(signer),
        licenses: hqStore.listLicenses(120),
      });
      return true;
    }

    if (p === '/api/saas/admin/hq/licenses/issue' && method === 'POST') {
      const body = await readJson(req);
      const id = `LIC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const shopName = String(body.shopName || body.shop || '').trim().slice(0, 120);
      if (!shopName) {
        send(res, 400, { error: 'اسم المحل أو العميل مطلوب.' });
        return true;
      }
      const storeCode = String(body.storeCode || '').trim().toUpperCase().slice(0, 40);
      const plan = String(body.plan || 'enterprise').toLowerCase();
      const days = Math.max(1, Math.min(3650, Math.floor(Number(body.days) || 365)));
      const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
      const maxBranches = Number(body.maxBranches) > 0 ? Math.floor(Number(body.maxBranches)) : null;
      const maxUsers = Number(body.maxUsers) > 0 ? Math.floor(Number(body.maxUsers)) : null;
      const payload = {
        id,
        shop: shopName,
        ...(storeCode ? { storeCode } : {}),
        plan,
        issuedAt: new Date().toISOString(),
        expires: expiresAt,
        ...(maxBranches ? { maxBranches } : {}),
        ...(maxUsers ? { maxUsers } : {}),
      };
      const signedKey = signer ? signer.signLicense(payload) : null;
      const status = signedKey ? 'issued' : 'pending_sign';
      const signedPreview = signedKey ? `${signedKey.slice(0, 28)}...${signedKey.slice(-10)}` : '';
      const out = hqStore.recordLicense({
        id, shopName, storeCode, plan, status, days, expiresAt,
        maxBranches, maxUsers, signedPreview, payload, note: body.note || '',
      }, 'hq-admin');
      if (!out.ok) {
        send(res, out.status || 400, { error: out.error });
        return true;
      }
      const cliArgs = [
        'node scripts/license-keygen.mjs sign',
        '--key ./owner-secrets/dukkan-license-private.pem',
        `--id "${id}"`,
        `--shop "${shopName.replace(/"/g, '\\"')}"`,
        ...(storeCode ? [`--store-code "${storeCode}"`] : []),
        `--plan ${plan}`,
        `--days ${days}`,
        ...(maxBranches ? [`--max-branches ${maxBranches}`] : []),
        ...(maxUsers ? [`--max-users ${maxUsers}`] : []),
      ].join(' ');
      send(res, 201, {
        ok: true,
        license: out.license,
        serverSigned: Boolean(signedKey),
        ...(signedKey ? { licenseKey: signedKey } : {}),
        cliCommand: cliArgs,
      });
      return true;
    }

    if ((m = p.match(/^\/api\/saas\/admin\/hq\/licenses\/([\w-]+)\/revoke$/)) && method === 'POST') {
      const out = hqStore.revokeLicense(m[1], 'hq-admin');
      if (!out) {
        send(res, 404, { error: 'سجل الترخيص غير موجود.' });
        return true;
      }
      send(res, 200, out);
      return true;
    }

    send(res, 404, { error: 'HQ route not found' });
    return true;
  };
}
