import crypto from 'node:crypto';

export function verifyWhatsAppSignature(rawBody, signature, appSecret) {
  if (!appSecret || !signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function extractWhatsAppEvents(payload = {}) {
  const events = [];
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      const contacts = new Map((value.contacts || []).map((c) => [String(c.wa_id || ''), c.profile?.name || '']));
      for (const m of value.messages || []) {
        const text = m.text?.body || m.button?.text || m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || '';
        events.push({
          id: String(m.id || ''), from: String(m.from || ''), contactName: contacts.get(String(m.from || '')) || '',
          timestamp: Number(m.timestamp || 0), type: String(m.type || 'unknown'), text: String(text),
          direction: 'inbound', status: 'received', createdAt: new Date().toISOString(),
        });
      }
      for (const s of value.statuses || []) events.push({ id: String(s.id || ''), direction: 'status', status: String(s.status || 'unknown'), recipient: String(s.recipient_id || ''), timestamp: Number(s.timestamp || 0) });
    }
  }
  return events;
}

export function normalizeWhatsAppRecipient(value) {
  const digits = String(value || '').replace(/[^0-9]/g, '');
  return /^\d{8,15}$/.test(digits) ? digits : '';
}

export function buildWhatsAppTextPayload(to, text) {
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: false, body: text } };
}

export function buildWhatsAppTemplatePayload(to, templateName, langCode = 'ar', bodyParams = []) {
  const name = String(templateName || '').trim();
  const lang = String(langCode || 'ar').trim() === 'en' ? 'en_US' : 'ar';
  const params = Array.isArray(bodyParams)
    ? bodyParams.slice(0, 10).map((v) => ({ type: 'text', text: String(v ?? '').slice(0, 160) }))
    : [];
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'template',
    template: {
      name,
      language: { code: lang },
      ...(params.length ? { components: [{ type: 'body', parameters: params }] } : {}),
    },
  };
}

const OPT_OUT_RE = /^\s*(stop|unsubscribe|cancel|optout|opt-out|الغاء|إلغاء|ايقاف|إيقاف|توقف|لا ترسل)\s*[.!؟?]*\s*$/i;
export function isWhatsAppOptOut(text) {
  return OPT_OUT_RE.test(String(text || ''));
}

