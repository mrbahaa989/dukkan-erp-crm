import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createApp } from '../src/app.js';

const json = { 'content-type': 'application/json' };

test('E2E backup & restore: online snapshot/restore revokes sessions and CLI restore recovers full DB accurately', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-br-e2e-'));
  const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-br-out-'));
  let app = createApp({ dataDir, env: { TRUST_PROXY: 'false' } });
  let base = `http://127.0.0.1:${await app.start(0)}`;

  try {
    // 1. Seed business data: product, customer, sale, employee
    const setup = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ businessName: 'متجر الاستعادة', password: 'Backup-Strong-Password-2026' }),
    });
    assert.equal(setup.status, 200);
    const cookie = setup.headers.get('set-cookie').split(';')[0];
    const authed = { ...json, cookie };

    const pRes = await fetch(`${base}/api/products`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ name: 'أرز بسمتي 5 كجم', sku: 'RICE-5', barcode: '6225000000012', price: 200, cost: 140, stock: 15 }),
    });
    const pid = (await pRes.json()).product.id;

    const cRes = await fetch(`${base}/api/books/parties`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ type: 'customer', name: 'محمود سعيد', phone: '01000000001' }),
    });
    const cid = (await cRes.json()).party.id;

    const s1 = await fetch(`${base}/api/sales`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ items: [{ productId: pid, qty: 3 }], method: 'cash', paid: 600, partyId: cid, clientId: 'br-sale-1' }),
    });
    assert.ok([200, 201].includes(s1.status));

    // 2. Take online manual backup + downloadable JSON & SQLite snapshot
    const manual = await fetch(`${base}/api/backups`, { method: 'POST', headers: authed, body: '{}' });
    assert.equal(manual.status, 201);
    const backupFile = (await manual.json()).file;
    assert.ok(backupFile.endsWith('.json'));

    const dbSnap = await fetch(`${base}/api/backup.db`, { headers: { cookie } });
    assert.equal(dbSnap.status, 200);
    assert.ok((await dbSnap.arrayBuffer()).byteLength > 4096);

    // 3. Mutate store after backup (extra sale that reduces stock from 12 -> 7)
    const s2 = await fetch(`${base}/api/sales`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ items: [{ productId: pid, qty: 5 }], method: 'cash', paid: 1000, clientId: 'br-sale-2' }),
    });
    assert.ok([200, 201].includes(s2.status));
    let prods = (await (await fetch(`${base}/api/products`, { headers: { cookie } })).json()).products;
    assert.equal(prods.find((p) => p.id === pid).stock, 7);

    // 4. Restore online backup -> must return relogin: true and revoke old session
    const restored = await fetch(`${base}/api/restore`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ file: backupFile }),
    });
    assert.equal(restored.status, 200);
    const rJson = await restored.json();
    assert.equal(rJson.ok, true);
    assert.equal(rJson.relogin, true);
    assert.equal(rJson.sales, 1);

    const checkOldSess = await (await fetch(`${base}/api/session`, { headers: { cookie } })).json();
    assert.equal(checkOldSess.authed, false, 'Restore must revoke pre-restore server sessions');

    // Login again and verify exact state restored & books healthy
    const login = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'owner', password: 'Backup-Strong-Password-2026' }),
    });
    assert.equal(login.status, 200);
    const freshCookie = login.headers.get('set-cookie').split(';')[0];
    prods = (await (await fetch(`${base}/api/products`, { headers: { cookie: freshCookie } })).json()).products;
    assert.equal(prods.find((p) => p.id === pid).stock, 12);
    const health = await (await fetch(`${base}/api/books/health`, { headers: { cookie: freshCookie } })).json();
    assert.equal(health.ok, true);

    // 5. Stop server and verify offline CLI backup -> wipe DB -> CLI restore -> check -> restart server
    await app.stop();
    app = null;

    const toolEnv = { ...process.env, DATA_DIR: dataDir, BACKUP_DIR: backupDir };
    execFileSync(process.execPath, ['scripts/backup-tool.js', 'backup'], { env: toolEnv, stdio: 'pipe' });
    execFileSync(process.execPath, ['scripts/backup-tool.js', 'check'], { env: toolEnv, stdio: 'pipe' });

    // Simulate total loss of primary DB files
    for (const f of ['dukkan.db', 'dukkan.db-wal', 'dukkan.db-shm', 'dukkan.json']) {
      fs.rmSync(path.join(dataDir, f), { force: true });
    }
    execFileSync(process.execPath, ['scripts/backup-tool.js', 'restore'], { env: toolEnv, stdio: 'pipe' });
    execFileSync(process.execPath, ['scripts/backup-tool.js', 'check'], { env: toolEnv, stdio: 'pipe' });

    // Restart app on restored database and confirm everything matches
    app = createApp({ dataDir, env: { TRUST_PROXY: 'false' } });
    base = `http://127.0.0.1:${await app.start(0)}`;
    const postLogin = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ username: 'owner', password: 'Backup-Strong-Password-2026' }),
    });
    assert.equal(postLogin.status, 200);
    const pc = postLogin.headers.get('set-cookie').split(';')[0];
    const postProds = (await (await fetch(`${base}/api/products`, { headers: { cookie: pc } })).json()).products;
    assert.equal(postProds.find((p) => p.id === pid).stock, 12);
    const postSales = (await (await fetch(`${base}/api/sales`, { headers: { cookie: pc } })).json()).sales;
    assert.equal(postSales.length, 1);
    const postHealth = await (await fetch(`${base}/api/books/health`, { headers: { cookie: pc } })).json();
    assert.equal(postHealth.ok, true);
  } finally {
    if (app) await app.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
});
