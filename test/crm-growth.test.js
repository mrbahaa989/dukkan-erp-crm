import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import {
  applyWhatsAppOptOut,
  computeCampaignRoi,
  computeCrossSellPairs,
  computeRfmSegments,
  createCampaign,
  getCustomer360,
  getGrowthOverview,
  isCustomerOptedOut,
  recordLoyaltyEntry,
  setCustomerConsent,
} from '../src/crm-growth.js';

function makeSeedData() {
  const now = Date.parse('2027-01-15T12:00:00Z'); // 14:00 Cairo (inside quiet hours 10-21)
  const ago = (d) => new Date(now - d * 86_400_000).toISOString();
  const data = {
    settings: { businessName: 'سوبر ماركت النور', timeZone: 'Africa/Cairo', allowNegative: false },
    products: [
      { id: 'p1', name: 'شاي ليبتون', price: 60, stock: 50, active: true },
      { id: 'p2', name: 'سكر أبيض', price: 40, stock: 50, active: true },
      { id: 'p3', name: 'لبن جهينة', price: 45, stock: 40, active: true },
    ],
    parties: [
      { id: 'c1', type: 'customer', name: 'أحمد VIP', phone: '01011111111', balance: 0, points: 100, active: true },
      { id: 'c2', type: 'customer', name: 'منى غائبة', phone: '01022222222', balance: 0, points: 20, active: true },
      { id: 'c3', type: 'customer', name: 'كريم مدين', phone: '01033333333', balance: 350, points: 0, active: true },
      { id: 'c4', type: 'customer', name: 'خالد ملغى', phone: '01044444444', balance: 0, points: 0, active: true },
    ],
    sales: [
      {
        id: 's1',
        no: 1,
        partyId: 'c1',
        total: 2000,
        at: ago(2),
        refunded: false,
        items: [
          { productId: 'p1', name: 'شاي ليبتون', qty: 2, price: 60 },
          { productId: 'p2', name: 'سكر أبيض', qty: 2, price: 40 },
        ],
      },
      {
        id: 's2',
        no: 2,
        partyId: 'c1',
        total: 2500,
        at: ago(5),
        refunded: false,
        items: [
          { productId: 'p1', name: 'شاي ليبتون', qty: 1, price: 60 },
          { productId: 'p2', name: 'سكر أبيض', qty: 1, price: 40 },
        ],
      },
      {
        id: 's3',
        no: 3,
        partyId: 'c1',
        total: 1500,
        at: ago(10),
        refunded: false,
        items: [
          { productId: 'p1', name: 'شاي ليبتون', qty: 1, price: 60 },
          { productId: 'p3', name: 'لبن جهينة', qty: 1, price: 45 },
        ],
      },
      {
        id: 's4',
        no: 4,
        partyId: 'c2',
        total: 600,
        at: ago(32),
        refunded: false,
        items: [{ productId: 'p1', name: 'شاي ليبتون', qty: 2, price: 60 }],
      },
      {
        id: 's5',
        no: 5,
        partyId: 'c2',
        total: 700,
        at: ago(45),
        refunded: false,
        items: [{ productId: 'p2', name: 'سكر أبيض', qty: 2, price: 40 }],
      },
      {
        id: 's6',
        no: 6,
        partyId: 'c3',
        total: 400,
        at: ago(20),
        refunded: false,
        items: [{ productId: 'p3', name: 'لبن جهينة', qty: 2, price: 45 }],
      },
      {
        id: 's7',
        no: 7,
        partyId: 'c4',
        total: 650,
        at: ago(30),
        refunded: false,
        items: [{ productId: 'p1', name: 'شاي ليبتون', qty: 1, price: 60 }],
      },
    ],
    deals: [],
    quotes: [],
    interactions: [],
    whatsappOptOuts: [],
  };
  return { data, now };
}

test('RFM segmentation classifies VIP, at_risk, and debtor customers accurately', () => {
  const { data, now } = makeSeedData();
  const rfm = computeRfmSegments(data, now);
  const byId = new Map(rfm.customers.map((c) => [c.id, c]));
  assert.equal(byId.get('c1').segment, 'vip');
  assert.equal(byId.get('c1').tier.key, 'gold');
  assert.equal(byId.get('c2').segment, 'at_risk');
  assert.equal(byId.get('c3').segment, 'debtor');
  assert.equal(rfm.summary.repeatRate, 50);
  const prof = getCustomer360(data, 'c2', now);
  assert.ok(prof.recommendations.length >= 1);
});

test('Market Basket cross-sell suggests complementary in-stock items', () => {
  const { data, now } = makeSeedData();
  const globalPairs = computeCrossSellPairs(data, { limit: 3, now });
  assert.ok(globalPairs.length >= 1);
  assert.equal(globalPairs[0].count, 2);

  const forCart = computeCrossSellPairs(data, { productIds: ['p1'], limit: 3, now });
  assert.equal(forCart[0].productId, 'p2');
});

test('Loyalty ledger enforces idempotency and blocks negative balances', () => {
  const { data } = makeSeedData();
  const earn1 = recordLoyaltyEntry(data, { partyId: 'c1', delta: 40, kind: 'earn', idempotencyKey: 'sale:100' });
  const earnDup = recordLoyaltyEntry(data, { partyId: 'c1', delta: 40, kind: 'earn', idempotencyKey: 'sale:100' });
  assert.equal(earn1.balanceAfter, 140);
  assert.equal(earnDup.duplicate, true);
  assert.equal(earnDup.balanceAfter, 140);

  const tooMuch = recordLoyaltyEntry(data, { partyId: 'c1', delta: -500, kind: 'redeem' });
  assert.equal(tooMuch.code, 'insufficient_points');
  assert.equal(data.parties[0].points, 140);
});

test('Campaign enforces opt-out, weekly cap, WhatsApp stop cancellation, and ROI attribution', () => {
  const { data, now } = makeSeedData();
  setCustomerConsent(data, { partyId: 'c4', marketingConsent: false, reason: 'stop', actor: 'owner' });
  assert.equal(isCustomerOptedOut(data, { partyId: 'c4' }), true);

  const campRes = createCampaign(
    data,
    { title: 'استعادة الغائبين', segment: 'at_risk', couponCode: 'BACK10', body: 'أهلاً {{name}} استخدم {{coupon}}' },
    'owner',
    now
  );
  assert.ok(campRes.campaign);
  assert.equal(campRes.campaign.recipients.length, 1);
  assert.equal(campRes.campaign.recipients[0].partyId, 'c2');
  assert.equal(campRes.campaign.excluded.optedOut, 1);

  // Weekly cap prevents spamming c2 again in the same week
  const camp2 = createCampaign(data, { title: 'حملة ثانية', segment: 'at_risk', body: 'رسالة ثانية' }, 'owner', now);
  const camp3 = createCampaign(data, { title: 'حملة ثالثة', segment: 'at_risk', body: 'رسالة ثالثة' }, 'owner', now);
  assert.equal(camp2.campaign.recipients.length, 1);
  assert.equal(camp3.campaign.recipients.length, 0);
  assert.equal(camp3.campaign.excluded.weeklyCapped, 1);

  // Incoming WhatsApp opt-out cancels queued/scheduled items
  campRes.campaign.recipients[0].status = 'scheduled';
  applyWhatsAppOptOut(data, '201022222222');
  assert.equal(campRes.campaign.recipients[0].status, 'opted_out');

  // Sale after campaign attributes revenue to campaign ROI
  data.sales.push({
    id: 's-roi',
    no: 99,
    partyId: 'c2',
    couponCode: 'BACK10',
    total: 420,
    at: new Date(now + 3600_000).toISOString(),
    refunded: false,
    items: [],
  });
  const roi = computeCampaignRoi(data, campRes.campaign);
  assert.equal(roi.attributedOrders, 1);
  assert.equal(roi.attributedRevenue, 420);
  assert.equal(roi.convertedCustomers, 1);

  const overview = getGrowthOverview(data, now);
  assert.equal(overview.kpis.attributedCampaignRevenue, 420);
});

test('CRM growth HTTP endpoints enforce auth and return overview & customer 360', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-crm-growth-'));
  const app = createApp({ dataDir: dir, env: { TRUST_PROXY: 'false' } });
  const srv = await new Promise((resolve) => {
    const s = app.server.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const unauth = await fetch(`${base}/api/crm/growth/overview`);
    assert.equal(unauth.status, 401);

    const setup = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        businessName: 'محل اختبار CRM',
        password: 'Strong-Password-123',
        demoProfile: 'supermarket',
      }),
    });
    assert.equal(setup.status, 200);
    const cookie = setup.headers.get('set-cookie').split(';')[0];

    const ov = await fetch(`${base}/api/crm/growth/overview`, { headers: { cookie } });
    assert.equal(ov.status, 200);
    const ovJson = await ov.json();
    assert.ok(Array.isArray(ovJson.segments));
    assert.ok(Array.isArray(ovJson.templates));

    const segs = await fetch(`${base}/api/crm/growth/segments`, { headers: { cookie } });
    assert.equal(segs.status, 200);
    const segJson = await segs.json();
    if (segJson.customers.length) {
      const id = segJson.customers[0].id;
      const c360 = await fetch(`${base}/api/crm/growth/customer/${id}`, { headers: { cookie } });
      assert.equal(c360.status, 200);
    }
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
