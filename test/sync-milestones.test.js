import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../src/app.js';

async function startTempApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sync-ms-'));
  const app = createApp({ dataDir: dir });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  const req = async (p, { method = 'GET', body, cookie = '', headers = {} } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* noop */ }
    const setCookie = res.headers.get('set-cookie')?.split(';')[0] || '';
    return { status: res.status, json, cookie: setCookie };
  };
  return {
    app,
    dir,
    base,
    req,
    close: async () => {
      await app.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('QR/6-digit pairing code stores hash only, pairs once, enforces expiry/reuse and rate limit', async () => {
  const ctx = await startTempApp();
  try {
    const setup = await ctx.req('/api/setup', {
      method: 'POST',
      body: { businessName: 'متجر الفروع المتعددة', password: 'ownerPassword123', lang: 'ar' },
    });
    assert.equal(setup.status, 200);
    const ownerCookie = setup.cookie;

    // Create second branch warehouse
    const wh2Res = await ctx.req('/api/erp/warehouses', {
      method: 'POST',
      cookie: ownerCookie,
      body: { code: 'BR-2', name: 'فرع المعادي' },
    });
    assert.equal(wh2Res.status, 201);
    const wh2Id = wh2Res.json.warehouse.id;

    // Generate 6-digit pairing code + QR
    const gen = await ctx.req('/api/sync/pair/code', {
      method: 'POST',
      cookie: ownerCookie,
      body: { label: 'تابلت فرع المعادي', role: 'cashier', warehouseId: wh2Id },
    });
    assert.equal(gen.status, 201);
    assert.match(gen.json.code, /^\d{6}$/);
    assert.ok(String(gen.json.qrSvg || '').trim().startsWith('<svg'));
    assert.equal(gen.json.warehouseId, wh2Id);
    assert.ok(gen.json.pairingUrl.includes(`pair=${gen.json.code}`));

    // Raw code must NOT be persisted in state
    const stored = ctx.app.data.syncPairingCodes.find((c) => c.id === gen.json.id);
    assert.ok(stored);
    assert.equal(stored.code, undefined);
    assert.ok(typeof stored.codeHash === 'string' && stored.codeHash.length >= 32);

    // Listing active codes must NOT expose raw code or hash
    const listRes = await ctx.req('/api/sync/pair/codes', { cookie: ownerCookie });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.codes.length, 1);
    assert.equal(listRes.json.codes[0].code, undefined);
    assert.equal(listRes.json.codes[0].codeHash, undefined);

    // Wrong code is rejected (401)
    const bad = await ctx.req('/api/sync/pair/claim', {
      method: 'POST',
      body: { code: gen.json.code === '000000' ? '999999' : '000000', label: 'جهاز غير مصرح' },
    });
    assert.equal(bad.status, 401);

    // Valid code claims once and returns device token + warehouseId
    const claim = await ctx.req('/api/sync/pair/claim', {
      method: 'POST',
      body: { code: gen.json.code, label: 'جهاز فرع المعادي' },
    });
    assert.equal(claim.status, 200);
    assert.ok(claim.json.token);
    assert.equal(claim.json.device.warehouseId, wh2Id);

    // Reusing the same code fails (401)
    const reuse = await ctx.req('/api/sync/pair/claim', {
      method: 'POST',
      body: { code: gen.json.code, label: 'محاولة إعادة استخدام' },
    });
    assert.equal(reuse.status, 401);

    // Paired device token can read status & queue
    const st = await ctx.req('/api/sync/status', { headers: { 'x-sync-device-token': claim.json.token } });
    assert.equal(st.status, 200);
    const q = await ctx.req('/api/sync/queue', { headers: { 'x-sync-device-token': claim.json.token } });
    assert.equal(q.status, 200);

    // Revoking an unused code works
    const gen2 = await ctx.req('/api/sync/pair/code', {
      method: 'POST',
      cookie: ownerCookie,
      body: { label: 'كود للإلغاء', role: 'cashier' },
    });
    assert.equal(gen2.status, 201);
    const del = await ctx.req(`/api/sync/pair/codes/${gen2.json.id}`, { method: 'DELETE', cookie: ownerCookie, body: {} });
    assert.equal(del.status, 200);
    const afterDel = await ctx.req('/api/sync/pair/claim', { method: 'POST', body: { code: gen2.json.code } });
    assert.equal(afterDel.status, 401);

    // Repeated invalid attempts trigger rate limiter (429)
    let hit429 = false;
    for (let i = 0; i < 10; i++) {
      const r = await ctx.req('/api/sync/pair/claim', { method: 'POST', body: { code: '123456' } });
      if (r.status === 429) { hit429 = true; break; }
    }
    assert.equal(hit429, true, 'expected pairing rate limiter to return 429 after repeated bad attempts');
  } finally {
    await ctx.close();
  }
});

test('branch-scoped sales, stock transfers, price conflict queue/resolution, and branches summary', async () => {
  const ctx = await startTempApp();
  try {
    const setup = await ctx.req('/api/setup', {
      method: 'POST',
      body: { businessName: 'سلسلة دكان الاختبار', password: 'ownerPassword123', lang: 'ar' },
    });
    const ownerCookie = setup.cookie;

    // Create second branch
    const wh2Res = await ctx.req('/api/erp/warehouses', {
      method: 'POST',
      cookie: ownerCookie,
      body: { code: 'BR-2', name: 'فرع مدينة نصر' },
    });
    assert.equal(wh2Res.status, 201);
    const wh2Id = wh2Res.json.warehouse.id;
    const whMainId = ctx.app.data.warehouses[0].id;

    // Create product with 20 units in main warehouse
    const prodRes = await ctx.req('/api/products', {
      method: 'POST',
      cookie: ownerCookie,
      body: { sku: 'SYNCMI-1', name: 'قهوة برازيلي', barcode: '6229000000001', price: 200, cost: 120, stock: 20 },
    });
    assert.ok([200, 201].includes(prodRes.status));
    const prod = prodRes.json.product;

    // Owner pushes an atomic inter-branch transfer: 6 units from main -> BR-2
    const transferPush = await ctx.req('/api/sync/push', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        deviceId: 'owner-desktop-01',
        events: [{
          id: crypto.randomUUID(),
          deviceId: 'owner-desktop-01',
          sequence: 1,
          entity: 'transfer',
          operation: 'create',
          entityId: crypto.randomUUID(),
          payload: {
            fromWarehouseId: whMainId,
            toWarehouseId: wh2Id,
            items: [{ productId: prod.id, qty: 6 }],
          },
        }],
      },
    });
    assert.equal(transferPush.status, 200);
    assert.equal(transferPush.json.appliedCount, 1);

    const pAfterTransfer = ctx.app.data.products.find((p) => p.id === prod.id);
    assert.equal(pAfterTransfer.stocks[whMainId], 14);
    assert.equal(pAfterTransfer.stocks[wh2Id], 6);
    assert.equal(pAfterTransfer.stock, 20);

    // Pair a cashier device bound to BR-2
    const pairBr2 = await ctx.req('/api/sync/devices', {
      method: 'POST',
      cookie: ownerCookie,
      body: { deviceId: 'pos-br2-01', label: 'كاشير مدينة نصر', role: 'cashier', warehouseId: wh2Id },
    });
    assert.equal(pairBr2.status, 201);
    const br2Token = pairBr2.json.token;

    // Cashier on BR-2 sells 2 units (idempotent duplicate event should apply once)
    const saleEvId = crypto.randomUUID();
    const salePayload = {
      id: saleEvId,
      deviceId: 'pos-br2-01',
      sequence: 1,
      entity: 'sale',
      operation: 'create',
      entityId: crypto.randomUUID(),
      payload: {
        items: [{ productId: prod.id, name: prod.name, qty: 2, price: 200 }],
        method: 'cash',
        paid: 400,
      },
    };
    const push1 = await ctx.req('/api/sync/push', {
      method: 'POST',
      headers: { 'x-sync-device-token': br2Token },
      body: { deviceId: 'pos-br2-01', events: [salePayload] },
    });
    assert.equal(push1.status, 200);
    assert.equal(push1.json.appliedCount, 1);

    const pushDup = await ctx.req('/api/sync/push', {
      method: 'POST',
      headers: { 'x-sync-device-token': br2Token },
      body: { deviceId: 'pos-br2-01', events: [salePayload] },
    });
    assert.equal(pushDup.status, 200);
    assert.equal(pushDup.json.appliedCount, 0);
    assert.equal(pushDup.json.accepted[0].duplicate, true);

    const pAfterSale = ctx.app.data.products.find((p) => p.id === prod.id);
    assert.equal(pAfterSale.stocks[whMainId], 14);
    assert.equal(pAfterSale.stocks[wh2Id], 4);
    assert.equal(pAfterSale.stock, 18);

    // Price conflict: stale product update with different price/cost must be held for review
    const conflictEv1 = crypto.randomUUID();
    const conflictEv2 = crypto.randomUUID();
    const conflictPush = await ctx.req('/api/sync/push', {
      method: 'POST',
      cookie: ownerCookie,
      body: {
        deviceId: 'owner-laptop-02',
        events: [
          {
            id: conflictEv1,
            deviceId: 'owner-laptop-02',
            sequence: 1,
            entity: 'product',
            operation: 'update',
            entityId: prod.id,
            payload: { price: 250, cost: 140, basePrice: 180, updatedAt: '2020-01-01T00:00:00.000Z' },
          },
          {
            id: conflictEv2,
            deviceId: 'owner-laptop-02',
            sequence: 2,
            entity: 'product',
            operation: 'update',
            entityId: prod.id,
            payload: { price: 230, cost: 135, basePrice: 180, updatedAt: '2020-01-02T00:00:00.000Z' },
          },
        ],
      },
    });
    assert.equal(conflictPush.status, 200);
    assert.equal(conflictPush.json.conflictsCount, 2);
    assert.equal(ctx.app.data.products.find((p) => p.id === prod.id).price, 200);

    // Cashier queue view redacts cost in conflict metadata
    const qCashier = await ctx.req('/api/sync/queue', { headers: { 'x-sync-device-token': br2Token } });
    assert.equal(qCashier.status, 200);
    assert.equal(qCashier.json.conflicts.length, 2);
    for (const c of qCashier.json.conflicts) {
      assert.equal('cost' in (c.payload || {}), false);
      assert.equal('serverCost' in (c.conflict || {}), false);
      assert.equal('incomingCost' in (c.conflict || {}), false);
    }

    // Paired device token CANNOT resolve conflicts (401 — restricted to push/pull/status/queue)
    const unauthResolve = await ctx.req(`/api/sync/conflicts/${conflictEv1}/resolve`, {
      method: 'POST',
      headers: { 'x-sync-device-token': br2Token },
      body: { resolution: 'accept_incoming' },
    });
    assert.equal(unauthResolve.status, 401);

    // Cashier session CANNOT resolve conflicts or view branches summary (403)
    const userRes = await ctx.req('/api/users', {
      method: 'POST',
      cookie: ownerCookie,
      body: { name: 'كاشير فرع', role: 'cashier', pin: '5555' },
    });
    assert.equal(userRes.status, 201);
    const loginCashier = await ctx.req('/api/login', { method: 'POST', body: { username: 'كاشير فرع', password: '5555' } });
    const cashierResolve = await ctx.req(`/api/sync/conflicts/${conflictEv1}/resolve`, {
      method: 'POST',
      cookie: loginCashier.cookie,
      body: { resolution: 'accept_incoming' },
    });
    assert.equal(cashierResolve.status, 403);
    const deniedSummary = await ctx.req('/api/branches/summary', { cookie: loginCashier.cookie });
    assert.equal(deniedSummary.status, 403);

    // Owner keeps server price for conflictEv1
    const keepRes = await ctx.req(`/api/sync/conflicts/${conflictEv1}/resolve`, {
      method: 'POST',
      cookie: ownerCookie,
      body: { resolution: 'keep_server' },
    });
    assert.equal(keepRes.status, 200);
    assert.equal(ctx.app.data.products.find((p) => p.id === prod.id).price, 200);

    // Owner accepts incoming price for conflictEv2
    const accRes = await ctx.req(`/api/sync/conflicts/${conflictEv2}/resolve`, {
      method: 'POST',
      cookie: ownerCookie,
      body: { resolution: 'accept_incoming' },
    });
    assert.equal(accRes.status, 200);
    assert.equal(ctx.app.data.products.find((p) => p.id === prod.id).price, 230);
    assert.equal(ctx.app.data.products.find((p) => p.id === prod.id).cost, 135);

    // Owner gets accurate per-branch summary & totals
    const sumRes = await ctx.req('/api/branches/summary', { cookie: ownerCookie });
    assert.equal(sumRes.status, 200);
    const mainRow = sumRes.json.branches.find((b) => b.id === whMainId);
    const br2Row = sumRes.json.branches.find((b) => b.id === wh2Id);
    assert.ok(mainRow && br2Row);
    assert.equal(mainRow.stockUnits, 14);
    assert.equal(br2Row.stockUnits, 4);
    assert.equal(br2Row.salesCount, 1);
    assert.equal(br2Row.revenue, 400);
    assert.equal(br2Row.devices, 1);
    assert.equal(sumRes.json.totals.stockUnits, 18);
    assert.equal(sumRes.json.totals.salesCount, 1);
    assert.equal(sumRes.json.totals.revenue, 400);

    // Cashier without stock perm cannot execute transfer via sync (queued to pending_review)
    const badTransfer = await ctx.req('/api/sync/push', {
      method: 'POST',
      headers: { 'x-sync-device-token': br2Token },
      body: {
        deviceId: 'pos-br2-01',
        events: [{
          id: crypto.randomUUID(),
          deviceId: 'pos-br2-01',
          sequence: 2,
          entity: 'transfer',
          operation: 'create',
          entityId: crypto.randomUUID(),
          payload: {
            fromWarehouseId: whMainId,
            toWarehouseId: wh2Id,
            items: [{ productId: prod.id, qty: 1 }],
          },
        }],
      },
    });
    assert.equal(badTransfer.status, 200);
    assert.equal(badTransfer.json.queuedCount, 1);
    assert.equal(ctx.app.data.products.find((p) => p.id === prod.id).stocks[whMainId], 14);
  } finally {
    await ctx.close();
  }
});
