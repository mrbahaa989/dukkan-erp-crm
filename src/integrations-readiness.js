// Shared, secret-free readiness inspector for Dukkan ERP external integrations.
// Returns status, mode, missing environment variable names, and Arabic guidance only —
// NEVER returns, logs, or echoes any secret value.
import { existsSync } from 'node:fs';
import { getPaymobConfig } from './saas-paymob.js';

function isSet(env, key) {
  return Boolean(String(env[key] ?? '').trim());
}

function etaReadiness(env) {
  const environment = String(env.ETA_ENVIRONMENT || 'preprod').trim().toLowerCase() === 'production'
    ? 'production'
    : 'preprod';
  const missing = [];
  if (!isSet(env, 'ETA_CLIENT_ID')) missing.push('ETA_CLIENT_ID');
  if (!isSet(env, 'ETA_CLIENT_SECRET')) missing.push('ETA_CLIENT_SECRET');
  if (!isSet(env, 'ETA_BASE_URL') && environment === 'production') missing.push('ETA_BASE_URL');

  const certPath = String(env.ETA_ESEAL_CERT_PATH || '').trim();
  const keyPath = String(env.ETA_ESEAL_KEY_PATH || '').trim();
  const certExists = Boolean(certPath && existsSync(certPath));
  const keyExists = Boolean(keyPath && existsSync(keyPath));
  const signerReady = isSet(env, 'ETA_SIGNER_URL')
    || isSet(env, 'ETA_CLOUD_HSM_URL')
    || (certExists && keyExists);

  const notes = [];
  if (certPath && !certExists) notes.push('ملف شهادة الختم الإلكتروني غير موجود على المسار المحدد.');
  if (keyPath && !keyExists) notes.push('ملف مفتاح الختم الإلكتروني غير موجود على المسار المحدد.');
  if (!signerReady) {
    missing.push('ETA_SIGNER_URL | ETA_CLOUD_HSM_URL | ETA_ESEAL_CERT_PATH+ETA_ESEAL_KEY_PATH');
  }

  const ok = missing.length === 0;
  return {
    id: 'eta',
    label: 'مصلحة الضرائب المصرية (ETA)',
    mode: environment,
    status: ok ? 'ready' : (isSet(env, 'ETA_CLIENT_ID') || isSet(env, 'ETA_CLIENT_SECRET') ? 'partial' : 'unconfigured'),
    ok,
    missing,
    note: ok
      ? (environment === 'preprod'
        ? 'بيئة الاختبار (preprod) جاهزة للاعتماد المبدئي.'
        : 'بيئة الإنتاج مهيأة وجاهزة لإرسال الفواتير والإيصالات.')
      : (notes.join(' ') || `أضف بيانات بيئة ${environment === 'preprod' ? 'الاختبار' : 'الإنتاج'} وشهادة التوقيع الإلكتروني لتفعيل الإرسال الضريبي.`),
  };
}

function paymobReadiness(env) {
  const cfg = getPaymobConfig(env);
  const missing = [];
  if (!cfg.secretKey) missing.push('PAYMOB_SECRET_KEY');
  if (!cfg.publicKey) missing.push('PAYMOB_PUBLIC_KEY');
  if (!cfg.hmacSecret) missing.push('PAYMOB_HMAC_SECRET');
  if (cfg.integrationIds.length === 0) missing.push('PAYMOB_INTEGRATION_IDS');

  const partialCount = 4 - missing.length;
  return {
    id: 'paymob',
    label: 'بوابة الدفع Paymob (مصر)',
    mode: cfg.baseUrl.includes('accept.paymob.com') ? 'standard' : 'custom',
    webhookPath: '/api/saas/webhooks/paymob',
    status: cfg.configured ? 'ready' : (partialCount > 0 ? 'partial' : 'unconfigured'),
    ok: cfg.configured,
    missing,
    note: cfg.configured
      ? 'مفاتيح الدفع وتوقيع HMAC-SHA512 مضبوطة؛ اربط عنوان الـ Webhook في لوحة Paymob.'
      : 'أضف مفاتيح Paymob ومعرّفات الدفع لتفعيل تحصيل الاشتراكات آليًا (التحصيل اليدوي يعمل فورًا الآن).',
  };
}

function whatsappReadiness(env) {
  const required = [
    'META_APP_SECRET',
    'WHATSAPP_VERIFY_TOKEN',
    'WHATSAPP_ACCESS_TOKEN',
    'WHATSAPP_PHONE_NUMBER_ID',
    'WHATSAPP_GRAPH_API_VERSION',
  ];
  const missing = required.filter((k) => !isSet(env, k));
  const version = String(env.WHATSAPP_GRAPH_API_VERSION || '').trim();
  const phoneId = String(env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const formatIssues = [];
  if (version && !/^v\d+\.\d+$/.test(version)) {
    formatIssues.push('صيغة WHATSAPP_GRAPH_API_VERSION يجب أن تكون مثل v21.0.');
  }
  if (phoneId && !/^[0-9]+$/.test(phoneId)) {
    formatIssues.push('WHATSAPP_PHONE_NUMBER_ID يجب أن يحتوي على أرقام فقط.');
  }

  const ok = missing.length === 0 && formatIssues.length === 0;
  const anySet = required.some((k) => isSet(env, k));
  return {
    id: 'whatsapp',
    label: 'واتساب الأعمال الرسمي (Meta Cloud API)',
    mode: 'cloud_api',
    status: ok ? 'ready' : (anySet ? 'partial' : 'unconfigured'),
    ok,
    missing,
    note: ok
      ? 'إعدادات واتساب مكتملة؛ شغّل فحص الاتصال الحي للتأكد من حالة الرقم.'
      : (formatIssues.join(' ') || 'أضف مفاتيح Meta Cloud API لتفعيل إرسال الإشعارات والفواتير تلقائيًا.'),
  };
}

function geminiReadiness(env) {
  const ok = isSet(env, 'GEMINI_API_KEY');
  return {
    id: 'gemini',
    label: 'المساعد الذكي (تحليلات المالك)',
    mode: 'server_side',
    status: ok ? 'ready' : 'unconfigured',
    ok,
    missing: ok ? [] : ['GEMINI_API_KEY'],
    note: ok
      ? 'مفعّل من جهة الخادم فقط.'
      : 'اختياري: أضف المفتاح على الخادم لتفعيل التحليلات النصية الذكية.',
  };
}

function signingReadiness(env) {
  const hqKey = isSet(env, 'HQ_PRIVATE_KEY_PEM');
  const licKey = isSet(env, 'LICENSE_PRIVATE_KEY_PEM');
  return {
    id: 'signing',
    label: 'توقيع التراخيص والأسطول (Ed25519)',
    mode: licKey ? 'server_signing' : 'offline_cli',
    status: hqKey && licKey ? 'ready' : 'offline',
    ok: true,
    missing: [
      ...(!hqKey ? ['HQ_PRIVATE_KEY_PEM'] : []),
      ...(!licKey ? ['LICENSE_PRIVATE_KEY_PEM'] : []),
    ],
    note: licKey
      ? 'التوقيع الفوري من الخادم مفعّل.'
      : 'يعمل حاليًا بالوضع الأكثر أمانًا (التوقيع أوفلاين عبر CLI على جهاز المالك).',
  };
}

function backupsReadiness(env) {
  const ok = isSet(env, 'BACKUP_RCLONE_REMOTE');
  return {
    id: 'backups',
    label: 'النسخ الاحتياطي خارج السيرفر',
    mode: ok ? 'offsite_remote' : 'local_only',
    status: ok ? 'ready' : 'unconfigured',
    ok,
    missing: ok ? [] : ['BACKUP_RCLONE_REMOTE'],
    note: ok
      ? 'وجهة النسخ السحابي الخارجي مضبوطة.'
      : 'أضف BACKUP_RCLONE_REMOTE في بيئة الإنتاج لرفع النسخ الاحتياطية تلقائيًا خارج الجهاز.',
  };
}

export function checkIntegrationsReadiness(env = process.env) {
  const items = [
    paymobReadiness(env),
    etaReadiness(env),
    whatsappReadiness(env),
    geminiReadiness(env),
    signingReadiness(env),
    backupsReadiness(env),
  ];
  const criticalIds = new Set(['paymob', 'eta', 'whatsapp']);
  const criticalMissing = items
    .filter((item) => criticalIds.has(item.id) && !item.ok)
    .reduce((sum, item) => sum + item.missing.length, 0);
  return {
    checkedAt: new Date().toISOString(),
    readyCount: items.filter((i) => i.status === 'ready').length,
    totalCount: items.length,
    criticalMissing,
    items,
  };
}
