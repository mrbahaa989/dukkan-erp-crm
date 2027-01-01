import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSaasServer } from '../src/saas-server.js';
import { validateSlug } from '../src/saas-registry.js';
import { checkPlanAccess, SAAS_PLANS } from '../src/saas-plans.js';

const json = { 'content-type': 'application/json' };
const rawCookie = (res) => (res.headers.getSetCookie?.() || [res.headers.get('set-cookie')].filter(Boolean));
const cookiePair = (res) => rawCookie(res).map((c) => c.split(';')[0]).join('; ');

async function withSaasServer(fn, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-saas-'));
  const app = createSaasServer({ dataDir, env: { TRUST_PROXY: 'false', ...env } });
  const base = `http://127.0.0.1:${await app.start(0)}`;
  try {
    await fn({ app, base, dataDir });
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

test('validateSlug enforces strict safe tenant slugs and blocks reserved paths', () => {
  assert.equal(validateSlug('al-noor-1').ok, true);
  assert.equal(validateSlug('ab').ok, false);
  assert.equal(validateSlug('admin').ok, false);
  assert.equal(validateSlug('api').ok, false);
  assert.equal(validateSlug('my--shop').ok, false);
  assert.equal(validateSlug('shop-').ok, false);
  assert.equal(validateSlug('../etc').ok, false);
});

test('checkPlanAccess enforces product, user, monthly sales quotas, and feature gates', () => {
  const trialTenant = { slug: 'demo', plan: 'trial', status: 'trialing', trialEndsAt: new Date(Date.now() + 864e5).toISOString() };
  const fullData = {
    products: Array.from({ length: SAAS_PLANS.trial.limits.maxProducts }, (_, i) => ({ id: String(i), active: true })),
    users: Array.from({ length: SAAS_PLANS.trial.limits.maxUsers }, (_, i) => ({ id: String(i), active: true })),
    sales: Array.from({ length: SAAS_PLANS.trial.limits.maxMonthlySales }, (_, i) => ({ id: String(i), at: new Date().toISOString() })),
  };
  assert.equal(checkPlanAccess(trialTenant, fullData, 'POST', '/api/products')?.status, 402);
  assert.equal(checkPlanAccess(trialTenant, fullData, 'POST', '/api/users')?.status, 402);
  assert.equal(checkPlanAccess(trialTenant, fullData, 'POST', '/api/sales')?.status, 402);
  assert.equal(checkPlanAccess(trialTenant, fullData, 'POST', '/api/ai/ask')?.status, 403);
  assert.equal(checkPlanAccess(trialTenant, fullData, 'POST', '/api/whatsapp/send')?.status, 403);

  const proTenant = { slug: 'pro-shop', plan: 'pro', status: 'active', currentPeriodEnd: new Date(Date.now() + 30 * 864e5).toISOString() };
  assert.equal(checkPlanAccess(proTenant, fullData, 'POST', '/api/products'), null);
  assert.equal(checkPlanAccess(proTenant, fullData, 'POST', '/api/sales'), null);
  assert.equal(checkPlanAccess(proTenant, fullData, 'POST', '/api/ai/ask'), null);
  assert.equal(checkPlanAccess(proTenant, fullData, 'POST', '/api/whatsapp/send'), null);
});

test('multi-tenant SaaS signup isolates databases, cookies, plans, upgrades, and suspension end-to-end', async () => {
  await withSaasServer(async ({ base, dataDir }) => {
    // Public plans & signup page render cleanly
    const plansRes = await (await fetch(`${base}/api/saas/plans`)).json();
    assert.ok(plansRes.plans.some((p) => p.id === 'starter' && p.monthlyPrice === 750));
    assert.ok(plansRes.plans.some((p) => p.id === 'scale' && p.monthlyPrice === 2900));
    assert.ok(plansRes.plans.some((p) => p.id === 'enterprise' && p.monthlyPrice === 7900));
    assert.equal((await fetch(`${base}/signup`)).status, 200);
    assert.equal((await fetch(`${base}/admin`)).status, 200);

    // Self-serve signup for Shop Alpha
    const alphaRes = await fetch(`${base}/api/saas/signup`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({
        businessName: 'أسواق ألفا',
        slug: 'shop-alpha',
        businessType: 'supermarket',
        email: 'alpha@example.com',
        password: 'Alpha-Strong-Password-2026',
      }),
    });
    assert.equal(alphaRes.status, 201);
    const alphaSetCookies = rawCookie(alphaRes);
    assert.ok(alphaSetCookies.some((c) => c.includes('Path=/t/shop-alpha')), 'session cookie must be scoped to tenant path');
    const alphaCookie = cookiePair(alphaRes);

    // Duplicate slug rejected
    const dupRes = await fetch(`${base}/api/saas/signup`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({
        businessName: 'مكرر',
        slug: 'shop-alpha',
        email: 'dup@example.com',
        password: 'Dup-Strong-Password-2026',
      }),
    });
    assert.equal(dupRes.status, 409);

    // Self-serve signup for Shop Beta
    const betaRes = await fetch(`${base}/api/saas/signup`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({
        businessName: 'متجر بيتا',
        slug: 'shop-beta',
        businessType: 'mini_market',
        email: 'beta@example.com',
        password: 'Beta-Strong-Password-2026',
      }),
    });
    assert.equal(betaRes.status, 201);
    const betaCookie = cookiePair(betaRes);

    // Separate physical SQLite directories created
    assert.equal(fs.existsSync(path.join(dataDir, 'tenants', 'shop-alpha')), true);
    assert.equal(fs.existsSync(path.join(dataDir, 'tenants', 'shop-beta')), true);

    // Add a product to Shop Alpha
    const addProd = await fetch(`${base}/t/shop-alpha/api/products`, {
      method: 'POST',
      headers: { ...json, cookie: alphaCookie },
      body: JSON.stringify({ sku: 'SAAS-1', name: 'منتج خاص بألفا', price: 75, cost: 40, stock: 10 }),
    });
    assert.ok([200, 201].includes(addProd.status));

    // Shop Beta cannot see Alpha's product
    const betaProds = await (await fetch(`${base}/t/shop-beta/api/products`, { headers: { cookie: betaCookie } })).json();
    assert.equal(betaProds.products.length, 0);

    // Cross-tenant session cookie replay rejected
    const replay = await fetch(`${base}/t/shop-beta/api/products`, { headers: { cookie: alphaCookie } });
    assert.equal(replay.status, 401);

    // Unauthenticated access to /api/saas/me blocked
    const unauthMe = await fetch(`${base}/t/shop-alpha/api/saas/me`);
    assert.equal(unauthMe.status, 401);

    // Path traversal blocked
    const trav = await fetch(`${base}/t/..%2f../api/products`, { headers: { cookie: alphaCookie } });
    assert.ok([400, 404].includes(trav.status));

    // Trial plan blocks AI feature gate
    const aiTrial = await fetch(`${base}/t/shop-alpha/api/ai/ask`, {
      method: 'POST',
      headers: { ...json, cookie: alphaCookie },
      body: JSON.stringify({ question: 'ملخص المبيعات' }),
    });
    assert.equal(aiTrial.status, 403);

    // Authenticated owner reads billing info and submits upgrade request to Pro
    const meRes = await (await fetch(`${base}/t/shop-alpha/api/saas/me`, { headers: { cookie: alphaCookie } })).json();
    assert.equal(meRes.usage.products, 1);
    assert.equal(meRes.tenant.plan, 'trial');

    const upReqRes = await fetch(`${base}/t/shop-alpha/api/saas/upgrade-request`, {
      method: 'POST',
      headers: { ...json, cookie: alphaCookie },
      body: JSON.stringify({ plan: 'pro', billingCycle: 'monthly', note: 'أرغب بالترقية' }),
    });
    assert.equal(upReqRes.status, 201);
    const { request: upReq } = await upReqRes.json();

    // Super-admin API blocked before login
    assert.equal((await fetch(`${base}/api/saas/admin/overview`)).status, 401);

    // Super-admin logs in using SAAS_ADMIN_KEY
    const badAdm = await fetch(`${base}/api/saas/admin/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ password: 'wrong-key' }),
    });
    assert.equal(badAdm.status, 401);

    const admLogin = await fetch(`${base}/api/saas/admin/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ password: 'Super-Secret-Saas-Admin-2026' }),
    });
    assert.equal(admLogin.status, 200);
    const admCookie = cookiePair(admLogin);

    // Approve Alpha's upgrade request -> transitions to Pro & updates MRR
    const approveRes = await fetch(`${base}/api/saas/admin/upgrade-requests/${upReq.id}/resolve`, {
      method: 'POST',
      headers: { ...json, cookie: admCookie },
      body: JSON.stringify({ action: 'approve' }),
    });
    assert.equal(approveRes.status, 200);

    const overview = await (await fetch(`${base}/api/saas/admin/overview`, { headers: { cookie: admCookie } })).json();
    assert.equal(overview.summary.totalTenants, 2);
    assert.equal(overview.summary.activePaid, 1);
    assert.equal(overview.summary.mrr, SAAS_PLANS.pro.monthlyPrice);

    // AI feature gate is no longer blocked for upgraded Pro tenant (passes plan gate into route)
    const aiPro = await fetch(`${base}/t/shop-alpha/api/ai/ask`, {
      method: 'POST',
      headers: { ...json, cookie: alphaCookie },
      body: JSON.stringify({ question: 'ملخص المبيعات' }),
    });
    assert.notEqual(aiPro.status, 403);

    // Suspending Shop Beta blocks writes (402) while keeping reads available (200)
    const susp = await fetch(`${base}/api/saas/admin/tenants/shop-beta`, {
      method: 'PATCH',
      headers: { ...json, cookie: admCookie },
      body: JSON.stringify({ status: 'suspended' }),
    });
    assert.equal(susp.status, 200);

    const betaWrite = await fetch(`${base}/t/shop-beta/api/products`, {
      method: 'POST',
      headers: { ...json, cookie: betaCookie },
      body: JSON.stringify({ sku: 'SAAS-2', name: 'ممنوع أثناء الإيقاف', price: 10 }),
    });
    assert.equal(betaWrite.status, 402);

    const betaRead = await fetch(`${base}/t/shop-beta/api/products`, { headers: { cookie: betaCookie } });
    assert.equal(betaRead.status, 200);
  }, { SAAS_ADMIN_KEY: 'Super-Secret-Saas-Admin-2026' });
});

test('SAAS_MODE=true serves root landing page and static assets (/style.css, /app.js, /favicon.svg) with 200', async () => {
  await withSaasServer(async ({ base }) => {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type') || '', /text\/html/);
    assert.equal(home.headers.get('0'), null, 'must not emit numeric headers from string passed to sendFile');

    for (const asset of ['/style.css', '/app.js', '/landing.css', '/landing.js', '/favicon.svg']) {
      const res = await fetch(`${base}${asset}`);
      assert.equal(res.status, 200, `expected 200 for ${asset}`);
    }

    const missing = await fetch(`${base}/definitely-missing-asset-xyz.css`);
    assert.equal(missing.status, 404);
  }, { SAAS_MODE: 'true' });
});
