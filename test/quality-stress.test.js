import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createApp } from '../src/app.js';

function rawRequest(url, headers = {}, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      method,
      headers,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
    });
    req.on('error', reject);
    if (body != null) req.write(body);
    req.end();
  });
}

function jsonReq(base, route, method = 'GET', payload = null, headers = {}) {
  const body = payload != null ? JSON.stringify(payload) : null;
  const h = { ...headers };
  if (body != null) {
    h['content-type'] = 'application/json';
    h['content-length'] = Buffer.byteLength(body);
  }
  return rawRequest(`${base}${route}`, h, method, body).then((r) => {
    let json = null;
    try { json = r.body.length ? JSON.parse(r.body.toString('utf8')) : null; } catch { /* non-json */ }
    return { ...r, json };
  });
}

async function withServer(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-stress-'));
  const app = createApp({ dataDir: dir, env: { ...process.env } });
  const srv = app.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const password = 'Stress-Strong-Pass-2026';
  try {
    const setup = await jsonReq(base, '/api/setup', 'POST', {
      password,
      businessName: 'متجر الجودة والسرعة',
      lang: 'ar',
    });
    assert.equal(setup.status, 200);
    const cookie = (setup.headers['set-cookie']?.[0] || '').split(';')[0];
    await fn({ base, cookie, password, data: app.data });
  } finally {
    await new Promise((r) => srv.close(r));
    app.store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('20 concurrent POST /api/sales with identical clientId create exactly one sale and deduct stock once', async () => {
  await withServer(async ({ base, cookie }) => {
    const created = await jsonReq(base, '/api/products', 'POST', {
      name: 'منتج منع التكرار',
      sku: 'IDEMP-1',
      barcode: '6229990000011',
      price: 25,
      cost: 10,
      stock: 50,
    }, { cookie });
    assert.ok([200, 201].includes(created.status));
    const product = created.json?.product || created.json;
    assert.ok(product?.id);

    const cid = 'cart-idemp-concurrent-001';
    const attempts = Array.from({ length: 20 }, () =>
      jsonReq(base, '/api/sales', 'POST', {
        items: [{ productId: product.id, qty: 2 }],
        method: 'cash',
        paid: 50,
        discount: 0,
        clientId: cid,
      }, { cookie }),
    );
    const results = await Promise.all(attempts);
    for (const r of results) {
      assert.equal(r.status, 200, `Unexpected status ${r.status}: ${r.body.toString()}`);
    }

    const salesRes = await jsonReq(base, '/api/sales', 'GET', null, { cookie });
    assert.equal(salesRes.status, 200);
    assert.equal(salesRes.json.sales.length, 1);
    assert.equal(salesRes.json.sales[0].clientId, cid);

    const prodRes = await jsonReq(base, '/api/products', 'GET', null, { cookie });
    const updated = prodRes.json.products.find((p) => p.id === product.id);
    assert.equal(updated.stock, 48);

    const health = await jsonReq(base, '/api/books/health', 'GET', null, { cookie });
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
  });
});

test('10 parallel distinct sales competing for 5 units succeed exactly 5 times without negative stock', async () => {
  await withServer(async ({ base, cookie }) => {
    const created = await jsonReq(base, '/api/products', 'POST', {
      name: 'منتج محدود المخزون',
      sku: 'STOCK-5',
      barcode: '6229990000028',
      price: 40,
      cost: 20,
      stock: 5,
    }, { cookie });
    assert.ok([200, 201].includes(created.status));
    const product = created.json?.product || created.json;

    const attempts = Array.from({ length: 10 }, (_, idx) =>
      jsonReq(base, '/api/sales', 'POST', {
        items: [{ productId: product.id, qty: 1 }],
        method: 'cash',
        paid: 40,
        discount: 0,
        clientId: `race-${idx}`,
      }, { cookie }),
    );
    const results = await Promise.all(attempts);
    const okCount = results.filter((r) => r.status === 200).length;
    const failCount = results.filter((r) => r.status === 400).length;
    assert.equal(okCount, 5);
    assert.equal(failCount, 5);

    const prodRes = await jsonReq(base, '/api/products', 'GET', null, { cookie });
    const updated = prodRes.json.products.find((p) => p.id === product.id);
    assert.equal(updated.stock, 0);

    const health = await jsonReq(base, '/api/books/health', 'GET', null, { cookie });
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
  });
});

test('/hooks/order rejects negative, zero, and non-finite quantities and ignores duplicates', async () => {
  await withServer(async ({ base, cookie, data }) => {
    const created = await jsonReq(base, '/api/products', 'POST', {
      name: 'منتج ويب هوك',
      sku: 'HOOK-1',
      barcode: '6229990000035',
      price: 30,
      cost: 15,
      stock: 10,
    }, { cookie });
    const product = created.json?.product || created.json;
    const hookKey = data.settings.hookKey;

    const bad = await jsonReq(base, '/hooks/order', 'POST', {
      id: 'ord-bad-1',
      items: [
        { sku: 'HOOK-1', quantity: -5 },
        { sku: 'HOOK-1', quantity: 0 },
        { sku: 'HOOK-1', quantity: 'NaN' },
      ],
    }, { 'x-hook-key': hookKey });
    assert.equal(bad.status, 200);
    assert.equal(bad.json.updated, 0);
    assert.equal(bad.json.rejected.length, 3);

    const afterBad = await jsonReq(base, '/api/products', 'GET', null, { cookie });
    assert.equal(afterBad.json.products.find((p) => p.id === product.id).stock, 10);

    const good = await jsonReq(base, '/hooks/order', 'POST', {
      id: 'ord-good-1',
      items: [{ sku: 'HOOK-1', quantity: 3 }],
    }, { 'x-hook-key': hookKey });
    assert.equal(good.status, 200);
    assert.equal(good.json.updated, 1);

    const dup = await jsonReq(base, '/hooks/order', 'POST', {
      id: 'ord-good-1',
      items: [{ sku: 'HOOK-1', quantity: 3 }],
    }, { 'x-hook-key': hookKey });
    assert.equal(dup.status, 200);
    assert.equal(dup.json.reason, 'duplicate');

    const afterGood = await jsonReq(base, '/api/products', 'GET', null, { cookie });
    assert.equal(afterGood.json.products.find((p) => p.id === product.id).stock, 7);
  });
});

test('password-only login is rejected and async username+password login enforces 10-attempt rate limit', async () => {
  await withServer(async ({ base, password }) => {
    const noUser = await jsonReq(base, '/api/login', 'POST', { password });
    assert.equal(noUser.status, 400);

    const concurrent = await Promise.all(Array.from({ length: 5 }, () =>
      jsonReq(base, '/api/login', 'POST', { username: 'owner', password }),
    ));
    for (const r of concurrent) assert.equal(r.status, 200);

    for (let i = 0; i < 10; i++) {
      const fail = await jsonReq(base, '/api/login', 'POST', { username: 'owner', password: `wrong-${i}` });
      assert.equal(fail.status, 401, `Attempt ${i + 1} should return 401`);
    }
    const blocked = await jsonReq(base, '/api/login', 'POST', { username: 'owner', password: 'wrong-again' });
    assert.equal(blocked.status, 429);
  });
});

test('input validation rejects bad quantities/discounts and CSV exports neutralize formula injection', async () => {
  await withServer(async ({ base, cookie }) => {
    const created = await jsonReq(base, '/api/products', 'POST', {
      name: '=1+1',
      sku: '+cmd',
      barcode: '6229990000042',
      price: 20,
      cost: 10,
      stock: 15,
    }, { cookie });
    assert.ok([200, 201].includes(created.status));
    const product = created.json?.product || created.json;

    const badQuote1 = await jsonReq(base, '/api/quote', 'POST', {
      items: [{ productId: product.id, qty: -2 }],
      discount: 0,
    }, { cookie });
    assert.equal(badQuote1.status, 400);

    const badQuote2 = await jsonReq(base, '/api/quote', 'POST', {
      items: [{ productId: product.id, qty: 1 }],
      discount: -10,
    }, { cookie });
    assert.equal(badQuote2.status, 400);

    const badSale = await jsonReq(base, '/api/sales', 'POST', {
      items: [{ productId: product.id, qty: 0 }],
      method: 'cash',
      paid: 0,
    }, { cookie });
    assert.equal(badSale.status, 400);

    const badDiscSale = await jsonReq(base, '/api/sales', 'POST', {
      items: [{ productId: product.id, qty: 1 }],
      discount: -5,
      method: 'cash',
      paid: 20,
    }, { cookie });
    assert.equal(badDiscSale.status, 400);

    const csvRes = await rawRequest(`${base}/api/products.csv`, { cookie });
    assert.equal(csvRes.status, 200);
    const csvText = csvRes.body.toString('utf8');
    assert.match(csvText, /'=1\+1/);
    assert.match(csvText, /'\+cmd/i);
  });
});

test('100 concurrent health requests and 50 concurrent distinct sales stay stable', async () => {
  await withServer(async ({ base, cookie }) => {
    const created = await jsonReq(base, '/api/products', 'POST', {
      name: 'منتج اختبار الضغط',
      sku: 'LOAD-100',
      barcode: '6229990000059',
      price: 10,
      cost: 4,
      stock: 50,
    }, { cookie });
    assert.ok([200, 201].includes(created.status));
    const product = created.json?.product || created.json;

    const healthStarted = Date.now();
    const healthResults = await Promise.all(Array.from({ length: 100 }, () =>
      jsonReq(base, '/health'),
    ));
    const healthElapsed = Date.now() - healthStarted;
    assert.ok(healthResults.every((r) => r.status === 200));
    assert.ok(healthElapsed < 3000, `100 health requests took ${healthElapsed}ms`);

    const saleStarted = Date.now();
    const saleResults = await Promise.all(Array.from({ length: 50 }, (_, idx) =>
      jsonReq(base, '/api/sales', 'POST', {
        items: [{ productId: product.id, qty: 1 }],
        method: 'cash',
        paid: 10,
        clientId: `pressure-${idx}`,
      }, { cookie }),
    ));
    const saleElapsed = Date.now() - saleStarted;
    assert.equal(saleResults.filter((r) => r.status === 200).length, 50);
    assert.ok(saleElapsed < 5000, `50 concurrent sales took ${saleElapsed}ms`);

    const productRes = await jsonReq(base, '/api/products', 'GET', null, { cookie });
    const updated = productRes.json.products.find((p) => p.id === product.id);
    assert.equal(updated.stock, 0);
  });
});

test('1,000-product catalog responds quickly with gzip and HEAD /pos-ui.js returns empty body', async () => {
  await withServer(async ({ base, cookie, data }) => {
    for (let i = 0; i < 1000; i++) {
      data.products.push({
        id: `bulk-${i}`,
        name: `صنف بالجملة رقم ${i + 1}`,
        sku: `BLK-${i + 1}`,
        barcode: `622888${String(i).padStart(7, '0')}`,
        cat: `قسم ${i % 12}`,
        price: 10 + (i % 50),
        cost: 5 + (i % 25),
        stock: 100,
        active: true,
        images: [],
      });
    }

    const t0 = Date.now();
    const res = await rawRequest(`${base}/api/products`, {
      cookie,
      'accept-encoding': 'gzip',
    });
    const elapsed = Date.now() - t0;

    assert.equal(res.status, 200);
    assert.equal(res.headers['content-encoding'], 'gzip');
    assert.ok(elapsed < 500, `Expected < 500ms, got ${elapsed}ms`);

    const decoded = JSON.parse(zlib.gunzipSync(res.body).toString('utf8'));
    assert.equal(decoded.products.length, 1000);
    assert.ok(res.body.length < JSON.stringify(decoded).length * 0.5);

    const headRes = await rawRequest(`${base}/pos-ui.js`, {}, 'HEAD');
    assert.equal(headRes.status, 200);
    assert.ok(Number(headRes.headers['content-length']) > 0);
    assert.equal(headRes.body.length, 0);
  });
});

test('frontend quality, keyboard UX, accessibility, Help page, and README contracts hold', () => {
  const posJs = fs.readFileSync(path.resolve('public/pos-ui.js'), 'utf8');
  const shortcutsJs = fs.readFileSync(path.resolve('public/shortcuts.js'), 'utf8');
  const styleCss = fs.readFileSync(path.resolve('public/style.css'), 'utf8');
  const helpJs = fs.readFileSync(path.resolve('public/pages-crm.js'), 'utf8');
  const readme = fs.readFileSync(path.resolve('README.md'), 'utf8');
  const indexHtml = fs.readFileSync(path.resolve('public/index.html'), 'utf8');

  for (const token of ['ArrowDown', 'ArrowUp', 'Escape', 'aria-selected', 'aria-live', 'clientId', 'submitting']) {
    assert.ok(posJs.includes(token), `pos-ui.js missing ${token}`);
  }
  for (const token of ['F11', 'KeyH', 'KeyP']) {
    assert.ok(shortcutsJs.includes(token), `shortcuts.js missing ${token}`);
  }
  for (const token of ['.tile.is-active', '.skel', '.sr-only']) {
    assert.ok(styleCss.includes(token), `style.css missing ${token}`);
  }
  assert.ok(indexHtml.includes('aria-live="polite"'));
  assert.ok(helpJs.includes('لا تظهر أي منتجات إلا بعد البحث'));
  assert.ok(helpJs.includes('Alt+H'));

  for (const token of ['pos-ui.js', 'LRU', 'clientId', 'quality-stress.test.js']) {
    assert.ok(readme.includes(token), `README.md missing ${token}`);
  }

  for (const file of fs.readdirSync(path.resolve('public')).filter((f) => f.endsWith('.js'))) {
    const src = fs.readFileSync(path.resolve('public', file), 'utf8');
    assert.doesNotMatch(src, /\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/, `Native dialog found in public/${file}`);
  }
});
