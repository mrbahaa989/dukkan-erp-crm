// Multi-tenant workspace pool manager (database-per-tenant physical isolation).
// Each tenant gets its own isolated SQLite database under <dataDir>/tenants/<slug>.
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app.js';
import { hashPasswordAsync, verifyPasswordAsync } from './auth.js';
import { createSaasRegistry, validateSlug } from './saas-registry.js';
import { computeTenantUsage, checkPlanAccess, getPlan, isTenantActive, getPlanPriceMinor } from './saas-plans.js';
import { createProofStore } from './saas-proofs.js';
import { computeDueReminder, dispatchDueReminders } from './saas-reminders.js';
import { getPaymobConfig, createPaymobIntention } from './saas-paymob.js';
import { loadDemoProfile } from './demo-data.js';
import { ensureCommerce } from './commerce.js';
import { send, cookie } from './http.js';
import { listSnapshots } from './backups-helper.js';
import { createHqStore } from './hq-store.js';

/**
 * @param {{ dataDir?: string, env?: NodeJS.ProcessEnv, maxActive?: number }} [opts]
 */
export function createSaasManager({
  dataDir,
  env = process.env,
  maxActive = Number(env.MAX_ACTIVE_TENANTS || 25),
} = {}) {
  const tenantsRoot = path.resolve(dataDir, 'tenants');
  const registry = createSaasRegistry(dataDir);
  const proofs = createProofStore(dataDir);
  const hqStore = createHqStore(dataDir);
  /** @type {Map<string, { slug: string, app: any, lastUsedAt: number }>} */
  const pool = new Map();

  // Automated reminder sweep every 6 hours (non-blocking).
  const reminderTimer = setInterval(() => {
    dispatchDueReminders({ registry, env }).catch(() => { /* ignore background sweep failure */ });
  }, 6 * 60 * 60 * 1000);
  if (typeof reminderTimer.unref === 'function') reminderTimer.unref();

  function sameOriginOk(req) {
    if (!req.headers.origin) return true;
    try {
      const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      return new URL(req.headers.origin).host === expectedHost;
    } catch {
      return false;
    }
  }

  async function readLimitedJson(req, maxBytes = 16 * 1024) {
    const chunks = [];
    let size = 0;
    for await (const ch of req) {
      size += ch.length;
      if (size > maxBytes) return { ok: false, status: 413, error: 'Request body too large' };
      chunks.push(ch);
    }
    try {
      return { ok: true, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') };
    } catch {
      return { ok: false, status: 400, error: 'Invalid JSON' };
    }
  }

  function pausedStorefrontHtml(businessName) {
    const safeName = String(businessName || 'هذا المتجر').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeName} — متوقف مؤقتًا</title><link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;600;700&display=swap" rel="stylesheet"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;font-family:"IBM Plex Sans Arabic",system-ui,sans-serif;background:#f4f7f6;color:#132220}main{max-width:460px;background:#fff;border:1px solid #e2e8e6;border-radius:16px;padding:28px;text-align:center}h1{margin:0 0 8px;font-size:22px}p{margin:0;color:#526663;line-height:1.7;font-size:14px}</style></head><body><main><h1>${safeName}</h1><p>المتجر الإلكتروني متوقف مؤقتًا حاليًا. جميع بيانات المتجر محفوظة، وسيعود للعمل فور تجديد الاشتراك من صاحب المتجر.</p></main></body></html>`;
  }

  async function deleteTenantWorkspace(slug) {
    const v = validateSlug(slug);
    if (!v.ok) return { ok: false, status: 400, error: v.error };
    const cleanSlug = v.slug;
    const entry = pool.get(cleanSlug);
    pool.delete(cleanSlug);
    if (entry) {
      try { await entry.app.stop(); } catch { /* ignore cleanup error */ }
    }
    const reqs = registry.listUpgradeRequests().filter((r) => r.tenantSlug === cleanSlug);
    for (const r of reqs) {
      if (r.proofFile) proofs.remove(r.proofFile);
    }
    const dir = path.resolve(tenantsRoot, cleanSlug);
    if (dir.startsWith(tenantsRoot + path.sep)) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    registry.removeTenant(cleanSlug);
    return { ok: true };
  }

  function tenantDir(slug) {
    const v = validateSlug(slug);
    if (!v.ok) throw new Error(v.error);
    const resolved = path.resolve(tenantsRoot, v.slug);
    if (!resolved.startsWith(tenantsRoot + path.sep)) {
      throw new Error('Invalid tenant workspace path');
    }
    return resolved;
  }

  async function evictIfNeeded() {
    while (pool.size >= maxActive) {
      let oldestKey = null;
      let oldestTime = Infinity;
      for (const [k, entry] of pool.entries()) {
        if (entry.lastUsedAt < oldestTime) {
          oldestTime = entry.lastUsedAt;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      const victim = pool.get(oldestKey);
      pool.delete(oldestKey);
      try { await victim.app.stop(); } catch { /* ignore cleanup error */ }
    }
  }

  async function getOrLoadTenantApp(slug) {
    const tenant = registry.getTenant(slug);
    if (!tenant) return null;
    const key = tenant.slug;
    const cached = pool.get(key);
    if (cached) {
      cached.lastUsedAt = Date.now();
      return { tenant, app: cached.app };
    }
    await evictIfNeeded();
    const dir = tenantDir(key);
    fs.mkdirSync(dir, { recursive: true });
    // Tenant apps run without SETUP_TOKEN gate because the manager itself provisions owners atomically.
    // Tenants never inherit the host's own credentials.
    const tenantEnv = Object.fromEntries(Object.entries(env).filter(([k]) => !/^(WHATSAPP_|META_|ETA_|PAYMOB_|GEMINI_|ANTHROPIC_|SAAS_ADMIN_KEY$|SETUP_TOKEN$)/.test(k)));
    tenantEnv.SETUP_TOKEN = '';
    const app = createApp({ dataDir: dir, setupToken: '', env: tenantEnv });
    pool.set(key, { slug: key, app, lastUsedAt: Date.now() });
    return { tenant, app };
  }

  async function provisionTenant({
    slug,
    businessName,
    businessType = 'general',
    ownerEmail,
    phone = '',
    password,
    plan = 'trial',
    billingCycle = 'monthly',
    demoProfile = '',
    lang = 'ar',
    timezone = '',
  }) {
    if (String(password || '').length < 8) {
      return { ok: false, status: 400, error: 'كلمة السر يجب أن تكون 8 أحرف على الأقل.' };
    }
    const created = registry.createTenant({
      slug,
      businessName,
      businessType,
      ownerEmail,
      phone,
      plan,
      billingCycle,
    });
    if (!created.ok) return created;

    const dir = tenantDir(created.tenant.slug);
    let app = null;
    try {
      const loaded = await getOrLoadTenantApp(created.tenant.slug);
      app = loaded.app;
      const d = app.data;
      d.settings.businessName = created.tenant.businessName;
      d.settings.businessType = created.tenant.businessType;
      d.settings.phone = created.tenant.phone;
      d.settings.lang = lang === 'en' ? 'en' : 'ar';
      if (timezone) d.settings.timezone = String(timezone).slice(0, 60);
      d.admin = await hashPasswordAsync(String(password));
      const allowedDemos = ['supermarket', 'restaurant', 'spice_shop', 'retail_electronics'];
      if (demoProfile && allowedDemos.includes(String(demoProfile))) {
        loadDemoProfile(d, String(demoProfile));
        ensureCommerce(d);
        app.syncDemoBooks();
      }
      d.meta.saasTenantSlug = created.tenant.slug;
      d.meta.saasOwnerEmail = created.tenant.ownerEmail;
      // Flush immediately so tenant DB is durable before returning
      app.flush();

      const sessionToken = app.issueSession('owner');
      return {
        ok: true,
        tenant: registry.getPublicTenant(created.tenant.slug),
        sessionToken,
      };
    } catch (err) {
      if (app) {
        pool.delete(created.tenant.slug);
        try { await app.stop(); } catch { /* ignore */ }
      }
      registry.removeTenant(created.tenant.slug);
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
      return { ok: false, status: 500, error: err.message || 'تعذر إنشاء مساحة العمل.' };
    }
  }

  function getTenantUsage(slug) {
    const entry = pool.get(slug);
    if (entry) return computeTenantUsage(entry.app.data);
    // Avoid keeping idle tenants open just to compute admin dashboard counts
    const dir = path.resolve(tenantsRoot, slug);
    if (!dir.startsWith(tenantsRoot + path.sep) || !fs.existsSync(dir)) {
      return { products: 0, users: 0, monthlySales: 0, totalSales: 0, loaded: false };
    }
    return { products: null, users: null, monthlySales: null, totalSales: null, loaded: false };
  }

  function resolveTenantFromRequest(req, pathname) {
    // 1. Path-prefix resolution: /t/<slug> or /t/<slug>/...
    const match = pathname.match(/^\/t\/([a-z0-9][a-z0-9-]{2,31})(\/.*)?$/i);
    if (match) {
      const slug = match[1].toLowerCase();
      const hasSlash = Boolean(match[2]);
      const rest = match[2] || '/';
      return { slug, rest, prefix: `/t/${slug}`, needsRedirect: !hasSlash };
    }

    // 2. Optional subdomain resolution when SAAS_BASE_DOMAIN is configured
    const baseDomain = String(env.SAAS_BASE_DOMAIN || '').trim().toLowerCase();
    if (baseDomain) {
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().split(':')[0].toLowerCase();
      if (host.endsWith(`.${baseDomain}`)) {
        const sub = host.slice(0, -(baseDomain.length + 1));
        if (validateSlug(sub).ok) {
          return { slug: sub, rest: pathname, prefix: '', needsRedirect: false };
        }
      }
    }

    return null;
  }

  function scopeCookiesForTenant(res, prefix) {
    if (!prefix) return;
    const origSetHeader = res.setHeader.bind(res);
    const origWriteHead = res.writeHead.bind(res);

    const rewriteCookieVal = (val) => {
      const arr = Array.isArray(val) ? val : [val];
      return arr.map((c) => {
        const str = String(c);
        if (!str.startsWith('dukkan_session=')) return str;
        return str.replace(/;\s*Path=[^;]*/i, '') + `; Path=${prefix}`;
      });
    };

    res.setHeader = (name, value) => {
      if (String(name).toLowerCase() === 'set-cookie') {
        return origSetHeader(name, rewriteCookieVal(value));
      }
      return origSetHeader(name, value);
    };

    res.writeHead = (statusCode, reasonOrHeaders, maybeHeaders) => {
      const headers = (typeof reasonOrHeaders === 'object' && reasonOrHeaders) ? reasonOrHeaders : maybeHeaders;
      if (headers && typeof headers === 'object') {
        const copy = { ...headers };
        for (const k of Object.keys(copy)) {
          if (k.toLowerCase() === 'set-cookie') copy[k] = rewriteCookieVal(copy[k]);
        }
        return typeof reasonOrHeaders === 'object'
          ? origWriteHead(statusCode, copy)
          : origWriteHead(statusCode, reasonOrHeaders, copy);
      }
      return origWriteHead(statusCode, reasonOrHeaders, maybeHeaders);
    };
  }

  async function handleTenantRequest(req, res, resolved) {
    const { slug, rest, prefix, needsRedirect } = resolved;
    const tenant = registry.getTenant(slug);
    if (!tenant) {
      return send(res, 404, { error: `المتجر «${slug}» غير موجود.` });
    }
    if (needsRedirect && req.method === 'GET') {
      const q = (req.url || '').includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
      res.writeHead(302, { location: `${prefix}/${q}` });
      return res.end();
    }

    const loaded = await getOrLoadTenantApp(slug);
    if (!loaded) return send(res, 404, { error: 'المتجر غير موجود.' });
    const { app } = loaded;

    // Pause public storefront during soft_suspended / suspended / cancelled while preserving owner access
    const subState = isTenantActive(tenant);
    if (subState.storefrontPaused) {
      if ((rest === '/store' || rest === '/store/') && (req.method === 'GET' || req.method === 'HEAD')) {
        const html = pausedStorefrontHtml(tenant.businessName);
        res.writeHead(402, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(req.method === 'HEAD' ? undefined : html);
      }
      if (rest === '/api/public/catalog' || rest === '/api/public/order') {
        return send(res, 402, {
          error: 'المتجر الإلكتروني متوقف مؤقتًا لحين تجديد اشتراك صاحب المتجر.',
          code: subState.status || 'storefront_paused',
        });
      }
    }

    // Enforce tenant SaaS plan/subscription limits on API endpoints
    const qsIdx = (req.url || '').indexOf('?');
    const qs = qsIdx >= 0 ? req.url.slice(qsIdx) : '';
    const strippedUrl = `${rest}${qs}`;
    if (rest.startsWith('/api/')) {
      if (rest === '/api/saas/me' && req.method === 'GET') {
        if (!app.isOwnerRequest(req)) {
          return send(res, 401, { error: 'Not signed in' });
        }
        const pub = registry.getPublicTenant(slug);
        const plan = getPlan(tenant.plan);
        const sub = isTenantActive(tenant);
        const usage = computeTenantUsage(app.data);
        const paymob = getPaymobConfig(env);
        const tenantReqs = registry.listUpgradeRequests()
          .filter((r) => r.tenantSlug === slug)
          .slice(0, 10)
          .map(({ proofFile, ...restReq }) => ({
            ...restReq,
            hasProof: Boolean(proofFile),
          }));
        return send(res, 200, {
          tenant: pub,
          plan,
          subscription: sub,
          usage,
          reminder: computeDueReminder(tenant),
          paymobConfigured: paymob.configured,
          paymentSettings: registry.getPaymentSettings(),
          payments: registry.listPayments(10, slug),
          upgradeRequests: tenantReqs,
        });
      }
      if (rest === '/api/saas/upgrade-request' && req.method === 'POST') {
        if (!app.isOwnerRequest(req)) {
          return send(res, 403, { error: 'Only the store owner can request a plan upgrade.' });
        }
        if (!sameOriginOk(req)) return send(res, 403, { error: 'Cross-origin request refused' });
        const parsed = await readLimitedJson(req, 5 * 1024 * 1024);
        if (!parsed.ok) return send(res, parsed.status, { error: parsed.error });
        const body = parsed.body;
        let savedProof = '';
        if (body.proofDataUrl) {
          const stored = proofs.saveBase64(body.proofDataUrl);
          if (!stored.ok) return send(res, 400, { error: stored.error });
          savedProof = stored.filename;
        }
        const method = ['instapay', 'vodafone_cash', 'bank', 'manual'].includes(String(body.method || ''))
          ? String(body.method)
          : 'manual';
        const createdReq = registry.createUpgradeRequest({
          tenantSlug: slug,
          requestedPlan: String(body.plan || ''),
          billingCycle: body.billingCycle === 'yearly' ? 'yearly' : 'monthly',
          method,
          reference: String(body.reference || ''),
          proofFile: savedProof,
          note: String(body.note || ''),
          requestedBy: 'owner',
        });
        if (!createdReq.ok) {
          if (savedProof) proofs.remove(savedProof);
          return send(res, createdReq.status, { error: createdReq.error });
        }
        const { proofFile: _pf, ...safeReq } = createdReq.request;
        return send(res, 201, { ok: true, request: { ...safeReq, hasProof: Boolean(savedProof) } });
      }
      if (rest === '/api/saas/paymob/checkout' && req.method === 'POST') {
        if (!app.isOwnerRequest(req)) {
          return send(res, 403, { error: 'Only the store owner can start checkout.' });
        }
        if (!sameOriginOk(req)) return send(res, 403, { error: 'Cross-origin request refused' });
        const parsed = await readLimitedJson(req, 16 * 1024);
        if (!parsed.ok) return send(res, parsed.status, { error: parsed.error });
        const body = parsed.body;
        const planId = String(body.plan || '');
        if (!['starter', 'pro', 'enterprise'].includes(planId)) {
          return send(res, 400, { error: 'اختر باقة مدفوعة صالحة.' });
        }
        const billingCycle = body.billingCycle === 'yearly' ? 'yearly' : 'monthly';
        // Compute authoritative price server-side — never trust client-provided amounts.
        const amountCents = getPlanPriceMinor(planId, billingCycle);
        if (amountCents <= 0) return send(res, 400, { error: 'سعر الباقة غير صالح.' });
        const paymobCfg = getPaymobConfig(env);
        if (!paymobCfg.configured) {
          return send(res, 503, {
            code: 'paymob_not_configured',
            error: 'بوابة Paymob غير مهيأة بعد على الخادم. يمكنك رفع إثبات تحويل يدوي (إنستاباي / محفظة / بنك) الآن.',
          });
        }
        const paymentRec = registry.createPaymentRecord({
          tenantSlug: slug,
          plan: planId,
          billingCycle,
          amountCents,
          currency: 'EGP',
          provider: 'paymob',
        });
        const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
        const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
        const origin = env.APP_URL ? String(env.APP_URL).replace(/\/+$/, '') : `${proto}://${host}`;
        const planInfo = getPlan(planId);
        const intention = await createPaymobIntention({
          env,
          amountCents,
          currency: 'EGP',
          merchantOrderId: paymentRec.id,
          itemName: `Dukkan ERP ${planInfo.nameEn} (${billingCycle})`,
          customerEmail: tenant.ownerEmail,
          customerName: tenant.businessName,
          customerPhone: tenant.phone,
          redirectionUrl: `${origin}/t/${slug}/#settings`,
          notificationUrl: `${origin}/api/saas/webhooks/paymob`,
          extras: { paymentId: paymentRec.id, tenantSlug: slug, plan: planId, billingCycle },
        });
        if (!intention.ok) {
          registry.markPaymentResult(paymentRec.id, { success: false, rawStatus: 'failed' });
          return send(res, intention.status || 502, { error: intention.error, code: intention.code });
        }
        registry.attachPaymentIntention(paymentRec.id, intention.intentionId);
        return send(res, 200, { ok: true, paymentId: paymentRec.id, checkoutUrl: intention.checkoutUrl });
      }
      let pm;
      if ((pm = rest.match(/^\/api\/saas\/proofs\/([\w-]+)$/)) && (req.method === 'GET' || req.method === 'HEAD')) {
        if (!app.isOwnerRequest(req)) {
          return send(res, 403, { error: 'Forbidden' });
        }
        const item = registry.getUpgradeRequest(pm[1]);
        if (!item || item.tenantSlug !== slug || !item.proofFile) {
          return send(res, 404, { error: 'الإيصال غير موجود.' });
        }
        const file = proofs.read(item.proofFile);
        if (!file) return send(res, 404, { error: 'ملف الإيصال غير موجود.' });
        res.writeHead(200, {
          'content-type': file.mime,
          'content-length': file.buf.length,
          'x-content-type-options': 'nosniff',
          'cache-control': 'private, max-age=300',
        });
        return res.end(req.method === 'HEAD' ? undefined : file.buf);
      }
      if (rest === '/api/saas/delete-workspace' && req.method === 'POST') {
        if (!app.isOwnerRequest(req)) {
          return send(res, 403, { error: 'Only the store owner can delete this workspace.' });
        }
        if (!sameOriginOk(req)) return send(res, 403, { error: 'Cross-origin request refused' });
        const parsed = await readLimitedJson(req, 16 * 1024);
        if (!parsed.ok) return send(res, parsed.status, { error: parsed.error });
        const body = parsed.body;
        if (String(body.confirmSlug || '').trim().toLowerCase() !== slug) {
          return send(res, 400, { error: 'اكتب رابط المتجر (slug) مطابقًا تمامًا لتأكيد الحذف.' });
        }
        const pwOk = await verifyPasswordAsync(String(body.password || ''), app.data.admin);
        if (!pwOk) {
          return send(res, 401, { error: 'كلمة سر المالك غير صحيحة.' });
        }
        await deleteTenantWorkspace(slug);
        const clearCookie = cookie(req, 'dukkan_session', '', 0, '/', env).replace(/;\s*Path=[^;]*/i, '') + `; Path=${prefix || '/'}`;
        return send(res, 200, { ok: true, redirectUrl: '/landing' }, { 'set-cookie': clearCookie });
      }
      const blocked = checkPlanAccess(tenant, app.data, req.method, rest);
      if (blocked) {
        return send(res, blocked.status, { error: blocked.error, code: blocked.code });
      }
    }

    // Rewrite req.url strictly for the delegated tenant handler and scope session cookies
    const prevUrl = req.url;
    req.url = strippedUrl;
    req.saasTenant = tenant;
    scopeCookiesForTenant(res, prefix);
    try {
      await app.handleRequest(req, res);
    } finally {
      req.url = prevUrl;
    }
  }

  function getBackupHealth(slug) {
    try {
      const bdir = path.join(tenantDir(slug), 'backups');
      const items = listSnapshots(bdir);
      const latest = items[0] || null;
      return {
        count: items.length,
        latestAt: latest?.at || '',
        latestOrigin: latest?.origin || '',
        hasManifest: Boolean(latest?.hasManifest),
      };
    } catch {
      return { count: 0, latestAt: '', latestOrigin: '', hasManifest: false };
    }
  }

  async function sweepBackups() {
    const tenants = registry.listTenants();
    const results = [];
    for (const t of tenants) {
      if (t.status === 'suspended' || t.status === 'deleted') continue;
      const loaded = pool.get(t.slug);
      if (!loaded) continue;
      try {
        loaded.app.flush?.();
        const file = loaded.app.writeBackup?.('auto');
        if (file) results.push({ slug: t.slug, file });
      } catch (e) {
        results.push({ slug: t.slug, error: String(e.message || e) });
      }
    }
    return { swept: results.filter((r) => r.file).length, totalLoaded: pool.size, results };
  }

  return {
    registry,
    proofs,
    hqStore,
    tenantsRoot,
    get activeCount() { return pool.size; },
    getOrLoadTenantApp,
    provisionTenant,
    deleteTenantWorkspace,
    getTenantUsage,
    getBackupHealth,
    sweepBackups,
    resolveTenantFromRequest,
    handleTenantRequest,
    async stopAll() {
      clearInterval(reminderTimer);
      const entries = [...pool.values()];
      pool.clear();
      await Promise.allSettled(entries.map((e) => e.app.stop()));
      hqStore.close();
    },
  };
}
