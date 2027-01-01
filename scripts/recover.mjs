#!/usr/bin/env node
// Last resort when the database is damaged. STOP THE SERVER FIRST.
//   node scripts/recover.mjs <dataDir> [--force]
// Moves the damaged files aside (never deletes) and restores the newest backup that verifies.
import fs from 'node:fs';
import path from 'node:path';
import { listSnapshots, verifySnapshot } from '../src/backups-helper.js';

const dataDir = path.resolve(process.argv[2] || './data');
const db = path.join(dataDir, 'dukkan.db');

async function healthy() {
  if (!fs.existsSync(db)) return false;
  const { DatabaseSync } = await import('node:sqlite');
  let handle;
  try {
    handle = new DatabaseSync(db);
    return Object.values(handle.prepare('PRAGMA quick_check').get())[0] === 'ok';
  } catch (e) {
    if (/locked|busy/i.test(e.message)) throw new Error('The server is still running. Stop it first.');
    return false;
  } finally {
    try { handle?.close(); } catch { /* ignore */ }
  }
}

if (await healthy() && !process.argv.includes('--force')) {
  console.log('Database is healthy. Nothing to do (use --force to roll back to the last backup anyway).');
  process.exit(0);
}
const backups = path.join(dataDir, 'backups');
const good = listSnapshots(backups).map((b) => verifySnapshot(backups, b.file)).find((v) => v.ok);
if (!good) {
  console.error('No valid backup found. Nothing was changed.');
  process.exit(1);
}
const aside = path.join(dataDir, `damaged-${new Date().toISOString().replace(/[:.]/g, '-')}`);
fs.mkdirSync(aside);
for (const name of ['dukkan.db', 'dukkan.db-wal', 'dukkan.db-shm', 'dukkan.json']) {
  const from = path.join(dataDir, name);
  if (fs.existsSync(from)) fs.renameSync(from, path.join(aside, name));
}
fs.copyFileSync(good.path, path.join(dataDir, 'dukkan.json'));
console.log(`Restored ${good.file} (${good.products} products, ${good.sales} sales). Old files are in ${aside}`);
console.log('Anything entered after that backup is not included. Start the server now.');
