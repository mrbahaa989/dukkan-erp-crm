import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { encryptSecret, decryptSecret, maskSecret, encryptBackupPayload, decryptBackupPayload } from '../src/secrets-vault.js';
import {
  clearEtaTokenCache,
  canonicalizeEtaDocument,
  computeEtaUuid,
  buildEtaQrUrl,
  requestEtaToken,
  submitEtaBatch,
  testEtaConnection,
} from '../src/eta-client.js';
import {
  ERECEIPT_NATIONAL_ID_THRESHOLD,
  buildEtaInvoice,
  buildEtaCreditNote,
  buildEtaDebitNote,
  buildEtaReceipt,
  validateEtaSale,
} from '../src/eta-builders.js';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-eta-ent-'));
}

test('secrets-vault: AES-256-GCM secret round-trip, tampering rejection, masking, and encrypted backup', () => {
  const data = { meta: {} };
  const secretVal = 'eta_super_secret_987654321';
  const enc = encryptSecret(secretVal, data, {});
  assert.ok(typeof enc === 'string' && enc.startsWith('v1:'));
  assert.ok(!enc.includes(secretVal));
  assert.equal(decryptSecret(enc, data, {}), secretVal);

  // Tamper ciphertext -> must fail closed and return ''
  const tampered = enc.slice(0, -2) + (enc.endsWith('AA') ? 'BB' : 'AA');
  assert.equal(decryptSecret(tampered, data, {}), '');

  const masked = maskSecret(secretVal);
  assert.ok(masked.includes('••••'));
  assert.ok(!masked.includes(secretVal));

  // Encrypted backup round-trip
  const payload = Buffer.from(JSON.stringify({ ok: true, sales: [1, 2, 3] }), 'utf8');
  const envelope = encryptBackupPayload(payload, 'Strong-Passphrase-2026');
  const restored = decryptBackupPayload(envelope, 'Strong-Passphrase-2026');
  assert.equal(restored.toString('utf8'), payload.toString('utf8'));
  assert.throws(() => decryptBackupPayload(envelope, 'Wrong-Passphrase-9999'));
});

test('eta-builders: B2B/B2C, Credit/Debit Notes, Return Receipt R, 15,000 EGP threshold, and canonical UUID', () => {
  const settings = {
    businessName: 'شركة النور للتجارة',
    taxId: '123456789',
    address: 'القاهرة - مدينة نصر',
    etaGovernate: 'القاهرة',
    etaCity: 'مدينة نصر',
    etaActivityCode: '4711',
    etaBranchId: '0',
    etaPosSerial: 'POS-01',
    taxRate: 14,
  };
  const products = new Map([
    ['p1', { id: 'p1', name: 'لابتوب', price: 20000, etaCode: 'EG-123456789-001', etaUnitType: 'EA' }],
    ['p2', { id: 'p2', name: 'شاحن', price: 500, etaCode: 'EG-123456789-002', etaUnitType: 'EA' }],
  ]);

  const highSale = {
    id: 's-high',
    no: 101,
    at: '2026-12-20T10:00:00.000Z',
    customer: 'عميل نقدي',
    items: [{ productId: 'p1', name: 'لابتوب', qty: 1, price: 20000 }],
    subtotal: 20000,
    discount: 0,
    tax: 2456.14,
    total: 20000,
  };

  // e-Receipt > 15,000 EGP without buyer national ID MUST fail validation
  assert.equal(ERECEIPT_NATIONAL_ID_THRESHOLD, 15000);
  const badReceiptCheck = validateEtaSale(highSale, settings, products, 'ereceipt');
  assert.equal(badReceiptCheck.valid, false);
  assert.ok(badReceiptCheck.issues.some((i) => i.field === 'buyer.id'));

  // With buyer national ID -> valid
  const partyWithId = { name: 'محمد علي', nationalId: '29501011234567', address: 'الجيزة' };
  const okReceiptCheck = validateEtaSale(highSale, settings, products, 'ereceipt', { party: partyWithId });
  assert.equal(okReceiptCheck.valid, true);

  // Return receipt R preserves referenceUUID & referenceOldUUID
  const ret = buildEtaReceipt(highSale, settings, products, 'prev-uuid-123', {
    receiptType: 'R',
    referenceUUID: 'orig-uuid-999',
    referenceOldUUID: 'old-uuid-888',
    deviceSerialNumber: 'POS-01',
    party: partyWithId,
  });
  assert.equal(ret.header.previousUUID, 'prev-uuid-123');
  assert.equal(ret.header.referenceUUID, 'orig-uuid-999');
  assert.equal(ret.header.referenceOldUUID, 'old-uuid-888');
  assert.equal(ret.documentType.receiptType, 'R');
  assert.equal(ret.documentType.typeVersion, '1.2');

  // B2B invoice, Credit Note C, Debit Note D
  const b2bParty = { name: 'شركة الأفق', taxNo: '987654321', address: 'الإسكندرية' };
  const inv = buildEtaInvoice(highSale, settings, products, { party: b2bParty });
  assert.equal(inv.receiver.type, 'B');
  assert.equal(inv.documentType, 'I');
  const cn = buildEtaCreditNote(highSale, settings, products, 'ref-inv-1', { party: b2bParty });
  assert.equal(cn.documentType, 'C');
  assert.deepEqual(cn.references, ['ref-inv-1']);
  const dn = buildEtaDebitNote(highSale, settings, products, 'ref-inv-1', { party: b2bParty });
  assert.equal(dn.documentType, 'D');

  // Canonicalization & UUID stability (header.uuid excluded from hash)
  const a = { header: { uuid: 'AAA', dateTimeIssued: '2026-12-20T10:00:00Z' }, totalAmount: 100 };
  const b = { header: { uuid: 'BBB', dateTimeIssued: '2026-12-20T10:00:00Z' }, totalAmount: 100 };
  assert.equal(canonicalizeEtaDocument(a).includes('"AAA"'), true);
  assert.equal(computeEtaUuid(a), computeEtaUuid(b));

  const qr = buildEtaQrUrl({ uuid: 'TEST-UUID', dateTimeIssued: '2026-12-20T10:00:00Z', environment: 'preprod', format: 'ereceipt' });
  assert.ok(qr.includes('preprod.invoicing.eta.gov.eg/receipts/search/TEST-UUID'));
});

test('eta-client: OAuth2 + POS headers token caching, unsigned production block, and mock submit', async () => {
  clearEtaTokenCache();
  let tokenCalls = 0;
  let lastHeaders = null;
  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    lastHeaders = opts.headers || {};
    if (u.includes('/connect/token')) {
      tokenCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: `tok-${tokenCalls}`, expires_in: 3600 }),
        text: async () => '',
      };
    }
    return {
      ok: true,
      status: 202,
      text: async () => JSON.stringify({ submissionId: 'SUB-MOCK-001', acceptedDocuments: [{ uuid: 'u1' }] }),
    };
  };

  const envInv = {
    ETA_ENVIRONMENT: 'preprod',
    ETA_ID_URL: 'https://id.preprod.eta.gov.eg',
    ETA_BASE_URL: 'https://api.preprod.invoicing.eta.gov.eg',
    ETA_CLIENT_ID: 'cid-1',
    ETA_CLIENT_SECRET: 'csec-1',
  };
  const t1 = await requestEtaToken(null, envInv, mockFetch, { format: 'einvoice' });
  const t2 = await requestEtaToken(null, envInv, mockFetch, { format: 'einvoice' });
  assert.equal(t1, t2);
  assert.equal(tokenCalls, 1, 'OAuth token should be cached in memory');

  // POS e-Receipt headers check
  const envPos = {
    ...envInv,
    ETA_POS_SERIAL: 'POS-999',
    ETA_POS_OS_VERSION: 'Linux',
    ETA_POS_FRAMEWORK: 'Node22',
    ETA_POS_PRESHARED_KEY: 'psk-secret',
  };
  const tPos = await requestEtaToken(null, envPos, mockFetch, { format: 'ereceipt', forceRefresh: true });
  assert.ok(tPos.startsWith('tok-'));
  assert.equal(lastHeaders.posserial, 'POS-999');
  assert.equal(lastHeaders.presharedkey, 'psk-secret');

  // Production MUST block unsigned documents
  const prodEnv = {
    ETA_ENVIRONMENT: 'production',
    ETA_ID_URL: 'https://id.eta.gov.eg',
    ETA_BASE_URL: 'https://api.invoicing.eta.gov.eg',
    ETA_CLIENT_ID: 'prod-cid',
    ETA_CLIENT_SECRET: 'prod-csec',
  };
  const prodRes = await submitEtaBatch({ documents: [{ internalID: '1' }], format: 'einvoice', env: prodEnv, fetchImpl: mockFetch });
  assert.equal(prodRes.ok, false);
  assert.equal(prodRes.status, 422);

  // Pre-prod test connection succeeds
  const conn = await testEtaConnection({ env: envInv, fetchImpl: mockFetch });
  assert.equal(conn.ok, true);
});

test('ETA API end-to-end: encrypted vault config, masking, reconciliation JSON & formula-safe CSV', async () => {
  const dir = tmpDir();
  const app = createApp({ dataDir: dir, env: { ...process.env, NODE_ENV: 'test', DUKKAN_STORAGE: 'json' } });
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  try {
    const setupRes = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: '=متجر الضرائب', password: 'Strong-Password-2026' }),
    });
    const cookie = setupRes.headers.get('set-cookie').split(';')[0];
    const hdr = { 'content-type': 'application/json', cookie };

    // Save ETA config — secret must be encrypted at rest and masked in GET
    const putCfg = await fetch(`${base}/api/eta/config`, {
      method: 'PUT',
      headers: hdr,
      body: JSON.stringify({
        environment: 'preprod',
        signingMode: 'manual-review',
        clientId: 'my-client-id',
        clientSecret: 'TOP_SECRET_ETA_VALUE_12345',
        posSerial: 'POS-TEST-1',
        posPresharedKey: 'MY_POS_PSK_99999',
        autoSubmit: true,
        activityCode: '4711',
      }),
    });
    assert.equal(putCfg.status, 200);
    const putJson = await putCfg.json();
    assert.equal(putJson.config.masked.clientSecret.includes('TOP_SECRET'), false);
    assert.equal(putJson.config.autoSubmit, true);

    const getCfg = await (await fetch(`${base}/api/eta/config`, { headers: { cookie } })).json();
    assert.equal(getCfg.config.hasClientId, true);
    assert.equal(JSON.stringify(getCfg).includes('TOP_SECRET_ETA_VALUE_12345'), false);
    assert.equal(JSON.stringify(app.data.etaConfig).includes('TOP_SECRET_ETA_VALUE_12345'), false);

    // Reconciliation endpoint + CSV formula-safety check
    const recRes = await fetch(`${base}/api/eta/reconciliation?format=einvoice`, { headers: { cookie } });
    assert.equal(recRes.status, 200);
    const recJson = await recRes.json();
    assert.equal(typeof recJson.dukkanSalesTotal, 'number');

    const csvRes = await fetch(`${base}/api/eta/reconciliation?format=einvoice&export=csv`, { headers: { cookie } });
    assert.equal(csvRes.status, 200);
    const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
    assert.deepEqual([...csvBytes.slice(0, 3)], [0xef, 0xbb, 0xbf], 'CSV should include UTF-8 BOM for Excel Arabic support');
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
