// Authenticated PostgreSQL (Cloud SQL) query routes for low-memory reporting & pagination.
// Database modules are imported lazily so standalone desktop builds run with zero node_modules.
import { resolveShopTimeZone, todayIn } from './day.js';
import { reconcileTotals, summarizeSnapshotTotals } from './pg-reconcile.js';

export function isPgEnvReady(env = process.env) {
  return Boolean(env['SQL_HOST'] && env['SQL_USER'] && env['SQL_PASSWORD'] && env['SQL_DB_NAME']);
}

export function createPgHandlers({ data, send, env = process.env }) {
  return async function handlePg(req, res, url, p, method, who) {
    if (!p.startsWith('/api/pg/')) return false;
    if (who !== 'owner') {
      return send(res, 403, { error: 'PostgreSQL endpoints are restricted to the owner.' });
    }
    if (!isPgEnvReady(env)) {
      return send(res, 503, { error: 'PostgreSQL is not configured in this environment.' });
    }

    const {
      ensureTenant,
      getDashboardSummaryPg,
      getOrCreateUser,
      getPgTotalsForReconciliation,
      listExpiringBatchesPg,
      listSalesPagePg,
    } = await import('./db/repository.ts');

    const authHeader = String(req.headers.authorization || '');
    if (authHeader.startsWith('Bearer ')) {
      try {
        const { verifyBearerRequest } = await import('./lib/firebase-admin.ts');
        const decoded = await verifyBearerRequest(authHeader);
        if (decoded?.uid) {
          await getOrCreateUser(decoded.uid, decoded.email || '');
        }
      } catch (e) {
        console.error('Optional Firebase user sync skipped:', e?.message || e);
      }
    }

    const tz = resolveShopTimeZone(data);
    const slug =
      String(env.TENANT_SLUG || 'default')
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '')
        .slice(0, 32) || 'default';

    try {
      if (p === '/api/pg/sync-snapshot' && method === 'POST') {
        const { syncSnapshotToPostgres } = await import('./db/sync-snapshot.ts');
        const result = await syncSnapshotToPostgres(data, { slug });
        return send(res, 200, result);
      }

      const tenant = await ensureTenant(slug, String(data?.settings?.shopName || 'Dukkan ERP'), tz);

      if (p === '/api/pg/reconcile' && (method === 'POST' || method === 'GET')) {
        const local = summarizeSnapshotTotals(data);
        const remote = await getPgTotalsForReconciliation(tenant.id);
        return send(res, 200, { tenantId: tenant.id, slug, ...reconcileTotals(local, remote) });
      }

      if (p === '/api/pg/dashboard' && method === 'GET') {
        const todayDay = todayIn(tz);
        const summary = await getDashboardSummaryPg(tenant.id, todayDay, todayDay.slice(0, 7));
        return send(res, 200, { tenantId: tenant.id, timeZone: tz, todayDay, ...summary });
      }

      if (p === '/api/pg/sales' && method === 'GET') {
        const page = Number(url.searchParams.get('page') || 1);
        const pageSize = Number(url.searchParams.get('pageSize') || 50);
        const paged = await listSalesPagePg(tenant.id, { page, pageSize });
        return send(res, 200, paged);
      }

      if (p === '/api/pg/expiring' && method === 'GET') {
        const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days') || 14)));
        const cutoff = todayIn(tz, days);
        const items = await listExpiringBatchesPg(tenant.id, cutoff);
        return send(res, 200, { cutoffDay: cutoff, items });
      }

      return send(res, 404, { error: 'PostgreSQL route not found' });
    } catch (error) {
      console.error('[pg-route]', error);
      return send(res, 500, { error: 'Database query failed. Please try again later.' });
    }
  };
}
