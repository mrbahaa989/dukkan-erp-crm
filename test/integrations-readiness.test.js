import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkIntegrationsReadiness } from '../src/integrations-readiness.js';
import { createSaasServer } from '../src/saas-server.js';
import { PAYMOB_HMAC_KEYS } from '../src/saas-paymob.js';

function signPaymobTxn(txn, hmacSecret) {
  const getNested = (obj, kp) => {
    let cur = obj;
    for (const part of kp.split('.')) {
      if (cur == null || typeof cur !== 'object') return '';
      cur = cur[part];
    }
    if (cur === null || cur === undefined) return '';
    if (typeof cur === 'object' && cur.id !== undefined) return String(cur.id);
    if (typeof cur === 'boolean') return cur ? 'true' : 'false';
    return String(cur);
  };
  const msg = PAYMOB_HMAC_KEYS.map((k) => getNested(txn, k)).join('');
  return crypto.createHmac('sha512', hmacSecret).update(msg).digest('hex');
}

test('checkIntegrationsReadiness reports missing keys without leaking any secret values', () => {
  const empty = checkIntegrationsReadiness({});
  assert.equal(empty.totalCount, 6);
  assert.equal(empty.readyCount, 0);
  assert.ok(empty.criticalMissing > 0);
  assert.equal(empty.items.find((i) => i.id === 'eta').mode, 'preprod');
  assert.equal(empty.items.find((i) => i.id === 'signing').status, 'offline');

  const fakeSecret = 'SUPER-SECRET-TEST-VALUE-987654321';
  const configured = checkIntegrationsReadiness({
    PAYMOB_SECRET_KEY: fakeSecret,
    PAYMOB_PUBLIC_KEY: 'pk_test_123',
    PAYMOB_HMAC_SECRET: fakeSecret,
    PAYMOB_INTEGRATION_IDS: '101, 202',
    ETA_ENVIRONMENT: 'preprod',
    ETA_CLIENT_ID: 'eta_id_test',
    ETA_CLIENT_SECRET: fakeSecret,
    ETA_SIGNER_URL: 'https://signer.example.test',
    META_APP_SECRET: fakeSecret,
    WHATSAPP_VERIFY_TOKEN: fakeSecret,
    WHATSAPP_ACCESS_TOKEN: fakeSecret,
    WHATSAPP_PHONE_NUMBER_ID: 'not-numeric',
    WHATSAPP_GRAPH_API_VERSION: '21',
    GEMINI_API_KEY: fakeSecret,
    BACKUP_RCLONE_REMOTE: 'gdrive:dukkan-backups',
  });

  const rawJson = JSON.stringify(configured);
  assert.equal(rawJson.includes(fakeSecret), false);
  assert.equal(configured.items.find((i) => i.id === 'paymob').status, 'ready');
  assert.equal(configured.items.find((i) => i.id === 'eta').status, 'ready');
  assert.equal(configured.items.find((i) => i.id === 'eta').mode, 'preprod');
  assert.equal(configured.items.find((i) => i.id === 'whatsapp').status, 'partial');
  assert.equal(configured.items.find((i) => i.id === 'gemini').status, 'ready');
  assert.equal(configured.items.find((i) => i.id === 'backups').status, 'ready');
});

test('owner portal (/admin), integrations matrix, Partitioned iframe cookie, and Paymob HMAC webhook work end-to-end', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-int-'));
  const adminKey = crypto.randomBytes(18).toString('base64url');
  const paymobHmac = crypto.randomBytes(18).toString('hex');
  const paymobSecret = 'paymob-secret-never-expose';
  const srv = createSaasServer({
    dataDir: dir,
    env: {
      SAAS_ADMIN_KEY: adminKey,
      ALLOW_IFRAME: '1',
      PAYMOB_SECRET_KEY: paymobSecret,
      PAYMOB_PUBLIC_KEY: 'pk_test_demo',
      PAYMOB_HMAC_SECRET: paymobHmac,
      PAYMOB_INTEGRATION_IDS: '12345',
      ETA_ENVIRONMENT: 'preprod',
    },
  });
  const base = `http://127.0.0.1:${await srv.start(0, '127.0.0.1')}`;
  try {
    // /admin page renders cleanly with cache-busted script and RTL viewport
    const adminHtmlRes = await fetch(`${base}/admin`);
    assert.equal(adminHtmlRes.status, 200);
    const adminHtml = await adminHtmlRes.text();
    assert.match(adminHtml, /dir="rtl"/);
    assert.match(adminHtml, /viewport-fit=cover/);
    assert.match(adminHtml, /saas-admin\.js\?v=2/);

    // Bad admin key is rejected
    const badLogin = await fetch(`${base}/api/saas/admin/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-key' }),
    });
    assert.equal(badLogin.status, 401);

    // Valid admin key over HTTPS proxy emits Partitioned SameSite=None cookie
    const goodLogin = await fetch(`${base}/api/saas/admin/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ password: adminKey }),
    });
    assert.equal(goodLogin.status, 200);
    const setCookie = goodLogin.headers.get('set-cookie') || '';
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=None;\s*Secure;\s*Partitioned/i);
    const cookieHeader = setCookie.split(';')[0];

    // Overview returns secret-free integrations readiness matrix
    const overviewRes = await fetch(`${base}/api/saas/admin/overview`, {
      headers: { cookie: cookieHeader },
    });
    assert.equal(overviewRes.status, 200);
    const overviewRaw = await overviewRes.text();
    assert.equal(overviewRaw.includes(adminKey), false);
    assert.equal(overviewRaw.includes(paymobHmac), false);
    assert.equal(overviewRaw.includes(paymobSecret), false);
    const overview = JSON.parse(overviewRaw);
    assert.equal(overview.paymobConfigured, true);
    assert.equal(overview.integrations.items.length, 6);
    assert.equal(overview.integrations.items.find((i) => i.id === 'paymob').status, 'ready');
    assert.equal(overview.integrations.items.find((i) => i.id === 'eta').mode, 'preprod');

    // HQ overview & licenses routes respond cleanly
    assert.equal((await fetch(`${base}/api/saas/admin/hq/overview`, { headers: { cookie: cookieHeader } })).status, 200);
    assert.equal((await fetch(`${base}/api/saas/admin/hq/licenses`, { headers: { cookie: cookieHeader } })).status, 200);

    // Paymob webhook rejects invalid HMAC signature
    const txn = {
      id: 999111,
      amount_cents: 1000000,
      created_at: new Date().toISOString(),
      currency: 'EGP',
      error_occured: false,
      has_parent_transaction: false,
      integration_id: 12345,
      is_3d_secure: true,
      is_auth: false,
      is_capture: false,
      is_refunded: false,
      is_standalone_payment: true,
      is_voided: false,
      order: { id: 777, merchant_order_id: 'pay_nonexistent_test' },
      owner: 1,
      pending: false,
      source_data: { pan: '1234', sub_type: 'MasterCard', type: 'card' },
      success: true,
    };
    const badHmacRes = await fetch(`${base}/api/saas/webhooks/paymob?hmac=deadbeef`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ obj: txn }),
    });
    assert.equal(badHmacRes.status, 401);

    // Valid HMAC passes signature check and reaches payment lookup cleanly (404 for unknown order id)
    const validHmac = signPaymobTxn(txn, paymobHmac);
    const validHmacRes = await fetch(`${base}/api/saas/webhooks/paymob?hmac=${validHmac}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ obj: txn }),
    });
    assert.equal(validHmacRes.status, 404);

    // Public pages carry RTL + responsive viewport metadata
    for (const route of ['/', '/landing', '/signup', '/store', '/track', '/guide']) {
      const r = await fetch(`${base}${route}`);
      assert.equal(r.status, 200, `Expected 200 on ${route}`);
      const html = await r.text();
      assert.match(html, /name="viewport"/i, `Missing viewport meta on ${route}`);
      assert.match(html, /dir="rtl"/i, `Missing dir="rtl" on ${route}`);
    }
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('single-shop server without SAAS_MODE or SAAS_ADMIN_KEY keeps /admin closed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-single-'));
  const srv = createSaasServer({ dataDir: dir, env: {} });
  const base = `http://127.0.0.1:${await srv.start(0, '127.0.0.1')}`;
  try {
    const res = await fetch(`${base}/api/saas/admin/overview`);
    assert.equal(res.status >= 400, true);
    const adminPage = await fetch(`${base}/admin`);
    assert.equal(adminPage.status, 404);
  } finally {
    await srv.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
