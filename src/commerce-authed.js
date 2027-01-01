// Authenticated commerce management routes: command search, coupons, bundles, POs, loyalty, campaigns, leads & cloud export.
import crypto from 'node:crypto';
import { round2 as r2, round3 as r3 } from './money.js';
import { resolveShopTimeZone, todayIn } from './day.js';
import {
  normCode,
  ensureSaleToken,
  evaluateCoupon,
  buildSupplierComparison,
  getRatingStats,
  buildLoyaltyCard,
  resolveCampaignAudience,
  formatCampaignMessage,
} from './commerce-helpers.js';

export function createCommerceAuthedHandler({
  data,
  clean,
  normDigits,
  send,
  readJson,
  save,
  move,
  product,
  recordAudit,
}) {
  return async function handleAuthed(req, res, url, p, method, who) {
    const owner = who === 'owner';
    const ownerOnly = () => send(res, 403, { error: 'Only the owner can do this' });

    if (p === '/api/command-search' && method === 'GET') {
      const q = clean(url.searchParams.get('q'), 80).toLowerCase();
      const match = (s) =>
        !q ||
        String(s || '')
          .toLowerCase()
          .includes(q);
      const products = [];
      for (const x of data.products || []) {
        if (x.active !== false && (match(x.name) || match(x.barcode) || match(x.sku) || match(x.category))) {
          products.push({ id: x.id, name: x.name, price: x.price, stock: x.stock, barcode: x.barcode });
          if (products.length >= 6) break;
        }
      }
      const customers = [];
      const suppliers = [];
      for (const x of data.parties || []) {
        if (x.type === 'customer' && customers.length < 5 && (match(x.name) || match(x.phone))) {
          customers.push({ id: x.id, name: x.name, phone: x.phone, balance: x.balance });
        } else if (owner && x.type === 'supplier' && suppliers.length < 4 && (match(x.name) || match(x.phone))) {
          suppliers.push({ id: x.id, name: x.name, balance: x.balance });
        }
        if (customers.length >= 5 && (!owner || suppliers.length >= 4)) break;
      }
      const sales = [];
      if (q) {
        const list = data.sales || [];
        for (let i = list.length - 1; i >= 0 && sales.length < 5; i--) {
          const x = list[i];
          if (String(x.no).includes(q) || match(x.customer)) {
            sales.push({ id: x.id, no: x.no, total: x.total, customer: x.customer, receiptToken: ensureSaleToken(x) });
          }
        }
      }
      const coupons = owner
        ? (data.coupons || [])
            .filter((x) => x.active !== false && (match(x.code) || match(x.title)))
            .slice(0, 4)
            .map((x) => ({ id: x.id, code: x.code, title: x.title, type: x.type, value: x.value }))
        : [];
      return send(res, 200, { products, customers, suppliers, sales, coupons });
    }

    if (p === '/api/coupons' && method === 'GET') return send(res, 200, { coupons: data.coupons });
    if (p === '/api/coupons/validate' && method === 'POST') {
      const b = await readJson(req);
      const out = evaluateCoupon(data, b.code, b.subtotal);
      if (!out.valid) return send(res, 400, out);
      return send(res, 200, {
        valid: true,
        code: out.code,
        discount: out.discount,
        title: out.coupon.title,
        type: out.coupon.type,
        value: out.coupon.value,
      });
    }
    if (p === '/api/coupons' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const code = normCode(b.code);
      if (!code) return send(res, 400, { error: 'كود الكوبون مطلوب (حروف إنجليزية وأرقام)' });
      if (data.coupons.some((x) => normCode(x.code) === code))
        return send(res, 400, { error: 'هذا الكود موجود بالفعل' });
      const type = b.type === 'fixed' ? 'fixed' : 'percent';
      const value = Math.max(0.01, r2(normDigits(b.value)));
      if (type === 'percent' && value > 100) return send(res, 400, { error: 'نسبة الخصم لا تتجاوز 100%' });
      const coupon = {
        id: crypto.randomUUID(),
        code,
        title: clean(b.title, 100) || code,
        type,
        value,
        minOrder: Math.max(0, r2(normDigits(b.minOrder || 0))),
        maxDiscount: Math.max(0, r2(normDigits(b.maxDiscount || 0))),
        maxUses: Math.max(0, Math.floor(Number(normDigits(b.maxUses || 0)) || 0)),
        usedCount: 0,
        expiresAt: clean(b.expiresAt, 20),
        active: b.active !== false,
        createdAt: new Date().toISOString(),
      };
      data.coupons.unshift(coupon);
      recordAudit(data, {
        action: 'coupon.create',
        entity: 'coupon',
        entityId: coupon.id,
        actor: req.actor,
        after: { code: coupon.code, type, value },
      });
      save();
      return send(res, 201, { coupon });
    }
    const cMatch = p.match(/^\/api\/coupons\/([^/]+)$/);
    if (cMatch && method === 'PATCH') {
      if (!owner) return ownerOnly();
      const c = data.coupons.find((x) => x.id === cMatch[1]);
      if (!c) return send(res, 404, { error: 'الكوبون غير موجود' });
      const b = await readJson(req);
      if (typeof b.active === 'boolean') c.active = b.active;
      if (typeof b.title === 'string') c.title = clean(b.title, 100);
      save();
      return send(res, 200, { coupon: c });
    }
    if (cMatch && method === 'DELETE') {
      if (!owner) return ownerOnly();
      const idx = data.coupons.findIndex((x) => x.id === cMatch[1]);
      if (idx < 0) return send(res, 404, { error: 'الكوبون غير موجود' });
      data.coupons.splice(idx, 1);
      save();
      return send(res, 200, { ok: true });
    }

    if (p === '/api/bundles' && method === 'GET') {
      const bundles = data.bundles.map((b) => {
        const items = (b.items || []).map((it) => {
          const pr = product(it.productId);
          return {
            productId: it.productId,
            name: pr?.name || 'صنف محذوف',
            qty: it.qty,
            unitPrice: pr?.price || 0,
            stock: pr?.stock || 0,
          };
        });
        const regularTotal = r2(items.reduce((s, i) => s + i.qty * i.unitPrice, 0));
        return { ...b, items, regularTotal, saving: r2(Math.max(0, regularTotal - b.price)) };
      });
      return send(res, 200, { bundles });
    }
    if (p === '/api/bundles' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const name = clean(b.name, 120);
      if (!name) return send(res, 400, { error: 'اسم الباقة مطلوب' });
      const price = Math.max(0, r2(normDigits(b.price)));
      const items = (Array.isArray(b.items) ? b.items : [])
        .map((it) => ({ productId: String(it.productId || ''), qty: Math.max(0.001, r3(normDigits(it.qty || 1))) }))
        .filter((it) => Boolean(product(it.productId)));
      if (items.length < 1) return send(res, 400, { error: 'أضف منتجًا واحدًا على الأقل للباقة' });
      const bundle = {
        id: crypto.randomUUID(),
        name,
        description: clean(b.description, 240),
        price,
        items,
        active: b.active !== false,
        createdAt: new Date().toISOString(),
      };
      data.bundles.unshift(bundle);
      recordAudit(data, {
        action: 'bundle.create',
        entity: 'bundle',
        entityId: bundle.id,
        actor: req.actor,
        after: { name, price, itemsCount: items.length },
      });
      save();
      return send(res, 201, { bundle });
    }
    const bMatch = p.match(/^\/api\/bundles\/([^/]+)$/);
    if (bMatch && method === 'DELETE') {
      if (!owner) return ownerOnly();
      const idx = data.bundles.findIndex((x) => x.id === bMatch[1]);
      if (idx < 0) return send(res, 404, { error: 'الباقة غير موجودة' });
      data.bundles.splice(idx, 1);
      save();
      return send(res, 200, { ok: true });
    }

    if (p === '/api/po' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, { orders: data.purchaseOrders, comparison: buildSupplierComparison(data) });
    }
    if (p === '/api/po' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const supplier = b.supplierId ? data.parties.find((x) => x.id === b.supplierId && x.type === 'supplier') : null;
      const supplierName = supplier?.name || clean(b.supplierName, 120);
      if (!supplierName) return send(res, 400, { error: 'اختر المورد أو اكتب اسمه' });
      const items = (Array.isArray(b.items) ? b.items : [])
        .map((it) => {
          const pr = product(it.productId);
          if (!pr) return null;
          const qty = Math.max(0.001, r3(normDigits(it.qty || 0)));
          const unitCost = Math.max(0, r2(normDigits(it.unitCost ?? pr.cost ?? 0)));
          return { productId: pr.id, name: pr.name, qty, receivedQty: 0, unitCost };
        })
        .filter(Boolean);
      if (!items.length) return send(res, 400, { error: 'أضف صنفًا واحدًا على الأقل لأمر الشراء' });
      const total = r2(items.reduce((s, i) => s + i.qty * i.unitCost, 0));
      const po = {
        id: crypto.randomUUID(),
        no: data.settings.nextPo++,
        supplierId: supplier?.id || '',
        supplierName,
        supplierPhone: supplier?.phone || '',
        status: b.status === 'sent' ? 'sent' : 'draft',
        note: clean(b.note, 300),
        expectedDate: clean(b.expectedDate, 20),
        items,
        total,
        createdAt: new Date().toISOString(),
        receivedAt: null,
        by: req.actor,
      };
      data.purchaseOrders.unshift(po);
      recordAudit(data, {
        action: 'po.create',
        entity: 'po',
        entityId: po.id,
        actor: req.actor,
        after: { no: po.no, supplierName, total },
      });
      save();
      return send(res, 201, { order: po });
    }
    const poMatch = p.match(/^\/api\/po\/([^/]+)\/(status|receive)$/);
    if (poMatch && method === 'POST') {
      if (!owner) return ownerOnly();
      const po = data.purchaseOrders.find((x) => x.id === poMatch[1]);
      if (!po) return send(res, 404, { error: 'أمر الشراء غير موجود' });
      const b = await readJson(req);
      if (poMatch[2] === 'status') {
        if (!['draft', 'sent', 'cancelled'].includes(b.status)) return send(res, 400, { error: 'حالة غير صالحة' });
        if (po.status === 'received') return send(res, 400, { error: 'تم استلام أمر الشراء بالفعل' });
        po.status = b.status;
        save();
        return send(res, 200, { order: po });
      }
      if (po.status === 'received' || po.status === 'cancelled')
        return send(res, 400, { error: 'لا يمكن استلام هذا الأمر' });
      let receivedAny = false;
      let allReceived = true;
      for (const it of po.items) {
        const pr = product(it.productId);
        const override = Array.isArray(b.items) ? b.items.find((x) => x.productId === it.productId) : null;
        const remain = Math.max(0, r3(it.qty - (it.receivedQty || 0)));
        const take = override ? Math.min(remain, Math.max(0, r3(normDigits(override.qty)))) : remain;
        if (take > 0 && pr) {
          const unitCost = override?.unitCost != null ? Math.max(0, r2(normDigits(override.unitCost))) : it.unitCost;
          if (unitCost > 0) pr.cost = unitCost;
          move(pr, 'purchase', take, {
            cost: unitCost,
            ref: `PO-${po.no}`,
            note: `استلام من ${po.supplierName}`,
            by: req.actor,
          });
          it.receivedQty = r3((it.receivedQty || 0) + take);
          it.unitCost = unitCost;
          receivedAny = true;
        }
        if (it.receivedQty < it.qty) allReceived = false;
      }
      if (!receivedAny) return send(res, 400, { error: 'لا توجد كميات جديدة للاستلام' });
      po.status = allReceived ? 'received' : 'partial';
      po.receivedAt = new Date().toISOString();
      recordAudit(data, {
        action: 'po.receive',
        entity: 'po',
        entityId: po.id,
        actor: req.actor,
        after: { no: po.no, status: po.status },
      });
      save();
      return send(res, 200, { order: po });
    }

    const lyMatch = p.match(/^\/api\/loyalty\/card\/([^/]+)$/);
    if (lyMatch && method === 'GET') {
      const party = data.parties.find((x) => x.id === lyMatch[1] && x.type === 'customer');
      if (!party) return send(res, 404, { error: 'العميل غير موجود' });
      return send(res, 200, { card: buildLoyaltyCard(data, party) });
    }
    if (p === '/api/ratings' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, getRatingStats(data));
    }

    if (p === '/api/campaigns' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, {
        campaigns: data.campaigns,
        segments: {
          vip: resolveCampaignAudience(data, 'vip').length,
          inactive: resolveCampaignAudience(data, 'inactive').length,
          debtor: resolveCampaignAudience(data, 'debtor').length,
          new: resolveCampaignAudience(data, 'new').length,
          all: resolveCampaignAudience(data, 'all').length,
        },
      });
    }
    if (p === '/api/campaigns/preview' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const seg = ['vip', 'inactive', 'debtor', 'new', 'all'].includes(b.segment) ? b.segment : 'inactive';
      const couponCode = b.couponCode ? normCode(b.couponCode) : '';
      const audience = resolveCampaignAudience(data, seg).slice(0, 100);
      const recipients = audience.map((c) => ({
        ...c,
        message: formatCampaignMessage(b.template, c, {
          businessName: data.settings.businessName,
          couponCode,
          currency: data.settings.currency,
        }),
      }));
      return send(res, 200, { count: recipients.length, recipients });
    }
    if (p === '/api/campaigns' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const title = clean(b.title, 120);
      const template = clean(b.template, 800);
      const segment = ['vip', 'inactive', 'debtor', 'new', 'all'].includes(b.segment) ? b.segment : 'inactive';
      const couponCode = b.couponCode ? normCode(b.couponCode) : '';
      if (!title || !template) return send(res, 400, { error: 'عنوان الحملة ونص الرسالة مطلوبان' });
      const audience = resolveCampaignAudience(data, segment).slice(0, 150);
      const recipients = audience.map((c) => ({
        partyId: c.id,
        name: c.name,
        phone: c.phone,
        message: formatCampaignMessage(template, c, {
          businessName: data.settings.businessName,
          couponCode,
          currency: data.settings.currency,
        }),
        sent: false,
      }));
      const campaign = {
        id: crypto.randomUUID(),
        title,
        segment,
        couponCode,
        template,
        recipients,
        createdAt: new Date().toISOString(),
        by: req.actor,
      };
      data.campaigns.unshift(campaign);
      save();
      return send(res, 201, { campaign });
    }
    const campMark = p.match(/^\/api\/campaigns\/([^/]+)\/mark$/);
    if (campMark && method === 'POST') {
      if (!owner) return ownerOnly();
      const camp = data.campaigns.find((x) => x.id === campMark[1]);
      if (!camp) return send(res, 404, { error: 'الحملة غير موجودة' });
      const b = await readJson(req);
      const rec = camp.recipients.find((r) => r.partyId === b.partyId);
      if (rec) {
        rec.sent = true;
        rec.sentAt = new Date().toISOString();
      }
      save();
      return send(res, 200, { ok: true, campaign: camp });
    }

    if (p === '/api/leads' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, { leads: data.leads });
    }
    const ldMatch = p.match(/^\/api\/leads\/([^/]+)$/);
    if (ldMatch && method === 'PATCH') {
      if (!owner) return ownerOnly();
      const ld = data.leads.find((x) => x.id === ldMatch[1]);
      if (!ld) return send(res, 404, { error: 'الطلب غير موجود' });
      const b = await readJson(req);
      if (['new', 'contacted', 'won', 'archived'].includes(b.status)) ld.status = b.status;
      save();
      return send(res, 200, { lead: ld });
    }

    if (p === '/api/cloud/export-summary' && method === 'GET') {
      if (!owner) return ownerOnly();
      const safeId = (raw, fallback) =>
        String(raw || fallback)
          .replace(/[^a-zA-Z0-9_-]/g, '')
          .slice(0, 128) || fallback;
      const todayIso = todayIn(resolveShopTimeZone(data));
      const monthPrefix = todayIso.slice(0, 7);
      let salesCount = 0;
      let todayRevenue = 0;
      let monthRevenue = 0;
      let monthCost = 0;
      for (const s of data.sales || []) {
        if (s.refunded) continue;
        salesCount += 1;
        const d = String(s.at || '');
        const tot = Number(s.total) || 0;
        if (d.slice(0, 10) === todayIso) todayRevenue += tot;
        if (d.slice(0, 7) === monthPrefix) {
          monthRevenue += tot;
          for (const l of s.items || []) monthCost += (Number(l.qty) || 0) * (Number(l.cost) || 0);
        }
      }
      monthRevenue = r2(monthRevenue);
      monthCost = r2(monthCost);
      const rs = getRatingStats(data);
      const activeProducts = (data.products || []).filter((x) => x.active !== false);
      const products = activeProducts.slice(0, 100).map((x, idx) => ({
        productId: safeId(x.id, `prod_${idx}`),
        name: String(x.name || 'منتج').slice(0, 160),
        category: String(x.category || '').slice(0, 60),
        unit: String(x.unit || '').slice(0, 40),
        price: Math.max(0, r2(x.price)),
        cost: Math.max(0, r2(x.cost)),
        stock: r3(x.stock),
        minStock: Math.max(0, r3(x.minStock)),
        active: x.active !== false,
      }));
      const sales = [...(data.sales || [])]
        .sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0))
        .slice(0, 60)
        .map((s, idx) => ({
          saleId: safeId(s.id || `sale_${s.no}`, `sale_${idx}`),
          no: Math.max(0, Math.floor(Number(s.no) || 0)),
          customer: String(s.customer || 'عميل نقدي').slice(0, 120),
          method: String(s.method || 'cash').slice(0, 24),
          itemsCount: Math.max(0, Math.floor(Array.isArray(s.items) ? s.items.length : 0)),
          subtotal: Math.max(0, r2(s.subtotal ?? s.total)),
          discount: Math.max(0, r2(s.discount)),
          tax: Math.max(0, r2(s.tax)),
          total: Math.max(0, r2(s.total)),
          refunded: Boolean(s.refunded),
          issuedAt: String(s.at || '').slice(0, 40),
        }));
      const parties = (data.parties || []).slice(0, 80).map((pt, idx) => ({
        partyId: safeId(pt.id, `party_${idx}`),
        type: pt.type === 'supplier' ? 'supplier' : 'customer',
        name: String(pt.name || 'طرف').slice(0, 120),
        phone: String(pt.phone || '').slice(0, 40),
        balance: r2(pt.balance || 0),
        points: Math.max(0, Math.floor(Number(pt.points) || 0)),
      }));
      const expenses = [...(data.expenses || [])]
        .filter((e) => !e.voided)
        .sort((a, b) => Date.parse(b.at || b.date || 0) - Date.parse(a.at || a.date || 0))
        .slice(0, 50)
        .map((e, idx) => ({
          expenseId: safeId(e.id, `exp_${idx}`),
          category: String(e.category || 'عام').slice(0, 60),
          note: String(e.note || e.title || '').slice(0, 200),
          method: String(e.method || 'cash').slice(0, 24),
          amount: Math.max(0, r2(e.amount)),
          expenseDate: String(e.at || e.date || '').slice(0, 40),
        }));
      return send(res, 200, {
        snapshot: {
          businessName: data.settings.businessName || 'دكان',
          businessType: data.settings.businessType || 'general',
          currency: data.settings.currency || 'جنيه',
          productsCount: activeProducts.length,
          salesCount,
          customersCount: (data.parties || []).filter((x) => x.type === 'customer').length,
          todayRevenue: r2(todayRevenue),
          monthRevenue,
          monthProfit: r2(monthRevenue - monthCost),
          inventoryValue: r2(
            activeProducts.reduce((a, x) => a + Math.max(0, Number(x.stock) || 0) * (Number(x.cost) || 0), 0)
          ),
          avgRating: rs.avg,
          ratingsCount: rs.count,
        },
        products,
        sales,
        parties,
        expenses,
        counts: { products: products.length, sales: sales.length, parties: parties.length, expenses: expenses.length },
      });
    }

    return false;
  };
}
