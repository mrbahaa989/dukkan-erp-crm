// An answer of "done" must mean the change is already on disk. These tests run the shop in a separate
// process and kill it the instant the reply arrives, so nothing gets a chance to be written afterwards.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createApp } from '../src/app.js';

const appUrl = new URL('../src/app.js', import.meta.url).href;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dk-durable-'));

// `t.after` cleans up even when an assertion fails, so a failing test reports instead of hanging.
async function serve(t, dataDir) {
  const code = `import { createApp } from ${JSON.stringify(appUrl)};
    const app = createApp({ dataDir: ${JSON.stringify(dataDir)}, env: {} });
    console.log('PORT=' + await app.start(0, '127.0.0.1'));`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => { const m = String(d).match(/PORT=(\d+)/); if (m) resolve(m[1]); });
    child.on('exit', () => reject(new Error('server did not start')));
  });
  const kill = () => new Promise((resolve) => { child.once('exit', resolve); child.kill('SIGKILL'); });
  t.after(() => child.kill('SIGKILL'));
  return { base: `http://127.0.0.1:${port}`, kill };
}

async function post(base, p, body, cookie) {
  const res = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json(), cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}

const reopen = async (dataDir, check) => {
  const app = createApp({ dataDir, env: {} });
  try { check(app.data); } finally { await app.stop(); }
};

async function newShop(base) {
  const setup = await post(base, '/api/setup', { businessName: 'اختبار', password: 'owner-pass-1' });
  const product = await post(base, '/api/products', { sku: 'D-1', name: 'لبن', barcode: '1', price: 100, cost: 60, stock: 10 }, setup.cookie);
  return { owner: setup.cookie, product: product.body.product };
}

test('a confirmed invoice survives the process being killed right after the reply', async (t) => {
  const dir = tmp();
  const server = await serve(t, dir);
  const { owner, product } = await newShop(server.base);
  const sale = await post(server.base, '/api/sales', { items: [{ productId: product.id, qty: 2 }], method: 'cash', clientId: 'kill-1' }, owner);
  await server.kill();
  assert.equal(sale.status, 200);
  await reopen(dir, (data) => {
    assert.equal(data.sales.length, 1);
    assert.equal(data.sales[0].clientId, 'kill-1', 'the retry guard is stored with the invoice');
    assert.equal(data.products[0].stock, 8);
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('in a large history, edits to old records are on disk before the reply', async (t) => {
  const dir = tmp();
  let server = await serve(t, dir);
  const { owner, product } = await newShop(server.base);
  const first = await post(server.base, '/api/sales', { items: [{ productId: product.id, qty: 1 }], method: 'cash' }, owner);
  await server.kill();

  // Grow the history and the catalogue past the size where only the newest and oldest rows are re-checked,
  // leaving the records we touch in the middle.
  const seed = createApp({ dataDir: dir, env: {} });
  const filler = (from) => Array.from({ length: 11_000 }, (_, i) => ({ ...seed.data.sales[0], id: `old-${from + i}`, no: 1_000_000 + from + i, clientId: undefined }));
  const goods = (from) => Array.from({ length: 11_000 }, (_, i) => ({ ...seed.data.products[0], id: `p-${from + i}`, sku: `F-${from + i}`, barcode: `9${from + i}` }));
  seed.data.sales = [...filler(0), seed.data.sales[0], ...filler(11_000)];
  seed.data.products = [...goods(0), seed.data.products[0], ...goods(11_000)];
  await seed.stop();
  const middle = (data) => data.products.find((p) => p.id === product.id);

  server = await serve(t, dir);
  const sale = await post(server.base, '/api/sales', { items: [{ productId: product.id, qty: 1 }], method: 'cash' }, owner);
  await server.kill();
  assert.equal(sale.status, 200, JSON.stringify(sale.body));
  await reopen(dir, (data) => assert.equal(middle(data).stock, 8, 'stock of a product in the middle of the catalogue'));

  server = await serve(t, dir);
  const refund = await post(server.base, `/api/sales/${first.body.sale.no}/refund`, { reason: 'تجربة' }, owner);
  await server.kill();
  assert.equal(refund.status, 200, JSON.stringify(refund.body));
  await reopen(dir, (data) => {
    assert.equal(data.sales.find((s) => s.no === first.body.sale.no).refunded, true);
    assert.equal(middle(data).stock, 9);
  });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('when the disk write fails the sale is refused, rolled back, and can be retried', async (t) => {
  const dir = tmp();
  const app = createApp({ dataDir: dir, env: {} });
  let stopped = false;
  t.after(() => (stopped ? null : app.stop()));
  const base = `http://127.0.0.1:${await app.start(0, '127.0.0.1')}`;
  const { owner, product } = await newShop(base);
  const snapshot = () => JSON.stringify([app.data.sales, app.data.products, app.data.moves, app.data.journalEntries, app.data.settings.nextSale]);
  const before = snapshot();
  const write = app.store.save;
  app.store.save = () => { throw new Error('database or disk is full'); };

  const body = { items: [{ productId: product.id, qty: 3 }], method: 'cash', clientId: 'full-1' };
  const failed = await post(base, '/api/sales', body, owner);
  assert.equal(failed.status, 500);
  assert.equal(failed.body.code, 'storage');
  assert.equal(snapshot(), before, 'nothing changed in memory');

  // Other changes are refused too, never reported as done.
  const other = await post(base, '/api/products', { sku: 'D-2', name: 'شاي', barcode: '2', price: 5, cost: 3, stock: 1 }, owner);
  assert.equal(other.status, 500);

  app.store.save = write;
  const retried = await post(base, '/api/sales', body, owner);
  assert.equal(retried.status, 200);
  assert.equal(retried.body.duplicate, undefined);
  stopped = true;
  await app.stop();
  await reopen(dir, (data) => {
    assert.equal(data.sales.length, 1);
    assert.equal(data.products.find((p) => p.id === product.id).stock, 7);
  });
  fs.rmSync(dir, { recursive: true, force: true });
});
