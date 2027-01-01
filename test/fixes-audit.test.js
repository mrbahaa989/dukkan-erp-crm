import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

const json = { 'content-type': 'application/json' };

async function withApp(fn, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-audit-'));
  const app = createApp({ dataDir, env: { TRUST_PROXY: 'false', ...env } });
  const base = `http://127.0.0.1:${await app.start(0)}`;
  try {
    const setup = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ businessName: 'دكان التدقيق', password: 'Owner-Strong-Pass-2026' }),
    });
    assert.equal(setup.status, 200);
    const cookie = setup.headers.get('set-cookie').split(';')[0];
    await fn({ app, base, cookie, authed: { ...json, cookie }, setupSetCookie: setup.headers.get('set-cookie') });
  } finally {
    await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

test('POS sell() aggregates duplicate lines and bundle ingredients before stock check', async () => {
  await withApp(async ({ base, authed }) => {
    const pRes = await fetch(`${base}/api/products`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ sku: 'FIXESA-1', name: 'سكر', barcode: '622001001', price: 30, cost: 20, stock: 9 }),
    });
    assert.equal(pRes.status, 200);
    const prodId = (await pRes.json()).product.id;

    // Duplicate lines: 5 + 5 = 10 > 9 stock -> MUST fail with Not enough stock
    const dupRes = await fetch(`${base}/api/sales`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({
        items: [
          { productId: prodId, qty: 5 },
          { productId: prodId, qty: 5 },
        ],
        method: 'cash',
        paid: 300,
      }),
    });
    assert.equal(dupRes.status, 400);
    assert.match((await dupRes.json()).error, /Not enough stock/);

    // Stock MUST remain untouched at 9
    const list = (await (await fetch(`${base}/api/products`, { headers: authed })).json()).products;
    assert.equal(list.find((p) => p.id === prodId).stock, 9);

    // Bundle (uses 4 of prodId) + standalone line (6 of prodId) = 10 > 9 -> MUST fail
    const bundleRes = await fetch(`${base}/api/bundles`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ name: 'عرض سكر', price: 110, items: [{ productId: prodId, qty: 4 }] }),
    });
    assert.ok([200, 201].includes(bundleRes.status), `bundle create status ${bundleRes.status}`);
    const bundleId = (await bundleRes.json()).bundle.id;
    const mixRes = await fetch(`${base}/api/sales`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({
        items: [
          { bundleId, qty: 1 },
          { productId: prodId, qty: 6 },
        ],
        method: 'cash',
        paid: 290,
      }),
    });
    assert.equal(mixRes.status, 400);
    assert.match((await mixRes.json()).error, /Not enough stock/);

    const listAfter = (await (await fetch(`${base}/api/products`, { headers: authed })).json()).products;
    assert.equal(listAfter.find((p) => p.id === prodId).stock, 9);
  });
});

test('ERP sales invoice and return endpoints work without ReferenceError (round2 imported)', async () => {
  await withApp(async ({ base, authed }) => {
    const pRes = await fetch(`${base}/api/products`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ name: 'زيت', sku: 'OIL-1', price: 100, cost: 60, stock: 10 }),
    });
    const prodId = (await pRes.json()).product.id;

    const invRes = await fetch(`${base}/api/erp/sales/invoice`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ items: [{ productId: prodId, qty: 2, price: 100 }], paid: 200 }),
    });
    assert.equal(invRes.status, 201);
    const inv = (await invRes.json()).invoice;
    assert.equal(inv.total, 200);

    const retRes = await fetch(`${base}/api/erp/sales/return`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ saleId: inv.id, items: [{ productId: prodId, qty: 1, price: 100 }] }),
    });
    assert.equal(retRes.status, 201);
    assert.equal((await retRes.json()).returnInvoice.total, 100);
  });
});

test('production mode emits frame-ancestors self and SameSite=Lax cookies over HTTPS', async () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await withApp(async ({ base }) => {
      const htmlRes = await fetch(`${base}/`);
      const csp = htmlRes.headers.get('content-security-policy') || '';
      assert.match(csp, /frame-ancestors 'self'/);

      const loginRes = await fetch(`${base}/api/login`, {
        method: 'POST',
        headers: { ...json, 'x-forwarded-proto': 'https' },
        body: JSON.stringify({ username: 'owner', password: 'Owner-Strong-Pass-2026' }),
      });
      assert.equal(loginRes.status, 200);
      const setCookie = loginRes.headers.get('set-cookie') || '';
      assert.match(setCookie, /HttpOnly/i);
      assert.match(setCookie, /SameSite=Lax/i);
      assert.match(setCookie, /Secure/i);
    });
  } finally {
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
  }
});

test('username-scoped PIN login binds PIN strictly to the named user and exposes staffEnabled', async () => {
  await withApp(async ({ base, authed }) => {
    const mk = await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ name: 'أحمد', role: 'cashier', pin: '4321' }),
    });
    assert.equal(mk.status, 201);

    const session = await (await fetch(`${base}/api/session`)).json();
    assert.equal(session.staffEnabled, true);

    // Wrong username with valid PIN -> 401
    const wrongUser = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'سمير', password: '4321' }),
    });
    assert.equal(wrongUser.status, 401);

    // Owner username with cashier PIN -> 401
    const ownerWithPin = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'owner', password: '4321' }),
    });
    assert.equal(ownerWithPin.status, 401);

    // Matching username + PIN -> 200
    const okStaff = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'أحمد', password: '4321' }),
    });
    assert.equal(okStaff.status, 200);
    assert.equal((await okStaff.json()).user, 'أحمد');

    // Owner username + owner password -> 200
    const okOwner = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'owner', password: 'Owner-Strong-Pass-2026' }),
    });
    assert.equal(okOwner.status, 200);
    assert.equal((await okOwner.json()).role, 'owner');
  });
});

test('all demo profiles pass accounting health checks and populate dashboard totals immediately after loading', async () => {
  await withApp(async ({ base, authed }) => {
    for (const profile of ['supermarket', 'restaurant', 'spice_shop', 'retail_electronics']) {
      const load = await fetch(`${base}/api/demo/load`, {
        method: 'POST',
        headers: authed,
        body: JSON.stringify({ profile }),
      });
      assert.equal(load.status, 200, profile);
      const health = await (await fetch(`${base}/api/books/health`, { headers: authed })).json();
      assert.equal(health.ok, true, `${profile}: ${JSON.stringify(health.checks)}`);
      const dash = await (await fetch(`${base}/api/books/dashboard`, { headers: authed })).json();
      assert.ok(dash.today.grossTotal > 0, `${profile} today.grossTotal > 0`);
      assert.ok(dash.month.grossTotal >= dash.today.grossTotal, `${profile} month.grossTotal >= today.grossTotal`);
      assert.ok(dash.month.netRevenue >= dash.today.netRevenue, `${profile} month.netRevenue >= today.netRevenue`);
      assert.equal(dash.month.revenue, dash.month.netRevenue, `${profile} month.revenue matches netRevenue`);
      assert.ok(dash.month.expenses > 0, `${profile} month.expenses > 0`);
      assert.equal(dash.month.netIncome, Math.round((dash.month.grossProfit - dash.month.expenses) * 100) / 100, `${profile} netIncome matches grossProfit - expenses`);
      assert.ok(dash.cash > 0, `${profile} cash > 0`);
      assert.ok(dash.inventoryValue > 0, `${profile} inventoryValue > 0`);
    }
  });
});
