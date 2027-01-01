#!/usr/bin/env node
// Verified restore & decryption CLI for Dukkan ERP backups (.json or AES-256-GCM .json.enc).
//
// Usage:
//   BACKUP_ENCRYPTION_KEY="your-secret" node scripts/restore-backup.mjs --file backups-export/dukkan-....json.enc --data-dir ./data
//   node scripts/restore-backup.mjs --file backups-export/dukkan-....json --verify-only
import fs from 'node:fs';
import path from 'node:path';
import { createStore } from '../src/store.js';
import { sha256Hex, decryptSnapshotPayload, writeSnapshot } from '../src/backups-helper.js';

function verifyAdjacentSha256(filePath) {
  const baseName = path.basename(filePath);
  const prefix = baseName.replace(/\.(json\.enc|json|db)$/, '');
  const shaPath = path.join(path.dirname(filePath), `${prefix}.sha256`);
  if (!fs.existsSync(shaPath)) return { checked: false, ok: true };
  const lines = fs.readFileSync(shaPath, 'utf8').split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    const m = line.match(/^([a-f0-9]{64})\s+(.+)$/i);
    if (m && m[2].trim() === baseName) {
      const actual = sha256Hex(fs.readFileSync(filePath));
      if (actual.toLowerCase() !== m[1].toLowerCase()) {
        return { checked: true, ok: false, expected: m[1], actual };
      }
      return { checked: true, ok: true, sha256: actual };
    }
  }
  return { checked: false, ok: true };
}

/**
 * Verifies and optionally restores a plaintext or AES-256-GCM encrypted backup snapshot.
 * @param {{ filePath: string, dataDir?: string, encryptionKey?: string, verifyOnly?: boolean, storageBackend?: string }} opts
 */
export function restoreBackupFile({
  filePath,
  dataDir = process.env.DATA_DIR || 'data',
  encryptionKey = process.env.BACKUP_ENCRYPTION_KEY || '',
  verifyOnly = false,
  storageBackend = process.env.DUKKAN_STORAGE,
}) {
  const absFile = path.resolve(String(filePath || ''));
  if (!absFile || !fs.existsSync(absFile)) {
    throw new Error(`Backup file not found: ${absFile}`);
  }
  const shaCheck = verifyAdjacentSha256(absFile);
  if (!shaCheck.ok) {
    throw new Error(`Backup integrity check failed (SHA-256 mismatch for ${path.basename(absFile)}).`);
  }

  const rawText = fs.readFileSync(absFile, 'utf8');
  const isEncrypted = absFile.endsWith('.json.enc');
  let plainJson = rawText;
  if (isEncrypted) {
    const secret = String(encryptionKey || '').trim();
    if (!secret) {
      throw new Error('Encrypted backup requires BACKUP_ENCRYPTION_KEY environment variable.');
    }
    plainJson = decryptSnapshotPayload(rawText, secret);
  }

  let parsed = null;
  try {
    parsed = JSON.parse(plainJson);
  } catch {
    throw new Error('Backup payload is not valid JSON after reading/decrypting.');
  }
  const schemaOk = Boolean(
    parsed
    && typeof parsed === 'object'
    && parsed.meta
    && parsed.meta.secret
    && Array.isArray(parsed.products)
    && Array.isArray(parsed.sales)
  );
  if (!schemaOk) {
    throw new Error('Backup file does not match a valid Dukkan ERP snapshot schema.');
  }

  const summary = {
    ok: true,
    file: path.basename(absFile),
    encrypted: isEncrypted,
    sha256Verified: shaCheck.checked,
    productsCount: parsed.products.length,
    salesCount: parsed.sales.length,
    verifyOnly: Boolean(verifyOnly),
    restoredTo: null,
    safetyBackupFile: null,
  };

  if (verifyOnly) return summary;

  const absData = path.resolve(dataDir);
  fs.mkdirSync(absData, { recursive: true });
  const store = createStore(absData, { backend: storageBackend });
  try {
    const existing = store.load();
    if (existing) {
      summary.safetyBackupFile = writeSnapshot(path.join(absData, 'backups'), existing, 'before-restore');
    }
    store.save(parsed);
    const integrity = store.integrity();
    if (!integrity.ok) {
      throw new Error(`Post-restore integrity check failed: ${integrity.detail}`);
    }
    summary.restoredTo = absData;
    return summary;
  } finally {
    store.close();
  }
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isCli) {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : '';
  };
  const filePath = flag('--file');
  const dataDir = flag('--data-dir') || process.env.DATA_DIR || 'data';
  const verifyOnly = args.includes('--verify-only');
  const wantJson = args.includes('--json');
  if (!filePath) {
    console.error('Usage: node scripts/restore-backup.mjs --file <path.json|path.json.enc> [--data-dir ./data] [--verify-only] [--json]');
    process.exit(1);
  }
  try {
    const res = restoreBackupFile({
      filePath,
      dataDir,
      encryptionKey: process.env.BACKUP_ENCRYPTION_KEY || '',
      verifyOnly,
      storageBackend: process.env.DUKKAN_STORAGE,
    });
    if (wantJson) {
      console.log(JSON.stringify(res, null, 2));
    } else if (res.verifyOnly) {
      console.log(`[OK] Verified ${res.file}${res.encrypted ? ' (decrypted AES-256-GCM)' : ''}: ${res.productsCount} products, ${res.salesCount} sales`);
    } else {
      console.log(`[OK] Restored ${res.file} to ${res.restoredTo} (${res.productsCount} products, ${res.salesCount} sales)`);
      if (res.safetyBackupFile) console.log(`     Pre-restore safety copy: ${res.safetyBackupFile}`);
    }
  } catch (err) {
    console.error(`[FAIL] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
