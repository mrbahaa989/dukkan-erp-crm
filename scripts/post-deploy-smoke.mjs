#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function getDeploymentBaseUrl(value) {
  try {
    const raw = String(value || '').trim();
    const url = new URL(raw.includes('://') ? raw : `https://${raw}`);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

async function runSmoke() {
  const baseUrl = getDeploymentBaseUrl(process.argv[2] || process.env.DUKKAN_DOMAIN);
  if (!baseUrl) {
    console.error('Pass the deployed HTTPS URL as an argument or set DUKKAN_DOMAIN.');
    process.exitCode = 1;
    return;
  }
  const checks = [
    ['HTTPS application health', `${baseUrl}/health`, true],
    ['HTTPS web/PWA', `${baseUrl}/`, false],
  ];
  let failed = false;
  for (const [label, url, expectsHealthJson] of checks) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const body = expectsHealthJson ? await response.json().catch(() => ({})) : null;
      if (!response.ok || (expectsHealthJson && body.ok !== true)) {
        failed = true;
        console.error(`[FAIL] ${label}: HTTP ${response.status}`);
      } else {
        console.log(`[PASS] ${label}: HTTP ${response.status}`);
      }
    } catch (error) {
      failed = true;
      console.error(`[FAIL] ${label}: ${error?.name === 'TimeoutError' ? 'timeout' : 'connection/TLS error'}`);
    }
  }
  if (failed) process.exitCode = 1;
  else console.log('Public smoke checks passed. WhatsApp delivery, ETA acceptance, mobile hardware and backup restoration require separate tests.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await runSmoke();
