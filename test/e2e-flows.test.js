import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

function req(url, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const payload = body == null ? null : typeof body === 'string' ? body : JSON.stringify(body);
    const h = { ...headers };
    if (payload != null) {
      h['content-type'] = h['content-type'] || 'application/json';
      h['content-length'] = Buffer.byteLength(payload);
    }
    const r = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* non-JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json, cookie: (res.headers['set-cookie']?.[0] || '').split(';')[0] });
      });
    });
    r.on('error', reject);
    if (payload != null) r.write(payload);
    r.end();
  });
}

async function withServer(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-e2e-'));
  const app = createApp({ dataDir: dir, env: { ...process.env } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    await fn({ base, app });
  } finally {
    await new Promise((r) => app.server.close(r));
    app.store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('E2E journey: setup, username-required login, employee creation, and RBAC isolation', async () => {
  await withServer(async ({ base }) => {
    const setup = await req(`${base}/api/setup`, {
      method: 'POST',
      body: { password: 'Owner-Strong-Pass-2026', businessName: 'سوبر ماركت الرحلة', lang: 'ar' },
    });
    assert.equal(setup.status, 200);
    const ownerInitCookie = setup.cookie;
    assert.ok(ownerInitCookie);

    const logout = await req(`${base}/api/logout`, { method: 'POST', headers: { cookie: ownerInitCookie } });
    assert.equal(logout.status, 200);

    // Legacy password-only login must be rejected with 400
    const noUser = await req(`${base}/api/login`, { method: 'POST', body: { password: 'Owner-Strong-Pass-2026' } });
    assert.equal(noUser.status, 400);

    // Wrong username with valid owner password must be rejected with 401
    const badUser = await req(`${base}/api/login`, { method: 'POST', body: { username: 'unknown_user', password: 'Owner-Strong-Pass-2026' } });
    assert.equal(badUser.status, 401);

    // Owner login succeeds
    const ownerLogin = await req(`${base}/api/login`, { method: 'POST', body: { username: 'owner', password: 'Owner-Strong-Pass-2026' } });
    assert.equal(ownerLogin.status, 200);
    const ownerCookie = ownerLogin.cookie;
    assert.ok(ownerCookie);

    // Create product (with cost) + employee cashier
    const prod = await req(`${base}/api/products`, {
      method: 'POST',
      headers: { cookie: ownerCookie },
      body: { name: 'لبن كامل الدسم', sku: 'MLK-1', barcode: '6221112223334', price: 45, cost: 30, stock: 20 },
    });
    assert.ok([200, 201].includes(prod.status));

    const emp = await req(`${base}/api/users`, {
      method: 'POST',
      headers: { cookie: ownerCookie },
      body: { name: 'كريم', pin: '482910', role: 'cashier' },
    });
    assert.equal(emp.status, 201);
    assert.equal(emp.json.user.pin, undefined);

    // Employee login succeeds with name + PIN
    const empLogin = await req(`${base}/api/login`, { method: 'POST', body: { username: 'كريم', password: '482910' } });
    assert.equal(empLogin.status, 200);
    const empCookie = empLogin.cookie;
    assert.ok(empCookie);

    // RBAC: cashier cannot access cost field, /api/users, or /api/backup
    const empProds = await req(`${base}/api/products`, { headers: { cookie: empCookie } });
    assert.equal(empProds.status, 200);
    assert.equal(empProds.json.products[0].cost, undefined);
    const empUsers = await req(`${base}/api/users`, { headers: { cookie: empCookie } });
    assert.equal(empUsers.status, 403);
    const empBackup = await req(`${base}/api/backup`, { headers: { cookie: empCookie } });
    assert.equal(empBackup.status, 403);
  });
});

test('E2E journey: barcode lookup, sale, idempotent replay, digital receipt, refund, and balanced books', async () => {
  await withServer(async ({ base }) => {
    const setup = await req(`${base}/api/setup`, {
      method: 'POST',
      body: { password: 'Pos-Flow-Strong-2026', businessName: 'دكان الإيصال', lang: 'ar' },
    });
    const cookie = setup.cookie;

    const prod = await req(`${base}/api/products`, {
      method: 'POST',
      headers: { cookie },
      body: { name: 'عصير مانجو 1 لتر', sku: 'JUC-1', barcode: '6229998887776', price: 30, cost: 20, stock: 10 },
    });
    assert.ok([200, 201].includes(prod.status));
    const pid = prod.json.product.id;

    // Barcode lookup finds product
    const found = await req(`${base}/api/products?q=6229998887776`, { headers: { cookie } });
    assert.equal(found.status, 200);
    assert.equal(found.json.products[0].id, pid);

    // Create sale with idempotent clientId
    const clientId = 'e2e-replay-0001';
    const saleBody = {
      items: [{ productId: pid, qty: 2 }],
      method: 'cash',
      paid: 100,
      clientId,
    };
    const s1 = await req(`${base}/api/sales`, { method: 'POST', headers: { cookie }, body: saleBody });
    assert.ok([200, 201].includes(s1.status));
    assert.equal(s1.json.sale.total, 60);
    assert.ok(s1.json.sale.receiptToken);

    // Duplicate replay returns same sale without double-deducting stock
    const s2 = await req(`${base}/api/sales`, { method: 'POST', headers: { cookie }, body: saleBody });
    assert.ok([200, 201].includes(s2.status));
    assert.equal(s2.json.sale.no, s1.json.sale.no);

    let afterSale = await req(`${base}/api/products`, { headers: { cookie } });
    assert.equal(afterSale.json.products.find((p) => p.id === pid).stock, 8);

    // Public digital receipt page loads with token
    const receipt = await req(`${base}/receipt?t=${encodeURIComponent(s1.json.sale.receiptToken)}`);
    assert.equal(receipt.status, 200);
    assert.match(receipt.text, /html/i);

    // Refund restores stock cleanly
    const ref = await req(`${base}/api/sales/${s1.json.sale.no}/refund`, { method: 'POST', headers: { cookie }, body: { reason: 'اختبار مرتجع معتمد' } });
    assert.equal(ref.status, 200);
    afterSale = await req(`${base}/api/products`, { headers: { cookie } });
    assert.equal(afterSale.json.products.find((p) => p.id === pid).stock, 10);

    // Accounting health remains balanced
    const health = await req(`${base}/api/books/health`, { headers: { cookie } });
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
  });
});

test('E2E smoke: split commerce, growth, ETA readiness, QR, and static/PWA shell integrity', async () => {
  await withServer(async ({ base }) => {
    const setup = await req(`${base}/api/setup`, {
      method: 'POST',
      body: { password: 'Smoke-Flow-Pass-2026', businessName: 'متجر الجاهزية', lang: 'ar' },
    });
    const cookie = setup.cookie;

    // Customer + loyalty card + commerce/growth routes
    const cust = await req(`${base}/api/books/parties`, {
      method: 'POST',
      headers: { cookie },
      body: { type: 'customer', name: 'أحمد علي', phone: '01012345678' },
    });
    assert.ok([200, 201].includes(cust.status));
    const cid = cust.json.party.id;

    for (const ep of [
      '/api/coupons',
      '/api/bundles',
      '/api/po',
      `/api/loyalty/card/${cid}`,
      '/api/delivery/zones',
      '/api/expiry/alerts',
      '/api/offers/poster-data',
      '/api/eta/readiness-report',
    ]) {
      const r = await req(`${base}${ep}`, { headers: { cookie } });
      assert.equal(r.status, 200, `Expected 200 from ${ep}, got ${r.status}`);
    }

    // ETA readiness report accurately flags external prod blockers in sandbox mode
    const eta = await req(`${base}/api/eta/readiness-report`, { headers: { cookie } });
    assert.equal(eta.json.productionReady, false);
    assert.ok(Array.isArray(eta.json.externalBlockers) && eta.json.externalBlockers.length > 0);

    // QR endpoint returns SVG
    const qr = await req(`${base}/api/public/qr.svg?data=${encodeURIComponent('https://example.com')}`);
    assert.equal(qr.status, 200);
    assert.match(String(qr.headers['content-type'] || ''), /svg/i);
    assert.match(qr.text, /<svg/i);

    // Every script referenced in index.html returns 200 and RTL dir is preserved
    const indexRes = await req(`${base}/index.html`);
    assert.equal(indexRes.status, 200);
    assert.match(indexRes.text, /dir="rtl"/i);
    const scripts = [...indexRes.text.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(scripts.length >= 15);
    for (const src of scripts) {
      const sr = await req(`${base}/${src.replace(/^\//, '')}`);
      assert.equal(sr.status, 200, `Script ${src} failed to load`);
    }

    // Split CSS @import targets return 200
    for (const entry of ['public-pages.css', 'landing.css']) {
      const css = await req(`${base}/${entry}`);
      assert.equal(css.status, 200);
      const imports = [...css.text.matchAll(/@import\s+url\(['"]?([^'")]+)['"]?\)/g)].map((m) => m[1]);
      assert.ok(imports.length >= 2, `${entry} should import split stylesheets`);
      for (const imp of imports) {
        const cleanImp = imp.replace(/^\//, '').replace(/^\.\//, '');
        const ir = await req(`${base}/${cleanImp}`);
        assert.equal(ir.status, 200, `Imported CSS ${imp} from ${entry} failed`);
      }
    }

    // Service worker precaches split frontend modules
    const sw = await req(`${base}/sw.js`);
    assert.equal(sw.status, 200);
    for (const asset of ['/pages-commerce.js', '/pages-commerce-cloud.js', '/pages-growth.js', '/pages-growth-ops.js']) {
      assert.ok(sw.text.includes(`'${asset}'`), `sw.js missing precache entry ${asset}`);
    }

    // WhatsApp inbox requires username input
    const inbox = await req(`${base}/inbox`);
    assert.equal(inbox.status, 200);
    assert.match(inbox.text, /id="username"[^>]*required/i);
  });
});

test('E2E async scrypt & readiness: concurrent logins keep /api/session responsive and .env.example has no secrets', async () => {
  const envExample = fs.readFileSync(path.resolve('.env.example'), 'utf8');
  assert.doesNotMatch(envExample, /AIza[0-9A-Za-z_-]{30,}|sk-[a-zA-Z0-9]{20,}|EAA[a-zA-Z0-9]{30,}/);
  assert.match(envExample, /TRUST_PROXY=/);
  assert.match(envExample, /ETA_CLIENT_ID=/);
  assert.match(envExample, /WHATSAPP_ACCESS_TOKEN=/);

  await withServer(async ({ base }) => {
    await req(`${base}/api/setup`, {
      method: 'POST',
      body: { password: 'Async-Login-Pass-2026', businessName: 'متجر التزامن', lang: 'ar' },
    });

    const jobs = [
      req(`${base}/api/login`, { method: 'POST', body: { username: 'owner', password: 'Async-Login-Pass-2026' } }),
      req(`${base}/api/login`, { method: 'POST', body: { username: 'owner', password: 'Async-Login-Pass-2026' } }),
      req(`${base}/api/login`, { method: 'POST', body: { username: 'owner', password: 'Async-Login-Pass-2026' } }),
      req(`${base}/api/session`),
      req(`${base}/api/session`),
    ];
    const results = await Promise.all(jobs);
    for (let i = 0; i < 3; i++) assert.equal(results[i].status, 200);
    for (let i = 3; i < 5; i++) assert.equal(results[i].status, 200);
  });
});
