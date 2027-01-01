// HTTP routes for the professional revenue-driving CRM & Sales Growth suite.
import { send, readJson } from './http.js';
import { recordAudit } from './audit-shifts.js';
import {
  CAMPAIGN_TEMPLATES,
  computeCampaignRoi,
  computeCrossSellPairs,
  computeRfmSegments,
  createCampaign,
  ensureCrmGrowthState,
  getCustomer360,
  getGrowthOverview,
  recordLoyaltyEntry,
  saveCrmTask,
  setCustomerConsent,
} from './crm-growth.js';

export function createCrmGrowthRoutes({ data, save }) {
  ensureCrmGrowthState(data);

  return async function handleCrmGrowth(req, res, url, p, method, who) {
    if (!p.startsWith('/api/crm/growth/')) return false;
    const owner = who === 'owner';
    const canCrm = owner || (req.perms || []).some((x) => ['crm', 'customers', 'sell'].includes(x));
    const canManage = owner || (req.perms || []).includes('crm');
    if (!canCrm) return send(res, 403, { error: 'صلاحية العملاء أو المبيعات مطلوبة' });
    const actor = req.actor || who;
    let m;

    if (p === '/api/crm/growth/overview' && method === 'GET') {
      return send(res, 200, getGrowthOverview(data));
    }

    if (p === '/api/crm/growth/segments' && method === 'GET') {
      const seg = url.searchParams.get('segment') || '';
      const q = String(url.searchParams.get('q') || '')
        .trim()
        .toLowerCase();
      const resData = computeRfmSegments(data);
      let customers = resData.customers;
      if (seg && seg !== 'all') customers = customers.filter((c) => c.segment === seg);
      if (q) {
        customers = customers.filter(
          (c) =>
            String(c.name || '')
              .toLowerCase()
              .includes(q) ||
            String(c.phone || '').includes(q) ||
            String(c.code || '')
              .toLowerCase()
              .includes(q)
        );
      }
      return send(res, 200, { ...resData, customers });
    }

    if (p === '/api/crm/growth/cross-sell' && method === 'GET') {
      const raw = String(url.searchParams.get('productIds') || '').trim();
      const productIds = raw
        ? raw
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean)
        : [];
      const limit = Math.min(12, Math.max(1, Number(url.searchParams.get('limit')) || 4));
      return send(res, 200, { items: computeCrossSellPairs(data, { productIds, limit }) });
    }

    if ((m = p.match(/^\/api\/crm\/growth\/customer\/([\w-]+)$/)) && method === 'GET') {
      const profile = getCustomer360(data, m[1]);
      if (!profile) return send(res, 404, { error: 'العميل غير موجود' });
      return send(res, 200, profile);
    }

    if (p === '/api/crm/growth/consent' && method === 'POST') {
      if (!canManage) return send(res, 403, { error: 'للمالك أو مسؤول العملاء فقط' });
      const b = await readJson(req);
      const out = setCustomerConsent(data, {
        partyId: b.partyId || '',
        phone: b.phone || '',
        marketingConsent: b.marketingConsent,
        reason: b.reason || '',
        actor,
      });
      if (out.error) return send(res, out.status || 400, { error: out.error });
      recordAudit(data, {
        action: out.consent.marketingConsent ? 'crm.consent.grant' : 'crm.consent.revoke',
        entity: 'party',
        entityId: out.consent.partyId || out.consent.phoneKey,
        actor,
        after: { marketingConsent: out.consent.marketingConsent },
      });
      save({ catalog: false });
      return send(res, 200, out);
    }

    if (p === '/api/crm/growth/loyalty/adjust' && method === 'POST') {
      if (!owner) return send(res, 403, { error: 'تعديل رصيد النقاط للمالك فقط' });
      const b = await readJson(req);
      const out = recordLoyaltyEntry(data, {
        partyId: b.partyId,
        delta: b.delta,
        kind: b.kind || 'adjust',
        ref: b.ref || '',
        note: b.note || '',
        actor,
        idempotencyKey: b.idempotencyKey || '',
      });
      if (out.error) return send(res, out.status || 400, { error: out.error, code: out.code });
      recordAudit(data, {
        action: 'crm.loyalty.adjust',
        entity: 'party',
        entityId: b.partyId,
        actor,
        after: { delta: b.delta, balanceAfter: out.balanceAfter },
      });
      save({ catalog: false });
      return send(res, 200, out);
    }

    if (p === '/api/crm/growth/templates' && method === 'GET') {
      return send(res, 200, { templates: CAMPAIGN_TEMPLATES });
    }

    if (p === '/api/crm/growth/campaigns' && method === 'GET') {
      const campaigns = data.crmCampaigns.map((c) => ({
        ...c,
        roi: computeCampaignRoi(data, c),
      }));
      return send(res, 200, { campaigns, templates: CAMPAIGN_TEMPLATES });
    }

    if (p === '/api/crm/growth/campaigns' && method === 'POST') {
      if (!canManage) return send(res, 403, { error: 'للمالك أو مسؤول العملاء فقط' });
      const b = await readJson(req);
      const out = createCampaign(data, b, actor);
      if (out.error || !out.campaign) return send(res, out.status || 400, { error: out.error || 'تعذر إنشاء الحملة' });
      recordAudit(data, {
        action: 'crm.campaign.create',
        entity: 'crm_campaign',
        entityId: out.campaign.id,
        actor,
        after: { title: out.campaign.title, segment: out.campaign.segment, count: out.campaign.recipients.length },
      });
      save({ catalog: false });
      return send(res, 201, out);
    }

    if (p === '/api/crm/growth/tasks' && method === 'GET') {
      const tasks = data.crmTasks.map((t) => {
        const party = t.partyId ? data.parties.find((x) => x.id === t.partyId) : null;
        return { ...t, partyName: party?.name || '', phone: party?.phone || '' };
      });
      return send(res, 200, { tasks });
    }

    if (p === '/api/crm/growth/tasks' && method === 'POST') {
      if (!canManage) return send(res, 403, { error: 'للمالك أو مسؤول العملاء فقط' });
      const b = await readJson(req);
      const out = saveCrmTask(data, b, actor);
      if (out.error) return send(res, out.status || 400, { error: out.error });
      save({ catalog: false });
      return send(res, 201, out);
    }

    if ((m = p.match(/^\/api\/crm\/growth\/tasks\/([\w-]+)$/)) && (method === 'PUT' || method === 'PATCH')) {
      if (!canManage) return send(res, 403, { error: 'للمالك أو مسؤول العملاء فقط' });
      const existing = data.crmTasks.find((t) => t.id === m[1]);
      if (!existing) return send(res, 404, { error: 'المهمة غير موجودة' });
      const b = await readJson(req);
      const out = saveCrmTask(data, b, actor, existing);
      if (out.error) return send(res, out.status || 400, { error: out.error });
      save({ catalog: false });
      return send(res, 200, out);
    }

    return send(res, 404, { error: 'Not found' });
  };
}
