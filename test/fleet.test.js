import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPanel } from '../vendor/panel.mjs';
import { createFleet } from '../src/fleet.js';

test('a shop reports to the panel and follows its subscription', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-fleet-'));
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const panel = createPanel({ password: 'panel-test-password', privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }), dataFile: path.join(dir, 'panel.json') });
  await new Promise((r) => panel.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${panel.address().port}`;
  const read = (key) => {
    const [body, sig] = String(key).split('.');
    return crypto.verify(null, Buffer.from(body), publicKey, Buffer.from(sig, 'base64url')) ? JSON.parse(Buffer.from(body, 'base64url').toString()) : null;
  };
  try {
    let cookie = '';
    const owner = async (url, body) => {
      const res = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', cookie }, body: body && JSON.stringify(body) });
      cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
      return { status: res.status, data: await res.json() };
    };
    assert.equal((await owner('/shops')).status, 401);
    assert.equal((await owner('/login', { password: 'wrong' })).status, 401);
    await owner('/login', { password: 'panel-test-password' });
    const { token } = (await owner('/shops', { name: 'محل تجربة', plan: 'monthly' })).data;

    const data = { settings: { storeCode: 'STR-ABC123' }, meta: {}, sales: [] };
    const fleet = createFleet({ data, env: { FLEET_URL: base, FLEET_TOKEN: token }, save() {}, version: '1', listBackups: () => [], read });
    await fleet.beat();
    const first = read(data.license.key);
    assert.equal(first.storeCode, 'STR-ABC123');
    assert.ok(Date.parse(first.expires) > Date.now());

    const shop = (await owner('/shops')).data.shops[0];
    assert.equal(shop.tokenHash, undefined);
    assert.ok(shop.lastSeen);

    await owner(`/shops/${shop.id}/stop`, {});
    await fleet.beat();
    assert.ok(data.revokedLicenseIds.includes(first.id));

    await owner(`/shops/${shop.id}/resume`, {});
    await fleet.beat();
    assert.notEqual(read(data.license.key).id, first.id);

    // The same token from another installation is refused.
    const copy = createFleet({ data: { settings: { storeCode: 'STR-OTHER1' }, meta: {} }, env: { FLEET_URL: base, FLEET_TOKEN: token }, save() {}, version: '1', listBackups: () => [], read });
    await assert.rejects(copy.beat(), /409/);
  } finally {
    await new Promise((r) => panel.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reporting stays off without a token or over plain HTTP to another machine', () => {
  const make = (env) => createFleet({ data: {}, env, save() {}, version: '1', listBackups: () => [] });
  assert.equal(make({}).enabled, false);
  assert.equal(make({ FLEET_URL: 'http://panel.example.com', FLEET_TOKEN: 'x' }).enabled, false);
  assert.equal(make({ FLEET_URL: 'https://panel.example.com', FLEET_TOKEN: 'x' }).enabled, true);
});
