import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createApp } from '../src/app.js';
import { clientIp } from '../src/http.js';
import { BackoffLimiter, parseCookies } from '../src/auth.js';
import { writeSnapshot } from '../src/backups-helper.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dk-sec-'));
const req = (peer, xff) => ({ socket: { remoteAddress: peer }, headers: xff ? { 'x-forwarded-for': xff } : {} });

test('a forged X-Forwarded-For cannot choose the client address', () => {
  assert.equal(clientIp(req('127.0.0.1', '127.0.0.1, 203.0.113.9'), true), '203.0.113.9');
  assert.equal(clientIp(req('192.168.1.7', '1.2.3.4'), 'loopback'), '192.168.1.7');
  assert.equal(clientIp(req('198.51.100.2', '1.2.3.4'), true), '198.51.100.2');
});

test('first-time setup cannot be claimed through a tunnel or proxy', async () => {
  const app = createApp({ dataDir: tmp(), env: { TRUST_PROXY: 'loopback' }, setupToken: '' });
  const port = await app.start(0, '127.0.0.1');
  try {
    for (const headers of [{ 'x-forwarded-for': '127.0.0.1, 203.0.113.9' }, { 'cf-connecting-ip': '203.0.113.9' }]) {
      const r = await fetch(`http://127.0.0.1:${port}/api/setup`, {
        method: 'POST', headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ password: 'attacker-pass' }),
      });
      assert.equal(r.status, 403);
    }
  } finally { await app.stop(); }
});

test('flooding made-up names does not erase the lock on a real account', () => {
  const l = new BackoffLimiter({ freeAttempts: 2 });
  l.record('owner'); l.record('owner');
  for (let i = 0; i < 12000; i++) l.record(`junk${i}`);
  assert.ok(l.blocked('owner'));
});

test('a malformed cookie does not throw', () => {
  assert.equal(parseCookies('a=%E0%A4%A; b=1').b, '1');
});

test('backups are mirrored, and recover.mjs restores a damaged database', async () => {
  const dir = tmp();
  const mirror = tmp();
  const app = createApp({ dataDir: dir, env: {}, setupToken: '' });
  app.data.admin = { salt: 'a', hash: 'b' };
  app.data.products.push({ id: 'p1', name: 'x', sku: 'x', stock: 1, price: 1, cost: 1 });
  const name = writeSnapshot(path.join(dir, 'backups'), app.data, 'manual', { mirrorDir: mirror });
  assert.ok(fs.existsSync(path.join(mirror, name)));
  await app.stop();
  for (const f of ['dukkan.db-wal', 'dukkan.db-shm']) fs.rmSync(path.join(dir, f), { force: true });
  fs.writeFileSync(path.join(dir, 'dukkan.db'), 'garbage'.repeat(1000));
  const run = spawnSync(process.execPath, ['scripts/recover.mjs', dir], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const again = createApp({ dataDir: dir, env: {}, setupToken: '' });
  assert.equal(again.data.products.length, 1);
  await again.stop();
});

test('rep pairing QR carries the public address and the app download works', async () => {
  const dir = tmp();
  const apk = path.join(dir, 'rep.apk');
  fs.writeFileSync(apk, 'apk-bytes');
  const app = createApp({ dataDir: dir, env: { PUBLIC_URL: 'https://shop1.example.com', REP_APK_FILE: apk }, setupToken: '' });
  const port = await app.start(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const json = { 'content-type': 'application/json' };
  try {
    const setup = await fetch(`${base}/api/setup`, { method: 'POST', headers: json, body: JSON.stringify({ password: 'Strong-Test-Password-2026' }) });
    const headers = { ...json, cookie: setup.headers.get('set-cookie').split(';')[0] };
    const post = async (url, body) => (await fetch(base + url, { method: 'POST', headers, body: JSON.stringify(body) })).json();
    const { user } = await post('/api/users', { name: 'مندوب', pin: '482915', role: 'sales_rep' });
    const created = await post('/api/reps', { name: 'مندوب', userId: user.id });
    const repId = created.rep?.id || created.id || app.data.repProfiles[0]?.id;
    const out = await post(`/api/reps/${repId}/pair`, { baseUrl: base });
    assert.equal(JSON.parse(out.qrPayload).u, 'https://shop1.example.com');
    assert.equal(out.appUrl, 'https://shop1.example.com/downloads/dukkan-rep.apk');
    assert.equal(await (await fetch(`${base}/downloads/dukkan-rep.apk`)).text(), 'apk-bytes');
    // the phone claims through the tunnel, as the Android app does (no cookie, no Origin)
    const claim = await fetch(`${base}/api/rep/pair/claim`, { method: 'POST', headers: { ...json, 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify({ code: out.code, pin: '482915' }) });
    const paired = await claim.json();
    assert.equal(claim.status, 200, paired.error);
    const basics = await fetch(`${base}/api/basics`, { headers: { 'x-rep-device-token': paired.deviceToken } });
    assert.equal(basics.status, 200);
  } finally { await app.stop(); }
});
