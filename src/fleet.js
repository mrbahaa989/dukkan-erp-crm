// Reports this shop's health to the vendor's control panel and receives its signed subscription.
// Off unless FLEET_URL and FLEET_TOKEN are set. No customer names or invoice details are ever sent.
import { readKey, ensureLicenseMeta, licenseState } from './license.js';

const EVERY_MS = 10 * 60_000;

export function createFleet({ data, env, save, version, listBackups, read = readKey, fetchImpl = globalThis.fetch }) {
  const base = String(env.FLEET_URL || '').trim().replace(/\/+$/, '');
  const token = String(env.FLEET_TOKEN || '').trim();
  const enabled = Boolean(token) && /^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)(:|$))/.test(base);
  let timer = null, boot = null;

  function report() {
    const lic = licenseState(data, Date.now(), env);
    const dayAgo = Date.now() - 864e5;
    return {
      storeCode: data.settings?.storeCode || '',
      shopName: String(data.settings?.businessName || data.settings?.shopName || '').slice(0, 100),
      version,
      uptimeSec: Math.round(process.uptime()),
      lastBackupAt: listBackups()[0]?.at || null,
      license: { status: lic.status, daysLeft: lic.daysLeft ?? null },
      stats: env.FLEET_STATS === 'false' ? null : {
        sales24h: (data.sales || []).filter((s) => !s.refunded && Date.parse(s.at || '') > dayAgo).length,
        reps: (data.reps || []).filter((r) => r.active !== false).length,
      },
    };
  }

  function apply(answer) {
    let changed = false;
    data.revokedLicenseIds ||= [];
    for (const id of answer.revokedIds || []) {
      if (typeof id === 'string' && !data.revokedLicenseIds.includes(id)) { data.revokedLicenseIds.push(id); changed = true; }
    }
    const key = String(answer.licenseKey || '');
    const parsed = key && key !== data.license?.key ? read(key) : null;
    // Only a correctly signed key made for this shop is accepted.
    if (parsed && String(parsed.storeCode).toUpperCase() === String(data.settings?.storeCode).toUpperCase() && !data.revokedLicenseIds.includes(parsed.id)) {
      data.license = { key, activatedAt: new Date().toISOString() };
      changed = true;
    }
    if (changed) { ensureLicenseMeta(data, Date.now(), env); save(); }
    return changed;
  }

  async function beat() {
    if (!enabled) return false;
    const res = await fetchImpl(`${base}/beat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(report()),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`panel answered ${res.status}`);
    return apply(await res.json());
  }

  const tick = () => beat().catch((e) => console.error('fleet report failed:', e.message));
  return {
    enabled,
    beat,
    start() {
      if (!enabled) return;
      boot = setTimeout(tick, 5000);
      timer = setInterval(tick, EVERY_MS);
      boot.unref();
      timer.unref();
    },
    stop() { clearTimeout(boot); clearInterval(timer); },
  };
}
