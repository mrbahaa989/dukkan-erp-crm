// Browser E2E spec for offline-first POS catalog cache & durable outbox checkout.
// Requires Playwright + Chromium: npx playwright test test/e2e/offline-pos.spec.mjs
import { test, expect } from '@playwright/test';

const OWNER_PASS = process.env.E2E_OWNER_PASS || 'Playwright-Strong-Pass-2026';

test('POS caches catalog for offline search and queues cash sales while offline', async ({ page, context, request }) => {
  const sessionRes = await request.get('/api/session');
  const session = await sessionRes.json();
  if (session.needsSetup) {
    const setupRes = await request.post('/api/setup', {
      data: {
        businessName: 'متجر أوفلاين E2E',
        businessType: 'supermarket',
        password: OWNER_PASS,
        lang: 'ar',
        ...(process.env.SETUP_TOKEN ? { setupToken: process.env.SETUP_TOKEN } : {}),
      },
    });
    expect(setupRes.ok()).toBeTruthy();
  }

  const loginRes = await request.post('/api/login', {
    data: { username: 'owner', password: OWNER_PASS },
  });
  expect(loginRes.ok()).toBeTruthy();
  await request.post('/api/products', {
    data: {
      name: 'شاي أوفلاين E2E',
      sku: 'PW-OFFLINE-TEA',
      barcode: '6229990000112',
      price: 35,
      cost: 20,
      stock: 50,
    },
  });

  await page.goto('/');
  await page.locator('#un').fill('owner');
  await page.locator('#pw').fill(OWNER_PASS);
  await page.locator('#f button[type="submit"]').click();
  await page.locator('a[href="#pos"]').first().waitFor();
  await page.goto('/#pos');
  await page.waitForSelector('#sc');

  // Verify DKSync catalog cache helpers are available
  const hasSyncApi = await page.evaluate(() => (
    typeof window.DKSync?.enqueueSaleOffline === 'function'
    && typeof window.DKSync?.saveCatalog === 'function'
    && typeof window.DKSync?.loadCatalog === 'function'
  ));
  expect(hasSyncApi).toBeTruthy();

  // Go offline and verify search + offline checkout queue cleanly
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => window.DKSync.getState().online)).toBe(false);
  await page.locator('#sc').fill('شاي أوفلاين E2E');
  await expect(page.locator('#tiles [data-p]').first()).toBeVisible();
  await page.locator('#sc').press('ArrowDown');
  await page.locator('#sc').press('Enter');
  await expect(page.locator('#pay')).toBeEnabled();
  await page.keyboard.press('F7');
  await page.locator('#pay').click();

  await expect.poll(() => page.evaluate(() => Number(window.DKSync?.getState?.().pendingCount || 0))).toBeGreaterThanOrEqual(1);

  // Cart should clear after offline queueing
  await expect(page.locator('#pay')).toBeDisabled();

  await context.setOffline(false);
});
