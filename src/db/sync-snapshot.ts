import { eq } from 'drizzle-orm';
import { getDb } from './index.ts';
import { ensureTenant } from './repository.ts';
import { batches, expenses, parties, products, sales } from './schema.ts';
import { dayIn, resolveShopTimeZone } from '../day.js';

function numStr(v: unknown, decimals = 2): string {
  const n = Number(v ?? 0);
  return (Number.isFinite(n) ? n : 0).toFixed(decimals);
}

export async function syncSnapshotToPostgres(data: any, { slug = 'default' }: { slug?: string } = {}) {
  const tz = resolveShopTimeZone(data);
  const shopName = String(data?.settings?.shopName || 'Dukkan ERP');
  const tenant = await ensureTenant(slug, shopName, tz);
  const db = getDb();

  let productsSynced = 0;
  let partiesSynced = 0;
  let salesSynced = 0;
  let batchesSynced = 0;
  let expensesSynced = 0;

  try {
    await db.transaction(async (tx) => {
      const skuToId = new Map<string, number>();

      for (const p of data?.products || []) {
        const sku = String(p.sku || p.barcode || p.id || '').trim();
        if (!sku) continue;
        const [row] = await tx
          .insert(products)
          .values({
            tenantId: tenant.id,
            sku,
            barcode: p.barcode ? String(p.barcode) : null,
            name: String(p.name || sku),
            category: String(p.category || ''),
            unit: String(p.unit || 'piece'),
            costPrice: numStr(p.cost, 2),
            salePrice: numStr(p.price, 2),
            stockQty: numStr(p.stock, 3),
            minStock: numStr(p.minStock, 3),
            active: p.active !== false,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [products.tenantId, products.sku],
            set: {
              name: String(p.name || sku),
              salePrice: numStr(p.price, 2),
              costPrice: numStr(p.cost, 2),
              stockQty: numStr(p.stock, 3),
              active: p.active !== false,
              updatedAt: new Date(),
            },
          })
          .returning({ id: products.id });
        if (row) {
          skuToId.set(String(p.id), row.id);
          productsSynced += 1;
        }
      }

      const existingBatches = await tx
        .select({ id: batches.id })
        .from(batches)
        .where(eq(batches.tenantId, tenant.id))
        .limit(1);

      if (existingBatches.length === 0) {
        for (const b of data?.batches || []) {
          const productId = skuToId.get(String(b.productId));
          if (!productId || !b.expiryDate) continue;
          await tx.insert(batches).values({
            tenantId: tenant.id,
            productId,
            lotNumber: String(b.lot || b.batchNo || ''),
            remainingQty: numStr(b.qty ?? b.remaining ?? b.stock, 3),
            expiryDate: String(b.expiryDate).slice(0, 10),
          });
          batchesSynced += 1;
        }
      }

      const existingParties = await tx
        .select({ id: parties.id })
        .from(parties)
        .where(eq(parties.tenantId, tenant.id))
        .limit(1);

      if (existingParties.length === 0) {
        for (const pt of data?.parties || []) {
          await tx.insert(parties).values({
            tenantId: tenant.id,
            type: String(pt.type || 'customer'),
            name: String(pt.name || 'عميل'),
            phone: String(pt.phone || ''),
            creditLimit: numStr(pt.creditLimit, 2),
            balance: numStr(pt.balance, 2),
            active: pt.active !== false,
          });
          partiesSynced += 1;
        }
      }

      for (const s of data?.sales || []) {
        const invoiceNo = String(s.number || s.id || '').trim();
        if (!invoiceNo) continue;
        const gross = Number(s.total ?? 0);
        const tax = Number(s.tax ?? 0);
        const net = Math.max(0, Math.round((gross - tax) * 100) / 100);
        const cogs = Number(s.cogs ?? 0);
        const soldAt = s.at ? new Date(s.at) : new Date();
        const soldDay = dayIn(tz, soldAt.toISOString());
        await tx
          .insert(sales)
          .values({
            tenantId: tenant.id,
            invoiceNo,
            paymentMethod: String(s.method || 'cash'),
            netRevenue: numStr(net, 2),
            vatTotal: numStr(tax, 2),
            discountTotal: numStr(s.discount, 2),
            grossTotal: numStr(gross, 2),
            cogsTotal: numStr(cogs, 2),
            refunded: Boolean(s.refunded),
            soldDay,
            soldAt,
          })
          .onConflictDoNothing({
            target: [sales.tenantId, sales.invoiceNo],
          });
        salesSynced += 1;
      }

      const existingExpenses = await tx
        .select({ id: expenses.id })
        .from(expenses)
        .where(eq(expenses.tenantId, tenant.id))
        .limit(1);

      if (existingExpenses.length === 0) {
        for (const e of data?.expenses || []) {
          const ts = e.at ? new Date(e.at).toISOString() : new Date().toISOString();
          await tx.insert(expenses).values({
            tenantId: tenant.id,
            category: String(e.category || 'عام'),
            note: String(e.note || ''),
            amount: numStr(e.amount, 2),
            expenseDay: dayIn(tz, ts),
            voided: Boolean(e.voided),
          });
          expensesSynced += 1;
        }
      }
    });

    return {
      ok: true,
      tenantId: tenant.id,
      slug,
      synced: {
        products: productsSynced,
        batches: batchesSynced,
        parties: partiesSynced,
        sales: salesSynced,
        expenses: expensesSynced,
      },
    };
  } catch (error) {
    console.error('Snapshot migration to PostgreSQL failed:', error);
    throw new Error('Database sync failed. Please try again later.', { cause: error });
  }
}
