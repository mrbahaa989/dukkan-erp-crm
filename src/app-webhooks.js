// Meta WhatsApp Cloud API webhooks and external order ingestion webhook.
import crypto from 'node:crypto';
import { send, readJson, readBody, clientIp } from './http.js';
import { verifyWhatsAppSignature, extractWhatsAppEvents, isWhatsAppOptOut } from './whatsapp.js';
import { applyWhatsAppOptOut } from './crm-growth.js';
import { round2, round3 } from './money.js';

export function createWebhookHandler({
  data,
  env,
  trustProxy,
  hookLimiter,
  orders,
  byCode,
  move,
  totalsFor,
  getBooks,
  clean,
  save,
}) {
  return async function handleWebhooks(req, res, url, p, method) {
    if (p === '/webhooks/whatsapp' && method === 'GET') {
      const mode = url.searchParams.get('hub.mode');
      const token = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge');
      if (mode === 'subscribe' && env.WHATSAPP_VERIFY_TOKEN && token === env.WHATSAPP_VERIFY_TOKEN && challenge) {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        res.end(challenge);
        return true;
      }
      send(res, 403, { error: 'Webhook verification failed' });
      return true;
    }

    if (p === '/webhooks/whatsapp' && method === 'POST') {
      if (!env.META_APP_SECRET) {
        send(res, 503, { error: 'WhatsApp webhook is not configured: META_APP_SECRET is missing' });
        return true;
      }
      const raw = await readBody(req, 1024 * 1024);
      if (!verifyWhatsAppSignature(raw, req.headers['x-hub-signature-256'], env.META_APP_SECRET)) {
        send(res, 401, { error: 'Invalid webhook signature' });
        return true;
      }
      let payload;
      try {
        payload = JSON.parse(raw.toString('utf8'));
      } catch {
        send(res, 400, { error: 'Invalid JSON' });
        return true;
      }
      for (const event of extractWhatsAppEvents(payload)) {
        if (event.direction === 'status') {
          const prior = data.whatsappMessages.find((m) => m.id === event.id && m.direction === 'outbound');
          if (prior) {
            prior.status = event.status;
            prior.statusAt = event.timestamp
              ? new Date(event.timestamp * 1000).toISOString()
              : new Date().toISOString();
          }
          continue;
        }
        if (!event.id || data.whatsappMessages.some((m) => m.id === event.id)) continue;
        data.whatsappMessages.push(event);
        if (event.from && isWhatsAppOptOut(event.text)) {
          data.whatsappOptOuts = Array.isArray(data.whatsappOptOuts) ? data.whatsappOptOuts : [];
          if (!data.whatsappOptOuts.includes(event.from)) data.whatsappOptOuts.push(event.from);
          applyWhatsAppOptOut(data, event.from);
          event.optOut = true;
          continue;
        }
        try {
          orders.ingestMessage(event);
        } catch (e) {
          console.error('order ingest failed', e.message);
        }
      }
      if (data.whatsappMessages.length > 10000) {
        data.whatsappMessages.splice(0, data.whatsappMessages.length - 10000);
      }
      save({ catalog: false });
      send(res, 200, { ok: true });
      return true;
    }

    if (p === '/hooks/order' && method === 'POST') {
      const hookIp = clientIp(req, trustProxy);
      if (hookLimiter.blocked(hookIp)) {
        send(res, 429, { error: 'Too many attempts' });
        return true;
      }
      const key = Buffer.from(String(req.headers['x-hook-key'] || url.searchParams.get('key') || ''));
      const want = Buffer.from(data.settings.hookKey);
      if (key.length !== want.length || !crypto.timingSafeEqual(key, want)) {
        hookLimiter.record(hookIp);
        send(res, 403, { error: 'bad_key' });
        return true;
      }
      const body = await readJson(req);
      if (body.event && !/order/.test(body.event)) {
        send(res, 200, { updated: 0, reason: 'not_an_order' });
        return true;
      }
      const o = body.request || body.order || body;
      const ref = String(o.id || o.no || o.reference || '');
      if (ref && data.processedOrders.includes(ref)) {
        send(res, 200, { updated: 0, reason: 'duplicate' });
        return true;
      }
      let n = 0;
      const missing = [];
      const rejected = [];
      const onlineLines = [];
      for (const it of Array.isArray(o.items) ? o.items : []) {
        const name = String(it?.name || '').trim();
        const pr =
          byCode(it?.sku || it?.barcode || '') || data.products.find((x) => x.active !== false && x.name === name);
        const rawQty = it?.quantity ?? it?.qty;
        const qty = rawQty === undefined || rawQty === null || rawQty === '' ? 1 : Number(rawQty);
        if (!Number.isFinite(qty) || qty <= 0 || qty > 10000) {
          rejected.push(name || 'item');
          continue;
        }
        if (!pr) {
          missing.push(name);
          continue;
        }
        move(pr, 'online', -round3(qty), { ref: `#${ref}`, by: 'hook' });
        const unit = Number(it.price ?? it.unitPrice);
        onlineLines.push({
          productId: pr.id,
          name: pr.name,
          qty: round3(qty),
          price: Number.isFinite(unit) && unit >= 0 ? round2(unit) : pr.price,
          cost: pr.cost,
        });
        n += 1;
      }
      if (onlineLines.length) {
        const t = totalsFor(onlineLines, 0);
        const sale = {
          id: crypto.randomUUID(),
          no: data.settings.nextSale++,
          items: onlineLines,
          ...t,
          method: 'wallet',
          paid: t.total,
          change: 0,
          creditAmount: 0,
          partyId: null,
          customer: clean(o.customer?.name || '', 80),
          by: 'online',
          channel: 'online',
          at: new Date().toISOString(),
          refunded: false,
          refundedAt: null,
        };
        data.sales.push(sale);
        getBooks().postSale(sale, 'online');
      }
      if (ref) {
        data.processedOrders.push(ref);
        if (data.processedOrders.length > 5000) data.processedOrders.splice(0, 1000);
      }
      save();
      send(res, 200, { updated: n, missing, ...(rejected.length ? { rejected } : {}) });
      return true;
    }

    return false;
  };
}
