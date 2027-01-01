import test from 'node:test';
import assert from 'node:assert/strict';
import { createBooks } from '../src/books.js';
import { createPosEngine } from '../src/pos-engine.js';
import { recordAudit } from '../src/audit-shifts.js';
import { upsertBatch } from '../src/units-batches.js';
import { dayIn } from '../src/day.js';
import { toMinor, fromMinor, round2, round3, allocateMinor } from '../src/money.js';
import { defaultData, normDigits } from '../src/app-bootstrap.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeFixture() {
  const data = defaultData('ar');
  data.settings.taxRate = 14;
  data.settings.taxIncluded = true;
  data.settings.allowNegative = true;
  data.products = [
    { id: 'p1', name: 'شاي', sku: 'S1', price: 37.35, cost: 22.15, stock: 5000, active: true },
    { id: 'p2', name: 'سكر', sku: 'S2', price: 29.99, cost: 18.4, stock: 5000, active: true },
    { id: 'p3', name: 'زيت', sku: 'S3', price: 89.75, cost: 64.5, stock: 5000, active: true },
    { id: 'p4', name: 'أرز', sku: 'S4', price: 41.2, cost: 28.9, stock: 5000, active: true },
  ];
  const clean = (s, n = 200) => String(s ?? '').trim().slice(0, n);
  const noop = () => {};
  const dayOf = (iso) => dayIn('Africa/Cairo', iso);
  const today = () => dayOf(new Date().toISOString());
  const product = (id) => data.products.find((p) => p.id === id);
  const move = (p, type, qty, opts = {}) => {
    p.stock = round3(p.stock + qty);
    data.moves.push({
      id: `m-${data.moves.length + 1}`,
      productId: p.id,
      type,
      qty: round3(qty),
      cost: round2(opts.cost ?? p.cost),
      note: clean(opts.note || ''),
      ref: opts.ref || '',
      by: opts.by || 'owner',
      at: new Date().toISOString(),
    });
  };
  const books = createBooks({
    data,
    product,
    move,
    clean,
    normDigits,
    recordAudit,
    upsertBatch,
    save: noop,
    dayOf,
    today,
    send: noop,
    readJson: async () => ({}),
  });
  books.ensure();
  const pos = createPosEngine({
    data,
    clean,
    normDigits,
    save: noop,
    product,
    move,
    books,
    dayOf,
    today,
    tz: () => 'Africa/Cairo',
  });
  return { data, books, pos };
}

test('money allocation conserves total minor units across 200 randomized splits', () => {
  const rng = mulberry32(20261231);
  for (let i = 0; i < 200; i++) {
    const total = Math.floor(rng() * 1_000_000) + 1;
    const count = Math.floor(rng() * 7) + 2;
    const weights = Array.from({ length: count }, () => Math.floor(rng() * 1000) + 1);
    const shares = allocateMinor(weights, total);
    const sum = shares.reduce((s, x) => s + x, 0);
    assert.equal(sum, total, `allocation lost/gained piasters on trial ${i}`);
  }
});

test('randomized 150-operation accounting run keeps trial balance and balance sheet strictly balanced', () => {
  const rng = mulberry32(424242);
  const { data, books, pos } = makeFixture();
  const cust = books.createParty({ type: 'customer', name: 'عميل اختبار', phone: '01012345678', creditLimit: 500000 }, 'owner');
  const methods = ['cash', 'card', 'wallet', 'credit', 'mixed'];

  for (let i = 0; i < 150; i++) {
    const roll = rng();
    if (roll < 0.75) {
      // Alternate VAT-included and VAT-excluded modes
      data.settings.taxIncluded = i % 2 === 0;
      const lineCount = Math.floor(rng() * 3) + 1;
      const items = Array.from({ length: lineCount }, () => {
        const p = data.products[Math.floor(rng() * data.products.length)];
        const qty = round3(Math.floor(rng() * 5) + 1 + rng() * 0.5);
        return { productId: p.id, qty };
      });
      const discount = round2(rng() * 12);
      const quote = pos.totalsFor(
        items.map((it) => {
          const p = data.products.find((x) => x.id === it.productId);
          return { productId: p.id, name: p.name, qty: it.qty, price: p.price, cost: p.cost };
        }),
        discount
      );
      const method = methods[Math.floor(rng() * methods.length)];
      let payload;
      if (method === 'mixed') {
        const partA = fromMinor(Math.floor(toMinor(quote.total) / 2));
        const partB = fromMinor(toMinor(quote.total) - toMinor(partA));
        payload = {
          items,
          discount,
          partyId: cust.id,
          payments: [
            { method: 'cash', amount: partA },
            { method: 'card', amount: partB },
          ],
        };
      } else if (method === 'credit') {
        payload = { items, discount, method: 'credit', partyId: cust.id, paid: 0 };
      } else {
        payload = { items, discount, method, paid: quote.total };
      }
      const res = pos.sell(payload, 'owner');
      assert.ok(res.sale, `sale ${i} failed: ${JSON.stringify(res)}`);
      assert.equal(res.sale.total, quote.total);
    } else if (roll < 0.9) {
      const amount = round2(5 + rng() * 400);
      books.addExpense({ category: '5110', amount, method: rng() < 0.5 ? 'cash' : 'bank', note: `exp-${i}` }, 'owner');
    } else if (cust.balance > 20) {
      const amount = round2(Math.min(cust.balance, 10 + rng() * 100));
      books.partyPayment({ partyId: cust.id, amount, method: rng() < 0.5 ? 'cash' : 'bank', note: `pay-${i}` });
    }
  }

  // Every single journal entry must balance to the exact piaster
  for (const j of data.journalEntries) {
    const dr = j.lines.reduce((s, l) => s + toMinor(l.debit || 0), 0);
    const cr = j.lines.reduce((s, l) => s + toMinor(l.credit || 0), 0);
    assert.equal(dr, cr, `journal #${j.no} (${j.refType}) imbalanced: dr=${dr} cr=${cr}`);
  }

  const tb = books.trialBalance();
  assert.equal(tb.balanced, true, `trial balance drifted: dr=${tb.debit} cr=${tb.credit}`);
  const bs = books.balanceSheet();
  assert.equal(bs.balanced, true, `balance sheet drifted: A=${bs.totalAssets} L=${bs.totalLiabilities} E=${bs.totalEquity}`);
});

test('locked accounting period strictly rejects backdated journal entries with 423', () => {
  const { data, books } = makeFixture();
  const lockedMonth = '2026-01';
  data.lockedPeriods = [{ month: lockedMonth, lockedAt: '2026-02-01T00:00:00Z', lockedBy: 'owner' }];
  assert.throws(
    () => books.addExpense({ category: '5110', amount: 100, method: 'cash', at: '2026-01-15T12:00:00Z', note: 'backdated' }, 'owner'),
    (err) => err && (err.status === 423 || /مقفل/.test(String(err.message || '')))
  );
});
