#!/usr/bin/env node
// Unified CLI readiness check for Paymob, ETA (preprod/production), WhatsApp Cloud API,
// Gemini AI, Ed25519 signing, and offsite backups. Never prints secret values.
import { checkIntegrationsReadiness } from '../src/integrations-readiness.js';

const report = checkIntegrationsReadiness(process.env);
const labels = {
  ready: 'جاهز',
  offline: 'آمن/أوفلاين',
  partial: 'ناقص جزئيًا',
  unconfigured: 'غير مضبوط',
};

console.log('=== فحص جاهزية التكاملات الخارجية — دكان ERP ===\n');
for (const item of report.items) {
  const badge = labels[item.status] || item.status;
  console.log(`[${badge}] ${item.label} (${item.mode})`);
  console.log(`  ${item.note}`);
  if (item.missing.length) {
    console.log(`  متغيرات مطلوبة: ${item.missing.join(', ')}`);
  }
  console.log('');
}

console.log(`الملخص: ${report.readyCount}/${report.totalCount} جاهز · نواقص التكاملات الأساسية (Paymob/ETA/WhatsApp): ${report.criticalMissing}`);
console.log('ملاحظة: هذا فحص وجود وصيغة الإعدادات فقط دون إرسال طلبات أو كشف أي مفاتيح.');
if (report.criticalMissing > 0 && process.argv.includes('--strict')) {
  process.exitCode = 1;
}
