import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { backfillMissingSyncAccounting } from '../src/sync-protocol.js';

const DEVICE_ID = 'device_pos_0001';

async function makeClient(app) {
  const base = `http://127.0.0.1:${await app.start(0)}`;
  const call = async (p, { method = 'GET', body, jar } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(jar ? { cookie: jar } : {}),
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

test('sync sales, split/credit, stock-move, opening stock reconcile books health, AR, and shifts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sync-acct-'));
  const app = createApp({ dataDir: dir, env: { TRUST_PROXY: 'false' } });
  const { call, jarOf } = await makeClient(app);

  try {
    const setup = await call('/api/setup', {
      method: 'POST',
      body: { businessName: 'سوبر ماركت المزامنة', password: 'Strong-Password-2026', currency: 'جنيه', taxRate: 0 },
    });
    assert.equal(setup.status, 200);
    const owner = jarOf(setup);

    // 1. Open owner shift with 100 EGP opening cash
    const shiftOpen = await call('/api/shifts/open', { method: 'POST', jar: owner, body: { openingCash: 100 } });
    assert.equal(shiftOpen.status, 201);
    const shiftId = shiftOpen.body.shift.id;

    // 2. Create product with stock=10, cost=60, price=100 (opening inv = 600)
    const pRes = await call('/api/products', {
      method: 'POST',
      jar: owner,
      body: { sku: 'SYNCAC-1', name: 'شاي ليبتون', barcode: '622000100', price: 100, cost: 60, stock: 10 },
    });
    assert.equal(pRes.status, 200);
    const prodId = pRes.body.product.id;

    // 3. Create customer for credit / mixed sync sale
    const cRes = await call('/api/parties', {
      method: 'POST',
      jar: owner,
      body: { type: 'customer', name: 'طارق علي', phone: '01055556666', creditLimit: 500 },
    });
    assert.equal(cRes.status, 201);
    const partyId = cRes.body.party.id;

    // 4. Normal POS cash sale of qty=1 -> stock=9, INV=540
    const posSale = await call('/api/sales', {
      method: 'POST',
      jar: owner,
      body: { items: [{ productId: prodId, qty: 1 }], method: 'cash', paid: 100 },
    });
    assert.equal(posSale.status, 200);

    // 5. Synced cash sale of qty=2 (exact user repro scenario!) -> stock=7, INV=420
    const syncRes1 = await call('/api/sync/push', {
      method: 'POST',
      jar: owner,
      body: {
        deviceId: DEVICE_ID,
        events: [{
          id: '10000000-0000-4000-8000-000000000001',
          deviceId: DEVICE_ID,
          sequence: 1,
          entity: 'sale',
          operation: 'create',
          entityId: 'sync-sale-1',
          createdAt: new Date().toISOString(),
          payload: {
            items: [{ productId: prodId, qty: 2, price: 100 }],
            method: 'cash',
            paid: 200,
          },
        }],
      },
    });
    assert.equal(syncRes1.status, 200);
    assert.equal(syncRes1.body.appliedCount, 1);

    // Verify exact user scenario: 2 sales, stock=7, INV ledger=420 == actual=420, health OK!
    const productsAfter = await call('/api/products', { jar: owner });
    assert.equal(productsAfter.body.products.find((p) => p.id === prodId).stock, 7);

    const health1 = await call('/api/books/health', { jar: owner });
    assert.equal(health1.status, 200);
    assert.equal(health1.body.ok, true, JSON.stringify(health1.body.checks));
    const invCheck1 = health1.body.checks.find((c) => c.key === 'inv');
    assert.equal(invCheck1.ledger, 420);
    assert.equal(invCheck1.other, 420);

    // Shift expectedCash = 100 (open) + 100 (POS) + 200 (sync cash) = 400
    const shift1 = await call('/api/shifts/current', { jar: owner });
    assert.equal(shift1.body.shift.expectedCash, 400);

    // Verify synced sale preserved by='sync:...' and linked to open shiftId
    const sales1 = await call('/api/sales', { jar: owner });
    const syncedRow = sales1.body.sales.find((s) => s.id === 'sync-sale-1');
    assert.ok(syncedRow);
    assert.equal(syncedRow.by, `sync:${DEVICE_ID}`);
    assert.equal(syncedRow.shiftId, shiftId);

    // 6. Batch with:
    //    - new product with opening stock (5 * 40 = 200)
    //    - stock adjustment (-1 * 60 = -60 on prodId -> stock=6, INV=360)
    //    - split payment sale (qty=1 on prodId -> 40 cash + 30 instapay + 30 credit for طارق)
    //    - invalid credit sale (unknown customer) -> MUST stay pending_review without touching stock!
    //    - invalid sale (unmatched product) -> MUST stay pending_review without touching stock!
    const nowIso = new Date().toISOString();
    const syncRes2 = await call('/api/sync/push', {
      method: 'POST',
      jar: owner,
      body: {
        deviceId: DEVICE_ID,
        events: [
          {
            id: '10000000-0000-4000-8000-000000000002',
            deviceId: DEVICE_ID,
            sequence: 2,
            entity: 'product',
            operation: 'create',
            entityId: 'sync-prod-new',
            createdAt: nowIso,
            payload: { name: 'نسكافيه', price: 70, cost: 40, stock: 5, barcode: '622000999' },
          },
          {
            id: '10000000-0000-4000-8000-000000000003',
            deviceId: DEVICE_ID,
            sequence: 3,
            entity: 'stock-move',
            operation: 'create',
            entityId: 'sync-move-1',
            createdAt: nowIso,
            payload: { productId: prodId, qty: -1, type: 'adjust' },
          },
          {
            id: '10000000-0000-4000-8000-000000000004',
            deviceId: DEVICE_ID,
            sequence: 4,
            entity: 'sale',
            operation: 'create',
            entityId: 'sync-sale-split',
            createdAt: nowIso,
            payload: {
              items: [{ productId: prodId, qty: 1, price: 100 }],
              partyId,
              payments: [
                { method: 'cash', amount: 40 },
                { method: 'instapay', amount: 30, reference: 'IP-SYNC-1' },
                { method: 'credit', amount: 30 },
              ],
            },
          },
          {
            id: '10000000-0000-4000-8000-000000000005',
            deviceId: DEVICE_ID,
            sequence: 5,
            entity: 'sale',
            operation: 'create',
            entityId: 'sync-sale-bad-credit',
            createdAt: nowIso,
            payload: {
              items: [{ productId: prodId, qty: 1, price: 100 }],
              method: 'credit',
              paid: 0,
              customer: 'عميل غير مسجل',
            },
          },
          {
            id: '10000000-0000-4000-8000-000000000006',
            deviceId: DEVICE_ID,
            sequence: 6,
            entity: 'sale',
            operation: 'create',
            entityId: 'sync-sale-bad-prod',
            createdAt: nowIso,
            payload: {
              items: [{ productId: 'ghost-product-id', name: 'منتج وهمي', qty: 1, price: 50 }],
              method: 'cash',
              paid: 50,
            },
          },
          {
            id: '10000000-0000-4000-8000-000000000007',
            deviceId: DEVICE_ID,
            sequence: 7,
            entity: 'sale',
            operation: 'create',
            entityId: 'sync-sale-underpaid',
            createdAt: nowIso,
            payload: {
              items: [{ productId: prodId, qty: 1, price: 100 }],
              method: 'cash',
              paid: 50,
            },
          },
        ],
      },
    });
    assert.equal(syncRes2.status, 200);
    assert.equal(syncRes2.body.appliedCount, 3);
    assert.equal(syncRes2.body.queuedCount, 3);

    // Invalid events MUST NOT have mutated stock of prodId (7 - 1 adjust - 1 split sale = 5)
    const prodList2 = await call('/api/products', { jar: owner });
    const tea = prodList2.body.products.find((p) => p.id === prodId);
    const nescafe = prodList2.body.products.find((p) => p.id === 'sync-prod-new');
    assert.equal(tea.stock, 5); // 5 * 60 = 300
    assert.equal(nescafe.stock, 5); // 5 * 40 = 200 -> total INV = 500

    // Customer AR balance updated by ONLY the 30 EGP credit slice
    const parties2 = await call('/api/parties?type=customer', { jar: owner });
    assert.equal(parties2.body.parties.find((p) => p.id === partyId).balance, 30);

    // Shift expectedCash = 400 + 40 (cash slice only; instapay 30 & credit 30 excluded) = 440
    const shift2 = await call('/api/shifts/current', { jar: owner });
    assert.equal(shift2.body.shift.expectedCash, 440);

    // Full accounting health MUST pass across ALL 5 checks (trial, ar, ap, inv, bs)
    const health2 = await call('/api/books/health', { jar: owner });
    assert.equal(health2.status, 200);
    assert.equal(health2.body.ok, true, JSON.stringify(health2.body.checks));
    assert.equal(health2.body.checks.find((c) => c.key === 'inv').ledger, 500);
    assert.equal(health2.body.checks.find((c) => c.key === 'ar').ledger, 30);

    // Retrying the exact same batch must NOT double-post or change balances
    const retryCount = health2.body.entries;
    const retry = await call('/api/sync/push', {
      method: 'POST',
      jar: owner,
      body: {
        deviceId: DEVICE_ID,
        events: [{
          id: '10000000-0000-4000-8000-000000000004',
          deviceId: DEVICE_ID,
          sequence: 4,
          entity: 'sale',
          operation: 'create',
          entityId: 'sync-sale-split',
          createdAt: nowIso,
          payload: { items: [{ productId: prodId, qty: 1, price: 100 }] },
        }],
      },
    });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.accepted[0].duplicate, true);
    const health3 = await call('/api/books/health', { jar: owner });
    assert.equal(health3.body.entries, retryCount);
    assert.equal(health3.body.ok, true);
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('startup backfill posts missing journal entries for legacy synced sales once and idempotently', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sync-backfill-'));
  let app = createApp({ dataDir: dir, env: { TRUST_PROXY: 'false' } });
  let c = await makeClient(app);

  // Seed legacy unposted synced sale (no `id`, no journal entry)
  const setup = await c.call('/api/setup', {
    method: 'POST',
    body: { businessName: 'دكان الترحيل', password: 'Strong-Password-2026', currency: 'جنيه', taxRate: 0 },
  });
  const owner = c.jarOf(setup);
  const pRes = await c.call('/api/products', {
    method: 'POST',
    jar: owner,
    body: { sku: 'SYNCAC-2', name: 'سكر', price: 50, cost: 30, stock: 10 },
  });
  const prodId = pRes.body.product.id;

  // Simulate pre-fix state directly in SQLite data: stock already deducted to 8,
  // legacy synced sale has NO `id` and NO journal entry.
  app.data.products.find((p) => p.id === prodId).stock = 8;
  app.data.sales.unshift({
    no: 2001,
    at: new Date().toISOString(),
    items: [{ productId: prodId, name: 'سكر', qty: 2, price: 50, cost: 30 }],
    subtotal: 100,
    discount: 0,
    tax: 0,
    total: 100,
    method: 'cash',
    paid: 100,
    change: 0,
    customer: '',
    by: 'sync:legacy_device_01',
    clientId: '99999999-9999-4999-8999-999999999999',
    syncEntityId: 'legacy-sale-1',
  });
  app.store.save(app.data);
  await app.stop();

  // First restart: backfill MUST post the missing journal entry and fix health!
  app = createApp({ dataDir: dir, env: { TRUST_PROXY: 'false' } });
  c = await makeClient(app);
  const login1 = await c.call('/api/login', { method: 'POST', body: { username: 'owner', password: 'Strong-Password-2026' } });
  const jar1 = c.jarOf(login1);
  const h1 = await c.call('/api/books/health', { jar: jar1 });
  assert.equal(h1.status, 200);
  assert.equal(h1.body.ok, true, JSON.stringify(h1.body.checks));
  assert.equal(h1.body.checks.find((x) => x.key === 'inv').ledger, 240);
  assert.equal(h1.body.checks.find((x) => x.key === 'inv').other, 240);
  const entriesAfterFirstBoot = h1.body.entries;
  await app.stop();

  // Second restart: backfill MUST be idempotent (zero duplicate entries)!
  app = createApp({ dataDir: dir, env: { TRUST_PROXY: 'false' } });
  c = await makeClient(app);
  const login2 = await c.call('/api/login', { method: 'POST', body: { username: 'owner', password: 'Strong-Password-2026' } });
  const jar2 = c.jarOf(login2);
  const h2 = await c.call('/api/books/health', { jar: jar2 });
  assert.equal(h2.body.entries, entriesAfterFirstBoot);
  assert.equal(h2.body.ok, true);
  assert.equal(typeof backfillMissingSyncAccounting, 'function');
  await app.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});
