import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { runScheduledBackup } from '../scripts/scheduled-backup.mjs';

test('scheduled-backup creates verified JSON + SQLite + SHA-256 manifest, copies offsite, and enforces retention', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sb-data-'));
  const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sb-bak-'));
  const offsiteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-sb-off-'));
  const app = createApp({ dataDir, env: { TRUST_PROXY: 'false' } });
  const base = `http://127.0.0.1:${await app.start(0)}`;

  try {
    const setup = await fetch(`${base}/api/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ businessName: 'متجر الجدولة', password: 'Sched-Strong-Password-2026' }),
    });
    assert.equal(setup.status, 200);
    const cookie = setup.headers.get('set-cookie').split(';')[0];
    const pRes = await fetch(`${base}/api/products`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'شاي أخضر', sku: 'TEA-1', barcode: '6220001112223', price: 35, cost: 20, stock: 12 }),
    });
    assert.ok([200, 201].includes(pRes.status));
    await app.stop();

    // Run 3 backups with retentionCount=2
    let last = null;
    for (let i = 0; i < 3; i++) {
      last = runScheduledBackup({ dataDir, backupDir, offsiteDir, retentionCount: 2 });
      assert.equal(last.ok, true);
      assert.equal(last.productsCount, 1);
      await new Promise((r) => setTimeout(r, 10));
    }

    // Both local & offsite retain strictly 2 backup prefixes (2 * 3 files = 6 files)
    const localFiles = fs.readdirSync(backupDir).sort();
    const offsiteFiles = fs.readdirSync(offsiteDir).sort();
    assert.equal(localFiles.length, 6, `Expected 6 local files, got ${localFiles.join(', ')}`);
    assert.deepEqual(offsiteFiles, localFiles);

    // Verify SHA-256 manifest matches bytes on offsite copy
    const manifest = fs.readFileSync(path.join(offsiteDir, `${last.prefix}.sha256`), 'utf8').trim().split('\n');
    assert.equal(manifest.length, 2);
    for (const line of manifest) {
      const [expectedHex, filename] = line.trim().split(/\s+/);
      const actualHex = crypto.createHash('sha256').update(fs.readFileSync(path.join(offsiteDir, filename))).digest('hex');
      assert.equal(actualHex, expectedHex, `Checksum mismatch for ${filename}`);
    }
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(backupDir, { recursive: true, force: true });
    fs.rmSync(offsiteDir, { recursive: true, force: true });
  }
});
