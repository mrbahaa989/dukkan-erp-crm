// Enterprise telemetry, scale-readiness thresholds, and Prometheus metrics exporter.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { computeBackupHealth } from './backups-helper.js';
import { checkIntegrationsReadiness } from './integrations-readiness.js';
import { VERSION } from './http.js';

export const SCALE_THRESHOLDS = Object.freeze({
  salesMonitor: 50_000,
  salesScale: 150_000,
  productsMonitor: 10_000,
  productsScale: 25_000,
  heapMonitorMb: 512,
  heapScaleMb: 1024,
  dbMonitorMb: 256,
  dbScaleMb: 512,
});

function readDbSizeMb(dataDir) {
  if (!dataDir) return 0;
  try {
    const candidates = ['dukkan.sqlite', 'dukkan.db', 'dukkan.json'];
    let totalBytes = 0;
    for (const name of candidates) {
      const full = path.join(dataDir, name);
      if (fs.existsSync(full)) totalBytes += fs.statSync(full).size;
      const wal = `${full}-wal`;
      if (fs.existsSync(wal)) totalBytes += fs.statSync(wal).size;
    }
    return Math.round((totalBytes / 1048576) * 100) / 100;
  } catch {
    return 0;
  }
}

export function evaluateScaleStatus({ counts, memoryMb, dbSizeMb }) {
  const alerts = [];
  let level = 'healthy';
  const bump = (next, msg) => {
    alerts.push(msg);
    if (next === 'scale_recommended' || (next === 'monitor' && level === 'healthy')) level = next;
  };
  if (counts.sales >= SCALE_THRESHOLDS.salesScale)
    bump(
      'scale_recommended',
      'Sales volume exceeds single-node SQLite recommendation; consider archiving or PostgreSQL.'
    );
  else if (counts.sales >= SCALE_THRESHOLDS.salesMonitor)
    bump('monitor', 'High invoice volume; monitor memory and backup duration.');
  if (counts.products >= SCALE_THRESHOLDS.productsScale)
    bump('scale_recommended', 'Product catalog is very large; evaluate dedicated DB indexing.');
  else if (counts.products >= SCALE_THRESHOLDS.productsMonitor)
    bump('monitor', 'Large product catalog; keep catalog ETag caching enabled.');
  if (memoryMb.heapUsed >= SCALE_THRESHOLDS.heapScaleMb)
    bump('scale_recommended', 'Heap usage exceeds 1 GB; scale vertically or split tenants.');
  else if (memoryMb.heapUsed >= SCALE_THRESHOLDS.heapMonitorMb) bump('monitor', 'Heap usage exceeds 512 MB.');
  if (dbSizeMb >= SCALE_THRESHOLDS.dbScaleMb)
    bump('scale_recommended', 'Database size exceeds 512 MB; enable archival/external DB plan.');
  else if (dbSizeMb >= SCALE_THRESHOLDS.dbMonitorMb) bump('monitor', 'Database size exceeds 256 MB.');
  return { level, alerts };
}

export function buildDeepHealth({ data, dataDir, backupDir, env }) {
  const etaQ = Array.isArray(data?.etaQueue) ? data.etaQueue : [];
  const mem = process.memoryUsage();
  const memoryMb = {
    rss: Math.round(mem.rss / 1048576),
    heapUsed: Math.round(mem.heapUsed / 1048576),
    heapTotal: Math.round(mem.heapTotal / 1048576),
    external: Math.round(mem.external / 1048576),
  };
  const counts = {
    products: (data?.products || []).length,
    sales: (data?.sales || []).length,
    orders: (data?.orders || []).length,
    parties: (data?.parties || []).length,
    customers: (data?.storeCustomers || []).length,
    warehouses: (data?.warehouses || []).length,
    users: (data?.users || []).filter((u) => u && u.active !== false).length,
    whatsappOptOuts: (data?.whatsappOptOuts || []).length,
  };
  const dbSizeMb = readDbSizeMb(dataDir);
  const load = os.loadavg();
  const cpu = {
    cores: os.cpus().length,
    loadAvg1m: Math.round((load[0] || 0) * 100) / 100,
    loadAvg5m: Math.round((load[1] || 0) * 100) / 100,
  };
  const scale = evaluateScaleStatus({ counts, memoryMb, dbSizeMb });

  return {
    ok: true,
    version: VERSION,
    uptimeSec: Math.round(process.uptime()),
    checkedAt: new Date().toISOString(),
    memoryMb,
    cpu,
    db: { sizeMb: dbSizeMb, storage: String(env?.DUKKAN_STORAGE || 'sqlite') },
    scale,
    counts,
    etaQueue: {
      total: etaQ.length,
      queued: etaQ.filter((q) => q.status === 'queued').length,
      error: etaQ.filter((q) => q.status === 'error' || q.status === 'invalid').length,
    },
    backup: computeBackupHealth(backupDir),
    integrations: checkIntegrationsReadiness(env),
  };
}

export function formatPrometheusMetrics(snapshot) {
  const s = snapshot || {};
  const lines = [
    '# HELP dukkan_uptime_seconds Process uptime in seconds.',
    '# TYPE dukkan_uptime_seconds gauge',
    `dukkan_uptime_seconds ${Number(s.uptimeSec || 0)}`,
    '# HELP dukkan_memory_rss_bytes Resident set memory in bytes.',
    '# TYPE dukkan_memory_rss_bytes gauge',
    `dukkan_memory_rss_bytes ${Math.round(Number(s.memoryMb?.rss || 0) * 1048576)}`,
    '# HELP dukkan_memory_heap_used_bytes JS heap used in bytes.',
    '# TYPE dukkan_memory_heap_used_bytes gauge',
    `dukkan_memory_heap_used_bytes ${Math.round(Number(s.memoryMb?.heapUsed || 0) * 1048576)}`,
    '# HELP dukkan_db_size_mb SQLite/data file size in MB.',
    '# TYPE dukkan_db_size_mb gauge',
    `dukkan_db_size_mb ${Number(s.db?.sizeMb || 0)}`,
    '# HELP dukkan_records_total Record count by collection.',
    '# TYPE dukkan_records_total gauge',
    `dukkan_records_total{collection="products"} ${Number(s.counts?.products || 0)}`,
    `dukkan_records_total{collection="sales"} ${Number(s.counts?.sales || 0)}`,
    `dukkan_records_total{collection="orders"} ${Number(s.counts?.orders || 0)}`,
    `dukkan_records_total{collection="parties"} ${Number(s.counts?.parties || 0)}`,
    `dukkan_records_total{collection="customers"} ${Number(s.counts?.customers || 0)}`,
    `dukkan_records_total{collection="warehouses"} ${Number(s.counts?.warehouses || 0)}`,
    `dukkan_records_total{collection="users_active"} ${Number(s.counts?.users || 0)}`,
    '# HELP dukkan_eta_queue_total ETA invoice queue count by status.',
    '# TYPE dukkan_eta_queue_total gauge',
    `dukkan_eta_queue_total{status="queued"} ${Number(s.etaQueue?.queued || 0)}`,
    `dukkan_eta_queue_total{status="error"} ${Number(s.etaQueue?.error || 0)}`,
    '# HELP dukkan_backup_healthy Whether latest backup is healthy (1=yes, 0=no).',
    '# TYPE dukkan_backup_healthy gauge',
    `dukkan_backup_healthy ${s.backup?.ok ? 1 : 0}`,
    '# HELP dukkan_scale_status Scale readiness indicator (0=healthy, 1=monitor, 2=scale_recommended).',
    '# TYPE dukkan_scale_status gauge',
    `dukkan_scale_status ${s.scale?.level === 'scale_recommended' ? 2 : s.scale?.level === 'monitor' ? 1 : 0}`,
    '',
  ];
  return lines.join('\n');
}
