import { and, desc, eq, gt, like, lte, sql } from 'drizzle-orm';
import { getDb } from './index.ts';
import {
  batches,
  crmCampaigns,
  crmConsents,
  crmDeals,
  crmLoyaltyLedger,
  crmQuotes,
  crmTasks,
  expenses,
  parties,
  products,
  saleItems,
  sales,
  tenants,
  users,
} from './schema.ts';

function toNum(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function toFixedStr(v: unknown, decimals = 2): string {
  const n = Number(v ?? 0);
  return (Number.isFinite(n) ? n : 0).toFixed(decimals);
}

export async function checkPgConnectivity(): Promise<{ ok: boolean; latencyMs: number }> {
  const start = Date.now();
  try {
    const db = getDb();
    await db.execute(sql`select 1`);
    return { ok: true, latencyMs: Date.now() - start };
  } catch (error) {
    console.error('Database connectivity check failed:', error);
    return { ok: false, latencyMs: Date.now() - start };
  }
}

export async function getOrCreateUser(uid: string, email: string) {
  try {
    const db = getDb();
    const result = await db
      .insert(users)
      .values({ uid, email })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email, updatedAt: new Date() },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function ensureTenant(slug: string, name: string, timeZone = 'Africa/Cairo') {
  try {
    const db = getDb();
    const result = await db
      .insert(tenants)
      .values({ slug, name, timeZone })
      .onConflictDoUpdate({
        target: tenants.slug,
        set: { name, timeZone },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database tenant upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getDashboardSummaryPg(tenantId: number, todayDay: string, monthPrefix: string) {
  try {
    const db = getDb();
    const [todayRow] = await db
      .select({
        count: sql<number>`count(*)::int`,
        grossTotal: sql<string>`coalesce(sum(${sales.grossTotal}), 0)`,
        netRevenue: sql<string>`coalesce(sum(${sales.netRevenue}), 0)`,
        vatTotal: sql<string>`coalesce(sum(${sales.vatTotal}), 0)`,
        cogsTotal: sql<string>`coalesce(sum(${sales.cogsTotal}), 0)`,
      })
      .from(sales)
      .where(and(eq(sales.tenantId, tenantId), eq(sales.refunded, false), eq(sales.soldDay, todayDay)));

    const [monthRow] = await db
      .select({
        count: sql<number>`count(*)::int`,
        grossTotal: sql<string>`coalesce(sum(${sales.grossTotal}), 0)`,
        netRevenue: sql<string>`coalesce(sum(${sales.netRevenue}), 0)`,
        vatTotal: sql<string>`coalesce(sum(${sales.vatTotal}), 0)`,
        cogsTotal: sql<string>`coalesce(sum(${sales.cogsTotal}), 0)`,
      })
      .from(sales)
      .where(and(eq(sales.tenantId, tenantId), eq(sales.refunded, false), like(sales.soldDay, `${monthPrefix}%`)));

    const [expRow] = await db
      .select({ total: sql<string>`coalesce(sum(${expenses.amount}), 0)` })
      .from(expenses)
      .where(
        and(eq(expenses.tenantId, tenantId), eq(expenses.voided, false), like(expenses.expenseDay, `${monthPrefix}%`))
      );

    const todayNet = toNum(todayRow?.netRevenue);
    const todayCogs = toNum(todayRow?.cogsTotal);
    const monthNet = toNum(monthRow?.netRevenue);
    const monthCogs = toNum(monthRow?.cogsTotal);
    const monthExp = toNum(expRow?.total);
    const monthGrossProfit = Math.round((monthNet - monthCogs) * 100) / 100;

    return {
      today: {
        count: Number(todayRow?.count || 0),
        grossTotal: toNum(todayRow?.grossTotal),
        netRevenue: todayNet,
        vatTotal: toNum(todayRow?.vatTotal),
        profit: Math.round((todayNet - todayCogs) * 100) / 100,
      },
      month: {
        count: Number(monthRow?.count || 0),
        grossTotal: toNum(monthRow?.grossTotal),
        netRevenue: monthNet,
        revenue: monthNet,
        vatTotal: toNum(monthRow?.vatTotal),
        grossProfit: monthGrossProfit,
        expenses: monthExp,
        netIncome: Math.round((monthGrossProfit - monthExp) * 100) / 100,
      },
    };
  } catch (error) {
    console.error('Database dashboard aggregation failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getPgTotalsForReconciliation(tenantId: number) {
  try {
    const db = getDb();
    const [prodRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(products)
      .where(eq(products.tenantId, tenantId));
    const [partyRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(parties)
      .where(eq(parties.tenantId, tenantId));
    const [salesAll] = await db
      .select({
        count: sql<number>`count(*)::int`,
        refundedCount: sql<number>`count(*) filter (where ${sales.refunded} = true)::int`,
        grossTotal: sql<string>`coalesce(sum(${sales.grossTotal}) filter (where ${sales.refunded} = false), 0)`,
        vatTotal: sql<string>`coalesce(sum(${sales.vatTotal}) filter (where ${sales.refunded} = false), 0)`,
        netRevenue: sql<string>`coalesce(sum(${sales.netRevenue}) filter (where ${sales.refunded} = false), 0)`,
      })
      .from(sales)
      .where(eq(sales.tenantId, tenantId));
    const [expRow] = await db
      .select({ total: sql<string>`coalesce(sum(${expenses.amount}), 0)` })
      .from(expenses)
      .where(and(eq(expenses.tenantId, tenantId), eq(expenses.voided, false)));
    const [dealsRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(crmDeals)
      .where(eq(crmDeals.tenantId, tenantId));
    const [quotesRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(crmQuotes)
      .where(eq(crmQuotes.tenantId, tenantId));
    const [consentsRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(crmConsents)
      .where(eq(crmConsents.tenantId, tenantId));
    const [tasksRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(crmTasks)
      .where(eq(crmTasks.tenantId, tenantId));
    const [campaignsRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(crmCampaigns)
      .where(eq(crmCampaigns.tenantId, tenantId));
    const [loyaltyRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(crmLoyaltyLedger)
      .where(eq(crmLoyaltyLedger.tenantId, tenantId));

    return {
      productsCount: Number(prodRow?.count || 0),
      partiesCount: Number(partyRow?.count || 0),
      salesCount: Number(salesAll?.count || 0),
      refundedCount: Number(salesAll?.refundedCount || 0),
      grossTotal: toNum(salesAll?.grossTotal),
      vatTotal: toNum(salesAll?.vatTotal),
      netRevenue: toNum(salesAll?.netRevenue),
      expensesTotal: toNum(expRow?.total),
      dealsCount: Number(dealsRow?.count || 0),
      quotesCount: Number(quotesRow?.count || 0),
      consentsCount: Number(consentsRow?.count || 0),
      tasksCount: Number(tasksRow?.count || 0),
      campaignsCount: Number(campaignsRow?.count || 0),
      loyaltyEntriesCount: Number(loyaltyRow?.count || 0),
    };
  } catch (error) {
    console.error('Database reconciliation totals failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function recordSalePg(
  tenantId: number,
  input: {
    invoiceNo: string;
    partyId?: number | null;
    paymentMethod?: string;
    netRevenue: number;
    vatTotal: number;
    discountTotal?: number;
    grossTotal: number;
    cogsTotal?: number;
    soldDay: string;
    soldAt?: Date;
    items?: Array<{
      productId?: number | null;
      sku?: string;
      name: string;
      qty: number;
      unitPrice: number;
      lineTotal: number;
      unitCost?: number;
    }>;
  }
) {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(sales)
      .values({
        tenantId,
        invoiceNo: String(input.invoiceNo).trim(),
        partyId: input.partyId ?? null,
        paymentMethod: String(input.paymentMethod || 'cash'),
        netRevenue: toFixedStr(input.netRevenue, 2),
        vatTotal: toFixedStr(input.vatTotal, 2),
        discountTotal: toFixedStr(input.discountTotal ?? 0, 2),
        grossTotal: toFixedStr(input.grossTotal, 2),
        cogsTotal: toFixedStr(input.cogsTotal ?? 0, 2),
        refunded: false,
        soldDay: String(input.soldDay).slice(0, 10),
        soldAt: input.soldAt || new Date(),
      })
      .onConflictDoNothing({ target: [sales.tenantId, sales.invoiceNo] })
      .returning();

    if (!inserted) {
      return { duplicate: true, sale: null };
    }

    for (const item of input.items || []) {
      await tx.insert(saleItems).values({
        saleId: inserted.id,
        productId: item.productId ?? null,
        name: String(item.name || 'صنف'),
        qty: toFixedStr(item.qty, 3),
        unitPrice: toFixedStr(item.unitPrice, 2),
        lineTotal: toFixedStr(item.lineTotal, 2),
        unitCost: toFixedStr(item.unitCost ?? 0, 2),
      });
      if (item.productId) {
        await tx
          .update(products)
          .set({
            stockQty: sql`${products.stockQty} - ${toFixedStr(item.qty, 3)}::numeric`,
            updatedAt: new Date(),
          })
          .where(and(eq(products.id, item.productId), eq(products.tenantId, tenantId)));
      }
    }

    return { duplicate: false, sale: inserted };
  });
}

export async function appendLoyaltyEntryPg(
  tenantId: number,
  input: {
    partyId: number;
    kind: string;
    deltaPoints: number;
    ref?: string;
    note?: string;
    idempotencyKey?: string;
    actor?: string;
  }
) {
  const db = getDb();
  const delta = Math.trunc(Number(input.deltaPoints) || 0);
  const idem = String(input.idempotencyKey || '').trim();
  return db.transaction(async (tx) => {
    if (idem) {
      const [existing] = await tx
        .select()
        .from(crmLoyaltyLedger)
        .where(
          and(
            eq(crmLoyaltyLedger.tenantId, tenantId),
            eq(crmLoyaltyLedger.partyId, input.partyId),
            eq(crmLoyaltyLedger.idempotencyKey, idem)
          )
        )
        .limit(1);
      if (existing) return { duplicate: true, entry: existing };
    }

    const [latest] = await tx
      .select({ balanceAfter: crmLoyaltyLedger.balanceAfter })
      .from(crmLoyaltyLedger)
      .where(and(eq(crmLoyaltyLedger.tenantId, tenantId), eq(crmLoyaltyLedger.partyId, input.partyId)))
      .orderBy(desc(crmLoyaltyLedger.id))
      .limit(1);

    const prevBalance = Number(latest?.balanceAfter ?? 0);
    const nextBalance = prevBalance + delta;
    if (nextBalance < 0) {
      throw new Error('insufficient_points');
    }

    const [entry] = await tx
      .insert(crmLoyaltyLedger)
      .values({
        tenantId,
        partyId: input.partyId,
        kind: String(input.kind || 'adjust'),
        deltaPoints: delta,
        balanceAfter: nextBalance,
        ref: String(input.ref || ''),
        note: String(input.note || ''),
        idempotencyKey: idem,
        actor: String(input.actor || 'owner'),
      })
      .returning();

    return { duplicate: false, entry };
  });
}

export async function upsertCrmTaskPg(
  tenantId: number,
  input: {
    partyId?: number | null;
    title: string;
    kind?: string;
    dueDay: string;
    status?: string;
    note?: string;
    outcome?: string;
  }
) {
  const db = getDb();
  const status = String(input.status || 'open');
  const [row] = await db
    .insert(crmTasks)
    .values({
      tenantId,
      partyId: input.partyId ?? null,
      title: String(input.title).trim(),
      kind: String(input.kind || 'call'),
      dueDay: String(input.dueDay).slice(0, 10),
      status,
      note: String(input.note || ''),
      outcome: String(input.outcome || ''),
      completedAt: status === 'done' ? new Date() : null,
    })
    .returning();
  return row;
}

export async function listSalesPagePg(
  tenantId: number,
  { page = 1, pageSize = 50 }: { page?: number; pageSize?: number } = {}
) {
  const safePage = Math.max(1, Math.floor(Number(page) || 1));
  const safeSize = Math.min(200, Math.max(1, Math.floor(Number(pageSize) || 50)));
  const offset = (safePage - 1) * safeSize;
  try {
    const db = getDb();
    const rows = await db
      .select()
      .from(sales)
      .where(eq(sales.tenantId, tenantId))
      .orderBy(desc(sales.soldAt))
      .limit(safeSize)
      .offset(offset);
    return { page: safePage, pageSize: safeSize, items: rows };
  } catch (error) {
    console.error('Database sales pagination failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listExpiringBatchesPg(tenantId: number, cutoffDay: string) {
  try {
    const db = getDb();
    return await db
      .select({
        id: batches.id,
        productId: batches.productId,
        productName: products.name,
        lotNumber: batches.lotNumber,
        remainingQty: batches.remainingQty,
        expiryDate: batches.expiryDate,
      })
      .from(batches)
      .innerJoin(products, eq(batches.productId, products.id))
      .where(and(eq(batches.tenantId, tenantId), gt(batches.remainingQty, '0'), lte(batches.expiryDate, cutoffDay)));
  } catch (error) {
    console.error('Database expiry query failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
