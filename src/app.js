// Dukkan ERP server orchestrator: mounts auth, security headers, static assets,
// webhooks, ERP modules, sales/catalog routes, ETA readiness, and admin routes.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  hashPassword,
  createServerSession,
  verifyServerSession,
  revokeUserSessions,
  revokeAllSessions,
  pruneSessions,
  parseCookies,
  RateLimiter,
  BackoffLimiter,
} from './auth.js';
import { send, sendFile, readJson, trustProxyMode, cookie, VERSION } from './http.js';
import { barcodeSvg } from './code128.js';
import { upsertBatch } from './units-batches.js';
import { createBooks } from './books.js';
import { createCrm } from './crm.js';
import { createCrmGrowthRoutes } from './crm-growth-routes.js';
import { createNotify } from './notify.js';
import { createOrders } from './orders.js';
import { licenseState, ensureLicenseMeta } from './license.js';
import { createFleet } from './fleet.js';
import { resolve as resolvePerms, PERMS, ROLES, LEGACY_STAFF } from './permissions.js';
import { recordAudit } from './audit-shifts.js';
import { mountSalesPurchasesRoutes } from './erp-sales-purchases.js';
import { mountAccountingRoutes } from './erp-accounting.js';
import { mountInventoryRoutes } from './erp-inventory.js';
import { mountPartiesRoutes } from './erp-parties.js';
import { mountExecutiveRoutes } from './erp-executive.js';
import { mountRestaurantRoutes } from './restaurant.js';
import { ensureSyncState, backfillMissingSyncAccounting, verifySyncDeviceToken } from './sync-protocol.js';
import { createPgHandlers, isPgEnvReady } from './pg-routes.js';
import { createLogger, generateRequestId } from './logger.js';
import { createStore } from './store.js';
import { dayIn, systemTimeZone } from './day.js';
import { isSafePublicUrl } from './net-safety.js';
import { createCommerceHandlers, ensureCommerce, getRatingStats } from './commerce.js';
import { createLaunchHandlers } from './launch.js';
import { loadDemoProfile, syncDemoBooks } from './demo-data.js';
import { isGeminiConfigured } from './gemini.js';
import { createEtaHandlers, ensureEtaState } from './eta.js';
import { createSalesCatalogHandlers, parseCsv } from './routes-sales.js';
import { createAdminHandlers } from './routes-admin.js';
import { createPosEngine } from './pos-engine.js';
import { createOperationsHandlers } from './routes-operations.js';
import { round2, round3 } from './money.js';
import { createGrowthSuite, ensureGrowthState, DEFAULT_RECEIPT_TEMPLATE } from './growth-suite.js';
import { writeSnapshot, listSnapshots } from './backups-helper.js';
import { ensureFieldReps, getRepByActor } from './field-reps.js';
import { createRepsHandlers } from './routes-reps.js';
import { verifyRepDeviceToken } from './rep-security.js';
import { createCatalogIndex } from './catalog-index.js';
import { createCommandCenter, ensureCommandState } from './command-center.js';
import { createEnterpriseSuite, ensureEnterpriseState } from './enterprise-suite.js';
import { buildDeepHealth, formatPrometheusMetrics } from './system-telemetry.js';
import { defaultData, passwordProblem, clean, normDigits } from './app-bootstrap.js';
import { tryServePublicStatic, createPublicCatalogHandler } from './app-static.js';
import { createWebhookHandler } from './app-webhooks.js';
import { createAuthRoutesHandler } from './app-auth-routes.js';

export { parseCsv, defaultData, passwordProblem, normDigits };

/**
 * @param {{ dataDir?: string, setupToken?: string, env?: NodeJS.ProcessEnv, fetchImpl?: typeof globalThis.fetch }} [opts]
 */
export function createApp({
  dataDir,
  setupToken = process.env.SETUP_TOKEN || '',
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const logger = createLogger({ service: 'dukkan-erp' });
  const allowLocalWebhook = env.ALLOW_LOCAL_WEBHOOK === '1' || env.ALLOW_LOCAL_WEBHOOK === 'true';
  const isUrl = (u) => isSafePublicUrl(u, { allowLocal: allowLocalWebhook });
  const store = createStore(dataDir, { backend: env.DUKKAN_STORAGE });
  const def = defaultData();
  const loaded = store.load();
  const data = loaded ? { ...def, ...loaded, settings: { ...def.settings, ...loaded.settings } } : def;

  ensureSyncState(data);
  ensureEtaState(data);
  ensureGrowthState(data);
  ensureFieldReps(data);
  ensureCommandState(data);
  ensureEnterpriseState(data);
  ensureLicenseMeta(data, Date.now(), env);
  if (!Array.isArray(data.users)) data.users = [];
  if (!Array.isArray(data.whatsappMessages)) data.whatsappMessages = [];
  if (!Array.isArray(data.sessions)) data.sessions = [];

  if (data.settings.staffPin) {
    if (!data.meta.staffPinHash) data.meta.staffPinHash = hashPassword(String(data.settings.staffPin));
    data.settings.staffPin = '';
  }

  const catalogIndex = createCatalogIndex(data, { normDigits });
  let timer;
  const flush = (options = { exact: true }) => {
    clearTimeout(timer);
    timer = undefined;
    if (options?.catalog !== false) catalogIndex.bumpVersion();
    try {
      store.save(data, options);
    } catch (error) {
      save();
      throw error;
    }
  };
  const save = (opts) => {
    if (opts?.catalog === false) catalogIndex.bumpDataVersion();
    else catalogIndex.bumpVersion();
    timer ||= setTimeout(() => {
      try {
        flush({ exact: false });
      } catch (e) {
        console.error('[store] save failed, retrying', e.message);
      }
    }, 200);
  };
  flush();

  let books;
  const getBooks = () => books;
  const erpContext = { data, saveData: () => flush(), getBooks };
  const erpHandlers = [
    mountSalesPurchasesRoutes(null, erpContext),
    mountAccountingRoutes(null, erpContext),
    mountInventoryRoutes(null, erpContext),
    mountPartiesRoutes(null, erpContext),
    mountExecutiveRoutes(null, erpContext),
    mountRestaurantRoutes(null, erpContext),
  ];

  const tz = () => data.settings.timezone || systemTimeZone();
  const dayOf = (iso) => dayIn(tz(), iso);
  const today = () => dayOf(new Date().toISOString());

  const setupLimiter = new BackoffLimiter({
    freeAttempts: 5,
    baseDelayMs: 30_000,
    maxDelayMs: 15 * 60_000,
    resetAfterMs: 30 * 60_000,
  });
  const userLoginLimiter = new BackoffLimiter({
    freeAttempts: 10,
    baseDelayMs: 30_000,
    maxDelayMs: 15 * 60_000,
    resetAfterMs: 24 * 60 * 60_000,
  });
  const pairingLimiter = new BackoffLimiter({
    freeAttempts: 5,
    baseDelayMs: 60_000,
    maxDelayMs: 30 * 60_000,
    resetAfterMs: 30 * 60_000,
  });
  const ipUserLoginLimiter = new BackoffLimiter({
    freeAttempts: 10,
    baseDelayMs: 30_000,
    maxDelayMs: 15 * 60_000,
    resetAfterMs: 24 * 60 * 60_000,
  });
  const loginInFlight = new Map();
  const hookLimiter = new RateLimiter(30, 15 * 60_000);
  const trustProxy = trustProxyMode(env);
  const pairingGlobal = new RateLimiter(30, 10 * 60_000);

  const userById = (id) => data.users.find((u) => u.id === id && u.active !== false);
  const actorInfo = (uid) => {
    if (uid === 'owner') return { name: 'owner', label: 'المالك', perms: Object.keys(PERMS) };
    if (uid === 'staff') return { name: 'staff', label: LEGACY_STAFF.label, perms: LEGACY_STAFF.perms };
    const u = userById(uid);
    return u
      ? { name: u.name, label: ROLES[u.role]?.label || 'موظف', perms: u.perms || [], warehouseId: u.warehouseId || '' }
      : null;
  };
  const isSessionUserValid = (uid, rec) => {
    if (uid === 'owner') return Boolean(data.admin);
    if (uid === 'staff') return Boolean(data.meta.staffPinHash);
    const u = userById(uid);
    if (!u) return false;
    return !rec.role || rec.role === u.role;
  };
  const currentSession = (req) => {
    const token = parseCookies(req.headers.cookie).dukkan_session;
    const hit = verifyServerSession(data.sessions, token, { isValid: isSessionUserValid });
    if (hit && Date.now() - (Number(hit.session.lastSeenAt) || 0) > 5 * 60_000) {
      hit.session.lastSeenAt = Date.now();
      save({ catalog: false });
    }
    return hit;
  };
  const whoIs = (req) => currentSession(req)?.uid || null;
  const issueSession = (uid, req = null) =>
    createServerSession(data.sessions, uid, {
      ttlDays: uid === 'owner' ? 30 : 14,
      role: uid === 'owner' ? 'owner' : uid === 'staff' ? 'staff' : userById(uid)?.role || 'cashier',
      ua: req?.headers?.['user-agent'] || '',
    });
  const newSession = (req, uid) => {
    const token = issueSession(uid, req);
    flush();
    return cookie(req, 'dukkan_session', token, uid === 'owner' ? 30 * 86400 : 14 * 86400, '/', env);
  };

  const product = (id) => catalogIndex.getById(id) || data.products.find((p) => p.id === id);
  const byCode = (code) => catalogIndex.getByCode(code);
  const low = (p) => p.active !== false && p.minStock > 0 && p.stock <= p.minStock;

  function move(p, type, qty, { cost = p.cost, note = '', ref = '', by = '', warehouseId = '' } = {}) {
    p.stock = round3(p.stock + qty);
    data.moves.push({
      id: crypto.randomUUID(),
      productId: p.id,
      type,
      qty: round3(qty),
      cost: round2(cost),
      note: clean(note, 200),
      ref,
      by,
      at: new Date().toISOString(),
      ...(warehouseId ? { warehouseId } : {}),
    });
    if (data.moves.length > 200_000) data.moves.splice(0, 20_000);
  }

  const { totalsFor, loyalty, redeemFor, report } = createPosEngine({
    data,
    clean,
    normDigits,
    save,
    product,
    move,
    books: null,
    dayOf,
    today,
    tz,
  });

  const backupDirPath = () => path.join(dataDir, 'backups');
  const listBackups = () => listSnapshots(backupDirPath());
  const writeBackup = (kind) => writeSnapshot(backupDirPath(), data, kind);

  const autoBackup = () => {
    try {
      if (data.admin) {
        const last = fs.existsSync(backupDirPath())
          ? fs
              .readdirSync(backupDirPath())
              .filter((f) => f.startsWith('auto-'))
              .sort()
              .pop()
          : null;
        if (!last || Date.now() - fs.statSync(path.join(backupDirPath(), last)).mtimeMs > 864e5) {
          writeBackup('auto');
        }
      }
    } catch (e) {
      console.error('auto backup failed', e.message);
    }
  };
  const autoBackupBoot = setTimeout(autoBackup, 3000);
  autoBackupBoot.unref();
  const autoBackupTimer = setInterval(autoBackup, 6 * 3600e3);
  autoBackupTimer.unref();

  books = createBooks({
    data,
    product,
    move,
    clean,
    normDigits,
    recordAudit,
    upsertBatch,
    save,
    dayOf,
    today,
    send,
    readJson,
  });
  books.ensure();
  const backfillRes = backfillMissingSyncAccounting(data, { books });
  if (backfillRes.salesPosted || backfillRes.movesPosted || backfillRes.openingPosted) flush();

  const posEngine = createPosEngine({
    data,
    clean,
    normDigits,
    save,
    product,
    move,
    books,
    dayOf,
    today,
    tz,
    allowLocalWebhook,
  });
  const sellWithBooks = posEngine.sell;
  const crm = createCrm({ data, clean, normDigits, recordAudit, save, send, readJson, product, today });
  crm.ensure();
  const handleCrmGrowth = createCrmGrowthRoutes({ data, save });
  const notify = createNotify({ data, save, books, fetchImpl, env });
  const orders = createOrders({
    data,
    save,
    clean,
    recordAudit,
    send,
    readJson,
    product,
    sell: sellWithBooks,
    books,
    notify,
    totalsFor,
  });
  orders.ensure();
  ensureCommerce(data);
  const commerce = createCommerceHandlers({
    data,
    clean,
    normDigits,
    send,
    readJson,
    save,
    flush,
    move,
    product,
    recordAudit,
    books,
    trustProxy,
    env,
    fetchImpl,
  });
  const launch = createLaunchHandlers({
    data,
    dataDir,
    env,
    clean,
    send,
    readJson,
    save,
    recordAudit,
    listBackups: () =>
      fs.existsSync(backupDirPath()) ? fs.readdirSync(backupDirPath()).filter((f) => f.endsWith('.json')) : [],
  });
  const handleEta = createEtaHandlers({ data, send, readJson, save, dayOf, recordAudit, env, fetchImpl });
  const handlePg = createPgHandlers({ data, send, env });
  const handleOperations = createOperationsHandlers({ data, clean, normDigits, save, books, notify });
  const handleReps = createRepsHandlers({ data, clean, normDigits, save, books, env, revokeUserSessions });

  const notifyTimer = setInterval(
    () => notify.tick().catch((e) => console.error('notify tick failed', e.message)),
    5 * 60 * 1000
  );
  notifyTimer.unref();
  const notifyBoot = setTimeout(() => notify.tick().catch(() => {}), 20000);
  notifyBoot.unref();

  let enterpriseSuite = null;
  const commandCenter = createCommandCenter({
    data,
    save,
    flush,
    clean,
    dayOf,
    today,
    getDataVersion: catalogIndex.getVersion,
    books,
  });
  const handleSalesCatalog = createSalesCatalogHandlers({
    data,
    clean,
    normDigits,
    save,
    product,
    byCode,
    low,
    move,
    totalsFor,
    redeemFor,
    loyalty,
    sell: sellWithBooks,
    report,
    books,
    notify,
    dayOf,
    today,
    catalogIndex,
    getDataVersion: catalogIndex.getVersion,
    flush,
    onSaleRefunded: (sale) => {
      try {
        enterpriseSuite?.dispatchEvent('sale.refunded', { id: sale.id, no: sale.no, total: sale.total });
      } catch {
        /* ignore */
      }
    },
  });
  enterpriseSuite = createEnterpriseSuite({ data, env, fetchImpl, save, flush, clean, dayOf, report, writeBackup });
  const handleAdmin = createAdminHandlers({
    data,
    dataDir,
    store,
    env,
    clean,
    normDigits,
    isUrl,
    save,
    flush,
    newSession,
    currentSession,
    actorInfo,
    pruneSessions,
    revokeUserSessions,
    revokeAllSessions,
    today,
    notify,
    books,
    writeBackup,
    backupDirPath,
    listBackups,
  });
  const growthSuite = createGrowthSuite({ data, dataDir, clean, normDigits, save, product });

  const handlePublicCatalog = createPublicCatalogHandler({ data, env, catalogIndex });
  const handleWebhooks = createWebhookHandler({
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
  });
  const handleAuthAndPairing = createAuthRoutesHandler({
    data,
    env,
    setupToken,
    trustProxy,
    setupLimiter,
    userLoginLimiter,
    ipUserLoginLimiter,
    pairingLimiter,
    pairingGlobal,
    loginInFlight,
    whoIs,
    actorInfo,
    newSession,
    getBooks,
    flush,
  });

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    if (method !== 'GET' && method !== 'OPTIONS')
      res.beforeReply = () => {
        if (timer) flush();
      };

    if (p === '/health' || p === '/health/live') {
      return send(res, 200, { ok: true, version: VERSION, storage: store.kind });
    }
    if (p === '/health/ready') {
      const pgConfigured = isPgEnvReady(env);
      let pgOk = true;
      let pgLatencyMs = 0;
      if (pgConfigured) {
        try {
          const { checkPgConnectivity } = await import('./db/repository.ts');
          const resPg = await checkPgConnectivity();
          pgOk = resPg.ok;
          pgLatencyMs = resPg.latencyMs;
        } catch {
          pgOk = false;
        }
      }
      const ready = Boolean(store) && pgOk;
      return send(res, ready ? 200 : 503, {
        ok: ready,
        version: VERSION,
        storage: store.kind,
        postgres: pgConfigured ? { configured: true, ok: pgOk, latencyMs: pgLatencyMs } : { configured: false },
      });
    }
    if (p === '/downloads/dukkan-rep.apk' && method === 'GET') {
      return sendFile(res, env.REP_APK_FILE || '', {
        'content-type': 'application/vnd.android.package-archive',
        'content-disposition': 'attachment; filename="dukkan-rep.apk"',
      });
    }
    if (p === '/api/public/desktop-release' && method === 'GET') {
      const rawUrl = String(env.DESKTOP_DOWNLOAD_URL || '').trim();
      let safeUrl = '';
      if (rawUrl) {
        try {
          const parsed = new URL(rawUrl);
          if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) safeUrl = parsed.toString();
        } catch {
          safeUrl = '';
        }
      }
      return send(res, 200, { configured: Boolean(safeUrl), url: safeUrl, version: VERSION });
    }

    if (p === '/api/public/catalog' && (method === 'GET' || method === 'HEAD')) {
      return handlePublicCatalog(req, res, req.method === 'HEAD' ? 'HEAD' : method);
    }
    if (await handleWebhooks(req, res, url, p, method)) return;
    if ((await growthSuite.handlePublic(req, res, url, p, method)) !== false) return;
    if ((await commerce.handlePublic(req, res, url, p, method)) !== false) return;
    if ((await enterpriseSuite.handlePublic(req, res, url, p, method)) !== false) return;
    if (method === 'GET' && tryServePublicStatic(res, p)) return;
    if (await handleAuthAndPairing(req, res, url, p, method)) return;

    if (p.startsWith('/api/')) {
      let who = null;
      const devToken = req.headers['x-sync-device-token'];
      const repDevToken = req.headers['x-rep-device-token'];
      if (
        repDevToken &&
        (p.startsWith('/api/rep/') || p === '/api/basics' || /^\/api\/sync\/(push|pull|status|queue)$/.test(p))
      ) {
        const found = verifyRepDeviceToken(data, String(repDevToken));
        if (!found)
          return send(res, 401, { error: 'تم إلغاء ربط هذا الجهاز أو رمز الجهاز غير صالح.', code: 'device_revoked' });
        req.actor = found.rep.name;
        req.userId = found.rep.userId || '';
        req.perms = ['rep_sell'];
        req.isOwner = false;
        req.repDevice = found.device;
        req.repId = found.rep.id;
        req.syncDevice = found.device;
        who = 'staff';
      } else if (devToken && /^\/api\/sync\/(push|pull|status|queue)$/.test(p)) {
        const dev = verifySyncDeviceToken(data, devToken);
        if (!dev) return send(res, 401, { error: 'رمز جهاز المزامنة غير صالح أو ملغى.' });
        req.actor = dev.label || dev.id;
        req.perms = Array.isArray(dev.perms) ? dev.perms : ['sell'];
        req.isOwner = false;
        req.syncDevice = dev;
        req.warehouseScope = dev.warehouseId || '';
        who = 'staff';
      } else {
        const uid = whoIs(req);
        if (!uid) return send(res, 401, { error: 'Not signed in' });
        const info = actorInfo(uid);
        req.userId = uid;
        req.actor = info.name;
        req.perms = info.perms;
        req.isOwner = uid === 'owner';
        req.warehouseScope = uid === 'owner' ? '' : info.warehouseId || '';
        const rv = resolvePerms(info.perms, uid === 'owner', method, p);
        if (rv.denied) return send(res, 403, { error: 'مش مسموح لك بالعملية دي. اطلب الصلاحية من المالك.' });
        who = rv.who;
      }

      const isRepOnly =
        !req.isOwner &&
        Array.isArray(req.perms) &&
        req.perms.includes('rep_sell') &&
        !req.perms.includes('reps') &&
        !req.perms.includes('accounting');
      if (isRepOnly && method !== 'GET') {
        if (
          /^\/api\/(sales|quote|orders|parties\/[^/]+\/payments|books\/parties\/[^/]+\/payment|stock\/|warehouses|transfers)/.test(
            p
          )
        ) {
          return send(res, 403, {
            error: 'حساب المندوبة مخصص للبيع والتحصيل من داخل تطبيق المندوبات فقط.',
            code: 'rep_channel_locked',
          });
        }
      }

      if (
        method !== 'GET' &&
        !/^\/api\/(license|restore|backup)/.test(p) &&
        licenseState(data, Date.now(), env).status === 'expired'
      ) {
        return send(res, 402, {
          error:
            'انتهت فترة الترخيص. فعّل نسخة من «النظام» عشان تكمل البيع. بياناتك محفوظة ولسه تقدر تشوفها وتنزّل نسخة احتياطية.',
        });
      }
      if (method === 'GET' && p === '/api/barcode.svg') {
        const svg = barcodeSvg(url.searchParams.get('code') || '');
        return svg
          ? send(res, 200, svg, { 'content-type': 'image/svg+xml', 'cache-control': 'private, max-age=86400' })
          : send(res, 400, 'Use letters and digits');
      }
      if ((p === '/api/products/import' || p === '/api/products/import/preview') && method === 'POST') {
        return handleSalesCatalog(req, res, url, p, method, who);
      }
      if (method !== 'GET' && !(req.headers['content-type'] || '').includes('application/json'))
        return send(res, 415, { error: 'Send JSON' });

      if (p === '/api/system/health-deep' && method === 'GET') {
        if (who !== 'owner') return send(res, 403, { error: 'Owner access required' });
        return send(res, 200, buildDeepHealth({ data, dataDir, backupDir: backupDirPath(), env }));
      }
      if (p === '/api/system/metrics' && method === 'GET') {
        if (who !== 'owner') return send(res, 403, { error: 'Owner access required' });
        const snap = buildDeepHealth({ data, dataDir, backupDir: backupDirPath(), env });
        return send(res, 200, formatPrometheusMetrics(snap), {
          'content-type': 'text/plain; version=0.0.4; charset=utf-8',
          'cache-control': 'no-store',
        });
      }

      if (p.startsWith('/api/erp/')) {
        if (who !== 'owner' && !p.startsWith('/api/erp/restaurant'))
          return send(res, 403, { error: 'Owner access required' });
        for (const handleErp of erpHandlers) {
          if (await handleErp(req, res)) return;
        }
      }

      if (p === '/api/demo/load' && method === 'POST') {
        if (who !== 'owner') return send(res, 403, { error: 'Only the owner can do this' });
        const b = await readJson(req);
        const profile = String(b.profile || 'supermarket');
        if (!['supermarket', 'restaurant', 'spice_shop', 'retail_electronics'].includes(profile)) {
          return send(res, 400, { error: 'نوع النشاط التجريبي غير صالح' });
        }
        writeBackup('before-demo');
        const result = loadDemoProfile(data, profile);
        ensureCommerce(data);
        syncDemoBooks(data, books);
        recordAudit(data, {
          action: 'demo.load',
          entity: 'system',
          entityId: profile,
          actor: req.actor,
          after: { profile, products: result.products },
        });
        flush();
        return send(res, 200, { ok: true, ...result });
      }

      if (p === '/api/basics' && method === 'GET') {
        const s = data.settings;
        return send(res, 200, {
          loyalty: loyalty(),
          role: req.actor === 'owner' ? 'owner' : 'staff',
          perms: req.perms,
          me: req.actor,
          businessName: s.businessName,
          businessType: s.businessType || 'general',
          businessSize: s.businessSize || 'single_large',
          salesModes: s.salesModes || ['piece', 'weight', 'wholesale'],
          phone: s.phone,
          address: s.address,
          taxId: s.taxId || '',
          currency: s.currency,
          deliveryFee: s.deliveryFee || 0,
          categories: s.categories,
          units: s.units,
          footer: s.footer,
          taxRate: s.taxRate,
          taxIncluded: s.taxIncluded,
          allowNegative: s.allowNegative,
          brandLogo: s.brandLogo || '',
          brandColor: /^#[0-9a-fA-F]{6}$/.test(s.brandColor || '') ? s.brandColor : '#059669',
          receiptTemplate: { ...DEFAULT_RECEIPT_TEMPLATE, ...(s.receiptTemplate || {}) },
          repProfileId: getRepByActor(data, { userId: req.userId || '', actorName: req.actor || '' })?.id || null,
          lang: s.lang,
          geminiReady: isGeminiConfigured(env),
          ratings: getRatingStats(data),
          version: VERSION,
          saasAdminAvailable:
            req.actor === 'owner' && Boolean(env.SAAS_MODE === 'true' || String(env.SAAS_ADMIN_KEY || '').trim()),
        });
      }

      if ((await handleCrmGrowth(req, res, url, p, method, who)) !== false) return;
      if (p.startsWith('/api/crm/')) return crm.handle(req, res, url, p, method, who);
      if (p === '/api/orders' || p.startsWith('/api/orders/')) return orders.handle(req, res, url, p, method, who);
      if (p.startsWith('/api/books/')) return books.handle(req, res, url, p, method, who);
      if ((await handleReps(req, res, url, p, method, who)) !== false) return;
      if ((await commandCenter.handle(req, res, url, p, method, who)) !== false) return;
      if ((await enterpriseSuite.handleAuthed(req, res, url, p, method, who)) !== false) return;
      if ((await growthSuite.handleAuthed(req, res, url, p, method, who)) !== false) return;
      if ((await commerce.handleAuthed(req, res, url, p, method, who)) !== false) return;
      if ((await launch.handleAuthed(req, res, url, p, method, who)) !== false) return;
      if ((await handleEta(req, res, url, p, method, who)) !== false) return;
      if ((await handlePg(req, res, url, p, method, who)) !== false) return;
      if ((await handleAdmin(req, res, url, p, method, who)) !== false) return;
      if ((await handleSalesCatalog(req, res, url, p, method, who)) !== false) return;
      return handleOperations(req, res, url, p, method, who);
    }

    return send(res, 404, 'Not found');
  }

  const server = http.createServer((req, res) => {
    const requestId = generateRequestId(req.headers['x-request-id']);
    /** @type {any} */ (req).requestId = requestId;
    res.setHeader('x-request-id', requestId);
    res.setHeader('permissions-policy', 'camera=(self), microphone=(), geolocation=(self), payment=(), usb=()');
    res.setHeader('cross-origin-opener-policy', 'same-origin-allow-popups');
    if (req.headers['x-forwarded-proto'] === 'https' || /** @type {any} */ (req.socket).encrypted) {
      res.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }
    route(req, res).catch((err) => {
      const status = err.status || 500;
      if (status === 500) {
        logger.error('http.unhandled_error', {
          requestId,
          method: req.method,
          path: String(req.url || '').split('?')[0],
          error: err,
        });
      }
      if (!res.headersSent) {
        send(
          res,
          status,
          status === 500
            ? { error: 'Internal error', requestId }
            : { error: err.message, requestId, ...(err.code ? { code: err.code } : {}) }
        );
      }
    });
  });
  server.headersTimeout = 20_000;
  server.requestTimeout = 120_000;
  server.keepAliveTimeout = 65_000;
  const fleet = createFleet({ data, env, save, version: VERSION, listBackups });

  return {
    server,
    data,
    notify,
    store,
    flush,
    writeBackup,
    listBackups,
    syncDemoBooks: () => syncDemoBooks(data, books),
    handleRequest: route,
    isOwnerRequest(req) {
      return whoIs(req) === 'owner';
    },
    issueSession(uid = 'owner') {
      const token = issueSession(uid);
      flush();
      return token;
    },
    async start(port, host = process.env.HOST || '0.0.0.0') {
      await new Promise((r) => server.listen(Number(port), host, () => r(undefined)));
      fleet.start();
      const addr = server.address();
      return typeof addr === 'object' && addr ? addr.port : Number(port);
    },
    async stop() {
      fleet.stop();
      clearInterval(notifyTimer);
      clearTimeout(notifyBoot);
      clearInterval(autoBackupTimer);
      clearTimeout(autoBackupBoot);
      flush();
      const closed = new Promise((r) => server.close(r));
      server.closeIdleConnections?.();
      await closed;
      flush();
      store.close();
    },
  };
}
