// LAN discovery helpers for multi-device same-shop POS access & QR pairing links.
import os from 'node:os';

const VIRTUAL_IFACE_RE = /(vethernet|hyper-v|vmware|vmnet|virtualbox|vbox|docker|br-|veth|wsl|tun|tap|tailscale|zerotier|hamachi|bluetooth|npcap|loopback)/i;

function isPrivateLanIpv4(ip) {
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(ip)) return 3;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(ip)) return 2;
  const m = ip.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return 1;
  }
  return 0;
}

export function isLoopbackHost(rawHost) {
  let h = String(rawHost || '').trim().toLowerCase();
  if (!h) return true;
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    if (end > 0) h = h.slice(1, end);
  } else if (h.includes(':') && h.indexOf(':') === h.lastIndexOf(':')) {
    h = h.split(':')[0];
  }
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h === '::') return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
  return false;
}

export function getRequestPort(req, fallback = 3000) {
  const localPort = Number(req?.socket?.localPort);
  if (Number.isInteger(localPort) && localPort > 0 && localPort < 65536) return localPort;
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim();
  const portMatch = host.match(/:(\d{1,5})$/);
  if (portMatch) {
    const p = Number(portMatch[1]);
    if (p > 0 && p < 65536) return p;
  }
  const envPort = Number(process.env.PORT);
  if (Number.isInteger(envPort) && envPort > 0 && envPort < 65536) return envPort;
  return fallback;
}

export function getLanAddresses(port = 3000, { interfaces = os.networkInterfaces() } = {}) {
  const safePort = Number.isInteger(Number(port)) && Number(port) > 0 ? Number(port) : 3000;
  const found = [];
  const seen = new Set();

  for (const [name, list] of Object.entries(interfaces || {})) {
    for (const addr of list || []) {
      const fam = addr.family === 'IPv4' || String(addr.family) === '4';
      if (!fam || addr.internal) continue;
      const ip = String(addr.address || '').trim();
      if (!ip || ip.startsWith('127.') || ip.startsWith('169.254.')) continue;
      if (seen.has(ip)) continue;
      seen.add(ip);
      const privRank = isPrivateLanIpv4(ip);
      const isVirtual = VIRTUAL_IFACE_RE.test(name);
      const isWifiOrEth = /(wi-?fi|wlan|ethernet|eth\d|en\d|local area)/i.test(name);
      const score = privRank * 10 + (isWifiOrEth ? 5 : 0) + (isVirtual ? -20 : 0);
      found.push({
        name,
        ip,
        url: `http://${ip}:${safePort}`,
        isPrivate: privRank > 0,
        isVirtual,
        score,
      });
    }
  }

  found.sort((a, b) => b.score - a.score || a.ip.localeCompare(b.ip));
  return found.map(({ name, ip, url, isPrivate }) => ({ name, ip, url, isPrivate }));
}

export function resolveNetworkInfo(req, env = process.env) {
  const port = getRequestPort(req, 3000);
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || `localhost:${port}`).split(',')[0].trim();
  const proto = String(req?.headers?.['x-forwarded-proto'] || (req?.socket?.encrypted ? 'https' : 'http')).split(',')[0].trim();
  const bindHost = String(env.HOST || '0.0.0.0').trim();
  const lanEnabled = !isLoopbackHost(bindHost) || bindHost === '0.0.0.0' || bindHost === '::';
  const urls = lanEnabled ? getLanAddresses(port) : [];

  let configuredOrigin = '';
  const rawPublic = String(env.PUBLIC_APP_URL || env.APP_URL || '').trim();
  if (rawPublic) {
    try {
      const u = new URL(rawPublic);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
        configuredOrigin = u.origin;
      }
    } catch {
      configuredOrigin = '';
    }
  }

  const requestOrigin = `${proto}://${host}`;
  const isLocalReq = isLoopbackHost(host);
  const primaryUrl = configuredOrigin
    || (!isLocalReq ? requestOrigin : (urls[0]?.url || requestOrigin));

  return {
    lanEnabled,
    bindHost,
    port,
    isLocalRequest: isLocalReq,
    primaryUrl,
    urls,
  };
}
