import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { createLogger, generateRequestId, maskPhone, redactSensitive } from '../src/logger.js';
import { reconcileTotals, summarizeSnapshotTotals } from '../src/pg-reconcile.js';

test('logger masks Egyptian/international phones, secrets, bearer tokens, and circular refs', () => {
  assert.equal(maskPhone('+201012345678'), '***5678');
  assert.equal(maskPhone('123'), '[REDACTED]');

  const payload = {
    phone: '01098765432',
    password: 'super-secret-password',
    apiKey: 'AIzaSyExampleKey',
    authorization: 'Bearer abc.def.ghi',
    nested: { note: 'Call 01234567890 with Bearer tok_xyz_123' },
  };
  payload.self = payload;

  const lines = [];
  const logger = createLogger({ service: 'test', write: (line) => lines.push(line) });
  logger.warn('crm.send', payload);

  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0]);
  assert.equal(parsed.level, 'warn');
  assert.equal(parsed.event, 'crm.send');
  assert.equal(parsed.phone, '***5432');
  assert.equal(parsed.password, '[REDACTED]');
  assert.equal(parsed.apiKey, '[REDACTED]');
  assert.equal(parsed.authorization, '[REDACTED]');
  assert.equal(parsed.nested.note.includes('01234567890'), false);
  assert.equal(parsed.nested.note.includes('tok_xyz_123'), false);
  assert.equal(parsed.nested.note.includes('***7890'), true);
  assert.equal(parsed.nested.note.includes('Bearer [REDACTED]'), true);
  assert.equal(parsed.self, '[CIRCULAR]');

  const errObj = redactSensitive(new Error('Failed reaching +201555512345'));
  assert.equal(errObj.message.includes('201555512345'), false);
  assert.equal(errObj.message.includes('***2345'), true);
});

test('generateRequestId preserves safe IDs and replaces invalid ones', () => {
  assert.equal(generateRequestId('req_123456-abc'), 'req_123456-abc');
  const bad = generateRequestId('bad id!\r\n');
  assert.match(bad, /^[0-9a-f-]{36}$/i);
  const empty = generateRequestId('');
  assert.match(empty, /^[0-9a-f-]{36}$/i);
});

test('pg-reconcile summarizes snapshot totals and detects parity vs drift accurately', () => {
  const snapshot = {
    products: [{ id: 'p1' }, { id: 'p2' }],
    parties: [{ id: 'c1' }],
    sales: [
      { id: 's1', total: 114, tax: 14, refunded: false },
      { id: 's2', total: 228, tax: 28, refunded: false },
      { id: 's3', total: 999, tax: 99, refunded: true },
    ],
    expenses: [
      { id: 'e1', amount: 50, voided: false },
      { id: 'e2', amount: 300, voided: true },
    ],
    deals: [{ id: 'd1' }],
    quotes: [{ id: 'q1' }, { id: 'q2' }],
    crmConsents: [{ phoneKey: '101234567' }],
    crmTasks: [{ id: 't1' }],
    crmCampaigns: [{ id: 'camp1' }],
    crmLoyaltyLedger: [{ id: 'l1' }, { id: 'l2' }],
  };

  const local = summarizeSnapshotTotals(snapshot);
  assert.deepEqual(local, {
    productsCount: 2,
    partiesCount: 1,
    salesCount: 3,
    refundedCount: 1,
    grossTotal: 342,
    vatTotal: 42,
    netRevenue: 300,
    expensesTotal: 50,
    dealsCount: 1,
    quotesCount: 2,
    consentsCount: 1,
    tasksCount: 1,
    campaignsCount: 1,
    loyaltyEntriesCount: 2,
  });

  const matched = reconcileTotals(local, { ...local });
  assert.equal(matched.ok, true);
  assert.equal(matched.mismatches.length, 0);

  const drifted = reconcileTotals(local, { ...local, grossTotal: 340, vatTotal: 40, loyaltyEntriesCount: 1 });
  assert.equal(drifted.ok, false);
  assert.equal(drifted.mismatches.length, 3);
  assert.equal(drifted.deltas.grossTotal, -2);
  assert.equal(drifted.deltas.vatTotal, -2);
  assert.equal(drifted.deltas.loyaltyEntriesCount, -1);
});

test('HTTP server exposes /health/live, /health/ready, x-request-id, and guards /api/pg/reconcile', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-obs-'));
  const app = createApp({ dataDir: dir, env: { ...process.env, SQL_HOST: '' } });
  const port = await app.start(0, '127.0.0.1');
  try {
    const base = `http://127.0.0.1:${port}`;

    const liveRes = await fetch(`${base}/health/live`, { headers: { 'x-request-id': 'trace_998877' } });
    assert.equal(liveRes.status, 200);
    assert.equal(liveRes.headers.get('x-request-id'), 'trace_998877');
    const live = await liveRes.json();
    assert.equal(live.ok, true);

    const readyRes = await fetch(`${base}/health/ready`);
    assert.equal(readyRes.status, 200);
    assert.ok(readyRes.headers.get('x-request-id'));
    const ready = await readyRes.json();
    assert.equal(ready.ok, true);
    assert.equal(ready.postgres.configured, false);

    const unauth = await fetch(`${base}/api/pg/reconcile`, { method: 'POST' });
    assert.equal(unauth.status, 401);

    const setupRes = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        businessName: 'متجر اختبار الرصد',
        businessType: 'supermarket',
        password: 'Strong-Test-Password-2026',
        lang: 'ar',
      }),
    });
    assert.equal(setupRes.status, 200);
    const setCookie = setupRes.headers.get('set-cookie') || '';
    const sessionCookie = setCookie.split(';')[0];

    const notCfg = await fetch(`${base}/api/pg/reconcile`, {
      method: 'POST',
      headers: {
        cookie: sessionCookie,
        'content-type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(notCfg.status, 503);
  } finally {
    await app.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
