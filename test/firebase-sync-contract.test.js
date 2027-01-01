import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
const cloudSync = fs.readFileSync(path.join(root, 'public/cloud-sync.js'), 'utf8');
const fbConfig = JSON.parse(fs.readFileSync(path.join(root, 'firebase-applet-config.json'), 'utf8'));

function extractAffectedKeys(matchName) {
  const re = new RegExp(`match \\/${matchName}\\/\\{[^}]+\\}[\\s\\S]*?affectedKeys\\(\\)\\.hasOnly\\(\\[([\\s\\S]*?)\\]\\)`);
  const m = rules.match(re);
  assert.ok(m, `Missing affectedKeys rule for ${matchName}`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
}

function extractCloudUpdateFields(subCol) {
  const re = new RegExp(`commitChunked\\(\\s*'${subCol}'[\\s\\S]*?\\[(?:'[^']+'(?:,\\s*'[^']+')*)\\]`);
  const m = cloudSync.match(re);
  assert.ok(m, `Missing commitChunked updateFields for ${subCol}`);
  const arrMatch = m[0].match(/\[((?:'[^']+'(?:,\s*)?)+)\]\s*$/);
  assert.ok(arrMatch, `Could not parse updateFields array for ${subCol}`);
  return [...arrMatch[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
}

test('firebase-applet-config matches provisioned project and database ID', () => {
  assert.ok(fbConfig.projectId && fbConfig.projectId.length > 0);
  assert.equal(fbConfig.firestoreDatabaseId, 'ai-studio-dukkanstoremanag-fb0ef8c6-5ef8-4c2a-8fd3-872cabf22a0b');
});

test('cloud-sync.js separates create vs update payloads to strictly satisfy firestore.rules', () => {
  assert.match(cloudSync, /batch\.update\(ref,\s*patch\)/, 'existing docs must use batch.update without createdAt');
  assert.match(cloudSync, /batch\.set\(ref,[\s\S]*createdAt:\s*serverTimestamp\(\)/, 'new docs must use batch.set with createdAt');

  for (const col of ['products', 'sales', 'parties', 'expenses']) {
    const allowed = extractAffectedKeys(col);
    const sent = extractCloudUpdateFields(col);
    // Every sent key + updatedAt must be inside firestore.rules affectedKeys()
    for (const k of [...sent, 'updatedAt']) {
      assert.ok(allowed.includes(k), `${col}: cloud-sync update field "${k}" is forbidden by firestore.rules (${allowed.join(', ')})`);
    }
    assert.ok(!sent.includes('createdAt'), `${col}: update payload must never overwrite createdAt`);
    assert.ok(!sent.includes('ownerId'), `${col}: update payload must never overwrite ownerId`);
  }
});

test('cloud-sync.js exposes live runDiagnostics probe for real Firestore testing', () => {
  assert.match(cloudSync, /async function runDiagnostics\(\)/);
  assert.match(cloudSync, /runDiagnostics,/);
});
