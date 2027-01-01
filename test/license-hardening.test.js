import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { ensureLicenseMeta, licenseState, checkStoreBinding, verifyRemoteLicense } from '../src/license.js';

test('ensureLicenseMeta sets stable storeCode, monotonic lastSeenAt, and valid HMAC seal', () => {
  const data = { meta: { secret: 'test-secret', createdAt: '2026-12-01T00:00:00.000Z' }, settings: {} };
  ensureLicenseMeta(data, Date.parse('2026-12-10T00:00:00.000Z'));
  assert.match(data.settings.storeCode, /^STR-[A-F0-9]{6}$/);
  assert.equal(data.meta.lastSeenAt, '2026-12-10T00:00:00.000Z');
  assert.ok(data.meta.licenseSeal && data.meta.licenseSeal.length === 64);

  const st = licenseState(data, Date.parse('2026-12-10T01:00:00.000Z'));
  assert.equal(st.status, 'trial');
  assert.equal(st.hardening.sealValid, true);
  assert.equal(st.hardening.clockTampered, false);
});

test('clock rollback > 24h invalidates trial and flags clockTampered', () => {
  const data = { meta: { secret: 'test-secret', createdAt: '2026-12-01T00:00:00.000Z' }, settings: {} };
  ensureLicenseMeta(data, Date.parse('2026-12-20T00:00:00.000Z'));
  // Move clock backwards by 5 days
  const st = licenseState(data, Date.parse('2026-12-15T00:00:00.000Z'));
  assert.equal(st.status, 'expired');
  assert.equal(st.clockTampered, true);
  assert.equal(st.daysLeft, 0);
});

test('store binding rejects mismatched storeCode keys', () => {
  const data = { settings: { storeCode: 'STR-AAA111' } };
  assert.equal(checkStoreBinding(data, { storeCode: 'STR-AAA111' }).bound, true);
  assert.equal(checkStoreBinding(data, { storeCode: 'STR-BBB222' }).bound, false);
  assert.equal(checkStoreBinding(data, {}).bound, true);
});

test('tampering with license metadata breaks HMAC integrity seal detection', () => {
  const data = { meta: { secret: 'test-secret', createdAt: '2026-12-01T00:00:00.000Z' }, settings: {} };
  ensureLicenseMeta(data, Date.parse('2026-12-10T00:00:00.000Z'));
  // Attacker pushes createdAt forward manually in JSON/DB dump
  data.meta.createdAt = '2026-12-09T00:00:00.000Z';
  const st = licenseState(data, Date.parse('2026-12-10T01:00:00.000Z'));
  assert.equal(st.hardening.sealValid, false);
});

test('verifyRemoteLicense reports unconfigured cleanly and calls remote endpoint when configured', async () => {
  const uncfg = await verifyRemoteLicense({ key: 'abc', storeCode: 'STR-1', env: {} });
  assert.equal(uncfg.configured, false);

  const mockFetch = async () => ({
    ok: true,
    json: async () => ({ valid: false, revoked: true }),
  });
  const res = await verifyRemoteLicense({
    key: 'abc',
    storeCode: 'STR-1',
    env: { LICENSE_SERVER_URL: 'https://licenses.example.com', NODE_ENV: 'production' },
    fetchImpl: mockFetch,
  });
  assert.equal(res.configured, true);
  assert.equal(res.ok, false);
  assert.equal(res.revoked, true);
});

test('random revocation ID check does not break normal state', () => {
  const data = { meta: { secret: crypto.randomBytes(16).toString('hex'), createdAt: new Date().toISOString() }, revokedLicenseIds: ['rev-1'] };
  const st = licenseState(data);
  assert.equal(st.status, 'trial');
  assert.equal(st.hardening.revocationCheck, true);
});
