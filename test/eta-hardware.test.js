import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  canonicalizeEtaDocument,
  signEtaDocument,
  buildEtaInvoice,
  buildEtaCreditNote,
  submitEtaBatch,
  pollEtaSubmission,
} from '../src/eta.js';
import { buildEscPosTestTicket, CMD } from '../src/escpos.js';

const sampleSettings = {
  businessName: 'متجر النور',
  taxId: '123456789',
  etaActivityCode: '4711',
  etaGovernate: 'Cairo',
  etaCity: 'Nasr City',
  address: '10 شارع عباس العقاد',
  etaBranchId: '0',
  taxRate: 14,
  taxIncluded: true,
};

const sampleSale = {
  no: 105,
  at: '2026-12-20T10:00:00.000Z',
  customer: 'عميل نقدي',
  method: 'cash',
  items: [{ productId: 'p1', name: 'زيت 1 لتر', qty: 2, price: 57 }],
  discount: 0,
  tax: 14,
  total: 114,
};

test('ETA canonicalizer outputs deterministic uppercase property serialization', () => {
  const c = canonicalizeEtaDocument({ issuer: { id: '123', name: 'Al Noor' }, totalAmount: 114 });
  assert.equal(c, '"ISSUER""ID""123""NAME""Al Noor""TOTALAMOUNT""114"');
});

test('ETA credit note sets documentType C and references original UUID', () => {
  const map = new Map([['p1', { barcode: '6221000000011' }]]);
  const cn = buildEtaCreditNote(sampleSale, sampleSettings, map, 'orig-uuid-123');
  assert.equal(cn.documentType, 'C');
  assert.equal(cn.internalID, 'CN-105');
  assert.deepEqual(cn.references, ['orig-uuid-123']);
});

test('ETA production gate refuses unsigned e-invoices with HTTP 422', async () => {
  const map = new Map([['p1', { barcode: '6221000000011' }]]);
  const inv = buildEtaInvoice(sampleSale, sampleSettings, map);
  const res = await submitEtaBatch({
    documents: [inv],
    format: 'einvoice',
    env: {
      ETA_ID_URL: 'https://id.eta.gov.eg',
      ETA_BASE_URL: 'https://api.invoicing.eta.gov.eg',
      ETA_CLIENT_ID: 'cid',
      ETA_CLIENT_SECRET: 'csec',
    },
    fetchImpl: async () => { throw new Error('Should not hit network when unsigned'); },
  });
  assert.equal(res.ok, false);
  assert.equal(res.status, 422);
  assert.match(res.error, /توقيع إلكتروني/);
});

test('ETA signer bridge signs via external HTTP PKCS#11 agent and submits signed invoice', async () => {
  const map = new Map([['p1', { barcode: '6221000000011' }]]);
  const inv = buildEtaInvoice(sampleSale, sampleSettings, map);
  const calls = [];
  const mockFetch = async (url, opts) => {
    calls.push({ url, body: opts?.body });
    if (url.endsWith('/sign')) {
      return { ok: true, json: async () => ({ signature: 'BASE64_CADES_SIG==' }) };
    }
    if (url.endsWith('/connect/token')) {
      return { ok: true, json: async () => ({ access_token: 'tok-123' }) };
    }
    if (url.includes('/documentsubmissions/')) {
      const sent = JSON.parse(opts.body);
      assert.equal(sent.documents[0].signatures[0].value, 'BASE64_CADES_SIG==');
      return { ok: true, json: async () => ({ submissionId: 'SUB-999', acceptedDocuments: [{}], rejectedDocuments: [] }) };
    }
    if (url.includes('/documentSubmissions/SUB-999')) {
      return { ok: true, json: async () => ({ overallStatus: 'Valid', documentSummary: [{ status: 'Valid' }] }) };
    }
    throw new Error('Unexpected URL: ' + url);
  };
  const env = {
    ETA_ID_URL: 'https://id.eta.gov.eg',
    ETA_BASE_URL: 'https://api.invoicing.eta.gov.eg',
    ETA_CLIENT_ID: 'cid',
    ETA_CLIENT_SECRET: 'csec',
    ETA_SIGNER_URL: 'http://127.0.0.1:17777',
    ETA_SIGNER_TOKEN: 'local-agent-tok',
  };
  const res = await submitEtaBatch({ documents: [inv], format: 'einvoice', env, fetchImpl: mockFetch });
  assert.equal(res.ok, true);
  assert.equal(res.signed, true);
  assert.equal(res.submissionId, 'SUB-999');

  const polled = await pollEtaSubmission({ submissionId: 'SUB-999', env, fetchImpl: mockFetch });
  assert.equal(polled.ok, true);
  assert.equal(polled.overallStatus, 'Valid');
});

test('ETA PEM key signer produces verifiable RSA-SHA256 signature', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-eta-pem-'));
  const keyPath = path.join(dir, 'eseal.key');
  const certPath = path.join(dir, 'eseal.pem');
  fs.writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  fs.writeFileSync(certPath, 'CERT-PLACEHOLDER');
  try {
    const doc = { issuer: { id: '123456789' }, totalAmount: 114 };
    const signed = await signEtaDocument(doc, { env: { ETA_ESEAL_KEY_PATH: keyPath, ETA_ESEAL_CERT_PATH: certPath } });
    assert.equal(signed.ok, true);
    assert.equal(signed.mode, 'pem-eseal');
    const sigBuf = Buffer.from(signed.signedDocument.signatures[0].value, 'base64');
    const ok = crypto.verify('sha256', Buffer.from(canonicalizeEtaDocument(doc), 'utf8'), publicKey, sigBuf);
    assert.equal(ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ESC/POS builder outputs valid init, QR, cut, and cash drawer pulse commands for 80mm & 58mm', () => {
  const t80 = buildEscPosTestTicket({ businessName: 'DUKKAN ERP', printerMode: 'thermal', openDrawer: true });
  assert.equal(t80.lineWidth, 48);
  assert.equal(t80.commands.cut, true);
  assert.equal(t80.commands.cashDrawerPulse, true);
  assert.equal(t80.buffer[0], CMD.INIT[0]);
  assert.equal(t80.buffer[1], CMD.INIT[1]);
  assert.ok(t80.buffer.includes(Buffer.from(CMD.CUT_PARTIAL)));
  assert.ok(t80.buffer.includes(Buffer.from(CMD.DRAWER_KICK_PIN2)));

  const t58 = buildEscPosTestTicket({ printerMode: 'thermal58', openDrawer: false });
  assert.equal(t58.lineWidth, 32);
  assert.equal(t58.commands.cashDrawerPulse, false);
  assert.ok(!t58.buffer.includes(Buffer.from(CMD.DRAWER_KICK_PIN2)));
});
