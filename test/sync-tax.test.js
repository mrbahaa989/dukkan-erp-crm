import test from 'node:test';
import assert from 'node:assert/strict';
import { applySyncEvent } from '../src/sync-apply.js';

const shop = () => ({ settings: { taxRate: 14, taxIncluded: false }, products: [{ id: 'p1', name: 'x', price: 100, stock: 10, active: true }], sales: [], moves: [], parties: [] });
const sale = (extra) => ({ id: 'e1', deviceId: 'd1', entity: 'sale', operation: 'create', entityId: 's1', payload: { items: [{ productId: 'p1', qty: 1, price: 100 }], ...extra } });

test('offline sales get the server tax, whatever the client says about inclusion', () => {
  for (const extra of [{}, { tax: 14, taxIncluded: true }]) {
    const data = shop();
    assert.equal(applySyncEvent(data, sale(extra), { isOwner: false, perms: ['sell'] }).status, 'applied');
    assert.equal(data.sales[0].total, 114);
  }
});
