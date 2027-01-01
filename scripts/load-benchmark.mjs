// Reproducible load & memory benchmark for Dukkan ERP CRM analytics and reconciliation.
// Usage: BENCH_SALES=50000 BENCH_CUSTOMERS=2000 BENCH_PRODUCTS=500 node scripts/load-benchmark.mjs
import { performance } from 'node:perf_hooks';
import { computeRfmSegments, computeCrossSellPairs, getNextBestActions } from '../src/crm-growth.js';
import { summarizeSnapshotTotals, reconcileTotals } from '../src/pg-reconcile.js';

const SALES_COUNT = Math.max(100, Number(process.env.BENCH_SALES || 20_000));
const CUSTOMERS_COUNT = Math.max(10, Number(process.env.BENCH_CUSTOMERS || 2_000));
const PRODUCTS_COUNT = Math.max(10, Number(process.env.BENCH_PRODUCTS || 300));

function buildSyntheticData() {
  const now = Date.now();
  const products = Array.from({ length: PRODUCTS_COUNT }, (_, i) => ({
    id: `p${i}`,
    sku: `SKU-${i}`,
    name: `صنف تجريبي ${i}`,
    price: 20 + (i % 50),
    cost: 12 + (i % 30),
    stock: 100,
    active: true,
  }));

  const parties = Array.from({ length: CUSTOMERS_COUNT }, (_, i) => ({
    id: `c${i}`,
    type: 'customer',
    name: `عميل ${i}`,
    phone: `010${String(10000000 + i).slice(0, 8)}`,
    points: i % 500,
    balance: i % 15 === 0 ? 250 : 0,
    active: true,
  }));

  const sales = Array.from({ length: SALES_COUNT }, (_, i) => {
    const p1 = i % Math.min(PRODUCTS_COUNT, 30);
    const p2 = (p1 + 1 + (i % 3)) % Math.min(PRODUCTS_COUNT, 30);
    const daysAgo = i % 120;
    const gross = 20 + (p1 % 50) + (20 + (p2 % 50));
    const vat = Math.round((gross - gross / 1.14) * 100) / 100;
    return {
      id: `s${i}`,
      no: String(i + 1),
      partyId: `c${i % CUSTOMERS_COUNT}`,
      at: new Date(now - daysAgo * 86_400_000).toISOString(),
      total: Math.round(gross * 100) / 100,
      tax: vat,
      refunded: i % 50 === 0,
      items: [
        { id: `p${p1}`, productId: `p${p1}`, name: `صنف ${p1}`, qty: 1, price: 20 + (p1 % 50) },
        { id: `p${p2}`, productId: `p${p2}`, name: `صنف ${p2}`, qty: 1, price: 20 + (p2 % 50) },
      ],
    };
  });

  return {
    settings: { timezone: 'Africa/Cairo' },
    products,
    parties,
    sales,
    expenses: [],
    deals: [],
    quotes: [],
    batches: [],
    crmTasks: [],
    crmCampaigns: [],
    crmConsents: [],
    crmLoyaltyLedger: [],
    whatsappOptOuts: [],
  };
}

const data = buildSyntheticData();
const memBefore = process.memoryUsage();

const t0 = performance.now();
const rfm = computeRfmSegments(data);
const tRfm = performance.now() - t0;

const t1 = performance.now();
const pairs = computeCrossSellPairs(data, { limit: 10, days: 90 });
const tPairs = performance.now() - t1;

const t2 = performance.now();
const actions = getNextBestActions(data);
const tActions = performance.now() - t2;

const t3 = performance.now();
const localTotals = summarizeSnapshotTotals(data);
const parity = reconcileTotals(localTotals, localTotals);
const tReconcile = performance.now() - t3;

const memAfter = process.memoryUsage();
console.log(
  JSON.stringify(
    {
      workload: { sales: SALES_COUNT, customers: CUSTOMERS_COUNT, products: PRODUCTS_COUNT },
      latencyMs: {
        rfmSegmentation: Number(tRfm.toFixed(1)),
        crossSellPairs: Number(tPairs.toFixed(1)),
        nextBestActions: Number(tActions.toFixed(1)),
        reconcileTotals: Number(tReconcile.toFixed(1)),
      },
      outputs: {
        rfmCustomers: rfm.customers.length,
        crossSellPairs: pairs.length,
        nextBestActions: actions.length,
        parityOk: parity.ok,
      },
      memoryMb: {
        heapUsedBefore: Math.round(memBefore.heapUsed / 1048576),
        heapUsedAfter: Math.round(memAfter.heapUsed / 1048576),
        rssAfter: Math.round(memAfter.rss / 1048576),
      },
    },
    null,
    2
  )
);
