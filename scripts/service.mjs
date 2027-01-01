#!/usr/bin/env node
// Runs server.js unattended: reads config.env, keeps a log, restarts the server if it dies.
// Used by the Windows installer:  node scripts/service.mjs <path-to-config.env>
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const configFile = process.argv[2];
const config = {};
if (configFile) {
  for (const line of fs.readFileSync(configFile, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=(.*)$/);
    if (m) config[m[1]] = m[2].trim();
  }
}
const logDir = config.LOG_DIR || path.join(ROOT, 'logs');
fs.mkdirSync(logDir, { recursive: true });
const logFile = path.join(logDir, 'server.log');

function log(chunk) {
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 5 * 1024 * 1024) fs.renameSync(logFile, `${logFile}.1`);
    fs.appendFileSync(logFile, chunk);
  } catch { /* a full or locked log must never stop the shop */ }
}

async function runDailyBackup() {
  if (!config.DATA_DIR) return;
  try {
    const { runScheduledBackup } = await import('./scheduled-backup.mjs');
    const result = runScheduledBackup({
      dataDir: config.DATA_DIR,
      backupDir: config.BACKUP_DIR || path.join(path.dirname(config.DATA_DIR), 'backups'),
      offsiteDir: config.OFFSITE_DIR || config.BACKUP_MIRROR_DIR || '',
      retentionCount: Number(config.RETENTION_COUNT || 14),
      storageBackend: config.DUKKAN_STORAGE,
    });
    log(`[backup] ${new Date().toISOString()} ok ${result.prefix} (${result.files.length} files)\n`);
  } catch (err) {
    log(`[backup] ${new Date().toISOString()} failed ${err.message}\n`);
  }
}

function msUntilNextBackup() {
  const now = new Date();
  const next = new Date(now);
  next.setHours(3, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return next.getTime() - now.getTime();
}

function scheduleDailyBackup() {
  if (!config.DATA_DIR) return;
  const schedule = () => {
    runDailyBackup();
    setTimeout(schedule, 24 * 60 * 60 * 1000).unref();
  };
  setTimeout(schedule, msUntilNextBackup()).unref();
  runDailyBackup();
}

function scheduleHealthMonitor() {
  const port = Number(config.PORT || 3000);
  const host = String(config.HOST || '127.0.0.1');
  const healthHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  setInterval(async () => {
    try {
      const response = await fetch(`http://${healthHost}:${port}/health`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } catch (err) {
      log(`[health] ${new Date().toISOString()} unhealthy ${err.message}\n`);
    }
  }, 60_000).unref();
}

let delay = 1000;
function start() {
  const startedAt = Date.now();
  // The stdin pipe closes if this process is killed; the server then saves and exits instead of lingering.
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, ...config, DUKKAN_DESKTOP_STDIN_SHUTDOWN: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', log);
  child.stderr.on('data', log);
  child.on('error', (e) => log(`[service] ${e.message}\n`));
  child.on('close', (code) => {
    delay = Date.now() - startedAt > 60_000 ? 1000 : Math.min(delay * 2, 60_000);
    log(`[service] ${new Date().toISOString()} server exited (${code}); restarting in ${delay / 1000}s\n`);
    setTimeout(start, delay);
  });
}
scheduleDailyBackup();
scheduleHealthMonitor();
start();
