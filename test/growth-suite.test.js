import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { todayIn } from '../src/day.js';

let app, base, dir, owner, cashier;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-growth-suite-'));
  app = createApp({ dataDir: dir, env: { TRUST_PROXY: 'false' } });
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

// Minimal valid 1x1 transparent PNG (68 bytes)
const VALID_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('setup owner and cashier for growth suite tests', async () => {
  const setup = await call('/api/setup', {
    method: 'POST',
    body: { businessName: 'دكان النمو', password: 'Strong-Password-2026', currency: 'جنيه', taxRate: 0 },
  });
  assert.equal(setup.status, 200);
  owner = jarOf(setup);

  const userRes = await call('/api/users', {
    method: 'POST',
    jar: owner,
    body: { name: 'كاشير التوصيل', role: 'cashier', pin: '4455' },
  });
  assert.equal(userRes.status, 201);
  cashier = jarOf(await call('/api/login', { method: 'POST', body: { username: 'كاشير التوصيل', password: '4455' } }));
});

test('media upload validates MIME/magic bytes, serves with nosniff, and blocks traversal', async () => {
  // Cashier without products permission is forbidden
  const denied = await call('/api/media/upload', { method: 'POST', jar: cashier, body: { dataUrl: VALID_PNG_DATA_URL } });
  assert.equal(denied.status, 403);

  // Reject unsupported MIME
  const badMime = await call('/api/media/upload', { method: 'POST', jar: owner, body: { dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' } });
  assert.equal(badMime.status, 400);

  // Reject fake PNG with wrong magic bytes
  const fakeMagic = await call('/api/media/upload', { method: 'POST', jar: owner, body: { dataUrl: 'data:image/png;base64,AAAAAAAAAAAAAAAAAAAA' } });
  assert.equal(fakeMagic.status, 400);

  // Valid PNG succeeds and serves safely
  const ok = await call('/api/media/upload', { method: 'POST', jar: owner, body: { dataUrl: VALID_PNG_DATA_URL } });
  assert.equal(ok.status, 201);
  assert.match(ok.body.url, /^\/api\/media\/[a-f0-9-]+\.png$/);

  const fetched = await fetch(base + ok.body.url);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.headers.get('content-type'), 'image/png');
  assert.equal(fetched.headers.get('x-content-type-options'), 'nosniff');

  // Path traversal blocked
  const trav = await fetch(base + '/api/media/..%2Fpackage.json');
  assert.equal(trav.status, 404);
});

test('QR SVG endpoint returns clean inline image/svg+xml', async () => {
  const res = await fetch(base + '/api/public/qr.svg?data=' + encodeURIComponent('https://example.com/store') + '&size=200&color=%23059669');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /image\/svg\+xml/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  const svg = await res.text();
  assert.ok(svg.includes('<svg') && svg.includes('</svg>'));
});

test('receipt template designer persists and reflects in public digital receipt', async () => {
  const upd = await call('/api/receipt-template', {
    method: 'PUT',
    jar: owner,
    body: {
      brandColor: '#047857',
      template: {
        printerMode: '58',
        headerNote: 'أهلًا بك في دكان النمو',
        returnPolicy: 'الاسترجاع خلال 7 أيام بالفاتورة',
        paymentHint: 'إنستاباي: dukkan@instapay',
        showLogo: true,
        showTax: false,
        showBarcode: true,
        showQr: true,
        showWhatsapp: true,
      },
    },
  });
  assert.equal(upd.status, 200);
  assert.equal(upd.body.template.printerMode, '58');
  assert.equal(upd.body.brandColor, '#047857');

  const prRes = await call('/api/products', {
    method: 'POST',
    jar: owner,
    body: { sku: 'GROWTH-1', name: 'عسل طبيعي', price: 200, cost: 120, stock: 20, public: true },
  });
  assert.equal(prRes.status, 200);

  const saleRes = await call('/api/sales', {
    method: 'POST',
    jar: owner,
    body: { items: [{ productId: prRes.body.product.id, qty: 1 }], method: 'cash', paid: 200 },
  });
  assert.equal(saleRes.status, 200);
  const receiptToken = saleRes.body.sale.receiptToken;
  assert.ok(receiptToken);

  const pubRec = await call(`/api/public/receipt?t=${encodeURIComponent(receiptToken)}`);
  assert.equal(pubRec.status, 200);
  assert.equal(pubRec.body.receiptTemplate.printerMode, '58');
  assert.equal(pubRec.body.receiptTemplate.returnPolicy, 'الاسترجاع خلال 7 أيام بالفاتورة');
  assert.equal(pubRec.body.receiptTemplate.paymentHint, 'إنستاباي: dukkan@instapay');
});

test('split payments enforce exact piaster sum, customer AR slice, and shift cash accuracy', async () => {
  const prRes = await call('/api/products', {
    method: 'POST',
    jar: owner,
    body: { sku: 'GROWTH-2', name: 'زيت زيتون', price: 300, cost: 200, stock: 15, public: true },
  });
  const productId = prRes.body.product.id;

  const partyRes = await call('/api/parties', {
    method: 'POST',
    jar: owner,
    body: { type: 'customer', name: 'محمود سعيد', phone: '01012345678', creditLimit: 500 },
  });
  assert.equal(partyRes.status, 201);
  const partyId = partyRes.body.party.id;

  // Open shift with 100 EGP opening float
  const openShift = await call('/api/shifts/open', { method: 'POST', jar: cashier, body: { openingCash: 100 } });
  assert.equal(openShift.status, 201);

  // Reject unbalanced split (299.99 != 300.00)
  const badSum = await call('/api/sales', {
    method: 'POST',
    jar: cashier,
    body: {
      items: [{ productId, qty: 1 }],
      payments: [
        { method: 'cash', amount: 100 },
        { method: 'instapay', amount: 199.99 },
      ],
    },
  });
  assert.equal(badSum.status, 400);

  // Reject credit slice without customer
  const noParty = await call('/api/sales', {
    method: 'POST',
    jar: cashier,
    body: {
      items: [{ productId, qty: 1 }],
      payments: [
        { method: 'cash', amount: 100 },
        { method: 'credit', amount: 200 },
      ],
    },
  });
  assert.equal(noParty.status, 400);

  // Balanced split: 100 cash + 120 instapay + 80 credit
  const splitSale = await call('/api/sales', {
    method: 'POST',
    jar: cashier,
    body: {
      items: [{ productId, qty: 1 }],
      partyId,
      payments: [
        { method: 'cash', amount: 100 },
        { method: 'instapay', amount: 120, reference: 'IP-9988' },
        { method: 'credit', amount: 80 },
      ],
    },
  });
  assert.equal(splitSale.status, 200);
  assert.equal(splitSale.body.sale.method, 'mixed');
  assert.equal(splitSale.body.sale.creditAmount, 80);
  assert.equal(splitSale.body.sale.payments.length, 3);

  // Customer balance increases by ONLY the 80 EGP credit slice
  const parties = await call('/api/parties?type=customer', { jar: owner });
  const updatedParty = parties.body.parties.find((p) => p.id === partyId);
  assert.equal(updatedParty.balance, 80);

  // Shift expectedCash counts ONLY openingCash (100) + cash slice (100) = 200
  const curShift = await call('/api/shifts/current', { jar: cashier });
  assert.equal(curShift.status, 200);
  assert.equal(curShift.body.shift.expectedCash, 200);

  // Closing the shift reports exact expectedCash & zero variance
  const closeShift = await call('/api/shifts/close', { method: 'POST', jar: cashier, body: { closingCash: 200 } });
  assert.equal(closeShift.status, 200);
  assert.equal(closeShift.body.shift.expectedCash, 200);
  assert.equal(closeShift.body.shift.variance, 0);

  // Verify /api/sales reports exact cash slice (100) for the split sale (plus earlier 200 cash sale = 300 total cash)
  const salesRes = await call('/api/sales', { jar: owner });
  assert.equal(salesRes.status, 200);
  const splitRec = salesRes.body.sales.find((s) => s.id === splitSale.body.sale.id);
  assert.ok(splitRec);
  assert.equal(splitRec.method, 'mixed');
  assert.equal(splitRec.payments.find((p) => p.method === 'instapay').amount, 120);
  assert.equal(splitRec.payments.find((p) => p.method === 'credit').amount, 80);
  assert.equal(splitRec.payments.find((p) => p.method === 'cash').amount, 100);
});

test('delivery zones compute server-side shipping fees and dispatch tracks courier COD custody', async () => {
  const prRes = await call('/api/products', {
    method: 'POST',
    jar: owner,
    body: { sku: 'GROWTH-3', name: 'قهوة عربية', price: 250, cost: 150, stock: 30, public: true },
  });
  const productId = prRes.body.product.id;

  const zoneRes = await call('/api/delivery/zones', {
    method: 'POST',
    jar: owner,
    body: { name: 'مدينة نصر', fee: 30, etaMinutes: 35, freeOver: 500 },
  });
  assert.equal(zoneRes.status, 201);
  const zoneId = zoneRes.body.zone.id;

  const courierRes = await call('/api/delivery/couriers', {
    method: 'POST',
    jar: owner,
    body: { name: 'كريم الطيار', phone: '01199887766', vehicle: 'موتوسيكل' },
  });
  assert.equal(courierRes.status, 201);
  const courierId = courierRes.body.courier.id;

  // Storefront order below freeOver (250 < 500) with tampered deliveryFee: 0 -> server MUST charge 30
  const ord1 = await call('/api/public/order', {
    method: 'POST',
    body: {
      customerName: 'سارة علي',
      phone: '01200001111',
      address: 'شارع الطيران',
      zoneId,
      deliveryFee: 0,
      paymentMethod: 'cod',
      items: [{ productId, qty: 1 }],
    },
  });
  assert.equal(ord1.status, 201);
  assert.equal(ord1.body.deliveryFee, 30);
  assert.equal(ord1.body.total, 280);
  assert.equal(ord1.body.etaMinutes, 35);

  // Storefront order meeting freeOver (500 >= 500), prepaid via instapay -> deliveryFee 0
  const ord2 = await call('/api/public/order', {
    method: 'POST',
    body: {
      customerName: 'أحمد حسن',
      phone: '01200002222',
      address: 'عباس العقاد',
      zoneId,
      paymentMethod: 'instapay',
      paymentRef: 'INSTA-551',
      items: [{ productId, qty: 2 }],
    },
  });
  assert.equal(ord2.status, 201);
  assert.equal(ord2.body.deliveryFee, 0);
  assert.equal(ord2.body.total, 500);
  assert.equal(ord2.body.paymentMethod, 'instapay');

  // Lookup order IDs from authed /api/orders
  const listRes = await call('/api/orders', { jar: owner });
  assert.equal(listRes.status, 200);
  const o1 = listRes.body.orders.find((x) => x.no === ord1.body.orderNo);
  const o2 = listRes.body.orders.find((x) => x.no === ord2.body.orderNo);
  assert.ok(o1 && o2);

  // Assign both orders to the courier as 'out'
  const st1 = await call(`/api/orders/${o1.id}/status`, { method: 'POST', jar: owner, body: { status: 'out', courierId } });
  const st2 = await call(`/api/orders/${o2.id}/status`, { method: 'POST', jar: owner, body: { status: 'out', courierId } });
  assert.equal(st1.status, 200);
  assert.equal(st2.status, 200);

  // Dispatch board counts COD expected = 280 ONLY (prepaid instapay 500 excluded from cash custody)
  const board = await call('/api/delivery/dispatch', { jar: owner });
  assert.equal(board.status, 200);
  const slot = board.body.board.find((c) => c.id === courierId);
  assert.ok(slot);
  assert.equal(slot.outOrders.length, 2);
  assert.equal(slot.codExpected, 280);
  assert.equal(slot.prepaidCount, 1);
});

test('expiry alerts classify risk buckets and smart clearance updates POS & storefront prices', async () => {
  const prRes = await call('/api/products', {
    method: 'POST',
    jar: owner,
    body: { sku: 'GROWTH-4', name: 'لبن مبستر', price: 40, cost: 25, stock: 20, public: true },
  });
  const productId = prRes.body.product.id;

  const isoPlusDays = (d) => todayIn('Africa/Cairo', d);
  const bExpired = await call('/api/batches', { method: 'POST', jar: owner, body: { productId, batchNo: 'B-EXP', expiryDate: isoPlusDays(-3), qty: 4 } });
  const bSoon = await call('/api/batches', { method: 'POST', jar: owner, body: { productId, batchNo: 'B-SOON', expiryDate: isoPlusDays(5), qty: 6 } });
  assert.equal(bExpired.status, 201);
  assert.equal(bSoon.status, 201);

  const alerts = await call('/api/expiry/alerts?days=60', { jar: owner });
  assert.equal(alerts.status, 200);
  assert.ok(alerts.body.summary.expiredCount >= 1);
  assert.ok(alerts.body.summary.d7Count >= 1);
  assert.equal(alerts.body.items.find((x) => x.batchNo === 'B-EXP').bucket, 'expired');
  assert.equal(alerts.body.items.find((x) => x.batchNo === 'B-EXP').valueAtCost, 100);
  assert.equal(alerts.body.items.find((x) => x.batchNo === 'B-SOON').bucket, 'd7');
  assert.equal(alerts.body.items.find((x) => x.batchNo === 'B-SOON').valueAtCost, 150);

  // Enable 25% clearance discount (40 -> 30)
  const clrOn = await call('/api/expiry/clearance', {
    method: 'POST',
    jar: owner,
    body: { productId, active: true, percent: 25, note: 'تصفية قبل انتهاء الصلاحية' },
  });
  assert.equal(clrOn.status, 200);
  assert.equal(clrOn.body.product.price, 30);
  assert.equal(clrOn.body.product.originalPrice, 40);

  // Public catalog reflects clearance price
  const cat = await call('/api/public/catalog');
  assert.equal(cat.status, 200);
  const catItem = cat.body.products.find((x) => x.id === productId);
  assert.equal(catItem.price, 30);
  assert.equal(catItem.originalPrice, 40);
  assert.equal(catItem.clearancePercent, 25);

  // POS quote reflects clearance price
  const quote = await call('/api/quote', { method: 'POST', jar: owner, body: { items: [{ productId, qty: 2 }] } });
  assert.equal(quote.status, 200);
  assert.equal(quote.body.total, 60);

  // Poster data includes clearance product
  const poster = await call('/api/offers/poster-data', { jar: owner });
  assert.equal(poster.status, 200);
  assert.ok(poster.body.clearanceProducts.some((x) => x.id === productId));

  // Clear clearance discount -> price returns to 40
  const clrOff = await call('/api/expiry/clearance', {
    method: 'POST',
    jar: owner,
    body: { productId, active: false },
  });
  assert.equal(clrOff.status, 200);
  assert.equal(clrOff.body.product.price, 40);
  assert.equal(clrOff.body.product.clearanceActive, false);
});
