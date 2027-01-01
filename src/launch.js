// Dukkan Launch & Accounting Pack engine:
// 1. Accountant-ready P&L, Cash Flow, 6-month trend & UTF-8 BOM CSV exports (formula-safe)
// 2. Shift Z-Report breakdown
// 3. Live Step-by-Step Onboarding Checklist
// 4. Local Ed25519 One-Time Store License Issuer & Verifier (never hardcodes private keys)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readKey as readVendorKey, licenseState } from './license.js';
import { calculateShiftBreakdown } from './audit-shifts.js';
import { round2 as r2 } from './money.js';
import { todayIn } from './day.js';

function csvCell(v) {
  let s = String(v ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replaceAll('"', '""')}"`;
}

function csvDoc(headers, rows) {
  const lines = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))];
  return '\uFEFF' + lines.join('\r\n');
}

function parseRange(fromStr, toStr) {
  const from = fromStr && /^\d{4}-\d{2}-\d{2}$/.test(fromStr) ? Date.parse(fromStr + 'T00:00:00.000Z') : 0;
  const to =
    toStr && /^\d{4}-\d{2}-\d{2}$/.test(toStr) ? Date.parse(toStr + 'T23:59:59.999Z') : Number.MAX_SAFE_INTEGER;
  return { from, to };
}

function inRange(iso, from, to) {
  const t = Date.parse(iso || '') || 0;
  return t >= from && t <= to;
}

export function buildAccountingPack(data, fromStr = '', toStr = '') {
  const { from, to } = parseRange(fromStr, toStr);
  const allSales = Array.isArray(data.sales) ? data.sales : [];
  const salesInPeriod = allSales.filter((s) => inRange(s.at, from, to));
  const validSales = salesInPeriod.filter((s) => !s.refunded);
  const refundedSales = salesInPeriod.filter((s) => s.refunded);

  let grossSales = 0;
  let discounts = 0;
  let taxCollected = 0;
  let netSales = 0;
  let cogs = 0;
  const byMethod = { cash: 0, card: 0, wallet: 0, instapay: 0, transfer: 0, credit: 0, mixed: 0 };

  for (const s of validSales) {
    const sub = Number(s.subtotal ?? s.total) || 0;
    const disc = Number(s.discount) || 0;
    const tax = Number(s.tax) || 0;
    const tot = Number(s.total) || 0;
    grossSales += sub;
    discounts += disc;
    taxCollected += tax;
    netSales += Math.max(0, tot - tax);
    for (const it of s.items || []) {
      cogs += (Number(it.qty) || 0) * (Number(it.cost) || 0);
    }
    if (Array.isArray(s.payments) && s.payments.length > 0) {
      for (const pm of s.payments) {
        const pmKey = String(pm.method || 'cash');
        byMethod[pmKey] = r2((byMethod[pmKey] || 0) + (Number(pm.amount) || 0));
      }
    } else {
      const m = String(s.method || 'cash');
      byMethod[m] = r2((byMethod[m] || 0) + tot);
    }
  }

  const refundsTotal = r2(refundedSales.reduce((a, s) => a + (Number(s.total) || 0), 0));
  const expensesList = (Array.isArray(data.expenses) ? data.expenses : []).filter(
    (e) => !e.voided && inRange(e.at || e.date, from, to)
  );
  const totalExpenses = r2(expensesList.reduce((a, e) => a + (Number(e.amount) || 0), 0));
  const expByCatMap = new Map();
  for (const e of expensesList) {
    const cat = String(e.category || 'مصروفات عامة');
    expByCatMap.set(cat, r2((expByCatMap.get(cat) || 0) + (Number(e.amount) || 0)));
  }
  const expensesByCategory = [...expByCatMap.entries()]
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount);

  // Purchases paid/logged in period for Cash Out estimate
  const purchasesList = (Array.isArray(data.purchases) ? data.purchases : []).filter(
    (p) => !p.voided && inRange(p.at, from, to)
  );
  const purchasesTotal = r2(purchasesList.reduce((a, p) => a + (Number(p.total) || 0), 0));

  const grossProfit = r2(netSales - cogs);
  const netProfit = r2(grossProfit - totalExpenses);
  const margin = netSales > 0 ? r2((netProfit / netSales) * 100) : 0;

  // Cash flow summary
  const cashIn = r2(
    (byMethod.cash || 0) +
      (byMethod.card || 0) +
      (byMethod.wallet || 0) +
      (byMethod.instapay || 0) +
      (byMethod.transfer || 0)
  );
  const cashOut = r2(totalExpenses + purchasesTotal);
  const netCashFlow = r2(cashIn - cashOut);

  // Inventory valuation
  const products = (Array.isArray(data.products) ? data.products : []).filter((p) => p.active !== false);
  const inventoryCostValue = r2(
    products.reduce((a, p) => a + Math.max(0, Number(p.stock) || 0) * (Number(p.cost) || 0), 0)
  );
  const inventoryRetailValue = r2(
    products.reduce((a, p) => a + Math.max(0, Number(p.stock) || 0) * (Number(p.price) || 0), 0)
  );

  // Last 6 months trend
  const now = new Date();
  const monthlyTrend = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = d.toISOString().slice(0, 7);
    const ms = allSales.filter((s) => !s.refunded && String(s.at || '').slice(0, 7) === key);
    const me = (data.expenses || []).filter((e) => !e.voided && String(e.at || e.date || '').slice(0, 7) === key);
    const rev = r2(ms.reduce((a, s) => a + (Number(s.total) || 0) - (Number(s.tax) || 0), 0));
    const mc = r2(
      ms.reduce((a, s) => a + (s.items || []).reduce((x, l) => x + (Number(l.qty) || 0) * (Number(l.cost) || 0), 0), 0)
    );
    const exp = r2(me.reduce((a, e) => a + (Number(e.amount) || 0), 0));
    monthlyTrend.push({ month: key, revenue: rev, expenses: exp, profit: r2(rev - mc - exp) });
  }

  return {
    period: { from: fromStr || '', to: toStr || '' },
    businessName: data.settings?.businessName || 'دكان',
    taxId: data.settings?.taxId || '',
    currency: data.settings?.currency || 'جنيه',
    taxRate: Number(data.settings?.taxRate) || 0,
    pnl: {
      invoiceCount: validSales.length,
      refundCount: refundedSales.length,
      grossSales: r2(grossSales),
      discounts: r2(discounts),
      refunds: refundsTotal,
      taxCollected: r2(taxCollected),
      netSales: r2(netSales),
      cogs: r2(cogs),
      grossProfit,
      totalExpenses,
      netProfit,
      margin,
    },
    cashFlow: {
      cashIn,
      cashOut,
      purchasesTotal,
      expensesTotal: totalExpenses,
      netCashFlow,
      byMethod,
    },
    inventory: {
      skuCount: products.length,
      costValue: inventoryCostValue,
      retailValue: inventoryRetailValue,
      potentialProfit: r2(inventoryRetailValue - inventoryCostValue),
    },
    expensesByCategory,
    monthlyTrend,
  };
}

export function exportAccountingCsv(data, type, fromStr = '', toStr = '') {
  const { from, to } = parseRange(fromStr, toStr);
  if (type === 'sales') {
    const rows = (data.sales || [])
      .filter((s) => inRange(s.at, from, to))
      .map((s) => [
        s.no,
        s.at,
        s.customer || 'عميل نقدي',
        s.method || 'cash',
        s.refunded ? 'مرتجع' : 'معتمد',
        r2(s.subtotal ?? s.total),
        r2(s.discount || 0),
        s.couponCode || '',
        r2(s.tax || 0),
        r2(s.total),
      ]);
    return {
      filename: `dukkan-sales-tax-${fromStr || 'all'}.csv`,
      body: csvDoc(
        [
          'رقم الفاتورة',
          'التاريخ',
          'العميل',
          'طريقة الدفع',
          'الحالة',
          'المجموع قبل الخصم',
          'الخصم',
          'الكوبون',
          'الضريبة',
          'الإجمالي',
        ],
        rows
      ),
    };
  }
  if (type === 'expenses') {
    const rows = (data.expenses || [])
      .filter((e) => !e.voided && inRange(e.at || e.date, from, to))
      .map((e) => [
        e.at || e.date || '',
        e.category || 'عام',
        e.note || e.title || '',
        e.method || 'cash',
        r2(e.amount || 0),
      ]);
    return {
      filename: `dukkan-expenses-${fromStr || 'all'}.csv`,
      body: csvDoc(['التاريخ', 'البند', 'الوصف', 'طريقة الدفع', 'المبلغ'], rows),
    };
  }
  if (type === 'inventory') {
    const rows = (data.products || [])
      .filter((p) => p.active !== false)
      .map((p) => {
        const stk = Math.max(0, Number(p.stock) || 0);
        const cost = Number(p.cost) || 0;
        const price = Number(p.price) || 0;
        return [
          p.sku || '',
          p.barcode || '',
          p.name,
          p.category || '',
          p.unit || 'قطعة',
          stk,
          r2(cost),
          r2(price),
          r2(stk * cost),
          r2(stk * price),
        ];
      });
    return {
      filename: 'dukkan-inventory-valuation.csv',
      body: csvDoc(
        [
          'SKU',
          'الباركود',
          'المنتج',
          'القسم',
          'الوحدة',
          'الرصيد',
          'التكلفة',
          'سعر البيع',
          'قيمة التكلفة',
          'قيمة البيع',
        ],
        rows
      ),
    };
  }
  const pack = buildAccountingPack(data, fromStr, toStr);
  const rows = [
    ['عدد الفواتير المعتمدة', pack.pnl.invoiceCount],
    ['عدد الفواتير المرتجعة', pack.pnl.refundCount],
    ['إجمالي المبيعات (قبل الخصم)', pack.pnl.grossSales],
    ['إجمالي الخصومات', pack.pnl.discounts],
    ['قيمة المرتجعات', pack.pnl.refunds],
    ['الضريبة المحصلة', pack.pnl.taxCollected],
    ['صافي المبيعات (بدون ضريبة)', pack.pnl.netSales],
    ['تكلفة البضاعة المباعة (COGS)', pack.pnl.cogs],
    ['مجمل الربح', pack.pnl.grossProfit],
    ['إجمالي المصروفات التشغيلية', pack.pnl.totalExpenses],
    ['صافي الربح التشغيلي', pack.pnl.netProfit],
    ['هامش الربح %', pack.pnl.margin],
    ['التدفق الداخل', pack.cashFlow.cashIn],
    ['التدفق الخارج', pack.cashFlow.cashOut],
    ['صافي التدفق النقدي', pack.cashFlow.netCashFlow],
    ['تقييم المخزون بالتكلفة', pack.inventory.costValue],
  ];
  return {
    filename: `dukkan-pnl-summary-${fromStr || 'all'}.csv`,
    body: csvDoc(['البند المحاسبي', `القيمة (${pack.currency})`], rows),
  };
}

export function buildOnboardingChecklist(data, backupsCount = 0) {
  const s = data.settings || {};
  const products = (data.products || []).filter((p) => p.active !== false);
  const users = (data.users || []).filter((u) => u.active !== false);
  const shifts = data.shifts || [];
  const lic = licenseState(data);
  const steps = [
    {
      id: 'profile',
      title: 'استكمال بيانات المحل والشعار',
      detail: 'اسم المحل، العنوان، رقم الهاتف والواتساب وتذييل الفاتورة.',
      done: Boolean(s.businessName && (s.phone || s.whatsappNumber)),
      href: '#settings',
      action: 'الإعدادات',
    },
    {
      id: 'products',
      title: 'إضافة المنتجات أو استيرادها من Excel',
      detail: `المضاف حاليًا: ${products.length} منتج نشط.`,
      done: products.length >= 5,
      href: '#products',
      action: 'المنتجات',
    },
    {
      id: 'tax',
      title: 'ضبط الضريبة والرقم الضريبي والعملة',
      detail: s.taxId ? `الرقم الضريبي: ${s.taxId}` : `الضريبة الحالية: ${Number(s.taxRate) || 0}%`,
      done: Boolean(s.currency && (s.taxId || Number(s.taxRate) > 0)),
      href: '#settings',
      action: 'ضبط الضريبة',
    },
    {
      id: 'storefront',
      title: 'تجهيز المتجر الإلكتروني ورسوم التوصيل',
      detail: s.storefrontEnabled === false ? 'المتجر متوقف حاليًا' : 'المتجر مفعّل ومرتبط بالمخزون',
      done: s.storefrontEnabled !== false && products.some((p) => p.public !== false),
      href: '#settings',
      action: 'إعداد المتجر',
    },
    {
      id: 'promo',
      title: 'إنشاء أول كوبون خصم أو باقة منتجات',
      detail: `الكوبونات: ${(data.coupons || []).length} · الباقات: ${(data.bundles || []).length}`,
      done: (data.coupons || []).length > 0 || (data.bundles || []).length > 0,
      href: '#promotions',
      action: 'العروض والكوبونات',
    },
    {
      id: 'team',
      title: 'إضافة موظف/كاشير برقم سري مستقل',
      detail: `الموظفون النشطون: ${users.length}`,
      done: users.length > 0,
      href: '#team',
      action: 'الموظفون',
    },
    {
      id: 'shift',
      title: 'فتح أول وردية كاشير ومتابعة عهدة الدرج',
      detail: `الورديات المسجلة: ${shifts.length}`,
      done: shifts.length > 0,
      href: '#audit',
      action: 'الورديات',
    },
    {
      id: 'backup',
      title: 'أخذ نسخة احتياطية آمنة للبيانات',
      detail: `عدد النسخ المحفوظة على الجهاز: ${backupsCount}`,
      done: backupsCount > 0,
      href: '#system',
      action: 'النسخ الاحتياطي',
    },
    {
      id: 'license',
      title: 'تفعيل ترخيص المحل لمرة واحدة',
      detail:
        lic.status === 'active'
          ? 'الترخيص مفعّل'
          : lic.status === 'trial'
            ? `فترة تجريبية (${lic.daysLeft} يوم متبقٍ)`
            : 'منتهي',
      done: lic.status === 'active',
      href: '#system',
      action: 'الترخيص',
    },
  ];
  const doneCount = steps.filter((x) => x.done).length;
  return {
    percent: Math.round((doneCount / steps.length) * 100),
    doneCount,
    totalCount: steps.length,
    steps,
  };
}

function getIssuerKeys(dataDir, env = process.env) {
  if (env.VENDOR_PRIVATE_KEY) {
    const priv = crypto.createPrivateKey(env.VENDOR_PRIVATE_KEY.replace(/\\n/g, '\n'));
    const pub = crypto.createPublicKey(priv);
    return { priv, pubDerB64: pub.export({ format: 'der', type: 'spki' }).toString('base64') };
  }
  const keyFile = path.join(dataDir, 'vendor-ed25519.pem');
  if (fs.existsSync(keyFile)) {
    const priv = crypto.createPrivateKey(fs.readFileSync(keyFile, 'utf8'));
    const pub = crypto.createPublicKey(priv);
    return { priv, pubDerB64: pub.export({ format: 'der', type: 'spki' }).toString('base64') };
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(keyFile, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  return { priv: privateKey, pubDerB64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
}

function readWithPub(key, pubDerB64) {
  try {
    const [payload, sig] = String(key || '')
      .trim()
      .split('.');
    if (!payload || !sig) return null;
    const pub = crypto.createPublicKey({ key: Buffer.from(pubDerB64, 'base64'), format: 'der', type: 'spki' });
    if (!crypto.verify(null, Buffer.from(payload), pub, Buffer.from(sig, 'base64url'))) return null;
    return JSON.parse(Buffer.from(payload, 'base64url').toString());
  } catch {
    return null;
  }
}

export function createLaunchHandlers({ data, dataDir, env, clean, send, readJson, save, recordAudit, listBackups }) {
  if (!Array.isArray(data.issuedLicenses)) data.issuedLicenses = [];

  async function handleAuthed(req, res, url, p, method, who) {
    const owner = who === 'owner';
    const ownerOnly = () => send(res, 403, { error: 'Only the owner can do this' });

    // --- Accounting Pack & Exports ---
    if (p === '/api/accounting/pack' && method === 'GET') {
      if (!owner && !req.perms?.includes('accounting'))
        return send(res, 403, { error: 'ليس لديك صلاحية الاطلاع على التقارير المالية' });
      const from = clean(url.searchParams.get('from'), 20);
      const to = clean(url.searchParams.get('to'), 20);
      return send(res, 200, buildAccountingPack(data, from, to));
    }

    if (p === '/api/accounting/export.csv' && method === 'GET') {
      if (!owner && !req.perms?.includes('accounting'))
        return send(res, 403, { error: 'ليس لديك صلاحية تصدير التقارير' });
      const type = clean(url.searchParams.get('type'), 20) || 'pnl';
      const from = clean(url.searchParams.get('from'), 20);
      const to = clean(url.searchParams.get('to'), 20);
      const file = exportAccountingCsv(data, type, from, to);
      res.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${file.filename}"`,
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
      });
      res.end(file.body);
      return true;
    }

    const shRep = p.match(/^\/api\/accounting\/shift\/([^/]+)\/report$/);
    if (shRep && method === 'GET') {
      const sh = (data.shifts || []).find((x) => x.id === shRep[1]);
      if (!sh) return send(res, 404, { error: 'الوردية غير موجودة' });
      return send(res, 200, {
        businessName: data.settings?.businessName || 'دكان',
        currency: data.settings?.currency || 'جنيه',
        shift: sh,
        breakdown: calculateShiftBreakdown(data, sh),
      });
    }

    // --- Onboarding Checklist ---
    if (p === '/api/onboarding' && method === 'GET') {
      if (!owner) return ownerOnly();
      const backups = typeof listBackups === 'function' ? listBackups() : [];
      return send(res, 200, buildOnboardingChecklist(data, backups.length));
    }

    // --- Local Ed25519 Vendor License Issuer ---
    // Customers' shops never issue licenses; that lives in the vendor's own panel.
    if (p.startsWith('/api/vendor/') && env.VENDOR_MODE !== 'true') return send(res, 404, { error: 'Not found' });
    if (p === '/api/vendor/licenses' && method === 'GET') {
      if (!owner) return ownerOnly();
      const { pubDerB64 } = getIssuerKeys(dataDir, env);
      return send(res, 200, {
        publicKey: pubDerB64,
        licenses: data.issuedLicenses,
      });
    }

    if (p === '/api/vendor/licenses/issue' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const customer = clean(b.customer, 120);
      const storeCode =
        clean(b.storeCode, 60).toUpperCase() || `STR-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const plan = ['starter', 'pro', 'complete'].includes(b.plan) ? b.plan : 'pro';
      const duration = ['lifetime', 'yearly', 'monthly'].includes(b.duration) ? b.duration : 'lifetime';
      const price = Math.max(0, r2(b.price ?? (plan === 'complete' ? 12500 : plan === 'pro' ? 7900 : 4500)));
      const includeSupport = b.includeSupport !== false;
      const supportPrice = includeSupport
        ? Math.max(0, r2(b.supportPrice ?? (plan === 'complete' ? 2400 : plan === 'pro' ? 1500 : 900)))
        : 0;
      if (!customer) return send(res, 400, { error: 'يرجى إدخال اسم العميل أو المحل' });

      const expires =
        duration === 'yearly' ? todayIn(undefined, 365) : duration === 'monthly' ? todayIn(undefined, 30) : null;
      const supportExpires = includeSupport ? todayIn(undefined, 365) : null;

      const id = crypto.randomUUID();
      const payload = {
        id,
        customer,
        storeCode,
        plan,
        duration,
        expires,
        supportExpires,
        issuedAt: new Date().toISOString(),
      };
      const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
      const { priv } = getIssuerKeys(dataDir, env);
      const sig = crypto.sign(null, Buffer.from(encoded), priv).toString('base64url');
      const licenseKey = `${encoded}.${sig}`;

      const record = {
        ...payload,
        price,
        supportPrice,
        status: 'active',
        keyPreview: licenseKey.slice(0, 26) + '…' + licenseKey.slice(-10),
        licenseKey,
        by: req.actor || 'owner',
      };
      data.issuedLicenses.unshift(record);
      if (data.issuedLicenses.length > 500) data.issuedLicenses.length = 500;
      recordAudit(data, {
        action: 'license.issue',
        entity: 'license',
        entityId: id,
        actor: req.actor || 'owner',
        after: { customer, storeCode, plan, duration, supportExpires },
      });
      save();
      return send(res, 201, { license: record });
    }

    if (p === '/api/vendor/licenses/verify' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const key = String(b.key || '').trim();
      if (!key) return send(res, 400, { valid: false, error: 'أدخل مفتاح الترخيص للتحقق' });
      const { pubDerB64 } = getIssuerKeys(dataDir, env);
      const localParsed = readWithPub(key, pubDerB64);
      if (localParsed) {
        const rec = data.issuedLicenses.find((x) => x.id === localParsed.id);
        const revoked = rec?.status === 'revoked';
        const expired = Boolean(localParsed.expires && Date.parse(localParsed.expires) < Date.now());
        return send(res, 200, {
          valid: !revoked && !expired,
          source: 'local-issuer',
          revoked,
          expired,
          payload: localParsed,
        });
      }
      /** @type {any} */
      const vendorParsed = readVendorKey(key);
      if (vendorParsed) {
        const expired = Boolean(vendorParsed.expires && Date.parse(vendorParsed.expires) < Date.now());
        return send(res, 200, {
          valid: !expired,
          source: 'vendor-official',
          revoked: false,
          expired,
          payload: vendorParsed,
        });
      }
      return send(res, 200, { valid: false, error: 'التوقيع الرقمي للمفتاح غير صحيح' });
    }

    const revMatch = p.match(/^\/api\/vendor\/licenses\/([^/]+)\/revoke$/);
    if (revMatch && method === 'POST') {
      if (!owner) return ownerOnly();
      const rec = data.issuedLicenses.find((x) => x.id === revMatch[1]);
      if (!rec) return send(res, 404, { error: 'الترخيص غير موجود' });
      rec.status = 'revoked';
      rec.revokedAt = new Date().toISOString();
      if (!Array.isArray(data.revokedLicenseIds)) data.revokedLicenseIds = [];
      if (!data.revokedLicenseIds.includes(rec.id)) data.revokedLicenseIds.push(rec.id);
      recordAudit(data, {
        action: 'license.revoke',
        entity: 'license',
        entityId: rec.id,
        actor: req.actor || 'owner',
        after: { customer: rec.customer, status: 'revoked' },
      });
      save();
      return send(res, 200, { ok: true, license: rec });
    }

    return false;
  }

  return { handleAuthed };
}
