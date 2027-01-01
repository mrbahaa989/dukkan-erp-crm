// Unified HTTP server wrapping the default Dukkan store AND the multi-tenant SaaS gateway.
// - On `/` (when SAAS_MODE !== 'true'), serves the default single-store instance identically to before.
// - On `/signup`, `/admin`, `/api/saas/*`, and `/t/<slug>/*` (or <slug>.SAAS_BASE_DOMAIN),
//   routes to the isolated database-per-tenant SaaS control plane.
// - When SAAS_MODE=true, initializes the SaaS registry at boot and serves the SaaS landing page at `/`.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { createSaasManager } from './saas-manager.js';
import { createSaasRouter } from './saas-routes.js';
import { send } from './http.js';

const PUB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

function isPotentialSaasRequest(req, env) {
  // A single shop must not expose the platform pages: they let a stranger create tenants on this machine.
  if (env.SAAS_MODE !== 'true' && !env.SAAS_ADMIN_KEY) return false;
  const rawUrl = req.url || '/';
  const pathname = rawUrl.split('?')[0];
  if (
    pathname === '/signup'
    || pathname === '/admin'
    || pathname.startsWith('/api/saas/')
    || pathname.startsWith('/api/hq/')
    || pathname === '/t'
    || pathname.startsWith('/t/')
  ) {
    return true;
  }
  if (env.SAAS_MODE === 'true' && pathname === '/') return true;
  const baseDomain = String(env.SAAS_BASE_DOMAIN || '').trim().toLowerCase();
  if (baseDomain) {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().split(':')[0].toLowerCase();
    if (host.endsWith(`.${baseDomain}`)) return true;
  }
  return false;
}

/**
 * @param {{ dataDir?: string, env?: NodeJS.ProcessEnv, setupToken?: string }} [opts]
 */
export function createSaasServer({ dataDir, env = process.env, setupToken = env.SETUP_TOKEN || '' } = {}) {
  const rootApp = env.SAAS_MODE === 'true' ? null : createApp({ dataDir, env, setupToken });
  let manager = null;
  let handleSaas = null;

  const ensureSaas = () => {
    if (!manager) {
      manager = createSaasManager({ dataDir, env });
      handleSaas = createSaasRouter({ manager, pubDir: PUB, env });
    }
    return handleSaas;
  };

  if (env.SAAS_MODE === 'true') {
    ensureSaas();
  }

  const fallbackApp = () => {
    if (rootApp) return rootApp;
    return null;
  };

  // Keep connections open longer than a reverse proxy does, and drop clients that send headers too slowly.
  const server = http.createServer((req, res) => {
    res.setHeader('permissions-policy', 'camera=(self), microphone=(), geolocation=(self), payment=(), usb=()');
    res.setHeader('cross-origin-opener-policy', 'same-origin-allow-popups');
    if (req.headers['x-forwarded-proto'] === 'https' || /** @type {any} */ (req.socket).encrypted) {
      res.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }

    const dispatch = async () => {
      if (isPotentialSaasRequest(req, env)) {
        const handled = await ensureSaas()(req, res);
        if (handled) return;
      }
      const app = fallbackApp();
      if (app) {
        await app.handleRequest(req, res);
        return;
      }
      // In strict SAAS_MODE, serve static files from public/ for landing/signup/admin assets
      const saasHandler = ensureSaas();
      if (await saasHandler(req, res)) return;
      const { serveStatic } = await import('./http.js');
      const pathname = (req.url || '/').split('?')[0];
      if (pathname && pathname !== '/') {
        serveStatic(res, pathname);
        return;
      }
      return send(res, 404, 'Not found');
    };

    dispatch().catch((err) => {
      const status = err.status || 500;
      if (status === 500) console.error('[http]', err);
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'Internal error' : err.message });
    });
  });

  server.headersTimeout = 20_000;
  server.requestTimeout = 120_000;
  server.keepAliveTimeout = 65_000;

  return {
    server,
    rootApp,
    get saasManager() { return manager; },
    get store() { return rootApp ? rootApp.store : { kind: 'saas-multi-tenant' }; },
    async start(port, host = process.env.HOST || '0.0.0.0') {
      await new Promise((r) => server.listen(Number(port), host, () => r(undefined)));
      const addr = server.address();
      return typeof addr === 'object' && addr ? addr.port : Number(port);
    },
    async stop() {
      const closed = new Promise((r) => server.close(r));
      server.closeIdleConnections?.();
      await closed;
      if (manager) await manager.stopAll();
      if (rootApp) await rootApp.stop();
    },
  };
}
