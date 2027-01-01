import path from 'node:path';
import { createSaasServer } from './src/saas-server.js';
import { VERSION } from './src/http.js';

if (!process.env.NODE_ENV) process.env.NODE_ENV = 'production';
const port = Number(process.env.PORT) || 3000;
const dataDir = path.resolve(process.env.DATA_DIR || './data');
const saasMode = process.env.SAAS_MODE === 'true';

let app;
try {
  app = createSaasServer({ dataDir });
} catch (error) {
  // The usual causes: the data folder is locked by another Dukkan process, or the database is damaged.
  console.error(`[startup] ${error.message}`);
  process.exit(1);
}
const actual = await app.start(port);
console.log(`Dukkan ${VERSION} is running on http://localhost:${actual}  (data: ${dataDir}, storage: ${app.store.kind}${saasMode ? ', mode: SAAS' : ''})`);

let stopping = false;
async function shutdown(reason, code = 0) {
  if (stopping) return;
  stopping = true;
  console.log(`[${reason}] saving and shutting down...`);
  const guard = setTimeout(() => process.exit(1), 10_000); // never hang a restart
  guard.unref();
  try { await app.stop(); } catch (error) { console.error('[shutdown]', error.message); code = 1; }
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => shutdown(sig));
if (process.env.DUKKAN_DESKTOP_STDIN_SHUTDOWN === '1') {
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    if (String(chunk || '').includes('shutdown')) shutdown('DESKTOP');
  });
  process.stdin.on('end', () => shutdown('DESKTOP_EOF'));
  process.stdin.resume();
}
process.on('unhandledRejection', (error) => console.error('[unhandledRejection]', error));
// State is saved before exiting so the supervisor (Docker, systemd) restarts into a clean state.
process.on('uncaughtException', (error) => { console.error('[uncaughtException]', error); shutdown('uncaughtException', 1); });
