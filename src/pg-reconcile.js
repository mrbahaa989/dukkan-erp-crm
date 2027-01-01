// Pure parity comparator between SQLite/in-memory ERP snapshot and PostgreSQL aggregates.
// Zero external dependencies so unit tests and standalone desktop builds can import it directly.

function round2(n) {
  const v = Number(n || 0);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

/**
 * Summarizes the local snapshot totals for reconciliation against PostgreSQL.
 * @param {any} data
 */
export function summarizeSnapshotTotals(data) {
  const sales = Array.isArray(data?.sales) ? data.sales : [];
  let salesCount = 0;
  let refundedCount = 0;
  let grossTotal = 0;
  let vatTotal = 0;
  let netRevenue = 0;

  for (const s of sales) {
    if (!s) continue;
    salesCount += 1;
    if (s.refunded) {
      refundedCount += 1;
      continue;
    }
    const gross = round2(s.total);
    const vat = round2(s.tax);
    const net = Math.max(0, round2(gross - vat));
    grossTotal = round2(grossTotal + gross);
    vatTotal = round2(vatTotal + vat);
    netRevenue = round2(netRevenue + net);
  }

  const products = Array.isArray(data?.products) ? data.products : [];
  const parties = Array.isArray(data?.parties) ? data.parties : [];
  const expenses = Array.isArray(data?.expenses) ? data.expenses : [];
  let activeExpensesTotal = 0;
  for (const e of expenses) {
    if (!e || e.voided) continue;
    activeExpensesTotal = round2(activeExpensesTotal + round2(e.amount));
  }

  const deals = Array.isArray(data?.deals) ? data.deals : [];
  const quotes = Array.isArray(data?.quotes) ? data.quotes : [];
  const consents = Array.isArray(data?.crmConsents) ? data.crmConsents : [];
  const tasks = Array.isArray(data?.crmTasks) ? data.crmTasks : [];
  const campaigns = Array.isArray(data?.crmCampaigns) ? data.crmCampaigns : [];
  const loyaltyEntries = Array.isArray(data?.crmLoyaltyLedger) ? data.crmLoyaltyLedger : [];

  return {
    productsCount: products.length,
    partiesCount: parties.length,
    salesCount,
    refundedCount,
    grossTotal,
    vatTotal,
    netRevenue,
    expensesTotal: activeExpensesTotal,
    dealsCount: deals.length,
    quotesCount: quotes.length,
    consentsCount: consents.length,
    tasksCount: tasks.length,
    campaignsCount: campaigns.length,
    loyaltyEntriesCount: loyaltyEntries.length,
  };
}

/**
 * Compares snapshot totals with PostgreSQL aggregate totals and reports exact deltas.
 * @param {ReturnType<typeof summarizeSnapshotTotals>} local
 * @param {Partial<ReturnType<typeof summarizeSnapshotTotals>>} remote
 * @param {{ tolerance?: number }} [opts]
 */
export function reconcileTotals(local, remote, { tolerance = 0.01 } = {}) {
  const keys = /** @type {const} */ ([
    'productsCount',
    'partiesCount',
    'salesCount',
    'refundedCount',
    'grossTotal',
    'vatTotal',
    'netRevenue',
    'expensesTotal',
    'dealsCount',
    'quotesCount',
    'consentsCount',
    'tasksCount',
    'campaignsCount',
    'loyaltyEntriesCount',
  ]);
  /** @type {Array<{ field: string, local: number, remote: number, delta: number }>} */
  const mismatches = [];
  /** @type {Record<string, number>} */
  const deltas = {};

  for (const k of keys) {
    const l = round2(local[k]);
    const r = round2(remote[k]);
    const d = round2(r - l);
    deltas[k] = d;
    if (Math.abs(d) > tolerance) {
      mismatches.push({ field: k, local: l, remote: r, delta: d });
    }
  }

  return {
    ok: mismatches.length === 0,
    checkedAt: new Date().toISOString(),
    local,
    remote: {
      productsCount: round2(remote.productsCount),
      partiesCount: round2(remote.partiesCount),
      salesCount: round2(remote.salesCount),
      refundedCount: round2(remote.refundedCount),
      grossTotal: round2(remote.grossTotal),
      vatTotal: round2(remote.vatTotal),
      netRevenue: round2(remote.netRevenue),
      expensesTotal: round2(remote.expensesTotal),
      dealsCount: round2(remote.dealsCount),
      quotesCount: round2(remote.quotesCount),
      consentsCount: round2(remote.consentsCount),
      tasksCount: round2(remote.tasksCount),
      campaignsCount: round2(remote.campaignsCount),
      loyaltyEntriesCount: round2(remote.loyaltyEntriesCount),
    },
    deltas,
    mismatches,
  };
}
