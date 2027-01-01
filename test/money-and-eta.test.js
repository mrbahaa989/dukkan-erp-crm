import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import {
  round2,
  computeTotals,
  allocateMinor,
  multiplyToMinor,
  sumMoney,
  moneyEquals,
  PIASTER_SCALE,
} from '../src/money.js';
import { ean13CheckDigit, parseScaleBarcode } from '../src/scale-barcode.js';
import { buildEtaInvoice, buildEtaReceipt, validateEtaSale, getEtaEnvConfig } from '../src/eta.js';
import { licenseState } from '../src/license.js';

let app, base, dir, owner, cashier;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-enterprise-phase2-'));
  app = createApp({ dataDir: dir, env: { TRUST_PROXY: 'false', VENDOR_MODE: 'true' } });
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

test('money.js: deterministic half-up rounding, exact totals, and zero-drift allocation', () => {
  // Classic IEEE-754 traps
  assert.equal(round2(1.005), 1.01);
  assert.equal(round2(0.1 + 0.2), 0.3);
  assert.equal(sumMoney([0.1, 0.2, 0.3]), 0.6);
  assert.equal(moneyEquals(0.1 + 0.2, 0.3), true);

  // Arabic-Indic digit normalization inside integer math
  assert.equal(round2('١٢٣٫٤٥٦'), 123.46);
  assert.equal(multiplyToMinor('١٫٢٥٠', 100, PIASTER_SCALE), 12500);

  // Tax-inclusive & tax-exclusive totals in integer piasters
  const incl = computeTotals([{ qty: 1, price: 114 }], 0, { taxRate: 14, taxIncluded: true });
  assert.equal(incl.total, 114);
  assert.equal(incl.net, 100);
  assert.equal(incl.tax, 14);

  const excl = computeTotals([{ qty: 3, price: 33.33 }], 0, { taxRate: 14, taxIncluded: false });
  assert.equal(excl.subtotal, 99.99);
  assert.equal(excl.tax, 14);
  assert.equal(excl.total, 113.99);

  // Largest-remainder allocation invariant: sum MUST equal targetMinor strictly
  const allocated = allocateMinor([100, 100, 100], 100);
  assert.deepEqual(allocated, [34, 33, 33]);
  assert.equal(allocated.reduce((a, b) => a + b, 0), 100);
});

test('scale-barcode.js: parses EAN-13 weight & price labels with check-digit validation', () => {
  const first12Weight = '200010501250'; // prefix 20, PLU 00105, 1250g
  const chkW = ean13CheckDigit(first12Weight);
  const fullWeight = `${first12Weight}${chkW}`;
  const parsedW = parseScaleBarcode(fullWeight, { mode: 'weight' });
  assert.equal(parsedW.matched, true);
  assert.equal(parsedW.itemCode, '00105');
  assert.equal(parsedW.itemCodeTrimmed, '105');
  assert.equal(parsedW.weightKg, 1.25);
  assert.equal(parsedW.checksumValid, true);

  // Bad checksum is flagged honestly
  const badChk = (chkW + 1) % 10;
  const parsedBad = parseScaleBarcode(`${first12Weight}${badChk}`, { mode: 'weight' });
  assert.equal(parsedBad.matched, true);
  assert.equal(parsedBad.checksumValid, false);

  // Price mode (piasters -> EGP)
  const first12Price = '220010508500'; // 85.00 EGP
  const fullPrice = `${first12Price}${ean13CheckDigit(first12Price)}`;
  const parsedP = parseScaleBarcode(fullPrice, { mode: 'price' });
  assert.equal(parsedP.matched, true);
  assert.equal(parsedP.price, 85);
  assert.equal(parsedP.checksumValid, true);

  // Non-scale barcode ignored
  assert.equal(parseScaleBarcode('6221234567890').matched, false);
});

test('eta.js: builds e-Invoice v1.0 & e-Receipt v1.2 SHA-256 chain with SSRF host guard', () => {
  const settings = {
    businessName: 'سوبر ماركت النور',
    taxId: '123456789',
    etaActivityCode: '4711',
    etaGovernate: 'القاهرة',
    etaCity: 'مدينة نصر',
    address: 'شارع عباس العقاد',
    etaBranchId: '0',
    taxRate: 14,
    taxIncluded: true,
  };
  const products = new Map([
    ['p1', { id: 'p1', name: 'شاي', etaCode: '6221234567890', etaUnitType: 'EA' }],
    ['p2', { id: 'p2', name: 'سكر', etaCode: 'EG-123456789-002', etaUnitType: 'KGM' }],
  ]);
  const sale = {
    id: 's1',
    no: 101,
    at: '2026-12-20T10:00:00Z',
    customer: 'أحمد علي',
    method: 'cash',
    total: 100,
    tax: 12.28,
    discount: 0,
    items: [
      { productId: 'p1', name: 'شاي', qty: 1, price: 33.33 },
      { productId: 'p2', name: 'سكر', qty: 1, price: 66.67 },
    ],
  };

  const check = validateEtaSale(sale, settings, products, 'einvoice');
  assert.equal(check.valid, true);
  assert.equal(check.issues.length, 0);

  const inv = buildEtaInvoice(sale, settings, products);
  assert.equal(inv.documentTypeVersion, '1.0');
  assert.equal(inv.totalAmount, 100);
  const sumLines = inv.invoiceLines.reduce((a, l) => a + Math.round(l.total * 100), 0);
  assert.equal(sumLines, 10000);

  const rec1 = buildEtaReceipt(sale, settings, products, '');
  const rec2 = buildEtaReceipt({ ...sale, id: 's2', no: 102 }, settings, products, rec1.header.uuid);
  assert.equal(rec1.documentType.typeVersion, '1.2');
  assert.match(rec1.header.uuid, /^[a-f0-9]{64}$/);
  assert.equal(rec2.header.previousUUID, rec1.header.uuid);

  // SSRF guard blocks non-official ETA hosts
  const unsafe = getEtaEnvConfig({ ETA_BASE_URL: 'https://evil.example.com', ETA_CLIENT_ID: 'x', ETA_CLIENT_SECRET: 'y' });
  assert.equal(unsafe.hostSafe, false);
  assert.equal(unsafe.credentialsConfigured, false);
});

test('HTTP routes: /api/eta/*, /api/hardware/*, cloud export counts, and perpetual+support license', async () => {
  const setup = await call('/api/setup', {
    method: 'POST',
    body: { businessName: 'دكان الاختبار', password: 'Strong-Password-2026', currency: 'جنيه', taxRate: 14 },
  });
  assert.equal(setup.status, 200);
  owner = jarOf(setup);

  await call('/api/users', { method: 'POST', jar: owner, body: { name: 'كاشير 1', role: 'cashier', pin: '5566' } });
  cashier = jarOf(await call('/api/login', { method: 'POST', body: { username: 'كاشير 1', password: '5566' } }));

  // Update ETA merchant readiness settings
  const setRes = await call('/api/settings', {
    method: 'PUT',
    jar: owner,
    body: {
      settings: {
        taxId: '987654321',
        etaActivityCode: '4711',
        etaGovernate: 'الجيزة',
        etaCity: 'الدقي',
        address: 'شارع التحرير',
        etaBranchId: '0',
        etaDeviceSerial: 'POS-01',
      },
    },
  });
  assert.equal(setRes.status, 200);

  // Create product matching PLU 00105 and create a sale
  const pRes = await call('/api/products', {
    method: 'POST',
    jar: owner,
    body: { name: 'كمون بلدي', sku: '00105', price: 200, cost: 120, stock: 10, etaCode: '6221000001051', etaUnitType: 'KGM' },
  });
  assert.equal(pRes.status, 200);
  const saleRes = await call('/api/sales', {
    method: 'POST',
    jar: owner,
    body: { items: [{ productId: pRes.body.product.id, qty: 1.5 }], method: 'cash', paid: 300 },
  });
  assert.equal(saleRes.status, 200);
  const saleId = saleRes.body.sale.id;

  // Hardware config & EAN-13 scale barcode parse route
  const first12 = '200010501250';
  const fullScale = `${first12}${ean13CheckDigit(first12)}`;
  const hwRes = await call('/api/hardware/parse-barcode', { method: 'POST', jar: owner, body: { code: fullScale } });
  assert.equal(hwRes.status, 200);
  assert.equal(hwRes.body.parsed.weightKg, 1.25);
  assert.equal(hwRes.body.matchedProduct.name, 'كمون بلدي');

  const cfgRes = await call('/api/hardware/config', { method: 'PUT', jar: owner, body: { printerMode: 'thermal58' } });
  assert.equal(cfgRes.status, 200);
  assert.equal(cfgRes.body.printerMode, 'thermal58');

  // ETA routes: owner only
  assert.equal((await call('/api/eta/status', { jar: cashier })).status, 403);
  const st = await call('/api/eta/status', { jar: owner });
  assert.equal(st.status, 200);
  assert.equal(st.body.readiness.ready, true);
  assert.equal(st.body.env.environment, 'sandbox');

  const val = await call('/api/eta/validate', { method: 'POST', jar: owner, body: { saleId, format: 'ereceipt' } });
  assert.equal(val.status, 200);
  assert.equal(val.body.valid, true);
  assert.equal(val.body.preview.documentType.typeVersion, '1.2');

  const q = await call('/api/eta/queue', { method: 'POST', jar: owner, body: { saleIds: [saleId], format: 'ereceipt' } });
  assert.equal(q.status, 200);
  assert.equal(q.body.queued, 1);
  assert.match(q.body.lastUuid, /^[a-f0-9]{64}$/);

  const expRec = await call('/api/eta/export?format=ereceipt', { jar: owner });
  assert.equal(expRec.status, 200);
  assert.equal(expRec.body.version, '1.2');
  assert.equal(expRec.body.count, 1);

  // Full cloud export summary includes sales, parties, expenses
  const cloudExp = await call('/api/cloud/export-summary', { jar: owner });
  assert.equal(cloudExp.status, 200);
  assert.ok(Array.isArray(cloudExp.body.products));
  assert.ok(Array.isArray(cloudExp.body.sales));
  assert.ok(Array.isArray(cloudExp.body.parties));
  assert.ok(Array.isArray(cloudExp.body.expenses));
  assert.equal(cloudExp.body.sales.length, 1);

  // Issue perpetual license with optional annual support contract
  const licIssue = await call('/api/vendor/licenses/issue', {
    method: 'POST',
    jar: owner,
    body: { customer: 'سوبر ماركت الأمل', plan: 'pro', duration: 'lifetime', price: 7900, includeSupport: true, supportPrice: 1500 },
  });
  assert.equal(licIssue.status, 201);
  assert.equal(licIssue.body.license.expires, null);
  assert.ok(licIssue.body.license.supportExpires);
  assert.equal(licIssue.body.license.supportPrice, 1500);

  // Verify trial license state exposes new fields cleanly
  const trialState = licenseState({ meta: { createdAt: new Date().toISOString() } });
  assert.equal(trialState.status, 'trial');
  assert.equal(trialState.isPerpetual, false);
  assert.equal(trialState.supportActive, false);
});
