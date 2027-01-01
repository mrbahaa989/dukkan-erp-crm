// Dukkan Enterprise Suite:
// - Customer & Supplier Self-Service Portal (single-party revocable SHA-256 tokens)
// - External Scoped API Keys (dk_api_..., hashed at rest, rate-limited /api/v1/*)
// - HMAC-SHA256 Signed Outbound Webhooks with SSRF protection, delivery log & retry
// - AES-256-GCM Encrypted Backup Export & Restore
// - Audit Trail Hash-Chain verification route
import crypto from 'node:crypto';
import { send, readJson } from './http.js';
import { isSafePublicUrl } from './net-safety.js';
import { postRawJson } from './net-safety.js';
import { RateLimiter } from './auth.js';
import { encryptBackupPayload, decryptBackupPayload, encryptSecret, decryptSecret } from './secrets-vault.js';
import { recordAudit, verifyAuditChain } from './audit-shifts.js';
import { round2 } from './money.js';

export const API_SCOPES = Object.freeze({
  'products:read': 'قراءة المنتجات والمخزون',
  'sales:read': 'قراءة المبيعات والفواتير',
  'reports:read': 'قراءة التقارير والملخص التنفيذي',
  'orders:write': 'إنشاء طلبات خارجية',
  'eta:read': 'قراءة حالة الفواتير الضريبية والمطابقة',
});

export const WEBHOOK_EVENTS = Object.freeze([
  'sale.created',
  'sale.refunded',
  'eta.submitted',
  'eta.accepted',
  'eta.rejected',
  'stock.low',
  'order.created',
  'test.ping',
]);

function sha256(str) {
  return crypto.createHash('sha256').update(String(str || ''), 'utf8').digest('hex');
}

export function ensureEnterpriseState(data) {
  if (!Array.isArray(data.apiKeys)) data.apiKeys = [];
  if (!Array.isArray(data.webhooks)) data.webhooks = [];
  if (!Array.isArray(data.webhookDeliveries)) data.webhookDeliveries = [];
  if (!Array.isArray(data.portalTokens)) data.portalTokens = [];
  if (!Array.isArray(data.portalRequests)) data.portalRequests = [];
}

export function createEnterpriseSuite({ data, env = process.env, fetchImpl = globalThis.fetch, save, flush, clean, dayOf, report, writeBackup }) {
  ensureEnterpriseState(data);
  const apiLimiter = new RateLimiter(120, 60_000);
  const portalLimiter = new RateLimiter(60, 60_000);
  const allowLocalHook = env.ALLOW_LOCAL_WEBHOOK === '1' || env.ALLOW_LOCAL_WEBHOOK === 'true';

  function signWebhookBody(secret, rawBody, timestamp) {
    return crypto.createHmac('sha256', String(secret)).update(`${timestamp}.${rawBody}`, 'utf8').digest('hex');
  }

  async function deliverWebhook(hook, event, payload, { isRetry = false } = {}) {
    ensureEnterpriseState(data);
    const hookUrl = (() => { try { return new URL(hook.url); } catch { return null; } })();
    if (!isSafePublicUrl(hook.url, { allowLocal: allowLocalHook }) || (!allowLocalHook && hookUrl?.protocol !== 'https:')) {
      const rec = {
        id: crypto.randomUUID(), webhookId: hook.id, event, status: 'failed', httpStatus: 0,
        latencyMs: 0, error: 'الرابط غير مسموح به أمنيًا (SSRF guard)', payload, at: new Date().toISOString(), isRetry,
      };
      data.webhookDeliveries.unshift(rec);
      if (data.webhookDeliveries.length > 300) data.webhookDeliveries.length = 300;
      save();
      return rec;
    }
    const rawBody = JSON.stringify({ event, at: new Date().toISOString(), data: payload });
    const ts = String(Math.floor(Date.now() / 1000));
    const secret = decryptSecret(hook.secretEnc, data, env);
    const sig = signWebhookBody(secret, rawBody, ts);
    const t0 = Date.now();
    let rec;
    try {
      const status = await postRawJson(hook.url, rawBody, {
        'content-type': 'application/json',
        'x-dukkan-event': event,
        'x-dukkan-timestamp': ts,
        'x-dukkan-signature': `t=${ts},v1=${sig}`,
      }, { allowLocal: allowLocalHook, timeoutMs: 10_000 });
      rec = {
        id: crypto.randomUUID(), webhookId: hook.id, event,
        status: status >= 200 && status < 300 ? 'delivered' : 'failed',
        httpStatus: status, latencyMs: Date.now() - t0,
        error: status >= 200 && status < 300 ? '' : `HTTP ${status}`,
        payload, at: new Date().toISOString(), isRetry,
      };
    } catch (e) {
      rec = {
        id: crypto.randomUUID(), webhookId: hook.id, event, status: 'failed',
        httpStatus: 0, latencyMs: Date.now() - t0,
        error: String(e?.message || 'Network error').slice(0, 200),
        payload, at: new Date().toISOString(), isRetry,
      };
    }
    hook.lastDeliveryAt = rec.at;
    hook.lastStatus = rec.status;
    data.webhookDeliveries.unshift(rec);
    if (data.webhookDeliveries.length > 300) data.webhookDeliveries.length = 300;
    save();
    return rec;
  }

  /** Fire-and-forget dispatch to all active webhooks subscribed to an event. */
  function dispatchEvent(event, payload) {
    ensureEnterpriseState(data);
    const hooks = data.webhooks.filter((h) => h.active !== false && Array.isArray(h.events) && (h.events.includes(event) || h.events.includes('*')));
    for (const h of hooks) {
      deliverWebhook(h, event, payload).catch(() => {});
    }
    return hooks.length;
  }

  function authenticateApiKey(req) {
    const auth = String(req.headers.authorization || req.headers['x-api-key'] || '').trim();
    const rawKey = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : auth;
    if (!rawKey || !rawKey.startsWith('dk_api_')) return null;
    const hash = sha256(rawKey);
    const rec = data.apiKeys.find((k) => k.active !== false && k.keyHash === hash);
    if (!rec) return null;
    if (rec.expiresAt && Date.parse(rec.expiresAt) < Date.now()) return null;
    return rec;
  }

  function resolvePortalToken(rawToken) {
    const tok = String(rawToken || '').trim();
    if (!tok || tok.length < 16) return null;
    const h = sha256(tok);
    const rec = data.portalTokens.find((t) => t.active !== false && t.tokenHash === h);
    if (!rec) return null;
    if (rec.expiresAt && Date.parse(rec.expiresAt) < Date.now()) return null;
    const party = (data.parties || []).find((p) => p.id === rec.partyId);
    if (!party) return null;
    return { tokenRec: rec, party };
  }

  /** Handle public self-service Customer/Supplier portal API + external /api/v1/* API. */
  async function handlePublic(req, res, url, p, method) {
    // 1. Self-service Customer / Supplier Portal API
    if (p.startsWith('/api/portal/')) {
      const key = String(req.socket?.remoteAddress || 'anon');
      if (portalLimiter.blocked(key)) { send(res, 429, { error: 'طلبات كثيرة، حاول بعد دقيقة.' }); return true; }
      const rawToken = String(req.headers['x-portal-token'] || url.searchParams.get('t') || '').trim();
      const hit = resolvePortalToken(rawToken);
      if (!hit) { portalLimiter.record(key); send(res, 401, { error: 'رابط البوابة غير صالح أو منتهي الصلاحية.' }); return true; }
      const { party, tokenRec } = hit;
      tokenRec.lastUsedAt = new Date().toISOString();

      if (p === '/api/portal/summary' && method === 'GET') {
        const ledger = (data.ledgerEntries || [])
          .filter((e) => e.partyId === party.id)
          .slice(0, 60)
          .map((e) => ({ at: e.at, kind: e.kind, amount: e.amount, delta: e.delta, balanceAfter: e.balanceAfter, ref: e.ref, note: e.note }));
        const invoices = (data.sales || [])
          .filter((s) => s.partyId === party.id)
          .slice(-40)
          .reverse()
          .map((s) => {
            const eta = (data.etaQueue || []).find((q) => q.saleId === s.id);
            return {
              no: s.no, at: s.at, total: s.total, tax: s.tax || 0, method: s.method,
              refunded: Boolean(s.refunded), etaStatus: eta?.status || 'none', etaQrUrl: eta?.qrUrl || '',
              receiptUrl: s.receiptToken ? `/receipt?t=${encodeURIComponent(s.receiptToken)}` : '',
            };
          });
        const requests = (data.portalRequests || [])
          .filter((r) => r.partyId === party.id)
          .slice(0, 20);
        send(res, 200, {
          businessName: data.settings?.businessName || 'دكان ERP',
          currency: data.settings?.currency || 'جنيه',
          party: {
            code: party.code, name: party.name, type: party.type,
            balance: round2(party.balance || 0),
            creditLimit: round2(party.creditLimit || 0),
            points: Math.floor(Number(party.points) || 0),
          },
          ledger,
          invoices,
          requests,
        });
        return true;
      }

      if (p === '/api/portal/request' && method === 'POST') {
        const b = await readJson(req);
        const kind = ['quote', 'payment_notice', 'support', 'reorder'].includes(b.kind) ? b.kind : 'support';
        const message = clean(b.message, 800);
        if (!message) { send(res, 400, { error: 'اكتب تفاصيل الطلب أو إشعار السداد.' }); return true; }
        const rec = {
          id: crypto.randomUUID(),
          partyId: party.id,
          partyName: party.name,
          partyType: party.type,
          kind,
          amount: b.amount ? round2(Math.max(0, Number(b.amount) || 0)) : 0,
          message,
          status: 'open',
          createdAt: new Date().toISOString(),
        };
        data.portalRequests.unshift(rec);
        if (data.portalRequests.length > 500) data.portalRequests.length = 500;
        save();
        send(res, 201, { ok: true, request: rec });
        return true;
      }
      send(res, 404, { error: 'مسار البوابة غير موجود.' });
      return true;
    }

    // 2. External Scoped REST API (/api/v1/*)
    if (p.startsWith('/api/v1/')) {
      const keyRec = authenticateApiKey(req);
      if (!keyRec) { send(res, 401, { error: 'مفتاح API غير صالح أو منتهي الصلاحية.' }); return true; }
      if (apiLimiter.blocked(keyRec.id)) { send(res, 429, { error: 'تم تجاوز حد الطلبات (120/دقيقة).' }); return true; }
      apiLimiter.record(keyRec.id);
      keyRec.lastUsedAt = new Date().toISOString();
      keyRec.requestCount = (Number(keyRec.requestCount) || 0) + 1;
      const has = (scope) => Array.isArray(keyRec.scopes) && keyRec.scopes.includes(scope);

      if (p === '/api/v1/products' && method === 'GET') {
        if (!has('products:read')) { send(res, 403, { error: 'Missing scope: products:read' }); return true; }
        const rows = (data.products || []).filter((x) => x.active !== false).map((x) => ({
          id: x.id, sku: x.sku, barcode: x.barcode, name: x.name, category: x.category, unit: x.unit,
          price: x.price, stock: x.stock, minStock: x.minStock, etaCode: x.etaCode || '',
        }));
        send(res, 200, { count: rows.length, products: rows });
        return true;
      }
      if (p === '/api/v1/sales' && method === 'GET') {
        if (!has('sales:read')) { send(res, 403, { error: 'Missing scope: sales:read' }); return true; }
        const from = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('from') || '') ? url.searchParams.get('from') : '';
        const to = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('to') || '') ? url.searchParams.get('to') : '';
        const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 50));
        const rows = (data.sales || [])
          .filter((s) => (!from || dayOf(s.at) >= from) && (!to || dayOf(s.at) <= to))
          .slice(-limit).reverse()
          .map((s) => ({
            id: s.id, no: s.no, at: s.at, customer: s.customer || '', method: s.method,
            subtotal: s.subtotal, discount: s.discount, tax: s.tax, total: s.total,
            refunded: Boolean(s.refunded), warehouseId: s.warehouseId || null,
          }));
        send(res, 200, { count: rows.length, sales: rows });
        return true;
      }
      if (p === '/api/v1/reports/summary' && method === 'GET') {
        if (!has('reports:read')) { send(res, 403, { error: 'Missing scope: reports:read' }); return true; }
        const todayStr = dayOf(new Date().toISOString());
        const from = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('from') || '') ? url.searchParams.get('from') : todayStr;
        const to = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('to') || '') ? url.searchParams.get('to') : todayStr;
        send(res, 200, report(from, to));
        return true;
      }
      if (p === '/api/v1/eta/status' && method === 'GET') {
        if (!has('eta:read')) { send(res, 403, { error: 'Missing scope: eta:read' }); return true; }
        const counts = { queued: 0, submitted: 0, valid: 0, invalid: 0, error: 0 };
        for (const q of data.etaQueue || []) if (q.status in counts) counts[q.status] += 1;
        send(res, 200, { counts, lastSubmissionAt: data.etaMeta?.lastSubmissionAt || null });
        return true;
      }
      if (p === '/api/v1/orders' && method === 'POST') {
        if (!has('orders:write')) { send(res, 403, { error: 'Missing scope: orders:write' }); return true; }
        const b = await readJson(req);
        if (!Array.isArray(b.items) || !b.items.length) { send(res, 400, { error: 'items[] is required' }); return true; }
        const order = {
          id: crypto.randomUUID(),
          externalId: clean(b.externalId || '', 80),
          customerName: clean(b.customerName || 'عميل API', 100),
          customerPhone: clean(b.customerPhone || '', 40),
          items: b.items.slice(0, 100).map((it) => ({
            sku: clean(it.sku || '', 60),
            name: clean(it.name || '', 120),
            qty: Math.max(0.001, Number(it.qty) || 1),
          })),
          note: clean(b.note || '', 300),
          status: 'new',
          source: `api:${keyRec.name}`,
          createdAt: new Date().toISOString(),
        };
        data.portalRequests.unshift({ ...order, kind: 'api_order', partyName: order.customerName, message: `${order.items.length} صنف` });
        dispatchEvent('order.created', order);
        save();
        send(res, 201, { ok: true, order });
        return true;
      }
      send(res, 404, { error: 'API v1 route not found' });
      return true;
    }

    return false;
  }

  /** Handle owner-authenticated enterprise management routes. */
  async function handleAuthed(req, res, url, p, method, who) {
    ensureEnterpriseState(data);
    const owner = who === 'owner';
    const ownerOnly = () => send(res, 403, { error: 'هذه الميزة متاحة للمالك فقط.' });

    // Audit chain verification
    if (p === '/api/audit-logs/verify' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, verifyAuditChain(data));
    }

    // Encrypted backup export / restore
    if (p === '/api/backups/encrypted' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const pass = String(b.passphrase || '');
      if (pass.length < 8) return send(res, 400, { error: 'أدخل كلمة مرور تشفير من 8 أحرف على الأقل.' });
      flush();
      const plainBuf = Buffer.from(JSON.stringify(data), 'utf8');
      const encrypted = encryptBackupPayload(plainBuf, pass);
      writeBackup?.('before-encrypted-export');
      recordAudit(data, { action: 'backup.encrypted_export', entity: 'backup', entityId: 'encrypted', actor: req.actor || 'owner', after: { bytes: encrypted.length } });
      save();
      return send(res, 200, encrypted, {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="dukkan-encrypted-${dayOf(new Date().toISOString())}.json"`,
      });
    }
    if (p === '/api/backups/encrypted/verify' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      try {
        const raw = decryptBackupPayload(b.envelope, String(b.passphrase || ''));
        const parsed = JSON.parse(raw.toString('utf8'));
        return send(res, 200, {
          ok: true,
          products: Array.isArray(parsed.products) ? parsed.products.length : 0,
          sales: Array.isArray(parsed.sales) ? parsed.sales.length : 0,
          businessName: parsed.settings?.businessName || '',
        });
      } catch (e) {
        return send(res, 400, { ok: false, error: e.message || 'تعذر فك تشفير الملف — تحقق من كلمة المرور أو سلامة الملف.' });
      }
    }

    // Customer & Supplier portal token management
    if (p === '/api/enterprise/portal/tokens' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, {
        tokens: data.portalTokens.map((t) => {
          const party = (data.parties || []).find((x) => x.id === t.partyId);
          return {
            id: t.id, partyId: t.partyId, partyName: party?.name || '—', partyType: party?.type || 'customer',
            hint: t.hint, active: t.active !== false, expiresAt: t.expiresAt, lastUsedAt: t.lastUsedAt || null, createdAt: t.createdAt,
          };
        }),
        requests: data.portalRequests.slice(0, 60),
      });
    }
    if (p === '/api/enterprise/portal/tokens' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const party = (data.parties || []).find((x) => x.id === b.partyId);
      if (!party) return send(res, 400, { error: 'اختر عميلًا أو موردًا صحيحًا.' });
      const rawToken = `dkp_${crypto.randomBytes(20).toString('base64url')}`;
      const days = Math.min(365, Math.max(1, Number(b.validDays) || 90));
      const rec = {
        id: crypto.randomUUID(),
        partyId: party.id,
        tokenHash: sha256(rawToken),
        hint: rawToken.slice(0, 9) + '…',
        active: true,
        expiresAt: new Date(Date.now() + days * 86400000).toISOString(),
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
      };
      data.portalTokens.unshift(rec);
      recordAudit(data, { action: 'portal.token.create', entity: 'party', entityId: party.id, actor: req.actor || 'owner', after: { partyName: party.name, expiresAt: rec.expiresAt } });
      save();
      return send(res, 201, { ok: true, id: rec.id, token: rawToken, portalUrl: `/portal?t=${encodeURIComponent(rawToken)}`, expiresAt: rec.expiresAt });
    }
    let m;
    if ((m = p.match(/^\/api\/enterprise\/portal\/tokens\/([\w-]+)$/)) && method === 'DELETE') {
      if (!owner) return ownerOnly();
      const rec = data.portalTokens.find((t) => t.id === m[1]);
      if (!rec) return send(res, 404, { error: 'الرابط غير موجود.' });
      rec.active = false;
      recordAudit(data, { action: 'portal.token.revoke', entity: 'party', entityId: rec.partyId, actor: req.actor || 'owner' });
      save();
      return send(res, 200, { ok: true });
    }

    // External API Keys management
    if (p === '/api/enterprise/api-keys' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, {
        scopes: API_SCOPES,
        keys: data.apiKeys.map((k) => ({
          id: k.id, name: k.name, prefix: k.prefix, scopes: k.scopes, active: k.active !== false,
          requestCount: k.requestCount || 0, lastUsedAt: k.lastUsedAt || null, expiresAt: k.expiresAt || null, createdAt: k.createdAt,
        })),
      });
    }
    if (p === '/api/enterprise/api-keys' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const name = clean(b.name, 80);
      if (!name) return send(res, 400, { error: 'اسم مفتاح الربط مطلوب.' });
      const scopes = (Array.isArray(b.scopes) ? b.scopes : ['products:read']).filter((s) => s in API_SCOPES);
      if (!scopes.length) return send(res, 400, { error: 'اختر صلاحية واحدة على الأقل.' });
      const rawKey = `dk_api_${crypto.randomBytes(24).toString('base64url')}`;
      const expiresAt = b.validDays ? new Date(Date.now() + Math.max(1, Number(b.validDays)) * 86400000).toISOString() : null;
      const rec = {
        id: crypto.randomUUID(), name, prefix: rawKey.slice(0, 12) + '…',
        keyHash: sha256(rawKey), scopes, active: true,
        requestCount: 0, lastUsedAt: null, expiresAt, createdAt: new Date().toISOString(),
      };
      data.apiKeys.unshift(rec);
      recordAudit(data, { action: 'api_key.create', entity: 'apiKey', entityId: rec.id, actor: req.actor || 'owner', after: { name, scopes } });
      save();
      return send(res, 201, { ok: true, id: rec.id, key: rawKey, prefix: rec.prefix, scopes, expiresAt });
    }
    if ((m = p.match(/^\/api\/enterprise\/api-keys\/([\w-]+)$/)) && method === 'DELETE') {
      if (!owner) return ownerOnly();
      const rec = data.apiKeys.find((k) => k.id === m[1]);
      if (!rec) return send(res, 404, { error: 'المفتاح غير موجود.' });
      rec.active = false;
      recordAudit(data, { action: 'api_key.revoke', entity: 'apiKey', entityId: rec.id, actor: req.actor || 'owner', after: { name: rec.name } });
      save();
      return send(res, 200, { ok: true });
    }

    // Signed Webhooks management
    if (p === '/api/enterprise/webhooks' && method === 'GET') {
      if (!owner) return ownerOnly();
      return send(res, 200, {
        events: WEBHOOK_EVENTS,
        webhooks: data.webhooks.map((h) => ({
          id: h.id, name: h.name, url: h.url, events: h.events, active: h.active !== false,
          lastDeliveryAt: h.lastDeliveryAt || null, lastStatus: h.lastStatus || null, createdAt: h.createdAt,
        })),
        deliveries: data.webhookDeliveries.slice(0, 60),
      });
    }
    if (p === '/api/enterprise/webhooks' && method === 'POST') {
      if (!owner) return ownerOnly();
      const b = await readJson(req);
      const name = clean(b.name, 80);
      const targetUrl = String(b.url || '').trim();
      if (!name || !targetUrl) return send(res, 400, { error: 'الاسم ورابط Webhook مطلوبان.' });
      let parsedUrl = null;
      try { parsedUrl = new URL(targetUrl); } catch { parsedUrl = null; }
      if (!isSafePublicUrl(targetUrl, { allowLocal: allowLocalHook }) || (!allowLocalHook && parsedUrl?.protocol !== 'https:')) {
        return send(res, 400, { error: 'رابط Webhook غير صالح أو يشير إلى عنوان داخلي محظور.' });
      }
      const events = (Array.isArray(b.events) ? b.events : ['sale.created']).filter((e) => e === '*' || WEBHOOK_EVENTS.includes(e));
      if (!events.length) return send(res, 400, { error: 'اختر حدثًا واحدًا على الأقل.' });
      const rawSecret = `whsec_${crypto.randomBytes(24).toString('base64url')}`;
      const rec = {
        id: crypto.randomUUID(), name, url: targetUrl, events,
        secretEnc: encryptSecret(rawSecret, data, env), active: true,
        lastDeliveryAt: null, lastStatus: null, createdAt: new Date().toISOString(),
      };
      data.webhooks.unshift(rec);
      recordAudit(data, { action: 'webhook.create', entity: 'webhook', entityId: rec.id, actor: req.actor || 'owner', after: { name, url: targetUrl, events } });
      save();
      return send(res, 201, { ok: true, id: rec.id, secret: rawSecret, name, url: targetUrl, events });
    }
    if ((m = p.match(/^\/api\/enterprise\/webhooks\/([\w-]+)\/test$/)) && method === 'POST') {
      if (!owner) return ownerOnly();
      const hook = data.webhooks.find((h) => h.id === m[1]);
      if (!hook) return send(res, 404, { error: 'Webhook غير موجود.' });
      const rec = await deliverWebhook(hook, 'test.ping', { message: 'رسالة اختبار موقعة من دكان ERP' });
      return send(res, 200, { ok: rec.status === 'delivered', delivery: rec });
    }
    if ((m = p.match(/^\/api\/enterprise\/webhooks\/([\w-]+)$/)) && method === 'DELETE') {
      if (!owner) return ownerOnly();
      const idx = data.webhooks.findIndex((h) => h.id === m[1]);
      if (idx < 0) return send(res, 404, { error: 'Webhook غير موجود.' });
      data.webhooks.splice(idx, 1);
      recordAudit(data, { action: 'webhook.delete', entity: 'webhook', entityId: m[1], actor: req.actor || 'owner' });
      save();
      return send(res, 200, { ok: true });
    }

    return false;
  }

  return { handlePublic, handleAuthed, dispatchEvent, signWebhookBody };
}
