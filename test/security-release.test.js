import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSaasServer } from '../src/saas-server.js';

async function withShop(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-sec-'));
  const app = createSaasServer({ dataDir: dir, env: {} });
  const base = `http://127.0.0.1:${await app.start(0, '127.0.0.1')}`;
  const post = (url, body, headers = {}) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try { await fn({ base, post }); } finally { await app.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
}

test('a single shop does not expose the SaaS platform', () => withShop(async ({ post }) => {
  assert.equal((await post('/api/saas/admin/setup', { password: 'attacker-password-1' })).status >= 400, true);
  assert.equal((await post('/api/saas/signup', { slug: 'evilshop', password: 'attacker-password-1' })).status >= 400, true);
}));

test('another website cannot create the first owner account', () => withShop(async ({ post }) => {
  const res = await post('/api/setup', { password: 'Strong-Owner-Pass-2026' }, { origin: 'https://evil.example' });
  assert.equal(res.status, 403);
}));

test('parallel wrong passwords cannot pass the lockout', () => withShop(async ({ post }) => {
  assert.equal((await post('/api/setup', { password: 'Strong-Owner-Pass-2026' })).status, 200);
  const results = await Promise.all(Array.from({ length: 60 }, (_, i) => post('/api/login', { username: 'cashier', password: String(1000 + i) })));
  assert.ok(results.filter((r) => r.status === 401).length <= 10);
}));

test('server proof lets a paired phone recognise its shop', async () => {
  const { repServerProof } = await import('../src/rep-security.js');
  const crypto = await import('node:crypto');
  const tokenHash = crypto.createHash('sha256').update('dkrep_example').digest('hex');
  const data = { syncDevices: [{ id: 'repdev-1', repId: 'r1', tokenHash, revoked: false }] };
  const nonce = 'a'.repeat(32);
  assert.equal(repServerProof(data, 'repdev-1', nonce), crypto.createHmac('sha256', tokenHash).update(nonce).digest('hex'));
  assert.equal(repServerProof(data, 'repdev-2', nonce), null);
  assert.equal(repServerProof(data, 'repdev-1', 'short'), null);
});
