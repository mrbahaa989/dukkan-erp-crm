import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { createCatalogIndex } from '../src/catalog-index.js';
import { toMinor, fromMinor } from '../src/money.js';
import { dayIn } from '../src/day.js';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-cmd-'));
}

async function setupShop(dir, storage = 'sqlite') {
  const app = createApp({ dataDir: dir, env: { ...process.env, NODE_ENV: 'test', DUKKAN_STORAGE: storage } });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  const res = await fetch(`${base}/api/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ businessName: 'مجموعة النور التجارية', password: 'Strong-Password-2026' }),
  });
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const hdr = { 'content-type': 'application/json', cookie };
  return { app, base, cookie, hdr };
}

test('O(1) catalog-index resolves barcode, SKU, unit conversion, scale EAN-13, and invalidates on bumpVersion', () => {
  const data = {
    settings: { scaleConfig: { enabled: true, prefixes: ['20'], codeLength: 5, valueLength: 5, mode: 'weight', weightDivisor: 1000 } },
    products: [
      {
        id: 'p1', name: 'سكر أبيض 1 كجم', barcode: '6221000100011', sku: 'SUG-1', category: 'بقالة', price: 35, active: true,
        unitConversions: [{ unit: 'كرتونة', factor: 10, barcode: '6221000199999' }],
      },
      {
        id: 'p2', name: 'جبنة رومي قديمة', barcode: '00123', sku: 'PLU-123', category: 'ألبان', price: 240, active: true,
      },
      {
        id: 'p3', name: 'صنف موقوف', barcode: '999999', sku: 'OFF-1', category: 'عام', price: 10, active: false,
      },
    ],
  };

  const idx = createCatalogIndex(data);
  assert.equal(idx.getByCode('6221000100011')?.id, 'p1');
  assert.equal(idx.getByCode('sug-1')?.id, 'p1');
  assert.equal(idx.getByCode('6221000199999')?.id, 'p1');
  assert.equal(idx.getByCode('999999'), null);

  // Variable-weight scale barcode: prefix 20 + PLU 00123 + weight 01500 (1.5 kg) + check digit 0
  const scaled = idx.scanWithMeta('2000123015000');
  assert.equal(scaled?.product?.id, 'p2');
  assert.ok(scaled?.scale);

  // Exact barcode hit ranks first in search
  const sRes = idx.search('6221000100011');
  assert.equal(sRes[0]?.id, 'p1');

  // Dynamic mutation requires bumpVersion() to refresh index
  data.products[0].barcode = '6221000222222';
  idx.bumpVersion();
  assert.equal(idx.getByCode('6221000100011'), null);
  assert.equal(idx.getByCode('6221000222222')?.id, 'p1');
  assert.equal(idx.stats().activeProducts, 2);
});

test('Command Center E2E: onboarding, 5 autonomous engines, period close lock (423), CSV BOM, and integrity auditor', async () => {
  const dir = tmpDir();
  const { app, base, hdr } = await setupShop(dir, 'json');
  try {
    // 1. Onboarding GET + 3-step Apply with template & branches
    const obGet = await (await fetch(`${base}/api/command/onboarding`, { headers: { cookie: hdr.cookie } })).json();
    assert.ok(Array.isArray(obGet.templates) && obGet.templates.length === 4);

    const obApply = await fetch(`${base}/api/command/onboarding/apply`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({
        templateId: 'supermarket',
        businessName: 'هايبر النور الذكي',
        taxId: '123456789',
        taxRate: 14,
        branches: ['فرع المعادي', 'فرع التجمع'],
        loadDemo: false,
      }),
    });
    assert.equal(obApply.status, 200);
    const obJson = await obApply.json();
    assert.equal(obJson.onboarding.completed, true);
    assert.equal(app.data.warehouses.length, 2);
    const [wh1, wh2] = app.data.warehouses;

    // 2. Seed products & branch stocks + customer
    const p1 = (await (await fetch(`${base}/api/products`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ name: 'زيت عباد الشمس', sku: 'OIL-01', barcode: '622300100001', price: 100, cost: 70, stock: 50 }),
    })).json()).product;
    const p2 = (await (await fetch(`${base}/api/products`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ name: 'منتج راكد قديم', sku: 'OLD-01', price: 80, cost: 50, stock: 10 }),
    })).json()).product;
    assert.ok(p1?.id && p2?.id);

    // Backdate dead-stock product createdAt so Smart CFO detects it as >45 days idle
    const prod1Ref = app.data.products.find((x) => x.id === p1.id);
    const prod2Ref = app.data.products.find((x) => x.id === p2.id);
    prod1Ref.warehouseStocks = { [wh1.id]: 40, [wh2.id]: 1 };
    prod2Ref.createdAt = new Date(Date.now() - 60 * 864e5).toISOString();

    const cust = (await (await fetch(`${base}/api/books/parties`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ name: 'أحمد محمود', type: 'customer', phone: '01099998888' }),
    })).json()).party;

    // Record sales at wh2 to trigger branch rebalance suggestion + an older sale for winback atRisk
    for (let i = 0; i < 4; i++) {
      const s = await fetch(`${base}/api/sales`, {
        method: 'POST',
        headers: hdr,
        body: JSON.stringify({
          warehouseId: wh2.id,
          items: [{ productId: p1.id, qty: 2, price: 100 }],
          method: 'cash',
          paid: 250,
          partyId: cust.id,
        }),
      });
      assert.equal(s.status, 200);
    }

    // Add one expense via canonical /api/books/expenses
    const expMeta = await (await fetch(`${base}/api/books/expenses`, { headers: { cookie: hdr.cookie } })).json();
    const expCat = expMeta.categories[0]?.code;
    assert.ok(expCat, 'Expense categories must exist');
    const expRes = await fetch(`${base}/api/books/expenses`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ category: expCat, amount: 200, method: 'cash', note: 'إيجار يومي' }),
    });
    assert.equal(expRes.status, 201);

    // 3. Smart CFO Engine
    const cfo = await (await fetch(`${base}/api/command/cfo`, { headers: { cookie: hdr.cookie } })).json();
    assert.ok(cfo.kpis.revenue30 > 0);
    assert.ok(cfo.deadStock.some((x) => x.productId === p2.id), 'Dead stock (>45 days) must be flagged');
    assert.equal(cfo.deadCapital, 500);

    // 4. Branch Rebalance Hub + Transfer
    const br = await (await fetch(`${base}/api/command/branches`, { headers: { cookie: hdr.cookie } })).json();
    assert.equal(br.branchCount, 2);
    assert.ok(br.suggestions.some((x) => x.productId === p1.id && x.fromId === wh1.id && x.toId === wh2.id));

    const trRes = await fetch(`${base}/api/command/branches/transfer`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ productId: p1.id, fromId: wh1.id, toId: wh2.id, qty: 5 }),
    });
    assert.equal(trRes.status, 201);
    assert.equal(prod1Ref.warehouseStocks[wh1.id], 35);
    assert.equal(prod1Ref.warehouseStocks[wh2.id], 6);

    // 5. Win-Back Engine + Campaign Coupon
    const wb = await (await fetch(`${base}/api/command/winback`, { headers: { cookie: hdr.cookie } })).json();
    assert.ok(wb.segments.vip.count >= 1);
    const campRes = await fetch(`${base}/api/command/winback/campaign`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ segment: 'vip', discountPct: 12, validDays: 10, name: 'حملة كبار العملاء' }),
    });
    assert.equal(campRes.status, 201);
    const campJson = await campRes.json();
    assert.ok(campJson.coupon.code.startsWith('WB-'));
    assert.equal(campJson.coupon.value, 12);

    // 6. Accountant Pack JSON + UTF-8 BOM CSV
    const curMonth = dayIn('Africa/Cairo', new Date().toISOString()).slice(0, 7);
    const pack = await (await fetch(`${base}/api/command/accountant?month=${curMonth}`, { headers: { cookie: hdr.cookie } })).json();
    assert.equal(pack.month, curMonth);
    assert.equal(pack.summary.invoiceCount, 4);
    assert.equal(pack.summary.expenses, 200);

    const csvRes = await fetch(`${base}/api/command/accountant?month=${curMonth}&export=csv`, { headers: { cookie: hdr.cookie } });
    assert.equal(csvRes.status, 200);
    const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
    assert.deepEqual([...csvBytes.slice(0, 3)], [0xef, 0xbb, 0xbf], 'Accountant CSV must start with UTF-8 BOM');

    // 7. Period Close Lock (423 on POST /api/sales & POST /api/expenses) -> Unlock restores access
    const lockRes = await fetch(`${base}/api/command/accountant/lock`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ month: curMonth, note: 'إقفال المراجعة الشهرية' }),
    });
    assert.equal(lockRes.status, 200);

    const lockedSale = await fetch(`${base}/api/sales`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ items: [{ productId: p1.id, qty: 1 }], method: 'cash', paid: 150 }),
    });
    assert.equal(lockedSale.status, 423);
    const lockedSaleJson = await lockedSale.json();
    assert.equal(lockedSaleJson.code, 'period_locked');

    const lockedExp = await fetch(`${base}/api/books/expenses`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ category: expCat, amount: 50, method: 'cash' }),
    });
    assert.equal(lockedExp.status, 423);

    const unlockRes = await fetch(`${base}/api/command/accountant/unlock`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ month: curMonth, reason: 'تسوية معتمدة' }),
    });
    assert.equal(unlockRes.status, 200);

    const afterUnlockSale = await fetch(`${base}/api/sales`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ items: [{ productId: p1.id, qty: 1 }], method: 'cash', paid: 150 }),
    });
    assert.equal(afterUnlockSale.status, 200);

    // 8. Fraud Radar
    const radar = await (await fetch(`${base}/api/command/radar`, { headers: { cookie: hdr.cookie } })).json();
    assert.equal(radar.auditChainOk, true);
    assert.ok(radar.securityScore >= 0 && radar.securityScore <= 100);

    // 9. Zero-Error Integrity Auditor (100% healthy, then detects tampering)
    const intOk = await (await fetch(`${base}/api/command/integrity`, { headers: { cookie: hdr.cookie } })).json();
    assert.equal(intOk.ok, true, `Integrity findings: ${JSON.stringify(intOk.findings)}`);
    assert.equal(intOk.healthScore, 100);

    // Tamper one sale total to prove auditor catches piaster mismatch
    const origTotal = app.data.sales[0].total;
    app.data.sales[0].total = origTotal + 1;
    const intBad = await (await fetch(`${base}/api/command/integrity`, { headers: { cookie: hdr.cookie } })).json();
    assert.equal(intBad.ok, false);
    assert.ok(intBad.checks.find((c) => c.key === 'sales_math')?.errors >= 1);
    app.data.sales[0].total = origTotal;
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('High-Load Stress & Exact Piaster Benchmark: 60 sales + concurrent CFO/catalog reads persist intact in SQLite', async () => {
  const dir = tmpDir();
  const { app, base, hdr } = await setupShop(dir, 'sqlite');
  try {
    // Configure tax-excluded 14% for strict fractional piaster math testing
    await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: hdr,
      body: JSON.stringify({ taxRate: 14, taxIncluded: false }),
    });

    // Seed 20 products
    const prods = [];
    for (let i = 0; i < 20; i++) {
      const r = await (await fetch(`${base}/api/products`, {
        method: 'POST',
        headers: hdr,
        body: JSON.stringify({
          name: `صنف اختبار ${i + 1}`,
          sku: `STR-${String(i + 1).padStart(3, '0')}`,
          barcode: `622999000${String(i + 1).padStart(3, '0')}`,
          price: 19.95 + i * 0.35,
          cost: 12.5,
          stock: 1000,
        }),
      })).json();
      prods.push(r.product);
    }

    const N = 60;
    const latencies = [];
    let expectedTotalMinor = 0;

    // Run 60 sales in batches of 6 concurrent requests alongside cached CFO & catalog scan reads
    for (let b = 0; b < N; b += 6) {
      const batch = [];
      for (let j = 0; j < 6; j++) {
        const idx = b + j;
        const p = prods[idx % prods.length];
        const qty = (idx % 3) + 1;
        batch.push((async () => {
          const t0 = performance.now();
          const res = await fetch(`${base}/api/sales`, {
            method: 'POST',
            headers: hdr,
            body: JSON.stringify({ items: [{ productId: p.id, qty }], method: 'cash', paid: 500 }),
          });
          latencies.push(performance.now() - t0);
          assert.equal(res.status, 200);
          const json = await res.json();
          expectedTotalMinor += toMinor(json.sale.total);
        })());
      }
      // Concurrent read pressure (O(1) barcode lookup + cached CFO)
      batch.push(fetch(`${base}/api/products?q=622999000005`, { headers: { cookie: hdr.cookie } }).then((r) => assert.equal(r.status, 200)));
      batch.push(fetch(`${base}/api/command/cfo`, { headers: { cookie: hdr.cookie } }).then((r) => assert.equal(r.status, 200)));
      await Promise.all(batch);
    }

    latencies.sort((a, b) => a - b);
    const p95 = latencies[Math.floor(latencies.length * 0.95)];
    assert.ok(p95 < 1000, `Expected fast p95 latency (<1000ms), got ${p95.toFixed(1)}ms`);

    const integrity = await (await fetch(`${base}/api/command/integrity`, { headers: { cookie: hdr.cookie } })).json();
    assert.equal(integrity.ok, true);
    assert.equal(integrity.healthScore, 100);
    assert.equal(app.data.sales.length, N);

    const actualTotalMinor = app.data.sales.reduce((a, s) => a + toMinor(s.total), 0);
    assert.equal(actualTotalMinor, expectedTotalMinor, `Zero piaster drift expected: ${fromMinor(actualTotalMinor)} vs ${fromMinor(expectedTotalMinor)}`);

    // Stop & restart against same SQLite DB to verify zero lost saves
    await app.stop();
    const restarted = createApp({ dataDir: dir, env: { ...process.env, NODE_ENV: 'test', DUKKAN_STORAGE: 'sqlite' } });
    try {
      assert.equal(restarted.data.sales.length, N, 'All 60 sales must survive SQLite restart');
      const persistedMinor = restarted.data.sales.reduce((a, s) => a + toMinor(s.total), 0);
      assert.equal(persistedMinor, expectedTotalMinor, 'Exact piaster sum must survive SQLite restart');
    } finally {
      await restarted.stop();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
