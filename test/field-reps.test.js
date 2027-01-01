import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../src/app.js';
import { setProductUnits } from '../src/units-batches.js';
import { getWarehouseStock } from '../src/warehouses.js';
import { acceptSyncBatch } from '../src/sync-protocol.js';
import { todayIn } from '../src/day.js';

async function makeTempApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-reps-'));
  const app = createApp({ dataDir: dir, setupToken: '' });
  const port = await app.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const req = async (p, { method = 'GET', body, cookie = '' } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, setCookie: res.headers.get('set-cookie') || '' };
  };
  const cleanup = async () => {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { app, req, cleanup };
}

function cookiePair(setCookie) {
  return String(setCookie || '').split(';')[0] || '';
}

test('Field Sales Reps end-to-end: custody, units, isolation, discount cap, soft credit warning, returns, expenses, commission, settlement, ESC/POS, and offline sync', async () => {
  const { app, req, cleanup } = await makeTempApp();
  try {
    // 1. Setup owner
    const setup = await req('/api/setup', {
      method: 'POST',
      body: { businessName: 'شركة التوزيع', password: 'ownerpassword123', lang: 'ar' },
    });
    assert.equal(setup.status, 200);
    const ownerCookie = cookiePair(setup.setCookie);

    // 2. Create product with carton unit (1 carton = 12 pcs, price 110) and stock 100 pcs
    const prodRes = await req('/api/products', {
      method: 'POST',
      cookie: ownerCookie,
      body: { name: 'عصير مانجو', sku: 'REP-MANGO-01', barcode: '622100001', price: 10, cost: 6, stock: 100, unit: 'قطعة' },
    });
    assert.equal(prodRes.status, 200);
    const prod = prodRes.data.product;
    const unitRes = setProductUnits(app.data, {
      productId: prod.id,
      unitConversions: [{ name: 'كرتونة', factor: 12, price: 110, barcode: '622100001C' }],
    });
    assert.equal(unitRes.error, undefined);
    app.flush();

    // 3. Create two reps with inline PIN logins
    const r1 = await req('/api/reps', {
      method: 'POST',
      cookie: ownerCookie,
      body: { name: 'أحمد المندوب', userName: 'ahmed', pin: '123456', commissionRate: 5, maxDiscountPercent: 10, strictVarianceLock: true },
    });
    assert.equal(r1.status, 201);
    const rep1 = r1.data.rep;
    assert.ok(rep1.vanWarehouseId && rep1.damagedWarehouseId);

    const r2 = await req('/api/reps', {
      method: 'POST',
      cookie: ownerCookie,
      body: { name: 'كريم المندوب', userName: 'karim', pin: '567890', commissionRate: 3, maxDiscountPercent: 5 },
    });
    assert.equal(r2.status, 201);
    const rep2 = r2.data.rep;

    // 4. Rep logins
    const l1 = await req('/api/login', { method: 'POST', body: { username: 'ahmed', password: '123456' } });
    assert.equal(l1.status, 200);
    const rep1Cookie = cookiePair(l1.setCookie);
    const l2 = await req('/api/login', { method: 'POST', body: { username: 'karim', password: '567890' } });
    assert.equal(l2.status, 200);
    const rep2Cookie = cookiePair(l2.setCookie);

    // Non-owner cannot access owner dashboard
    const deniedDash = await req('/api/reps/dashboard', { cookie: rep1Cookie });
    assert.equal(deniedDash.status, 403);

    // 5. Rep 1 requests 3 cartons (36 base units); owner approves
    const stReq = await req('/api/rep/requests', {
      method: 'POST',
      cookie: rep1Cookie,
      body: { items: [{ productId: prod.id, unit: 'كرتونة', qty: 3 }], note: 'حمولة الصباح' },
    });
    assert.equal(stReq.status, 201);
    const approveReq = await req(`/api/reps/requests/${stReq.data.request.id}/approve`, {
      method: 'POST',
      cookie: ownerCookie,
      body: {},
    });
    assert.equal(approveReq.status, 200);
    assert.equal(approveReq.data.request.status, 'received');
    assert.equal(getWarehouseStock(app.data.products.find((p) => p.id === prod.id), rep1.vanWarehouseId), 36);

    // 6. Rep 1 requests transfer of 1 carton (12 base units) to Rep 2; owner approves
    const trReq = await req('/api/rep/transfers', {
      method: 'POST',
      cookie: rep1Cookie,
      body: { toRepId: rep2.id, items: [{ productId: prod.id, unit: 'كرتونة', qty: 1 }] },
    });
    assert.equal(trReq.status, 201);
    const trApp = await req(`/api/reps/transfers/${trReq.data.transfer.id}/approve`, {
      method: 'POST',
      cookie: ownerCookie,
      body: {},
    });
    assert.equal(trApp.status, 200);
    assert.equal(getWarehouseStock(app.data.products.find((p) => p.id === prod.id), rep1.vanWarehouseId), 24);
    assert.equal(getWarehouseStock(app.data.products.find((p) => p.id === prod.id), rep2.vanWarehouseId), 12);

    // 7. Rep 1 adds customer with GPS & low credit limit
    const c1 = await req('/api/rep/customers', {
      method: 'POST',
      cookie: rep1Cookie,
      body: { name: 'ماركت الأمل', phone: '01011112222', address: 'شارع النيل', creditLimit: 100, geo: { lat: 30.0444, lng: 31.2357 } },
    });
    assert.equal(c1.status, 201);
    const cust1 = c1.data.party;

    // Cross-rep customer sales allowed strictly from each rep's own van custody
    const mainBeforeRep2 = getWarehouseStock(app.data.products.find((p) => p.id === prod.id), app.data.warehouses.find((w) => w.isDefault)?.id || 'wh-main');
    const rep1BeforeRep2 = getWarehouseStock(app.data.products.find((p) => p.id === prod.id), rep1.vanWarehouseId);
    const rep2Me = await req('/api/rep/me', { cookie: rep2Cookie });
    assert.equal(rep2Me.status, 200);
    const seenCust1 = rep2Me.data.customers.find((c) => c.id === cust1.id);
    assert.ok(seenCust1, 'Rep 2 should see all active customers');
    assert.equal(seenCust1.assigned, false);
    const rep2Route = await req(`/api/reps/${rep2.id}/route`, { cookie: ownerCookie });
    assert.equal(rep2Route.status, 200);
    assert.equal(rep2Route.data.stops.some((s) => s.id === cust1.id), false, 'Owner route should still show assigned stops only');

    const crossSale = await req('/api/rep/sales', {
      method: 'POST',
      cookie: rep2Cookie,
      body: { partyId: cust1.id, method: 'cash', items: [{ productId: prod.id, unit: 'قطعة', qty: 1, price: 10 }] },
    });
    assert.equal(crossSale.status, 201);
    assert.equal(getWarehouseStock(app.data.products.find((p) => p.id === prod.id), rep2.vanWarehouseId), 11);
    assert.equal(getWarehouseStock(app.data.products.find((p) => p.id === prod.id), rep1.vanWarehouseId), rep1BeforeRep2);
    assert.equal(getWarehouseStock(app.data.products.find((p) => p.id === prod.id), app.data.warehouses.find((w) => w.isDefault)?.id || 'wh-main'), mainBeforeRep2);

    const rep2Oversell = await req('/api/rep/sales', {
      method: 'POST',
      cookie: rep2Cookie,
      body: { partyId: cust1.id, method: 'cash', items: [{ productId: prod.id, unit: 'كرتونة', qty: 1, price: 110 }] },
    });
    assert.equal(rep2Oversell.status, 400);
    assert.ok(String(rep2Oversell.data.error || '').includes('غير كافٍ'), `Expected insufficient custody error, got: ${rep2Oversell.data.error}`);

    // Fixed price enforcement
    const badPrice = await req('/api/rep/sales', {
      method: 'POST',
      cookie: rep1Cookie,
      body: { partyId: cust1.id, method: 'cash', items: [{ productId: prod.id, unit: 'قطعة', qty: 1, price: 5 }] },
    });
    assert.equal(badPrice.status, 400);

    // Discount cap enforcement (rep1 max = 10%)
    const badDisc = await req('/api/rep/sales', {
      method: 'POST',
      cookie: rep1Cookie,
      body: { partyId: cust1.id, method: 'cash', discount: 25, items: [{ productId: prod.id, unit: 'كرتونة', qty: 1, price: 110 }] },
    });
    assert.equal(badDisc.status, 400);

    // 8. Rep 1 makes a credit sale of 1 carton (110) exceeding creditLimit (100): enters owner approval queue!
    const creditSale = await req('/api/rep/sales', {
      method: 'POST',
      cookie: rep1Cookie,
      body: { partyId: cust1.id, method: 'credit', paid: 0, items: [{ productId: prod.id, unit: 'كرتونة', qty: 1, price: 110 }], geo: { lat: 30.045, lng: 31.236 } },
    });
    assert.equal(creditSale.status, 201);
    assert.equal(creditSale.data.pendingApproval, true);
    assert.equal(creditSale.data.creditRequest.status, 'pending');

    // Owner approves the pending credit request -> becomes real sale with creditOverrideWarning
    const creditApp = await req(`/api/reps/credit-requests/${creditSale.data.creditRequest.id}/approve`, {
      method: 'POST',
      cookie: ownerCookie,
      body: {},
    });
    assert.equal(creditApp.status, 200);
    assert.equal(creditApp.data.sale.creditOverrideWarning, true);

    // 9. Rep 1 makes a cash sale of 10 pcs (100) with geo and collects 50 cash debt
    const cashSale = await req('/api/rep/sales', {
      method: 'POST',
      cookie: rep1Cookie,
      body: { partyId: cust1.id, method: 'cash', items: [{ productId: prod.id, unit: 'قطعة', qty: 10, price: 10 }], geo: { lat: 30.046, lng: 31.237 } },
    });
    assert.equal(cashSale.status, 201);
    assert.equal(cashSale.data.sale.geo.lat, 30.046);

    // Walk-in cash sale also saves geo!
    const walkIn = await req('/api/rep/sales', {
      method: 'POST',
      cookie: rep1Cookie,
      body: { partyId: null, method: 'cash', items: [{ productId: prod.id, unit: 'قطعة', qty: 1, price: 10 }], geo: { lat: 30.049, lng: 31.239 } },
    });
    assert.equal(walkIn.status, 201);
    assert.equal(walkIn.data.sale.geo.lat, 30.049);

    const col = await req('/api/rep/collections', {
      method: 'POST',
      cookie: rep1Cookie,
      body: { partyId: cust1.id, amount: 50, method: 'cash', note: 'دفعة من الحساب' },
    });
    assert.equal(col.status, 201);

    // 10. Rep 1 logs damaged return (requires owner approval) & good return (auto-approved)
    const goodRet = await req('/api/rep/returns', {
      method: 'POST',
      cookie: rep1Cookie,
      body: { partyId: cust1.id, condition: 'good', refundMethod: 'cash', items: [{ productId: prod.id, unit: 'قطعة', qty: 1 }] },
    });
    assert.equal(goodRet.status, 201);
    assert.equal(goodRet.data.repReturn.status, 'approved');

    const dmgRet = await req('/api/rep/returns', {
      method: 'POST',
      cookie: rep1Cookie,
      body: { partyId: cust1.id, condition: 'damaged', refundMethod: 'credit', items: [{ productId: prod.id, unit: 'قطعة', qty: 2 }] },
    });
    assert.equal(dmgRet.status, 201);
    assert.equal(dmgRet.data.repReturn.status, 'pending_approval');
    const dmgApp = await req(`/api/reps/returns/${dmgRet.data.repReturn.id}/approve`, {
      method: 'POST',
      cookie: ownerCookie,
      body: {},
    });
    assert.equal(dmgApp.status, 200);
    assert.equal(getWarehouseStock(app.data.products.find((p) => p.id === prod.id), rep1.damagedWarehouseId), 2);

    // 11. Road expense + no-sale visit
    const exp = await req('/api/rep/expenses', {
      method: 'POST',
      cookie: rep1Cookie,
      body: { kind: 'fuel', amount: 20, note: 'وقود' },
    });
    assert.equal(exp.status, 201);
    const visit = await req('/api/rep/visits', {
      method: 'POST',
      cookie: rep1Cookie,
      body: { partyId: cust1.id, outcome: 'no_sale', reason: 'المحل مغلق', geo: { lat: 30.05, lng: 31.23 } },
    });
    assert.equal(visit.status, 201);

    // 12. ESC/POS thermal ticket generation
    const escRes = await req('/api/rep/print/escpos', {
      method: 'POST',
      cookie: rep1Cookie,
      body: { saleId: cashSale.data.sale.id, printerMode: 'thermal58' },
    });
    assert.equal(escRes.status, 200);
    assert.ok(escRes.data.bytes > 50);

    // 13. Offline sync replay (idempotent)
    const syncId = crypto.randomUUID();
    const ev = {
      id: syncId,
      deviceId: 'rep-device-01',
      sequence: 1,
      entity: 'rep-expense',
      operation: 'create',
      entityId: syncId,
      payload: { repId: rep1.id, kind: 'tolls', amount: 10, note: 'كارتة طريق' },
    };
    const b1 = acceptSyncBatch(app.data, 'rep-device-01', [ev], { isOwner: false, perms: ['rep_sell'], repId: rep1.id });
    assert.equal(b1.appliedCount, 1);
    const b2 = acceptSyncBatch(app.data, 'rep-device-01', [ev], { isOwner: false, perms: ['rep_sell'], repId: rep1.id });
    assert.equal(b2.accepted[0].duplicate, true);

    // 14. Commission check: actualCashCollected = 100 (cashSale) + 10 (walkIn) + 50 (collection) - 10 (cash return) = 150
    // expenses = 20 (fuel) + 10 (tolls) = 30 -> expectedCash = 120, commission (5%) = 7.5
    const prev = await req(`/api/reps/${rep1.id}/settlement/preview`, { cookie: ownerCookie });
    assert.equal(prev.status, 200);
    assert.equal(prev.data.metrics.actualCashCollected, 150);
    assert.equal(prev.data.metrics.expensesTotal, 30);
    assert.equal(prev.data.metrics.expectedCash, 120);
    assert.equal(prev.data.metrics.commissionDue, 7.5);

    // Strict lock blocks unexplained shortage
    const lockFail = await req(`/api/reps/${rep1.id}/settlement/close`, {
      method: 'POST',
      cookie: ownerCookie,
      body: { actualCash: 110, returnMode: 'return_all' },
    });
    assert.equal(lockFail.status, 400);
    assert.equal(lockFail.data.error.includes('القفل الصارم'), true);

    // Closing with owner approval + note succeeds & balances books
    const closed = await req(`/api/reps/${rep1.id}/settlement/close`, {
      method: 'POST',
      cookie: ownerCookie,
      body: { actualCash: 110, returnMode: 'return_all', returnDamaged: true, payCommissionNow: true, approveVariance: true, note: 'عجز مؤقت على المندوب' },
    });
    assert.equal(closed.status, 200);
    assert.equal(closed.data.settlement.cashVariance, -10);
    assert.equal(getWarehouseStock(app.data.products.find((p) => p.id === prod.id), rep1.vanWarehouseId), 0);
    assert.equal(getWarehouseStock(app.data.products.find((p) => p.id === prod.id), rep1.damagedWarehouseId), 0);

    // Double-entry balance invariant across ALL journal entries
    for (const j of app.data.journalEntries || []) {
      assert.ok(Math.abs(j.totalDebit - j.totalCredit) < 0.01, `Unbalanced journal #${j.no}`);
    }
  } finally {
    await cleanup();
  }
});

test('Rep APK Security: channel lock, QR+PIN single-device binding & revoke, shift privacy guard, mock GPS alert+block, SOS, maps, risk, attendance, and app release', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-repsec-'));
  const app = createApp({
    dataDir: dir,
    setupToken: '',
    env: { ...process.env, REP_APP_LATEST_VERSION: '1.2.0', REP_APP_BUILD_CODE: '5', REP_APP_DOWNLOAD_URL: 'https://pos.example.com/rep.apk' },
  });
  const port = await app.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const req = async (p, { method = 'GET', body, cookie = '', headers = {} } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, setCookie: res.headers.get('set-cookie') || '' };
  };
  try {
    const setup = await req('/api/setup', { method: 'POST', body: { businessName: 'متجر المندوبات', password: 'ownerpassword123', lang: 'ar' } });
    const ownerCookie = cookiePair(setup.setCookie);

    const prod = (await req('/api/products', { method: 'POST', cookie: ownerCookie, body: { name: 'عطر ورد', sku: 'REP-PERF-01', price: 50, cost: 25, stock: 20 } })).data.product;
    const repRes = await req('/api/reps', { method: 'POST', cookie: ownerCookie, body: { name: 'سارة', userName: 'sara', pin: '432199', dailyTarget: 500 } });
    assert.equal(repRes.status, 201);
    const rep = repRes.data.rep;

    // Load 5 pcs into Sara's van custody
    const login = await req('/api/login', { method: 'POST', body: { username: 'sara', password: '432199' } });
    const saraCookie = cookiePair(login.setCookie);
    const sr = await req('/api/rep/requests', { method: 'POST', cookie: saraCookie, body: { items: [{ productId: prod.id, unit: 'قطعة', qty: 5 }] } });
    await req(`/api/reps/requests/${sr.data.request.id}/approve`, { method: 'POST', cookie: ownerCookie, body: {} });

    // 1. Channel lock: rep-only account blocked from direct POS /api/sales
    const directSale = await req('/api/sales', { method: 'POST', cookie: saraCookie, body: { items: [{ productId: prod.id, qty: 1, price: 50 }], method: 'cash' } });
    assert.equal(directSale.status, 403);
    assert.equal(directSale.data.code, 'rep_channel_locked');

    // 2. Public app release endpoint
    const rel = await req('/api/public/rep-app-release');
    assert.equal(rel.status, 200);
    assert.equal(rel.data.buildCode, 5);
    assert.equal(rel.data.latestVersion, '1.2.0');

    // 3. QR + PIN single-device pairing
    const pair = await req(`/api/reps/${rep.id}/pair`, { method: 'POST', cookie: ownerCookie, body: { label: 'هاتف سارة' } });
    assert.equal(pair.status, 200);
    assert.match(String(pair.data.code), /^\d{6}$/);

    // Wrong PIN rejected
    const badPin = await req('/api/rep/pair/claim', { method: 'POST', body: { code: pair.data.code, pin: '000000' } });
    assert.equal(badPin.status, 401);

    // Claim device token
    const claim = await req('/api/rep/pair/claim', { method: 'POST', body: { code: pair.data.code, pin: '432199', deviceLabel: 'Samsung A55', appVersion: '1.0.0' } });
    assert.equal(claim.status, 200);
    assert.ok(claim.data.deviceToken);
    const devHeaders = { 'x-rep-device-token': claim.data.deviceToken };

    // Device token accesses /api/rep/me directly without session cookie
    const meByTok = await req('/api/rep/me', { headers: devHeaders });
    assert.equal(meByTok.status, 200);
    assert.equal(meByTok.data.rep.id, rep.id);

    // Enable strict single-device lock -> cookie without device token gets 403 device_mismatch
    await req('/api/reps/settings', { method: 'PUT', cookie: ownerCookie, body: { requireBoundDevice: true } });
    const otherDev = await req('/api/rep/me', { cookie: saraCookie });
    assert.equal(otherDev.status, 403);
    assert.equal(otherDev.data.code, 'device_mismatch');

    // Offline queue from the rep phone uses its own browser id and must still sync.
    const queued = { id: crypto.randomUUID(), deviceId: 'pos-offline-1', sequence: 1, entity: 'rep-location', operation: 'create', entityId: crypto.randomUUID(), payload: { lat: 30.04, lng: 31.23, repId: 'rep-someone-else' }, createdAt: new Date().toISOString() };
    const synced = await req('/api/sync/push', { method: 'POST', headers: devHeaders, body: { deviceId: 'pos-offline-1', events: [queued] } });
    assert.equal(synced.status, 200, JSON.stringify(synced.data));
    assert.equal(synced.data.accepted[0].status, 'applied', JSON.stringify(synced.data));
    const forbidden = await req('/api/sync/push', { method: 'POST', headers: devHeaders, body: { deviceId: 'pos-offline-1', events: [{ ...queued, id: crypto.randomUUID(), sequence: 2, entity: 'sale' }] } });
    assert.equal(forbidden.status, 403);

    // 4. Privacy guard: location ping outside active shift is ignored
    const outPing = await req('/api/rep/location', { method: 'POST', headers: devHeaders, body: { lat: 30.04, lng: 31.23 } });
    assert.equal(outPing.status, 200);
    assert.equal(outPing.data.results[0].trackingPaused, true);

    // Start shift requires consent
    const noConsent = await req('/api/rep/shift/start', { method: 'POST', headers: devHeaders, body: { consentAccepted: false } });
    assert.equal(noConsent.status, 400);

    const shiftStart = await req('/api/rep/shift/start', { method: 'POST', headers: devHeaders, body: { consentAccepted: true, geo: { lat: 30.044, lng: 31.235 } } });
    assert.equal(shiftStart.status, 201);

    // Active shift accepts real location ping
    const okPing = await req('/api/rep/location', { method: 'POST', headers: devHeaders, body: { lat: 30.045, lng: 31.236, battery: 82 } });
    assert.equal(okPing.status, 200);
    assert.equal(okPing.data.mockLocationLocked, false);

    // 5. Mock GPS alerts owner AND blocks sales until real GPS clears it
    const mockPing = await req('/api/rep/location', { method: 'POST', headers: devHeaders, body: { lat: 30.09, lng: 31.30, isMock: true } });
    assert.equal(mockPing.status, 403);
    assert.equal(mockPing.data.code, 'mock_location');

    const blockedSale = await req('/api/rep/sales', {
      method: 'POST',
      headers: devHeaders,
      body: { method: 'cash', items: [{ productId: prod.id, unit: 'قطعة', qty: 1, price: 50 }], geo: { lat: 30.09, lng: 31.30 } },
    });
    assert.equal(blockedSale.status, 403);
    assert.equal(blockedSale.data.code, 'mock_location');

    // Fresh real GPS ping clears lock
    const clearPing = await req('/api/rep/location', { method: 'POST', headers: devHeaders, body: { lat: 30.0455, lng: 31.2365, isMock: false } });
    assert.equal(clearPing.status, 200);
    assert.equal(clearPing.data.mockLocationLocked, false);

    // Sale succeeds now
    const okSale = await req('/api/rep/sales', {
      method: 'POST',
      headers: devHeaders,
      body: { method: 'cash', items: [{ productId: prod.id, unit: 'قطعة', qty: 1, price: 50 }], geo: { lat: 30.0455, lng: 31.2365 } },
    });
    assert.equal(okSale.status, 201);

    // 6. SOS trigger + live map + day map + attendance + risk + resolve
    const sos = await req('/api/rep/sos', { method: 'POST', headers: devHeaders, body: { geo: { lat: 30.046, lng: 31.237 }, note: 'مساعدة' } });
    assert.equal(sos.status, 201);

    const live = await req('/api/reps/map/live', { cookie: ownerCookie });
    assert.equal(live.status, 200);
    assert.equal(live.data.sosActive.length, 1);

    const today = todayIn('Africa/Cairo');
    const dayMap = await req(`/api/reps/map/day?repId=${rep.id}&date=${today}`, { cookie: ownerCookie });
    assert.equal(dayMap.status, 200);
    assert.equal(dayMap.data.sales.length, 1);
    assert.ok(dayMap.data.track.length >= 1);

    const att = await req('/api/reps/attendance', { cookie: ownerCookie });
    assert.equal(att.status, 200);
    assert.equal(att.data.shifts.length, 1);

    const risk = await req('/api/reps/risk', { cookie: ownerCookie });
    assert.equal(risk.status, 200);
    assert.ok(risk.data.items[0].score > 0);

    const resSos = await req(`/api/reps/sos/${sos.data.sos.id}/resolve`, { method: 'POST', cookie: ownerCookie, body: {} });
    assert.equal(resSos.status, 200);

    // End shift stops tracking
    const endSh = await req('/api/rep/shift/end', { method: 'POST', headers: devHeaders, body: { geo: { lat: 30.046, lng: 31.237 } } });
    assert.equal(endSh.status, 200);

    // 7. Revoke device immediately kills token
    const rev = await req(`/api/reps/${rep.id}/device/revoke`, { method: 'POST', cookie: ownerCookie, body: {} });
    assert.equal(rev.status, 200);
    const deadTok = await req('/api/rep/me', { headers: devHeaders });
    assert.equal(deadTok.status, 401);
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
