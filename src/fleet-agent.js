// Lightweight background Fleet Agent inside each Dukkan customer instance.
// Sends periodic heartbeats + sanitized deduplicated errors to Dukkan HQ (when configured),
// enforces remote policy with a 7-day offline grace period, and exposes active broadcast notices.
import crypto from 'node:crypto';
import { isSafePublicUrl } from './net-safety.js';
import { round2 } from './money.js';

const DEFAULT_INTERVAL_MS = 3 * 60 * 1000; // 3 minutes
const DEFAULT_GRACE_DAYS = 7;

function verifySignedPolicy(signedPolicy, publicKeyPem) {
  if (!signedPolicy || !publicKeyPem) return null;
  try {
    const keyObj = crypto.createPublicKey(publicKeyPem.includes('BEGIN') ? publicKeyPem : publicKeyPem.replace(/\\n/g, '\n'));
    const ok = crypto.verify(
      null,
      Buffer.from(String(signedPolicy.payload || '')),
      keyObj,
      Buffer.from(String(signedPolicy.signature || ''), 'base64url'),
    );
    if (!ok) return null;
    return JSON.parse(Buffer.from(String(signedPolicy.payload), 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

export function createFleetAgent({
  data,
  store,
  env = process.env,
  fetchImpl = globalThis.fetch,
  version = '1.8.0',
  dayOf,
  today,
  save,
  allowLocal = false,
}) {
  const serverUrl = String(env.HQ_SERVER_URL || '').trim().replace(/\/+$/, '');
  const token = String(env.HQ_INSTANCE_TOKEN || '').trim();
  const publicKeyPem = String(env.HQ_PUBLIC_KEY_PEM || '').trim();
  const intervalMs = Math.max(15_000, Number(env.HQ_HEARTBEAT_INTERVAL_MS || DEFAULT_INTERVAL_MS));

  let hqUrlProtocol = '';
  try { hqUrlProtocol = new URL(serverUrl).protocol; } catch { hqUrlProtocol = ''; }
  const configured = Boolean(
    serverUrl && token && isSafePublicUrl(serverUrl, { allowLocal })
    && (hqUrlProtocol === 'https:' || (allowLocal && hqUrlProtocol === 'http:'))
  );
  const pendingErrors = new Map(); // fp -> { level, source, message, route, count }
  let pendingAcks = [];
  let latencySum = 0;
  let latencyCount = 0;
  let timer = null;
  let bootTimer = null;
  let running = false;

  data.meta ||= {};
  if (!data.meta.hqState || typeof data.meta.hqState !== 'object') {
    data.meta.hqState = {
      policy: null,
      broadcasts: [],
      lastSyncOkAt: null,
      lastError: '',
    };
  }

  function recordError({ level = 'error', source = 'server', message = '', route = '' } = {}) {
    const safeMsg = String(message || 'Unknown error').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').slice(0, 350);
    const safeRoute = String(route || '').split('?')[0].slice(0, 120);
    const fp = `${source}|${safeRoute}|${safeMsg.slice(0, 100)}`;
    const prev = pendingErrors.get(fp);
    if (prev) prev.count += 1;
    else if (pendingErrors.size < 40) pendingErrors.set(fp, { level, source, message: safeMsg, route: safeRoute, count: 1 });
  }

  function recordLatency(ms) {
    if (!Number.isFinite(ms) || ms < 0) return;
    latencySum += ms;
    latencyCount += 1;
    if (latencyCount > 5000) {
      latencySum = latencySum / latencyCount;
      latencyCount = 1;
    }
  }

  function buildMetrics() {
    const t = today();
    const monthPrefix = t.slice(0, 7);
    let salesTodayCount = 0;
    let salesTodayTotal = 0;
    let salesMonthCount = 0;
    let salesMonthTotal = 0;

    for (const s of data.sales || []) {
      if (s.refunded) continue;
      const d = dayOf(s.at);
      if (d === t) {
        salesTodayCount += 1;
        salesTodayTotal = round2(salesTodayTotal + (Number(s.total) || 0));
      }
      if (d.startsWith(monthPrefix)) {
        salesMonthCount += 1;
        salesMonthTotal = round2(salesMonthTotal + (Number(s.total) || 0));
      }
    }

    const activeProds = (data.products || []).filter((p) => p.active !== false);
    const lowStockCount = activeProds.filter((p) => p.minStock > 0 && p.stock <= p.minStock).length;
    const storeInfo = store?.info?.() || {};
    const avgLatencyMs = latencyCount ? Math.round((latencySum / latencyCount) * 10) / 10 : 0;
    latencySum = 0;
    latencyCount = 0;

    return {
      businessName: String(data.settings?.businessName || '').slice(0, 100),
      currency: String(data.settings?.currency || 'جنيه').slice(0, 16),
      salesTodayCount,
      salesTodayTotal,
      salesMonthCount,
      salesMonthTotal,
      productsCount: activeProds.length,
      lowStockCount,
      staffCount: (data.users || []).filter((u) => u.active !== false).length + (data.admin ? 1 : 0),
      activeSessions: (data.sessions || []).length,
      syncDevices: (data.syncDevices || []).filter((d) => d.status !== 'revoked').length,
      dbBytes: Number(storeInfo.bytes) || 0,
      storageKind: String(storeInfo.kind || ''),
      memoryMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10,
      uptimeSec: Math.floor(process.uptime()),
      avgLatencyMs,
    };
  }

  function effectiveAccess(now = Date.now()) {
    const st = data.meta.hqState || {};
    const pol = st.policy;
    if (!configured || !pol) return { mode: 'ok', reason: '', graceDaysLeft: null };

    const graceDays = Math.max(0, Number(pol.graceDays ?? DEFAULT_GRACE_DAYS));
    const lastOkMs = st.lastSyncOkAt ? Date.parse(st.lastSyncOkAt) : 0;
    const offlineMs = lastOkMs ? Math.max(0, now - lastOkMs) : 0;
    const graceMs = graceDays * 86400000;
    const graceDaysLeft = lastOkMs ? Math.max(0, Math.ceil((graceMs - offlineMs) / 86400000)) : graceDays;

    if (pol.status === 'killed' || pol.status === 'suspended' || pol.status === 'cancelled') {
      return { mode: 'suspended', reason: pol.suspendReason || 'تم إيقاف هذه النسخة من الإدارة.', graceDaysLeft };
    }
    if (pol.status === 'read_only') {
      return { mode: 'read_only', reason: pol.suspendReason || 'النسخة في وضع القراءة فقط حاليًا.', graceDaysLeft };
    }
    if (pol.expiresAt && Date.parse(pol.expiresAt) < now) {
      return { mode: 'read_only', reason: 'انتهت صلاحية الاشتراك — يرجى التجديد لإضافة فواتير جديدة.', graceDaysLeft };
    }
    if (lastOkMs && offlineMs > graceMs) {
      return { mode: 'grace_warning', reason: `تعذر التواصل مع خادم التراخيص منذ أكثر من ${graceDays} أيام.`, graceDaysLeft: 0 };
    }
    return { mode: 'ok', reason: '', graceDaysLeft };
  }

  async function sendHeartbeat() {
    if (!configured || running) return { ok: false, skipped: true };
    running = true;
    const errors = [...pendingErrors.values()];
    const acked = pendingAcks.splice(0, 30);
    try {
      const resp = await fetchImpl(`${serverUrl}/api/hq/heartbeat`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          appVersion: version,
          metrics: buildMetrics(),
          errors,
          ackedCommandIds: acked,
        }),
      });
      if (!resp.ok) {
        data.meta.hqState.lastError = `HTTP ${resp.status}`;
        return { ok: false, status: resp.status };
      }
      const out = await resp.json();
      pendingErrors.clear();

      let nextPolicy = out.policy || null;
      if (publicKeyPem) {
        const verified = verifySignedPolicy(out.signedPolicy, publicKeyPem);
        if (verified) nextPolicy = verified;
        else nextPolicy = data.meta.hqState.policy; // reject unsigned/tampered policy when public key is set
      }

      data.meta.hqState.policy = nextPolicy;
      data.meta.hqState.broadcasts = Array.isArray(out.broadcasts) ? out.broadcasts.slice(0, 10) : [];
      data.meta.hqState.lastSyncOkAt = out.serverTime || new Date().toISOString();
      data.meta.hqState.lastError = '';

      if (Array.isArray(out.commands)) {
        for (const cmd of out.commands) {
          if (cmd?.id) pendingAcks.push(cmd.id);
          if (cmd?.type === 'set_policy' && cmd.payload && !publicKeyPem) {
            data.meta.hqState.policy = { ...(data.meta.hqState.policy || {}), ...cmd.payload };
          } else if (cmd?.type === 'notice' && cmd.payload?.message) {
            const list = data.meta.hqState.broadcasts || [];
            list.unshift({
              id: cmd.id,
              title: String(cmd.payload.title || 'رسالة من الإدارة').slice(0, 120),
              message: String(cmd.payload.message).slice(0, 600),
              severity: ['info', 'warning', 'critical'].includes(cmd.payload.severity) ? cmd.payload.severity : 'info',
              createdAt: cmd.createdAt || new Date().toISOString(),
            });
            data.meta.hqState.broadcasts = list.slice(0, 10);
          }
        }
      }
      save?.();
      return { ok: true, commands: (out.commands || []).length };
    } catch (err) {
      data.meta.hqState.lastError = String(err?.message || 'network_error').slice(0, 160);
      return { ok: false, error: data.meta.hqState.lastError };
    } finally {
      running = false;
    }
  }

  function start() {
    if (!configured) return;
    bootTimer = setTimeout(() => { sendHeartbeat().catch(() => {}); }, 8_000);
    bootTimer.unref?.();
    timer = setInterval(() => { sendHeartbeat().catch(() => {}); }, intervalMs);
    timer.unref?.();
  }

  function stop() {
    clearTimeout(bootTimer);
    clearInterval(timer);
    bootTimer = null;
    timer = null;
  }

  function status() {
    const st = data.meta.hqState || {};
    return {
      configured,
      lastSyncOkAt: st.lastSyncOkAt || null,
      policy: st.policy ? {
        plan: st.policy.plan,
        status: st.policy.status,
        expiresAt: st.policy.expiresAt,
        graceDays: st.policy.graceDays,
        suspendReason: st.policy.suspendReason || '',
      } : null,
      access: effectiveAccess(),
      broadcasts: Array.isArray(st.broadcasts) ? st.broadcasts : [],
    };
  }

  return {
    configured,
    start,
    stop,
    sendHeartbeat,
    recordError,
    recordLatency,
    effectiveAccess,
    status,
  };
}
