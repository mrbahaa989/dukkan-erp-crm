// Dukkan Executive Command Center Engine (Zero-External-Key, Exact Piaster Math):
// 1. Smart CFO Engine (cashflow forecast, break-even meter, margin bleeders, dead stock)
// 2. Branch Rebalance & Daily Reconciliation Hub (leaderboard + smart transfer suggestions)
// 3. Win-Back & Loyalty Campaign Engine (RFM segments, 1-click coupon, WhatsApp templates)
// 4. Accountant Pack & Accounting Period Close Lock (trial balance, P&L, VAT, ETA, CSV BOM)
// 5. Fraud & Loss Prevention Radar (deterministic 0-100 risk score per staff & branch)
// 6. Zero-Error Integrity & Reconciliation Auditor (piaster-level invariants + audit chain)
// 7. 3-Step Self-Onboarding Industry Templates
import crypto from 'node:crypto';
import { send, readJson } from './http.js';
import { toMinor, fromMinor, multiplyToMinor, roundHalfUp, round2, round3, PIASTER_SCALE } from './money.js';
import { recordAudit, verifyAuditChain } from './audit-shifts.js';
import { loadDemoProfile, syncDemoBooks } from './demo-data.js';
import { ensureCommerce } from './commerce.js';

const DAY_MS = 864e5;
const MONTH_RE = /^\d{4}-\d{2}$/;

function csvCell(val) {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function ensureCommandState(data) {
  if (!Array.isArray(data.lockedPeriods)) data.lockedPeriods = [];
  if (!Array.isArray(data.winbackCampaigns)) data.winbackCampaigns = [];
  if (!Array.isArray(data.coupons)) data.coupons = [];
  if (!Array.isArray(data.transfers)) data.transfers = [];
  if (!data.onboarding || typeof data.onboarding !== 'object') {
    data.onboarding = { completed: Boolean(data.products?.length || data.sales?.length), template: '', completedAt: null, step: 1 };
  }
}

/** Check if a given ISO timestamp or YYYY-MM-DD falls inside a locked accounting month. */
export function isPeriodLocked(data, isoOrDate, dayOf) {
  if (!Array.isArray(data.lockedPeriods) || !data.lockedPeriods.length) return null;
  let month = '';
  try {
    const s = String(isoOrDate || '');
    month = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.slice(0, 7) : dayOf(s || new Date().toISOString()).slice(0, 7);
  } catch {
    return null;
  }
  return data.lockedPeriods.find((lp) => lp && lp.active !== false && lp.month === month) || null;
}

/** Returns an HTTP error descriptor if the accounting month is closed, otherwise null. */
export function checkPeriodLock(data, isoOrDate, dayOf) {
  const hit = isPeriodLocked(data, isoOrDate, dayOf);
  if (!hit) return null;
  return {
    status: 423,
    code: 'period_locked',
    error: `الفترة المحاسبية (${hit.month}) مقفلة للمحاسب القانوني ولا يمكن تعديلها أو إضافة عمليات فيها. افتح القفل من مركز القرار التنفيذي أولًا.`,
  };
}

export const INDUSTRY_TEMPLATES = Object.freeze({
  supermarket: {
    id: 'supermarket',
    title: 'سوبر ماركت وهايبر وموازين',
    subtitle: 'أصناف بالقطعة والوزن، باركود ميزان EAN-13، عروض أسبوعية، ومراقبة نواقص',
    businessType: 'supermarket',
    salesModes: ['piece', 'weight', 'retail', 'wholesale', 'delivery'],
    categories: ['بقالة', 'ألبان وأجبان', 'خضار وفاكهة', 'مشروبات', 'منظفات', 'مجمدات', 'عناية شخصية'],
    units: ['قطعة', 'كيلو', 'جرام', 'عبوة', 'كرتونة', 'لتر'],
    demoProfile: 'supermarket',
    taxRate: 14,
  },
  wholesale: {
    id: 'wholesale',
    title: 'جملة وموزعين ومندوبين',
    subtitle: 'أسعار جملة وقطاعي، آجل وسقف ائتمان، بوابة عملاء وموردين، وتتبع مناديب',
    businessType: 'wholesale',
    salesModes: ['piece', 'weight', 'wholesale', 'delivery'],
    categories: ['مواد غذائية جملة', 'منظفات جملة', 'مشروبات جملة', 'تعبئة وتغليف', 'بضائع متنوعة'],
    units: ['قطعة', 'دستة', 'كرتونة', 'شوال', 'كيلو', 'طن'],
    demoProfile: 'supermarket',
    taxRate: 14,
  },
  restaurant: {
    id: 'restaurant',
    title: 'مطعم وكافيه ومطبخ',
    subtitle: 'طلبات صالة وتيك أواي ودليفري، شاشة مطبخ، إضافات، ومراقبة هدر',
    businessType: 'restaurant',
    salesModes: ['dine_in', 'takeaway', 'delivery'],
    categories: ['وجبات رئيسية', 'مشويات', 'مقبلات', 'مشروبات ساخنة', 'مشروبات باردة', 'حلويات', 'إضافات'],
    units: ['طبق', 'وجبة', 'كوب', 'قطعة', 'لتر'],
    demoProfile: 'restaurant',
    taxRate: 14,
  },
  pharmacy_retail: {
    id: 'pharmacy_retail',
    title: 'تجارة عامة وصيدليات وتجزئة',
    subtitle: 'أكواد SKU فريدة، تتبع صلاحية وتشغيلات، فواتير B2B/B2C، وولاء عملاء',
    businessType: 'pharmacy',
    salesModes: ['piece', 'retail', 'delivery'],
    categories: ['منتجات رئيسية', 'عناية شخصية', 'مكملات', 'مستلزمات يومية', 'عروض خاصة'],
    units: ['علبة', 'شريط', 'زجاجة', 'قطعة', 'عبوة'],
    demoProfile: 'retail_electronics',
    taxRate: 14,
  },
});

export function createCommandCenter({
  data, save, flush, clean, dayOf, today, getDataVersion = () => 0, books = null, onTransfer = null,
}) {
  ensureCommandState(data);
  const cache = new Map();

  function cached(key, fn) {
    const fullKey = `${getDataVersion()}|${today()}|${key}`;
    const hit = cache.get(fullKey);
    if (hit) return hit;
    const val = fn();
    if (cache.size > 64) cache.clear();
    cache.set(fullKey, val);
    return val;
  }

  function invalidateCache() {
    cache.clear();
  }

  // ------------------------------------------------------------------ 1. Smart CFO Engine
  function computeCfo() {
    return cached('cfo', () => {
      const nowMs = Date.now();
      const todayStr = today();
      const d7 = dayOf(new Date(nowMs - 6 * DAY_MS).toISOString());
      const d30 = dayOf(new Date(nowMs - 29 * DAY_MS).toISOString());
      const d60 = dayOf(new Date(nowMs - 59 * DAY_MS).toISOString());
      const d45 = dayOf(new Date(nowMs - 44 * DAY_MS).toISOString());

      let rev30 = 0, cost30 = 0, disc30 = 0, tax30 = 0, count30 = 0;
      let revPrev30 = 0, rev7 = 0, revToday = 0;
      let refunds30 = 0, refundsCount30 = 0;
      const lastSoldByProd = new Map();
      const qty30ByProd = new Map();
      const prodStats = new Map();
      const catStats = new Map();
      const prodMap = new Map((data.products || []).map((p) => [p.id, p]));

      for (const s of data.sales || []) {
        const d = dayOf(s.at);
        const totMinor = toMinor(s.total || 0);
        const taxMinor = toMinor(s.tax || 0);
        const netMinor = Math.max(0, totMinor - taxMinor);
        if (s.refunded) {
          if (d >= d30 && d <= todayStr) { refunds30 += totMinor; refundsCount30 += 1; }
          continue;
        }
        if (d >= d60 && d < d30) revPrev30 += netMinor;
        if (d >= d30 && d <= todayStr) {
          rev30 += netMinor;
          tax30 += taxMinor;
          disc30 += toMinor(s.discount || 0);
          count30 += 1;
          if (d >= d7) rev7 += netMinor;
          if (d === todayStr) revToday += netMinor;
          const subMinor = toMinor(s.subtotal || 0);
          const ratio = subMinor > 0 ? netMinor / subMinor : 1;
          for (const item of s.items || []) {
            const lineGross = multiplyToMinor(item.qty, item.price, PIASTER_SCALE);
            const lineNet = roundHalfUp(lineGross * ratio);
            const lineCost = multiplyToMinor(item.qty, item.cost ?? prodMap.get(item.productId)?.cost ?? 0, PIASTER_SCALE);
            cost30 += lineCost;
            const prevLast = lastSoldByProd.get(item.productId) || '';
            if (d > prevLast) lastSoldByProd.set(item.productId, d);
            qty30ByProd.set(item.productId, round3((qty30ByProd.get(item.productId) || 0) + Number(item.qty || 0)));

            const ps = prodStats.get(item.productId) || { id: item.productId, name: item.name, revMinor: 0, costMinor: 0, qty: 0 };
            ps.revMinor += lineNet;
            ps.costMinor += lineCost;
            ps.qty = round3(ps.qty + Number(item.qty || 0));
            prodStats.set(item.productId, ps);

            const cat = prodMap.get(item.productId)?.category || 'عام';
            const cs = catStats.get(cat) || { category: cat, revMinor: 0, costMinor: 0 };
            cs.revMinor += lineNet;
            cs.costMinor += lineCost;
            catStats.set(cat, cs);
          }
        } else if (d < d30) {
          for (const item of s.items || []) {
            const prevLast = lastSoldByProd.get(item.productId) || '';
            if (d > prevLast) lastSoldByProd.set(item.productId, d);
          }
        }
      }

      let exp30 = 0;
      for (const e of data.expenses || []) {
        if (e.voided) continue;
        const d = dayOf(e.at);
        if (d >= d30 && d <= todayStr) exp30 += toMinor(e.amount || 0);
      }

      const grossProfit30 = rev30 - cost30;
      const netProfit30 = grossProfit30 - exp30;
      const marginPct = rev30 > 0 ? round2((grossProfit30 / rev30) * 100) : 0;
      const dailyRevAvg = roundHalfUp(rev30 / 30);
      const dailyExpAvg = roundHalfUp(exp30 / 30);
      const breakEvenDaily = marginPct > 0 ? roundHalfUp((dailyExpAvg * 100) / marginPct) : dailyExpAvg;
      const growthPct = revPrev30 > 0 ? round2(((rev30 - revPrev30) / revPrev30) * 100) : (rev30 > 0 ? 100 : 0);

      // Receivables & Payables (integer piasters)
      let receivablesMinor = 0, payablesMinor = 0;
      for (const pt of data.parties || []) {
        const bal = toMinor(pt.balance || 0);
        if (pt.type === 'supplier') payablesMinor += Math.max(0, bal);
        else if (pt.type === 'customer' || pt.type === 'both') {
          if (bal > 0) receivablesMinor += bal;
          else payablesMinor += Math.abs(bal);
        }
      }

      // 30-day Cashflow projection (conservative: 60% receivable collection, 80% payable outflow)
      const projectedInflow30 = rev30 + roundHalfUp(receivablesMinor * 0.6);
      const projectedOutflow30 = cost30 + exp30 + roundHalfUp(payablesMinor * 0.8);
      const projectedNetCash30 = projectedInflow30 - projectedOutflow30;

      // Margin bleeders: items sold below cost or < 8% gross margin
      const marginBleeders = [...prodStats.values()]
        .map((p) => {
          const profitMinor = p.revMinor - p.costMinor;
          const mPct = p.revMinor > 0 ? round2((profitMinor / p.revMinor) * 100) : 0;
          return {
            productId: p.id, name: p.name, qty: p.qty,
            revenue: fromMinor(p.revMinor), cost: fromMinor(p.costMinor),
            profit: fromMinor(profitMinor), marginPct: mPct,
          };
        })
        .filter((p) => p.revenue > 0 && p.marginPct < 8)
        .sort((a, b) => a.profit - b.profit)
        .slice(0, 10);

      // Dead stock capital (> 45 days without sale and stock > 0)
      let deadCapitalMinor = 0;
      const deadStock = [];
      for (const p of data.products || []) {
        if (p.active === false || Number(p.stock || 0) <= 0) continue;
        const lastSold = lastSoldByProd.get(p.id) || '';
        const createdDay = p.createdAt ? dayOf(p.createdAt) : '';
        const idle = lastSold ? lastSold < d45 : (createdDay ? createdDay < d45 : true);
        if (!idle) continue;
        const capMinor = multiplyToMinor(p.stock, p.cost || 0, PIASTER_SCALE);
        deadCapitalMinor += capMinor;
        const suggestPrice = p.price > 0 ? Math.max(round2(p.cost || 0), round2(p.price * 0.85)) : 0;
        deadStock.push({
          productId: p.id, name: p.name, sku: p.sku || '', stock: p.stock,
          costValue: fromMinor(capMinor), currentPrice: p.price || 0,
          suggestedClearancePrice: suggestPrice, lastSold: lastSold || 'لم يُبع بعد',
        });
      }
      deadStock.sort((a, b) => b.costValue - a.costValue);

      const categoryProfit = [...catStats.values()]
        .map((c) => ({
          category: c.category,
          revenue: fromMinor(c.revMinor),
          profit: fromMinor(c.revMinor - c.costMinor),
          marginPct: c.revMinor > 0 ? round2(((c.revMinor - c.costMinor) / c.revMinor) * 100) : 0,
        }))
        .sort((a, b) => b.profit - a.profit);

      const alerts = [];
      if (marginBleeders.some((x) => x.profit < 0)) {
        alerts.push({ level: 'bad', text: `يوجد ${marginBleeders.filter((x) => x.profit < 0).length} صنف يُباع بأقل من سعر التكلفة في آخر 30 يوم.` });
      }
      if (deadCapitalMinor > 0) {
        alerts.push({ level: 'warn', text: `رأس مال مجمد بقيمة ${fromMinor(deadCapitalMinor).toLocaleString('en-US')} ج.م في ${deadStock.length} صنف راكد منذ أكثر من 45 يوم.` });
      }
      if (netProfit30 < 0) {
        alerts.push({ level: 'bad', text: `صافي الربح التشغيلي سالب في آخر 30 يوم (${fromMinor(netProfit30).toLocaleString('en-US')} ج.م). راجع المصروفات والخصومات.` });
      }
      if (revToday < breakEvenDaily && breakEvenDaily > 0) {
        alerts.push({ level: 'info', text: `مبيعات اليوم أقل من نقطة التعادل اليومية (${fromMinor(breakEvenDaily).toLocaleString('en-US')} ج.م).` });
      }

      return {
        period: { from: d30, to: todayStr },
        kpis: {
          revenue30: fromMinor(rev30),
          grossProfit30: fromMinor(grossProfit30),
          expenses30: fromMinor(exp30),
          netProfit30: fromMinor(netProfit30),
          discount30: fromMinor(disc30),
          tax30: fromMinor(tax30),
          refunds30: fromMinor(refunds30),
          refundsCount30,
          invoices30: count30,
          marginPct,
          growthPct,
          revToday: fromMinor(revToday),
          rev7: fromMinor(rev7),
          dailyAvg: fromMinor(dailyRevAvg),
          breakEvenDaily: fromMinor(breakEvenDaily),
          breakEvenHitPct: breakEvenDaily > 0 ? round2((revToday / breakEvenDaily) * 100) : 100,
        },
        cashflow: {
          receivables: fromMinor(receivablesMinor),
          payables: fromMinor(payablesMinor),
          projectedInflow30: fromMinor(projectedInflow30),
          projectedOutflow30: fromMinor(projectedOutflow30),
          projectedNetCash30: fromMinor(projectedNetCash30),
        },
        marginBleeders,
        deadStock: deadStock.slice(0, 15),
        deadCapital: fromMinor(deadCapitalMinor),
        categoryProfit,
        alerts,
      };
    });
  }

  // ------------------------------------------------------------------ 2. Branch Rebalance Hub
  function computeBranches() {
    return cached('branches', () => {
      const todayStr = today();
      const d30 = dayOf(new Date(Date.now() - 29 * DAY_MS).toISOString());
      const warehouses = (data.warehouses || []).filter((w) => w && w.active !== false);
      const list = warehouses.length ? warehouses : [{ id: '__main__', name: 'الفرع الرئيسي', code: 'MAIN', active: true }];
      const stats = new Map(list.map((w) => [w.id, {
        id: w.id, name: w.name, code: w.code || '', revMinor: 0, costMinor: 0,
        refundMinor: 0, invoices: 0, refunds: 0, shiftVarianceMinor: 0,
      }]));
      const prodMap = new Map((data.products || []).map((p) => [p.id, p]));
      const qtyByWhProd = new Map();

      for (const s of data.sales || []) {
        const d = dayOf(s.at);
        if (d < d30 || d > todayStr) continue;
        const wid = stats.has(s.warehouseId) ? s.warehouseId : list[0].id;
        const st = stats.get(wid);
        const totMinor = toMinor(s.total || 0);
        const netMinor = Math.max(0, totMinor - toMinor(s.tax || 0));
        if (s.refunded) { st.refunds += 1; st.refundMinor += totMinor; continue; }
        st.invoices += 1;
        st.revMinor += netMinor;
        for (const l of s.items || []) {
          st.costMinor += multiplyToMinor(l.qty, l.cost ?? prodMap.get(l.productId)?.cost ?? 0, PIASTER_SCALE);
          const k = `${wid}|${l.productId}`;
          qtyByWhProd.set(k, round3((qtyByWhProd.get(k) || 0) + Number(l.qty || 0)));
        }
      }

      for (const sh of data.shifts || []) {
        if (sh.status !== 'closed') continue;
        const d = sh.closedAt ? dayOf(sh.closedAt) : '';
        if (d < d30) continue;
        const wid = stats.has(sh.warehouseId) ? sh.warehouseId : list[0].id;
        stats.get(wid).shiftVarianceMinor += toMinor(sh.difference || sh.variance || 0);
      }

      const leaderboard = [...stats.values()].map((s) => ({
        id: s.id, name: s.name, code: s.code, invoices: s.invoices, refunds: s.refunds,
        revenue: fromMinor(s.revMinor),
        profit: fromMinor(s.revMinor - s.costMinor),
        marginPct: s.revMinor > 0 ? round2(((s.revMinor - s.costMinor) / s.revMinor) * 100) : 0,
        refundValue: fromMinor(s.refundMinor),
        shiftVariance: fromMinor(s.shiftVarianceMinor),
      })).sort((a, b) => b.revenue - a.revenue);

      // Rebalance suggestions across real branches when >= 2 warehouses exist
      const suggestions = [];
      if (warehouses.length >= 2) {
        for (const p of data.products || []) {
          if (p.active === false) continue;
          const stockMap = p.warehouseStocks && typeof p.warehouseStocks === 'object' ? p.warehouseStocks : null;
          if (!stockMap) continue;
          const branchRows = warehouses.map((w) => ({
            id: w.id, name: w.name,
            stock: round3(Number(stockMap[w.id] ?? 0)),
            sold30: round3(qtyByWhProd.get(`${w.id}|${p.id}`) || 0),
          }));
          const donors = branchRows.filter((b) => b.stock >= 10 && b.stock > Math.max(8, b.sold30 * 1.5)).sort((a, b) => b.stock - a.stock);
          const receivers = branchRows.filter((b) => b.sold30 >= 3 && b.stock <= Math.max(2, p.minStock || 3)).sort((a, b) => a.stock - b.stock);
          if (donors.length && receivers.length && donors[0].id !== receivers[0].id) {
            const qty = Math.max(1, Math.min(Math.floor(donors[0].stock / 2), Math.ceil(receivers[0].sold30 / 2)));
            suggestions.push({
              productId: p.id, name: p.name, sku: p.sku || '',
              fromId: donors[0].id, fromName: donors[0].name, fromStock: donors[0].stock,
              toId: receivers[0].id, toName: receivers[0].name, toStock: receivers[0].stock,
              qty,
            });
          }
          if (suggestions.length >= 12) break;
        }
      }

      return {
        period: { from: d30, to: todayStr },
        branchCount: warehouses.length || 1,
        leaderboard,
        suggestions,
        recentTransfers: (data.transfers || []).slice(-10).reverse(),
      };
    });
  }

  // ------------------------------------------------------------------ 3. Win-Back & Loyalty Engine
  function computeWinback() {
    return cached('winback', () => {
      const nowMs = Date.now();
      const byParty = new Map();
      for (const s of data.sales || []) {
        if (s.refunded) continue;
        const key = s.partyId || (s.customer && s.customer !== 'عميل نقدي' ? `name:${s.customer}` : '');
        if (!key) continue;
        const rec = byParty.get(key) || {
          key, partyId: s.partyId || '', name: s.customer || '', phone: '',
          orders: 0, spentMinor: 0, lastAt: s.at,
        };
        rec.orders += 1;
        rec.spentMinor += toMinor(s.total || 0);
        if (Date.parse(s.at) > Date.parse(rec.lastAt || 0)) rec.lastAt = s.at;
        byParty.set(key, rec);
      }
      for (const p of data.parties || []) {
        if (p.type === 'supplier') continue;
        const rec = byParty.get(p.id) || byParty.get(`name:${p.name}`);
        if (rec) { rec.phone = p.phone || ''; rec.partyId = p.id; }
      }

      const vip = [], active = [], atRisk = [], dormant = [];
      for (const c of byParty.values()) {
        const daysIdle = Math.max(0, Math.floor((nowMs - Date.parse(c.lastAt || nowMs)) / DAY_MS));
        const row = {
          partyId: c.partyId, name: c.name || 'عميل', phone: c.phone || '',
          orders: c.orders, totalSpent: fromMinor(c.spentMinor), daysIdle, lastAt: c.lastAt,
        };
        if (daysIdle >= 60) dormant.push(row);
        else if (daysIdle >= 30) atRisk.push(row);
        else if (c.orders >= 4 || c.spentMinor >= 300_000) vip.push(row);
        else active.push(row);
      }
      const sortSpend = (a, b) => b.totalSpent - a.totalSpent;
      vip.sort(sortSpend); atRisk.sort(sortSpend); dormant.sort(sortSpend); active.sort(sortSpend);

      const biz = data.settings?.businessName || 'متجرنا';
      return {
        segments: {
          vip: { count: vip.length, totalValue: fromMinor(vip.reduce((a, x) => a + toMinor(x.totalSpent), 0)), customers: vip.slice(0, 15) },
          active: { count: active.length, totalValue: fromMinor(active.reduce((a, x) => a + toMinor(x.totalSpent), 0)), customers: active.slice(0, 10) },
          atRisk: { count: atRisk.length, totalValue: fromMinor(atRisk.reduce((a, x) => a + toMinor(x.totalSpent), 0)), customers: atRisk.slice(0, 20) },
          dormant: { count: dormant.length, totalValue: fromMinor(dormant.reduce((a, x) => a + toMinor(x.totalSpent), 0)), customers: dormant.slice(0, 20) },
        },
        campaigns: data.winbackCampaigns.slice(0, 20),
        defaultTemplate: `أهلًا {NAME}، وحشتنا في ${biz}! جهّزنا لك خصم خاص {PCT}% بكود: {CODE} صالح لمدة {DAYS} يوم. شرفنا بزيارتك أو اطلب أونلاين الآن.`,
      };
    });
  }

  // ------------------------------------------------------------------ 4. Accountant Pack
  function computeAccountantPack(monthStr = '') {
    const month = MONTH_RE.test(monthStr) ? monthStr : today().slice(0, 7);
    const sales = (data.sales || []).filter((s) => dayOf(s.at).slice(0, 7) === month);
    const expenses = (data.expenses || []).filter((e) => !e.voided && dayOf(e.at).slice(0, 7) === month);
    let revMinor = 0, taxMinor = 0, discMinor = 0, cogsMinor = 0, refundMinor = 0, invoiceCount = 0, refundCount = 0;
    const byMethod = { cash: 0, card: 0, wallet: 0, transfer: 0, credit: 0, other: 0 };
    const prodMap = new Map((data.products || []).map((p) => [p.id, p]));

    for (const s of sales) {
      const totM = toMinor(s.total || 0);
      if (s.refunded) { refundMinor += totM; refundCount += 1; continue; }
      const tM = toMinor(s.tax || 0);
      revMinor += Math.max(0, totM - tM);
      taxMinor += tM;
      discMinor += toMinor(s.discount || 0);
      invoiceCount += 1;
      const mKey = Object.prototype.hasOwnProperty.call(byMethod, s.method) ? s.method : 'other';
      byMethod[mKey] += totM;
      for (const l of s.items || []) {
        cogsMinor += multiplyToMinor(l.qty, l.cost ?? prodMap.get(l.productId)?.cost ?? 0, PIASTER_SCALE);
      }
    }
    const expMinor = expenses.reduce((a, e) => a + toMinor(e.amount || 0), 0);
    const grossProfitMinor = revMinor - cogsMinor;
    const netProfitMinor = grossProfitMinor - expMinor;

    // ETA summary for the month
    const saleIds = new Set(sales.filter((s) => !s.refunded).map((s) => s.id));
    let etaAccepted = 0, etaPending = 0, etaRejected = 0;
    for (const q of data.etaQueue || []) {
      if (!saleIds.has(q.saleId) || q.docKind === 'refund') continue;
      if (q.status === 'valid' || q.status === 'submitted') etaAccepted += 1;
      else if (q.status === 'queued') etaPending += 1;
      else if (q.status === 'invalid' || q.status === 'error') etaRejected += 1;
    }

    const locked = isPeriodLocked(data, `${month}-15`, dayOf);
    const auditRes = verifyAuditChain(data);
    const checklist = [
      { key: 'audit', label: 'سلسلة التدقيق الأمني SHA-256 سليمة', ok: auditRes.ok },
      { key: 'eta', label: 'لا توجد فواتير ضريبية مرفوضة في الشهر', ok: etaRejected === 0 },
      { key: 'shifts', label: 'لا توجد ورديات مفتوحة معلّقة', ok: !(data.shifts || []).some((sh) => sh.status === 'open') },
      { key: 'taxId', label: 'الرقم الضريبي للمنشأة مسجل', ok: /^\d{9}$/.test(String(data.settings?.taxId || '').replace(/\D/g, '')) },
    ];

    return {
      month,
      locked: Boolean(locked),
      lockInfo: locked,
      summary: {
        invoiceCount,
        refundCount,
        netRevenue: fromMinor(revMinor),
        vatOutput: fromMinor(taxMinor),
        discounts: fromMinor(discMinor),
        cogs: fromMinor(cogsMinor),
        grossProfit: fromMinor(grossProfitMinor),
        expenses: fromMinor(expMinor),
        netProfit: fromMinor(netProfitMinor),
        refundsTotal: fromMinor(refundMinor),
      },
      paymentBreakdown: Object.fromEntries(Object.entries(byMethod).map(([k, v]) => [k, fromMinor(v)])),
      eta: { accepted: etaAccepted, pending: etaPending, rejected: etaRejected },
      checklist,
      readyToClose: checklist.every((c) => c.ok),
      lockedPeriods: data.lockedPeriods.slice(0, 24),
    };
  }

  // ------------------------------------------------------------------ 5. Fraud & Loss Prevention Radar
  function computeRadar() {
    return cached('radar', () => {
      const d30 = dayOf(new Date(Date.now() - 29 * DAY_MS).toISOString());
      const todayStr = today();
      const prodMap = new Map((data.products || []).map((p) => [p.id, p]));
      const byStaff = new Map();
      const alerts = [];

      let shopSubM = 0, shopDiscM = 0;
      for (const s of data.sales || []) {
        const d = dayOf(s.at);
        if (d < d30 || d > todayStr) continue;
        const actor = s.by || 'owner';
        const st = byStaff.get(actor) || {
          actor, invoices: 0, refunds: 0, subM: 0, discM: 0, belowCostLines: 0, refundM: 0, priceOverrides: 0,
        };
        if (s.refunded) {
          st.refunds += 1;
          st.refundM += toMinor(s.total || 0);
        } else {
          st.invoices += 1;
          const sm = toMinor(s.subtotal || 0);
          const dm = toMinor(s.discount || 0);
          st.subM += sm;
          st.discM += dm;
          shopSubM += sm;
          shopDiscM += dm;
          for (const l of s.items || []) {
            const p = prodMap.get(l.productId);
            const costM = toMinor(l.cost ?? p?.cost ?? 0);
            const priceM = toMinor(l.price || 0);
            if (costM > 0 && priceM < costM) {
              st.belowCostLines += 1;
              alerts.push({ level: 'bad', kind: 'below_cost', actor, at: s.at, ref: `#${s.no}`, text: `بيع الصنف «${l.name}» بأقل من التكلفة (${fromMinor(priceM)} < ${fromMinor(costM)})` });
            }
            if (p && p.price > 0 && Math.abs(priceM - toMinor(p.price)) >= 100 && !s.couponCode) {
              st.priceOverrides += 1;
            }
          }
        }
        byStaff.set(actor, st);
      }

      const shopDiscPct = shopSubM > 0 ? (shopDiscM / shopSubM) * 100 : 0;
      const staffScores = [...byStaff.values()].map((st) => {
        const discPct = st.subM > 0 ? round2((st.discM / st.subM) * 100) : 0;
        const totalOps = st.invoices + st.refunds;
        const refundPct = totalOps > 0 ? round2((st.refunds / totalOps) * 100) : 0;
        let risk = 0;
        const reasons = [];
        if (st.belowCostLines > 0) { risk += Math.min(40, st.belowCostLines * 15); reasons.push(`${st.belowCostLines} بيع أقل من التكلفة`); }
        if (st.invoices >= 3 && discPct >= 12 && discPct > shopDiscPct * 1.8) { risk += 25; reasons.push(`خصومات مرتفعة (${discPct}%)`); }
        if (totalOps >= 4 && refundPct >= 15) { risk += 25; reasons.push(`نسبة مرتجعات عالية (${refundPct}%)`); }
        if (st.priceOverrides >= 3) { risk += 15; reasons.push(`${st.priceOverrides} تعديل سعر يدوي`); }
        risk = Math.min(100, risk);
        if (risk >= 40) {
          alerts.push({ level: risk >= 65 ? 'bad' : 'warn', kind: 'staff_risk', actor: st.actor, at: todayStr, ref: st.actor, text: `${st.actor}: مؤشر خطورة ${risk}/100 (${reasons.join(' · ')})` });
        }
        return {
          actor: st.actor, invoices: st.invoices, refunds: st.refunds,
          discountPct: discPct, refundPct, belowCostLines: st.belowCostLines,
          priceOverrides: st.priceOverrides, riskScore: risk, reasons,
          level: risk >= 65 ? 'high' : risk >= 35 ? 'medium' : 'low',
        };
      }).sort((a, b) => b.riskScore - a.riskScore);

      const overallRisk = staffScores.length ? Math.round(staffScores.reduce((a, x) => a + x.riskScore, 0) / staffScores.length) : 0;
      const auditOk = verifyAuditChain(data).ok;
      return {
        period: { from: d30, to: todayStr },
        overallRisk,
        securityScore: auditOk ? Math.max(0, 100 - overallRisk) : 0,
        auditChainOk: auditOk,
        avgDiscountPct: round2(shopDiscPct),
        staffScores,
        alerts: alerts.slice(0, 25),
      };
    });
  }

  // ------------------------------------------------------------------ 6. Zero-Error Integrity Auditor
  function computeIntegrity() {
    const checks = [];
    const findings = [];

    // Check 1: Exact piaster verification on every sale
    let badSales = 0;
    for (const s of data.sales || []) {
      const sumLinesM = (s.items || []).reduce((a, l) => a + multiplyToMinor(l.qty, l.price, PIASTER_SCALE), 0);
      const subM = toMinor(s.subtotal ?? fromMinor(sumLinesM));
      const discM = toMinor(s.discount || 0);
      const taxM = toMinor(s.tax || 0);
      const totM = toMinor(s.total || 0);
      const inclOk = Math.abs(subM - discM - totM) <= 1;
      const exclOk = Math.abs(subM - discM + taxM - totM) <= 1;
      if (sumLinesM > 0 && !inclOk && !exclOk) {
        badSales += 1;
        if (findings.length < 15) findings.push({ area: 'sales', ref: `#${s.no}`, message: `فرق حسابي في الفاتورة #${s.no}: ${fromMinor(totM)} مقابل السطور ${fromMinor(sumLinesM)}` });
      }
    }
    checks.push({ key: 'sales_math', label: 'تطابق حسابات جميع الفواتير بالقرش', ok: badSales === 0, count: (data.sales || []).length, errors: badSales });

    // Check 2: Double-entry journal balance (debit === credit in piasters)
    let unbalancedJournals = 0;
    for (const je of data.journalEntries || []) {
      const dM = (je.lines || []).reduce((a, l) => a + toMinor(l.debit || 0), 0);
      const cM = (je.lines || []).reduce((a, l) => a + toMinor(l.credit || 0), 0);
      if (dM !== cM) {
        unbalancedJournals += 1;
        if (findings.length < 15) findings.push({ area: 'journal', ref: je.id, message: `قيد غير متوازن (${fromMinor(dM)} مدين مقابل ${fromMinor(cM)} دائن)` });
      }
    }
    checks.push({ key: 'journal_balance', label: 'توازن القيود المحاسبية (المدين = الدائن)', ok: unbalancedJournals === 0, count: (data.journalEntries || []).length, errors: unbalancedJournals });

    // Check 3: Unique SKU & Barcode integrity
    const skuSeen = new Set();
    let dupSkus = 0;
    for (const p of data.products || []) {
      if (p.active === false) continue;
      const k = String(p.sku || '').trim().toLowerCase();
      if (!k) continue;
      if (skuSeen.has(k)) { dupSkus += 1; if (findings.length < 15) findings.push({ area: 'catalog', ref: k, message: `كود SKU مكرر: ${k}` }); }
      skuSeen.add(k);
    }
    checks.push({ key: 'unique_sku', label: 'تفرد أكواد المنتجات (SKU / PLU)', ok: dupSkus === 0, count: skuSeen.size, errors: dupSkus });

    // Check 4: SHA-256 Audit Chain
    const audit = verifyAuditChain(data);
    checks.push({ key: 'audit_chain', label: 'سلامة سلسلة التدقيق المشفرة SHA-256', ok: audit.ok, count: audit.checked || 0, errors: audit.ok ? 0 : 1 });
    if (!audit.ok) findings.push({ area: 'audit', ref: audit.brokenAt || 'chain', message: audit.reason || 'تم رصد خلل في سلسلة التدقيق' });

    // Check 5: ETA Queue Errors
    const etaErrors = (data.etaQueue || []).filter((q) => q.status === 'invalid' || q.status === 'error').length;
    checks.push({ key: 'eta_queue', label: 'سلامة طابور الفواتير والإيصالات الضريبية', ok: etaErrors === 0, count: (data.etaQueue || []).length, errors: etaErrors });

    const passed = checks.filter((c) => c.ok).length;
    return {
      ok: passed === checks.length,
      healthScore: Math.round((passed / checks.length) * 100),
      checkedAt: new Date().toISOString(),
      checks,
      findings,
      lockedPeriodsCount: (data.lockedPeriods || []).filter((x) => x.active !== false).length,
    };
  }

  // ------------------------------------------------------------------ HTTP Handler
  async function handle(req, res, url, p, method, who) {
    if (!p.startsWith('/api/command/')) return false;
    ensureCommandState(data);
    const isOwner = who === 'owner';

    if (p === '/api/command/onboarding' && method === 'GET') {
      return send(res, 200, {
        onboarding: data.onboarding,
        templates: Object.values(INDUSTRY_TEMPLATES),
        hasData: Boolean((data.products || []).length || (data.sales || []).length),
        businessName: data.settings?.businessName || '',
        taxRate: data.settings?.taxRate ?? 14,
        branches: (data.warehouses || []).filter((w) => w.active !== false),
      });
    }

    if (p === '/api/command/onboarding/apply' && method === 'POST') {
      if (!isOwner) return send(res, 403, { error: 'المالك فقط يمكنه تشغيل معالج الإعداد.' });
      const b = await readJson(req);
      const tpl = INDUSTRY_TEMPLATES[String(b.templateId || 'supermarket')] || INDUSTRY_TEMPLATES.supermarket;
      if (b.businessName) data.settings.businessName = clean(b.businessName, 80);
      if (b.phone !== undefined) data.settings.phone = clean(b.phone, 30);
      if (b.taxId !== undefined) data.settings.taxId = clean(String(b.taxId).replace(/\D/g, ''), 12);
      if (b.taxRate != null && b.taxRate !== '') data.settings.taxRate = Math.max(0, Math.min(30, round2(b.taxRate)));
      data.settings.businessType = tpl.businessType;
      data.settings.salesModes = [...tpl.salesModes];
      data.settings.categories = [...new Set([...(data.settings.categories || []).filter((x) => x && x !== 'عام'), ...tpl.categories])];
      data.settings.units = [...new Set([...(data.settings.units || []), ...tpl.units])];

      // Optional initial branches (preserve existing IDs if a single default warehouse exists with no sales)
      const branchNames = Array.isArray(b.branches) ? b.branches.map((x) => clean(x, 60)).filter(Boolean).slice(0, 10) : [];
      if (branchNames.length) {
        if (!Array.isArray(data.warehouses)) data.warehouses = [];
        if (!data.warehouses.length) {
          data.warehouses = branchNames.map((name, i) => ({
            id: `wh-${crypto.randomUUID().slice(0, 8)}`,
            name,
            code: `BR${i + 1}`,
            active: true,
            createdAt: new Date().toISOString(),
          }));
        } else if (data.warehouses.length === 1 && !(data.sales || []).length) {
          data.warehouses[0].name = branchNames[0];
          const existing = new Set(data.warehouses.map((w) => w.name));
          for (let i = 1; i < branchNames.length; i++) {
            const name = branchNames[i];
            if (existing.has(name)) continue;
            existing.add(name);
            data.warehouses.push({
              id: `wh-${crypto.randomUUID().slice(0, 8)}`,
              name,
              code: `BR${data.warehouses.length + 1}`,
              active: true,
              createdAt: new Date().toISOString(),
            });
          }
        }
      }
      if (b.loadDemo && tpl.demoProfile && !(data.products || []).length) {
        loadDemoProfile(data, tpl.demoProfile);
        ensureCommerce(data);
        if (books) syncDemoBooks(data, books);
      }
      data.onboarding = { completed: true, template: tpl.id, completedAt: new Date().toISOString(), step: 3 };
      recordAudit(data, { action: 'onboarding.complete', entity: 'system', entityId: tpl.id, actor: req.actor || 'owner', after: { template: tpl.id, loadDemo: Boolean(b.loadDemo) } });
      invalidateCache();
      flush();
      return send(res, 200, { ok: true, onboarding: data.onboarding, template: tpl.id });
    }

    if (!isOwner && !(req.perms || []).includes('reports') && !(req.perms || []).includes('accounting')) {
      return send(res, 403, { error: 'هذه اللوحة مخصصة للمالك أو المدير المالي فقط.' });
    }

    if (p === '/api/command/cfo' && method === 'GET') {
      return send(res, 200, computeCfo());
    }
    if (p === '/api/command/branches' && method === 'GET') {
      return send(res, 200, computeBranches());
    }
    if (p === '/api/command/branches/transfer' && method === 'POST') {
      if (!isOwner) return send(res, 403, { error: 'المالك فقط يمكنه تنفيذ تحويل المخزون.' });
      const b = await readJson(req);
      const qty = Math.max(0.001, round3(b.qty || 0));
      const prod = (data.products || []).find((x) => x.id === b.productId);
      if (!prod) return send(res, 400, { error: 'المنتج غير موجود.' });
      const fromWh = (data.warehouses || []).find((w) => w.id === b.fromId);
      const toWh = (data.warehouses || []).find((w) => w.id === b.toId);
      if (!fromWh || !toWh || fromWh.id === toWh.id) return send(res, 400, { error: 'اختر فرعين مختلفين.' });
      if (!prod.warehouseStocks || typeof prod.warehouseStocks !== 'object') prod.warehouseStocks = {};
      const fromStock = round3(Number(prod.warehouseStocks[fromWh.id] ?? 0));
      if (fromStock < qty) return send(res, 400, { error: `الرصيد في ${fromWh.name} غير كافٍ (${fromStock}).` });
      prod.warehouseStocks[fromWh.id] = round3(fromStock - qty);
      prod.warehouseStocks[toWh.id] = round3(Number(prod.warehouseStocks[toWh.id] ?? 0) + qty);
      const tr = {
        id: crypto.randomUUID(), productId: prod.id, productName: prod.name,
        fromId: fromWh.id, fromName: fromWh.name, toId: toWh.id, toName: toWh.name,
        qty, actor: req.actor || 'owner', at: new Date().toISOString(), status: 'completed',
      };
      data.transfers.push(tr);
      recordAudit(data, { action: 'branch.transfer', entity: 'transfer', entityId: tr.id, actor: req.actor || 'owner', after: tr });
      if (typeof onTransfer === 'function') /** @type {any} */ (onTransfer)(tr);
      invalidateCache();
      save();
      return send(res, 201, { ok: true, transfer: tr });
    }

    if (p === '/api/command/winback' && method === 'GET') {
      return send(res, 200, computeWinback());
    }
    if (p === '/api/command/winback/campaign' && method === 'POST') {
      if (!isOwner) return send(res, 403, { error: 'المالك فقط يمكنه إطلاق حملات الاسترجاع.' });
      const b = await readJson(req);
      const segment = ['atRisk', 'dormant', 'vip'].includes(b.segment) ? b.segment : 'atRisk';
      const discountPct = Math.max(1, Math.min(50, round2(b.discountPct || 10)));
      const validDays = Math.max(1, Math.min(60, Math.floor(Number(b.validDays) || 7)));
      const code = `WB-${crypto.randomBytes(2).toString('hex').toUpperCase()}-${Math.round(discountPct)}`;
      const expiresAt = new Date(Date.now() + validDays * DAY_MS).toISOString();
      ensureCommerce(data);
      const coupon = {
        id: crypto.randomUUID(), code, type: 'percent', value: discountPct,
        active: true, expiresAt, minOrder: 0, uses: 0, maxUses: 500, createdAt: new Date().toISOString(),
      };
      data.coupons.unshift(coupon);
      const wb = computeWinback();
      const targetCount = wb.segments[segment]?.count || 0;
      const biz = data.settings?.businessName || 'متجرنا';
      const message = `أهلًا! وحشتنا في ${biz}. جهزنا لك خصم ${discountPct}% بكود: ${code} صالح لمدة ${validDays} أيام.`;
      const camp = {
        id: crypto.randomUUID(), name: clean(b.name || `حملة استرجاع ${segment}`, 80),
        segment, code, discountPct, validDays, targetCount, expiresAt, message,
        createdAt: new Date().toISOString(), actor: req.actor || 'owner',
      };
      data.winbackCampaigns.unshift(camp);
      recordAudit(data, { action: 'winback.campaign.create', entity: 'campaign', entityId: camp.id, actor: req.actor || 'owner', after: { code, segment, discountPct } });
      invalidateCache();
      save();
      return send(res, 201, { ok: true, campaign: camp, coupon });
    }

    if (p === '/api/command/accountant' && method === 'GET') {
      const pack = computeAccountantPack(url.searchParams.get('month') || '');
      if (url.searchParams.get('export') === 'csv') {
        const lines = [
          ['البند', 'القيمة'].map(csvCell).join(','),
          ['الشهر المحاسبي', pack.month].map(csvCell).join(','),
          ['الحالة', pack.locked ? 'مقفلة' : 'مفتوحة'].map(csvCell).join(','),
          ['عدد الفواتير', pack.summary.invoiceCount].map(csvCell).join(','),
          ['صافي المبيعات (بدون ضريبة)', pack.summary.netRevenue].map(csvCell).join(','),
          ['ضريبة القيمة المضافة', pack.summary.vatOutput].map(csvCell).join(','),
          ['إجمالي الخصومات', pack.summary.discounts].map(csvCell).join(','),
          ['تكلفة البضاعة المباعة', pack.summary.cogs].map(csvCell).join(','),
          ['مجمل الربح', pack.summary.grossProfit].map(csvCell).join(','),
          ['المصروفات', pack.summary.expenses].map(csvCell).join(','),
          ['صافي الربح', pack.summary.netProfit].map(csvCell).join(','),
          ['إجمالي المرتجعات', pack.summary.refundsTotal].map(csvCell).join(','),
          ['فواتير ETA المقبولة/المرسلة', pack.eta.accepted].map(csvCell).join(','),
          ['فواتير ETA المعلقة', pack.eta.pending].map(csvCell).join(','),
          ['فواتير ETA المرفوضة', pack.eta.rejected].map(csvCell).join(','),
        ];
        return send(res, 200, '\ufeff' + lines.join('\r\n'), {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="accountant-pack-${pack.month}.csv"`,
        });
      }
      return send(res, 200, pack);
    }

    if (p === '/api/command/accountant/lock' && method === 'POST') {
      if (!isOwner) return send(res, 403, { error: 'المالك فقط يمكنه قفل الفترة المحاسبية.' });
      const b = await readJson(req);
      const month = MONTH_RE.test(b.month || '') ? b.month : '';
      if (!month) return send(res, 400, { error: 'اختر شهرًا صحيحًا بصيغة YYYY-MM.' });
      const existing = data.lockedPeriods.find((x) => x.month === month);
      if (existing) { existing.active = true; existing.lockedAt = new Date().toISOString(); existing.lockedBy = req.actor || 'owner'; }
      else data.lockedPeriods.unshift({ month, active: true, lockedAt: new Date().toISOString(), lockedBy: req.actor || 'owner', note: clean(b.note || '', 120) });
      recordAudit(data, { action: 'period.lock', entity: 'period', entityId: month, actor: req.actor || 'owner', after: { month } });
      invalidateCache();
      flush();
      return send(res, 200, { ok: true, month, locked: true });
    }

    if (p === '/api/command/accountant/unlock' && method === 'POST') {
      if (!isOwner) return send(res, 403, { error: 'المالك فقط يمكنه فتح الفترة المحاسبية.' });
      const b = await readJson(req);
      const month = MONTH_RE.test(b.month || '') ? b.month : '';
      const existing = data.lockedPeriods.find((x) => x.month === month);
      if (!existing) return send(res, 404, { error: 'الفترة غير مقفلة.' });
      existing.active = false;
      existing.unlockedAt = new Date().toISOString();
      existing.unlockedBy = req.actor || 'owner';
      recordAudit(data, { action: 'period.unlock', entity: 'period', entityId: month, actor: req.actor || 'owner', after: { month, reason: clean(b.reason || '', 120) } });
      invalidateCache();
      flush();
      return send(res, 200, { ok: true, month, locked: false });
    }

    if (p === '/api/command/radar' && method === 'GET') {
      return send(res, 200, computeRadar());
    }
    if (p === '/api/command/integrity' && method === 'GET') {
      return send(res, 200, computeIntegrity());
    }

    return send(res, 404, { error: 'المسار غير موجود.' });
  }

  return {
    handle,
    invalidateCache,
    computeCfo,
    computeBranches,
    computeWinback,
    computeAccountantPack,
    computeRadar,
    computeIntegrity,
    checkPeriodLock: (isoOrDate) => checkPeriodLock(data, isoOrDate, dayOf),
  };
}
