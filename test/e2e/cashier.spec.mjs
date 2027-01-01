// Browser E2E spec for the Dukkan ERP Cashier (POS) workflow.
// Requires Playwright + Chromium: npx playwright test test/e2e/cashier.spec.mjs
import { test, expect } from '@playwright/test';

const OWNER_PASS = process.env.E2E_OWNER_PASS || 'Playwright-Strong-Pass-2026';

test('cashier screen is search-only, supports keyboard add, and completes a cash sale', async ({ page, request }) => {
  const sessionRes = await request.get('/api/session');
  const session = await sessionRes.json();

  if (session.needsSetup) {
    const setupRes = await request.post('/api/setup', {
      data: {
        businessName: 'متجر اختبار Playwright',
        businessType: 'supermarket',
        password: OWNER_PASS,
        lang: 'ar',
        ...(process.env.SETUP_TOKEN ? { setupToken: process.env.SETUP_TOKEN } : {}),
      },
    });
    expect(setupRes.ok()).toBeTruthy();
  }

  // Ensure a deterministic test product exists
  const loginRes = await request.post('/api/login', {
    data: { username: 'owner', password: OWNER_PASS },
  });
  expect(loginRes.ok()).toBeTruthy();
  await request.post('/api/products', {
    data: {
      name: 'قهوة تركي E2E',
      sku: 'PW-COFFEE-1',
      barcode: '6228880000111',
      price: 50,
      cost: 30,
      stock: 100,
    },
  });

  // Open app and sign in via UI (username + password required)
  await page.goto('/');
  await page.locator('#un').fill('owner');
  await page.locator('#pw').fill(OWNER_PASS);
  await page.locator('#f button[type="submit"]').click();
  await page.locator('a[href="#pos"]').first().waitFor();
  await page.goto('/#pos');
  await page.waitForSelector('#sc');

  // Strict search-only invariant: zero product tiles rendered before searching
  await expect(page.locator('#tiles [data-p]')).toHaveCount(0);

  // Search, navigate via ArrowDown, press Enter to add to cart
  const search = page.locator('#sc');
  await search.fill('قهوة تركي E2E');
  await expect(page.locator('#tiles [data-p]').first()).toBeVisible();
  await search.press('ArrowDown');
  await search.press('Enter');

  // Search clears automatically and cart pay button reflects 50 total
  await expect(search).toHaveValue('');
  const payBtn = page.locator('#pay');
  await expect(payBtn).toBeEnabled();
  await expect(payBtn).toContainText('50');

  // Select cash (F7) and submit sale
  await page.keyboard.press('F7');
  await payBtn.click();

  // After checkout, cart resets cleanly (pay button disabled)
  await expect(page.locator('#pay')).toBeDisabled();
});
