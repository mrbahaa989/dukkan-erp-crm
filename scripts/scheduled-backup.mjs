#!/usr/bin/env node
// Automated backup runner for Dukkan ERP with integrity check, SHA-256 manifest,
// optional off-server copy directory, and retention pruning.
//
// Usage:
//   DATA_DIR=./data BACKUP_DIR=./backups-export OFFSITE_DIR=/mnt/drive/dukkan RETENTION_COUNT=14 node scripts/scheduled-backup.mjs
// Optional flag:
//   --json   Print structured JSON result to stdout.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createStore } from '../src/store.js';
import { encryptSnapshotPayload, sendMonitoringAlert } from '../src/backups-helper.js';

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function listBackupPrefixes(dir) {
  if (!fs.existsSync(dir)) return [];
  const names = fs.readdirSync(dir);
  const prefixes = new Set();
  for (const name of names) {
    const m = name.match(/^(dukkan-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-[a-f0-9]{4})?)\.(json(?:\.enc)?|db|sha256)$/);
    if (m) prefixes.add(m[1]);
  }
  return [...prefixes].sort();
}

function pruneOldBackups(dir, keepCount) {
  const keep = Math.max(1, Math.floor(Number(keepCount) || 14));
  const prefixes = listBackupPrefixes(dir);
  const removed = [];
  while (prefixes.length > keep) {
    const oldest = prefixes.shift();
    for (const ext of ['.json', '.json.enc', '.db', '.sha256']) {
      const target = path.resolve(dir, `${oldest}${ext}`);
      if (target.startsWith(path.resolve(dir) + path.sep) && fs.existsSync(target)) {
        fs.rmSync(target, { force: true });
      }
    }
    removed.push(oldest);
  }
  return removed;
}

export function runScheduledBackup({
  dataDir = process.env.DATA_DIR || 'data',
  backupDir = process.env.BACKUP_DIR || 'backups-export',
  offsiteDir = process.env.OFFSITE_DIR || '',
  retentionCount = Number(process.env.RETENTION_COUNT || 14),
  storageBackend = process.env.DUKKAN_STORAGE,
  encryptionKey = process.env.BACKUP_ENCRYPTION_KEY || '',
} = {}) {
  const absData = path.resolve(dataDir);
  const absBackup = path.resolve(backupDir);
  const absOffsite = offsiteDir ? path.resolve(offsiteDir) : '';
  const keep = Math.max(1, Math.floor(Number(retentionCount) || 14));
  const cleanKey = String(encryptionKey || '').trim();

  fs.mkdirSync(absBackup, { recursive: true });
  const store = createStore(absData, { backend: storageBackend });
  try {
    const integrity = store.integrity();
    if (!integrity.ok) {
      throw new Error(`Database integrity check failed (${store.kind}): ${integrity.detail}`);
    }
    const data = store.load();
    if (!data) {
      throw new Error(`No data found in ${absData}`);
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const suffix = crypto.randomBytes(2).toString('hex');
    const prefix = `dukkan-${stamp}-${suffix}`;
    const serialized = JSON.stringify(data);
    const encrypted = Boolean(cleanKey);
    const jsonPath = path.join(absBackup, `${prefix}.${encrypted ? 'json.enc' : 'json'}`);
    const dbPath = path.join(absBackup, `${prefix}.db`);
    const manifestPath = path.join(absBackup, `${prefix}.sha256`);

    fs.writeFileSync(jsonPath, encrypted ? encryptSnapshotPayload(serialized, cleanKey) : serialized, 'utf8');
    const files = [jsonPath];
    if (store.kind === 'sqlite' && !encrypted) {
      store.snapshotTo(dbPath);
      files.push(dbPath);
    }

    const checksums = {};
    for (const f of files) {
      checksums[path.basename(f)] = sha256File(f);
    }
    const manifestLines = Object.entries(checksums).map(([name, sum]) => `${sum}  ${name}`);
    fs.writeFileSync(manifestPath, `${manifestLines.join('\n')}\n`, 'utf8');
    files.push(manifestPath);

    let offsiteFiles = [];
    let prunedOffsite = [];
    if (absOffsite) {
      fs.mkdirSync(absOffsite, { recursive: true });
      for (const f of files) {
        const dest = path.join(absOffsite, path.basename(f));
        fs.copyFileSync(f, dest);
        offsiteFiles.push(dest);
      }
      prunedOffsite = pruneOldBackups(absOffsite, keep);
    }

    const prunedLocal = pruneOldBackups(absBackup, keep);
    return {
      ok: true,
      storage: store.kind,
      encrypted,
      prefix,
      integrity: integrity.detail,
      productsCount: Array.isArray(data.products) ? data.products.length : 0,
      salesCount: Array.isArray(data.sales) ? data.sales.length : 0,
      backupDir: absBackup,
      offsiteDir: absOffsite || null,
      files: files.map((f) => path.basename(f)),
      checksums,
      offsiteCopied: offsiteFiles.length,
      prunedLocal,
      prunedOffsite,
    };
  } finally {
    store.close();
  }
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isCli) {
  const wantJson = process.argv.includes('--json');
  const configIndex = process.argv.indexOf('--config');
  let cliConfig = {};
  if (configIndex >= 0 && process.argv[configIndex + 1]) {
    const configFile = path.resolve(process.argv[configIndex + 1]);
    if (!fs.existsSync(configFile)) {
      console.error(`[FAIL] Config file not found: ${configFile}`);
      process.exit(1);
    }
    for (const line of fs.readFileSync(configFile, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=(.*)$/);
      if (match) cliConfig[match[1]] = match[2].trim();
    }
  }
  const alertUrl = cliConfig.MONITOR_ALERT_WEBHOOK_URL || process.env.MONITOR_ALERT_WEBHOOK_URL || '';
  try {
    const configDataDir = cliConfig.DATA_DIR || process.env.DATA_DIR || 'data';
    const defaultBackupDir = cliConfig.DATA_DIR
      ? path.join(path.dirname(cliConfig.DATA_DIR), 'backups')
      : 'backups-export';
    const result = runScheduledBackup({
      dataDir: configDataDir,
      backupDir: cliConfig.BACKUP_DIR || process.env.BACKUP_DIR || defaultBackupDir,
      offsiteDir: cliConfig.OFFSITE_DIR || cliConfig.BACKUP_MIRROR_DIR || process.env.OFFSITE_DIR || '',
      retentionCount: Number(cliConfig.RETENTION_COUNT || process.env.RETENTION_COUNT || 14),
      storageBackend: cliConfig.DUKKAN_STORAGE || process.env.DUKKAN_STORAGE,
      encryptionKey: cliConfig.BACKUP_ENCRYPTION_KEY || process.env.BACKUP_ENCRYPTION_KEY || '',
    });
    if (wantJson) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`[OK] Backup ${result.prefix} (${result.storage}${result.encrypted ? ', encrypted' : ''}): ${result.productsCount} products, ${result.salesCount} sales`);
      console.log(`     Saved in: ${result.backupDir}`);
      if (result.offsiteDir) console.log(`     Copied to offsite: ${result.offsiteDir} (${result.offsiteCopied} files)`);
      if (result.prunedLocal.length) console.log(`     Pruned local: ${result.prunedLocal.length} old backup(s)`);
    }
  } catch (err) {
    console.error(`[FAIL] ${err.message}`);
    if (alertUrl) {
      await sendMonitoringAlert({
        url: alertUrl,
        event: 'backup.failed',
        payload: { message: err.message },
      });
    }
    process.exit(1);
  }
}
