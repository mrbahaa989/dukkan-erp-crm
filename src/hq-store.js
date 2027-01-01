// Dukkan HQ Fleet Command SQLite WAL database store.
// Persists sold customer instances, heartbeats, daily metrics, deduplicated errors,
// remote commands, broadcast notices, and owner audit logs with strictly parameterized SQL.
// Structured as a clean repository interface so PostgreSQL can replace this adapter later.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

let DatabaseSync = null;
{
  const original = process.emitWarning;
  process.emitWarning = function patched(warning, ...rest) {
    const text = typeof warning === 'string' ? warning : warning?.message;
    if (text && /SQLite is an experimental/i.test(text)) return;
    return original.call(this, warning, ...rest);
  };
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    DatabaseSync = null;
  } finally {
    process.emitWarning = original;
  }
}

export const OFFLINE_AFTER_MS = 10 * 60 * 1000;      // 10 min without heartbeat -> offline
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;   // 24h without heartbeat -> stale alert
export const GRACE_DAYS_DEFAULT = 7;

export function hashInstanceToken(rawToken) {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(String(rawToken || ''), salt, 32).toString('hex');
  return `scrypt:${salt}:${key}`;
}

export function verifyInstanceTokenHash(rawToken, stored) {
  if (!rawToken || !stored || !String(stored).startsWith('scrypt:')) return false;
  const parts = String(stored).split(':');
  if (parts.length !== 3) return false;
  const [, salt, hex] = parts;
  try {
    const derived = crypto.scryptSync(String(rawToken), salt, 32);
    const expected = Buffer.from(hex, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function tokenFingerprint(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex').slice(0, 16);
}

const cleanStr = (v, max = 160) => String(v ?? '').trim().slice(0, max);
const safeNum = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const safeInt = (v, fallback = 0) => Math.max(0, Math.floor(safeNum(v, fallback)));

const ALLOWED_PLANS = new Set(['trial', 'starter', 'pro', 'business', 'scale', 'enterprise']);
const ALLOWED_STATUS = new Set(['active', 'trialing', 'read_only', 'suspended', 'killed', 'cancelled']);
const ALLOWED_CMD_TYPES = new Set(['notice', 'set_policy', 'sync_now', 'force_logout', 'suspend', 'resume']);

function computeHealth(row, now = Date.now()) {
  const lastMs = row.last_seen_at ? Date.parse(row.last_seen_at) : 0;
  const ageMs = lastMs ? Math.max(0, now - lastMs) : Infinity;
  const isOnline = lastMs > 0 && ageMs <= OFFLINE_AFTER_MS;
  const isStale = lastMs > 0 && ageMs > STALE_AFTER_MS;
  const expiresMs = row.expires_at ? Date.parse(row.expires_at) : 0;
  const daysLeft = expiresMs ? Math.ceil((expiresMs - now) / 86400000) : null;
  const isExpired = expiresMs > 0 && expiresMs < now;
  const hasErrors = safeInt(row.open_errors) > 0;

  let badge = 'never';
  if (row.status === 'killed' || row.status === 'suspended' || row.status === 'cancelled') badge = 'suspended';
  else if (row.status === 'read_only') badge = 'read_only';
  else if (isExpired) badge = 'expired';
  else if (hasErrors) badge = 'error';
  else if (isOnline) badge = 'online';
  else if (isStale || (lastMs > 0 && !isOnline)) badge = 'offline';

  return { isOnline, isStale, isExpired, daysLeft, hasErrors, health: badge, ageMs: Number.isFinite(ageMs) ? ageMs : null };
}

function mapInstanceRow(row, now = Date.now()) {
  if (!row) return null;
  let metrics = {};
  try { metrics = row.last_metrics_json ? JSON.parse(row.last_metrics_json) : {}; } catch { metrics = {}; }
  const health = computeHealth(row, now);
  return {
    id: row.id,
    storeCode: row.store_code,
    businessName: row.business_name,
    ownerName: row.owner_name || '',
    ownerPhone: row.owner_phone || '',
    ownerEmail: row.owner_email || '',
    city: row.city || '',
    deploymentType: row.deployment_type || 'desktop',
    plan: row.plan || 'pro',
    status: row.status || 'active',
    appVersion: row.app_version || '',
    graceDays: safeInt(row.grace_days, GRACE_DAYS_DEFAULT),
    expiresAt: row.expires_at || null,
    suspendReason: row.suspend_reason || '',
    notes: row.notes || '',
    lastSeenAt: row.last_seen_at || null,
    lastIp: row.last_ip || '',
    openErrors: safeInt(row.open_errors),
    tokenHint: row.token_prefix || '',
    metrics,
    ...health,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createHqStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'hq.db');
  if (!DatabaseSync) {
    throw new Error('node:sqlite is required for Dukkan HQ fleet database (Node 22.5+).');
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = FULL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA temp_store = MEMORY');
  db.exec('PRAGMA cache_size = -16000');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS instances (
      id TEXT PRIMARY KEY,
      store_code TEXT NOT NULL UNIQUE,
      business_name TEXT NOT NULL,
      owner_name TEXT DEFAULT '',
      owner_phone TEXT DEFAULT '',
      owner_email TEXT DEFAULT '',
      city TEXT DEFAULT '',
      deployment_type TEXT DEFAULT 'desktop',
      plan TEXT DEFAULT 'pro',
      status TEXT DEFAULT 'active',
      grace_days INTEGER DEFAULT 7,
      expires_at TEXT,
      suspend_reason TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      token_lookup TEXT NOT NULL UNIQUE,
      token_hash TEXT NOT NULL,
      token_prefix TEXT DEFAULT '',
      app_version TEXT DEFAULT '',
      last_seen_at TEXT,
      last_ip TEXT DEFAULT '',
      last_metrics_json TEXT DEFAULT '{}',
      open_errors INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_instances_status ON instances(status);
    CREATE INDEX IF NOT EXISTS idx_instances_last_seen ON instances(last_seen_at);

    CREATE TABLE IF NOT EXISTS heartbeats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      instance_id TEXT NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
      app_version TEXT DEFAULT '',
      ip TEXT DEFAULT '',
      payload_json TEXT NOT NULL,
      received_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hb_inst_time ON heartbeats(instance_id, received_at DESC);

    CREATE TABLE IF NOT EXISTS metrics_daily (
      instance_id TEXT NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
      day TEXT NOT NULL,
      sales_count INTEGER DEFAULT 0,
      sales_total REAL DEFAULT 0,
      products_count INTEGER DEFAULT 0,
      staff_count INTEGER DEFAULT 0,
      devices_online INTEGER DEFAULT 0,
      errors_count INTEGER DEFAULT 0,
      db_bytes INTEGER DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (instance_id, day)
    );

    CREATE TABLE IF NOT EXISTS errors (
      id TEXT PRIMARY KEY,
      instance_id TEXT NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
      fingerprint TEXT NOT NULL,
      level TEXT DEFAULT 'error',
      source TEXT DEFAULT 'server',
      message TEXT NOT NULL,
      route TEXT DEFAULT '',
      count INTEGER DEFAULT 1,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      resolved INTEGER DEFAULT 0,
      resolved_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_err_inst_fp ON errors(instance_id, fingerprint, resolved);
    CREATE INDEX IF NOT EXISTS idx_err_open ON errors(resolved, last_seen_at DESC);

    CREATE TABLE IF NOT EXISTS commands (
      id TEXT PRIMARY KEY,
      instance_id TEXT NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      payload_json TEXT DEFAULT '{}',
      status TEXT DEFAULT 'pending',
      created_at TEXT NOT NULL,
      delivered_at TEXT,
      acked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_cmd_inst_status ON commands(instance_id, status);

    CREATE TABLE IF NOT EXISTS broadcasts (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      severity TEXT DEFAULT 'info',
      target_plan TEXT DEFAULT 'all',
      target_instance_id TEXT DEFAULT '',
      active INTEGER DEFAULT 1,
      expires_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      target_id TEXT DEFAULT '',
      detail_json TEXT DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS licenses (
      id TEXT PRIMARY KEY,
      store_code TEXT DEFAULT '',
      shop_name TEXT NOT NULL,
      plan TEXT DEFAULT 'enterprise',
      status TEXT DEFAULT 'pending_sign',
      days INTEGER DEFAULT 365,
      expires_at TEXT NOT NULL,
      max_branches INTEGER,
      max_users INTEGER,
      signed_preview TEXT DEFAULT '',
      payload_json TEXT NOT NULL,
      note TEXT DEFAULT '',
      created_by TEXT DEFAULT 'hq-admin',
      created_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_licenses_status ON licenses(status, created_at DESC);
  `);

  const stmt = {
    insertInstance: db.prepare(`
      INSERT INTO instances (
        id, store_code, business_name, owner_name, owner_phone, owner_email, city,
        deployment_type, plan, status, grace_days, expires_at, notes,
        token_lookup, token_hash, token_prefix, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    getInstanceById: db.prepare('SELECT * FROM instances WHERE id = ?'),
    getInstanceByCode: db.prepare('SELECT * FROM instances WHERE store_code = ?'),
    getInstanceByLookup: db.prepare('SELECT * FROM instances WHERE token_lookup = ?'),
    listInstances: db.prepare('SELECT * FROM instances ORDER BY COALESCE(last_seen_at, created_at) DESC'),
    deleteInstance: db.prepare('DELETE FROM instances WHERE id = ?'),
    insertHb: db.prepare('INSERT INTO heartbeats (instance_id, app_version, ip, payload_json, received_at) VALUES (?, ?, ?, ?, ?)'),
    trimHb: db.prepare(`
      DELETE FROM heartbeats
      WHERE instance_id = ? AND id NOT IN (
        SELECT id FROM heartbeats WHERE instance_id = ? ORDER BY id DESC LIMIT 120
      )
    `),
    recentHb: db.prepare('SELECT id, app_version, ip, payload_json, received_at FROM heartbeats WHERE instance_id = ? ORDER BY id DESC LIMIT ?'),
    upsertDaily: db.prepare(`
      INSERT INTO metrics_daily (instance_id, day, sales_count, sales_total, products_count, staff_count, devices_online, errors_count, db_bytes, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(instance_id, day) DO UPDATE SET
        sales_count = excluded.sales_count,
        sales_total = excluded.sales_total,
        products_count = excluded.products_count,
        staff_count = excluded.staff_count,
        devices_online = excluded.devices_online,
        errors_count = excluded.errors_count,
        db_bytes = excluded.db_bytes,
        updated_at = excluded.updated_at
    `),
    getDaily: db.prepare('SELECT * FROM metrics_daily WHERE instance_id = ? ORDER BY day DESC LIMIT ?'),
    findOpenErr: db.prepare('SELECT * FROM errors WHERE instance_id = ? AND fingerprint = ? AND resolved = 0'),
    insertErr: db.prepare(`
      INSERT INTO errors (id, instance_id, fingerprint, level, source, message, route, count, first_seen_at, last_seen_at, resolved)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `),
    bumpErr: db.prepare('UPDATE errors SET count = count + ?, last_seen_at = ?, message = ?, route = ? WHERE id = ?'),
    countOpenErr: db.prepare('SELECT COUNT(*) AS c FROM errors WHERE instance_id = ? AND resolved = 0'),
    syncOpenErr: db.prepare('UPDATE instances SET open_errors = ? WHERE id = ?'),
    resolveErr: db.prepare('UPDATE errors SET resolved = 1, resolved_at = ? WHERE id = ?'),
    getErrById: db.prepare('SELECT * FROM errors WHERE id = ?'),
    listErrs: db.prepare(`
      SELECT e.*, i.business_name, i.store_code
      FROM errors e
      JOIN instances i ON i.id = e.instance_id
      WHERE (? = 1 OR e.resolved = 0)
      ORDER BY e.last_seen_at DESC
      LIMIT ?
    `),
    listErrsForInst: db.prepare('SELECT * FROM errors WHERE instance_id = ? ORDER BY resolved ASC, last_seen_at DESC LIMIT ?'),
    insertCmd: db.prepare('INSERT INTO commands (id, instance_id, type, payload_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
    pendingCmds: db.prepare("SELECT * FROM commands WHERE instance_id = ? AND status = 'pending' ORDER BY created_at ASC LIMIT 20"),
    markCmdDelivered: db.prepare("UPDATE commands SET status = 'delivered', delivered_at = ? WHERE id = ?"),
    ackCmd: db.prepare("UPDATE commands SET status = 'acked', acked_at = ? WHERE id = ? AND instance_id = ?"),
    listCmdsForInst: db.prepare('SELECT * FROM commands WHERE instance_id = ? ORDER BY created_at DESC LIMIT 30'),
    insertLicense: db.prepare(`
      INSERT INTO licenses (
        id, store_code, shop_name, plan, status, days, expires_at,
        max_branches, max_users, signed_preview, payload_json, note, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    getLicenseById: db.prepare('SELECT * FROM licenses WHERE id = ?'),
    listLicenses: db.prepare('SELECT * FROM licenses ORDER BY created_at DESC LIMIT ?'),
    revokeLicense: db.prepare("UPDATE licenses SET status = 'revoked', revoked_at = ? WHERE id = ?"),
    insertBroadcast: db.prepare(`
      INSERT INTO broadcasts (id, title, message, severity, target_plan, target_instance_id, active, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `),
    listBroadcasts: db.prepare('SELECT * FROM broadcasts ORDER BY created_at DESC LIMIT 100'),
    deleteBroadcast: db.prepare('DELETE FROM broadcasts WHERE id = ?'),
    activeBroadcastsFor: db.prepare(`
      SELECT id, title, message, severity, created_at, expires_at
      FROM broadcasts
      WHERE active = 1
        AND (expires_at IS NULL OR expires_at = '' OR expires_at > ?)
        AND (target_instance_id = '' OR target_instance_id = ?)
        AND (target_plan = 'all' OR target_plan = ?)
      ORDER BY created_at DESC
      LIMIT 10
    `),
    insertAudit: db.prepare('INSERT INTO audit_log (actor, action, target_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?)'),
    listAudit: db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?'),
  };

  function audit(actor, action, targetId = '', detail = {}) {
    stmt.insertAudit.run(cleanStr(actor, 60) || 'hq-admin', cleanStr(action, 80), cleanStr(targetId, 80), JSON.stringify(detail || {}), new Date().toISOString());
  }

  function generateRawToken() {
    return `dkhq_${crypto.randomBytes(24).toString('base64url')}`;
  }

  function normalizeStoreCode(raw) {
    const s = cleanStr(raw, 40).toUpperCase().replace(/[^A-Z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    return s || `SHOP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }

  function createInstance(input = {}, actor = 'hq-admin') {
    const businessName = cleanStr(input.businessName, 100);
    if (!businessName) return { ok: false, status: 400, error: 'اسم العميل أو المحل مطلوب.' };
    const storeCode = normalizeStoreCode(input.storeCode || '');
    if (stmt.getInstanceByCode.get(storeCode)) {
      return { ok: false, status: 409, error: `كود النسخة "${storeCode}" مستخدم بالفعل.` };
    }
    const plan = ALLOWED_PLANS.has(input.plan) ? input.plan : 'pro';
    const status = ALLOWED_STATUS.has(input.status) ? input.status : (plan === 'trial' ? 'trialing' : 'active');
    const deploymentType = ['desktop', 'vps', 'cloud', 'local'].includes(input.deploymentType) ? input.deploymentType : 'desktop';
    const graceDays = Math.min(60, Math.max(0, safeInt(input.graceDays, GRACE_DAYS_DEFAULT)));
    const days = safeInt(input.validDays, plan === 'trial' ? 14 : 365);
    const expiresAt = input.expiresAt ? String(input.expiresAt) : new Date(Date.now() + Math.max(1, days) * 86400000).toISOString();
    const rawToken = generateRawToken();
    const now = new Date().toISOString();
    const id = `inst_${crypto.randomUUID()}`;

    stmt.insertInstance.run(
      id,
      storeCode,
      businessName,
      cleanStr(input.ownerName, 100),
      cleanStr(input.ownerPhone, 40),
      cleanStr(input.ownerEmail, 120),
      cleanStr(input.city, 80),
      deploymentType,
      plan,
      status,
      graceDays,
      expiresAt,
      cleanStr(input.notes, 600),
      tokenFingerprint(rawToken),
      hashInstanceToken(rawToken),
      rawToken.slice(0, 11) + '…',
      now,
      now,
    );
    audit(actor, 'instance.create', id, { storeCode, businessName, plan });
    return {
      ok: true,
      instance: mapInstanceRow(stmt.getInstanceById.get(id)),
      token: rawToken, // returned ONCE only
    };
  }

  function updateInstance(id, patch = {}, actor = 'hq-admin') {
    const row = stmt.getInstanceById.get(id);
    if (!row) return null;
    const now = new Date().toISOString();
    let expiresAt = row.expires_at;
    if (patch.extendDays !== undefined) {
      const addDays = safeNum(patch.extendDays, 0);
      if (addDays !== 0) {
        const base = expiresAt && Date.parse(expiresAt) > Date.now() ? Date.parse(expiresAt) : Date.now();
        expiresAt = new Date(base + addDays * 86400000).toISOString();
      }
    } else if (patch.expiresAt !== undefined) {
      expiresAt = patch.expiresAt ? String(patch.expiresAt) : null;
    }

    const plan = patch.plan && ALLOWED_PLANS.has(patch.plan) ? patch.plan : row.plan;
    const status = patch.status && ALLOWED_STATUS.has(patch.status) ? patch.status : row.status;
    const graceDays = patch.graceDays !== undefined ? Math.min(60, Math.max(0, safeInt(patch.graceDays, row.grace_days))) : row.grace_days;
    const businessName = patch.businessName !== undefined ? (cleanStr(patch.businessName, 100) || row.business_name) : row.business_name;
    const ownerName = patch.ownerName !== undefined ? cleanStr(patch.ownerName, 100) : row.owner_name;
    const ownerPhone = patch.ownerPhone !== undefined ? cleanStr(patch.ownerPhone, 40) : row.owner_phone;
    const ownerEmail = patch.ownerEmail !== undefined ? cleanStr(patch.ownerEmail, 120) : row.owner_email;
    const city = patch.city !== undefined ? cleanStr(patch.city, 80) : row.city;
    const suspendReason = patch.suspendReason !== undefined ? cleanStr(patch.suspendReason, 300) : (status === 'active' || status === 'trialing' ? '' : row.suspend_reason);
    const notes = patch.notes !== undefined ? cleanStr(patch.notes, 600) : row.notes;

    db.prepare(`
      UPDATE instances SET
        business_name = ?, owner_name = ?, owner_phone = ?, owner_email = ?, city = ?,
        plan = ?, status = ?, grace_days = ?, expires_at = ?, suspend_reason = ?, notes = ?, updated_at = ?
      WHERE id = ?
    `).run(businessName, ownerName, ownerPhone, ownerEmail, city, plan, status, graceDays, expiresAt, suspendReason, notes, now, id);

    // Queue policy sync command automatically whenever status/plan/expiry changes
    queueCommand(id, 'set_policy', { plan, status, expiresAt, graceDays, suspendReason }, actor);
    audit(actor, 'instance.update', id, { plan, status, expiresAt, extendDays: patch.extendDays, suspendReason });
    return mapInstanceRow(stmt.getInstanceById.get(id));
  }

  function rotateToken(id, actor = 'hq-admin') {
    const row = stmt.getInstanceById.get(id);
    if (!row) return null;
    const rawToken = generateRawToken();
    const now = new Date().toISOString();
    db.prepare('UPDATE instances SET token_lookup = ?, token_hash = ?, token_prefix = ?, updated_at = ? WHERE id = ?')
      .run(tokenFingerprint(rawToken), hashInstanceToken(rawToken), rawToken.slice(0, 11) + '…', now, id);
    audit(actor, 'instance.token_rotate', id, {});
    return { token: rawToken, tokenHint: rawToken.slice(0, 11) + '…' };
  }

  function deleteInstance(id, actor = 'hq-admin') {
    const row = stmt.getInstanceById.get(id);
    if (!row) return false;
    stmt.deleteInstance.run(id);
    audit(actor, 'instance.delete', id, { storeCode: row.store_code, businessName: row.business_name });
    return true;
  }

  function authenticateInstance(rawToken) {
    if (!rawToken || typeof rawToken !== 'string' || !rawToken.startsWith('dkhq_')) return null;
    const row = stmt.getInstanceByLookup.get(tokenFingerprint(rawToken));
    if (!row) return null;
    if (!verifyInstanceTokenHash(rawToken, row.token_hash)) return null;
    return row;
  }

  function queueCommand(instanceId, type, payload = {}, actor = 'hq-admin') {
    if (!ALLOWED_CMD_TYPES.has(type)) return { ok: false, status: 400, error: 'نوع الأمر غير صالح.' };
    if (!stmt.getInstanceById.get(instanceId)) return { ok: false, status: 404, error: 'النسخة غير موجودة.' };
    const id = `cmd_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    stmt.insertCmd.run(id, instanceId, type, JSON.stringify(payload || {}), 'pending', now);
    audit(actor, 'command.queue', instanceId, { commandId: id, type });
    return { ok: true, id, type, status: 'pending', createdAt: now };
  }

  function recordHeartbeat(row, body = {}, ip = '') {
    const now = new Date().toISOString();
    const day = now.slice(0, 10);
    const appVersion = cleanStr(body.appVersion, 40);
    const m = body.metrics && typeof body.metrics === 'object' ? body.metrics : {};
    const sanitizedMetrics = {
      salesTodayCount: safeInt(m.salesTodayCount),
      salesTodayTotal: Math.round(safeNum(m.salesTodayTotal) * 100) / 100,
      salesMonthCount: safeInt(m.salesMonthCount),
      salesMonthTotal: Math.round(safeNum(m.salesMonthTotal) * 100) / 100,
      productsCount: safeInt(m.productsCount),
      lowStockCount: safeInt(m.lowStockCount),
      staffCount: safeInt(m.staffCount),
      activeSessions: safeInt(m.activeSessions),
      syncDevices: safeInt(m.syncDevices),
      dbBytes: safeInt(m.dbBytes),
      memoryMb: Math.round(safeNum(m.memoryMb) * 10) / 10,
      uptimeSec: safeInt(m.uptimeSec),
      avgLatencyMs: Math.round(safeNum(m.avgLatencyMs) * 10) / 10,
      businessName: cleanStr(m.businessName, 100),
      currency: cleanStr(m.currency, 16),
      storageKind: cleanStr(m.storageKind, 20),
    };

    db.exec('BEGIN IMMEDIATE');
    try {
      stmt.insertHb.run(row.id, appVersion, cleanStr(ip, 60), JSON.stringify(sanitizedMetrics), now);
      stmt.trimHb.run(row.id, row.id);

      const errs = Array.isArray(body.errors) ? body.errors.slice(0, 20) : [];
      let ingestedErrCount = 0;
      for (const e of errs) {
        const msg = cleanStr(e?.message, 400);
        if (!msg) continue;
        const route = cleanStr(e?.route, 120);
        const source = cleanStr(e?.source, 40) || 'server';
        const level = e?.level === 'warn' ? 'warn' : 'error';
        const fp = crypto.createHash('sha1').update(`${source}|${route}|${msg.slice(0, 120)}`).digest('hex').slice(0, 16);
        const cnt = Math.max(1, safeInt(e?.count, 1));
        const existing = stmt.findOpenErr.get(row.id, fp);
        if (existing) stmt.bumpErr.run(cnt, now, msg, route, existing.id);
        else stmt.insertErr.run(`err_${crypto.randomUUID()}`, row.id, fp, level, source, msg, route, cnt, now, now);
        ingestedErrCount += cnt;
      }

      const openErrRow = stmt.countOpenErr.get(row.id);
      const openErrCount = safeInt(openErrRow?.c);

      db.prepare(`
        UPDATE instances SET
          app_version = COALESCE(NULLIF(?, ''), app_version),
          last_seen_at = ?,
          last_ip = ?,
          last_metrics_json = ?,
          open_errors = ?,
          updated_at = ?
        WHERE id = ?
      `).run(appVersion, now, cleanStr(ip, 60), JSON.stringify(sanitizedMetrics), openErrCount, now, row.id);

      stmt.upsertDaily.run(
        row.id,
        day,
        sanitizedMetrics.salesTodayCount,
        sanitizedMetrics.salesTodayTotal,
        sanitizedMetrics.productsCount,
        sanitizedMetrics.staffCount,
        sanitizedMetrics.activeSessions + sanitizedMetrics.syncDevices,
        ingestedErrCount,
        sanitizedMetrics.dbBytes,
        now,
      );

      // Acknowledge any commands reported back by the agent
      const acks = Array.isArray(body.ackedCommandIds) ? body.ackedCommandIds.slice(0, 30) : [];
      for (const cid of acks) stmt.ackCmd.run(now, String(cid), row.id);

      // Fetch and mark pending commands delivered
      const pending = stmt.pendingCmds.all(row.id);
      const commands = pending.map((c) => {
        stmt.markCmdDelivered.run(now, c.id);
        let payload = {};
        try { payload = JSON.parse(c.payload_json || '{}'); } catch { payload = {}; }
        return { id: c.id, type: c.type, payload, createdAt: c.created_at };
      });

      db.exec('COMMIT');

      const refreshed = stmt.getInstanceById.get(row.id);
      const broadcasts = stmt.activeBroadcastsFor.all(now, row.id, refreshed.plan);
      const policy = {
        storeCode: refreshed.store_code,
        plan: refreshed.plan,
        status: refreshed.status,
        expiresAt: refreshed.expires_at,
        graceDays: safeInt(refreshed.grace_days, GRACE_DAYS_DEFAULT),
        suspendReason: refreshed.suspend_reason || '',
        issuedAt: now,
      };
      return { ok: true, serverTime: now, policy, commands, broadcasts };
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  function listInstances() {
    const now = Date.now();
    return stmt.listInstances.all().map((r) => mapInstanceRow(r, now));
  }

  function getInstanceDetail(id) {
    const row = stmt.getInstanceById.get(id);
    if (!row) return null;
    return {
      instance: mapInstanceRow(row),
      heartbeats: stmt.recentHb.all(id, 30).map((h) => {
        let payload = {};
        try { payload = JSON.parse(h.payload_json || '{}'); } catch { payload = {}; }
        return { id: h.id, appVersion: h.app_version, ip: h.ip, metrics: payload, receivedAt: h.received_at };
      }),
      dailyMetrics: stmt.getDaily.all(id, 30).map((d) => ({
        day: d.day,
        salesCount: d.sales_count,
        salesTotal: d.sales_total,
        productsCount: d.products_count,
        staffCount: d.staff_count,
        devicesOnline: d.devices_online,
        errorsCount: d.errors_count,
        dbBytes: d.db_bytes,
      })),
      errors: stmt.listErrsForInst.all(id, 50).map((e) => ({
        id: e.id,
        level: e.level,
        source: e.source,
        message: e.message,
        route: e.route,
        count: e.count,
        firstSeenAt: e.first_seen_at,
        lastSeenAt: e.last_seen_at,
        resolved: Boolean(e.resolved),
        resolvedAt: e.resolved_at,
      })),
      commands: stmt.listCmdsForInst.all(id).map((c) => {
        let payload = {};
        try { payload = JSON.parse(c.payload_json || '{}'); } catch { payload = {}; }
        return { id: c.id, type: c.type, payload, status: c.status, createdAt: c.created_at, deliveredAt: c.delivered_at, ackedAt: c.acked_at };
      }),
    };
  }

  function getOverview() {
    const list = listInstances();
    const openErrorsList = stmt.listErrs.all(0, 50);
    const alerts = [];
    let online = 0;
    let offline = 0;
    let attention = 0;
    let suspended = 0;
    let salesTodayTotal = 0;
    let salesTodayCount = 0;
    let totalDevices = 0;

    for (const inst of list) {
      salesTodayTotal += safeNum(inst.metrics?.salesTodayTotal);
      salesTodayCount += safeInt(inst.metrics?.salesTodayCount);
      totalDevices += safeInt(inst.metrics?.activeSessions) + safeInt(inst.metrics?.syncDevices);
      if (inst.isOnline && inst.status !== 'suspended' && inst.status !== 'killed' && inst.status !== 'read_only') online += 1;
      if (inst.health === 'suspended' || inst.health === 'read_only') suspended += 1;
      else if (inst.health === 'offline' || inst.health === 'never') offline += 1;
      if (inst.isStale || inst.isExpired || inst.hasErrors || (inst.daysLeft !== null && inst.daysLeft <= 7)) {
        attention += 1;
      }
      if (inst.hasErrors) {
        alerts.push({ kind: 'error', severity: 'critical', instanceId: inst.id, businessName: inst.businessName, storeCode: inst.storeCode, message: `${inst.openErrors} عطل مفتوح يحتاج مراجعة` });
      }
      if (inst.isExpired) {
        alerts.push({ kind: 'expired', severity: 'critical', instanceId: inst.id, businessName: inst.businessName, storeCode: inst.storeCode, message: 'انتهت صلاحية الاشتراك' });
      } else if (inst.daysLeft !== null && inst.daysLeft <= 7 && inst.daysLeft >= 0) {
        alerts.push({ kind: 'expiring', severity: 'warning', instanceId: inst.id, businessName: inst.businessName, storeCode: inst.storeCode, message: `متبقي ${inst.daysLeft} يوم على انتهاء الاشتراك` });
      }
      if (inst.isStale && inst.status !== 'suspended' && inst.status !== 'killed') {
        alerts.push({ kind: 'stale', severity: 'warning', instanceId: inst.id, businessName: inst.businessName, storeCode: inst.storeCode, message: 'لا يوجد نبض منذ أكثر من 24 ساعة' });
      }
    }

    return {
      summary: {
        totalInstances: list.length,
        online,
        offline,
        attention,
        suspended,
        openErrors: openErrorsList.length,
        salesTodayCount,
        salesTodayTotal: Math.round(salesTodayTotal * 100) / 100,
        totalDevices,
      },
      instances: list,
      alerts: alerts.slice(0, 40),
      errors: openErrorsList.map((e) => ({
        id: e.id,
        instanceId: e.instance_id,
        businessName: e.business_name,
        storeCode: e.store_code,
        level: e.level,
        source: e.source,
        message: e.message,
        route: e.route,
        count: e.count,
        lastSeenAt: e.last_seen_at,
        resolved: Boolean(e.resolved),
      })),
      broadcasts: listBroadcasts(),
    };
  }

  function resolveError(errorId, actor = 'hq-admin') {
    const err = stmt.getErrById.get(errorId);
    if (!err) return null;
    const now = new Date().toISOString();
    stmt.resolveErr.run(now, errorId);
    const open = safeInt(stmt.countOpenErr.get(err.instance_id)?.c);
    stmt.syncOpenErr.run(open, err.instance_id);
    audit(actor, 'error.resolve', err.instance_id, { errorId });
    return { ok: true, id: errorId, resolvedAt: now };
  }

  function listErrors({ includeResolved = false, limit = 100 } = {}) {
    return stmt.listErrs.all(includeResolved ? 1 : 0, Math.min(200, Math.max(1, safeInt(limit, 100)))).map((e) => ({
      id: e.id,
      instanceId: e.instance_id,
      businessName: e.business_name,
      storeCode: e.store_code,
      level: e.level,
      source: e.source,
      message: e.message,
      route: e.route,
      count: e.count,
      firstSeenAt: e.first_seen_at,
      lastSeenAt: e.last_seen_at,
      resolved: Boolean(e.resolved),
      resolvedAt: e.resolved_at,
    }));
  }

  function createBroadcast(input = {}, actor = 'hq-admin') {
    const title = cleanStr(input.title, 120);
    const message = cleanStr(input.message, 800);
    if (!title || !message) return { ok: false, status: 400, error: 'العنوان ونص الرسالة مطلوبان.' };
    const severity = ['info', 'warning', 'critical'].includes(input.severity) ? input.severity : 'info';
    const targetPlan = ALLOWED_PLANS.has(input.targetPlan) ? input.targetPlan : 'all';
    const targetInstanceId = cleanStr(input.targetInstanceId, 80);
    const expiresAt = input.expiresAt ? String(input.expiresAt) : '';
    const id = `bc_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    stmt.insertBroadcast.run(id, title, message, severity, targetPlan, targetInstanceId, expiresAt, now);
    audit(actor, 'broadcast.create', targetInstanceId || targetPlan, { id, title, severity });
    return { ok: true, broadcast: { id, title, message, severity, targetPlan, targetInstanceId, active: true, expiresAt: expiresAt || null, createdAt: now } };
  }

  function listBroadcasts() {
    return stmt.listBroadcasts.all().map((b) => ({
      id: b.id,
      title: b.title,
      message: b.message,
      severity: b.severity,
      targetPlan: b.target_plan,
      targetInstanceId: b.target_instance_id,
      active: Boolean(b.active),
      expiresAt: b.expires_at || null,
      createdAt: b.created_at,
    }));
  }

  function deleteBroadcast(id, actor = 'hq-admin') {
    stmt.deleteBroadcast.run(id);
    audit(actor, 'broadcast.delete', id, {});
    return true;
  }

  function listAudit(limit = 50) {
    return stmt.listAudit.all(Math.min(200, Math.max(1, safeInt(limit, 50)))).map((r) => {
      let detail = {};
      try { detail = JSON.parse(r.detail_json || '{}'); } catch { detail = {}; }
      return { id: r.id, actor: r.actor, action: r.action, targetId: r.target_id, detail, createdAt: r.created_at };
    });
  }

  function recordLicense(input = {}, actor = 'hq-admin') {
    const id = cleanStr(input.id || `LIC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, 60);
    const shopName = cleanStr(input.shopName || input.shop, 120);
    if (!shopName) return { ok: false, status: 400, error: 'اسم المحل أو العميل مطلوب.' };
    const storeCode = cleanStr(input.storeCode || '', 40).toUpperCase();
    const plan = ALLOWED_PLANS.has(input.plan) ? input.plan : 'enterprise';
    const days = Math.max(1, Math.min(3650, safeInt(input.days, 365)));
    const expiresAt = input.expiresAt && !Number.isNaN(Date.parse(input.expiresAt))
      ? new Date(input.expiresAt).toISOString()
      : new Date(Date.now() + days * 86400000).toISOString();
    const maxBranches = input.maxBranches != null && Number(input.maxBranches) > 0 ? safeInt(input.maxBranches) : null;
    const maxUsers = input.maxUsers != null && Number(input.maxUsers) > 0 ? safeInt(input.maxUsers) : null;
    const status = ['issued', 'pending_sign', 'revoked'].includes(input.status) ? input.status : 'pending_sign';
    const signedPreview = cleanStr(input.signedPreview || '', 120);
    const note = cleanStr(input.note || '', 240);
    const payload = input.payload || {
      id,
      shop: shopName,
      ...(storeCode ? { storeCode } : {}),
      plan,
      issuedAt: new Date().toISOString(),
      expires: expiresAt,
      ...(maxBranches ? { maxBranches } : {}),
      ...(maxUsers ? { maxUsers } : {}),
    };
    const now = new Date().toISOString();
    stmt.insertLicense.run(
      id, storeCode, shopName, plan, status, days, expiresAt,
      maxBranches, maxUsers, signedPreview, JSON.stringify(payload), note, actor, now,
    );
    audit(actor, 'license.create', id, { shopName, storeCode, plan, status, expiresAt });
    return {
      ok: true,
      license: {
        id, storeCode, shopName, plan, status, days, expiresAt,
        maxBranches, maxUsers, signedPreview, payload, note, createdBy: actor, createdAt: now, revokedAt: null,
      },
    };
  }

  function listLicenses(limit = 100) {
    return stmt.listLicenses.all(Math.min(300, Math.max(1, safeInt(limit, 100)))).map((r) => {
      let payload = {};
      try { payload = JSON.parse(r.payload_json || '{}'); } catch { payload = {}; }
      return {
        id: r.id,
        storeCode: r.store_code || '',
        shopName: r.shop_name,
        plan: r.plan,
        status: r.status,
        days: r.days,
        expiresAt: r.expires_at,
        maxBranches: r.max_branches ?? null,
        maxUsers: r.max_users ?? null,
        signedPreview: r.signed_preview || '',
        payload,
        note: r.note || '',
        createdBy: r.created_by || 'hq-admin',
        createdAt: r.created_at,
        revokedAt: r.revoked_at || null,
      };
    });
  }

  function revokeLicense(id, actor = 'hq-admin') {
    const existing = stmt.getLicenseById.get(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    stmt.revokeLicense.run(now, id);
    audit(actor, 'license.revoke', id, { storeCode: existing.store_code, shopName: existing.shop_name });
    return { ok: true, id, status: 'revoked', revokedAt: now };
  }

  return {
    kind: 'sqlite-wal',
    dbPath,
    createInstance,
    updateInstance,
    rotateToken,
    deleteInstance,
    authenticateInstance,
    recordHeartbeat,
    listInstances,
    getInstanceDetail,
    getOverview,
    queueCommand,
    listErrors,
    resolveError,
    createBroadcast,
    listBroadcasts,
    deleteBroadcast,
    listAudit,
    recordLicense,
    listLicenses,
    revokeLicense,
    close() {
      try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* ignore */ }
      try { db.close(); } catch { /* ignore */ }
    },
  };
}
