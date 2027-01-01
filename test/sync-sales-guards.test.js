import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

const DEVICE_ID = 'pos_guard_0001';

async function makeClient(app) {
  const base = `http://127.0.0.1:${await app.start(0)}`;
  const call = async (p, { method = 'GET', body, jar, headers = {} } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(jar ? { cookie: jar } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json, headers: res.headers };
  };
  const jarOf = (r) => r.headers.get('set-cookie').split(';')[0];
  return { base, call, jarOf };
}

test('sync sale guards enforce catalog price, smart clearance, cumulative stock, and discount RBAC', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sync-guards-'));
  const app = createApp({ dataDir: dir, env: { TRUST_PROXY: 'false' } });
  const { call, jarOf } = await makeClient(app);

  try {
    const setup = await call('/api/setup', {
      method: 'POST',
      body: { businessName: 'دكان الحماية', password: 'Strong-Password-2026', currency: 'جنيه', taxRate: 0 },
    });
    assert.equal(setup.status, 200);
    const owner = jarOf(setup);

    // Create product: price 100, cost 60, stock 9
    const pRes = await call('/api/products', {
      method: 'POST',
      jar: owner,
      body: { sku: 'SYNCSA-1', name: 'قهوة عربية', barcode: '622990001', price: 100, cost: 60, stock: 9 },
    });
    assert.equal(pRes.status, 200);
    const prodId = pRes.body.product.id;

    // Pair a cashier device (sell only — NO discount perm)
    const pairCashier = await call('/api/sync/devices', {
      method: 'POST',
      jar: owner,
      body: { deviceId: DEVICE_ID, label: 'كاشير 1', role: 'cashier' },
    });
    assert.equal(pairCashier.status, 201);
    const devHeaders = { 'x-sync-device-token': pairCashier.body.token };

    // Pair a senior device (has discount perm)
    const SENIOR_DEV = 'pos_senior_0001';
    const pairSenior = await call('/api/sync/devices', {
      method: 'POST',
      jar: owner,
      body: { deviceId: SENIOR_DEV, label: 'مشرف 1', role: 'senior' },
    });
    assert.equal(pairSenior.status, 201);
    const seniorHeaders = { 'x-sync-device-token': pairSenior.body.token };

    const nowIso = new Date().toISOString();

    // 1. Price tampering (100 item pushed at price 1) -> MUST be pending_review (both cashier & owner!)
    const tamperCashier = await call('/api/sync/push', {
      method: 'POST',
      headers: devHeaders,
      body: {
        deviceId: DEVICE_ID,
        events: [{
          id: '20000000-0000-4000-8000-000000000001',
          deviceId: DEVICE_ID,
          sequence: 1,
          entity: 'sale',
          operation: 'create',
          entityId: 'sale-tamper-price',
          createdAt: nowIso,
          payload: { items: [{ productId: prodId, qty: 1, price: 1 }], method: 'cash', paid: 1 },
        }],
      },
    });
    assert.equal(tamperCashier.status, 200);
    assert.equal(tamperCashier.body.appliedCount, 0);
    assert.equal(tamperCashier.body.queuedCount, 1);
    assert.equal(tamperCashier.body.accepted[0].status, 'pending_review');
    assert.match(tamperCashier.body.accepted[0].reason, /اختلاف سعر/);

    // Owner pushing tampered price 1 on 100 item -> ALSO quarantined (never silently trusted)
    const tamperOwner = await call('/api/sync/push', {
      method: 'POST',
      jar: owner,
      body: {
        deviceId: 'owner_tab_0001',
        events: [{
          id: '20000000-0000-4000-8000-000000000002',
          deviceId: 'owner_tab_0001',
          sequence: 1,
          entity: 'sale',
          operation: 'create',
          entityId: 'sale-tamper-owner',
          createdAt: nowIso,
          payload: { items: [{ productId: prodId, qty: 1, price: 1 }], method: 'cash', paid: 1 },
        }],
      },
    });
    assert.equal(tamperOwner.status, 200);
    assert.equal(tamperOwner.body.queuedCount, 1);
    assert.match(tamperOwner.body.accepted[0].reason, /اختلاف سعر/);

    // 2. Overselling: qty 50 when stock is 9 -> pending_review with "Not enough stock"
    const oversell = await call('/api/sync/push', {
      method: 'POST',
      headers: devHeaders,
      body: {
        deviceId: DEVICE_ID,
        events: [{
          id: '20000000-0000-4000-8000-000000000003',
          deviceId: DEVICE_ID,
          sequence: 2,
          entity: 'sale',
          operation: 'create',
          entityId: 'sale-oversell-50',
          createdAt: nowIso,
          payload: { items: [{ productId: prodId, qty: 50, price: 100 }], method: 'cash', paid: 5000 },
        }],
      },
    });
    assert.equal(oversell.status, 200);
    assert.equal(oversell.body.queuedCount, 1);
    assert.match(oversell.body.accepted[0].reason, /Not enough stock/);

    // 3. Split-line overselling bypass: two lines of qty 5 + 5 = 10 when stock is 9
    const splitOversell = await call('/api/sync/push', {
      method: 'POST',
      headers: devHeaders,
      body: {
        deviceId: DEVICE_ID,
        events: [{
          id: '20000000-0000-4000-8000-000000000004',
          deviceId: DEVICE_ID,
          sequence: 3,
          entity: 'sale',
          operation: 'create',
          entityId: 'sale-oversell-split',
          createdAt: nowIso,
          payload: {
            items: [
              { productId: prodId, qty: 5, price: 100 },
              { productId: prodId, qty: 5, price: 100 },
            ],
            method: 'cash',
            paid: 1000,
          },
        }],
      },
    });
    assert.equal(splitOversell.status, 200);
    assert.equal(splitOversell.body.queuedCount, 1);
    assert.match(splitOversell.body.accepted[0].reason, /Not enough stock/);

    // 4. Unauthorized discount: cashier pushes discount=100 on 100 sale -> pending_review
    const unauthDiscount = await call('/api/sync/push', {
      method: 'POST',
      headers: devHeaders,
      body: {
        deviceId: DEVICE_ID,
        events: [{
          id: '20000000-0000-4000-8000-000000000005',
          deviceId: DEVICE_ID,
          sequence: 4,
          entity: 'sale',
          operation: 'create',
          entityId: 'sale-unauth-discount',
          createdAt: nowIso,
          payload: { items: [{ productId: prodId, qty: 1, price: 100 }], discount: 100, method: 'cash', paid: 0 },
        }],
      },
    });
    assert.equal(unauthDiscount.status, 200);
    assert.equal(unauthDiscount.body.queuedCount, 1);
    assert.match(unauthDiscount.body.accepted[0].reason, /الخصم محتاج صلاحية من المالك/);

    // 5. Excessive / negative discount by owner -> pending_review
    const badDiscounts = await call('/api/sync/push', {
      method: 'POST',
      jar: owner,
      body: {
        deviceId: 'owner_tab_0001',
        events: [
          {
            id: '20000000-0000-4000-8000-000000000006',
            deviceId: 'owner_tab_0001',
            sequence: 2,
            entity: 'sale',
            operation: 'create',
            entityId: 'sale-excess-discount',
            createdAt: nowIso,
            payload: { items: [{ productId: prodId, qty: 1, price: 100 }], discount: 150, method: 'cash', paid: 0 },
          },
          {
            id: '20000000-0000-4000-8000-000000000007',
            deviceId: 'owner_tab_0001',
            sequence: 3,
            entity: 'sale',
            operation: 'create',
            entityId: 'sale-negative-discount',
            createdAt: nowIso,
            payload: { items: [{ productId: prodId, qty: 1, price: 100 }], discount: -5, method: 'cash', paid: 105 },
          },
          {
            id: '20000000-0000-4000-8000-000000000008',
            deviceId: 'owner_tab_0001',
            sequence: 4,
            entity: 'sale',
            operation: 'create',
            entityId: 'sale-negative-tax',
            createdAt: nowIso,
            payload: { items: [{ productId: prodId, qty: 1, price: 100 }], tax: -10, method: 'cash', paid: 90 },
          },
        ],
      },
    });
    assert.equal(badDiscounts.status, 200);
    assert.equal(badDiscounts.body.appliedCount, 0);
    assert.equal(badDiscounts.body.queuedCount, 3);

    // Stock MUST still be untouched (9), zero sales recorded, accounting healthy
    let prods = await call('/api/products', { jar: owner });
    assert.equal(prods.body.products.find((p) => p.id === prodId).stock, 9);
    let salesList = await call('/api/sales', { jar: owner });
    assert.equal(salesList.body.sales.length, 0);

    // 6. Owner clicking apply-pending MUST keep all 7 price/stock/invalid-amount violations blocked;
    //    only the cashier's permission-gated discount (sale-unauth-discount) may be approved by the owner.
    const applyPending = await call('/api/sync/apply-pending', { method: 'POST', jar: owner, body: {} });
    assert.equal(applyPending.status, 200);
    assert.equal(applyPending.body.applied, 1);
    assert.equal(applyPending.body.remaining, 7);
    const pendingIds = app.data.syncEvents.filter((e) => e.status === 'pending_review').map((e) => e.entityId);
    assert.ok(!pendingIds.includes('sale-unauth-discount'));
    assert.ok(pendingIds.includes('sale-tamper-price'));
    assert.ok(pendingIds.includes('sale-tamper-owner'));
    assert.ok(pendingIds.includes('sale-oversell-50'));
    assert.ok(pendingIds.includes('sale-oversell-split'));
    assert.ok(pendingIds.includes('sale-excess-discount'));
    assert.ok(pendingIds.includes('sale-negative-discount'));
    assert.ok(pendingIds.includes('sale-negative-tax'));

    // 7. Authorized senior discount (10 off 100 -> total 90) succeeds!
    const validDiscount = await call('/api/sync/push', {
      method: 'POST',
      headers: seniorHeaders,
      body: {
        deviceId: SENIOR_DEV,
        events: [{
          id: '20000000-0000-4000-8000-000000000009',
          deviceId: SENIOR_DEV,
          sequence: 1,
          entity: 'sale',
          operation: 'create',
          entityId: 'sale-senior-disc',
          createdAt: nowIso,
          payload: { items: [{ productId: prodId, qty: 1, price: 100 }], discount: 10, method: 'cash', paid: 90 },
        }],
      },
    });
    assert.equal(validDiscount.status, 200);
    assert.equal(validDiscount.body.appliedCount, 1);
    salesList = await call('/api/sales', { jar: owner });
    assert.equal(salesList.body.sales.find((s) => s.id === 'sale-senior-disc').total, 90);

    // 8. Smart clearance effective price (100 with 20% clearance -> 80) succeeds!
    const prodObj = app.data.products.find((p) => p.id === prodId);
    prodObj.clearanceActive = true;
    prodObj.clearancePercent = 20;
    app.store.save(app.data);

    const clearanceSale = await call('/api/sync/push', {
      method: 'POST',
      headers: devHeaders,
      body: {
        deviceId: DEVICE_ID,
        events: [{
          id: '20000000-0000-4000-8000-000000000010',
          deviceId: DEVICE_ID,
          sequence: 5,
          entity: 'sale',
          operation: 'create',
          entityId: 'sale-clearance',
          createdAt: nowIso,
          payload: { items: [{ productId: prodId, qty: 1, price: 80 }], method: 'cash', paid: 80 },
        }],
      },
    });
    assert.equal(clearanceSale.status, 200);
    assert.equal(clearanceSale.body.appliedCount, 1);

    // 9. allowNegative: true permits selling 10 when stock is 6 (stock becomes -4)
    app.data.settings.allowNegative = true;
    app.store.save(app.data);
    const negAllowed = await call('/api/sync/push', {
      method: 'POST',
      headers: devHeaders,
      body: {
        deviceId: DEVICE_ID,
        events: [{
          id: '20000000-0000-4000-8000-000000000011',
          deviceId: DEVICE_ID,
          sequence: 6,
          entity: 'sale',
          operation: 'create',
          entityId: 'sale-allow-neg',
          createdAt: nowIso,
          payload: { items: [{ productId: prodId, qty: 10, price: 80 }], method: 'cash', paid: 800 },
        }],
      },
    });
    assert.equal(negAllowed.status, 200);
    assert.equal(negAllowed.body.appliedCount, 1);

    prods = await call('/api/products', { jar: owner });
    assert.equal(prods.body.products.find((p) => p.id === prodId).stock, -4);

    // Double-entry accounting health MUST remain 100% ok
    const health = await call('/api/books/health', { jar: owner });
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true, JSON.stringify(health.body.checks));
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
