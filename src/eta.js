// Egypt Tax Authority (ETA) HTTP routes, encrypted per-store config, automatic background queue
// with exponential backoff retry, per-device previousUUID chains, status polling, and reconciliation.
import crypto from 'node:crypto';
import {
  getEtaEnvConfig,
  resolveEtaRuntime,
  validateEtaSettings,
  computeEtaUuid,
  canonicalizeEtaDocument,
  signEtaDocument,
  requestEtaToken,
  submitEtaBatch,
  pollEtaSubmission,
  testEtaConnection,
  probeEtaSignerBridge,
  buildEtaQrUrl,
  clearEtaTokenCache,
} from './eta-client.js';
import {
  buildEtaInvoice,
  buildEtaCreditNote,
  buildEtaDebitNote,
  buildEtaReceipt,
  validateEtaSale,
  ERECEIPT_NATIONAL_ID_THRESHOLD,
  EINVOICE_NATIONAL_ID_THRESHOLD,
} from './eta-builders.js';
import { encryptSecret } from './secrets-vault.js';
import { round2 } from './money.js';
import { sendMonitoringAlert } from './backups-helper.js';

export {
  getEtaEnvConfig,
  resolveEtaRuntime,
  validateEtaSettings,
  computeEtaUuid,
  canonicalizeEtaDocument,
  signEtaDocument,
  requestEtaToken,
  submitEtaBatch,
  pollEtaSubmission,
  testEtaConnection,
  buildEtaQrUrl,
  buildEtaInvoice,
  buildEtaCreditNote,
  buildEtaDebitNote,
  buildEtaReceipt,
  validateEtaSale,
  ERECEIPT_NATIONAL_ID_THRESHOLD,
  EINVOICE_NATIONAL_ID_THRESHOLD,
};

const RETRY_BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 6 * 60 * 60_000];
const MAX_RETRY_ATTEMPTS = 5;

export function ensureEtaState(data) {
  if (!Array.isArray(data.etaQueue)) data.etaQueue = [];
  if (!data.etaMeta || typeof data.etaMeta !== 'object') {
    data.etaMeta = { lastUuid: '', deviceChains: {}, lastSubmissionAt: null, mode: 'sandbox' };
  }
  if (!data.etaMeta.deviceChains || typeof data.etaMeta.deviceChains !== 'object') {
    data.etaMeta.deviceChains = {};
  }
  if (!data.etaConfig || typeof data.etaConfig !== 'object') {
    data.etaConfig = { environment: 'sandbox', autoSubmit: false, defaultFormat: 'einvoice', signerMode: 'auto' };
  }
}

function csvCell(v) {
  const s = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function createEtaHandlers({
  data,
  send,
  readJson,
  save,
  dayOf,
  recordAudit,
  env = process.env,
  fetchImpl = globalThis.fetch,
}) {
  ensureEtaState(data);

  const productsMap = () => new Map((data.products || []).map((p) => [p.id, p]));
  const partyOf = (sale) => (sale?.partyId ? (data.parties || []).find((p) => p.id === sale.partyId) || null : null);
  const getQueueMap = () => {
    ensureEtaState(data);
    const m = new Map();
    for (const q of data.etaQueue) {
      if (!m.has(q.saleId) || q.docKind === 'sale') m.set(q.saleId, q);
    }
    return m;
  };
  const deviceKey = (sale) => {
    const rt = resolveEtaRuntime(data, env);
    return String(sale?.deviceSerial || rt.posSerial || data.settings?.etaDeviceSerial || 'DUKKAN-POS-01').trim();
  };
  const getPrevUuid = (dev) => String(data.etaMeta.deviceChains[dev] || data.etaMeta.lastUuid || '');
  const setPrevUuid = (dev, uuid) => {
    data.etaMeta.deviceChains[dev] = uuid;
    data.etaMeta.lastUuid = uuid;
  };

  /** Enqueue a newly completed sale into the ETA queue (safe non-blocking hook). */
  function enqueueSale(sale, { format = null, auto = false, referenceOldUUID = '' } = {}) {
    ensureEtaState(data);
    const rt = resolveEtaRuntime(data, env);
    if (auto && !rt.autoSubmit) return null;
    const fmt = format || rt.defaultFormat || 'einvoice';
    const s = data.settings || {};
    const map = productsMap();
    const party = partyOf(sale);
    const check = validateEtaSale(sale, s, map, fmt, { party });
    if (!check.valid) {
      const item = {
        id: crypto.randomUUID(),
        saleId: sale.id,
        saleNo: sale.no,
        docKind: 'sale',
        format: fmt,
        status: 'invalid',
        uuid: '',
        previousUUID: '',
        referenceOldUUID: referenceOldUUID || '',
        deviceSerial: deviceKey(sale),
        submissionId: '',
        qrUrl: '',
        attempts: 0,
        nextRetryAt: null,
        lastError: check.issues
          .filter((i) => i.level === 'error')
          .map((i) => i.message)
          .join(' · '),
        payload: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const existing = data.etaQueue.find((q) => q.saleId === sale.id && q.docKind !== 'refund');
      if (existing) Object.assign(existing, item, { id: existing.id, createdAt: existing.createdAt });
      else data.etaQueue.unshift(item);
      return { ok: false, item, issues: check.issues };
    }

    const dev = deviceKey(sale);
    const prevUuid = fmt === 'ereceipt' ? getPrevUuid(dev) : '';
    /** @type {any} */
    const docPayload =
      fmt === 'ereceipt'
        ? buildEtaReceipt(sale, s, map, prevUuid, { party, deviceSerial: dev, referenceOldUUID })
        : buildEtaInvoice(sale, s, map, { party });
    const uuid = docPayload.header?.uuid || computeEtaUuid(docPayload);
    const qrUrl = buildEtaQrUrl({
      uuid,
      dateTimeIssued: docPayload.header?.dateTimeIssued || docPayload.dateTimeIssued,
      environment: rt.environment,
      format: fmt,
    });
    const nowIso = new Date().toISOString();
    const existing = data.etaQueue.find((q) => q.saleId === sale.id && q.docKind !== 'refund');
    const rec = {
      id: existing?.id || crypto.randomUUID(),
      saleId: sale.id,
      saleNo: sale.no,
      docKind: 'sale',
      format: fmt,
      status: 'queued',
      uuid,
      previousUUID: prevUuid,
      referenceOldUUID: referenceOldUUID || '',
      deviceSerial: dev,
      submissionId: '',
      qrUrl,
      attempts: 0,
      nextRetryAt: nowIso,
      lastError: '',
      payload: docPayload,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    if (existing) Object.assign(existing, rec);
    else data.etaQueue.unshift(rec);
    if (fmt === 'ereceipt') setPrevUuid(dev, uuid);
    if (data.etaQueue.length > 2000) data.etaQueue.length = 2000;
    return { ok: true, item: rec, uuid, qrUrl };
  }

  /** Enqueue a Credit Note ('C') or Return Receipt ('R') for a refunded sale. */
  function enqueueRefund(sale, { format = null } = {}) {
    ensureEtaState(data);
    const rt = resolveEtaRuntime(data, env);
    const orig = data.etaQueue.find((q) => q.saleId === sale.id && q.docKind !== 'refund');
    const fmt = format || orig?.format || rt.defaultFormat || 'einvoice';
    const s = data.settings || {};
    const map = productsMap();
    const party = partyOf(sale);
    const dev = deviceKey(sale);
    const refUuid = orig?.uuid || '';
    const prevUuid = fmt === 'ereceipt' ? getPrevUuid(dev) : '';
    /** @type {any} */
    const payload =
      fmt === 'ereceipt'
        ? buildEtaReceipt(sale, s, map, prevUuid, {
            party,
            deviceSerial: dev,
            receiptType: 'R',
            referenceUUID: refUuid,
          })
        : buildEtaCreditNote(sale, s, map, refUuid, { party });
    const uuid = payload.header?.uuid || computeEtaUuid(payload);
    const nowIso = new Date().toISOString();
    const rec = {
      id: crypto.randomUUID(),
      saleId: sale.id,
      saleNo: sale.no,
      docKind: 'refund',
      format: fmt,
      status: 'queued',
      uuid,
      previousUUID: prevUuid,
      referenceUUID: refUuid,
      deviceSerial: dev,
      submissionId: '',
      qrUrl: buildEtaQrUrl({
        uuid,
        dateTimeIssued: payload.header?.dateTimeIssued || payload.dateTimeIssued,
        environment: rt.environment,
        format: fmt,
      }),
      attempts: 0,
      nextRetryAt: nowIso,
      lastError: '',
      payload,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    data.etaQueue.unshift(rec);
    if (fmt === 'ereceipt') setPrevUuid(dev, uuid);
    if (data.etaQueue.length > 2000) data.etaQueue.length = 2000;
    return { ok: true, item: rec, uuid };
  }

  /** Process due queued documents (strict FIFO for e-Receipt chains, exponential backoff retry). */
  async function processQueue({ format = null, limit = 20, force = false } = {}) {
    ensureEtaState(data);
    const rt = resolveEtaRuntime(data, env);
    const nowMs = Date.now();
    const formats = format ? [format] : ['einvoice', 'ereceipt'];
    let submitted = 0;
    let failed = 0;
    const results = [];

    for (const fmt of formats) {
      const due = data.etaQueue
        .filter(
          (q) =>
            q.format === fmt &&
            q.payload &&
            (q.status === 'queued' || (force && q.status === 'error')) &&
            (force || !q.nextRetryAt || Date.parse(q.nextRetryAt) <= nowMs)
        )
        .sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0))
        .slice(0, limit);
      if (!due.length) continue;

      const res = await submitEtaBatch({ documents: due.map((q) => q.payload), format: fmt, env, data, fetchImpl });
      const nowIso = new Date().toISOString();
      if (!res.ok) {
        failed += due.length;
        for (const q of due) {
          q.attempts = Number(q.attempts || 0) + 1;
          q.lastError = res.error || 'فشل الإرسال';
          q.updatedAt = nowIso;
          if (res.retryable && q.attempts < MAX_RETRY_ATTEMPTS) {
            q.status = 'queued';
            q.nextRetryAt = new Date(
              nowMs + RETRY_BACKOFF_MS[Math.min(q.attempts - 1, RETRY_BACKOFF_MS.length - 1)]
            ).toISOString();
          } else {
            q.status = 'error';
            q.nextRetryAt = null;
          }
        }
        results.push({ format: fmt, ok: false, error: res.error, count: due.length });
        continue;
      }

      data.etaMeta.lastSubmissionAt = nowIso;
      const rejMap = new Map((res.rejected || []).map((r) => [String(r.internalId || r.uuid || ''), r]));
      const accSet = new Set((res.accepted || []).map((a) => String(a.internalId || a.uuid || '')));
      for (const q of due) {
        const key1 = String(q.payload?.internalID || q.payload?.header?.receiptNumber || '');
        const key2 = String(q.uuid || '');
        const rej = rejMap.get(key1) || rejMap.get(key2);
        if (rej) {
          q.status = 'invalid';
          q.lastError =
            rej.error?.message ||
            (Array.isArray(rej.error?.details)
              ? rej.error.details.map((d) => d.message).join(' · ')
              : 'مرفوض من بوابة الضرائب');
        } else {
          q.status = accSet.has(key1) || accSet.has(key2) ? 'submitted' : 'submitted';
          q.submissionId = res.submissionId || '';
          q.lastError = '';
          q.nextRetryAt = null;
          submitted += 1;
        }
        q.updatedAt = nowIso;
      }
      results.push({
        format: fmt,
        ok: true,
        submissionId: res.submissionId,
        submitted: due.length - rejMap.size,
        rejected: rejMap.size,
      });
    }

    if (submitted || failed || results.length) save();
    const alertUrl = String(env.MONITOR_ALERT_WEBHOOK_URL || '').trim();
    if (failed > 0 && alertUrl) {
      const terminalCount = data.etaQueue.filter((q) => q.status === 'error').length;
      if (terminalCount > 0) {
        sendMonitoringAlert({
          url: alertUrl,
          event: 'eta.queue_failed',
          payload: { failedBatch: failed, terminalErrors: terminalCount, environment: rt.environment },
          fetchImpl,
        }).catch(() => {});
      }
    }
    return { submitted, failed, environment: rt.environment, results };
  }

  /** Build reconciliation summary comparing Dukkan ledger sales/tax vs ETA statuses. */
  function buildReconciliation(from = '', to = '') {
    ensureEtaState(data);
    const sales = (data.sales || []).filter((sale) => {
      const d = dayOf(sale.at);
      if (from && d < from) return false;
      if (to && d > to) return false;
      return true;
    });
    const qMap = getQueueMap();
    const sum = {
      from: from || null,
      to: to || null,
      dukkanSalesCount: 0,
      dukkanSalesTotal: 0,
      dukkanTaxTotal: 0,
      dukkanRefundsTotal: 0,
      etaAcceptedCount: 0,
      etaAcceptedTotal: 0,
      etaSubmittedCount: 0,
      etaSubmittedTotal: 0,
      etaPendingCount: 0,
      etaPendingTotal: 0,
      etaRejectedCount: 0,
      etaRejectedTotal: 0,
      unsubmittedCount: 0,
      unsubmittedTotal: 0,
      differenceTotal: 0,
      rows: [],
    };
    for (const sale of sales) {
      const tot = round2(sale.total || 0);
      const tax = round2(sale.tax || 0);
      if (sale.refunded) sum.dukkanRefundsTotal = round2(sum.dukkanRefundsTotal + tot);
      else {
        sum.dukkanSalesCount += 1;
        sum.dukkanSalesTotal = round2(sum.dukkanSalesTotal + tot);
        sum.dukkanTaxTotal = round2(sum.dukkanTaxTotal + tax);
      }
      const q = qMap.get(sale.id);
      const st = q?.status || 'unsubmitted';
      if (!sale.refunded) {
        if (st === 'valid') {
          sum.etaAcceptedCount += 1;
          sum.etaAcceptedTotal = round2(sum.etaAcceptedTotal + tot);
        } else if (st === 'submitted') {
          sum.etaSubmittedCount += 1;
          sum.etaSubmittedTotal = round2(sum.etaSubmittedTotal + tot);
        } else if (st === 'queued') {
          sum.etaPendingCount += 1;
          sum.etaPendingTotal = round2(sum.etaPendingTotal + tot);
        } else if (st === 'invalid' || st === 'error') {
          sum.etaRejectedCount += 1;
          sum.etaRejectedTotal = round2(sum.etaRejectedTotal + tot);
        } else {
          sum.unsubmittedCount += 1;
          sum.unsubmittedTotal = round2(sum.unsubmittedTotal + tot);
        }
      }
      sum.rows.push({
        saleId: sale.id,
        no: sale.no,
        at: sale.at,
        customer: sale.customer || 'عميل نقدي',
        total: tot,
        tax,
        refunded: Boolean(sale.refunded),
        etaStatus: st,
        uuid: q?.uuid || '',
        submissionId: q?.submissionId || '',
        lastError: q?.lastError || '',
        qrUrl: q?.qrUrl || '',
      });
    }
    sum.differenceTotal = round2(sum.dukkanSalesTotal - (sum.etaAcceptedTotal + sum.etaSubmittedTotal));
    return sum;
  }

  let bgTimer = null;
  function startWorker() {
    if (bgTimer) return;
    bgTimer = setInterval(() => {
      const rt = resolveEtaRuntime(data, env);
      if (!rt.autoSubmit) return;
      if (!rt.credentialsConfigured && !rt.posAuthConfigured) return;
      processQueue({ limit: 15 }).catch(() => {});
    }, 60_000);
    bgTimer.unref?.();
  }
  function stopWorker() {
    if (bgTimer) {
      clearInterval(bgTimer);
      bgTimer = null;
    }
  }

  async function handleEta(req, res, url, p, method, who) {
    if (!p.startsWith('/api/eta/')) return false;
    if (who !== 'owner') return send(res, 403, { error: 'إدارة الفاتورة الإلكترونية متاحة للمالك فقط' });
    ensureEtaState(data);
    const s = data.settings || {};

    if (p === '/api/eta/config' && method === 'GET') {
      return send(res, 200, { config: getEtaEnvConfig(env, data), readiness: validateEtaSettings(s) });
    }
    if (p === '/api/eta/config' && method === 'PUT') {
      const b = await readJson(req);
      const vc = data.etaConfig;
      if (b.environment === 'production' || b.environment === 'sandbox') vc.environment = b.environment;
      if (typeof b.autoSubmit === 'boolean') vc.autoSubmit = b.autoSubmit;
      if (b.defaultFormat === 'ereceipt' || b.defaultFormat === 'einvoice') vc.defaultFormat = b.defaultFormat;
      if (['auto', 'external-signer-http', 'cloud-hsm', 'manual-review'].includes(b.signerMode))
        vc.signerMode = b.signerMode;
      if (typeof b.posSerial === 'string') vc.posSerial = b.posSerial.trim().slice(0, 80);
      if (typeof b.posOsVersion === 'string') vc.posOsVersion = b.posOsVersion.trim().slice(0, 40);
      if (typeof b.posModelFramework === 'string') vc.posModelFramework = b.posModelFramework.trim().slice(0, 20);
      if (typeof b.signerUrl === 'string') vc.signerUrl = b.signerUrl.trim().slice(0, 300);
      if (typeof b.cloudHsmUrl === 'string') vc.cloudHsmUrl = b.cloudHsmUrl.trim().slice(0, 300);
      // Encrypt sensitive credentials at rest; blank preserves existing value, clear* removes it
      const secretMap = [
        ['clientId', 'clientIdEnc', 'clearClientId'],
        ['clientSecret', 'clientSecretEnc', 'clearClientSecret'],
        ['posPresharedKey', 'posPresharedKeyEnc', 'clearPosPresharedKey'],
        ['signerToken', 'signerTokenEnc', 'clearSignerToken'],
        ['cloudHsmToken', 'cloudHsmTokenEnc', 'clearCloudHsmToken'],
      ];
      for (const [plainKey, encKey, clearKey] of secretMap) {
        if (b[clearKey] === true) vc[encKey] = '';
        else if (typeof b[plainKey] === 'string' && b[plainKey].trim()) {
          vc[encKey] = encryptSecret(b[plainKey].trim(), data, env);
        }
      }
      clearEtaTokenCache();
      recordAudit(data, {
        action: 'eta.config.update',
        entity: 'eta',
        entityId: vc.environment,
        actor: req.actor || 'owner',
        after: {
          environment: vc.environment,
          autoSubmit: vc.autoSubmit,
          defaultFormat: vc.defaultFormat,
          signerMode: vc.signerMode,
        },
      });
      save();
      return send(res, 200, { ok: true, config: getEtaEnvConfig(env, data) });
    }
    if (p === '/api/eta/test-connection' && method === 'POST') {
      const tested = await testEtaConnection({ env, data, fetchImpl });
      return send(res, 200, tested);
    }
    if (p === '/api/eta/test-signer' && method === 'POST') {
      const probed = await probeEtaSignerBridge({ env, data, fetchImpl });
      return send(res, 200, probed);
    }

    if (p === '/api/eta/status' && method === 'GET') {
      const readiness = validateEtaSettings(s);
      const envCfg = getEtaEnvConfig(env, data);
      const counts = {
        totalSales: (data.sales || []).filter((x) => !x.refunded).length,
        draft: 0,
        validated: 0,
        queued: 0,
        submitted: 0,
        valid: 0,
        invalid: 0,
        error: 0,
      };
      for (const q of data.etaQueue) {
        if (q.status in counts) counts[q.status] += 1;
      }
      const missingProductCodes = (data.products || []).filter(
        (x) => x.active !== false && !x.etaCode && !/^\d{8,14}$/.test(String(x.barcode || ''))
      ).length;
      return send(res, 200, {
        readiness,
        env: envCfg,
        counts,
        missingProductCodes,
        lastUuid: data.etaMeta.lastUuid || '',
        deviceChains: data.etaMeta.deviceChains || {},
        lastSubmissionAt: data.etaMeta.lastSubmissionAt || null,
      });
    }

    if (p === '/api/eta/documents' && method === 'GET') {
      const qMap = getQueueMap();
      const map = productsMap();
      const format = url.searchParams.get('format') === 'ereceipt' ? 'ereceipt' : 'einvoice';
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 40));
      const docs = [...(data.sales || [])]
        .sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0))
        .slice(0, limit)
        .map((sale) => {
          const queued = qMap.get(sale.id);
          const check = validateEtaSale(sale, s, map, format, { party: partyOf(sale), allowRefundAsReturn: false });
          return {
            saleId: sale.id,
            no: sale.no,
            at: sale.at,
            customer: sale.customer || 'عميل نقدي',
            total: sale.total,
            tax: sale.tax || 0,
            method: sale.method,
            refunded: Boolean(sale.refunded),
            receiverType: check.receiverType || 'P',
            status: queued?.status || (check.valid ? 'draft' : 'invalid'),
            uuid: queued?.uuid || '',
            submissionId: queued?.submissionId || '',
            qrUrl: queued?.qrUrl || '',
            attempts: queued?.attempts || 0,
            lastError: queued?.lastError || '',
            valid: check.valid,
            errorsCount: check.issues.filter((i) => i.level === 'error').length,
            warningsCount: check.issues.filter((i) => i.level === 'warning').length,
          };
        });
      return send(res, 200, { format, documents: docs });
    }

    if (p === '/api/eta/validate' && method === 'POST') {
      const b = await readJson(req);
      const format = b.format === 'ereceipt' ? 'ereceipt' : 'einvoice';
      const sale = (data.sales || []).find((x) => x.id === b.saleId || x.no === Number(b.no));
      if (!sale) return send(res, 404, { error: 'الفاتورة غير موجودة' });
      const map = productsMap();
      const party = partyOf(sale);
      const check = validateEtaSale(sale, s, map, format, { party });
      const dev = deviceKey(sale);
      const payload =
        format === 'ereceipt'
          ? buildEtaReceipt(sale, s, map, getPrevUuid(dev), { party, deviceSerial: dev })
          : buildEtaInvoice(sale, s, map, { party });
      return send(res, 200, { ...check, saleNo: sale.no, preview: payload });
    }

    if (p === '/api/eta/queue' && method === 'POST') {
      const b = await readJson(req);
      const format = b.format === 'ereceipt' ? 'ereceipt' : 'einvoice';
      const ids = Array.isArray(b.saleIds) ? b.saleIds.map(String) : [];
      let queued = 0;
      const rejected = [];
      for (const id of ids) {
        const sale = (data.sales || []).find((x) => x.id === id);
        if (!sale) continue;
        const out = enqueueSale(sale, { format });
        if (out?.ok) queued += 1;
        else if (out)
          rejected.push({
            saleNo: sale.no,
            errors: (out.issues || []).filter((i) => i.level === 'error').map((i) => i.message),
          });
      }
      if (queued > 0) {
        recordAudit(data, {
          action: 'eta.queue',
          entity: 'eta',
          entityId: format,
          actor: req.actor || 'owner',
          after: { queued, format },
        });
        save();
      }
      return send(res, 200, { ok: true, queued, rejected, lastUuid: data.etaMeta.lastUuid });
    }

    let rsm;
    if ((rsm = p.match(/^\/api\/eta\/resubmit\/([\w-]+)$/)) && method === 'POST') {
      const sale = (data.sales || []).find((x) => x.id === rsm[1]);
      if (!sale) return send(res, 404, { error: 'الفاتورة غير موجودة' });
      const prev = data.etaQueue.find((q) => q.saleId === sale.id && q.docKind !== 'refund');
      const fmt = prev?.format || resolveEtaRuntime(data, env).defaultFormat || 'einvoice';
      const out = enqueueSale(sale, { format: fmt, referenceOldUUID: prev?.uuid || '' });
      if (!out?.ok)
        return send(res, 400, {
          ok: false,
          error: out?.item?.lastError || 'البيانات غير مكتملة بعد',
          issues: out?.issues || [],
        });
      recordAudit(data, {
        action: 'eta.resubmit',
        entity: 'eta',
        entityId: sale.id,
        actor: req.actor || 'owner',
        after: { uuid: out.uuid, referenceOldUUID: prev?.uuid || '' },
      });
      save();
      return send(res, 200, { ok: true, item: out.item });
    }

    if (p === '/api/eta/submit-sandbox' && method === 'POST') {
      const b = await readJson(req);
      const format = b.format === 'ereceipt' ? 'ereceipt' : 'einvoice';
      const pending = data.etaQueue
        .filter((q) => (q.status === 'queued' || (b.retryErrors && q.status === 'error')) && q.format === format)
        .slice(0, 20);
      if (!pending.length) {
        return send(res, 400, { error: 'لا توجد مستندات مجهزة في قائمة الإرسال لهذا النوع.' });
      }
      const envCfg = getEtaEnvConfig(env, data);
      const out = await processQueue({ format, limit: 20, force: Boolean(b.retryErrors) });
      const first = out.results[0] || {};
      if (!first.ok) {
        return send(res, 502, {
          ok: false,
          error: first.error || 'فشل الإرسال',
          environment: envCfg.environment,
          signer: envCfg.signer,
        });
      }
      recordAudit(data, {
        action: 'eta.submit',
        entity: 'eta',
        entityId: first.submissionId || format,
        actor: req.actor || 'owner',
        after: { count: first.submitted, format, env: envCfg.environment },
      });
      return send(res, 200, {
        ok: true,
        submitted: first.submitted,
        rejected: first.rejected || 0,
        submissionId: first.submissionId || '',
        environment: envCfg.environment,
      });
    }

    if (p === '/api/eta/process-queue' && method === 'POST') {
      const b = await readJson(req);
      const out = await processQueue({
        format: b.format || null,
        limit: Math.min(50, Number(b.limit) || 20),
        force: Boolean(b.force),
      });
      return send(res, 200, { ok: true, ...out });
    }

    if (p === '/api/eta/reconciliation' && method === 'GET') {
      const okDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
      const rec = buildReconciliation(okDate(url.searchParams.get('from')), okDate(url.searchParams.get('to')));
      if (url.searchParams.get('export') === 'csv') {
        const header = [
          'رقم الفاتورة',
          'التاريخ',
          'العميل',
          'الإجمالي',
          'الضريبة',
          'مرتجع',
          'حالة الضرائب',
          'UUID',
          'رقم الإرسال',
          'ملاحظات الخطأ',
        ];
        const lines = [header.map(csvCell).join(',')];
        for (const r of rec.rows) {
          lines.push(
            [
              r.no,
              r.at,
              r.customer,
              r.total,
              r.tax,
              r.refunded ? 'نعم' : 'لا',
              r.etaStatus,
              r.uuid,
              r.submissionId,
              r.lastError,
            ]
              .map(csvCell)
              .join(',')
          );
        }
        return send(res, 200, '\ufeff' + lines.join('\r\n'), {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': 'attachment; filename="eta-reconciliation.csv"',
        });
      }
      return send(res, 200, rec);
    }

    if (p === '/api/eta/export' && method === 'GET') {
      const okDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
      const from = okDate(url.searchParams.get('from'));
      const to = okDate(url.searchParams.get('to'));
      const format = url.searchParams.get('format') === 'ereceipt' ? 'ereceipt' : 'einvoice';
      const map = productsMap();
      const docs = [];
      const skipped = [];
      let prevUuid = '';
      for (const sale of data.sales || []) {
        const d = dayOf(sale.at);
        if ((from && d < from) || (to && d > to)) continue;
        if (sale.refunded) {
          skipped.push({ no: sale.no, reason: 'مرتجع' });
          continue;
        }
        const party = partyOf(sale);
        if (format === 'ereceipt') {
          const rec = buildEtaReceipt(sale, s, map, prevUuid, { party });
          prevUuid = rec.header.uuid;
          docs.push(rec);
        } else {
          docs.push(buildEtaInvoice(sale, s, map, { party }));
        }
      }
      const readiness = validateEtaSettings(s);
      const envCfg = getEtaEnvConfig(env, data);
      const filename = format === 'ereceipt' ? 'eta-receipts-v1.2.json' : 'eta-invoices.json';
      const payload = {
        format,
        version: format === 'ereceipt' ? '1.2' : '1.0',
        environment: envCfg.environment,
        signer: envCfg.signer.label,
        note: 'مستندات متوافقة مع بنية مصلحة الضرائب المصرية بحسابات دقيقة بالقرش.',
        missingSettings: readiness.missing,
        count: docs.length,
        skipped,
        documents: docs,
      };
      return send(res, 200, JSON.stringify(payload, null, 2), {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="${filename}"`,
      });
    }

    if (p === '/api/eta/readiness-report' && method === 'GET') {
      const readiness = validateEtaSettings(s);
      const envCfg = getEtaEnvConfig(env, data);
      const blockers = [];
      if (!readiness.ready) blockers.push(`بيانات ضريبية ناقصة في الإعدادات (${readiness.missing.join(', ')})`);
      if (!envCfg.credentialsConfigured && !envCfg.posAuthConfigured)
        blockers.push('مفاتيح الربط الرسمية غير مضبوطة (Client ID/Secret أو POS Pre-shared Key)');
      if (!envCfg.signer.configured && envCfg.signerPref !== 'manual-review')
        blockers.push('التوقيع الإلكتروني الفعلي غير متصل (وكيل USB Token أو خادم HSM سحابي)');
      if (envCfg.environment !== 'production')
        blockers.push('الخادم يعمل حاليًا على بيئة الاختبار (preprod) وليس الإنتاج');
      return send(res, 200, {
        environment: envCfg.environment,
        productionReady: blockers.length === 0,
        codeCapabilities: {
          einvoiceV10: true,
          ereceiptV12Chain: true,
          creditNoteC: true,
          debitNoteD: true,
          returnReceiptR: true,
          b2bReceiverAddress: true,
          nationalIdThresholds: true,
          canonicalSerializer: true,
          encryptedVaultConfig: true,
          autoSubmitQueue: true,
          signerBridgeUsbAndCloudHsm: true,
          productionUnsignedGate: true,
          submissionPolling: true,
          reconciliationReport: true,
        },
        externalBlockers: blockers,
        env: envCfg,
        readiness,
      });
    }

    const subMatch = p.match(/^\/api\/eta\/submission\/([a-zA-Z0-9_-]{6,120})$/);
    if (subMatch && method === 'GET') {
      const fmt = url.searchParams.get('format') === 'ereceipt' ? 'ereceipt' : 'einvoice';
      const polled = await pollEtaSubmission({ submissionId: subMatch[1], format: fmt, env, data, fetchImpl });
      if (polled.ok) {
        for (const q of data.etaQueue) {
          if (q.submissionId === subMatch[1]) {
            const ov = String(polled.overallStatus || '').toLowerCase();
            if (ov === 'valid' || ov === 'accepted') q.status = 'valid';
            else if (ov === 'invalid' || ov === 'rejected') q.status = 'invalid';
            q.updatedAt = new Date().toISOString();
          }
        }
        save();
      }
      return send(res, polled.status || (polled.ok ? 200 : 502), polled);
    }

    return send(res, 404, { error: 'مسار الفاتورة الإلكترونية غير موجود' });
  }

  handleEta.enqueueSale = enqueueSale;
  handleEta.enqueueRefund = enqueueRefund;
  handleEta.processQueue = processQueue;
  handleEta.startWorker = startWorker;
  handleEta.stopWorker = stopWorker;
  handleEta.buildReconciliation = buildReconciliation;
  return handleEta;
}
