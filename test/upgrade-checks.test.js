import test from 'node:test';
import assert from 'node:assert/strict';
import { dayIn, todayIn, resolveShopTimeZone } from '../src/day.js';
import { normalizeSignerBaseUrl, probeEtaSignerBridge } from '../src/eta-client.js';
import { isPostgresConfigured } from '../src/db/index.ts';

test('day.js: local Cairo day handles midnight-to-02:00 UTC boundary accurately', () => {
  // 2026-12-31T23:30:00Z is already 2027-01-01 01:30 in Africa/Cairo (UTC+2)
  assert.equal(dayIn('Africa/Cairo', '2026-12-31T23:30:00.000Z'), '2027-01-01');
  assert.equal(dayIn('UTC', '2026-12-31T23:30:00.000Z'), '2026-12-31');
  assert.match(todayIn('Africa/Cairo'), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(resolveShopTimeZone({ settings: { timeZone: 'Asia/Riyadh' } }), 'Asia/Riyadh');
  assert.equal(resolveShopTimeZone({}), 'Africa/Cairo');
});

test('eta-client: normalizeSignerBaseUrl prevents /sign/sign double-suffix', () => {
  assert.equal(normalizeSignerBaseUrl('http://127.0.0.1:8765/sign'), 'http://127.0.0.1:8765');
  assert.equal(normalizeSignerBaseUrl('http://127.0.0.1:8765/sign/'), 'http://127.0.0.1:8765');
  assert.equal(normalizeSignerBaseUrl('https://hsm.example.com/'), 'https://hsm.example.com');
  assert.equal(normalizeSignerBaseUrl('https://hsm.example.com'), 'https://hsm.example.com');
});

test('eta-client: probeEtaSignerBridge reports contract, notice, and live health result', async () => {
  const unconfigured = await probeEtaSignerBridge({ env: {}, data: { etaConfig: { signerMode: 'manual-review' } } });
  assert.equal(unconfigured.ok, false);
  assert.equal(unconfigured.contract.payloadFormat, 'CAdES-BES');
  assert.match(unconfigured.requirementNotice, /USB Token/);

  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    return new Response(JSON.stringify({ status: 'ok' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const healthy = await probeEtaSignerBridge({
    env: {},
    data: { etaConfig: { signerMode: 'external-signer-http', signerUrl: 'http://127.0.0.1:8765/sign' } },
    fetchImpl: fakeFetch,
  });
  assert.equal(healthy.ok, true);
  assert.equal(calls[0], 'http://127.0.0.1:8765/health');
});

test('db/index: isPostgresConfigured requires all four discrete SQL_* parameters', () => {
  assert.equal(isPostgresConfigured({}), false);
  assert.equal(isPostgresConfigured({ SQL_HOST: '/app/cloudsql/x', SQL_USER: 'u' }), false);
  assert.equal(
    isPostgresConfigured({
      SQL_HOST: '/app/cloudsql/x',
      SQL_USER: 'u',
      SQL_PASSWORD: 'p',
      SQL_DB_NAME: 'db',
    }),
    true
  );
});
