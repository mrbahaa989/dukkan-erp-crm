import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { ensureWarehouses, setWarehouseStock, getWarehouseStock } from '../src/warehouses.js';
import { computeBranchesSummary } from '../src/sync-protocol.js';
import { createNotify } from '../src/notify.js';
import { createOrders } from '../src/orders.js';
import { writeSnapshot, listSnapshots, verifySnapshot, pruneBackups } from '../src/backups-helper.js';

async function withApp(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-next-'));
  const app = createApp({ dataDir: dir, env: { ...process.env } });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const setup = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: 'متجر الإصدار الجديد', password: 'Strong-Password-2026', lang: 'ar' }),
    });
    assert.equal(setup.status, 200);
    const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];
    const req = async (p, opts = {}) => {
      const res = await fetch(`${base}${p}`, {
        method: opts.method || 'GET',
        headers: { cookie, ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* raw */ }
      return { status: res.status, json, text, headers: res.headers };
    };
    await fn({ app, dir, req });
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('POS online checkout stamps warehouseId and deducts selected branch stock', async () => {
  await withApp(async ({ app, req }) => {
    const whRes = await req('/api/erp/warehouses', {
      method: 'POST',
      body: { code: 'BR2', name: 'فرع المعادي', type: 'store' },
    });
    assert.ok([200, 201].includes(whRes.status));
    const wh2 = whRes.json.warehouse;

    const prodRes = await req('/api/products', {
      method: 'POST',
      body: { name: 'سكر أبيض', sku: 'SUG-1', price: 40, cost: 25, stock: 50, minStock: 10 },
    });
    assert.ok([200, 201].includes(prodRes.status));
    const prod = prodRes.json.product || prodRes.json;

    // Seed stock in branch 2
    const liveP = app.data.products.find((x) => x.id === prod.id);
    ensureWarehouses(app.data, 'ar');
    setWarehouseStock(liveP, wh2.id, 20);
    app.flush();

    const saleRes = await req('/api/sales', {
      method: 'POST',
      body: {
        items: [{ productId: prod.id, qty: 3, price: 40 }],
        method: 'cash',
        paid: 120,
        warehouseId: wh2.id,
      },
    });
    assert.ok([200, 201].includes(saleRes.status));
    const sale = saleRes.json.sale;
    assert.equal(sale.warehouseId, wh2.id);
    assert.equal(getWarehouseStock(liveP, wh2.id), 17);
    const saleMove = app.data.moves.find((m) => m.productId === prod.id && m.warehouseId === wh2.id && m.qty === -3);
    assert.ok(saleMove, 'Expected stock move stamped with branch warehouseId');
  });
});

test('computeBranchesSummary calculates profitability, avgBasket, lowStock, deadStock, topProducts, reorderList, and branchId filter', () => {
  const data = {
    settings: { lang: 'ar' },
    warehouses: [
      { id: 'wh-main', code: 'MAIN', name: 'الفرع الرئيسي', active: true },
      { id: 'wh-2', code: 'BR2', name: 'فرع مدينة نصر', active: true },
    ],
    products: [
      { id: 'p1', name: 'بن تركي', cost: 40, price: 80, minStock: 10, stock: 12, stocks: { 'wh-main': 5, 'wh-2': 7 }, active: true },
      { id: 'p2', name: 'صنف راكد', cost: 20, price: 50, minStock: 2, stock: 15, stocks: { 'wh-main': 15, 'wh-2': 0 }, active: true },
    ],
    sales: [
      { id: 's1', warehouseId: 'wh-main', at: new Date().toISOString(), total: 160, items: [{ productId: 'p1', name: 'بن تركي', qty: 2, price: 80, cost: 40 }] },
      { id: 's2', warehouseId: 'wh-2', at: new Date().toISOString(), total: 80, items: [{ productId: 'p1', name: 'بن تركي', qty: 1, price: 80, cost: 40 }] },
    ],
    syncDevices: [],
  };

  const out = computeBranchesSummary(data, { branchId: 'wh-main' });
  assert.equal(out.branches.length, 2);
  assert.ok(out.selectedBranch);
  assert.equal(out.selectedBranch.id, 'wh-main');
  assert.equal(out.selectedBranch.revenue, 160);
  assert.equal(out.selectedBranch.profit, 80);
  assert.equal(out.selectedBranch.marginPct, 50);
  assert.equal(out.selectedBranch.avgBasket, 160);
  assert.equal(out.selectedBranch.lowStockCount, 1);
  assert.equal(out.selectedBranch.deadStockCount, 1);
  assert.equal(out.selectedBranch.topProducts[0].id, 'p1');
  assert.equal(out.selectedBranch.reorderList[0].deficit, 5);
  assert.equal(out.totals.revenue, 240);
  assert.equal(out.totals.marginPct, 50);
});

test('WhatsApp daily digest dedupes per day with branch breakdown and orders notify on preparing/cancelled', async () => {
  const sent = [];
  const data = {
    settings: { lang: 'ar', businessName: 'دكان اختبار', currency: 'جنيه', timezone: 'Africa/Cairo' },
    warehouses: [
      { id: 'wh-main', code: 'MAIN', name: 'الرئيسي', active: true },
      { id: 'wh-2', code: 'BR2', name: 'المعادي', active: true },
    ],
    products: [{ id: 'p1', name: 'أرز', price: 30, cost: 20, stock: 50, active: true }],
    sales: [
      { id: 's1', warehouseId: 'wh-main', at: new Date().toISOString(), total: 100, items: [{ productId: 'p1', name: 'أرز', qty: 2, price: 50, cost: 20 }] },
      { id: 's2', warehouseId: 'wh-2', at: new Date().toISOString(), total: 50, items: [{ productId: 'p1', name: 'أرز', qty: 1, price: 50, cost: 20 }] },
    ],
    parties: [],
    expenses: [],
    orders: [],
    notify: {
      ownerPhone: '01000000000',
      events: { daily: true, weekly: true, monthly: true, orders: true, stock: false, debts: false, expiry: false, instant: false, anomaly: false },
    },
    notifications: [],
  };

  const notify = createNotify({
    data,
    save: () => {},
    books: { dashboard: () => ({ today: { revenue: 150, count: 2 }, month: { revenue: 150, count: 2 } }) },
    fetchImpl: async () => ({ ok: true, json: async () => ({ messages: [{ id: 'm1' }] }) }),
    env: {},
  });

  const reportObj = await notify.buildReport('daily');
  assert.match(reportObj.text, /الرئيسي/);
  assert.match(reportObj.text, /المعادي/);

  const eveningMs = Date.parse('2026-12-23T20:30:00Z'); // 22:30 Cairo time (>= default hour 21)
  await notify.tick(eveningMs);
  await notify.tick(eveningMs);
  const dailyEntries = notify.inbox().filter((n) => n.kind === 'report' && n.title === 'تقرير اليوم');
  assert.equal(dailyEntries.length, 1, 'Daily digest should fire only once per day');

  const orders = createOrders({
    data,
    save: () => {},
    clean: (s, n = 200) => String(s || '').trim().slice(0, n),
    recordAudit: () => {},
    send: (res, code, body) => sent.push({ code, body }),
    readJson: async () => ({}),
    product: (id) => data.products.find((x) => x.id === id),
    sell: () => ({ sale: { id: 's-o', no: 10, total: 30 } }),
    books: null,
    notify,
    totalsFor: () => ({ total: 30 }),
  });
  orders.ensure();

  data.orders.push({
    id: 'ord-1',
    no: 1,
    status: 'new',
    customerName: 'عميل',
    phone: '01011112222',
    address: 'القاهرة',
    items: [{ productId: 'p1', name: 'أرز', qty: 1, price: 30 }],
    total: 30,
    history: [],
  });

  let reqBody = { status: 'preparing' };
  const orders2 = createOrders({
    data,
    save: () => {},
    clean: (s, n = 200) => String(s || '').trim().slice(0, n),
    recordAudit: () => {},
    send: (res, code, body) => sent.push({ code, body }),
    readJson: async () => reqBody,
    product: (id) => data.products.find((x) => x.id === id),
    sell: () => ({ sale: { id: 's-o', no: 10, total: 30 } }),
    books: null,
    notify,
    totalsFor: () => ({ total: 30 }),
  });
  const u = new URL('http://localhost/api/orders/ord-1/status');
  await orders2.handle({}, {}, u, u.pathname, 'POST', 'owner');
  reqBody = { status: 'cancelled', reason: 'نفذت الكمية' };
  await orders2.handle({}, {}, u, u.pathname, 'POST', 'owner');

  const sentText = JSON.stringify(sent);
  assert.equal(sent[0]?.code, 200);
  assert.equal(sent[1]?.code, 200);
  assert.match(sentText, /تجهيز/);
  assert.match(sentText, /إلغاء/);
});

test('Backup SHA-256 manifest verifies integrity, rejects tampering, prunes old files, and restores safely', async () => {
  await withApp(async ({ app, dir, req }) => {
    // SQLite checkpoint works cleanly
    if (app.store.checkpoint) {
      const cp = app.store.checkpoint();
      assert.equal(cp.ok, true);
    }

    const created = await req('/api/backups', { method: 'POST', body: {} });
    assert.equal(created.status, 201);
    const file = created.json.file;
    assert.ok(file);

    const listRes = await req('/api/backups');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.retentionDays, 14);
    const entry = listRes.json.backups.find((b) => b.file === file);
    assert.ok(entry?.hasManifest);
    assert.equal(entry.origin, 'manual');

    // Verify endpoint returns SHA-256 ok
    const verRes = await req(`/api/backups/${encodeURIComponent(file)}/verify`, { method: 'POST', body: {} });
    assert.equal(verRes.status, 200);
    assert.equal(verRes.json.verifiedManifest, true);

    // Download endpoint returns JSON attachment
    const dlRes = await req(`/api/backups/${encodeURIComponent(file)}`);
    assert.equal(dlRes.status, 200);
    assert.match(dlRes.headers.get('content-disposition') || '', /attachment/);

    // Tampered file must be rejected on verify & restore
    const backupDir = path.join(dir, 'backups');
    const tamperedName = writeSnapshot(backupDir, app.data, 'manual');
    const tamperedPath = path.join(backupDir, tamperedName);
    fs.writeFileSync(tamperedPath, fs.readFileSync(tamperedPath, 'utf8') + ' ');
    const badVer = verifySnapshot(backupDir, tamperedName);
    assert.equal(badVer.ok, false);
    assert.equal(badVer.tampered, true);

    const badRestore = await req('/api/restore', { method: 'POST', body: { file: tamperedName } });
    assert.equal(badRestore.status, 409);

    // Valid restore creates a pre-restore safety snapshot
    const goodRestore = await req('/api/restore', { method: 'POST', body: { file } });
    assert.equal(goodRestore.status, 200);
    assert.ok(goodRestore.json.safetyFile);
    assert.ok(goodRestore.json.safetyFile.startsWith('before-restore-'));

    // Retention keeps at least 3 newest even if older than 14 days
    const pruneDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-prune-'));
    try {
      const files = [];
      for (let i = 0; i < 4; i++) {
        files.push(writeSnapshot(pruneDir, { admin: {}, meta: { secret: 'x' }, products: [], sales: [] }, 'auto'));
      }
      files.forEach((name, i) => {
        const oldTime = new Date(Date.now() - (20 + i) * 86_400_000);
        fs.utimesSync(path.join(pruneDir, name), oldTime, oldTime);
      });
      const removed = pruneBackups(pruneDir, { retentionDays: 14, minKeep: 3 });
      assert.equal(removed.length, 1);
      assert.equal(listSnapshots(pruneDir).length, 3);
    } finally {
      fs.rmSync(pruneDir, { recursive: true, force: true });
    }
  });
});
