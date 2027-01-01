import test from 'node:test';
import assert from 'node:assert/strict';
import { getDeploymentBaseUrl } from '../scripts/post-deploy-smoke.mjs';

test('post-deploy smoke accepts an HTTPS URL or hostname and rejects insecure targets', () => {
  assert.equal(getDeploymentBaseUrl('https://shop.example.net/setup?x=1'), 'https://shop.example.net');
  assert.equal(getDeploymentBaseUrl('shop.example.net'), 'https://shop.example.net');
  assert.equal(getDeploymentBaseUrl('http://shop.example.net'), null);
  assert.equal(getDeploymentBaseUrl('not a url'), null);
});
