// Shared commerce domain helpers: coupons, supplier price comparison, ratings, loyalty & campaigns.
import crypto from 'node:crypto';
import { round2 as r2, round3 as r3 } from './money.js';

export const normCode = (s) => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
export const makeToken = () => crypto.randomBytes(12).toString('base64url');
export const makeOrderCode = (prefix = 'DK') => `${prefix}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

export function ensureCommerce(data) {
  if (!Array.isArray(data.coupons)) data.coupons = [];
  if (!Array.isArray(data.bundles)) data.bundles = [];
  if (!Array.isArray(data.purchaseOrders)) data.purchaseOrders = [];
  if (!Array.isArray(data.ratings)) data.ratings = [];
  if (!Array.isArray(data.campaigns)) data.campaigns = [];
  if (!Array.isArray(data.leads)) data.leads = [];
  if (!data.settings.nextPo) data.settings.nextPo = 1001;
}

export function ensureSaleToken(sale) {
  if (!sale.receiptToken) sale.receiptToken = makeToken();
  return sale.receiptToken;
}

export function ensureOrderToken(order) {
  if (!order.trackingToken) order.trackingToken = makeToken();
  if (!order.trackingCode) order.trackingCode = makeOrderCode('ORD');
  return { trackingToken: order.trackingToken, trackingCode: order.trackingCode };
}

export function evaluateCoupon(data, rawCode, subtotal) {
  ensureCommerce(data);
  const code = normCode(rawCode);
  if (!code) return { valid: false, error: 'أدخل كود الكوبون' };
  const c = data.coupons.find((x) => normCode(x.code) === code);
  if (!c || c.active === false) return { valid: false, error: 'كود الكوبون غير صحيح أو غير مفعّل' };
  const now = Date.now();
  if (c.expiresAt && Date.parse(c.expiresAt) + 864e5 < now) return { valid: false, error: 'انتهت صلاحية هذا الكوبون' };
  if (c.maxUses > 0 && Number(c.usedCount || 0) >= Number(c.maxUses)) return { valid: false, error: 'تم استنفاد عدد مرات استخدام الكوبون' };
  const sub = Math.max(0, r2(subtotal));
  if (c.minOrder > 0 && sub < c.minOrder) return { valid: false, error: `الحد الأدنى للفاتورة لاستخدام الكوبون هو ${c.minOrder}` };
  let discount = c.type === 'percent' ? (sub * Math.min(100, Math.max(0, Number(c.value) || 0))) / 100 : Math.max(0, Number(c.value) || 0);
  if (c.maxDiscount > 0) discount = Math.min(discount, c.maxDiscount);
  discount = Math.min(sub, r2(discount));
  return { valid: true, coupon: c, code: c.code, discount };
}

export function buildSupplierComparison(data) {
  ensureCommerce(data);
  const byProd = new Map();
  const partyMap = new Map((data.parties || []).map((p) => [p.id, p]));
  const prodMap = new Map((data.products || []).map((p) => [p.id, p]));
  const supName = (id, fallback) => partyMap.get(id)?.name || fallback || 'مورد غير محدد';

  for (const po of data.purchaseOrders || []) {
    if (po.status === 'cancelled') continue;
    for (const it of po.items || []) {
      const unitCost = Number(it.unitCost) || 0;
      if (!(unitCost > 0) || !it.productId) continue;
      if (!byProd.has(it.productId)) byProd.set(it.productId, []);
      byProd.get(it.productId).push({
        supplierId: po.supplierId || '',
        supplierName: supName(po.supplierId, po.supplierName),
        unitCost: r2(unitCost),
        qty: r3(it.qty || 0),
        at: po.receivedAt || po.createdAt,
        ref: `PO-${po.no}`,
      });
    }
  }
  for (const pu of data.purchases || []) {
    if (pu.voided) continue;
    for (const it of pu.items || []) {
      const unitCost = Number(it.cost ?? it.unitCost) || 0;
      if (!(unitCost > 0) || !it.productId) continue;
      if (!byProd.has(it.productId)) byProd.set(it.productId, []);
      byProd.get(it.productId).push({
        supplierId: pu.partyId || '',
        supplierName: supName(pu.partyId, pu.supplier),
        unitCost: r2(unitCost),
        qty: r3(it.qty || 0),
        at: pu.at,
        ref: pu.ref || `PUR-${pu.no || ''}`,
      });
    }
  }

  const rows = [];
  for (const [productId, quotes] of byProd.entries()) {
    const prod = prodMap.get(productId);
    if (!prod) continue;
    const perSup = new Map();
    for (const q of quotes) {
      const k = q.supplierName;
      const cur = perSup.get(k);
      if (!cur || Date.parse(q.at || 0) >= Date.parse(cur.lastAt || 0)) {
        perSup.set(k, {
          supplierId: q.supplierId,
          supplierName: q.supplierName,
          lastCost: q.unitCost,
          minCost: cur ? Math.min(cur.minCost, q.unitCost) : q.unitCost,
          ordersCount: (cur?.ordersCount || 0) + 1,
          lastAt: q.at,
          ref: q.ref,
        });
      } else {
        cur.minCost = Math.min(cur.minCost, q.unitCost);
        cur.ordersCount += 1;
      }
    }
    const suppliers = [...perSup.values()].sort((a, b) => a.lastCost - b.lastCost);
    const best = suppliers[0];
    const worst = suppliers[suppliers.length - 1];
    rows.push({
      productId,
      productName: prod.name,
      currentCost: r2(prod.cost || 0),
      salePrice: r2(prod.price || 0),
      bestSupplier: best?.supplierName || '',
      bestCost: best?.lastCost || 0,
      maxCost: worst?.lastCost || 0,
      savingPerUnit: best && worst ? r2(worst.lastCost - best.lastCost) : 0,
      suppliers,
    });
  }
  return rows.sort((a, b) => b.savingPerUnit - a.savingPerUnit || b.suppliers.length - a.suppliers.length);
}

export function getRatingStats(data) {
  ensureCommerce(data);
  const ratings = data.ratings || [];
  if (!ratings.length) return { count: 0, avg: 0, dist: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, recent: [] };
  const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let sum = 0;
  for (const r of ratings) {
    const s = Math.min(5, Math.max(1, Math.round(Number(r.stars) || 5)));
    dist[s] += 1;
    sum += s;
  }
  return {
    count: ratings.length,
    avg: r2(sum / ratings.length),
    dist,
    recent: [...ratings].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 12),
  };
}

export function getLoyaltyCode(party) {
  if (!party) return '';
  if (!party.loyaltyCode) party.loyaltyCode = `LY-${String(party.id).slice(0, 6).toUpperCase()}`;
  return normCode(party.loyaltyCode);
}

export function buildLoyaltyCard(data, party) {
  if (!party) return null;
  const points = Math.max(0, Math.floor(Number(party.points) || 0));
  const pointValue = Math.max(0.01, Number(data.settings.loyaltyPointValue) || 0.5);
  const sales = [];
  const refunded = [];
  let totalSpent = 0;
  for (const s of data.sales || []) {
    if (s.partyId !== party.id) continue;
    if (s.refunded) refunded.push(s);
    else { sales.push(s); totalSpent += Number(s.total) || 0; }
  }
  totalSpent = r2(totalSpent);
  const tier = totalSpent >= 10000 ? 'ذهبي' : totalSpent >= 3000 ? 'فضي' : 'برونزي';
  const nextGoal = tier === 'برونزي' ? 3000 : tier === 'فضي' ? 10000 : totalSpent;
  const progress = tier === 'ذهبي' ? 100 : Math.min(100, Math.round((totalSpent / nextGoal) * 100));
  const history = sales
    .concat(refunded)
    .filter((s) => (Number(s.pointsEarned) || 0) > 0 || (Number(s.pointsRedeemed) || 0) > 0 || sales.length <= 10)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 10)
    .map((s) => ({
      no: s.no,
      at: s.at,
      total: r2(s.total),
      pointsEarned: Math.max(0, Math.floor(Number(s.pointsEarned) || 0)),
      pointsRedeemed: Math.max(0, Math.floor(Number(s.pointsRedeemed) || 0)),
      refunded: Boolean(s.refunded),
    }));
  return {
    partyId: party.id,
    name: party.name,
    phone: party.phone || '',
    code: getLoyaltyCode(party),
    tier,
    points,
    pointsValue: r2(points * pointValue),
    totalSpent,
    visits: sales.length,
    progress,
    nextGoal,
    history,
    businessName: data.settings.businessName || 'دكان',
    currency: data.settings.currency || 'جنيه',
  };
}

export function resolveCampaignAudience(data, segment) {
  const now = Date.now();
  const customers = (data.parties || []).filter((p) => p.type === 'customer');
  const lastSale = new Map();
  const spent = new Map();
  for (const s of data.sales || []) {
    if (s.refunded || !s.partyId) continue;
    const t = Date.parse(s.at) || 0;
    lastSale.set(s.partyId, Math.max(lastSale.get(s.partyId) || 0, t));
    if (now - t <= 180 * 864e5) spent.set(s.partyId, (spent.get(s.partyId) || 0) + (Number(s.total) || 0));
  }
  return customers.filter((c) => {
    const ls = lastSale.get(c.id);
    const days = ls ? (now - ls) / 864e5 : 999;
    const total = spent.get(c.id) || 0;
    if (segment === 'vip') return total >= 3000 || (Number(c.points) || 0) >= 100;
    if (segment === 'inactive') return days >= 30;
    if (segment === 'debtor') return Number(c.balance) > 0;
    if (segment === 'new') return now - (Date.parse(c.createdAt) || 0) <= 30 * 864e5;
    return true;
  }).map((c) => ({
    id: c.id,
    name: c.name,
    phone: c.phone || '',
    balance: r2(c.balance || 0),
    points: Math.floor(Number(c.points) || 0),
    spent: r2(spent.get(c.id) || 0),
  }));
}

export function formatCampaignMessage(template, customer, { businessName, couponCode, currency }) {
  return String(template || '')
    .replaceAll('{الاسم}', customer.name || 'عميلنا العزيز')
    .replaceAll('{المتجر}', businessName || 'متجرنا')
    .replaceAll('{النقاط}', String(customer.points || 0))
    .replaceAll('{المديونية}', `${customer.balance || 0} ${currency || ''}`.trim())
    .replaceAll('{الكوبون}', couponCode || '—');
}
