#!/usr/bin/env node
// Runs live approval checks only when real credentials are configured.
// It never prints secret values and does not substitute machine checks for hardware approval.
import { runGoLiveAudit } from './go-live-audit.mjs';
import { checkWhatsAppConnection } from './check-whatsapp-live.mjs';
import { createPaymobIntention, getPaymobConfig } from '../src/saas-paymob.js';
import { testEtaConnection } from '../src/eta-client.js';

const results = {
  goLive: await runGoLiveAudit(process.env),
  paymob: { ok: false, reason: 'غير مهيأ' },
  eta: { ok: false, reason: 'غير مهيأ' },
  whatsapp: { ok: false, reason: 'غير مهيأ' },
};

if (getPaymobConfig(process.env).configured) {
  const paymob = await createPaymobIntention({
    amountCents: 100,
    currency: 'EGP',
    merchantOrderId: `approval-${Date.now()}`,
    itemName: 'Dukkan ERP approval check',
    customerName: 'Approval Test',
    customerEmail: 'approval@example.com',
    customerPhone: '+201000000000',
  });
  results.paymob = paymob.ok
    ? { ok: true, reason: 'تم إنشاء جلسة Paymob اختبارية بنجاح' }
    : { ok: false, reason: paymob.error };
}

const eta = await testEtaConnection({ env: process.env });
if (eta.auth.mode !== 'none' || eta.signer.mode !== 'none') {
  results.eta = {
    ok: Boolean(eta.auth.ok && eta.signer.ok),
    reason: eta.auth.ok ? (eta.signer.message || 'تم اعتماد الاعتماد') : eta.auth.message,
  };
}

const whatsapp = await checkWhatsAppConnection(process.env);
results.whatsapp = whatsapp.ok
  ? { ok: true, reason: `رقم واتساب متصل: ${whatsapp.verifiedName || whatsapp.phoneNumber || 'تم التحقق'}` }
  : whatsapp.reason === 'Missing configuration: WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_GRAPH_API_VERSION'
    ? { ok: false, reason: 'غير مهيأ' }
    : { ok: false, reason: whatsapp.reason };

console.log('=== الاعتمادات الحية للتسليم الكامل — دكان ERP ===');
console.log(`[${results.goLive.ok ? 'نجح' : 'فشل'}] الجاهزية المحلية والنسخ والاستعادة`);
console.log(`[${results.paymob.ok ? 'نجح' : 'فشل'}] Paymob: ${results.paymob.reason}`);
console.log(`[${results.eta.ok ? 'نجح' : 'فشل'}] ETA: ${results.eta.reason}`);
console.log(`[${results.whatsapp.ok ? 'نجح' : 'فشل'}] واتساب: ${results.whatsapp.reason}`);

const failed = [results.goLive.ok, results.paymob.ok, results.eta.ok, results.whatsapp.ok].some((ok) => !ok);
if (failed) process.exitCode = 1;
