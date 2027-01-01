import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptSyncBatch, pullSyncEvents, applyPendingSyncEvents } from '../src/sync-protocol.js';

const deviceId = 'device_00000001';
const event = (overrides = {}) => ({
  id: '550e8400-e29b-41d4-a716-446655440000', deviceId, sequence: 1,
  entity: 'sale', operation: 'create', entityId: 'sale-local-1',
  payload: { total: 125, currency: 'EGP' }, createdAt: '2026-12-15T10:00:00.000Z', ...overrides,
});

test('sync protocol accepts a validated event and deduplicates retries', () => {
  const data = {};
  const first = acceptSyncBatch(data, deviceId, [event()]);
  assert.equal(first.status, 200);
  assert.equal(first.accepted[0].duplicate, false);
  assert.equal(data.syncEvents.length, 1);
  const retry = acceptSyncBatch(data, deviceId, [event()]);
  assert.equal(retry.status, 200);
  assert.equal(retry.accepted[0].duplicate, true);
  assert.equal(data.syncEvents.length, 1);
});

test('sync protocol rejects invalid events and duplicate sequences atomically', () => {
  const data = {};
  assert.equal(acceptSyncBatch(data, deviceId, [event({ sequence: 0 })]).status, 400);
  assert.equal(data.syncEvents.length, 0);
  assert.equal(acceptSyncBatch(data, deviceId, [event(), event({ id: '550e8400-e29b-41d4-a716-446655440001' })]).status, 409);
  assert.equal(data.syncEvents.length, 0);
});

test('sync pull uses monotonic cursors and validates limits', () => {
  const data = {};
  acceptSyncBatch(data, deviceId, [event()]);
  const page = pullSyncEvents(data, '0', '50');
  assert.equal(page.status, 200);
  assert.equal(page.events.length, 1);
  assert.equal(page.nextCursor, 1);
  assert.equal(pullSyncEvents(data, '-1', '50').status, 400);
});

test('sync protocol applies product, party, stock-move, and complete sale events idempotently', () => {
  const data = { settings: { nextNo: 1001 }, products: [], parties: [], sales: [], moves: [] };
  const batch = [
    event({ id: '11111111-1111-4111-8111-111111111111', sequence: 1, entity: 'product', operation: 'create', entityId: 'prod-1', payload: { name: 'شاي أخضر', price: 50, cost: 30, stock: 10, barcode: '6220001' } }),
    event({ id: '22222222-2222-4222-8222-222222222222', sequence: 2, entity: 'party', operation: 'create', entityId: 'cust-1', payload: { type: 'customer', name: 'سامي', phone: '01000000001' } }),
    event({ id: '33333333-3333-4333-8333-333333333333', sequence: 3, entity: 'stock-move', operation: 'create', entityId: 'mv-1', payload: { productId: 'prod-1', qty: 5, type: 'purchase' } }),
    event({ id: '44444444-4444-4444-8444-444444444444', sequence: 4, entity: 'sale', operation: 'create', entityId: 'sale-1', payload: { items: [{ productId: 'prod-1', name: 'شاي أخضر', qty: 2, price: 50 }], method: 'cash', paid: 100 } }),
  ];
  const res = acceptSyncBatch(data, deviceId, batch);
  assert.equal(res.status, 200);
  assert.equal(res.appliedCount, 4);
  assert.equal(res.queuedCount, 0);
  assert.equal(data.products[0].stock, 13); // 10 + 5 - 2
  assert.equal(data.parties[0].name, 'سامي');
  assert.equal(data.sales.length, 1);
  assert.equal(data.sales[0].total, 100);

  // Retrying the same batch must not double-apply stock or duplicate records
  const retry = acceptSyncBatch(data, deviceId, batch);
  assert.equal(retry.status, 200);
  assert.equal(data.products[0].stock, 13);
  assert.equal(data.sales.length, 1);

  // A stock-move referencing a product created later stays pending_review, then succeeds on applyPendingSyncEvents
  const late = acceptSyncBatch(data, deviceId, [
    event({ id: '55555555-5555-4555-8555-555555555555', sequence: 5, entity: 'stock-move', operation: 'create', entityId: 'mv-late', payload: { productId: 'prod-2', qty: 4, type: 'adjust' } }),
  ]);
  assert.equal(late.queuedCount, 1);
  data.products.push({ id: 'prod-2', name: 'سكر', price: 25, cost: 18, stock: 6, active: true });
  const flushed = applyPendingSyncEvents(data);
  assert.equal(flushed.applied, 1);
  assert.equal(flushed.remaining, 0);
  assert.equal(data.products.find((p) => p.id === 'prod-2').stock, 10);
});
