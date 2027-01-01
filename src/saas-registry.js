// Persistent SaaS control-plane registry (tenants, upgrade requests, platform admin auth).
// Uses atomic temp-file rename writes so crashes never corrupt tenant metadata.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { SAAS_PLANS, getPlan, isTenantActive } from './saas-plans.js';

export const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{2,31}$/;
export const RESERVED_SLUGS = new Set([
  'admin', 'api', 'app', 'www', 'store', 'track', 'receipt', 'inbox',
  'signup', 'register', 'login', 'logout', 'landing', 'health', 'static',
  'assets', 'public', 'icons', 'images', 't', 'tenant', 'tenants', 'saas',
  'hooks', 'webhooks', 'billing', 'pricing', 'support', 'help', 'docs',
  'status', 'system', 'owner', 'staff', 'root', 'mail', 'cdn',
]);

export function normalizeSlug(raw) {
  return String(raw || '').trim().toLowerCase();
}

export function validateSlug(raw) {
  const slug = normalizeSlug(raw);
  if (!slug) return { ok: false, error: 'رابط المتجر مطلوب.' };
  if (!SLUG_REGEX.test(slug)) {
    return { ok: false, error: 'رابط المتجر يجب أن يكون 3 إلى 32 حرفًا إنجليزيًا صغيرًا أو أرقامًا أو شرطة (-).' };
  }
  if (slug.includes('--') || slug.endsWith('-')) {
    return { ok: false, error: 'لا يمكن إنهاء الرابط بشرطة أو وضع شرطتين متتاليتين.' };
  }
  if (RESERVED_SLUGS.has(slug)) {
    return { ok: false, error: 'هذا الرابط محجوز للنظام، اختر اسمًا آخر.' };
  }
  return { ok: true, slug };
}

function validateEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  if (!email || email.length > 160) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return null;
  return email;
}

function defaultRegistry() {
  return {
    version: 2,
    createdAt: new Date().toISOString(),
    adminPasswordHash: null,
    adminSessions: [],
    tenants: [],
    upgradeRequests: [],
    payments: [],
    reminders: {},
    paymentSettings: {
      instapayHandle: '',
      vodafoneCashNumber: '',
      bankAccountText: '',
      instructions: 'أرسل المبلغ ثم ارفع صورة الإيصال ورقم المرجع للمراجعة والتفعيل السريع.',
    },
    events: [],
  };
}

export function createSaasRegistry(dataDir) {
  const registryPath = path.join(dataDir, 'saas-registry.json');
  let state = null;

  function ensureLoaded() {
    if (state) return state;
    fs.mkdirSync(dataDir, { recursive: true });
    if (fs.existsSync(registryPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
        state = { ...defaultRegistry(), ...parsed };
        if (!Array.isArray(state.tenants)) state.tenants = [];
        if (!Array.isArray(state.upgradeRequests)) state.upgradeRequests = [];
        if (!Array.isArray(state.payments)) state.payments = [];
        if (!Array.isArray(state.adminSessions)) state.adminSessions = [];
        if (!Array.isArray(state.events)) state.events = [];
        if (!state.reminders || typeof state.reminders !== 'object') state.reminders = {};
        state.paymentSettings = { ...defaultRegistry().paymentSettings, ...(state.paymentSettings || {}) };
      } catch {
        // Backup unreadable registry rather than silently losing it
        const badPath = `${registryPath}.corrupt-${Date.now()}`;
        fs.copyFileSync(registryPath, badPath);
        state = defaultRegistry();
        persist();
      }
    } else {
      state = defaultRegistry();
      persist();
    }
    return state;
  }

  function persist() {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${registryPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, registryPath);
  }

  function logEvent(type, tenantSlug, meta = {}) {
    const s = ensureLoaded();
    s.events.push({
      id: crypto.randomUUID(),
      type,
      tenantSlug: tenantSlug || null,
      meta,
      at: new Date().toISOString(),
    });
    if (s.events.length > 2000) s.events.splice(0, s.events.length - 2000);
  }

  function publicTenant(t, now = Date.now()) {
    if (!t) return null;
    const sub = isTenantActive(t, now);
    const plan = getPlan(t.plan);
    return {
      id: t.id,
      slug: t.slug,
      businessName: t.businessName,
      businessType: t.businessType || 'general',
      ownerEmail: t.ownerEmail,
      phone: t.phone || '',
      plan: t.plan,
      planNameAr: plan.nameAr,
      status: t.status,
      billingCycle: t.billingCycle || 'monthly',
      effectiveActive: sub.active,
      effectiveStatus: sub.status,
      inGrace: Boolean(sub.inGrace),
      softSuspended: Boolean(sub.softSuspended),
      readOnly: Boolean(sub.readOnly),
      storefrontPaused: Boolean(sub.storefrontPaused),
      daysLeft: sub.daysLeft ?? null,
      graceDaysLeft: sub.graceDaysLeft ?? null,
      graceEndsAt: sub.graceEndsAt || null,
      trialEndsAt: t.trialEndsAt || null,
      currentPeriodEnd: t.currentPeriodEnd || null,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt || t.createdAt,
      notes: t.notes || '',
      workspaceUrl: `/t/${t.slug}/`,
      storeUrl: `/t/${t.slug}/store`,
    };
  }

  return {
    get path() { return registryPath; },

    hasSlug(raw) {
      const s = ensureLoaded();
      const slug = normalizeSlug(raw);
      return s.tenants.some((t) => t.slug === slug);
    },

    checkSlugAvailability(raw) {
      const v = validateSlug(raw);
      if (!v.ok) return { available: false, error: v.error };
      if (this.hasSlug(v.slug)) return { available: false, slug: v.slug, error: 'هذا الرابط مستخدم بالفعل، اختر رابطًا آخر.' };
      return { available: true, slug: v.slug };
    },

    getTenant(rawSlug) {
      const s = ensureLoaded();
      const slug = normalizeSlug(rawSlug);
      return s.tenants.find((t) => t.slug === slug) || null;
    },

    getPublicTenant(rawSlug) {
      return publicTenant(this.getTenant(rawSlug));
    },

    listTenants() {
      const s = ensureLoaded();
      const now = Date.now();
      return [...s.tenants]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .map((t) => publicTenant(t, now));
    },

    createTenant({ slug, businessName, businessType = 'general', ownerEmail, phone = '', plan = 'trial', billingCycle = 'monthly', periodDays = null }) {
      const s = ensureLoaded();
      const sv = validateSlug(slug);
      if (!sv.ok) return { ok: false, status: 400, error: sv.error };
      if (s.tenants.some((t) => t.slug === sv.slug)) {
        return { ok: false, status: 409, error: 'رابط المتجر مستخدم بالفعل.' };
      }
      const cleanEmail = validateEmail(ownerEmail);
      if (!cleanEmail) return { ok: false, status: 400, error: 'البريد الإلكتروني غير صالح.' };
      const name = String(businessName || '').trim().slice(0, 80);
      if (name.length < 2) return { ok: false, status: 400, error: 'اسم المتجر مطلوب (حرفين على الأقل).' };

      const planId = SAAS_PLANS[plan] ? plan : 'trial';
      const now = Date.now();
      const isTrial = planId === 'trial';
      const days = periodDays != null
        ? Math.max(1, Number(periodDays))
        : isTrial
          ? SAAS_PLANS.trial.trialDays
          : (billingCycle === 'yearly' ? 365 : 30);
      const endIso = new Date(now + days * 864e5).toISOString();

      const record = {
        id: crypto.randomUUID(),
        slug: sv.slug,
        businessName: name,
        businessType: String(businessType || 'general').slice(0, 40),
        ownerEmail: cleanEmail,
        phone: String(phone || '').trim().slice(0, 32),
        plan: planId,
        status: isTrial ? 'trialing' : 'active',
        billingCycle: billingCycle === 'yearly' ? 'yearly' : 'monthly',
        trialEndsAt: isTrial ? endIso : null,
        currentPeriodEnd: isTrial ? null : endIso,
        notes: '',
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
      };
      s.tenants.push(record);
      logEvent('tenant.created', record.slug, { plan: planId, status: record.status });
      persist();
      return { ok: true, tenant: record };
    },

    removeTenant(slug) {
      const s = ensureLoaded();
      const idx = s.tenants.findIndex((t) => t.slug === normalizeSlug(slug));
      if (idx < 0) return false;
      s.tenants.splice(idx, 1);
      persist();
      return true;
    },

    updateTenant(rawSlug, patch = {}) {
      const s = ensureLoaded();
      const t = s.tenants.find((x) => x.slug === normalizeSlug(rawSlug));
      if (!t) return null;
      const before = { plan: t.plan, status: t.status, billingCycle: t.billingCycle };

      if (patch.businessName !== undefined) {
        const name = String(patch.businessName).trim().slice(0, 80);
        if (name.length >= 2) t.businessName = name;
      }
      if (patch.notes !== undefined) t.notes = String(patch.notes).trim().slice(0, 400);
      if (patch.plan && SAAS_PLANS[patch.plan]) t.plan = patch.plan;
      if (patch.billingCycle && ['monthly', 'yearly'].includes(patch.billingCycle)) t.billingCycle = patch.billingCycle;
      if (patch.status && ['trialing', 'active', 'past_due', 'suspended', 'cancelled'].includes(patch.status)) {
        t.status = patch.status;
      }
      if (patch.extendDays != null && Number(patch.extendDays) > 0) {
        const addMs = Math.min(3650, Math.round(Number(patch.extendDays))) * 864e5;
        const field = t.status === 'trialing' ? 'trialEndsAt' : 'currentPeriodEnd';
        const baseMs = Math.max(Date.now(), Date.parse(t[field] || '') || Date.now());
        t[field] = new Date(baseMs + addMs).toISOString();
        if (t.status === 'past_due') t.status = 'active';
      }
      t.updatedAt = new Date().toISOString();
      logEvent('tenant.updated', t.slug, { before, after: { plan: t.plan, status: t.status, billingCycle: t.billingCycle, extendDays: patch.extendDays || 0 } });
      persist();
      return publicTenant(t);
    },

    createUpgradeRequest({
      tenantSlug, requestedPlan, billingCycle = 'monthly', note = '', requestedBy = '',
      method = 'manual', reference = '', proofFile = '',
    }) {
      const s = ensureLoaded();
      const t = this.getTenant(tenantSlug);
      if (!t) return { ok: false, status: 404, error: 'المتجر غير موجود.' };
      if (!SAAS_PLANS[requestedPlan] || requestedPlan === 'trial') {
        return { ok: false, status: 400, error: 'اختر باقة ترقية صالحة.' };
      }
      const allowedMethods = ['instapay', 'vodafone_cash', 'bank', 'manual', 'paymob'];
      const cleanMethod = allowedMethods.includes(String(method)) ? String(method) : 'manual';
      const reqItem = {
        id: crypto.randomUUID(),
        tenantSlug: t.slug,
        businessName: t.businessName,
        fromPlan: t.plan,
        requestedPlan,
        billingCycle: billingCycle === 'yearly' ? 'yearly' : 'monthly',
        method: cleanMethod,
        reference: String(reference || '').trim().slice(0, 80),
        proofFile: proofFile ? path.basename(String(proofFile)) : '',
        note: String(note || '').trim().slice(0, 400),
        requestedBy: String(requestedBy || '').trim().slice(0, 60),
        status: 'pending',
        rejectionReason: '',
        createdAt: new Date().toISOString(),
        resolvedAt: null,
      };
      s.upgradeRequests.unshift(reqItem);
      if (s.upgradeRequests.length > 500) s.upgradeRequests.length = 500;
      logEvent('upgrade.requested', t.slug, { from: t.plan, to: requestedPlan, billingCycle: reqItem.billingCycle, method: cleanMethod });
      persist();
      return { ok: true, request: reqItem };
    },

    listUpgradeRequests(statusFilter = '') {
      const s = ensureLoaded();
      return statusFilter
        ? s.upgradeRequests.filter((r) => r.status === statusFilter)
        : [...s.upgradeRequests];
    },

    getUpgradeRequest(id) {
      const s = ensureLoaded();
      return s.upgradeRequests.find((r) => r.id === id) || null;
    },

    resolveUpgradeRequest(id, action, { extendDays = null, reason = '' } = {}) {
      const s = ensureLoaded();
      const item = s.upgradeRequests.find((r) => r.id === id);
      if (!item) return { ok: false, status: 404, error: 'الطلب غير موجود.' };
      if (item.status !== 'pending') return { ok: false, status: 409, error: 'تم البت في هذا الطلب مسبقًا.' };
      if (action === 'approve') {
        const days = extendDays != null ? Number(extendDays) : (item.billingCycle === 'yearly' ? 365 : 30);
        const updated = this.updateTenant(item.tenantSlug, {
          plan: item.requestedPlan,
          status: 'active',
          billingCycle: item.billingCycle,
          extendDays: days,
        });
        if (!updated) return { ok: false, status: 404, error: 'المتجر المرتبط بالطلب غير موجود.' };
        item.status = 'approved';
        item.resolvedAt = new Date().toISOString();
        logEvent('upgrade.approved', item.tenantSlug, { to: item.requestedPlan, days });
        persist();
        return { ok: true, request: item, tenant: updated };
      }
      if (action === 'reject') {
        item.status = 'rejected';
        item.rejectionReason = String(reason || '').trim().slice(0, 300);
        item.resolvedAt = new Date().toISOString();
        logEvent('upgrade.rejected', item.tenantSlug, { to: item.requestedPlan, reason: item.rejectionReason });
        persist();
        return { ok: true, request: item };
      }
      return { ok: false, status: 400, error: 'إجراء غير صالح.' };
    },

    getPaymentSettings() {
      return { ...ensureLoaded().paymentSettings };
    },

    updatePaymentSettings(patch = {}) {
      const s = ensureLoaded();
      s.paymentSettings = {
        instapayHandle: String(patch.instapayHandle ?? s.paymentSettings.instapayHandle ?? '').trim().slice(0, 120),
        vodafoneCashNumber: String(patch.vodafoneCashNumber ?? s.paymentSettings.vodafoneCashNumber ?? '').trim().slice(0, 40),
        bankAccountText: String(patch.bankAccountText ?? s.paymentSettings.bankAccountText ?? '').trim().slice(0, 300),
        instructions: String(patch.instructions ?? s.paymentSettings.instructions ?? '').trim().slice(0, 300),
      };
      logEvent('billing.settings_updated', null);
      persist();
      return { ...s.paymentSettings };
    },

    createPaymentRecord({ tenantSlug, plan, billingCycle, amountCents, currency = 'EGP', provider = 'paymob' }) {
      const s = ensureLoaded();
      const id = `pay-${crypto.randomUUID()}`;
      const record = {
        id,
        tenantSlug,
        plan,
        billingCycle: billingCycle === 'yearly' ? 'yearly' : 'monthly',
        amountCents: Math.round(Number(amountCents || 0)),
        currency,
        provider,
        providerIntentionId: null,
        providerTxnId: null,
        status: 'pending',
        createdAt: new Date().toISOString(),
        paidAt: null,
      };
      s.payments.unshift(record);
      if (s.payments.length > 2000) s.payments.length = 2000;
      persist();
      return record;
    },

    attachPaymentIntention(id, intentionId) {
      const s = ensureLoaded();
      const rec = s.payments.find((x) => x.id === id);
      if (!rec) return null;
      rec.providerIntentionId = intentionId || null;
      persist();
      return rec;
    },

    getPayment(id) {
      const s = ensureLoaded();
      return s.payments.find((x) => x.id === id) || null;
    },

    listPayments(limit = 50, tenantSlug = '') {
      const s = ensureLoaded();
      const list = tenantSlug ? s.payments.filter((x) => x.tenantSlug === tenantSlug) : s.payments;
      return list.slice(0, Math.min(200, Math.max(1, Number(limit) || 50)));
    },

    markPaymentResult(merchantOrderId, { success, providerTxnId = null, rawStatus = '' }) {
      const s = ensureLoaded();
      const rec = s.payments.find((x) => x.id === merchantOrderId);
      if (!rec) return { ok: false, status: 404, error: 'Payment record not found' };
      // Idempotent guard: already finalized payment is acknowledged without double-extending.
      if (rec.status === 'paid') {
        return { ok: true, idempotent: true, payment: rec };
      }
      if (providerTxnId && s.payments.some((x) => x.id !== rec.id && x.providerTxnId === String(providerTxnId))) {
        return { ok: true, idempotent: true, payment: rec };
      }
      rec.providerTxnId = providerTxnId ? String(providerTxnId) : rec.providerTxnId;
      if (success) {
        const days = rec.billingCycle === 'yearly' ? 365 : 30;
        const updated = this.updateTenant(rec.tenantSlug, {
          plan: rec.plan,
          status: 'active',
          billingCycle: rec.billingCycle,
          extendDays: days,
        });
        rec.status = 'paid';
        rec.paidAt = new Date().toISOString();
        logEvent('payment.paid', rec.tenantSlug, { paymentId: rec.id, plan: rec.plan, providerTxnId: rec.providerTxnId });
        persist();
        return { ok: true, idempotent: false, payment: rec, tenant: updated };
      }
      rec.status = rawStatus === 'pending' ? 'pending' : 'failed';
      logEvent('payment.failed', rec.tenantSlug, { paymentId: rec.id, providerTxnId: rec.providerTxnId });
      persist();
      return { ok: true, idempotent: false, payment: rec };
    },

    listRawTenants() {
      return [...ensureLoaded().tenants];
    },

    hasReminderSent(slug, key) {
      const s = ensureLoaded();
      const map = s.reminders?.[slug];
      return Boolean(map && map[key]);
    },

    recordReminderSent(slug, key, meta = {}) {
      const s = ensureLoaded();
      if (!s.reminders[slug]) s.reminders[slug] = {};
      s.reminders[slug][key] = { ...meta, at: new Date().toISOString() };
      logEvent('reminder.sent', slug, { key, channel: meta.channel || 'in_app' });
      persist();
    },

    getSummary() {
      const tenants = this.listTenants();
      let activePaid = 0;
      let trialing = 0;
      let inGrace = 0;
      let softSuspended = 0;
      let suspended = 0;
      let expired = 0;
      let mrr = 0;
      const byPlan = { trial: 0, starter: 0, pro: 0, enterprise: 0 };

      for (const t of tenants) {
        byPlan[t.plan] = (byPlan[t.plan] || 0) + 1;
        if (t.status === 'suspended' || t.status === 'cancelled') suspended += 1;
        else if (t.inGrace) { inGrace += 1; expired += 1; }
        else if (t.softSuspended) { softSuspended += 1; expired += 1; }
        else if (t.status === 'trialing') trialing += 1;
        else {
          activePaid += 1;
          const p = getPlan(t.plan);
          mrr += t.billingCycle === 'yearly' ? Math.round(p.yearlyPrice / 12) : p.monthlyPrice;
        }
      }

      const pendingUpgrades = this.listUpgradeRequests('pending').length;
      const paidPayments = (ensureLoaded().payments || []).filter((x) => x.status === 'paid').length;
      return {
        totalTenants: tenants.length,
        activePaid,
        trialing,
        inGrace,
        softSuspended,
        suspended,
        expired,
        mrr,
        currency: 'EGP',
        byPlan,
        pendingUpgrades,
        paidPayments,
      };
    },

    // ---- Platform Super-Admin credentials & sessions ----
    getAdminPasswordHash() {
      return ensureLoaded().adminPasswordHash || null;
    },

    setAdminPasswordHash(hash) {
      const s = ensureLoaded();
      s.adminPasswordHash = hash;
      s.adminSessions = [];
      logEvent('admin.password_set', null);
      persist();
    },

    createAdminSession(ua = '') {
      const s = ensureLoaded();
      const now = Date.now();
      s.adminSessions = s.adminSessions.filter((x) => x && x.expiresAt > now);
      const token = crypto.randomBytes(32).toString('base64url');
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const expiresAt = now + 7 * 864e5;
      s.adminSessions.push({
        id: crypto.randomBytes(12).toString('base64url'),
        tokenHash,
        ua: String(ua || '').slice(0, 160),
        createdAt: now,
        expiresAt,
      });
      if (s.adminSessions.length > 30) s.adminSessions.splice(0, s.adminSessions.length - 30);
      persist();
      return { token, maxAge: 7 * 86400 };
    },

    verifyAdminSession(token) {
      if (!token) return false;
      const s = ensureLoaded();
      const tokenHash = crypto.createHash('sha256').update(String(token)).digest('hex');
      const now = Date.now();
      const found = s.adminSessions.find((x) => x && x.expiresAt > now && x.tokenHash.length === tokenHash.length && crypto.timingSafeEqual(Buffer.from(x.tokenHash), Buffer.from(tokenHash)));
      return Boolean(found);
    },

    revokeAdminSession(token) {
      if (!token) return false;
      const s = ensureLoaded();
      const tokenHash = crypto.createHash('sha256').update(String(token)).digest('hex');
      const before = s.adminSessions.length;
      s.adminSessions = s.adminSessions.filter((x) => x && x.tokenHash !== tokenHash);
      if (s.adminSessions.length !== before) { persist(); return true; }
      return false;
    },

    listEvents(limit = 50) {
      const s = ensureLoaded();
      return s.events.slice(-Math.min(200, Math.max(1, Number(limit) || 50))).reverse();
    },
  };
}
