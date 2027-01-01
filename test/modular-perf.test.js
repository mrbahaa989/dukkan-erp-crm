import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createApp } from '../src/app.js';
import * as commerce from '../src/commerce.js';
import { createBooks } from '../src/books.js';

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
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    if (body != null) req.write(body);
    req.end();
  });
}

async function withServer(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-perf-'));
  const app = createApp({ dataDir: dir, env: { ...process.env } });
  const srv = app.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const setupBody = JSON.stringify({ password: 'Perf-Strong-Pass-2026', businessName: 'متجر السرعة', lang: 'ar' });
    const setup = await rawRequest(`${base}/api/setup`, {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(setupBody),
    }, 'POST', setupBody);
    assert.equal(setup.status, 200);
    const cookie = (setup.headers['set-cookie']?.[0] || '').split(';')[0];
    await fn({ base, cookie });
  } finally {
    await new Promise((r) => srv.close(r));
    app.store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('HTTP server gzips large API JSON and static JS, and serves 304 on matching ETag', async () => {
  await withServer(async ({ base, cookie }) => {
    // Seed enough products so /api/products JSON easily exceeds 1 KB gzip threshold
    for (let i = 0; i < 20; i++) {
      const payload = JSON.stringify({
        name: `منتج اختبار سرعة رقم ${i + 1}`,
        sku: `PERF-${i + 1}`,
        barcode: `622100000${String(i).padStart(4, '0')}`,
        price: 10 + i,
        cost: 5 + i,
        stock: 100,
      });
      const r = await rawRequest(`${base}/api/products`, {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        cookie,
      }, 'POST', payload);
      assert.ok([200, 201].includes(r.status));
    }

    const apiGz = await rawRequest(`${base}/api/products`, {
      cookie,
      'accept-encoding': 'gzip, deflate',
    });
    assert.equal(apiGz.status, 200);
    assert.equal(apiGz.headers['content-encoding'], 'gzip');
    assert.match(String(apiGz.headers.vary || ''), /accept-encoding/i);
    const decoded = JSON.parse(zlib.gunzipSync(apiGz.body).toString('utf8'));
    assert.equal(decoded.products.length, 20);
    assert.ok(apiGz.body.length < JSON.stringify(decoded).length);

    // Static asset gzip + ETag + 304 Not Modified
    const st1 = await rawRequest(`${base}/pos-ui.js`, { 'accept-encoding': 'gzip' });
    assert.equal(st1.status, 200);
    assert.equal(st1.headers['content-encoding'], 'gzip');
    assert.ok(st1.headers.etag, 'Static JS response must include ETag');
    assert.match(zlib.gunzipSync(st1.body).toString('utf8'), /window\.DKP\._pos/);

    const st304 = await rawRequest(`${base}/pos-ui.js`, {
      'accept-encoding': 'gzip',
      'if-none-match': st1.headers.etag,
    });
    assert.equal(st304.status, 304);
    assert.equal(st304.body.length, 0);

    // Plain request without Accept-Encoding: gzip must return uncompressed text
    const stPlain = await rawRequest(`${base}/pos-ui.js`, {});
    assert.equal(stPlain.status, 200);
    assert.equal(stPlain.headers['content-encoding'], undefined);
  });
});

test('split commerce and books facades preserve complete exported APIs', () => {
  for (const fn of [
    'ensureCommerce', 'ensureSaleToken', 'ensureOrderToken', 'evaluateCoupon',
    'buildSupplierComparison', 'getRatingStats', 'buildLoyaltyCard',
    'resolveCampaignAudience', 'formatCampaignMessage', 'createCommerceHandlers',
  ]) {
    assert.equal(typeof commerce[fn], 'function', `Missing commerce export: ${fn}`);
  }

  const books = createBooks({
    data: {},
    today: () => '2026-12-21',
    dayOf: () => '2026-12-21',
    save: () => {},
    send: () => {},
    readJson: async () => ({}),
  });
  for (const method of [
    'ensure', 'post', 'rebuildBalances', 'prepareSale', 'postSale', 'postRefund',
    'newBill', 'receiveBill', 'createParty', 'partyPayment', 'partyAdjust',
    'postStockCount', 'postOpeningStock', 'addExpense', 'trialBalance',
    'incomeStatement', 'balanceSheet', 'health', 'reconcile', 'aging',
    'dashboard', 'listParties', 'handle', 'cashbookNet',
  ]) {
    assert.equal(typeof books[method], 'function', `Missing books method: ${method}`);
  }
});

test('cashier screen is strictly search-only, optimized, and wired into index.html & sw.js', () => {
  const indexHtml = fs.readFileSync(path.resolve('public/index.html'), 'utf8');
  const swJs = fs.readFileSync(path.resolve('public/sw.js'), 'utf8');
  const appJs = fs.readFileSync(path.resolve('public/app.js'), 'utf8');
  const posJs = fs.readFileSync(path.resolve('public/pos-ui.js'), 'utf8');
  const coreJs = fs.readFileSync(path.resolve('public/core-pages.js'), 'utf8');

  // Script tags & PWA cache
  assert.match(indexHtml, /<script src="app\.js\?v=\d+"><\/script>/);
  assert.match(indexHtml, /<script src="pos-ui\.js\?v=\d+"><\/script>/);
  assert.match(indexHtml, /<script src="core-pages\.js\?v=\d+"><\/script>/);
  assert.match(indexHtml, /<script src="pages-commerce-cloud\.js\?v=\d+"><\/script>/);
  assert.match(indexHtml, /<script src="pages-growth-ops\.js\?v=1"><\/script>/);
  assert.match(indexHtml, /<script src="rep-bluetooth\.js\?v=\d+"><\/script>/);
  assert.match(indexHtml, /<script src="osm-map\.js\?v=\d+"><\/script>/);
  assert.match(indexHtml, /<script src="rep-native\.js\?v=\d+"><\/script>/);
  assert.match(indexHtml, /<script src="pages-reps\.js\?v=\d+"><\/script>/);
  assert.match(indexHtml, /<script src="pages-rep-app\.js\?v=\d+"><\/script>/);
  assert.match(indexHtml, /<script src="sync-client\.js\?v=\d+"><\/script>/);
  assert.match(swJs, /'\/pos-ui\.js'/);
  assert.match(swJs, /'\/core-pages\.js'/);
  assert.match(swJs, /'\/pages-commerce-cloud\.js'/);
  assert.match(swJs, /'\/pages-growth-ops\.js'/);
  assert.match(swJs, /'\/rep-bluetooth\.js'/);
  assert.match(swJs, /'\/osm-map\.js'/);
  assert.match(swJs, /'\/rep-native\.js'/);
  assert.match(swJs, /'\/pages-reps\.js'/);
  assert.match(swJs, /'\/pages-rep-app\.js'/);
  assert.match(swJs, /'\/sync-client\.js'/);

  // Strict search-only cashier invariants
  assert.doesNotMatch(posJs, /showall|showAll|showtop/);
  assert.match(posJs, /if \(!q\) \{[\s\S]*?bundlesBox\.innerHTML = ''[\s\S]*?catsBox\.innerHTML = ''/);
  assert.match(posJs, /new AbortController\(\)/);
  assert.match(posJs, /const MAX_RESULTS = 40/);
  assert.match(posJs, /setTimeout\(drawResults, 60\)/);
  assert.match(posJs, /DK\.saveCatalogDeferred/);
  assert.match(appJs, /DOMContentLoaded/);
  assert.match(appJs, /signal: opts\.signal/);
  assert.match(appJs, /saveCatalogDeferred/);

  // Confirm split kept modules compact
  assert.ok(appJs.split('\n').length < 400, 'app.js should remain compact');
  assert.ok(posJs.split('\n').length < 700, 'pos-ui.js should remain compact');
  assert.ok(coreJs.split('\n').length < 320, 'core-pages.js should remain compact');
});
