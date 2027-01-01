// SaaS subscription plans, quotas, and feature entitlements for Dukkan ERP.
export const SAAS_PLANS = Object.freeze({
  trial: {
    id: 'trial',
    nameAr: 'تجريبية مجانية',
    nameEn: 'Free Trial',
    monthlyPrice: 0,
    yearlyPrice: 0,
    currency: 'EGP',
    trialDays: 14,
    limits: {
      maxProducts: 150,
      maxUsers: 2,
      maxMonthlySales: 500,
    },
    features: {
      storefront: true,
      coupons: true,
      eta: false,
      whatsapp: false,
      ai: false,
      remoteLicense: false,
    },
    highlights: [
      '14 يوم تجربة مجانية كاملة',
      'حتى 150 منتج و2 موظفين',
      '500 فاتورة شهريًا + متجر إلكتروني',
    ],
  },
  starter: {
    id: 'starter',
    nameAr: 'البداية الذكية (Smart)',
    nameEn: 'Smart Core',
    monthlyPrice: 750,
    yearlyPrice: 7500,
    currency: 'EGP',
    limits: {
      maxProducts: null,
      maxUsers: 50,
      maxBranches: 5,
      maxMonthlySales: null,
    },
    features: {
      storefront: true,
      coupons: true,
      eta: true,
      etaAuto: true,
      whatsapp: true,
      ai: true,
      remoteLicense: true,
      multiBranch: true,
      command: true,
      accountantPack: true,
      branchRebalance: false,
      winback: false,
      portal: false,
      apiWebhooks: false,
      auditChain: true,
      encryptedBackups: true,
    },
    highlights: [
      'حتى 5 فروع و50 موظفًا ومنتجات وفواتير بلا حدود',
      'المدير المالي الذكي + رادار مكافحة التلاعب + حزمة المحاسب وقفل الشهر',
      'إرسال تلقائي للضرائب المصرية (v1.0 & v1.2) + إعداد ذاتي بـ 3 خطوات',
    ],
  },
  pro: {
    id: 'pro',
    legacy: true,
    nameAr: 'احترافي قديم (Pro)',
    nameEn: 'Pro (Legacy)',
    monthlyPrice: 599,
    yearlyPrice: 5990,
    currency: 'EGP',
    limits: {
      maxProducts: 15000,
      maxUsers: 25,
      maxMonthlySales: null,
    },
    features: {
      storefront: true,
      coupons: true,
      eta: true,
      whatsapp: true,
      ai: true,
      remoteLicense: true,
    },
    highlights: [
      'حتى 15,000 منتج و25 موظفًا',
      'فواتير شهرية غير محدودة',
      'الفاتورة الإلكترونية + الذكاء الاصطناعي + واتساب',
    ],
  },
  business: {
    id: 'business',
    legacy: true,
    nameAr: 'أعمال قديم (Business)',
    nameEn: 'Business (Legacy)',
    monthlyPrice: 1800,
    yearlyPrice: 18000,
    currency: 'EGP',
    limits: {
      maxProducts: 50000,
      maxUsers: 60,
      maxBranches: 5,
      maxMonthlySales: null,
    },
    features: {
      storefront: true,
      coupons: true,
      eta: true,
      etaAuto: true,
      whatsapp: true,
      ai: true,
      remoteLicense: true,
      multiBranch: true,
      command: true,
      accountantPack: true,
      portal: false,
      apiWebhooks: false,
      auditChain: true,
      encryptedBackups: true,
    },
    highlights: [
      'حتى 5 فروع و60 موظفًا و50,000 منتج',
      'إرسال تلقائي للضرائب المصرية (v1.0 & v1.2) ومطابقة',
      'صلاحيات مقيدة بالفرع وتدقيق أمني مشفّر',
    ],
  },
  scale: {
    id: 'scale',
    popular: true,
    nameAr: 'النمو والسلاسل (Growth)',
    nameEn: 'Growth & Scale',
    monthlyPrice: 2900,
    yearlyPrice: 29000,
    currency: 'EGP',
    limits: {
      maxProducts: null,
      maxUsers: 200,
      maxBranches: 20,
      maxMonthlySales: null,
    },
    features: {
      storefront: true,
      coupons: true,
      eta: true,
      etaAuto: true,
      whatsapp: true,
      ai: true,
      remoteLicense: true,
      multiBranch: true,
      command: true,
      accountantPack: true,
      branchRebalance: true,
      winback: true,
      portal: true,
      apiWebhooks: true,
      auditChain: true,
      encryptedBackups: true,
    },
    highlights: [
      'حتى 20 فرعًا و200 موظف ومنتجات وفواتير بلا حدود',
      'موازنة وتحويل تلقائي بين الفروع + حملات استرجاع العملاء والولاء',
      'بوابة العملاء والموردين + مفاتيح API وWebhooks موقّعة بـ HMAC',
    ],
  },
  enterprise: {
    id: 'enterprise',
    nameAr: 'المؤسسات الكبرى (Enterprise)',
    nameEn: 'Enterprise',
    monthlyPrice: 7900,
    yearlyPrice: 79000,
    currency: 'EGP',
    limits: {
      maxProducts: null,
      maxUsers: null,
      maxBranches: null,
      maxMonthlySales: null,
    },
    features: {
      storefront: true,
      coupons: true,
      eta: true,
      etaAuto: true,
      whatsapp: true,
      ai: true,
      remoteLicense: true,
      multiBranch: true,
      command: true,
      accountantPack: true,
      branchRebalance: true,
      winback: true,
      portal: true,
      apiWebhooks: true,
      auditChain: true,
      encryptedBackups: true,
    },
    highlights: [
      'فروع ومنتجات وموظفين وفواتير بلا حدود',
      'ضرائب مصرية تلقائية (USB Token / Cloud HSM) + تدقيق وقفل فترات',
      'عزل كامل + إدارة أسطول HQ مركزية + نسخ احتياطي مشفّر وأولوية دعم',
    ],
  },
});

export const SAAS_PLAN_IDS = Object.keys(SAAS_PLANS);

export function getPlan(planId) {
  return SAAS_PLANS[planId] || SAAS_PLANS.trial;
}

export function publicPlansList({ includeLegacy = false } = {}) {
  return SAAS_PLAN_IDS.map((id) => SAAS_PLANS[id]).filter((p) => includeLegacy || !p.legacy);
}

export const GRACE_DAYS = 7;

export function getPlanPriceMinor(planId, billingCycle = 'monthly') {
  const plan = getPlan(planId);
  const egp = billingCycle === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
  return Math.max(0, Math.round(Number(egp || 0) * 100));
}

export function isTenantActive(tenant, now = Date.now()) {
  if (!tenant) return { active: false, status: 'missing', readOnly: true, reason: 'المتجر غير موجود.' };
  if (tenant.status === 'suspended') {
    return {
      active: false,
      status: 'suspended',
      readOnly: true,
      softSuspended: false,
      storefrontPaused: true,
      reason: 'تم إيقاف هذا المتجر مؤقتًا. تواصل مع إدارة المنصة لإعادة التفعيل.',
    };
  }
  if (tenant.status === 'cancelled') {
    return {
      active: false,
      status: 'cancelled',
      readOnly: true,
      softSuspended: false,
      storefrontPaused: true,
      reason: 'تم إلغاء اشتراك هذا المتجر. يمكنك تنزيل بياناتك أو إعادة التفعيل.',
    };
  }
  const endIso = tenant.status === 'trialing' ? tenant.trialEndsAt : tenant.currentPeriodEnd;
  const endMs = endIso ? Date.parse(endIso) : NaN;
  if (Number.isFinite(endMs) && endMs <= now) {
    const graceEndMs = endMs + GRACE_DAYS * 864e5;
    if (now < graceEndMs) {
      const graceDaysLeft = Math.max(1, Math.ceil((graceEndMs - now) / 864e5));
      return {
        active: false,
        inGrace: true,
        softSuspended: false,
        readOnly: true,
        storefrontPaused: false,
        status: 'grace_readonly',
        daysLeft: 0,
        graceDaysLeft,
        graceEndsAt: new Date(graceEndMs).toISOString(),
        reason: tenant.status === 'trialing'
          ? `انتهت الفترة التجريبية — أنت في فترة سماح للقراءة فقط لمدة ${graceDaysLeft} يوم. جدّد الآن للاستمرار في البيع.`
          : `انتهى اشتراكك — أنت في فترة سماح للقراءة فقط لمدة ${graceDaysLeft} يوم قبل الإيقاف الناعم.`,
      };
    }
    return {
      active: false,
      inGrace: false,
      softSuspended: true,
      readOnly: true,
      storefrontPaused: true,
      status: 'soft_suspended',
      daysLeft: 0,
      graceDaysLeft: 0,
      graceEndsAt: new Date(graceEndMs).toISOString(),
      reason: 'انتهت فترة السماح وتم إيقاف المتجر إيقافًا ناعمًا مع حفظ كامل بياناتك. جدّد الباقة لإعادة التشغيل الفوري أو نزّل نسختك الاحتياطية.',
    };
  }
  const daysLeft = Number.isFinite(endMs) ? Math.max(0, Math.ceil((endMs - now) / 864e5)) : null;
  return {
    active: true,
    inGrace: false,
    softSuspended: false,
    readOnly: false,
    storefrontPaused: false,
    status: tenant.status,
    daysLeft,
    graceDaysLeft: null,
    graceEndsAt: null,
  };
}

export function computeTenantUsage(data, now = new Date()) {
  const monthPrefix = now.toISOString().slice(0, 7); // YYYY-MM
  const products = (data?.products || []).filter((p) => p && p.active !== false).length;
  const users = (data?.users || []).filter((u) => u && u.active !== false).length;
  const monthlySales = (data?.sales || []).filter((s) => s && typeof s.at === 'string' && s.at.startsWith(monthPrefix)).length;
  const totalSales = (data?.sales || []).length;
  return { products, users, monthlySales, totalSales, month: monthPrefix };
}

/**
 * Checks whether a tenant request is allowed under its subscription status, quotas, and feature flags.
 * Returns null if allowed, or { status, error, code } if blocked.
 */
export function checkPlanAccess(tenant, data, method, pathname, now = Date.now()) {
  const sub = isTenantActive(tenant, now);
  const plan = getPlan(tenant?.plan);
  const isRead = method === 'GET' || method === 'HEAD';
  const isBillingOrExport = /^\/api\/(saas|backup|backups|session|logout|password|settings|license)/.test(pathname);

  if (!sub.active && !isRead && !isBillingOrExport) {
    return { status: 402, code: sub.status || 'subscription_inactive', error: sub.reason };
  }

  // Feature gates
  if (pathname.startsWith('/api/ai/') && !plan.features.ai) {
    return {
      status: 403,
      code: 'feature_locked',
      error: `ميزة الذكاء الاصطناعي متاحة بدءًا من الباقة الاحترافية (Pro). باقتك الحالية: ${plan.nameAr}.`,
    };
  }
  if (pathname.startsWith('/api/eta/') && !isRead && !plan.features.eta) {
    return {
      status: 403,
      code: 'feature_locked',
      error: `ربط الفاتورة الإلكترونية متاح بدءًا من الباقة الاحترافية (Pro). باقتك الحالية: ${plan.nameAr}.`,
    };
  }
  if (pathname === '/api/whatsapp/send' && method === 'POST' && !plan.features.whatsapp) {
    return {
      status: 403,
      code: 'feature_locked',
      error: `إرسال رسائل واتساب متاح بدءًا من الباقة الأساسية (Starter). باقتك الحالية: ${plan.nameAr}.`,
    };
  }
  if (pathname.startsWith('/api/enterprise/portal/') && !isRead && !plan.features.portal) {
    return {
      status: 403,
      code: 'feature_locked',
      error: `بوابة العملاء والموردين متاحة بدءًا من باقة السلاسل (Scale). باقتك الحالية: ${plan.nameAr}.`,
    };
  }
  if ((pathname.startsWith('/api/enterprise/api-keys') || pathname.startsWith('/api/enterprise/webhooks')) && !isRead && !plan.features.apiWebhooks) {
    return {
      status: 403,
      code: 'feature_locked',
      error: `مفاتيح الـ API والـ Webhooks الموقعة متاحة بدءًا من باقة النمو والسلاسل (Growth). باقتك الحالية: ${plan.nameAr}.`,
    };
  }
  if (pathname === '/api/command/branches/transfer' && !isRead && !plan.features.branchRebalance) {
    return {
      status: 403,
      code: 'feature_locked',
      error: `التحويل التلقائي وموازنة الفروع متاح بدءًا من باقة النمو والسلاسل (Growth). باقتك الحالية: ${plan.nameAr}.`,
    };
  }
  if (pathname === '/api/command/winback/campaign' && !isRead && !plan.features.winback) {
    return {
      status: 403,
      code: 'feature_locked',
      error: `حملات استرجاع العملاء الآلية متاحة بدءًا من باقة النمو والسلاسل (Growth). باقتك الحالية: ${plan.nameAr}.`,
    };
  }

  // Quota gates (only on creation mutations)
  if (method === 'POST' && data) {
    const usage = computeTenantUsage(data, new Date(now));
    const activeBranches = (data?.warehouses || []).filter((w) => w && w.active !== false).length;
    if ((pathname === '/api/warehouses' || pathname === '/api/erp/inventory/warehouses') && plan.limits.maxBranches != null && activeBranches >= plan.limits.maxBranches) {
      return {
        status: 402,
        code: 'quota_branches',
        error: `وصلت إلى الحد الأقصى للفروع (${plan.limits.maxBranches}) في باقة ${plan.nameAr}. قم بالترقية لإضافة المزيد.`,
      };
    }
    if (pathname === '/api/products' && plan.limits.maxProducts != null && usage.products >= plan.limits.maxProducts) {
      return {
        status: 402,
        code: 'quota_products',
        error: `وصلت إلى الحد الأقصى للمنتجات (${plan.limits.maxProducts}) في باقة ${plan.nameAr}. قم بالترقية لإضافة المزيد.`,
      };
    }
    if (pathname === '/api/users' && plan.limits.maxUsers != null && usage.users >= plan.limits.maxUsers) {
      return {
        status: 402,
        code: 'quota_users',
        error: `وصلت إلى الحد الأقصى للموظفين (${plan.limits.maxUsers}) في باقة ${plan.nameAr}. قم بالترقية لإضافة المزيد.`,
      };
    }
    if (pathname === '/api/sales' && plan.limits.maxMonthlySales != null && usage.monthlySales >= plan.limits.maxMonthlySales) {
      return {
        status: 402,
        code: 'quota_monthly_sales',
        error: `وصلت إلى الحد الأقصى لفواتير الشهر (${plan.limits.maxMonthlySales}) في باقة ${plan.nameAr}. قم بالترقية للمتابعة.`,
      };
    }
  }

  return null;
}
