import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('server starts on the Android Node runtime without Intl', () => {
  const script = `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import os from 'node:os';
    import path from 'node:path';
    import http from 'node:http';
    globalThis.Intl = undefined;
    process.env.TZ = 'Africa/Cairo';
    const { dayIn, hourIn } = await import('./src/day.js');
    assert.equal(dayIn('Africa/Cairo', '2026-01-10T22:00:00.000Z'), '2026-01-11');
    assert.equal(hourIn('Africa/Cairo', '2026-01-10T22:00:00.000Z'), 0);
    assert.equal(dayIn('UTC', '2026-01-10T22:00:00.000Z'), '2026-01-10');
    assert.equal(hourIn('UTC', '2026-01-10T22:00:00.000Z'), 22);
    const { createSaasServer } = await import('./src/saas-server.js');
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-no-intl-'));
    const app = createSaasServer({ dataDir, env: { ...process.env, DUKKAN_STORAGE: 'json', HOST: '127.0.0.1' } });
    try {
      const port = await app.start(0, '127.0.0.1');
      const status = await new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: '/health' }, (response) => {
          response.resume();
          response.on('end', () => resolve(response.statusCode));
        }).on('error', reject);
      });
      assert.equal(status, 200);
    } finally {
      await app.stop();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 30_000,
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});
