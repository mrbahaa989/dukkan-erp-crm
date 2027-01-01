import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createSaasServer } from '../src/saas-server.js';
import { isTenantActive, GRACE_DAYS } from '../src/saas-plans.js';
import { PAYMOB_HMAC_KEYS, verifyPaymobHmac } from '../src/saas-paymob.js';
import { computeDueReminder, dispatchDueReminders } from '../src/saas-reminders.js';

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

function signPaymob(txn, secret) {
  const getVal = (obj, k) => {
    let cur = obj;
    for (const part of k.split('.')) {
      if (cur == null || typeof cur !== 'object') return '';
      cur = cur[part];
    }
    if (cur == null) return '';
    if (typeof cur === 'object' && cur.id !== undefined) return String(cur.id);
    if (typeof cur === 'boolean') return cur ? 'true' : 'false';
    return String(cur);
  };
  const msg = PAYMOB_HMAC_KEYS.map((k) => getVal(txn, k)).join('');
  return crypto.createHmac('sha512', secret).update(msg).digest('hex');
}

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-saas-p2-'));
  return {
    dir,
    cleanup() { fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

function reqJson(baseUrl, urlPath, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlPath, baseUrl);
    const bodyStr = opts.body !== undefined ? JSON.stringify(opts.body) : null;
    const headers = { ...(opts.headers || {}) };
    if (bodyStr !== null) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = Buffer.byteLength(bodyStr);
    }
    if (opts.cookie) headers.cookie = opts.cookie;
    const r = http.request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      method: opts.method || 'GET',
      headers,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(raw.toString('utf8')); } catch { /* ignore */ }
        resolve({ status: res.statusCode, headers: res.headers, raw, text: raw.toString('utf8'), json });
      });
    });
    r.on('error', reject);
    if (bodyStr !== null) r.write(bodyStr);
    r.end();
  });
}

function firstCookie(setCookieHeader) {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  return first ? String(first).split(';')[0] : '';
}

test('isTenantActive enforces 7-day read-only grace period then soft suspend', () => {
  const now = Date.parse('2026-06-15T12:00:00Z');
  const activeTenant = { status: 'trialing', trialEndsAt: new Date(now + 3 * 864e5).toISOString() };
  const s1 = isTenantActive(activeTenant, now);
  assert.equal(s1.active, true);
  assert.equal(s1.status, 'trialing');
  assert.equal(s1.daysLeft, 3);

  const graceTenant = { status: 'trialing', trialEndsAt: new Date(now - 2 * 864e5).toISOString() };
  const s2 = isTenantActive(graceTenant, now);
  assert.equal(s2.active, false);
  assert.equal(s2.status, 'grace_readonly');
  assert.equal(s2.inGrace, true);
  assert.equal(s2.readOnly, true);
  assert.equal(s2.storefrontPaused, false);
  assert.equal(s2.graceDaysLeft, GRACE_DAYS - 2);

  const softTenant = { status: 'active', currentPeriodEnd: new Date(now - (GRACE_DAYS + 1) * 864e5).toISOString() };
  const s3 = isTenantActive(softTenant, now);
  assert.equal(s3.active, false);
  assert.equal(s3.status, 'soft_suspended');
  assert.equal(s3.softSuspended, true);
  assert.equal(s3.storefrontPaused, true);
});

test('verifyPaymobHmac validates SHA-512 signatures and rejects tampered payloads', () => {
  const secret = 'test_hmac_secret_12345';
  const txn = {
    amount_cents: 59900,
    created_at: '2026-06-15T10:00:00',
    currency: 'EGP',
    error_occured: false,
    has_parent_transaction: false,
    id: 987654,
    integration_id: 112233,
    is_3d_secure: true,
    is_auth: false,
    is_capture: false,
    is_refunded: false,
    is_standalone_payment: true,
    is_voided: false,
    order: { id: 554433, merchant_order_id: 'pay-test-1' },
    owner: 77,
    pending: false,
    source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' },
    success: true,
  };
  const validSig = signPaymob(txn, secret);
  assert.equal(verifyPaymobHmac(txn, validSig, secret), true);
  assert.equal(verifyPaymobHmac({ ...txn, amount_cents: 100 }, validSig, secret), false);
  assert.equal(verifyPaymobHmac(txn, 'deadbeef', secret), false);
});

test('SaaS Phase 2 E2E: grace/soft-suspend, Paymob webhook idempotency, proofs isolation, reminders, and self-delete', async () => {
  const tmp = makeTempEnv();
  const hmacSecret = 'paymob_test_hmac_secret_key';
  const adminKey = 'super-secret-admin-key-2026';
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    DATA_DIR: tmp.dir,
    SAAS_MODE: 'true',
    SAAS_ADMIN_KEY: adminKey,
    PAYMOB_HMAC_SECRET: hmacSecret,
    SAAS_REMINDER_WEBHOOK_URL: 'https://hooks.example.com/dukkan-reminder',
  };
  const saas = createSaasServer({ dataDir: tmp.dir, env });
  const manager = saas.saasManager;
  const port = await saas.start(0);
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Signup Tenant A and Tenant B
    const upA = await reqJson(baseUrl, '/api/saas/signup', {
      method: 'POST',
      body: { slug: 'shop-alpha', businessName: 'متجر ألفا', email: 'a@example.com', password: 'password1234' },
    });
    assert.equal(upA.status, 201);
    const cookieA = firstCookie(upA.headers['set-cookie']);

    const upB = await reqJson(baseUrl, '/api/saas/signup', {
      method: 'POST',
      body: { slug: 'shop-beta', businessName: 'متجر بيتا', email: 'b@example.com', password: 'password5678' },
    });
    assert.equal(upB.status, 201);
    const cookieB = firstCookie(upB.headers['set-cookie']);

    // 2. Super-admin login
    const admLogin = await reqJson(baseUrl, '/api/saas/admin/login', {
      method: 'POST',
      body: { password: adminKey },
    });
    assert.equal(admLogin.status, 200);
    const adminCookie = firstCookie(admLogin.headers['set-cookie']);

    // 3. Manual payment settings update
    const psSave = await reqJson(baseUrl, '/api/saas/admin/payment-settings', {
      method: 'PUT',
      cookie: adminCookie,
      body: { instapayHandle: 'dukkan@instapay', vodafoneCashNumber: '01012345678', instructions: 'ارفع الإيصال' },
    });
    assert.equal(psSave.status, 200);
    assert.equal(psSave.json.paymentSettings.instapayHandle, 'dukkan@instapay');

    // 4. Reject spoofed non-image file as proof
    const badProof = await reqJson(baseUrl, '/t/shop-alpha/api/saas/upgrade-request', {
      method: 'POST',
      cookie: cookieA,
      body: {
        plan: 'pro',
        billingCycle: 'monthly',
        method: 'instapay',
        reference: 'BAD-1',
        proofDataUrl: 'data:image/png;base64,' + Buffer.from('not really a png file').toString('base64'),
      },
    });
    assert.equal(badProof.status, 400);

    // 5. Upload real PNG proof & verify strict tenant/admin isolation
    const goodProof = await reqJson(baseUrl, '/t/shop-alpha/api/saas/upgrade-request', {
      method: 'POST',
      cookie: cookieA,
      body: {
        plan: 'pro',
        billingCycle: 'monthly',
        method: 'instapay',
        reference: 'IPN-778899',
        proofDataUrl: 'data:image/png;base64,' + TINY_PNG.toString('base64'),
      },
    });
    assert.equal(goodProof.status, 201);
    const reqId = goodProof.json.request.id;
    assert.equal(goodProof.json.request.hasProof, true);

    // Owner A can view proof
    const ownView = await reqJson(baseUrl, `/t/shop-alpha/api/saas/proofs/${reqId}`, { cookie: cookieA });
    assert.equal(ownView.status, 200);
    assert.equal(ownView.headers['content-type'], 'image/png');
    assert.equal(ownView.headers['x-content-type-options'], 'nosniff');

    // Tenant B cannot view Tenant A's proof
    const crossView = await reqJson(baseUrl, `/t/shop-beta/api/saas/proofs/${reqId}`, { cookie: cookieB });
    assert.equal(crossView.status, 404);

    // Unauthenticated cannot view admin proof
    const unauthAdmView = await reqJson(baseUrl, `/api/saas/admin/proofs/${reqId}`);
    assert.equal(unauthAdmView.status, 401);

    // Super-admin can view proof
    const admView = await reqJson(baseUrl, `/api/saas/admin/proofs/${reqId}`, { cookie: adminCookie });
    assert.equal(admView.status, 200);
    assert.equal(admView.headers['content-type'], 'image/png');

    // Reject with reason -> visible to Tenant A
    const rej = await reqJson(baseUrl, `/api/saas/admin/upgrade-requests/${reqId}/resolve`, {
      method: 'POST',
      cookie: adminCookie,
      body: { action: 'reject', reason: 'الرقم المرجعي غير واضح' },
    });
    assert.equal(rej.status, 200);
    const meA = await reqJson(baseUrl, '/t/shop-alpha/api/saas/me', { cookie: cookieA });
    assert.equal(meA.json.upgradeRequests[0].rejectionReason, 'الرقم المرجعي غير واضح');
    assert.equal(meA.json.paymentSettings.instapayHandle, 'dukkan@instapay');

    // 6. Paymob webhook HMAC verification + idempotency
    const payRec = manager.registry.createPaymentRecord({
      tenantSlug: 'shop-alpha',
      plan: 'pro',
      billingCycle: 'monthly',
      amountCents: 59900,
    });
    const txnObj = {
      amount_cents: 59900,
      created_at: new Date().toISOString(),
      currency: 'EGP',
      error_occured: false,
      has_parent_transaction: false,
      id: 444555,
      integration_id: 99,
      is_3d_secure: true,
      is_auth: false,
      is_capture: false,
      is_refunded: false,
      is_standalone_payment: true,
      is_voided: false,
      order: { id: 123, merchant_order_id: payRec.id },
      owner: 1,
      pending: false,
      source_data: { pan: '1111', sub_type: 'Visa', type: 'card' },
      success: true,
    };
    const badWh = await reqJson(baseUrl, '/api/saas/webhooks/paymob?hmac=' + '0'.repeat(128), {
      method: 'POST',
      body: { obj: txnObj },
    });
    assert.equal(badWh.status, 401);

    const goodSig = signPaymob(txnObj, hmacSecret);
    const wh1 = await reqJson(baseUrl, `/api/saas/webhooks/paymob?hmac=${goodSig}`, {
      method: 'POST',
      body: { obj: txnObj },
    });
    assert.equal(wh1.status, 200);
    assert.equal(wh1.json.idempotent, false);
    assert.equal(wh1.json.status, 'paid');
    const firstPeriodEnd = manager.registry.getTenant('shop-alpha').currentPeriodEnd;
    assert.equal(manager.registry.getTenant('shop-alpha').plan, 'pro');

    // Duplicate delivery must be idempotent and MUST NOT double-extend period
    const wh2 = await reqJson(baseUrl, `/api/saas/webhooks/paymob?hmac=${goodSig}`, {
      method: 'POST',
      body: { obj: txnObj },
    });
    assert.equal(wh2.status, 200);
    assert.equal(wh2.json.idempotent, true);
    assert.equal(manager.registry.getTenant('shop-alpha').currentPeriodEnd, firstPeriodEnd);

    // 7. Grace period (read-only writes blocked, reads & backup allowed) -> Soft suspend pauses storefront
    const rawB = manager.registry.getTenant('shop-beta');
    rawB.trialEndsAt = new Date(Date.now() - 2 * 864e5).toISOString();
    const graceWrite = await reqJson(baseUrl, '/t/shop-beta/api/products', {
      method: 'POST',
      cookie: cookieB,
      body: { sku: 'SAASPH-1', name: 'صنف جديد', price: 10 },
    });
    assert.equal(graceWrite.status, 402);
    assert.equal(graceWrite.json.code, 'grace_readonly');
    const graceBackup = await reqJson(baseUrl, '/t/shop-beta/api/backup', { cookie: cookieB });
    assert.equal(graceBackup.status, 200);
    const graceStore = await reqJson(baseUrl, '/t/shop-beta/store');
    assert.equal(graceStore.status, 200);

    // Push past 7-day grace period -> soft_suspended pauses /store & /api/public/catalog
    rawB.trialEndsAt = new Date(Date.now() - 10 * 864e5).toISOString();
    const pausedStore = await reqJson(baseUrl, '/t/shop-beta/store');
    assert.equal(pausedStore.status, 402);
    assert.match(pausedStore.text, /متوقف مؤقتًا/);
    const pausedCatalog = await reqJson(baseUrl, '/t/shop-beta/api/public/catalog');
    assert.equal(pausedCatalog.status, 402);
    // Owner can still export backup during soft suspend
    const softBackup = await reqJson(baseUrl, '/t/shop-beta/api/backup', { cookie: cookieB });
    assert.equal(softBackup.status, 200);

    // 8. Reminder engine fires once per key (deduped)
    const sentPayloads = [];
    const mockFetch = async (_url, init) => {
      sentPayloads.push(JSON.parse(init.body));
      return { ok: true, status: 200 };
    };
    const remRun1 = await dispatchDueReminders({ registry: manager.registry, env, fetchImpl: mockFetch });
    assert.ok(remRun1.dispatched.some((x) => x.slug === 'shop-beta' && x.channel === 'in_app+webhook'));
    assert.equal(computeDueReminder(rawB)?.severity, 'critical');
    const remRun2 = await dispatchDueReminders({ registry: manager.registry, env, fetchImpl: mockFetch });
    assert.equal(remRun2.dispatched.length, 0);
    assert.ok(sentPayloads.length >= 1);

    // 9. Tenant self-delete requires exact slug AND owner password
    const badSlugDel = await reqJson(baseUrl, '/t/shop-alpha/api/saas/delete-workspace', {
      method: 'POST',
      cookie: cookieA,
      body: { confirmSlug: 'wrong-slug', password: 'password1234' },
    });
    assert.equal(badSlugDel.status, 400);

    const badPwDel = await reqJson(baseUrl, '/t/shop-alpha/api/saas/delete-workspace', {
      method: 'POST',
      cookie: cookieA,
      body: { confirmSlug: 'shop-alpha', password: 'wrongpassword' },
    });
    assert.equal(badPwDel.status, 401);

    const goodDel = await reqJson(baseUrl, '/t/shop-alpha/api/saas/delete-workspace', {
      method: 'POST',
      cookie: cookieA,
      body: { confirmSlug: 'shop-alpha', password: 'password1234' },
    });
    assert.equal(goodDel.status, 200);
    assert.equal(manager.registry.getTenant('shop-alpha'), null);
    assert.equal(fs.existsSync(path.join(manager.tenantsRoot, 'shop-alpha')), false);
    const afterDel = await reqJson(baseUrl, '/t/shop-alpha/api/saas/me', { cookie: cookieA });
    assert.equal(afterDel.status, 404);
  } finally {
    await saas.stop();
    tmp.cleanup();
  }
});
