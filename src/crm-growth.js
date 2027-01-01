// Professional Revenue-Driving CRM Engine (offline-ready, zero external deps).
// Provides RFM customer segmentation, Customer 360°, Market Basket cross-sell,
// opt-out-safe WhatsApp campaigns with quiet-hours & ROI attribution, follow-up
// tasks, tiered loyalty ledger, and daily Next Best Actions for shop owners.
import crypto from 'node:crypto';
import { round2 as r2 } from './money.js';
import { dayIn, hourIn, resolveShopTimeZone } from './day.js';

const DAY_MS = 86_400_000;

export const CRM_SEGMENTS = [
  { key: 'vip', label: 'VIP كبار العملاء', tone: 'good' },
  { key: 'loyal', label: 'مخلص متكرر', tone: 'good' },
  { key: 'new', label: 'عميل جديد', tone: 'info' },
  { key: 'regular', label: 'نشط عادي', tone: 'info' },
  { key: 'at_risk', label: 'معرّض للفقد', tone: 'warn' },
  { key: 'dormant', label: 'خامل', tone: 'off' },
  { key: 'debtor', label: 'عليه مستحقات', tone: 'bad' },
];

export const LOYALTY_TIERS = [
  { key: 'platinum', label: 'بلاتيني', minSpend: 10000, multiplier: 2, tone: 'good' },
  { key: 'gold', label: 'ذهبي', minSpend: 4000, multiplier: 1.5, tone: 'warn' },
  { key: 'silver', label: 'فضي', minSpend: 1000, multiplier: 1.2, tone: 'info' },
  { key: 'bronze', label: 'برونزي', minSpend: 0, multiplier: 1, tone: 'off' },
];

export const CAMPAIGN_TEMPLATES = [
  {
    key: 'winback_at_risk',
    title: 'استعادة العملاء المعرّضين للفقد',
    segment: 'at_risk',
    body: 'أهلاً {{name}} 👋 وحشتنا في {{shop}}! جهّزنالك عرض خاص بمناسبة عودتك. استخدم الكود {{coupon}} في زيارتك الجاية أو اطلب مباشرة على الواتساب. للإلغاء أرسل: إيقاف',
  },
  {
    key: 'vip_exclusive',
    title: 'عرض حصري لعملاء VIP',
    segment: 'vip',
    body: 'شكراً لثقتك الدائمة في {{shop}} يا {{name}} ⭐ لك أولوية خاصة وخصم حصري بكود {{coupon}} قبل أي حد تاني. يسعدنا خدمتك دائماً! للإلغاء أرسل: إيقاف',
  },
  {
    key: 'dormant_revive',
    title: 'تنشيط العملاء الخاملين',
    segment: 'dormant',
    body: 'مساء الخير {{name}}! بقالنا فترة ما شوفناكش في {{shop}}. وصلنا أصناف جديدة بأسعار ممتازة + هدية خصم بكود {{coupon}}. ننتظرك! للإلغاء أرسل: إيقاف',
  },
  {
    key: 'quote_followup',
    title: 'متابعة عروض الأسعار',
    segment: 'all',
    body: 'أهلاً {{name}}، بنتابع معاك بخصوص عرض السعر الأخير من {{shop}}. لو محتاج أي تعديل في الكميات أو الأصناف إحنا جاهزين فوراً! للإلغاء أرسل: إيقاف',
  },
  {
    key: 'friendly_collect',
    title: 'تذكير ودي بالمستحقات',
    segment: 'debtor',
    body: 'أهلاً {{name}}، تذكير لطيف من {{shop}} بخصوص الرصيد المتبقي على الحساب ({{balance}}). لو تحب تسدد كاش أو إنستاباي أو محفظة إحنا في الخدمة.',
  },
  {
    key: 'welcome_new',
    title: 'ترحيب وشكر بعد أول شراء',
    segment: 'new',
    body: 'نوّرتنا في {{shop}} يا {{name}} 🎉 شكراً على زيارتك الأولى. كود {{coupon}} هيكون خصم ترحيبي على طلبك الجاي! للإلغاء أرسل: إيقاف',
  },
];

export const DEFAULT_CRM_SETTINGS = {
  quietStartHour: 10,
  quietEndHour: 21,
  weeklyCap: 2,
  attributionDays: 14,
  referralBonusPoints: 50,
};

function normDigits(v) {
  return String(v ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}

export function normalizePhoneKey(phone) {
  const digits = normDigits(phone).replace(/\D/g, '');
  if (digits.length < 8) return '';
  return digits.slice(-9);
}

export function ensureCrmGrowthState(data) {
  if (!data || typeof data !== 'object') return data;
  if (!Array.isArray(data.parties)) data.parties = [];
  if (!Array.isArray(data.sales)) data.sales = [];
  if (!Array.isArray(data.products)) data.products = [];
  if (!Array.isArray(data.deals)) data.deals = [];
  if (!Array.isArray(data.quotes)) data.quotes = [];
  if (!Array.isArray(data.interactions)) data.interactions = [];
  if (!Array.isArray(data.batches)) data.batches = [];
  if (!Array.isArray(data.whatsappOptOuts)) data.whatsappOptOuts = [];
  if (!Array.isArray(data.crmTasks)) data.crmTasks = [];
  if (!Array.isArray(data.crmCampaigns)) data.crmCampaigns = [];
  if (!Array.isArray(data.crmConsents)) data.crmConsents = [];
  if (!Array.isArray(data.crmLoyaltyLedger)) data.crmLoyaltyLedger = [];
  if (!Array.isArray(data.crmReferrals)) data.crmReferrals = [];
  if (!data.settings || typeof data.settings !== 'object') data.settings = {};
  data.settings.crm = { ...DEFAULT_CRM_SETTINGS, ...(data.settings.crm || {}) };
  return data;
}

export function resolveLoyaltyTier(totalSpend) {
  const spend = Number(totalSpend) || 0;
  for (const tier of LOYALTY_TIERS) {
    if (spend >= tier.minSpend) return tier;
  }
  return LOYALTY_TIERS[LOYALTY_TIERS.length - 1];
}

function makeReferralCode(party) {
  const cleanId = String(party?.id || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-4)
    .toUpperCase();
  const seed = String(party?.code || cleanId || 'REF')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  return `DK-${seed.slice(-6)}${cleanId.slice(-2) || '01'}`;
}

export function isCustomerOptedOut(data, { partyId = '', phone = '' } = {}) {
  ensureCrmGrowthState(data);
  const party = partyId ? data.parties.find((p) => p.id === partyId) : null;
  const key = normalizePhoneKey(phone || party?.phone || '');
  if (key) {
    const waBlocked = data.whatsappOptOuts.some((entry) => normalizePhoneKey(entry) === key);
    if (waBlocked) return true;
  }
  const consent = data.crmConsents.find(
    (c) => (partyId && c.partyId === partyId) || (key && c.phoneKey && c.phoneKey === key)
  );
  return Boolean(consent && consent.marketingConsent === false);
}

export function setCustomerConsent(data, { partyId = '', phone = '', marketingConsent, reason = '', actor = 'owner' }) {
  ensureCrmGrowthState(data);
  const party = partyId ? data.parties.find((p) => p.id === partyId) : null;
  const rawPhone = String(phone || party?.phone || '').trim();
  const phoneKey = normalizePhoneKey(rawPhone);
  if (!partyId && !phoneKey) {
    return { error: 'يرجى تحديد العميل أو رقم هاتف صحيح', status: 400 };
  }
  const allowed = Boolean(marketingConsent);
  const nowIso = new Date().toISOString();
  let rec = data.crmConsents.find(
    (c) => (partyId && c.partyId === partyId) || (phoneKey && c.phoneKey && c.phoneKey === phoneKey)
  );
  if (!rec) {
    rec = {
      id: crypto.randomUUID(),
      partyId: party?.id || partyId || '',
      phone: rawPhone,
      phoneKey,
      marketingConsent: allowed,
      reason: String(reason || '').slice(0, 200),
      updatedAt: nowIso,
      updatedBy: actor,
    };
    data.crmConsents.unshift(rec);
  } else {
    rec.partyId = rec.partyId || party?.id || partyId || '';
    rec.phone = rawPhone || rec.phone;
    rec.phoneKey = phoneKey || rec.phoneKey;
    rec.marketingConsent = allowed;
    rec.reason = String(reason || (allowed ? 'موافقة العميل' : 'طلب إيقاف')).slice(0, 200);
    rec.updatedAt = nowIso;
    rec.updatedBy = actor;
  }

  if (!allowed) {
    if (rawPhone && !data.whatsappOptOuts.some((e) => normalizePhoneKey(e) === phoneKey)) {
      data.whatsappOptOuts.push(rawPhone);
    }
    // Immediately cancel pending/scheduled campaign recipients for this customer.
    for (const camp of data.crmCampaigns) {
      for (const r of camp.recipients || []) {
        const matchParty = partyId && r.partyId === partyId;
        const matchPhone = phoneKey && normalizePhoneKey(r.phone) === phoneKey;
        if ((matchParty || matchPhone) && (r.status === 'queued' || r.status === 'scheduled')) {
          r.status = 'opted_out';
          r.note = 'تم الإلغاء تلقائياً بسبب طلب إيقاف الرسائل';
        }
      }
    }
  } else if (phoneKey) {
    data.whatsappOptOuts = data.whatsappOptOuts.filter((e) => normalizePhoneKey(e) !== phoneKey);
  }

  return { consent: rec };
}

export function applyWhatsAppOptOut(data, fromPhone) {
  ensureCrmGrowthState(data);
  const phoneKey = normalizePhoneKey(fromPhone);
  if (!phoneKey) return { optedOut: false, matchedParties: 0 };
  const matches = data.parties.filter((p) => p.type === 'customer' && normalizePhoneKey(p.phone) === phoneKey);
  if (matches.length) {
    for (const p of matches) {
      setCustomerConsent(data, {
        partyId: p.id,
        phone: fromPhone,
        marketingConsent: false,
        reason: 'إلغاء اشتراك تلقائي عبر واتساب',
        actor: 'whatsapp-webhook',
      });
    }
  } else {
    setCustomerConsent(data, {
      phone: fromPhone,
      marketingConsent: false,
      reason: 'إلغاء اشتراك تلقائي عبر واتساب',
      actor: 'whatsapp-webhook',
    });
  }
  return { optedOut: true, matchedParties: matches.length };
}

export function isWithinQuietHours(data, now = Date.now()) {
  ensureCrmGrowthState(data);
  const tz = resolveShopTimeZone(data);
  const start = Number(data.settings.crm.quietStartHour ?? 10);
  const end = Number(data.settings.crm.quietEndHour ?? 21);
  const hour = hourIn(tz, now);
  return hour >= start && hour < end;
}

function countWeeklySends(data, partyId, phoneKey, nowMs) {
  const since = nowMs - 7 * DAY_MS;
  let count = 0;
  for (const camp of data.crmCampaigns) {
    if (!camp.createdAt) continue;
    const campMs = Date.parse(camp.createdAt);
    if (!Number.isFinite(campMs) || campMs < since) continue;
    for (const r of camp.recipients || []) {
      if (!['sent', 'queued', 'scheduled', 'ready_link'].includes(r.status)) continue;
      if ((partyId && r.partyId === partyId) || (phoneKey && normalizePhoneKey(r.phone) === phoneKey)) {
        count += 1;
      }
    }
  }
  return count;
}

function scoreQuintile(value, sortedValues, invert = false) {
  if (!sortedValues.length) return 1;
  let below = 0;
  for (const v of sortedValues) {
    if (v <= value) below += 1;
  }
  const rank = Math.min(5, Math.max(1, Math.ceil((below / sortedValues.length) * 5)));
  return invert ? 6 - rank : rank;
}

function dayDiff(fromYmd, toYmd) {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 9999;
  return Math.round((b - a) / DAY_MS);
}

export function computeRfmSegments(data, now = Date.now()) {
  ensureCrmGrowthState(data);
  const tz = resolveShopTimeZone(data);
  const today = dayIn(tz, now);
  const customers = data.parties.filter((p) => p.type === 'customer' && p.active !== false);
  const salesByParty = new Map();

  for (const s of data.sales) {
    if (s.refunded || !s.partyId) continue;
    const arr = salesByParty.get(s.partyId) || [];
    arr.push(s);
    salesByParty.set(s.partyId, arr);
  }

  const rawRows = customers.map((p) => {
    const list = salesByParty.get(p.id) || [];
    let totalSpent = 0;
    let lastDay = '';
    let firstDay = '';
    const itemMap = new Map();
    for (const s of list) {
      totalSpent += Number(s.total) || 0;
      const d = dayIn(tz, s.at || now);
      if (!lastDay || d > lastDay) lastDay = d;
      if (!firstDay || d < firstDay) firstDay = d;
      for (const it of s.items || []) {
        if (!it?.productId) continue;
        const prev = itemMap.get(it.productId) || { productId: it.productId, name: it.name || 'صنف', qty: 0, spent: 0 };
        prev.qty += Number(it.qty) || 0;
        prev.spent = r2(prev.spent + (Number(it.qty) || 0) * (Number(it.price) || 0));
        itemMap.set(it.productId, prev);
      }
    }
    const ordersCount = list.length;
    const daysSinceLast = lastDay ? Math.max(0, dayDiff(lastDay, today)) : 9999;
    const daysSinceFirst = firstDay ? Math.max(0, dayDiff(firstDay, today)) : 9999;
    const avgTicket = ordersCount ? r2(totalSpent / ordersCount) : 0;
    const favoriteProducts = [...itemMap.values()].sort((a, b) => b.spent - a.spent).slice(0, 3);
    const tier = resolveLoyaltyTier(totalSpent);
    return {
      party: p,
      ordersCount,
      totalSpent: r2(totalSpent),
      avgTicket,
      lastDay,
      firstDay,
      daysSinceLast,
      daysSinceFirst,
      favoriteProducts,
      tier,
    };
  });

  const activeRows = rawRows.filter((r) => r.ordersCount > 0);
  const recencySorted = activeRows.map((r) => r.daysSinceLast).sort((a, b) => a - b);
  const freqSorted = activeRows.map((r) => r.ordersCount).sort((a, b) => a - b);
  const monSorted = activeRows.map((r) => r.totalSpent).sort((a, b) => a - b);

  const summaryMap = new Map(CRM_SEGMENTS.map((s) => [s.key, { ...s, count: 0, revenue: 0 }]));
  const enriched = rawRows.map((row) => {
    const rScore = row.ordersCount ? scoreQuintile(row.daysSinceLast, recencySorted, true) : 1;
    const fScore = row.ordersCount ? scoreQuintile(row.ordersCount, freqSorted, false) : 1;
    const mScore = row.ordersCount ? scoreQuintile(row.totalSpent, monSorted, false) : 1;
    const balance = r2(row.party.balance || 0);
    const optedOut = isCustomerOptedOut(data, { partyId: row.party.id, phone: row.party.phone });

    let segment = 'dormant';
    if (balance > 0 && row.daysSinceLast >= 14) {
      segment = 'debtor';
    } else if (row.ordersCount === 0) {
      segment = balance > 0 ? 'debtor' : 'dormant';
    } else if (row.daysSinceLast > 60) {
      segment = 'dormant';
    } else if (row.daysSinceLast >= 21 && (row.ordersCount >= 2 || row.totalSpent >= 500)) {
      segment = 'at_risk';
    } else if (mScore >= 4 && rScore >= 3 && row.ordersCount >= 2) {
      segment = 'vip';
    } else if (row.ordersCount >= 3 && row.daysSinceLast <= 30) {
      segment = 'loyal';
    } else if (row.daysSinceFirst <= 21 && row.ordersCount <= 2) {
      segment = 'new';
    } else {
      segment = 'regular';
    }

    const bucket = summaryMap.get(segment);
    if (bucket) {
      bucket.count += 1;
      bucket.revenue = r2(bucket.revenue + row.totalSpent);
    }

    return {
      id: row.party.id,
      code: row.party.code || '',
      name: row.party.name,
      phone: row.party.phone || '',
      balance,
      points: Number(row.party.points) || 0,
      referralCode: row.party.referralCode || makeReferralCode(row.party),
      ordersCount: row.ordersCount,
      totalSpent: row.totalSpent,
      avgTicket: row.avgTicket,
      lastDay: row.lastDay,
      daysSinceLast: row.daysSinceLast === 9999 ? null : row.daysSinceLast,
      rScore,
      fScore,
      mScore,
      rfmScore: rScore + fScore + mScore,
      segment,
      segmentLabel: summaryMap.get(segment)?.label || segment,
      tier: row.tier,
      favoriteProducts: row.favoriteProducts,
      optedOut,
      marketingConsent: !optedOut,
    };
  });

  enriched.sort((a, b) => b.totalSpent - a.totalSpent || b.ordersCount - a.ordersCount);
  const totalRevenue = r2(enriched.reduce((s, c) => s + c.totalSpent, 0));
  const repeatCount = enriched.filter((c) => c.ordersCount >= 2).length;
  const activeCount = enriched.filter((c) => c.ordersCount >= 1).length;
  return {
    asOfDay: today,
    timeZone: tz,
    customers: enriched,
    segments: [...summaryMap.values()],
    summary: {
      totalCustomers: enriched.length,
      activeCustomers: activeCount,
      repeatCustomers: repeatCount,
      repeatRate: activeCount ? r2((repeatCount / activeCount) * 100) : 0,
      totalRevenue,
      avgCustomerValue: activeCount ? r2(totalRevenue / activeCount) : 0,
      optedOutCount: enriched.filter((c) => c.optedOut).length,
      vipCount: summaryMap.get('vip')?.count || 0,
      atRiskCount: summaryMap.get('at_risk')?.count || 0,
      atRiskRevenue: summaryMap.get('at_risk')?.revenue || 0,
      dormantCount: summaryMap.get('dormant')?.count || 0,
      debtorCount: summaryMap.get('debtor')?.count || 0,
    },
  };
}

/**
 * @param {any} data
 * @param {{ productIds?: string[], limit?: number, days?: number, now?: number }} [opts]
 */
export function computeCrossSellPairs(data, { productIds = [], limit = 5, days = 90, now = Date.now() } = {}) {
  ensureCrmGrowthState(data);
  const tz = resolveShopTimeZone(data);
  const since = dayIn(tz, now - days * DAY_MS);
  const prodById = new Map(data.products.filter((p) => p.active !== false).map((p) => [p.id, p]));
  const pairCounts = new Map();
  const itemCounts = new Map();

  for (const s of data.sales) {
    if (s.refunded) continue;
    const d = dayIn(tz, s.at || now);
    if (d < since) continue;
    const uniq = [...new Set((s.items || []).map((i) => i.productId).filter((id) => id && prodById.has(id)))];
    if (uniq.length < 2) {
      if (uniq.length === 1) itemCounts.set(uniq[0], (itemCounts.get(uniq[0]) || 0) + 1);
      continue;
    }
    for (const id of uniq) itemCounts.set(id, (itemCounts.get(id) || 0) + 1);
    for (let i = 0; i < uniq.length; i += 1) {
      for (let j = i + 1; j < uniq.length; j += 1) {
        const a = uniq[i] < uniq[j] ? uniq[i] : uniq[j];
        const b = uniq[i] < uniq[j] ? uniq[j] : uniq[i];
        const key = `${a}|${b}`;
        pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
      }
    }
  }

  const cartSet = new Set((productIds || []).filter(Boolean));
  if (cartSet.size) {
    const scoreMap = new Map();
    for (const [key, count] of pairCounts.entries()) {
      const [a, b] = key.split('|');
      let target = null;
      let source = null;
      if (cartSet.has(a) && !cartSet.has(b)) {
        source = a;
        target = b;
      } else if (cartSet.has(b) && !cartSet.has(a)) {
        source = b;
        target = a;
      }
      if (!target) continue;
      const p = prodById.get(target);
      if (!p || (!data.settings.allowNegative && Number(p.stock) <= 0)) continue;
      const prev = scoreMap.get(target) || {
        productId: target,
        name: p.name,
        price: p.price,
        stock: p.stock,
        count: 0,
        pairedWith: [],
      };
      prev.count += count;
      const srcName = prodById.get(source)?.name;
      if (srcName && !prev.pairedWith.includes(srcName)) prev.pairedWith.push(srcName);
      scoreMap.set(target, prev);
    }
    return [...scoreMap.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, limit);
  }

  const rows = [];
  for (const [key, count] of pairCounts.entries()) {
    if (count < 2) continue;
    const [a, b] = key.split('|');
    const pa = prodById.get(a);
    const pb = prodById.get(b);
    if (!pa || !pb) continue;
    const denom = Math.max(1, Math.min(itemCounts.get(a) || 1, itemCounts.get(b) || 1));
    rows.push({
      productA: { id: pa.id, name: pa.name, price: pa.price },
      productB: { id: pb.id, name: pb.name, price: pb.price },
      count,
      confidence: Math.min(100, Math.round((count / denom) * 100)),
      bundleSuggestedPrice: r2((Number(pa.price) + Number(pb.price)) * 0.92),
    });
  }
  return rows.sort((x, y) => y.count - x.count || y.confidence - x.confidence).slice(0, limit);
}

export function getCustomer360(data, partyId, now = Date.now()) {
  ensureCrmGrowthState(data);
  const party = data.parties.find((p) => p.id === partyId);
  if (!party) return null;
  const rfm = computeRfmSegments(data, now);
  const profile = rfm.customers.find((c) => c.id === partyId) || {
    id: party.id,
    code: party.code || '',
    name: party.name,
    phone: party.phone || '',
    balance: r2(party.balance || 0),
    points: Number(party.points) || 0,
    referralCode: party.referralCode || makeReferralCode(party),
    ordersCount: 0,
    totalSpent: 0,
    avgTicket: 0,
    lastDay: '',
    daysSinceLast: null,
    rScore: 1,
    fScore: 1,
    mScore: 1,
    rfmScore: 3,
    segment: 'dormant',
    segmentLabel: 'خامل',
    tier: resolveLoyaltyTier(0),
    favoriteProducts: [],
    optedOut: isCustomerOptedOut(data, { partyId: party.id, phone: party.phone }),
    marketingConsent: !isCustomerOptedOut(data, { partyId: party.id, phone: party.phone }),
  };

  const recentSales = data.sales
    .filter((s) => s.partyId === partyId)
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, 15)
    .map((s) => ({
      id: s.id,
      no: s.no,
      total: r2(s.total),
      tax: r2(s.tax || 0),
      method: s.method,
      refunded: Boolean(s.refunded),
      at: s.at,
      itemsCount: (s.items || []).reduce((acc, i) => acc + (Number(i.qty) || 0), 0),
    }));

  const quotes = data.quotes
    .filter((q) => q.partyId === partyId)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, 10);
  const deals = data.deals
    .filter((d) => d.partyId === partyId)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    .slice(0, 10);
  const tasks = data.crmTasks
    .filter((t) => t.partyId === partyId)
    .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
  const interactions = data.interactions
    .filter((i) => i.partyId === partyId)
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, 20);
  const loyaltyLedger = data.crmLoyaltyLedger
    .filter((l) => l.partyId === partyId)
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, 20);
  const referrals = data.crmReferrals.filter((r) => r.referrerId === partyId);

  const favIds = (profile.favoriteProducts || []).map((f) => f.productId);
  const crossSell = favIds.length ? computeCrossSellPairs(data, { productIds: favIds, limit: 3, now }) : [];

  const recommendations = [];
  if (profile.segment === 'at_risk' || (profile.segment === 'vip' && (profile.daysSinceLast || 0) >= 18)) {
    recommendations.push('ابعت رسالة استعادة لطيفة بكوبون خصم مخصص لأن العميل لم يشترِ مؤخراً.');
  }
  if (profile.balance > 0) {
    recommendations.push(`عليه رصيد ${r2(profile.balance)} — أرسل تذكير سداد ودي مع خيارات الدفع السريع.`);
  }
  if (quotes.some((q) => q.status === 'open')) {
    recommendations.push('لديه عرض سعر مفتوح — تابعه اليوم لتحويله إلى فاتورة.');
  }
  if (crossSell.length) {
    recommendations.push(`اقترح عليه عند الزيارة القادمة: ${crossSell.map((c) => c.name).join('، ')}.`);
  }
  if (!recommendations.length) {
    recommendations.push('عميل مستقر — يمكنك دعوته لبرنامج إحالة الأصدقاء لمضاعفة المبيعات.');
  }

  return {
    party: {
      id: party.id,
      code: party.code || '',
      name: party.name,
      phone: party.phone || '',
      address: party.address || '',
      creditLimit: r2(party.creditLimit || 0),
      balance: r2(party.balance || 0),
      points: Number(party.points) || 0,
      referralCode: profile.referralCode,
      createdAt: party.createdAt,
    },
    rfm: profile,
    recentSales,
    quotes,
    deals,
    tasks,
    interactions,
    loyaltyLedger,
    referralsCount: referrals.length,
    crossSell,
    recommendations,
  };
}

export function getNextBestActions(data, now = Date.now()) {
  ensureCrmGrowthState(data);
  const tz = resolveShopTimeZone(data);
  const today = dayIn(tz, now);
  const rfm = computeRfmSegments(data, now);
  const list = [];

  for (const t of data.crmTasks.filter((x) => x.status !== 'done' && x.dueDate && x.dueDate <= today).slice(0, 6)) {
    const p = data.parties.find((x) => x.id === t.partyId);
    list.push({
      id: `task:${t.id}`,
      priority: t.dueDate < today ? 'high' : 'medium',
      kind: 'task',
      title: `مهمة متابعة: ${t.title}`,
      detail: `${p?.name || 'عميل'} · موعد ${t.dueDate}`,
      partyId: t.partyId || '',
      phone: p?.phone || '',
      actionLabel: 'إنهاء',
      taskId: t.id,
    });
  }

  for (const c of rfm.customers
    .filter((x) => x.segment === 'at_risk' || (x.segment === 'vip' && (x.daysSinceLast || 0) >= 18))
    .slice(0, 6)) {
    list.push({
      id: `winback:${c.id}`,
      priority: c.segment === 'vip' ? 'high' : 'medium',
      kind: 'winback',
      title: `استعادة ${c.segment === 'vip' ? 'عميل VIP' : 'عميل متكرر'}: ${c.name}`,
      detail: `غائب منذ ${c.daysSinceLast || 0} يوم · إجمالي مشترياته ${r2(c.totalSpent)}`,
      partyId: c.id,
      phone: c.optedOut ? '' : c.phone,
      optedOut: c.optedOut,
      actionLabel: c.optedOut ? 'ملغى الاشتراك' : 'رسالة واتساب',
      templateKey: c.segment === 'vip' ? 'vip_exclusive' : 'winback_at_risk',
    });
  }

  for (const q of data.quotes.filter((x) => x.status === 'open').slice(0, 4)) {
    const p = data.parties.find((x) => x.id === q.partyId);
    const expired = q.validUntil && q.validUntil < today;
    list.push({
      id: `quote:${q.id}`,
      priority: expired ? 'high' : 'medium',
      kind: 'quote',
      title: `متابعة عرض سعر #${q.no}`,
      detail: `${p?.name || q.customerName || 'عميل'} · قيمة ${r2(q.total)}${expired ? ' (منتهي)' : ''}`,
      partyId: q.partyId || '',
      phone: p?.phone || '',
      actionLabel: 'فتح العرض',
      href: '#quotes',
    });
  }

  for (const d of data.deals.filter((x) => !['won', 'lost'].includes(x.stage))) {
    const stageDay = dayIn(tz, d.stageAt || d.updatedAt || d.createdAt || now);
    const stuckDays = dayDiff(stageDay, today);
    if (stuckDays >= 7) {
      const p = data.parties.find((x) => x.id === d.partyId);
      list.push({
        id: `deal:${d.id}`,
        priority: 'medium',
        kind: 'deal_stuck',
        title: `صفقة متوقفة منذ ${stuckDays} يوم: ${d.title}`,
        detail: `${p?.name || d.contactName || 'عميل'} · قيمة متوقعة ${r2(d.value)}`,
        partyId: d.partyId || '',
        phone: p?.phone || d.phone || '',
        actionLabel: 'تحديث الصفقة',
        href: '#deals',
      });
    }
  }

  for (const c of rfm.customers
    .filter((x) => x.balance > 0)
    .sort((a, b) => b.balance - a.balance)
    .slice(0, 4)) {
    list.push({
      id: `debt:${c.id}`,
      priority: 'low',
      kind: 'debt',
      title: `تحصيل ودي من ${c.name}`,
      detail: `الرصيد المستحق: ${r2(c.balance)}`,
      partyId: c.id,
      phone: c.optedOut ? '' : c.phone,
      optedOut: c.optedOut,
      actionLabel: c.optedOut ? 'ملغى الاشتراك' : 'تذكير ودي',
      templateKey: 'friendly_collect',
    });
  }

  const order = { high: 0, medium: 1, low: 2 };
  return list.sort((a, b) => order[a.priority] - order[b.priority]).slice(0, 15);
}

export function renderCampaignMessage(
  template,
  { name = 'عميلنا العزيز', shop = 'دكان', coupon = '', balance = '' } = {}
) {
  return String(template || '')
    .replaceAll('{{name}}', name || 'عميلنا العزيز')
    .replaceAll('{{shop}}', shop || 'دكان')
    .replaceAll('{{coupon}}', coupon || '')
    .replaceAll('{{balance}}', balance ? String(r2(balance)) : '');
}

export function createCampaign(data, payload = {}, actor = 'owner', now = Date.now()) {
  ensureCrmGrowthState(data);
  const title = String(payload.title || '')
    .trim()
    .slice(0, 120);
  const body = String(payload.body || '')
    .trim()
    .slice(0, 600);
  const segment = String(payload.segment || 'all').trim();
  const couponCode = String(payload.couponCode || '')
    .trim()
    .toUpperCase()
    .slice(0, 32);
  const forceOutsideQuiet = Boolean(payload.scheduleOnly);

  if (!title) return { error: 'اكتب عنوان الحملة', status: 400 };
  if (!body) return { error: 'اكتب نص الرسالة', status: 400 };

  const rfm = computeRfmSegments(data, now);
  const candidates = segment === 'all' ? rfm.customers : rfm.customers.filter((c) => c.segment === segment);
  const weeklyCap = Math.max(1, Number(data.settings.crm.weeklyCap || 2));
  const inWindow = isWithinQuietHours(data, now);
  const shopName = data.settings.businessName || 'دكان';
  const nowIso = new Date(now).toISOString();

  const recipients = [];
  const excluded = { optedOut: 0, weeklyCapped: 0, noPhone: 0 };

  for (const c of candidates) {
    if (c.optedOut) {
      excluded.optedOut += 1;
      continue;
    }
    const phoneKey = normalizePhoneKey(c.phone);
    if (!phoneKey) {
      excluded.noPhone += 1;
      continue;
    }
    if (countWeeklySends(data, c.id, phoneKey, now) >= weeklyCap) {
      excluded.weeklyCapped += 1;
      continue;
    }
    recipients.push({
      partyId: c.id,
      name: c.name,
      phone: c.phone,
      segment: c.segment,
      message: renderCampaignMessage(body, {
        name: c.name,
        shop: shopName,
        coupon: couponCode,
        balance: c.balance,
      }),
      status: inWindow && !forceOutsideQuiet ? 'ready_link' : 'scheduled',
      sentAt: nowIso,
    });
  }

  const camp = {
    id: crypto.randomUUID(),
    title,
    segment,
    templateKey: String(payload.templateKey || '').slice(0, 40),
    couponCode,
    body,
    status: inWindow && !forceOutsideQuiet ? 'active' : 'scheduled_quiet_hours',
    quietHoursApplied: !inWindow,
    recipients,
    excluded,
    createdAt: nowIso,
    sentAt: nowIso,
    createdBy: actor,
    attributionDays: Math.max(1, Number(data.settings.crm.attributionDays || 14)),
  };

  data.crmCampaigns.unshift(camp);
  return { campaign: { ...camp, roi: computeCampaignRoi(data, camp) } };
}

export function computeCampaignRoi(data, campaign) {
  ensureCrmGrowthState(data);
  const startMs = Date.parse(campaign.sentAt || campaign.createdAt || '');
  const endMs = Number.isFinite(startMs)
    ? startMs + Number(campaign.attributionDays || 14) * DAY_MS
    : Date.now() + DAY_MS;
  const targetedIds = new Set((campaign.recipients || []).map((r) => r.partyId).filter(Boolean));
  const code = String(campaign.couponCode || '')
    .trim()
    .toUpperCase();

  let attributedOrders = 0;
  let attributedRevenue = 0;
  const convertedSet = new Set();

  for (const s of data.sales) {
    if (s.refunded) continue;
    const saleMs = Date.parse(s.at || '');
    if (Number.isFinite(startMs) && (!Number.isFinite(saleMs) || saleMs < startMs || saleMs > endMs)) continue;
    const matchedCoupon = Boolean(
      code &&
      String(s.couponCode || '')
        .trim()
        .toUpperCase() === code
    );
    const matchedParty = Boolean(s.partyId && targetedIds.has(s.partyId));
    if (!matchedCoupon && !matchedParty) continue;
    attributedOrders += 1;
    attributedRevenue = r2(attributedRevenue + (Number(s.total) || 0));
    if (s.partyId) convertedSet.add(s.partyId);
  }

  const targetedCount = (campaign.recipients || []).length;
  return {
    targetedCount,
    convertedCustomers: convertedSet.size,
    conversionRate: targetedCount ? r2((convertedSet.size / targetedCount) * 100) : 0,
    attributedOrders,
    attributedRevenue,
    avgOrderValue: attributedOrders ? r2(attributedRevenue / attributedOrders) : 0,
  };
}

export function recordLoyaltyEntry(
  data,
  { partyId, delta, kind = 'adjust', ref = '', note = '', actor = 'owner', idempotencyKey = '' }
) {
  ensureCrmGrowthState(data);
  const party = data.parties.find((p) => p.id === partyId);
  if (!party) return { error: 'العميل غير موجود', status: 404 };
  const amount = Math.trunc(Number(delta) || 0);
  if (!amount) return { error: 'عدد النقاط يجب ألا يكون صفراً', status: 400 };
  if (idempotencyKey && data.crmLoyaltyLedger.some((l) => l.idempotencyKey === idempotencyKey)) {
    const existing = data.crmLoyaltyLedger.find((l) => l.idempotencyKey === idempotencyKey);
    return { entry: existing, duplicate: true, balanceAfter: Number(party.points) || 0 };
  }
  const current = Math.max(0, Math.trunc(Number(party.points) || 0));
  const next = current + amount;
  if (next < 0) {
    return { error: `رصيد النقاط غير كافٍ (المتاح: ${current})`, status: 400, code: 'insufficient_points' };
  }
  party.points = next;
  const entry = {
    id: crypto.randomUUID(),
    partyId,
    kind,
    delta: amount,
    balanceAfter: next,
    ref: String(ref || '').slice(0, 60),
    note: String(note || '').slice(0, 200),
    actor,
    idempotencyKey: String(idempotencyKey || '').slice(0, 100),
    at: new Date().toISOString(),
  };
  data.crmLoyaltyLedger.unshift(entry);
  return { entry, balanceAfter: next };
}

/**
 * @param {any} data
 * @param {any} [b]
 * @param {string} [actor]
 * @param {any} [existing]
 */
export function saveCrmTask(data, b = {}, actor = 'owner', existing = null) {
  ensureCrmGrowthState(data);
  const title = String(b.title ?? existing?.title ?? '')
    .trim()
    .slice(0, 140);
  if (!title) return { error: 'اكتب عنوان المهمة', status: 400 };
  if (b.partyId && !data.parties.some((p) => p.id === b.partyId)) {
    return { error: 'العميل غير موجود', status: 400 };
  }
  const allowedKinds = ['call', 'whatsapp', 'visit', 'collect', 'quote'];
  const kind = allowedKinds.includes(b.kind) ? b.kind : existing?.kind || 'call';
  const status = ['open', 'done'].includes(b.status) ? b.status : existing?.status || 'open';
  const dueDate = String(b.dueDate ?? existing?.dueDate ?? dayIn(resolveShopTimeZone(data), Date.now())).slice(0, 10);

  /** @type {any} */
  const task = existing || {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    createdBy: actor,
  };
  Object.assign(task, {
    title,
    partyId: b.partyId !== undefined ? String(b.partyId || '') : task.partyId || '',
    kind,
    dueDate,
    status,
    note: String(b.note ?? task.note ?? '').slice(0, 300),
    outcome: String(b.outcome ?? task.outcome ?? '').slice(0, 300),
    updatedAt: new Date().toISOString(),
    completedAt: status === 'done' ? task.completedAt || new Date().toISOString() : null,
  });
  if (!existing) data.crmTasks.unshift(task);
  return { task };
}

export function getGrowthOverview(data, now = Date.now()) {
  ensureCrmGrowthState(data);
  const rfm = computeRfmSegments(data, now);
  const tz = resolveShopTimeZone(data);
  const today = dayIn(tz, now);
  const nonRefunded = data.sales.filter((s) => !s.refunded);
  const totalSalesVal = r2(nonRefunded.reduce((s, x) => s + (Number(x.total) || 0), 0));
  const avgOrderValue = nonRefunded.length ? r2(totalSalesVal / nonRefunded.length) : 0;

  const attributedSaleIds = new Set();
  let totalAttributedRevenue = 0;
  for (const camp of data.crmCampaigns) {
    const startMs = Date.parse(camp.sentAt || camp.createdAt || '');
    const endMs = Number.isFinite(startMs) ? startMs + Number(camp.attributionDays || 14) * DAY_MS : now + DAY_MS;
    const targetedIds = new Set((camp.recipients || []).map((r) => r.partyId).filter(Boolean));
    const code = String(camp.couponCode || '')
      .trim()
      .toUpperCase();
    for (const s of nonRefunded) {
      if (attributedSaleIds.has(s.id)) continue;
      const saleMs = Date.parse(s.at || '');
      if (Number.isFinite(startMs) && (!Number.isFinite(saleMs) || saleMs < startMs || saleMs > endMs)) continue;
      const matchedCoupon = Boolean(
        code &&
        String(s.couponCode || '')
          .trim()
          .toUpperCase() === code
      );
      const matchedParty = Boolean(s.partyId && targetedIds.has(s.partyId));
      if (!matchedCoupon && !matchedParty) continue;
      attributedSaleIds.add(s.id);
      totalAttributedRevenue = r2(totalAttributedRevenue + (Number(s.total) || 0));
    }
  }
  const campaignsWithRoi = data.crmCampaigns;
  const openTasksToday = data.crmTasks.filter((t) => t.status !== 'done' && (!t.dueDate || t.dueDate <= today)).length;
  const stuckDeals = data.deals.filter((d) => {
    if (['won', 'lost'].includes(d.stage)) return false;
    const stageDay = dayIn(tz, d.stageAt || d.updatedAt || d.createdAt || now);
    return dayDiff(stageDay, today) >= 7;
  }).length;

  return {
    asOfDay: today,
    timeZone: tz,
    kpis: {
      repeatRate: rfm.summary.repeatRate,
      avgOrderValue,
      vipCount: rfm.summary.vipCount,
      atRiskCount: rfm.summary.atRiskCount,
      atRiskRevenue: rfm.summary.atRiskRevenue,
      optedOutCount: rfm.summary.optedOutCount,
      openTasksToday,
      stuckDeals,
      campaignsCount: campaignsWithRoi.length,
      attributedCampaignRevenue: totalAttributedRevenue,
    },
    settings: data.settings.crm,
    withinQuietHours: isWithinQuietHours(data, now),
    segments: rfm.segments,
    nextBestActions: getNextBestActions(data, now),
    crossSellPairs: computeCrossSellPairs(data, { limit: 6, now }),
    templates: CAMPAIGN_TEMPLATES,
    tiers: LOYALTY_TIERS,
  };
}
