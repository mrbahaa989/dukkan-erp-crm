import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { PAYMOB_HMAC_KEYS } from '../src/saas-paymob.js';
import { todayIn, resolveShopTimeZone } from '../src/day.js';

function signPaymobTx(tx, secret) {
  const getVal = (obj, kp) => {
    let cur = obj;
    for (const part of kp.split('.')) {
      if (cur == null || typeof cur !== 'object') return '';
      cur = cur[part];
    }
    if (cur === null || cur === undefined) return '';
    if (typeof cur === 'object' && cur.id !== undefined) return String(cur.id);
    if (typeof cur === 'boolean') return cur ? 'true' : 'false';
    return String(cur);
  };
  const msg = PAYMOB_HMAC_KEYS.map((k) => getVal(tx, k)).join('');
  return crypto.createHmac('sha512', secret).update(msg).digest('hex');
}

test('comprehensive accounting: input VAT, period locks by real date, down-payment method, negative stock COGS, minor units', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-comp-acc-'));
  const app = createApp({ dataDir: dir, env: {} });
  const base = `http://127.0.0.1:${await app.start(0)}`;
  const call = async (p, { method = 'GET', body, jar } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(jar ? { cookie: jar } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json, headers: res.headers };
  };
  const jarOf = (r) => r.headers.get('set-cookie').split(';')[0];
  const acct = (code) => app.data.accounts.find((a) => a.code === code)?.balance || 0;

  try {
    const owner = jarOf(await call('/api/setup', { method: 'POST', body: { businessName: 'دكان اختبار', password: 'owner-pass-123' } }));
    await call('/api/settings', { method: 'PUT', jar: owner, body: { settings: { taxRate: 14, taxIncluded: false, allowNegative: true } } });

    const prod = (await call('/api/products', {
      method: 'POST',
      jar: owner,
      body: { sku: 'COMP-1', name: 'منتج اختبار', price: 100, cost: 50, stock: 0, public: true },
    })).body.product;

    const sup = (await call('/api/books/parties', {
      method: 'POST',
      jar: owner,
      body: { type: 'supplier', name: 'مورد الضرائب', phone: '01100000001' },
    })).body.party;

    const cust = (await call('/api/books/parties', {
      method: 'POST',
      jar: owner,
      body: { type: 'customer', name: 'عميل الآجل', phone: '01000000002', creditLimit: 5000 },
    })).body.party;

    // 1. Optional Input VAT on purchase bill (no _paidInput persisted)
    const billRes = await call('/api/books/purchases', {
      method: 'POST',
      jar: owner,
      body: {
        supplierId: sup.id,
        items: [{ productId: prod.id, qty: 10, cost: 50 }],
        taxEnabled: true,
        taxRate: 14,
        status: 'ordered',
      },
    });
    assert.equal(billRes.status, 201);
    const bill = billRes.body.purchase;
    assert.equal('_paidInput' in bill, false, '_paidInput must not be persisted on bills');
    assert.equal(bill.subtotal, 500);
    assert.equal(bill.taxAmount, 70);
    assert.equal(bill.total, 570);

    const recvRes = await call(`/api/books/purchases/${bill.id}/receive`, {
      method: 'POST',
      jar: owner,
      body: { paid: 100, method: 'bank' },
    });
    assert.equal(recvRes.status, 200);
    assert.equal(acct('1140'), 500, 'Inventory 1140 should be debited by subtotal only');
    assert.equal(acct('1150'), 70, 'Input VAT 1150 should be debited by taxAmount');

    // Proportional purchase return reverses 1150 Input VAT
    const retRes = await call(`/api/books/purchases/${bill.id}/return`, {
      method: 'POST',
      jar: owner,
      body: { items: [{ productId: prod.id, qty: 2 }] },
    });
    assert.equal(retRes.status, 200);
    assert.equal(acct('1140'), 400);
    assert.equal(acct('1150'), 56);

    // 2. Credit sale with downPaymentMethod='card' records card instead of hardcoded 'cash'
    const saleRes = await call('/api/sales', {
      method: 'POST',
      jar: owner,
      body: {
        items: [{ productId: prod.id, qty: 1 }],
        method: 'credit',
        downPaymentMethod: 'card',
        paid: 40,
        partyId: cust.id,
      },
    });
    assert.equal(saleRes.status, 200);
    const payEntry = app.data.ledgerEntries.find((e) => e.kind === 'payment' && e.ref === String(saleRes.body.sale.no) || (e.kind === 'payment' && String(e.ref).includes(String(saleRes.body.sale.no))));
    assert.ok(payEntry, 'down-payment sub-ledger entry should exist');
    assert.equal(payEntry.method, 'card', 'down-payment method must preserve card instead of cash');

    // VAT report includes output & input VAT netting
    const today = todayIn(resolveShopTimeZone(app.data));
    const vatRes = await call(`/api/books/vat?from=${today}&to=${today}`, { jar: owner });
    assert.equal(vatRes.status, 200);
    assert.equal(vatRes.body.outputTaxDue, 14);
    assert.equal(vatRes.body.inputTaxPaid, 70);
    assert.equal(vatRes.body.inputTaxReturned, 14);
    assert.equal(vatRes.body.inputTaxNet, 56);
    assert.equal(vatRes.body.netTaxDue, -42);

    // 3. Negative stock COGS variance adjustment keeps 1140 aligned with stock * cost
    const negProd = (await call('/api/products', {
      method: 'POST',
      jar: owner,
      body: { sku: 'COMP-NEG', name: 'سالب', price: 100, cost: 20, stock: 0 },
    })).body.product;
    await call('/api/sales', { method: 'POST', jar: owner, body: { items: [{ productId: negProd.id, qty: 2 }], method: 'cash' } });
    const invBeforeNeg = acct('1140');
    const negBill = (await call('/api/books/purchases', {
      method: 'POST',
      jar: owner,
      body: { supplierId: sup.id, items: [{ productId: negProd.id, qty: 5, cost: 30 }], status: 'received' },
    })).body.purchase;
    assert.equal(negBill.status, 'received');
    const invAfterNeg = acct('1140');
    // 2 units absorbed negative stock at 20 each (40), 3 remaining positive units at 30 each (90) => +130 to 1140, +20 COGS variance
    assert.equal(Math.round((invAfterNeg - invBeforeNeg) * 100) / 100, 130);

    // 4. Period lock enforced by actual document date
    app.data.lockedPeriods = [{ month: '2025-01', active: true, note: 'January closed' }];
    const lockedJournal = await call('/api/books/journal', {
      method: 'POST',
      jar: owner,
      body: {
        date: '2025-01-15T10:00:00.000Z',
        memo: 'Should be blocked',
        lines: [{ accountCode: '1010', debit: 10 }, { accountCode: '3010', credit: 10 }],
      },
    });
    assert.equal(lockedJournal.status, 423);
    const lockedPay = await call(`/api/books/parties/${cust.id}/payment`, {
      method: 'POST',
      jar: owner,
      body: { amount: 10, method: 'cash', at: '2025-01-20T10:00:00.000Z' },
    });
    assert.equal(lockedPay.status, 423);

    // 5. Minor-unit precision check across trial balance & balance sheet
    for (let i = 0; i < 30; i += 1) {
      await call('/api/books/journal', {
        method: 'POST',
        jar: owner,
        body: {
          memo: `frac-${i}`,
          lines: [{ accountCode: '1010', debit: 0.1 }, { accountCode: '3010', credit: 0.1 }],
        },
      });
    }
    const tb = (await call('/api/books/trial-balance', { jar: owner })).body;
    const bs = (await call('/api/books/balance-sheet', { jar: owner })).body;
    assert.equal(tb.balanced, true, 'Trial balance must balance exactly');
    assert.equal(bs.balanced, true, 'Balance sheet must balance exactly');
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('storefront customer accounts, order isolation, reorder warnings, and Paymob HMAC webhook', async () => {
  const hmacSecret = 'test_hmac_secret_123456';
  const fetchMock = async (url, opts) => {
    assert.match(String(url), /\/v1\/intention\/$/);
    const body = JSON.parse(opts.body);
    assert.ok(body.amount > 0);
    return {
      ok: true,
      status: 201,
      async json() { return { id: 'int_test_1', client_secret: 'cs_test_abc' }; },
    };
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-comp-store-'));
  const app = createApp({
    dataDir: dir,
    fetchImpl: fetchMock,
    env: {
      APP_URL: 'https://shop.example.com',
      PAYMOB_SECRET_KEY: 'egy_sk_test',
      PAYMOB_PUBLIC_KEY: 'egy_pk_test',
      PAYMOB_INTEGRATION_IDS: '12345',
      PAYMOB_HMAC_SECRET: hmacSecret,
      PAYMOB_BASE_URL: 'https://accept.paymob.com',
    },
  });
  const base = `http://127.0.0.1:${await app.start(0)}`;
  const call = async (p, { method = 'GET', body, jar } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(jar ? { cookie: jar } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json, headers: res.headers };
  };
  const jarOf = (r) => r.headers.get('set-cookie').split(';')[0];

  try {
    const owner = jarOf(await call('/api/setup', { method: 'POST', body: { businessName: 'متجر النور', password: 'owner-pass-123' } }));
    const pr = (await call('/api/products', {
      method: 'POST',
      jar: owner,
      body: { sku: 'ST-1', name: 'قهوة عربية', price: 150, cost: 80, stock: 10, public: true },
    })).body.product;

    // Catalog reports paymobEnabled true when env vars configured
    const cfg = (await call('/api/public/store/config')).body;
    assert.equal(cfg.paymobEnabled, true);
    const cat = (await call('/api/public/catalog')).body;
    assert.equal(cat.paymobEnabled, true);

    // Register User A & duplicate check
    const regA = await call('/api/public/account/register', {
      method: 'POST',
      body: { name: 'أحمد حسن', phone: '01012345678', email: 'ahmed@example.com', password: 'secret123' },
    });
    assert.equal(regA.status, 201);
    const jarA = jarOf(regA);

    const dupA = await call('/api/public/account/register', {
      method: 'POST',
      body: { name: 'أحمد آخر', phone: '01012345678', password: 'secret123' },
    });
    assert.equal(dupA.status, 409);

    // Saved addresses CRUD
    const addr1 = (await call('/api/public/account/addresses', {
      method: 'POST',
      jar: jarA,
      body: { label: 'المنزل', address: 'المعادي شارع 9' },
    })).body.address;
    assert.equal(addr1.isDefault, true);
    const addr2 = (await call('/api/public/account/addresses', {
      method: 'POST',
      jar: jarA,
      body: { label: 'العمل', address: 'القرية الذكية', isDefault: true },
    })).body.address;
    assert.equal(addr2.isDefault, true);

    // User A creates a Paymob order
    const pmOrderRes = await call('/api/public/order/paymob', {
      method: 'POST',
      jar: jarA,
      body: {
        customerName: 'أحمد حسن',
        phone: '01012345678',
        address: 'القرية الذكية',
        items: [{ productId: pr.id, qty: 2 }],
      },
    });
    assert.equal(pmOrderRes.status, 201);
    assert.match(pmOrderRes.body.checkoutUrl, /unifiedcheckout/);
    const orderObj = app.data.orders.find((o) => o.no === pmOrderRes.body.orderNo);
    assert.equal(orderObj.accountId, regA.body.account.id);
    assert.equal(orderObj.paymentStatus, 'pending_payment');

    // Webhook: invalid HMAC rejected (403)
    const tx = {
      amount_cents: 30000,
      created_at: new Date().toISOString(),
      currency: 'EGP',
      error_occured: false,
      has_parent_transaction: false,
      id: 998877,
      integration_id: 12345,
      is_3d_secure: true,
      is_auth: false,
      is_capture: false,
      is_refunded: false,
      is_standalone_payment: true,
      is_voided: false,
      order: { id: 555, merchant_order_id: orderObj.paymobRef },
      owner: 1,
      pending: false,
      source_data: { pan: '2345', sub_type: 'MasterCard', type: 'card' },
      success: true,
    };
    const badWh = await call('/api/public/webhooks/paymob?hmac=' + '0'.repeat(128), {
      method: 'POST',
      body: { obj: tx },
    });
    assert.equal(badWh.status, 403);

    // Webhook: amount mismatch rejected (400)
    const wrongTx = { ...tx, amount_cents: 100 };
    const wrongWh = await call('/api/public/webhooks/paymob?hmac=' + signPaymobTx(wrongTx, hmacSecret), {
      method: 'POST',
      body: { obj: wrongTx },
    });
    assert.equal(wrongWh.status, 400);

    // Webhook: valid HMAC marks paid; repeat is idempotent
    const validHmac = signPaymobTx(tx, hmacSecret);
    const okWh = await call('/api/public/webhooks/paymob?hmac=' + validHmac, { method: 'POST', body: { obj: tx } });
    assert.equal(okWh.status, 200);
    assert.equal(orderObj.paymentStatus, 'paid');
    const dupWh = await call('/api/public/webhooks/paymob?hmac=' + validHmac, { method: 'POST', body: { obj: tx } });
    assert.equal(dupWh.status, 200);
    assert.equal(dupWh.body.idempotent, true);

    // Tracking endpoint exposes payment status
    const trackRes = await call(`/api/public/track?code=${encodeURIComponent(orderObj.trackingCode)}&t=${encodeURIComponent(orderObj.trackingToken)}`);
    assert.equal(trackRes.status, 200);
    assert.equal(trackRes.body.order.paymentStatus, 'paid');
    assert.equal(trackRes.body.order.paymentMethod, 'paymob');

    // User B cannot see or reorder User A's order
    const regB = await call('/api/public/account/register', {
      method: 'POST',
      body: { name: 'سارة علي', phone: '01299998888', password: 'secret456' },
    });
    const jarB = jarOf(regB);
    const ordersB = (await call('/api/public/account/orders', { jar: jarB })).body.orders;
    assert.equal(ordersB.length, 0);
    const stealReorder = await call('/api/public/account/reorder', {
      method: 'POST',
      jar: jarB,
      body: { orderId: orderObj.id },
    });
    assert.equal(stealReorder.status, 404);

    // Price change warning on User A's reorder
    await call(`/api/products/${pr.id}`, { method: 'PUT', jar: owner, body: { price: 175 } });
    const reorderA = await call('/api/public/account/reorder', {
      method: 'POST',
      jar: jarA,
      body: { orderId: orderObj.id },
    });
    assert.equal(reorderA.status, 200);
    assert.equal(reorderA.body.items[0].price, 175);
    assert.ok(reorderA.body.warnings.length >= 1, 'Expected price change warning');

    // Logout revokes customer session
    const lo = await call('/api/public/account/logout', { method: 'POST', jar: jarA });
    assert.equal(lo.status, 200);
    const afterLo = await call('/api/public/account/me', { jar: jarA });
    assert.equal(afterLo.status, 401);
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('paymob checkout fails cleanly with 503 when env vars are unset', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-comp-nopay-'));
  const app = createApp({ dataDir: dir, env: {} });
  const base = `http://127.0.0.1:${await app.start(0)}`;
  try {
    const cfg = await (await fetch(`${base}/api/public/store/config`)).json();
    assert.equal(cfg.paymobEnabled, false);
    const res = await fetch(`${base}/api/public/order/paymob`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ customerName: 'x', phone: '01000000000', items: [] }),
    });
    assert.equal(res.status, 503);
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
