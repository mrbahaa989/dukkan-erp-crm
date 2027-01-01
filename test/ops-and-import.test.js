import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../src/app.js';
import { createLicenseServer } from '../scripts/license-server-example.mjs';

const json = { 'content-type': 'application/json' };
const cookieOf = (res) => (res.headers.getSetCookie?.() || [res.headers.get('set-cookie')].filter(Boolean))
  .map((c) => c.split(';')[0])
  .join('; ');

async function withServer(fn, opts = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-ops-imp-'));
  const app = createApp({ dataDir, env: { TRUST_PROXY: 'false', ...(opts.env || {}) } });
  const base = `http://127.0.0.1:${await app.start(0)}`;
  try {
    await fn({ app, base, dataDir });
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

function signTestLicense(privateKey, payloadObj) {
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.sign(null, Buffer.from(payload), privateKey).toString('base64url');
  return `${payload}.${sig}`;
}

test('sessions API is owner-only, hides tokenHash, and revokes a single employee device immediately', async () => {
  await withServer(async ({ base }) => {
    const setupRes = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ businessName: 'متجر الجلسات', password: 'Strong-Owner-Password-2026' }),
    });
    assert.equal(setupRes.status, 200);
    const ownerCookie = cookieOf(setupRes);

    // Create cashier employee
    const empRes = await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: { ...json, cookie: ownerCookie },
      body: JSON.stringify({ name: 'أحمد كاشير', role: 'cashier', pin: '4321' }),
    });
    assert.equal(empRes.status, 201);

    // Log in as cashier from a separate UA
    const empLogin = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { ...json, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/126.0' },
      body: JSON.stringify({ username: 'أحمد كاشير', password: '4321' }),
    });
    assert.equal(empLogin.status, 200);
    const empCookie = cookieOf(empLogin);

    // Cashier blocked from sessions list and revoke
    const deniedList = await fetch(`${base}/api/sessions`, { headers: { cookie: empCookie } });
    assert.equal(deniedList.status, 403);

    // Owner lists sessions without tokenHash leakage
    const listRes = await fetch(`${base}/api/sessions`, { headers: { cookie: ownerCookie } });
    assert.equal(listRes.status, 200);
    const { sessions } = await listRes.json();
    assert.equal(sessions.length, 2);
    assert.ok(sessions.some((s) => s.current === true));
    assert.ok(sessions.every((s) => !('tokenHash' in s) && !('token' in s)));

    const empSession = sessions.find((s) => !s.current);
    assert.ok(empSession);
    assert.equal(empSession.name, 'أحمد كاشير');

    // Nonexistent session returns 404
    const missRes = await fetch(`${base}/api/sessions/nonexistent_id_123`, {
      method: 'DELETE',
      headers: { ...json, cookie: ownerCookie },
      body: '{}',
    });
    assert.equal(missRes.status, 404);

    // Cashier cannot revoke sessions
    const deniedDel = await fetch(`${base}/api/sessions/${empSession.id}`, {
      method: 'DELETE',
      headers: { ...json, cookie: empCookie },
      body: '{}',
    });
    assert.equal(deniedDel.status, 403);

    // Owner revokes employee session
    const delRes = await fetch(`${base}/api/sessions/${empSession.id}`, {
      method: 'DELETE',
      headers: { ...json, cookie: ownerCookie },
      body: '{}',
    });
    assert.equal(delRes.status, 200);
    const delJson = await delRes.json();
    assert.equal(delJson.ok, true);
    assert.equal(delJson.revokedCurrent, false);

    // Employee session is immediately invalidated
    const empAfter = await fetch(`${base}/api/basics`, { headers: { cookie: empCookie } });
    assert.equal(empAfter.status, 401);

    // Owner session remains active
    const ownerAfter = await fetch(`${base}/api/basics`, { headers: { cookie: ownerCookie } });
    assert.equal(ownerAfter.status, 200);
  });
});

test('ops health API is owner-only and exposes safe operational metrics with zero secrets', async () => {
  await withServer(async ({ base }) => {
    const setupRes = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ businessName: 'متجر الصحة', password: 'Strong-Owner-Password-2026' }),
    });
    const ownerCookie = cookieOf(setupRes);

    await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: { ...json, cookie: ownerCookie },
      body: JSON.stringify({ name: 'سارة', role: 'cashier', pin: '6543' }),
    });
    const empLogin = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'سارة', password: '6543' }),
    });
    const empCookie = cookieOf(empLogin);

    const denied = await fetch(`${base}/api/ops/health`, { headers: { cookie: empCookie } });
    assert.equal(denied.status, 403);

    const healthRes = await fetch(`${base}/api/ops/health`, { headers: { cookie: ownerCookie } });
    assert.equal(healthRes.status, 200);
    const rawText = await healthRes.text();
    const health = JSON.parse(rawText);

    assert.equal(typeof health.storage, 'string');
    assert.equal(typeof health.dbBytes, 'number');
    assert.equal(health.activeSessions, 2);
    assert.equal(typeof health.backupStale, 'boolean');
    assert.equal(health.etaConfigured, true);
    assert.equal(health.whatsappConfigured, true);
    assert.equal(health.geminiConfigured, true);
    assert.equal(typeof health.licenseStatus, 'string');
    assert.equal(health.licenseRemoteConfigured, false);
    assert.equal(typeof health.uptimeSec, 'number');

    // Never leak secrets or tokens
    assert.equal(rawText.includes('SECRET_TEST_KEY_999'), false);
    assert.equal(rawText.includes('WA_SECRET_TOKEN_999'), false);
    assert.equal(rawText.includes('GEMINI_SECRET_999'), false);
    assert.equal(rawText.includes('tokenHash'), false);
  }, {
    env: {
      ETA_CLIENT_ID: 'eta-client-id-123',
      ETA_CLIENT_SECRET: 'SECRET_TEST_KEY_999',
      WHATSAPP_PHONE_NUMBER_ID: '1234567890',
      WHATSAPP_ACCESS_TOKEN: 'WA_SECRET_TOKEN_999',
      GEMINI_API_KEY: 'GEMINI_SECRET_999',
    },
  });
});

test('CSV product import preview is dry-run and commit skips invalid rows', async () => {
  await withServer(async ({ base }) => {
    const setupRes = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ businessName: 'متجر CSV', password: 'Strong-Owner-Password-2026' }),
    });
    const ownerCookie = cookieOf(setupRes);

    // Seed one existing product that should be classified as "update"
    const prodRes = await fetch(`${base}/api/products`, {
      method: 'POST',
      headers: { ...json, cookie: ownerCookie },
      body: JSON.stringify({ sku: 'OPSAND-1', name: 'شاي قديم', barcode: '6221112223334', price: 25, cost: 15, stock: 5 }),
    });
    assert.ok([200, 201].includes(prodRes.status));

    const csv = [
      'name,barcode,sku,price,cost,stock',
      'شاي جديد,6221112223334,TEA-1,30,18,12',
      'سكر ناعم,6221112229991,SUG-1,40,30,20',
      'سكر مكرر,6221112229991,SUG-2,42,31,5',
      ',6221112228888,BAD-1,10,5,1',
      'منتج بسعر سالب,6221112227777,BAD-2,-5,2,1',
    ].join('\n');

    // Preview does NOT mutate products
    const previewRes = await fetch(`${base}/api/products/import/preview`, {
      method: 'POST',
      headers: { cookie: ownerCookie },
      body: csv,
    });
    assert.equal(previewRes.status, 200);
    const preview = await previewRes.json();
    assert.deepEqual(preview.summary, { total: 5, valid: 3, invalid: 2, creates: 2, updates: 1 });
    assert.equal(preview.rows[0].action, 'update');
    assert.equal(preview.rows[2].warnings.some((w) => w.includes('باركود مكرر')), true);
    assert.equal(preview.rows[3].action, 'skip');
    assert.equal(preview.rows[4].action, 'skip');

    const beforeList = await (await fetch(`${base}/api/products`, { headers: { cookie: ownerCookie } })).json();
    assert.equal(beforeList.products.length, 1);

    // Commit imports valid rows and skips invalid ones
    const importRes = await fetch(`${base}/api/products/import`, {
      method: 'POST',
      headers: { cookie: ownerCookie },
      body: csv,
    });
    assert.equal(importRes.status, 200);
    const imp = await importRes.json();
    assert.equal(imp.created, 1); // سكر ناعم created, then سكر مكرر updates same barcode
    assert.equal(imp.updated, 2); // شاي قديم + سكر مكرر
    assert.equal(imp.skipped, 2);
  });
});

test('standalone license server verifies Ed25519 keys, store binding, expiry, and revocations', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spkiBase64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const revokedIds = new Set(['lic-revoked']);

  const server = createLicenseServer({ publicKeySpki: spkiBase64, revokedIds });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const future = new Date(Date.now() + 30 * 864e5).toISOString();
    const past = new Date(Date.now() - 864e5).toISOString();

    const validKey = signTestLicense(privateKey, { id: 'lic-ok', customer: 'Shop A', storeCode: 'STR-AAA111', expires: future });
    const revokedKey = signTestLicense(privateKey, { id: 'lic-revoked', customer: 'Shop B', storeCode: 'STR-BBB222', expires: future });
    const expiredKey = signTestLicense(privateKey, { id: 'lic-exp', customer: 'Shop C', storeCode: 'STR-CCC333', expires: past });

    const verify = async (body) => (await fetch(`${base}/verify`, { method: 'POST', headers: json, body: JSON.stringify(body) })).json();

    const rHealth = await (await fetch(`${base}/health`)).json();
    assert.equal(rHealth.ok, true);

    const rOk = await verify({ key: validKey, storeCode: 'STR-AAA111' });
    assert.equal(rOk.valid, true);
    assert.equal(rOk.revoked, false);
    assert.equal(rOk.payload.id, 'lic-ok');

    const rStoreMismatch = await verify({ key: validKey, storeCode: 'STR-WRONG' });
    assert.equal(rStoreMismatch.valid, false);
    assert.equal(rStoreMismatch.revoked, false);

    const rRevoked = await verify({ key: revokedKey, storeCode: 'STR-BBB222' });
    assert.equal(rRevoked.valid, false);
    assert.equal(rRevoked.revoked, true);

    const rExpired = await verify({ key: expiredKey, storeCode: 'STR-CCC333' });
    assert.equal(rExpired.valid, false);
    assert.equal(rExpired.revoked, false);

    const rBadSig = await verify({ key: validKey.slice(0, -3) + 'AAA', storeCode: 'STR-AAA111' });
    assert.equal(rBadSig.valid, false);
    assert.equal(rBadSig.revoked, false);
    assert.equal(rBadSig.payload, null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
