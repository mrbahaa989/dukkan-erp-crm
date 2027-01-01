// HTTP routes for SaaS self-serve onboarding, plan catalog, workspace routing,
// and platform super-admin console (/signup, /admin, /api/saas/*, /t/<slug>/*).
import crypto from 'node:crypto';
import path from 'node:path';
import { send, sendFile, readJson, clientIp, cookie, trustProxyMode, isDirectLocalRequest } from './http.js';
import { hashPasswordAsync, verifyPasswordAsync, parseCookies, BackoffLimiter } from './auth.js';
import { publicPlansList } from './saas-plans.js';
import { getPaymobConfig, verifyPaymobHmac, isPaymobEventFresh, validatePaymobAmountCurrency } from './saas-paymob.js';
import { dispatchDueReminders } from './saas-reminders.js';
import { isSafePublicUrl } from './net-safety.js';
import { createHqHandlers } from './hq-routes.js';
import { checkIntegrationsReadiness } from './integrations-readiness.js';

const ADMIN_COOKIE = 'dukkan_saas_admin';

function sameOriginOk(req) {
  if (!req.headers.origin) return true;
  try {
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    return new URL(req.headers.origin).host === expectedHost;
  } catch {
    return false;
  }
}

export function createSaasRouter({ manager, pubDir, env = process.env }) {
  const { registry } = manager;
  const trustProxy = trustProxyMode(env);
  const signupLimiter = new BackoffLimiter({ freeAttempts: 6, baseDelayMs: 60_000, maxDelayMs: 30 * 60_000, resetAfterMs: 60 * 60_000 });
  const adminLimiter = new BackoffLimiter({ freeAttempts: 5, baseDelayMs: 30_000, maxDelayMs: 15 * 60_000, resetAfterMs: 30 * 60_000 });

  const envAdminKey = () => String(env.SAAS_ADMIN_KEY || '').trim();
  const isAdminAuthed = (req) => {
    const token = parseCookies(req.headers.cookie)[ADMIN_COOKIE];
    return registry.verifyAdminSession(token);
  };
  const handleHq = manager.hqStore
    ? createHqHandlers({ hqStore: manager.hqStore, env, isAdminAuthed, sameOriginOk })
    : null;
  const tenantSessionCookie = (req, prefix, token) => {
    const base = cookie(req, 'dukkan_session', token, 7 * 86400, '/', env);
    return base.replace(/;\s*Path=[^;]*/i, '') + `; Path=${prefix}`;
  };

  /**
   * Handles SaaS routes. Returns true if handled, false if caller should fall through to single-tenant app.
   */
  return async function handleSaas(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const method = req.method === 'HEAD' ? 'GET' : req.method;

    // 1. Public SaaS pages
    if (p === '/signup' && method === 'GET') {
      sendFile(res, path.join(pubDir, 'signup.html'), {});
      return true;
    }
    if (p === '/admin' && method === 'GET') {
      sendFile(res, path.join(pubDir, 'saas-admin.html'), {});
      return true;
    }
    if ((p === '/privacy' || p === '/privacy/') && method === 'GET') {
      sendFile(res, path.join(pubDir, 'privacy.html'), {});
      return true;
    }
    if ((p === '/terms' || p === '/terms/') && method === 'GET') {
      sendFile(res, path.join(pubDir, 'terms.html'), {});
      return true;
    }
    if ((p === '/refund' || p === '/refund/') && method === 'GET') {
      sendFile(res, path.join(pubDir, 'refund.html'), {});
      return true;
    }
    if (env.SAAS_MODE === 'true' && p === '/' && method === 'GET') {
      sendFile(res, path.join(pubDir, 'landing.html'), {});
      return true;
    }

    // 2. Multi-tenant workspace routing (/t/<slug>/... or subdomain)
    const resolved = manager.resolveTenantFromRequest(req, p);
    if (resolved) {
      await manager.handleTenantRequest(req, res, resolved);
      return true;
    }

    // 2.5 Dukkan HQ fleet heartbeat API (/api/hq/heartbeat)
    if (p.startsWith('/api/hq/')) {
      if (handleHq && await handleHq(req, res, url, p, method)) return true;
      send(res, 404, { error: 'HQ route not found' });
      return true;
    }

    // 3. Public & platform SaaS APIs (/api/saas/*)
    if (!p.startsWith('/api/saas/')) return false;

    if (p === '/api/saas/plans' && method === 'GET') {
      send(res, 200, { plans: publicPlansList() });
      return true;
    }
    if (p === '/api/saas/check-slug' && method === 'GET') {
      send(res, 200, registry.checkSlugAvailability(url.searchParams.get('slug') || ''));
      return true;
    }
    if (p === '/api/saas/signup' && method === 'POST') {
      if (!sameOriginOk(req)) {
        send(res, 403, { error: 'Cross-origin request refused' });
        return true;
      }
      const ip = clientIp(req, trustProxy);
      const waitMs = signupLimiter.retryAfterMs(ip);
      if (waitMs > 0) {
        const retryAfterSec = Math.max(1, Math.ceil(waitMs / 1000));
        send(res, 429, { error: `محاولات كثيرة، حاول بعد ${retryAfterSec} ثانية.` }, { 'retry-after': String(retryAfterSec) });
        return true;
      }
      const body = await readJson(req);
      const result = await manager.provisionTenant({
        slug: body.slug,
        businessName: body.businessName,
        businessType: body.businessType,
        ownerEmail: body.email,
        phone: body.phone,
        password: body.password,
        plan: 'trial', // Self-serve always starts on free trial; upgrades happen via billing/admin
        billingCycle: body.billingCycle === 'yearly' ? 'yearly' : 'monthly',
        demoProfile: body.demoProfile,
        lang: body.lang,
        timezone: body.timezone,
      });
      if (!result.ok) {
        signupLimiter.record(ip);
        send(res, result.status || 400, { error: result.error });
        return true;
      }
      const prefix = `/t/${result.tenant.slug}`;
      send(res, 201, {
        ok: true,
        tenant: result.tenant,
        workspaceUrl: `${prefix}/`,
        storeUrl: `${prefix}/store`,
      }, { 'set-cookie': tenantSessionCookie(req, prefix, result.sessionToken) });
      return true;
    }

    // Paymob processed-transaction webhook (server-to-server; authenticated solely by HMAC-SHA512)
    if (p === '/api/saas/webhooks/paymob' && method === 'POST') {
      const cfg = getPaymobConfig(env);
      if (!cfg.hmacSecret) {
        send(res, 503, { error: 'Paymob HMAC secret is not configured.' });
        return true;
      }
      const chunks = [];
      let size = 0;
      for await (const ch of req) {
        size += ch.length;
        if (size > 256 * 1024) {
          send(res, 413, { error: 'Payload too large' });
          return true;
        }
        chunks.push(ch);
      }
      let payload = {};
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch {
        send(res, 400, { error: 'Invalid JSON' });
        return true;
      }
      const txn = payload && typeof payload.obj === 'object' && payload.obj ? payload.obj : payload;
      const receivedHmac = url.searchParams.get('hmac') || payload.hmac || '';
      if (!verifyPaymobHmac(txn, receivedHmac, cfg.hmacSecret)) {
        send(res, 401, { error: 'Invalid HMAC signature' });
        return true;
      }
      if (!isPaymobEventFresh(txn)) {
        send(res, 400, { error: 'Stale webhook event' });
        return true;
      }
      const merchantOrderId = String(
        txn?.order?.merchant_order_id
        || txn?.special_reference
        || txn?.extras?.paymentId
        || payload?.order?.merchant_order_id
        || ''
      ).trim();
      if (!merchantOrderId) {
        send(res, 400, { error: 'Missing merchant_order_id' });
        return true;
      }
      const isSuccess = Boolean(txn.success) && !txn.pending && !txn.error_occured;
      const existingPayment = registry.getPayment(merchantOrderId);
      if (isSuccess && existingPayment && existingPayment.status !== 'paid') {
        const amtCheck = validatePaymobAmountCurrency(txn, existingPayment.amountCents, existingPayment.currency || 'EGP');
        if (!amtCheck.ok) {
          send(res, 400, { error: amtCheck.reason === 'currency_mismatch' ? 'Currency mismatch' : 'Amount mismatch', code: amtCheck.reason });
          return true;
        }
      }
      const rawStatus = txn.pending ? 'pending' : (isSuccess ? 'paid' : 'failed');
      const out = registry.markPaymentResult(merchantOrderId, {
        success: isSuccess,
        providerTxnId: txn.id,
        rawStatus,
      });
      if (!out.ok) {
        send(res, out.status || 404, { error: out.error });
        return true;
      }
      send(res, 200, { ok: true, idempotent: Boolean(out.idempotent), status: out.payment.status });
      return true;
    }

    // ---- Super-Admin auth ----
    if (p === '/api/saas/admin/session' && method === 'GET') {
      const configured = Boolean(envAdminKey());
      const hasClaimed = Boolean(registry.getAdminPasswordHash());
      send(res, 200, {
        authed: isAdminAuthed(req),
        envKeyConfigured: configured,
        needsSetup: !configured && !hasClaimed,
        saasMode: env.SAAS_MODE === 'true',
      });
      return true;
    }
    if (p === '/api/saas/admin/setup' && method === 'POST') {
      if (!sameOriginOk(req)) { send(res, 403, { error: 'Cross-origin request refused' }); return true; }
      if (envAdminKey() || registry.getAdminPasswordHash()) {
        send(res, 409, { error: 'تم إعداد حساب مدير المنصة بالفعل.' });
        return true;
      }
      const body = await readJson(req);
      if (!isDirectLocalRequest(req)) {
        send(res, 403, { error: 'اضبط SAAS_ADMIN_KEY على الخادم، أو أنشئ حساب المدير من الجهاز نفسه.' });
        return true;
      }
      const pw = String(body.password || '');
      if (pw.length < 10) {
        send(res, 400, { error: 'كلمة سر مدير المنصة يجب أن تكون 10 أحرف على الأقل.' });
        return true;
      }
      registry.setAdminPasswordHash(await hashPasswordAsync(pw));
      const { token, maxAge } = registry.createAdminSession(req.headers['user-agent']);
      send(res, 200, { ok: true }, { 'set-cookie': cookie(req, ADMIN_COOKIE, token, maxAge, '/', env) });
      return true;
    }
    if (p === '/api/saas/admin/login' && method === 'POST') {
      if (!sameOriginOk(req)) { send(res, 403, { error: 'Cross-origin request refused' }); return true; }
      const body = await readJson(req);
      const ip = clientIp(req, trustProxy);
      const waitMs = adminLimiter.retryAfterMs(ip);
      const key = envAdminKey();
      if (waitMs > 0) {
        const retryAfterSec = Math.max(1, Math.ceil(waitMs / 1000));
        send(res, 429, { error: `محاولات كثيرة، انتظر ${retryAfterSec} ثانية.` }, { 'retry-after': String(retryAfterSec) });
        return true;
      }
      const pw = String(body.password || '');
      const envKey = key;
      adminLimiter.record(ip); // counted before the slow check; success resets it
      let ok = false;
      if (envKey) {
        const a = Buffer.from(pw);
        const b = Buffer.from(envKey);
        ok = a.length === b.length && crypto.timingSafeEqual(a, b);
      } else {
        const hash = registry.getAdminPasswordHash();
        if (hash) ok = await verifyPasswordAsync(pw, hash);
      }
      if (!ok) {
        const nextWait = adminLimiter.retryAfterMs(ip);
        const extra = nextWait > 0 ? { 'retry-after': String(Math.max(1, Math.ceil(nextWait / 1000))) } : {};
        send(res, 401, { error: 'بيانات الدخول غير صحيحة.' }, extra);
        return true;
      }
      adminLimiter.reset(ip);
      const { token, maxAge } = registry.createAdminSession(req.headers['user-agent']);
      send(res, 200, { ok: true }, { 'set-cookie': cookie(req, ADMIN_COOKIE, token, maxAge, '/', env) });
      return true;
    }
    if (p === '/api/saas/admin/logout' && method === 'POST') {
      const token = parseCookies(req.headers.cookie)[ADMIN_COOKIE];
      registry.revokeAdminSession(token);
      send(res, 200, { ok: true }, { 'set-cookie': cookie(req, ADMIN_COOKIE, '', 0, '/', env) });
      return true;
    }

    // ---- Protected Super-Admin routes ----
    if (p.startsWith('/api/saas/admin/hq/') && handleHq) {
      if (await handleHq(req, res, url, p, method)) return true;
    }
    if (p.startsWith('/api/saas/admin/')) {
      if (method !== 'GET' && !sameOriginOk(req)) {
        send(res, 403, { error: 'Cross-origin request refused' });
        return true;
      }
      if (!isAdminAuthed(req)) {
        send(res, 401, { error: 'يلزم تسجيل الدخول كمدير منصة.' });
        return true;
      }
      if (p === '/api/saas/admin/overview' && method === 'GET') {
        const summary = registry.getSummary();
        const tenants = registry.listTenants().map((t) => ({
          ...t,
          usage: manager.getTenantUsage(t.slug),
          backups: manager.getBackupHealth ? manager.getBackupHealth(t.slug) : { count: 0, latestAt: '', hasManifest: false },
        }));
        const upgradeRequests = registry.listUpgradeRequests().map(({ proofFile, ...restReq }) => ({
          ...restReq,
          hasProof: Boolean(proofFile),
        }));
        const reminderWebhookUrl = String(env.SAAS_REMINDER_WEBHOOK_URL || '').trim();
        send(res, 200, {
          summary: { ...summary, activeWorkspaces: manager.activeCount },
          plans: publicPlansList(),
          tenants,
          upgradeRequests,
          payments: registry.listPayments(50),
          paymentSettings: registry.getPaymentSettings(),
          paymobConfigured: getPaymobConfig(env).configured,
          integrations: checkIntegrationsReadiness(env),
          reminderWebhookConfigured: Boolean(
            reminderWebhookUrl && isSafePublicUrl(reminderWebhookUrl, { allowLocal: env.ALLOW_LOCAL_WEBHOOK === 'true' })
          ),
          events: registry.listEvents(30),
        });
        return true;
      }
      if (p === '/api/saas/admin/payment-settings' && method === 'PUT') {
        const body = await readJson(req);
        const updated = registry.updatePaymentSettings({
          instapayHandle: body.instapayHandle,
          vodafoneCashNumber: body.vodafoneCashNumber,
          bankAccountText: body.bankAccountText,
          instructions: body.instructions,
        });
        send(res, 200, { ok: true, paymentSettings: updated });
        return true;
      }
      if (p === '/api/saas/admin/reminders/run' && method === 'POST') {
        const result = await dispatchDueReminders({ registry, env });
        send(res, 200, { ok: true, ...result });
        return true;
      }
      if (p === '/api/saas/admin/backups/sweep' && method === 'POST') {
        const result = manager.sweepBackups ? await manager.sweepBackups() : { swept: 0, totalLoaded: 0, results: [] };
        send(res, 200, { ok: true, ...result });
        return true;
      }
      if (p === '/api/saas/admin/tenants' && method === 'POST') {
        const body = await readJson(req);
        const result = await manager.provisionTenant({
          slug: body.slug,
          businessName: body.businessName,
          businessType: body.businessType,
          ownerEmail: body.email,
          phone: body.phone,
          password: body.password,
          plan: body.plan || 'starter',
          billingCycle: body.billingCycle === 'yearly' ? 'yearly' : 'monthly',
          demoProfile: body.demoProfile,
        });
        if (!result.ok) { send(res, result.status || 400, { error: result.error }); return true; }
        send(res, 201, { ok: true, tenant: result.tenant });
        return true;
      }
      let m;
      if ((m = p.match(/^\/api\/saas\/admin\/proofs\/([\w-]+)$/)) && method === 'GET') {
        const item = registry.getUpgradeRequest(m[1]);
        if (!item || !item.proofFile) {
          send(res, 404, { error: 'الإيصال غير موجود.' });
          return true;
        }
        const file = manager.proofs?.read(item.proofFile);
        if (!file) {
          send(res, 404, { error: 'ملف الإيصال غير موجود.' });
          return true;
        }
        res.writeHead(200, {
          'content-type': file.mime,
          'content-length': file.buf.length,
          'x-content-type-options': 'nosniff',
          'cache-control': 'private, max-age=300',
        });
        res.end(req.method === 'HEAD' ? undefined : file.buf);
        return true;
      }
      if ((m = p.match(/^\/api\/saas\/admin\/tenants\/([a-z0-9-]+)$/)) && method === 'PATCH') {
        const body = await readJson(req);
        const updated = registry.updateTenant(m[1], {
          businessName: body.businessName,
          plan: body.plan,
          status: body.status,
          billingCycle: body.billingCycle,
          extendDays: body.extendDays,
          notes: body.notes,
        });
        if (!updated) { send(res, 404, { error: 'المتجر غير موجود.' }); return true; }
        send(res, 200, { ok: true, tenant: updated });
        return true;
      }
      if ((m = p.match(/^\/api\/saas\/admin\/upgrade-requests\/([\w-]+)\/resolve$/)) && method === 'POST') {
        const body = await readJson(req);
        const out = registry.resolveUpgradeRequest(m[1], body.action, {
          extendDays: body.extendDays,
          reason: body.reason,
        });
        if (!out.ok) { send(res, out.status || 400, { error: out.error }); return true; }
        send(res, 200, out);
        return true;
      }
    }

    send(res, 404, { error: 'SaaS route not found' });
    return true;
  };
}
