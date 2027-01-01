// Automated trial expiry, renewal, and grace-period reminder engine for Dukkan ERP SaaS.
// Always produces deterministic in-app reminder states and optionally dispatches
// idempotent notifications to SAAS_REMINDER_WEBHOOK_URL (validated via isSafePublicUrl).
import { isTenantActive, getPlan } from './saas-plans.js';
import { isSafePublicUrl } from './net-safety.js';

export function computeDueReminder(tenant, now = Date.now()) {
  if (!tenant || tenant.status === 'suspended' || tenant.status === 'cancelled') return null;
  const sub = isTenantActive(tenant, now);
  const isTrial = tenant.status === 'trialing';
  const plan = getPlan(tenant.plan);

  if (sub.softSuspended) {
    return {
      key: `soft_suspended:${tenant.trialEndsAt || tenant.currentPeriodEnd || ''}`,
      severity: 'critical',
      title: 'تم إيقاف المتجر إيقافًا ناعمًا',
      message: 'انتهت فترة السماح (7 أيام). بياناتك محفوظة بالكامل — جدّد الباقة لإعادة تشغيل البيع والمتجر العام فورًا أو نزّل نسختك الاحتياطية.',
    };
  }
  if (sub.inGrace) {
    const key = sub.graceDaysLeft <= 2
      ? `grace_final:${sub.graceEndsAt}`
      : `grace_start:${sub.graceEndsAt}`;
    return {
      key,
      severity: 'critical',
      title: `فترة سماح للقراءة فقط — متبقي ${sub.graceDaysLeft} يوم`,
      message: isTrial
        ? 'انتهت فترتك التجريبية. يمكنك عرض التقارير وتنزيل نسخة احتياطية الآن، وجدّد الاشتراك قبل الإيقاف الناعم.'
        : `انتهى اشتراك باقة ${plan.nameAr}. جدّد خلال ${sub.graceDaysLeft} يوم لتفادي إيقاف المتجر الإلكتروني والبيع.`,
    };
  }
  if (sub.daysLeft != null) {
    const anchor = tenant.trialEndsAt || tenant.currentPeriodEnd || '';
    if (sub.daysLeft <= 1) {
      return {
        key: `${isTrial ? 'trial' : 'plan'}_1d:${anchor}`,
        severity: 'warning',
        title: isTrial ? 'ينتهي اليوم آخر يوم في التجربة المجانية' : 'يتبقى يوم واحد على تجديد الاشتراك',
        message: 'فعّل أو جدّد باقتك الآن لضمان استمرار الكاشير والمتجر الإلكتروني دون انقطاع.',
      };
    }
    if (sub.daysLeft <= 3) {
      return {
        key: `${isTrial ? 'trial' : 'plan'}_3d:${anchor}`,
        severity: 'warning',
        title: `يتبقى ${sub.daysLeft} أيام على انتهاء ${isTrial ? 'التجربة المجانية' : 'الاشتراك'}`,
        message: 'يمكنك الدفع عبر Paymob أو رفع إثبات تحويل إنستاباي/محفظة من صفحة الإعدادات.',
      };
    }
    if (sub.daysLeft <= 7) {
      return {
        key: `${isTrial ? 'trial' : 'plan'}_7d:${anchor}`,
        severity: 'info',
        title: `تذكير: يتبقى ${sub.daysLeft} أيام على نهاية ${isTrial ? 'الفترة التجريبية' : 'فترة الاشتراك'}`,
        message: 'استعرض استهلاكك واختر الباقة المناسبة لاستمرار العمل بسلاسة.',
      };
    }
  }
  return null;
}

/**
 * @param {{ registry?: any, env?: NodeJS.ProcessEnv, fetchImpl?: typeof globalThis.fetch, now?: number }} [opts]
 */
export async function dispatchDueReminders({
  registry,
  env = process.env,
  fetchImpl = globalThis.fetch,
  now = Date.now(),
} = {}) {
  const webhookUrl = String(env.SAAS_REMINDER_WEBHOOK_URL || '').trim();
  const canPostWebhook = Boolean(
    webhookUrl && isSafePublicUrl(webhookUrl, { allowLocal: env.ALLOW_LOCAL_WEBHOOK === 'true' })
  );
  const tenants = registry.listRawTenants ? registry.listRawTenants() : [];
  const dispatched = [];

  for (const tenant of tenants) {
    const due = computeDueReminder(tenant, now);
    if (!due) continue;
    if (registry.hasReminderSent(tenant.slug, due.key)) continue;

    let channel = 'in_app';
    if (canPostWebhook) {
      try {
        const res = await fetchImpl(webhookUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            event: 'saas.reminder',
            key: due.key,
            severity: due.severity,
            title: due.title,
            message: due.message,
            tenant: {
              slug: tenant.slug,
              businessName: tenant.businessName,
              ownerEmail: tenant.ownerEmail,
              phone: tenant.phone || '',
              plan: tenant.plan,
              status: tenant.status,
            },
            sentAt: new Date(now).toISOString(),
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) channel = 'in_app+webhook';
      } catch {
        channel = 'in_app';
      }
    }

    registry.recordReminderSent(tenant.slug, due.key, {
      severity: due.severity,
      title: due.title,
      channel,
    });
    dispatched.push({ slug: tenant.slug, key: due.key, channel, severity: due.severity });
  }

  return { checked: tenants.length, dispatched, webhookEnabled: canPostWebhook };
}
