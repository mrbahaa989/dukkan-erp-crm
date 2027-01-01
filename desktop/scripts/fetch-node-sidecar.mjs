import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NODE_VERSION = process.env.NODE_SIDECAR_VERSION || 'v22.14.0';
const OUT_DIR = path.resolve(__dirname, '..', 'resources', 'node');
const BIN_NAME = 'node.exe';
const BASE_URL = `https://nodejs.org/dist/${NODE_VERSION}`;
const TARGET_PATH = `win-x64/${BIN_NAME}`;

async function downloadBuffer(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

function parseExpectedSha(shasumsText, relPath) {
  for (const line of shasumsText.split(/\r?\n/)) {
    const m = line.match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (m && m[2].trim() === relPath) return m[1].toLowerCase();
  }
  return '';
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const dest = path.join(OUT_DIR, BIN_NAME);

  console.log(`Fetching SHASUMS256.txt for Node.js ${NODE_VERSION}...`);
  const sumsBuf = await downloadBuffer(`${BASE_URL}/SHASUMS256.txt`);
  const expectedSha = parseExpectedSha(sumsBuf.toString('utf8'), TARGET_PATH);
  if (!expectedSha) {
    throw new Error(`Could not find SHA-256 entry for ${TARGET_PATH} in SHASUMS256.txt`);
  }

  if (fs.existsSync(dest)) {
    const existingSha = crypto.createHash('sha256').update(fs.readFileSync(dest)).digest('hex');
    if (existingSha === expectedSha) {
      console.log(`Bundled ${BIN_NAME} already up-to-date and SHA-256 verified.`);
      return;
    }
  }

  console.log(`Downloading ${BASE_URL}/${TARGET_PATH}...`);
  const binBuf = await downloadBuffer(`${BASE_URL}/${TARGET_PATH}`);
  const actualSha = crypto.createHash('sha256').update(binBuf).digest('hex');
  if (actualSha !== expectedSha) {
    throw new Error(`SHA-256 mismatch for ${BIN_NAME}: expected ${expectedSha}, got ${actualSha}`);
  }

  const tmp = `${dest}.tmp`;
  fs.writeFileSync(tmp, binBuf);
  fs.renameSync(tmp, dest);
  console.log(`Verified and saved ${dest} (${(binBuf.length / 1048576).toFixed(1)} MB)`);
}

main().catch((err) => {
  console.error('[fetch-node-sidecar]', err.message);
  process.exit(1);
});
