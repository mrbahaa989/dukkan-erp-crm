import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createStore, sqliteAvailable } from '../src/store.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-store-perf-'));

test(
  'O(k) incremental save keeps single-sale latency under 5ms with 50,000 sales and persists accurately',
  { skip: !sqliteAvailable },
  () => {
    const dir = tmp();
    const store = createStore(dir, { backend: 'sqlite' });
    try {
      store.load();
      const total = 50000;
      const data = {
        sales: Array.from({ length: total }, (_, i) => ({ id: `s-${i}`, no: i + 1, total: 100 + (i % 50) })),
        moves: Array.from({ length: 10000 }, (_, i) => ({ id: `m-${i}`, qty: 1 })),
      };
      store.save(data);

      const appendOnlyColls = new Set(['sales']);
      const durations = [];
      for (let k = 0; k < 10; k++) {
        const id = `s-new-${k}`;
        data.sales.push({ id, no: total + k + 1, total: 250 + k });
        data.moves.unshift({ id: `m-new-${k}`, qty: -1 });
        const t0 = performance.now();
        store.save(data, { exact: false, appendOnlyColls, touched: { sales: new Set([id]) } });
        durations.push(performance.now() - t0);
      }
      durations.sort((a, b) => a - b);
      const medianMs = durations[Math.floor(durations.length / 2)];
      assert.ok(medianMs < 5, `expected median O(k) save < 5ms at 50k sales, got ${medianMs.toFixed(2)}ms`);

      // Explicit change-set fast path (update + delete + insert without touching array scan)
      const expStart = performance.now();
      const updated = { id: 's-new-0', no: total + 1, total: 999, note: 'edited' };
      data.sales[total] = updated;
      const added = { id: 's-exp-1', no: total + 99, total: 333 };
      data.sales.push(added);
      store.save(data, {
        changes: {
          sales: { upsert: [updated, added], remove: [] },
        },
      });
      const expMs = performance.now() - expStart;
      assert.ok(expMs < 5, `expected explicit change-set save < 5ms, got ${expMs.toFixed(2)}ms`);

      store.close();
      const reopen = createStore(dir, { backend: 'sqlite' });
      const back = reopen.load();
      reopen.close();
      assert.equal(back.sales.length, total + 11);
      assert.equal(back.sales[total].total, 999);
      assert.equal(back.sales[total].note, 'edited');
      assert.equal(back.sales.at(-1).id, 's-exp-1');
      assert.equal(back.moves.length, 10010);
      assert.equal(back.moves[0].id, 'm-new-9');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);

test('O(k) fast path falls back safely when an edit or deletion happens mid-array', { skip: !sqliteAvailable }, () => {
  const dir = tmp();
  const store = createStore(dir, { backend: 'sqlite' });
  try {
    store.load();
    const data = {
      moves: Array.from({ length: 100 }, (_, i) => ({ id: `m-${i}`, qty: i })),
    };
    store.save(data);
    data.moves.splice(50, 1); // delete from middle
    data.moves.unshift({ id: 'm-head', qty: 999 }); // add to head (same length as before!)
    store.save(data);
    store.close();

    const reopen = createStore(dir, { backend: 'sqlite' });
    const back = reopen.load();
    reopen.close();
    assert.equal(back.moves.length, 100);
    assert.equal(back.moves[0].id, 'm-head');
    assert.equal(
      back.moves.some((m) => m.id === 'm-50'),
      false
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
