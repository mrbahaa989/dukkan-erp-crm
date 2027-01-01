import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

let app, base, dir, owner, cashier;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-launch-'));
  app = createApp({ dataDir: dir, env: { TRUST_PROXY: 'false', VENDOR_MODE: 'true' } });
  base = `http://127.0.0.1:${await app.start(0)}`;
});

after(async () => {
  await app.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function call(p, { method = 'GET', body, jar } = {}) {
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
}

const jarOf = (r) => r.headers.get('set-cookie').split(';')[0];

test('accounting pack, shift Z-report, formula-safe CSV exports, and role protection', async () => {
  const setup = await call('/api/setup', {
    method: 'POST',
    body: { businessName: 'متجر الرواد', password: 'Strong-Owner-Password-2026', currency: 'جنيه', taxRate: 14 },
  });
  assert.equal(setup.status, 200);
  owner = jarOf(setup);

  // Cashier employee
  await call('/api/users', { method: 'POST', jar: owner, body: { name: 'كريم', role: 'cashier', pin: '3344' } });
  cashier = jarOf(await call('/api/login', { method: 'POST', body: { username: 'كريم', password: '3344' } }));

  // Open shift, sell, record expense, check Z-report, close shift
  const opened = await call('/api/shifts/open', { method: 'POST', jar: owner, body: { openingCash: 500, note: 'صباحي' } });
  assert.equal(opened.status, 201);
  const shiftId = opened.body.shift.id;

  const prod = (await call('/api/products', { method: 'POST', jar: owner, body: { sku: 'ACCOUN-1', name: '=SUM(1,2) قهوة', price: 100, cost: 60, stock: 20 } })).body.product;
  const sale = await call('/api/sales', { method: 'POST', jar: owner, body: { items: [{ productId: prod.id, qty: 2 }], method: 'cash', paid: 300 } });
  assert.equal(sale.status, 200);

  // Z-report breakdown
  const zRep = await call(`/api/accounting/shift/${shiftId}/report`, { jar: owner });
  assert.equal(zRep.status, 200);
  assert.equal(zRep.body.breakdown.openingCash, 500);
  assert.equal(zRep.body.breakdown.invoiceCount, 1);
  assert.ok(zRep.body.breakdown.cashSales > 0);

  const closed = await call('/api/shifts/close', { method: 'POST', jar: owner, body: { shiftId, closingCash: zRep.body.breakdown.expectedCash } });
  assert.equal(closed.status, 200);
  assert.equal(closed.body.shift.variance, 0);

  // Accounting pack (owner allowed, cashier forbidden)
  assert.equal((await call('/api/accounting/pack', { jar: cashier })).status, 403);
  const pack = await call('/api/accounting/pack', { jar: owner });
  assert.equal(pack.status, 200);
  assert.equal(pack.body.pnl.invoiceCount, 1);
  assert.equal(pack.body.monthlyTrend.length, 6);
  assert.ok(pack.body.inventory.costValue > 0);

  // Formula-safe CSV export with UTF-8 BOM
  const csvRes = await fetch(`${base}/api/accounting/export.csv?type=inventory`, { headers: { cookie: owner } });
  assert.equal(csvRes.status, 200);
  const buf = new Uint8Array(await csvRes.arrayBuffer());
  assert.deepEqual([...buf.slice(0, 3)], [0xef, 0xbb, 0xbf], 'includes UTF-8 BOM bytes for Arabic Excel');
  const csvText = new TextDecoder('utf-8').decode(buf);
  assert.ok(csvText.includes("'=SUM(1,2) قهوة"), 'neutralizes leading = formula injection');

  // Other CSV pack types succeed
  for (const t of ['sales', 'expenses', 'pnl']) {
    const r = await fetch(`${base}/api/accounting/export.csv?type=${t}`, { headers: { cookie: owner } });
    assert.equal(r.status, 200, t);
  }
});

test('onboarding checklist, Ed25519 license issuer/verifier/revoke, and storefront order tracking integration', async () => {
  // Onboarding checklist
  assert.equal((await call('/api/onboarding', { jar: cashier })).status, 403);
  const ob = await call('/api/onboarding', { jar: owner });
  assert.equal(ob.status, 200);
  assert.equal(ob.body.steps.length, 9);
  assert.ok(ob.body.percent >= 0 && ob.body.percent <= 100);
  assert.ok(ob.body.steps.find((s) => s.id === 'shift').done, 'shift step completed');

  // License issuer (owner only)
  assert.equal((await call('/api/vendor/licenses', { jar: cashier })).status, 403);
  const issued = await call('/api/vendor/licenses/issue', {
    method: 'POST',
    jar: owner,
    body: { customer: 'ماركت النور', storeCode: 'NOOR-1', plan: 'complete', duration: 'lifetime', price: 12500 },
  });
  assert.equal(issued.status, 201);
  const key = issued.body.license.licenseKey;
  assert.ok(key.includes('.'));

  // Verify valid signed key
  const vOk = await call('/api/vendor/licenses/verify', { method: 'POST', jar: owner, body: { key } });
  assert.equal(vOk.status, 200);
  assert.equal(vOk.body.valid, true);
  assert.equal(vOk.body.payload.customer, 'ماركت النور');

  // Reject tampered key
  const vBad = await call('/api/vendor/licenses/verify', { method: 'POST', jar: owner, body: { key: key.slice(0, -4) + 'AAAA' } });
  assert.equal(vBad.body.valid, false);

  // Revoke license -> verify returns revoked
  const rev = await call(`/api/vendor/licenses/${issued.body.license.id}/revoke`, { method: 'POST', jar: owner, body: {} });
  assert.equal(rev.status, 200);
  const vRev = await call('/api/vendor/licenses/verify', { method: 'POST', jar: owner, body: { key } });
  assert.equal(vRev.body.valid, false);
  assert.equal(vRev.body.revoked, true);

  // Phone order creates trackingCode + trackingUrl visible in /api/orders and live in /api/public/track
  const pr = app.data.products[0];
  const created = await call('/api/orders', {
    method: 'POST',
    jar: owner,
    body: { source: 'phone', customerName: 'يوسف سالم', phone: '01055667788', items: [{ productId: pr.id, qty: 1 }] },
  });
  assert.equal(created.status, 201);
  assert.ok(created.body.order.trackingCode && created.body.order.trackingUrl);

  const list = await call('/api/orders', { jar: owner });
  const o = list.body.orders.find((x) => x.id === created.body.order.id);
  assert.ok(o.trackingUrl.startsWith('/track?'));

  await call(`/api/orders/${o.id}/status`, { method: 'POST', jar: owner, body: { status: 'preparing' } });
  const tr = await call(`/api/public/track?code=${encodeURIComponent(o.trackingCode)}&t=${encodeURIComponent(o.trackingToken)}`);
  assert.equal(tr.status, 200);
  assert.equal(tr.body.order.status, 'preparing');
});
