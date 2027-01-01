import { eq } from 'drizzle-orm';
import { getDb } from './index.ts';
import { ensureTenant } from './repository.ts';
import {
  batches,
  crmCampaignRecipients,
  crmCampaigns,
  crmConsents,
  crmCoupons,
  crmDeals,
  crmLoyaltyLedger,
  crmQuotes,
  crmTasks,
  expenses,
  parties,
  products,
  sales,
} from './schema.ts';
import { dayIn, resolveShopTimeZone } from '../day.js';

function numStr(v: unknown, decimals = 2): string {
  const n = Number(v ?? 0);
  return (Number.isFinite(n) ? n : 0).toFixed(decimals);
}

function phoneKey(raw: unknown): string {
  const digits = String(raw ?? '').replace(/\D+/g, '');
  return digits.length >= 8 ? digits.slice(-9) : '';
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
  let dealsSynced = 0;
  let quotesSynced = 0;
  let consentsSynced = 0;
  let tasksSynced = 0;
  let campaignsSynced = 0;
  let loyaltySynced = 0;
  let couponsSynced = 0;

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
          const exp = String(b.expiry || b.expiryDate || '').slice(0, 10);
          if (!productId || !exp) continue;
          await tx.insert(batches).values({
            tenantId: tenant.id,
            productId,
            lotNumber: String(b.lot || b.batchNo || b.code || ''),
            remainingQty: numStr(b.qty ?? b.remaining ?? b.stock, 3),
            expiryDate: exp,
          });
          batchesSynced += 1;
        }
      }

      const partyIdMap = new Map<string, number>();
      const existingParties = await tx
        .select({ id: parties.id, name: parties.name, phone: parties.phone })
        .from(parties)
        .where(eq(parties.tenantId, tenant.id));

      if (existingParties.length === 0) {
        for (const pt of data?.parties || []) {
          const [insertedParty] = await tx
            .insert(parties)
            .values({
              tenantId: tenant.id,
              type: String(pt.type || 'customer'),
              name: String(pt.name || 'عميل'),
              phone: String(pt.phone || ''),
              creditLimit: numStr(pt.creditLimit, 2),
              balance: numStr(pt.balance, 2),
              active: pt.active !== false,
            })
            .returning({ id: parties.id });
          if (insertedParty && pt.id) partyIdMap.set(String(pt.id), insertedParty.id);
          partiesSynced += 1;
        }
      } else {
        for (const pt of data?.parties || []) {
          const match = existingParties.find(
            (e) =>
              (pt.phone && e.phone && phoneKey(e.phone) === phoneKey(pt.phone)) ||
              (pt.name && e.name === String(pt.name))
          );
          if (match && pt.id) partyIdMap.set(String(pt.id), match.id);
        }
      }

      for (const s of data?.sales || []) {
        const invoiceNo = String(s.no || s.number || s.id || '').trim();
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
            partyId: s.partyId ? (partyIdMap.get(String(s.partyId)) ?? null) : null,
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

      const existingDeals = await tx
        .select({ id: crmDeals.id })
        .from(crmDeals)
        .where(eq(crmDeals.tenantId, tenant.id))
        .limit(1);
      if (existingDeals.length === 0) {
        for (const d of data?.deals || []) {
          await tx.insert(crmDeals).values({
            tenantId: tenant.id,
            partyId: d.partyId ? (partyIdMap.get(String(d.partyId)) ?? null) : null,
            title: String(d.title || 'فرصة بيع'),
            stage: String(d.stage || 'new'),
            value: numStr(d.value, 2),
            expectedCloseDay: d.expectedAt ? String(d.expectedAt).slice(0, 10) : '',
            lostReason: String(d.lostReason || ''),
            note: String(d.note || ''),
          });
          dealsSynced += 1;
        }
      }

      for (const q of data?.quotes || []) {
        const quoteNo = String(q.no || q.id || '').trim();
        if (!quoteNo) continue;
        await tx
          .insert(crmQuotes)
          .values({
            tenantId: tenant.id,
            partyId: q.partyId ? (partyIdMap.get(String(q.partyId)) ?? null) : null,
            quoteNo,
            subtotal: numStr(q.subtotal, 2),
            discount: numStr(q.discount, 2),
            total: numStr(q.total, 2),
            validUntil: String(q.validUntil || '').slice(0, 10),
            status: String(q.status || 'open'),
            note: String(q.note || ''),
          })
          .onConflictDoNothing({ target: [crmQuotes.tenantId, crmQuotes.quoteNo] });
        quotesSynced += 1;
      }

      for (const c of data?.crmConsents || []) {
        const pk = phoneKey(c.phoneKey || c.phone);
        if (!pk) continue;
        await tx
          .insert(crmConsents)
          .values({
            tenantId: tenant.id,
            partyId: c.partyId ? (partyIdMap.get(String(c.partyId)) ?? null) : null,
            phoneKey: pk,
            marketingConsent: c.marketingConsent !== false,
            reason: String(c.reason || ''),
            updatedBy: String(c.updatedBy || 'owner'),
          })
          .onConflictDoUpdate({
            target: [crmConsents.tenantId, crmConsents.phoneKey],
            set: {
              marketingConsent: c.marketingConsent !== false,
              reason: String(c.reason || ''),
              updatedAt: new Date(),
            },
          });
        consentsSynced += 1;
      }

      const existingTasks = await tx
        .select({ id: crmTasks.id })
        .from(crmTasks)
        .where(eq(crmTasks.tenantId, tenant.id))
        .limit(1);
      if (existingTasks.length === 0) {
        for (const t of data?.crmTasks || []) {
          await tx.insert(crmTasks).values({
            tenantId: tenant.id,
            partyId: t.partyId ? (partyIdMap.get(String(t.partyId)) ?? null) : null,
            title: String(t.title || 'متابعة عميل'),
            kind: String(t.kind || 'call'),
            dueDay: String(t.dueDay || dayIn(tz, new Date().toISOString())).slice(0, 10),
            status: String(t.status || 'open'),
            note: String(t.note || ''),
            outcome: String(t.outcome || ''),
            completedAt: t.completedAt ? new Date(t.completedAt) : null,
          });
          tasksSynced += 1;
        }
      }

      const existingCampaigns = await tx
        .select({ id: crmCampaigns.id })
        .from(crmCampaigns)
        .where(eq(crmCampaigns.tenantId, tenant.id))
        .limit(1);
      if (existingCampaigns.length === 0) {
        for (const camp of data?.crmCampaigns || []) {
          const [insertedCamp] = await tx
            .insert(crmCampaigns)
            .values({
              tenantId: tenant.id,
              title: String(camp.title || 'حملة'),
              segment: String(camp.segment || 'all'),
              templateKey: String(camp.templateKey || ''),
              couponCode: String(camp.couponCode || ''),
              body: String(camp.body || ''),
              status: String(camp.status || 'active'),
              attributionDays: Number(camp.attributionDays || 14),
              sentAt: camp.sentAt ? new Date(camp.sentAt) : new Date(),
              createdBy: String(camp.createdBy || 'owner'),
            })
            .returning({ id: crmCampaigns.id });
          if (insertedCamp) {
            for (const r of camp.recipients || []) {
              await tx.insert(crmCampaignRecipients).values({
                tenantId: tenant.id,
                campaignId: insertedCamp.id,
                partyId: r.partyId ? (partyIdMap.get(String(r.partyId)) ?? null) : null,
                phone: String(r.phone || ''),
                status: String(r.status || 'ready_link'),
              });
            }
          }
          campaignsSynced += 1;
        }
      }

      const existingLoyalty = await tx
        .select({ id: crmLoyaltyLedger.id })
        .from(crmLoyaltyLedger)
        .where(eq(crmLoyaltyLedger.tenantId, tenant.id))
        .limit(1);
      if (existingLoyalty.length === 0) {
        for (const entry of data?.crmLoyaltyLedger || []) {
          const partyPgId = partyIdMap.get(String(entry.partyId));
          if (!partyPgId) continue;
          await tx.insert(crmLoyaltyLedger).values({
            tenantId: tenant.id,
            partyId: partyPgId,
            kind: String(entry.kind || 'adjust'),
            deltaPoints: Math.trunc(Number(entry.deltaPoints || 0)),
            balanceAfter: Math.trunc(Number(entry.balanceAfter || 0)),
            ref: String(entry.ref || ''),
            note: String(entry.note || ''),
            idempotencyKey: String(entry.idempotencyKey || ''),
            actor: String(entry.actor || 'owner'),
          });
          loyaltySynced += 1;
        }
      }

      for (const cp of data?.coupons || []) {
        const code = String(cp.code || '').trim().toUpperCase();
        if (!code) continue;
        await tx
          .insert(crmCoupons)
          .values({
            tenantId: tenant.id,
            code,
            kind: String(cp.kind || 'percent'),
            value: numStr(cp.value, 2),
            minOrderAmount: numStr(cp.minOrder, 2),
            maxDiscount: numStr(cp.maxDiscount, 2),
            usageLimit: Math.trunc(Number(cp.usageLimit || 0)),
            usedCount: Math.trunc(Number(cp.usedCount || 0)),
            expiresDay: String(cp.expiresAt || '').slice(0, 10),
            active: cp.active !== false,
          })
          .onConflictDoNothing({ target: [crmCoupons.tenantId, crmCoupons.code] });
        couponsSynced += 1;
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
        deals: dealsSynced,
        quotes: quotesSynced,
        consents: consentsSynced,
        tasks: tasksSynced,
        campaigns: campaignsSynced,
        loyaltyEntries: loyaltySynced,
        coupons: couponsSynced,
      },
    };
  } catch (error) {
    console.error('Snapshot migration to PostgreSQL failed:', error);
    throw new Error('Database sync failed. Please try again later.', { cause: error });
  }
}
