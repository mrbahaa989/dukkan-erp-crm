// Egypt Tax Authority (ETA) environment/vault config, official canonicalization,
// CAdES-BES signer bridge (USB Token PKCS#11 / Cloud HSM / local PEM), OAuth2 & POS auth
// with token caching, batch submission, polling, and connection self-test.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { isSafePublicUrl } from './net-safety.js';
import { decryptSecret, maskSecret } from './secrets-vault.js';

const PREPROD_ID_URL = 'https://id.preprod.eta.gov.eg';
const PREPROD_API_URL = 'https://api.preprod.invoicing.eta.gov.eg';
const PROD_ID_URL = 'https://id.eta.gov.eg';
const PROD_API_URL = 'https://api.invoicing.eta.gov.eg';

const ALLOWED_ETA_HOSTS = new Set([
  'id.preprod.eta.gov.eg',
  'id.preprod.invoicing.eta.gov.eg',
  'api.preprod.invoicing.eta.gov.eg',
  'id.eta.gov.eg',
  'id.invoicing.eta.gov.eg',
  'api.invoicing.eta.gov.eg',
]);

// In-memory token cache (keyed by fingerprint, never stores raw secrets as keys)
const tokenCache = new Map();

export function clearEtaTokenCache() {
  tokenCache.clear();
}

/**
 * Resolve effective ETA credentials combining encrypted per-store vault + server env.
 * @param {any} [data]
 * @param {NodeJS.ProcessEnv} [env]
 */
export function resolveEtaRuntime(data = null, env = process.env) {
  const vc = data?.etaConfig && typeof data.etaConfig === 'object' ? data.etaConfig : {};
  const mode =
    vc.environment === 'production'
      ? 'production'
      : vc.environment === 'sandbox'
        ? 'sandbox'
        : (() => {
            try {
              return new URL(String(env.ETA_BASE_URL || '')).hostname === 'api.invoicing.eta.gov.eg'
                ? 'production'
                : 'sandbox';
            } catch {
              return 'sandbox';
            }
          })();

  const defaultId = mode === 'production' ? PROD_ID_URL : PREPROD_ID_URL;
  const defaultApi = mode === 'production' ? PROD_API_URL : PREPROD_API_URL;
  const apiUrl = String(vc.apiUrl || env.ETA_BASE_URL || defaultApi)
    .trim()
    .replace(/\/+$/, '');
  const idUrl = String(vc.idUrl || env.ETA_ID_URL || defaultId)
    .trim()
    .replace(/\/+$/, '');

  const vaultClientId = data ? decryptSecret(vc.clientIdEnc, data, env) : '';
  const vaultClientSecret = data ? decryptSecret(vc.clientSecretEnc, data, env) : '';
  const vaultPosPreshared = data ? decryptSecret(vc.posPresharedKeyEnc, data, env) : '';
  const vaultSignerToken = data ? decryptSecret(vc.signerTokenEnc, data, env) : '';
  const vaultCloudHsmToken = data ? decryptSecret(vc.cloudHsmTokenEnc, data, env) : '';

  const clientId = String(vaultClientId || env.ETA_CLIENT_ID || '').trim();
  const clientSecret = String(vaultClientSecret || env.ETA_CLIENT_SECRET || '').trim();
  const posSerial = String(vc.posSerial || data?.settings?.etaDeviceSerial || env.ETA_POS_SERIAL || '').trim();
  const posOsVersion = String(vc.posOsVersion || env.ETA_POS_OS_VERSION || 'os').trim();
  const posModelFramework = String(vc.posModelFramework || env.ETA_POS_FRAMEWORK || '1').trim();
  const posPresharedKey = String(vaultPosPreshared || env.ETA_POS_PRESHARED_KEY || '').trim();

  const signerPref = String(vc.signerMode || 'auto').trim();
  const signerUrl = String(vc.signerUrl || env.ETA_SIGNER_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const signerToken = String(vaultSignerToken || env.ETA_SIGNER_TOKEN || '').trim();
  const cloudHsmUrl = String(vc.cloudHsmUrl || env.ETA_CLOUD_HSM_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const cloudHsmToken = String(vaultCloudHsmToken || env.ETA_CLOUD_HSM_TOKEN || '').trim();
  const sealCertPath = String(env.ETA_ESEAL_CERT_PATH || '').trim();
  const sealKeyPath = String(env.ETA_ESEAL_KEY_PATH || '').trim();

  let hostSafe = false;
  let idHostSafe = false;
  try {
    hostSafe = ALLOWED_ETA_HOSTS.has(new URL(apiUrl).hostname);
  } catch {
    hostSafe = false;
  }
  try {
    idHostSafe = ALLOWED_ETA_HOSTS.has(new URL(idUrl).hostname);
  } catch {
    idHostSafe = false;
  }

  let resolvedSignerMode = 'unsigned-sandbox';
  if (signerPref === 'manual-review') resolvedSignerMode = 'manual-review';
  else if (signerPref === 'cloud-hsm' && cloudHsmUrl) resolvedSignerMode = 'cloud-hsm';
  else if (signerPref === 'external-signer-http' && signerUrl) resolvedSignerMode = 'external-signer-http';
  else if (signerUrl) resolvedSignerMode = 'external-signer-http';
  else if (cloudHsmUrl) resolvedSignerMode = 'cloud-hsm';
  else if (sealCertPath && sealKeyPath) resolvedSignerMode = 'pem-eseal';
  else if (sealCertPath) resolvedSignerMode = 'external-eseal-cert-only';

  const signerLabels = {
    'external-signer-http': 'متصل بوكيل التوقيع المحلي (USB Token / PKCS#11 — CAdES-BES)',
    'cloud-hsm': 'متصل بالختم الإلكتروني السحابي (Cloud HSM)',
    'pem-eseal': 'شهادة ومفتاح e-Seal محلي (للاختبار ما لم تكن CAdES-BES)',
    'external-eseal-cert-only': 'مسار الشهادة موجود — يلزم ضبط مفتاح التوقيع أو رابط الوكيل',
    'manual-review': 'مراجعة يدوية بضغطة واحدة ثم إرسال تلقائي',
    'unsigned-sandbox': 'وضع الجاهزية والاختبار (بدون توقيع رقمي متصل بعد)',
  };

  return {
    apiUrl,
    idUrl,
    hostSafe,
    idHostSafe,
    environment: mode,
    clientId,
    clientSecret,
    posSerial,
    posOsVersion,
    posModelFramework,
    posPresharedKey,
    credentialsConfigured: Boolean(clientId && clientSecret && hostSafe && idHostSafe),
    posAuthConfigured: Boolean(posSerial && posPresharedKey && hostSafe && idHostSafe),
    autoSubmit: Boolean(vc.autoSubmit),
    defaultFormat: vc.defaultFormat === 'ereceipt' ? 'ereceipt' : 'einvoice',
    signerUrl,
    signerToken,
    cloudHsmUrl,
    cloudHsmToken,
    sealCertPath,
    sealKeyPath,
    signerPref,
    signer: {
      configured:
        resolvedSignerMode === 'external-signer-http' ||
        resolvedSignerMode === 'cloud-hsm' ||
        resolvedSignerMode === 'pem-eseal',
      mode: resolvedSignerMode,
      label: signerLabels[resolvedSignerMode] || signerLabels['unsigned-sandbox'],
    },
    masked: {
      clientId: maskSecret(clientId),
      clientSecret: maskSecret(clientSecret),
      posPresharedKey: maskSecret(posPresharedKey),
      signerToken: maskSecret(signerToken),
      cloudHsmToken: maskSecret(cloudHsmToken),
      source: vaultClientId ? 'vault' : env.ETA_CLIENT_ID ? 'env' : 'none',
    },
  };
}

/** Public-safe ETA environment status (never exposes raw secrets). */
export function getEtaEnvConfig(env = process.env, data = null) {
  const rt = resolveEtaRuntime(data, env);
  return {
    apiUrl: rt.apiUrl,
    idUrl: rt.idUrl,
    hostSafe: rt.hostSafe,
    idHostSafe: rt.idHostSafe,
    environment: rt.environment,
    credentialsConfigured: rt.credentialsConfigured,
    posAuthConfigured: rt.posAuthConfigured,
    hasClientId: Boolean(rt.clientId),
    hasClientSecret: Boolean(rt.clientSecret),
    hasPosPresharedKey: Boolean(rt.posPresharedKey),
    posSerial: rt.posSerial,
    posOsVersion: rt.posOsVersion,
    posModelFramework: rt.posModelFramework,
    autoSubmit: rt.autoSubmit,
    defaultFormat: rt.defaultFormat,
    signerUrl: rt.signerUrl,
    cloudHsmUrl: rt.cloudHsmUrl,
    signerPref: rt.signerPref,
    masked: rt.masked,
    signer: rt.signer,
  };
}

export function validateEtaSettings(settings = {}) {
  const checks = [
    { key: 'businessName', label: 'اسم المنشأة التجاري', ok: Boolean(String(settings.businessName || '').trim()) },
    {
      key: 'taxId',
      label: 'رقم التسجيل الضريبي (9 أرقام)',
      ok: /^\d{9}$/.test(String(settings.taxId || '').replace(/\D/g, '')),
    },
    {
      key: 'etaActivityCode',
      label: 'كود النشاط الضريبي (مثل 4711)',
      ok: /^\d{4,6}$/.test(String(settings.etaActivityCode || '').trim()),
    },
    { key: 'etaGovernate', label: 'المحافظة', ok: Boolean(String(settings.etaGovernate || '').trim()) },
    { key: 'etaCity', label: 'المدينة / الحي', ok: Boolean(String(settings.etaCity || '').trim()) },
    { key: 'address', label: 'عنوان الشارع', ok: Boolean(String(settings.address || '').trim()) },
    { key: 'etaBranchId', label: 'رقم الفرع (0 للرئيسي)', ok: String(settings.etaBranchId ?? '0').trim() !== '' },
  ];
  const missing = checks.filter((c) => !c.ok).map((c) => c.key);
  return { ready: missing.length === 0, checks, missing };
}

/**
 * Official ETA e-Invoicing / e-Receipt canonical serialization format:
 * Uppercase property names concatenated with quoted scalar values,
 * omitting null/undefined properties and wrapping array elements under parent key.
 */
export function canonicalizeEtaDocument(value) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return JSON.stringify(String(value));
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeEtaDocument(item)).join('');
  }
  let out = '';
  for (const key of Object.keys(value)) {
    const propVal = value[key];
    if (propVal === undefined || propVal === null) continue;
    const upperKey = `"${key.toUpperCase()}"`;
    if (Array.isArray(propVal)) {
      for (const elem of propVal) {
        out += upperKey + canonicalizeEtaDocument(elem);
      }
    } else if (typeof propVal === 'object') {
      out += upperKey + canonicalizeEtaDocument(propVal);
    } else {
      out += upperKey + JSON.stringify(String(propVal));
    }
  }
  return out;
}

/**
 * Deterministic SHA-256 hash using ETA's official canonical serialization.
 * For e-Receipt v1.2, header.uuid is cleared before computing the hash.
 */
export function computeEtaUuid(payload) {
  const clone =
    payload && typeof payload === 'object'
      ? {
          ...payload,
          ...(payload.header && typeof payload.header === 'object' ? { header: { ...payload.header, uuid: '' } } : {}),
        }
      : payload;
  const canonical = canonicalizeEtaDocument(clone);
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/** Official ETA verification portal URL for printing QR codes on receipts & invoices. */
export function buildEtaQrUrl({ uuid = '', dateTimeIssued = '', environment = 'sandbox', format = 'ereceipt' } = {}) {
  const cleanUuid = String(uuid || '').trim();
  if (!cleanUuid) return '';
  const base = environment === 'production' ? 'https://invoicing.eta.gov.eg' : 'https://preprod.invoicing.eta.gov.eg';
  if (format === 'ereceipt') {
    const dt = encodeURIComponent(String(dateTimeIssued || new Date().toISOString().replace(/\.\d+Z$/, 'Z')));
    return `${base}/receipts/search/${encodeURIComponent(cleanUuid)}/share/${dt}`;
  }
  return `${base}/documents/${encodeURIComponent(cleanUuid)}/share`;
}

/** Sign an ETA invoice/credit-note payload via USB Token agent, Cloud HSM, or local PEM. */
export async function signEtaDocument(doc, { env = process.env, data = null, fetchImpl = globalThis.fetch } = {}) {
  const rt = resolveEtaRuntime(data, env);
  const { signatures: _drop, ...unsignedBody } = doc || {};
  const canonicalString = canonicalizeEtaDocument(unsignedBody);
  const digestHex = crypto.createHash('sha256').update(canonicalString, 'utf8').digest('hex');

  if (rt.signer.mode === 'external-signer-http') {
    const baseSignerUrl = normalizeSignerBaseUrl(rt.signerUrl);
    if (!isSafePublicUrl(baseSignerUrl, { allowLocal: true })) {
      return { ok: false, error: 'رابط وكيل التوقيع المحلي غير مسموح به.' };
    }
    const headers = { 'content-type': 'application/json' };
    if (rt.signerToken) headers.authorization = `Bearer ${rt.signerToken}`;
    try {
      const res = await fetchImpl(`${baseSignerUrl}/sign`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ format: 'CAdES-BES', canonicalString, digestHex, document: unsignedBody }),
        signal: AbortSignal.timeout(15000),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.signature) {
        return { ok: false, error: json.error || `رفض وكيل التوقيع الطلب (HTTP ${res.status})` };
      }
      return {
        ok: true,
        mode: 'external-signer-http',
        digestHex,
        signedDocument: { ...unsignedBody, signatures: [{ signatureType: 'I', value: String(json.signature) }] },
      };
    } catch (e) {
      return { ok: false, error: `تعذر الاتصال بوكيل التوقيع المحلي (USB Token): ${e.message}` };
    }
  }

  if (rt.signer.mode === 'cloud-hsm') {
    const allowLocalHsm = env.ALLOW_LOCAL_WEBHOOK === '1' || env.ALLOW_LOCAL_WEBHOOK === 'true';
    const baseHsmUrl = normalizeSignerBaseUrl(rt.cloudHsmUrl);
    if (!isSafePublicUrl(baseHsmUrl, { allowLocal: allowLocalHsm })) {
      return { ok: false, error: 'رابط خدمة الختم الإلكتروني السحابي غير آمن أو غير مسموح به.' };
    }
    const headers = { 'content-type': 'application/json' };
    if (rt.cloudHsmToken) headers.authorization = `Bearer ${rt.cloudHsmToken}`;
    try {
      const res = await fetchImpl(`${baseHsmUrl}/sign`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ format: 'CAdES-BES', canonicalString, digestHex, document: unsignedBody }),
        signal: AbortSignal.timeout(20000),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.signature) {
        return { ok: false, error: json.error || `رفض خادم الختم السحابي التوقيع (HTTP ${res.status})` };
      }
      return {
        ok: true,
        mode: 'cloud-hsm',
        digestHex,
        signedDocument: { ...unsignedBody, signatures: [{ signatureType: 'I', value: String(json.signature) }] },
      };
    } catch (e) {
      return { ok: false, error: `تعذر الاتصال بخادم الختم الإلكتروني السحابي: ${e.message}` };
    }
  }

  if (rt.signer.mode === 'pem-eseal') {
    try {
      const keyPem = fs.readFileSync(rt.sealKeyPath, 'utf8');
      const sigValue = crypto.sign('sha256', Buffer.from(canonicalString, 'utf8'), keyPem).toString('base64');
      return {
        ok: true,
        mode: 'pem-eseal',
        digestHex,
        signedDocument: { ...unsignedBody, signatures: [{ signatureType: 'I', value: sigValue }] },
      };
    } catch (e) {
      return { ok: false, error: `تعذر قراءة مفتاح التوقيع e-Seal (PEM): ${e.message}` };
    }
  }

  return {
    ok: false,
    unsigned: true,
    digestHex,
    error: 'التوقيع الإلكتروني غير مفعّل بعد. اختر وكيل USB Token محلي أو خادم ختم سحابي (HSM) من إعدادات الضرائب.',
  };
}

/** Acquire & cache OAuth2 Bearer token from official ETA Identity server (client_credentials or POS auth). */
export async function requestEtaToken(
  envConfigOrRuntime,
  env = process.env,
  fetchImpl = globalThis.fetch,
  { format = 'einvoice', data = null, forceRefresh = false } = {}
) {
  const rt = envConfigOrRuntime && 'clientId' in envConfigOrRuntime ? envConfigOrRuntime : resolveEtaRuntime(data, env);

  const isPos = format === 'ereceipt' && rt.posAuthConfigured;
  if (!isPos && !rt.credentialsConfigured) {
    throw new Error('لم يتم ضبط بيانات الربط الرسمية (Client ID / Client Secret) بعد.');
  }
  if (!rt.idHostSafe) {
    throw new Error('رابط مصادقة مصلحة الضرائب غير مدرج في القائمة الرسمية المسموح بها.');
  }

  const cacheKey = crypto
    .createHash('sha256')
    .update(
      `${rt.idUrl}|${isPos ? 'pos:' + rt.posSerial : 'erp:' + rt.clientId}|${isPos ? rt.posPresharedKey : rt.clientSecret}`
    )
    .digest('hex');

  if (!forceRefresh) {
    const cached = tokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  }

  const headers = { 'content-type': 'application/x-www-form-urlencoded' };
  let body;
  if (isPos) {
    headers.posserial = rt.posSerial;
    headers.pososversion = rt.posOsVersion || 'os';
    headers.posmodelframework = rt.posModelFramework || '1';
    headers.presharedkey = rt.posPresharedKey;
    body = new URLSearchParams({ grant_type: 'client_credentials' });
  } else {
    body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: rt.clientId,
      client_secret: rt.clientSecret,
      scope: 'InvoicingAPI',
    });
  }

  const res = await fetchImpl(`${rt.idUrl}/connect/token`, {
    method: 'POST',
    headers,
    body: body.toString(),
    signal: AbortSignal.timeout(15000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    throw new Error(json.error_description || json.error || `تعذر الحصول على رمز دخول الضرائب (HTTP ${res.status})`);
  }
  const ttlSec = Math.max(60, Number(json.expires_in) || 3600);
  tokenCache.set(cacheKey, { token: json.access_token, expiresAt: Date.now() + ttlSec * 1000 });
  return json.access_token;
}

/** Submit validated documents to ETA Pre-Production/Production API. */
export async function submitEtaBatch({
  documents,
  format = 'einvoice',
  env = process.env,
  data = null,
  fetchImpl = globalThis.fetch,
}) {
  const rt = resolveEtaRuntime(data, env);
  const canAuth = format === 'ereceipt' ? rt.posAuthConfigured || rt.credentialsConfigured : rt.credentialsConfigured;
  if (!canAuth) {
    return {
      ok: false,
      status: 503,
      error:
        format === 'ereceipt'
          ? 'أدخل بيانات ربط جهاز POS (الرقم التسلسلي و Pre-shared Key) أو Client ID/Secret من إعدادات الضرائب أولًا.'
          : 'أدخل بيانات الربط الرسمية (Client ID و Client Secret) من إعدادات الضرائب أولًا.',
    };
  }
  if (!rt.hostSafe) {
    return { ok: false, status: 400, error: 'نطاق خادم الضرائب غير مدرج في القائمة الرسمية.' };
  }

  let outboundDocs = documents;
  if (
    format === 'einvoice' &&
    (rt.environment === 'production' || (rt.signer.configured && rt.signerPref !== 'manual-review'))
  ) {
    const signedList = [];
    for (const doc of documents) {
      if (Array.isArray(doc?.signatures) && doc.signatures.length > 0) {
        signedList.push(doc);
        continue;
      }
      const sigRes = await signEtaDocument(doc, { env, data, fetchImpl });
      if (!sigRes.ok) {
        return {
          ok: false,
          status: sigRes.unsigned ? 422 : 502,
          error:
            rt.environment === 'production'
              ? `إرسال الإنتاج محظور بدون توقيع إلكتروني معتمد (CAdES-BES): ${sigRes.error}`
              : sigRes.error,
        };
      }
      signedList.push(sigRes.signedDocument);
    }
    outboundDocs = signedList;
  }

  try {
    const token = await requestEtaToken(rt, env, fetchImpl, { format, data });
    const endpoint =
      format === 'ereceipt' ? `${rt.apiUrl}/api/v1/receiptsubmissions` : `${rt.apiUrl}/api/v1.0/documentsubmissions/`;
    const body = format === 'ereceipt' ? { receipts: outboundDocs } : { documents: outboundDocs };
    const headers = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    };
    if (format === 'ereceipt' && rt.posSerial) {
      headers.posserial = rt.posSerial;
      headers.pososversion = rt.posOsVersion || 'os';
    }
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const retryable = res.status >= 500 || res.status === 429;
      return {
        ok: false,
        retryable,
        status: res.status === 401 ? 502 : retryable ? 502 : 400,
        error: json.error?.message || json.message || `رفضت بوابة الضرائب الطلب (HTTP ${res.status})`,
        details: json,
      };
    }
    return {
      ok: true,
      status: 200,
      submissionId: json.submissionId || json.submissionUUID || '',
      accepted: json.acceptedDocuments || [],
      rejected: json.rejectedDocuments || [],
      signed: format === 'einvoice' && rt.signer.configured,
      raw: json,
    };
  } catch (err) {
    return { ok: false, retryable: true, status: 502, error: err.message || 'فشل الاتصال ببوابة مصلحة الضرائب' };
  }
}

/** Poll submission status for either e-Invoice v1.0 or e-Receipt v1.2. */
export async function pollEtaSubmission({
  submissionId,
  format = 'einvoice',
  env = process.env,
  data = null,
  fetchImpl = globalThis.fetch,
}) {
  const rt = resolveEtaRuntime(data, env);
  const canAuth = format === 'ereceipt' ? rt.posAuthConfigured || rt.credentialsConfigured : rt.credentialsConfigured;
  if (!canAuth) {
    return { ok: false, status: 503, error: 'اضبط بيانات ربط مصلحة الضرائب للاستعلام عن حالة الإرسال.' };
  }
  const cleanId = String(submissionId || '').trim();
  if (!/^[a-zA-Z0-9_-]{6,120}$/.test(cleanId)) {
    return { ok: false, status: 400, error: 'معرّف الإرسال غير صالح.' };
  }
  try {
    const token = await requestEtaToken(rt, env, fetchImpl, { format, data });
    const endpoint =
      format === 'ereceipt'
        ? `${rt.apiUrl}/api/v1/receiptsubmissions/${encodeURIComponent(cleanId)}/details`
        : `${rt.apiUrl}/api/v1.0/documentSubmissions/${encodeURIComponent(cleanId)}`;
    const res = await fetchImpl(endpoint, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, status: res.status === 404 ? 404 : 502, error: json.error?.message || `HTTP ${res.status}` };
    }
    const summary = json.documentSummary || json.receipts || [];
    return {
      ok: true,
      status: 200,
      overallStatus: json.overallStatus || json.status || 'Unknown',
      documentSummary: summary,
      raw: json,
    };
  } catch (e) {
    return { ok: false, status: 502, error: e.message || 'فشل الاستعلام من بوابة مصلحة الضرائب' };
  }
}

export function normalizeSignerBaseUrl(raw = '') {
  return String(raw || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/sign$/i, '');
}

/** Dedicated health & contract probe for the external USB Token / Cloud HSM signer bridge. */
export async function probeEtaSignerBridge({ env = process.env, data = null, fetchImpl = globalThis.fetch } = {}) {
  const rt = resolveEtaRuntime(data, env);
  const requirementNotice =
    'التوقيع الإلكتروني الفعلي بـ USB Token يحتاج إلى برنامج توقيع محلي خارجي (PKCS#11) أو خادم Cloud HSM منفصل — ' +
    'غير مدمج داخل المتصفح أو الخادم. يُنصح باختبار الوكيل على بيئة الضرائب التجريبية (Sandbox) قبل الاعتماد التجاري.';
  const contract = {
    healthEndpoint: 'GET {baseUrl}/health',
    signEndpoint: 'POST {baseUrl}/sign',
    payloadFormat: 'CAdES-BES',
    expectedResponse: '{ "signature": "<base64-cades-bes>" }',
  };
  if (rt.signer.mode !== 'external-signer-http' && rt.signer.mode !== 'cloud-hsm') {
    return {
      ok: false,
      mode: rt.signer.mode,
      configured: false,
      latencyMs: 0,
      contract,
      requirementNotice,
      message: 'اختر وضع USB Token محلي أو Cloud HSM ثم أدخل رابط الوكيل لحفظه واختباره.',
    };
  }
  const rawUrl = rt.signer.mode === 'cloud-hsm' ? rt.cloudHsmUrl : rt.signerUrl;
  const baseUrl = normalizeSignerBaseUrl(rawUrl);
  const allowLocal = rt.signer.mode === 'external-signer-http' || env.ALLOW_LOCAL_WEBHOOK === '1';
  if (!baseUrl || !isSafePublicUrl(baseUrl, { allowLocal })) {
    return {
      ok: false,
      mode: rt.signer.mode,
      configured: Boolean(baseUrl),
      latencyMs: 0,
      contract,
      requirementNotice,
      message: 'رابط وكيل التوقيع غير صالح أو غير مسموح به.',
    };
  }
  const started = Date.now();
  try {
    const headers = {};
    const tok = rt.signer.mode === 'cloud-hsm' ? rt.cloudHsmToken : rt.signerToken;
    if (tok) headers.authorization = `Bearer ${tok}`;
    const res = await fetchImpl(`${baseUrl}/health`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(5000),
    });
    const latencyMs = Date.now() - started;
    const body = await res.json().catch(() => ({}));
    return {
      ok: res.ok,
      mode: rt.signer.mode,
      baseUrl,
      status: res.status,
      latencyMs,
      details: body && typeof body === 'object' ? { status: body.status || (res.ok ? 'ok' : 'error') } : null,
      contract,
      requirementNotice,
      message: res.ok
        ? `وكيل التوقيع متصل وجاهز (${latencyMs}ms) — تأكد من تجربته على بيئة Sandbox قبل الإنتاج.`
        : `وكيل التوقيع استجاب برمز HTTP ${res.status}`,
    };
  } catch (e) {
    return {
      ok: false,
      mode: rt.signer.mode,
      baseUrl,
      latencyMs: Date.now() - started,
      contract,
      requirementNotice,
      message: `تعذر الاتصال بوكيل التوقيع الخارجي: ${e.message}`,
    };
  }
}

/** Verify OAuth2 / POS authentication and signer endpoint connectivity without submitting a document. */
export async function testEtaConnection({ env = process.env, data = null, fetchImpl = globalThis.fetch } = {}) {
  const rt = resolveEtaRuntime(data, env);
  const result = {
    environment: rt.environment,
    auth: { ok: false, mode: 'none', message: 'لم يتم إدخال بيانات الربط بعد.' },
    signer: { ok: false, mode: rt.signer.mode, message: rt.signer.label },
  };
  if (rt.credentialsConfigured || rt.posAuthConfigured) {
    try {
      const fmt = rt.posAuthConfigured && !rt.credentialsConfigured ? 'ereceipt' : 'einvoice';
      await requestEtaToken(rt, env, fetchImpl, { format: fmt, data, forceRefresh: true });
      result.auth = {
        ok: true,
        mode: fmt === 'ereceipt' && rt.posAuthConfigured ? 'pos-preshared' : 'oauth2-client-credentials',
        message: 'تم الاتصال بمصلحة الضرائب المصرية واستلام رمز دخول صالح ✓',
      };
    } catch (e) {
      result.auth = {
        ok: false,
        mode: rt.posAuthConfigured ? 'pos-preshared' : 'oauth2-client-credentials',
        message: e.message,
      };
    }
  }
  if (rt.signer.mode === 'external-signer-http' || rt.signer.mode === 'cloud-hsm') {
    const probed = await probeEtaSignerBridge({ env, data, fetchImpl });
    result.signer = {
      ok: probed.ok,
      mode: probed.mode,
      message: probed.message,
      latencyMs: probed.latencyMs,
    };
  } else if (rt.signer.mode === 'pem-eseal') {
    result.signer = {
      ok: fs.existsSync(rt.sealKeyPath),
      mode: 'pem-eseal',
      message: fs.existsSync(rt.sealKeyPath) ? 'ملف مفتاح e-Seal المحلي موجود' : 'ملف مفتاح e-Seal غير موجود',
    };
  }
  return {
    ok: result.auth.ok && (rt.signer.mode === 'manual-review' || rt.environment === 'sandbox' || result.signer.ok),
    ...result,
  };
}
