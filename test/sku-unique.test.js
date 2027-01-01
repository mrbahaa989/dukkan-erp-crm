// Tests for mandatory unique SKU/PLU codes, Arabic digit normalization,
// auto-generation, bulk legacy assignment, and scale barcode PLU matching.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

function makeApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sku-'));
  const app = createApp({ dataDir: dir, setupToken: '' });
  return { app, dir };
}

async function req(base, p, { method = 'GET', body, cookie = '' } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(base + p, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookie = r.headers.get('set-cookie') || '';
  const data = await r.json().catch(() => ({}));
  return { status: r.status, body: data, cookie: setCookie.split(';')[0] };
}

test('mandatory unique SKU: rejects empty, duplicate, and Arabic-digit equivalents', async () => {
  const { app, dir } = makeApp();
  const port = await app.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  try {
    const s = await req(base, '/api/setup', { method: 'POST', body: { businessName: 'عطارة النور', password: 'owner-password-1' } });
    assert.equal(s.status, 200);
    const ck = s.cookie;

    // 1. Missing SKU is rejected strictly
    const miss = await req(base, '/api/products', { method: 'POST', cookie: ck, body: { name: 'كمون', barcode: '6220001', price: 120, cost: 80, stock: 5 } });
    assert.equal(miss.status, 400);
    assert.match(miss.body.error, /كود المنتج/);

    // 2. Valid SKU with Arabic digits is normalized
    const p1 = await req(base, '/api/products', { method: 'POST', cookie: ck, body: { name: 'كمون', sku: '١٠٠٥', barcode: '6220001', price: 120, cost: 80, stock: 5 } });
    assert.equal(p1.status, 200);
    assert.equal(p1.body.product.sku, '1005');

    // 3. Duplicate SKU (English digits) is rejected and names conflicting product
    const dup = await req(base, '/api/products', { method: 'POST', cookie: ck, body: { name: 'فلفل أسود', sku: '1005', barcode: '6220002', price: 200, cost: 150, stock: 3 } });
    assert.equal(dup.status, 400);
    assert.match(dup.body.error, /كمون/);

    // 4. Case-insensitive duplicate rejection
    const p2 = await req(base, '/api/products', { method: 'POST', cookie: ck, body: { name: 'شاي', sku: 'tea-1', price: 50, cost: 30, stock: 10 } });
    assert.equal(p2.status, 200);
    assert.equal(p2.body.product.sku, 'TEA-1');
    const dupCase = await req(base, '/api/products', { method: 'POST', cookie: ck, body: { name: 'شاي أخضر', sku: 'tea-1', price: 60, cost: 40, stock: 4 } });
    assert.equal(dupCase.status, 400);

    // 5. check-sku & next-sku endpoints
    const chkBad = await req(base, '/api/products/check-sku?sku=1005', { cookie: ck });
    assert.equal(chkBad.body.available, false);
    assert.equal(chkBad.body.conflictName, 'كمون');
    const chkSelf = await req(base, `/api/products/check-sku?sku=1005&excludeId=${p1.body.product.id}`, { cookie: ck });
    assert.equal(chkSelf.body.available, true);
    const nxt = await req(base, '/api/products/next-sku', { cookie: ck });
    assert.equal(nxt.status, 200);
    assert.equal(nxt.body.sku, '1001');

    // 6. Scale barcode PLU scan matches SKU ignoring leading zeros (01005 -> 1005)
    // Build valid EAN-13: 20 + 01005 + 01250 (1.250 kg) + check digit
    const base12 = '200100501250';
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += Number(base12[i]) * (i % 2 === 0 ? 1 : 3);
    const check = (10 - (sum % 10)) % 10;
    const scanRes = await req(base, `/api/scan?code=${base12}${check}`, { cookie: ck });
    assert.equal(scanRes.status, 200);
    assert.equal(scanRes.body.product.name, 'كمون');
    assert.equal(scanRes.body.scale?.weightKg, 1.25);

    // 7. Legacy product without SKU can be bulk-assigned automatically
    app.data.products.push({ id: 'legacy-1', name: 'زعتر قديم', sku: '', barcode: '', category: 'عام', unit: 'كيلو', price: 80, cost: 50, stock: 2, minStock: 0, active: true, createdAt: new Date().toISOString() });
    app.flush();
    const bulk = await req(base, '/api/products/auto-assign-skus', { method: 'POST', cookie: ck, body: {} });
    assert.equal(bulk.status, 200);
    assert.equal(bulk.body.updated, 1);
    assert.equal(app.data.products.find((x) => x.id === 'legacy-1').sku, '1001');
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
