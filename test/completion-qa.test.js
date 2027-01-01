import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createApp } from '../src/app.js';
import { createStore } from '../src/store.js';
import { round2, round3 } from '../src/money.js';

const json = { 'content-type': 'application/json' };

async function withApp(fn, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-qa-'));
  if (typeof opts.seed === 'function') opts.seed(dir);
  const app = createApp({ dataDir: dir, env: { ...process.env, ...(opts.env || {}) } });
  const srv = app.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    let cookie = '';
    if (!opts.skipSetup) {
      const setup = await fetch(`${base}/api/setup`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ password: 'Owner-Strong-Pass-2026', businessName: 'متجر الجودة', lang: 'ar' }),
      });
      assert.equal(setup.status, 200);
      cookie = (setup.headers.get('set-cookie') || '').split(';')[0];
    }
    const authed = cookie ? { ...json, cookie } : { ...json };
    await fn({ base, authed, dir, cookie });
  } finally {
    await new Promise((r) => srv.close(r));
    app.store.close();
    if (typeof opts.afterClose === 'function') await opts.afterClose(dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('frontend uses zero native alert/confirm/prompt dialogs and exposes in-app helpers', () => {
  const publicDir = path.resolve('public');
  const files = fs.readdirSync(publicDir).filter((f) => f.endsWith('.js'));
  assert.ok(files.length > 0);
  for (const file of files) {
    const src = fs.readFileSync(path.join(publicDir, file), 'utf8');
    assert.doesNotMatch(src, /\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/, `Found native dialog in public/${file}`);
  }
  const appJs = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
  assert.match(appJs, /confirmDialog,\s*promptDialog/);
  execFileSync(process.execPath, ['--check', path.join(publicDir, 'app.js')]);
});

test('legacy staffPin is migrated to scrypt hash, never leaked, preserved on unrelated saves, and clearable', async () => {
  await withApp(async ({ base, authed, dir }) => {
    const get1 = await fetch(`${base}/api/settings`, { headers: authed });
    assert.equal(get1.status, 200);
    const s1 = (await get1.json()).settings;
    assert.equal(s1.staffPin, '');
    assert.equal(s1.hasStaffPin, true);

    // Explicit username=staff works; legacy password-only login is rejected (400)
    const l1 = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'staff', password: '2468' }),
    });
    assert.equal(l1.status, 200);
    assert.equal((await l1.json()).role, 'staff');
    const staffCookie = (l1.headers.get('set-cookie') || '').split(';')[0];

    const l2 = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ password: '2468' }),
    });
    assert.equal(l2.status, 400, 'password-only login must be rejected');

    // Unrelated settings update with empty/omitted staffPin preserves the hash
    const upd = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: authed,
      body: JSON.stringify({ settings: { businessName: 'متجر محدّث', staffPin: '' } }),
    });
    assert.equal(upd.status, 200);
    assert.equal((await upd.json()).settings.hasStaffPin, true);

    const l3 = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'staff', password: '2468' }),
    });
    assert.equal(l3.status, 200);

    // Explicit clearStaffPin removes PIN and invalidates existing staff sessions
    const clr = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: authed,
      body: JSON.stringify({ settings: { clearStaffPin: true } }),
    });
    assert.equal(clr.status, 200);
    assert.equal((await clr.json()).settings.hasStaffPin, false);

    const sessAfter = await fetch(`${base}/api/session`, { headers: { cookie: staffCookie } });
    assert.equal((await sessAfter.json()).authed, false);

    const l4 = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'staff', password: '2468' }),
    });
    assert.equal(l4.status, 401);
  }, {
    seed: (dir) => {
      const store = createStore(dir);
      store.save({ settings: { staffPin: '2468' } });
      store.close();
    },
    afterClose: (dir) => {
      const dbCheck = createStore(dir);
      const raw = dbCheck.load();
      dbCheck.close();
      assert.equal(raw.settings.staffPin, '');
      assert.equal(raw.meta.staffPinHash, null);
    },
  });

  // Also verify hash object exists in SQLite when PIN is active (not cleared)
  await withApp(async ({ base, authed }) => {
    const setRes = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: authed,
      body: JSON.stringify({ settings: { staffPin: '5678' } }),
    });
    assert.equal(setRes.status, 200);
    assert.equal((await setRes.json()).settings.hasStaffPin, true);
  }, {
    afterClose: (dir) => {
      const dbCheck = createStore(dir);
      const raw = dbCheck.load();
      dbCheck.close();
      assert.equal(raw.settings.staffPin, '');
      assert.ok(raw.meta.staffPinHash?.salt && raw.meta.staffPinHash?.hash);
    },
  });
});

test('ERP sales invoice aggregates duplicate lines and keeps books health strictly ok across cash, credit, and returns', async () => {
  await withApp(async ({ base, authed }) => {
    const pRes = await fetch(`${base}/api/products`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ name: 'سكر', sku: 'SUG-1', price: 50, cost: 30, stock: 5 }),
    });
    assert.ok([200, 201].includes(pRes.status));
    const prodId = (await pRes.json()).product.id;

    // Duplicate lines totalling 6 > stock 5 must be rejected atomically
    const badRes = await fetch(`${base}/api/erp/sales/invoice`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({
        items: [
          { productId: prodId, qty: 3, price: 50 },
          { productId: prodId, qty: 3, price: 50 },
        ],
        paid: 300,
      }),
    });
    assert.equal(badRes.status, 400);
    assert.match((await badRes.json()).error, /Insufficient stock/i);

    const productsAfterBad = (await (await fetch(`${base}/api/products`, { headers: authed })).json()).products;
    assert.equal(productsAfterBad.find((x) => x.id === prodId).stock, 5);

    // Anonymous credit sale must be rejected to protect AR control account
    const anonCredit = await fetch(`${base}/api/erp/sales/invoice`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ items: [{ productId: prodId, qty: 1, price: 50 }], paid: 0 }),
    });
    assert.equal(anonCredit.status, 400);

    // Create customer and run cash invoice + credit invoice + return
    const custRes = await fetch(`${base}/api/parties`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ type: 'customer', name: 'عميل تجريبي', phone: '01000000001' }),
    });
    assert.ok([200, 201].includes(custRes.status));
    const custId = (await custRes.json()).party.id;

    const cashInv = await fetch(`${base}/api/erp/sales/invoice`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ items: [{ productId: prodId, qty: 1, price: 50 }], paid: 100 }),
    });
    assert.equal(cashInv.status, 201);
    const cashJson = (await cashInv.json()).invoice;
    assert.equal(cashJson.paid, 50);
    assert.equal(cashJson.change, 50);

    const creditInv = await fetch(`${base}/api/erp/sales/invoice`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ customerId: custId, items: [{ productId: prodId, qty: 2, price: 50 }], paid: 20 }),
    });
    assert.equal(creditInv.status, 201);
    const inv = (await creditInv.json()).invoice;
    assert.equal(inv.due, 80);

    const retRes = await fetch(`${base}/api/erp/sales/return`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ saleId: inv.id, items: [{ productId: prodId, qty: 1, price: 50 }] }),
    });
    assert.equal(retRes.status, 201);

    const healthRes = await fetch(`${base}/api/books/health`, { headers: authed });
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true, JSON.stringify(health.checks, null, 2));
    assert.equal(health.checks.length, 5);
  });
});

test('money.js deterministic half-up rounding eliminates IEEE-754 drift', () => {
  assert.equal(round2(1.005), 1.01);
  assert.equal(round2(0.1 + 0.2), 0.3);
  assert.equal(round2(35.855), 35.86);
  assert.equal(round3(1.0005), 1.001);
});
