// Entry point inside the Android app: argv[2] is the writable folder of the app.
import fs from 'node:fs';
import path from 'node:path';
import util from 'node:util';

const home = process.argv[2];
const logFile = path.join(home, 'server.log');
fs.writeFileSync(logFile, '');
for (const level of ['log', 'warn', 'error']) {
  console[level] = (...args) => { try { fs.appendFileSync(logFile, `${util.format(...args)}\n`); } catch { /* disk full */ } };
}
process.env.DATA_DIR = path.join(home, 'data');
process.env.TMPDIR = home;
process.env.PORT = '3000';
process.env.HOST = '0.0.0.0';
fs.mkdirSync(process.env.DATA_DIR, { recursive: true });
process.on('exit', (code) => console.log(`[exit ${code}]`));

try {
  await import('./server.js');
} catch (error) {
  console.error('[startup]', error.stack || error.message);
}
