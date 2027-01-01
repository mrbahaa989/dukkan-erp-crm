import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dukkan-e2e-'));
const port = process.env.PORT || '3000';
const baseURL = process.env.E2E_BASE_URL || `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  PORT: port,
  HOST: '127.0.0.1',
  DATA_DIR: dataDir,
  TRUST_PROXY: 'false',
  E2E_BASE_URL: baseURL,
  E2E_OWNER_PASS: process.env.E2E_OWNER_PASS || 'Playwright-CI-Strong-2026',
};

const server = spawn(process.execPath, ['server.js'], { env, stdio: 'inherit' });

const waitForHealth = async () => {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Test server exited with code ${server.exitCode}`);
    try {
      const response = await fetch(`${baseURL}/health`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Test server did not become healthy at ${baseURL}`);
};

const cleanup = () => {
  if (server.exitCode === null) server.kill('SIGTERM');
  fs.rmSync(dataDir, { recursive: true, force: true });
};

try {
  await waitForHealth();
  const cli = path.resolve('node_modules/@playwright/test/cli.js');
  const tests = spawn(process.execPath, [cli, 'test'], { env, stdio: 'inherit' });
  const exitCode = await new Promise((resolve, reject) => {
    tests.on('error', reject);
    tests.on('exit', (code) => resolve(code ?? 1));
  });
  cleanup();
  process.exitCode = exitCode;
} catch (error) {
  console.error(error.message);
  cleanup();
  process.exitCode = 1;
}
