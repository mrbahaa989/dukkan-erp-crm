import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

let app, base, dir, owner, staff;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-comm-'));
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

test('commerce setup, demo profiles, and role access', async () => {
  const setup = await call('/api/setup', {
    method: 'POST',
    body: { businessName: 'سوبر ماركت البركة', password: 'Strong-Owner-Password-2026', demoProfile: 'supermarket' },
  });
  assert.equal(setup.status, 200);
  owner = jarOf(setup);
  assert.ok(app.data.products.length > 0, 'demo profile seeded products');

  // Create cashier employee
  const u = await call('/api/users', { method: 'POST', jar: owner, body: { name: 'سارة', role: 'cashier', pin: '4455' } });
  assert.equal(u.status, 201);
  staff = jarOf(await call('/api/login', { method: 'POST', body: { username: 'سارة', password: '4455' } }));

  // Owner can switch demo profile (and takes a backup first)
  const sw = await call('/api/demo/load', { method: 'POST', jar: owner, body: { profile: 'spice_shop' } });
  assert.equal(sw.status, 200);
  assert.equal(app.data.settings.businessType, 'spice_shop');
  // Cashier cannot load demo profiles
  assert.equal((await call('/api/demo/load', { method: 'POST', jar: staff, body: { profile: 'restaurant' } })).status, 403);
});

test('coupons, bundles, POS stock deduction, refund restoration, and digital receipt ratings', async () => {
  // Add 2 clean products for deterministic math
  const p1 = (await call('/api/products', { method: 'POST', jar: owner, body: { sku: 'COMMER-1', name: 'بن عربي', price: 100, cost: 60, stock: 20, minStock: 2 } })).body.product;
  const p2 = (await call('/api/products', { method: 'POST', jar: owner, body: { sku: 'COMMER-2', name: 'حبهان', price: 80, cost: 40, stock: 10, minStock: 2 } })).body.product;

  // Coupon: 10% off min 100, maxUses 2
  const cp = await call('/api/coupons', { method: 'POST', jar: owner, body: { code: 'SAVE10', title: 'خصم 10%', type: 'percent', value: 10, minOrder: 100, maxUses: 2 } });
  assert.equal(cp.status, 201);
  // Staff cannot create coupons
  assert.equal((await call('/api/coupons', { method: 'POST', jar: staff, body: { code: 'HACK', type: 'fixed', value: 50 } })).status, 403);

  // Public coupon validation
  assert.equal((await call('/api/public/coupon', { method: 'POST', body: { code: 'SAVE10', subtotal: 50 } })).status, 400);
  const okCp = await call('/api/public/coupon', { method: 'POST', body: { code: 'save10', subtotal: 200 } });
  assert.equal(okCp.status, 200);
  assert.equal(okCp.body.discount, 20);

  // Bundle: 1x p1 + 2x p2 (regular 260) sold for 200 (saving 60)
  const bd = await call('/api/bundles', {
    method: 'POST',
    jar: owner,
    body: { name: 'باقة الضيافة', price: 200, items: [{ productId: p1.id, qty: 1 }, { productId: p2.id, qty: 2 }] },
  });
  assert.equal(bd.status, 201);
  const pubBundles = await call('/api/public/bundles');
  const foundBd = pubBundles.body.bundles.find((x) => x.id === bd.body.bundle.id);
  assert.equal(foundBd.regularTotal, 260);
  assert.equal(foundBd.saving, 60);

  // Sell 1 bundle with coupon SAVE10 -> subtotal 200, discount 20, total 180
  const saleRes = await call('/api/sales', {
    method: 'POST',
    jar: staff,
    body: { items: [{ bundleId: bd.body.bundle.id, qty: 1 }], couponCode: 'SAVE10', method: 'cash', paid: 200 },
  });
  assert.equal(saleRes.status, 200);
  assert.equal(saleRes.body.sale.total, 180);
  assert.ok(saleRes.body.receiptUrl.startsWith('/receipt?t='));
  assert.equal(app.data.products.find((x) => x.id === p1.id).stock, 19);
  assert.equal(app.data.products.find((x) => x.id === p2.id).stock, 8);
  assert.equal(app.data.coupons.find((x) => x.code === 'SAVE10').usedCount, 1);

  // Public digital receipt lookup & 1-5 star rating
  const token = saleRes.body.sale.receiptToken;
  const rc = await call('/api/public/receipt?t=' + encodeURIComponent(token));
  assert.equal(rc.status, 200);
  assert.equal(rc.body.receipt.total, 180);
  assert.equal(rc.body.receipt.couponCode, 'SAVE10');

  const bcBad = await call('/api/public/receipt/barcode.svg?t=invalid-token');
  assert.equal(bcBad.status, 404);
  const bcOk = await call('/api/public/receipt/barcode.svg?t=' + encodeURIComponent(token));
  assert.equal(bcOk.status, 200);
  assert.match(bcOk.headers.get('content-type') || '', /image\/svg\+xml/);
  assert.match(String(bcOk.body), /<svg/);

  const beforeRatings = (await call('/api/ratings', { jar: owner })).body.count;
  assert.equal((await call('/api/public/receipt/rate', { method: 'POST', body: { token, stars: 9 } })).status, 400);
  const rated = await call('/api/public/receipt/rate', { method: 'POST', body: { token, stars: 5, comment: 'خدمة ممتازة' } });
  assert.equal(rated.status, 200);
  const rStats = await call('/api/ratings', { jar: owner });
  assert.equal(rStats.body.count, beforeRatings + 1);
  assert.ok(rStats.body.recent.some((x) => x.comment === 'خدمة ممتازة' && x.stars === 5));

  // Refund restores component stock (p1: 19->20, p2: 8->10)
  const ref = await call(`/api/sales/${saleRes.body.sale.no}/refund`, { method: 'POST', jar: owner, body: { reason: 'اختبار مرتجع معتمد' } });
  assert.equal(ref.status, 200);
  assert.equal(app.data.products.find((x) => x.id === p1.id).stock, 20);
  assert.equal(app.data.products.find((x) => x.id === p2.id).stock, 10);
});

test('storefront direct order, live tracking, purchase orders, supplier comparison, loyalty, campaigns, leads, command search', async () => {
  await call('/api/settings', { method: 'PUT', jar: owner, body: { settings: { deliveryFee: 25, storefrontEnabled: true } } });
  const pr = (await call('/api/products', { method: 'POST', jar: owner, body: { sku: 'COMMER-3', name: 'كمون مطحون', price: 120, cost: 70, stock: 5, minStock: 2 } })).body.product;

  // Storefront direct order
  const ord = await call('/api/public/order', {
    method: 'POST',
    body: { customerName: 'منى سعيد', phone: '01099887766', address: 'المعادي', couponCode: 'SAVE10', items: [{ productId: pr.id, qty: 2 }] },
  });
  assert.equal(ord.status, 201);
  assert.equal(ord.body.discount, 24);
  assert.equal(ord.body.total, 241); // 240 - 24 + 25

  // Tracking requires valid token
  assert.equal((await call('/api/public/track?code=' + ord.body.trackingCode)).status, 400);
  assert.equal((await call('/api/public/track?code=' + ord.body.trackingCode + '&t=bad')).status, 404);
  const tr = await call(`/api/public/track?code=${encodeURIComponent(ord.body.trackingCode)}&t=${encodeURIComponent(ord.body.trackingToken)}`);
  assert.equal(tr.status, 200);
  assert.equal(tr.body.order.total, 241);
  assert.equal(tr.body.order.status, 'new');

  // Purchase orders & supplier price comparison matrix
  const po1 = await call('/api/po', { method: 'POST', jar: owner, body: { supplierName: 'مورد النيل', items: [{ productId: pr.id, qty: 10, unitCost: 68 }] } });
  const po2 = await call('/api/po', { method: 'POST', jar: owner, body: { supplierName: 'مورد الدلتا', items: [{ productId: pr.id, qty: 10, unitCost: 60 }] } });
  assert.equal(po1.status, 201);
  assert.equal(po2.status, 201);
  await call(`/api/po/${po1.body.order.id}/receive`, { method: 'POST', jar: owner, body: {} });
  await call(`/api/po/${po2.body.order.id}/receive`, { method: 'POST', jar: owner, body: {} });
  assert.equal(app.data.products.find((x) => x.id === pr.id).stock, 25);

  const poList = await call('/api/po', { jar: owner });
  const compRow = poList.body.comparison.find((c) => c.productId === pr.id);
  assert.equal(compRow.bestSupplier, 'مورد الدلتا');
  assert.equal(compRow.bestCost, 60);
  assert.equal(compRow.savingPerUnit, 8);

  // Loyalty card & WhatsApp campaigns
  const cust = (await call('/api/parties', { method: 'POST', jar: owner, body: { type: 'customer', name: 'خالد فؤاد', phone: '01012345678' } })).body.party;
  const lc = await call(`/api/loyalty/card/${cust.id}`, { jar: owner });
  assert.equal(lc.status, 200);
  assert.equal(lc.body.card.name, 'خالد فؤاد');
  assert.ok(Array.isArray(lc.body.card.history));

  const prev = await call('/api/campaigns/preview', { method: 'POST', jar: owner, body: { segment: 'all', couponCode: 'SAVE10', template: 'أهلًا {الاسم} كودك {الكوبون}' } });
  assert.equal(prev.status, 200);
  assert.ok(prev.body.recipients.some((r) => r.message.includes('خالد فؤاد') && r.message.includes('SAVE10')));

  const camp = await call('/api/campaigns', { method: 'POST', jar: owner, body: { title: 'حملة ترحيب', segment: 'all', couponCode: 'SAVE10', template: 'مرحبًا {الاسم}' } });
  assert.equal(camp.status, 201);
  const mk = await call(`/api/campaigns/${camp.body.campaign.id}/mark`, { method: 'POST', jar: owner, body: { partyId: cust.id } });
  assert.equal(mk.status, 200);
  assert.equal(mk.body.campaign.recipients.find((r) => r.partyId === cust.id).sent, true);

  // Landing lead capture & inbox
  assert.equal((await call('/api/public/lead', { method: 'POST', body: { name: 'عميل', phone: '123' } })).status, 400);
  const ld = await call('/api/public/lead', { method: 'POST', body: { name: 'طارق حسين', phone: '01122334455', businessType: 'restaurant', plan: 'complete', note: 'فرعين' } });
  assert.equal(ld.status, 201);
  assert.equal((await call('/api/leads', { jar: staff })).status, 403);
  const leads = await call('/api/leads', { jar: owner });
  assert.ok(leads.body.leads.some((x) => x.id === ld.body.leadId && x.status === 'new'));
  const patch = await call(`/api/leads/${ld.body.leadId}`, { method: 'PATCH', jar: owner, body: { status: 'contacted' } });
  assert.equal(patch.body.lead.status, 'contacted');

  // Global command palette search honors roles
  const ownerCmd = await call('/api/command-search?q=كمون', { jar: owner });
  assert.equal(ownerCmd.status, 200);
  assert.ok(ownerCmd.body.products.some((x) => x.id === pr.id));
  const staffCmd = await call('/api/command-search?q=SAVE10', { jar: staff });
  assert.equal(staffCmd.body.coupons.length, 0);
  assert.equal(staffCmd.body.suppliers.length, 0);

  // Cloud export summary payload
  const cloud = await call('/api/cloud/export-summary', { jar: owner });
  assert.equal(cloud.status, 200);
  assert.ok(cloud.body.snapshot.productsCount > 0);
  assert.ok(Array.isArray(cloud.body.products));
});
