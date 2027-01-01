import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../src/app.js';

async function startTempApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sync-rbac-'));
  const app = createApp({ dataDir: dir });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  const req = async (p, { method = 'GET', body, cookie = '', headers = {} } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* noop */ }
    const setCookie = res.headers.get('set-cookie')?.split(';')[0] || '';
    return { status: res.status, json, cookie: setCookie };
  };
  return { app, dir, req, close: async () => { await app.stop(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('cashier session & paired device token can push sales, cannot mutate products/cost, and revocation blocks access', async () => {
  const ctx = await startTempApp();
  try {
    // 1. Setup owner
    const setup = await ctx.req('/api/setup', {
      method: 'POST',
      body: { businessName: 'سوبر ماركت الاختبار', password: 'ownerPassword123', lang: 'ar' },
    });
    assert.equal(setup.status, 200);
    const ownerCookie = setup.cookie;

    // 2. Create product (price 100, cost 60, stock 10)
    const prodRes = await ctx.req('/api/products', {
      method: 'POST',
      cookie: ownerCookie,
      body: { sku: 'SYNCCA-1', name: 'لبن جهينة', barcode: '6221000000011', price: 100, cost: 60, stock: 10 },
    });
    assert.ok([200, 201].includes(prodRes.status));
    const prod = prodRes.json.product;

    // 3. Create cashier user (sell permission only)
    const userRes = await ctx.req('/api/users', {
      method: 'POST',
      cookie: ownerCookie,
      body: { name: 'أحمد الكاشير', role: 'cashier', pin: '4321' },
    });
    assert.equal(userRes.status, 201);

    // 4. Login as cashier
    const loginRes = await ctx.req('/api/login', { method: 'POST', body: { username: 'أحمد الكاشير', password: '4321' } });
    assert.equal(loginRes.status, 200);
    const cashierCookie = loginRes.cookie;

    // 5. Cashier can check sync status & push a sale event directly
    const st = await ctx.req('/api/sync/status', { cookie: cashierCookie });
    assert.equal(st.status, 200);
    assert.equal(st.json.role, 'cashier');

    const saleEvId = crypto.randomUUID();
    const salePush = await ctx.req('/api/sync/push', {
      method: 'POST',
      cookie: cashierCookie,
      body: {
        deviceId: 'cashier-pos-01',
        events: [{
          id: saleEvId,
          deviceId: 'cashier-pos-01',
          sequence: 1,
          entity: 'sale',
          operation: 'create',
          entityId: crypto.randomUUID(),
          payload: {
            items: [{ productId: prod.id, name: prod.name, qty: 2, price: 100 }],
            method: 'cash',
            paid: 200,
          },
        }],
      },
    });
    assert.equal(salePush.status, 200);
    assert.equal(salePush.json.appliedCount, 1);

    // 6. Cashier CANNOT mutate product price/cost or push stock-move via sync (quarantined to pending_review)
    const forbiddenPush = await ctx.req('/api/sync/push', {
      method: 'POST',
      cookie: cashierCookie,
      body: {
        deviceId: 'cashier-pos-01',
        events: [
          {
            id: crypto.randomUUID(),
            deviceId: 'cashier-pos-01',
            sequence: 2,
            entity: 'product',
            operation: 'update',
            entityId: prod.id,
            payload: { price: 1, cost: 0 },
          },
          {
            id: crypto.randomUUID(),
            deviceId: 'cashier-pos-01',
            sequence: 3,
            entity: 'stock-move',
            operation: 'create',
            entityId: crypto.randomUUID(),
            payload: { productId: prod.id, qty: 50, type: 'adjust' },
          },
        ],
      },
    });
    assert.equal(forbiddenPush.status, 200);
    assert.equal(forbiddenPush.json.appliedCount, 0);
    assert.equal(forbiddenPush.json.queuedCount, 2);
    assert.equal(ctx.app.data.products.find((p) => p.id === prod.id).price, 100);
    assert.equal(ctx.app.data.products.find((p) => p.id === prod.id).stock, 8);

    // 7. Pull redacts cost for cashier without 'cost' perm
    const pullCashier = await ctx.req('/api/sync/pull?after=0&limit=20', { cookie: cashierCookie });
    assert.equal(pullCashier.status, 200);
    for (const ev of pullCashier.json.events) {
      assert.equal('cost' in (ev.payload || {}), false);
    }

    // 8. Owner pairs a dedicated cashier device token (no cookie needed)
    const pair = await ctx.req('/api/sync/devices', {
      method: 'POST',
      cookie: ownerCookie,
      body: { deviceId: 'pos-tablet-02', label: 'تابلت الكاشير 2', role: 'cashier' },
    });
    assert.equal(pair.status, 201);
    const devToken = pair.json.token;

    const devPush = await ctx.req('/api/sync/push', {
      method: 'POST',
      headers: { 'x-sync-device-token': devToken },
      body: {
        deviceId: 'pos-tablet-02',
        events: [{
          id: crypto.randomUUID(),
          deviceId: 'pos-tablet-02',
          sequence: 1,
          entity: 'sale',
          operation: 'create',
          entityId: crypto.randomUUID(),
          payload: {
            items: [{ productId: prod.id, name: prod.name, qty: 1, price: 100 }],
            method: 'cash',
            paid: 100,
          },
        }],
      },
    });
    assert.equal(devPush.status, 200);
    assert.equal(devPush.json.appliedCount, 1);
    assert.equal(ctx.app.data.products.find((p) => p.id === prod.id).stock, 7);

    // Device token CANNOT spoof another deviceId
    const spoof = await ctx.req('/api/sync/push', {
      method: 'POST',
      headers: { 'x-sync-device-token': devToken },
      body: { deviceId: 'other-device-99', events: [] },
    });
    assert.equal(spoof.status, 403);

    // 9. Cashier cannot call owner-only apply-pending or device pairing
    const unauthApply = await ctx.req('/api/sync/apply-pending', { method: 'POST', cookie: cashierCookie, body: {} });
    assert.equal(unauthApply.status, 403);

    // 10. Revoking device token immediately rejects further requests with 401
    const revoke = await ctx.req('/api/sync/devices/pos-tablet-02', { method: 'DELETE', cookie: ownerCookie, body: {} });
    assert.equal(revoke.status, 200);
    const afterRevoke = await ctx.req('/api/sync/status', { headers: { 'x-sync-device-token': devToken } });
    assert.equal(afterRevoke.status, 401);
  } finally {
    await ctx.close();
  }
});
