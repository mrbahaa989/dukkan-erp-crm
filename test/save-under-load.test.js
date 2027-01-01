import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { dayIn } from '../src/day.js';

test('day lookup respects the time zone around midnight', () => {
  assert.equal(dayIn('Africa/Cairo', '2026-01-10T21:59:59.000Z'), '2026-01-10');
  assert.equal(dayIn('Africa/Cairo', '2026-01-10T22:00:00.000Z'), '2026-01-11');
  assert.equal(dayIn('UTC', '2026-01-10T22:00:00.000Z'), '2026-01-10');
});

test('constant traffic cannot postpone saving to disk', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-save-'));
  const app = createApp({ dataDir: dir, env: {} });
  let writes = 0;
  const original = app.store.save;
  app.store.save = (data) => { writes += 1; return original(data); };
  const port = await app.start(0, '127.0.0.1');
  const post = () => fetch(`http://127.0.0.1:${port}/hooks/order`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hook-key': app.data.settings.hookKey },
    body: JSON.stringify({ items: [] }),
  }).then((r) => r.arrayBuffer());
  const started = Date.now();
  while (Date.now() - started < 1000) {
    await post();
    await new Promise((r) => setTimeout(r, 50));
  }
  const during = writes;
  await app.stop();
  fs.rmSync(dir, { recursive: true, force: true });
  assert.ok(during >= 2, `expected periodic writes during traffic, got ${during}`);
});
