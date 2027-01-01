// Commercial readiness browser E2E specs covering:
// 1. Legal pages (/privacy, /terms, /refund) & AR/EN toggle (RTL <-> LTR)
// 2. Standalone pages (/landing, /guide, /handover-kit, /loyalty, /receipt, /portal, /inbox) AR/EN toggle
// 3. Storefront customer registration, profile tab, and password-confirmed account self-delete
// 4. Owner deep health check (401 unauth / 200 owner) & #launch Onboarding Wizard / Label Studio modals
// Runs in GitHub Actions (Chromium) or locally: npx playwright test test/e2e/commercial-readiness.spec.mjs
import { test, expect } from '@playwright/test';

const OWNER_PASS = process.env.E2E_OWNER_PASS || 'Playwright-Strong-Pass-2026';

async function ensureSetupAndOwner(request) {
  const sessionRes = await request.get('/api/session');
  const session = await sessionRes.json();
  if (session.needsSetup) {
    const setupRes = await request.post('/api/setup', {
      data: {
        businessName: 'متجر جاهزية Playwright',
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
}

test('legal pages load cleanly and toggle AR <-> EN direction', async ({ page }) => {
  for (const path of ['/privacy', '/terms', '/refund']) {
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    const toggle = page.locator('#legalLangBtn');
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.locator('article[data-lang-block="en"]')).toBeVisible();
    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  }
});

test('standalone pages include AR/EN toggle and flip RTL <-> LTR', async ({ page }) => {
  for (const path of ['/landing', '/guide', '/handover-kit', '/loyalty', '/receipt', '/portal', '/inbox']) {
    await page.goto(path);
    const btn = page.locator('#langToggleBtn');
    await expect(btn).toBeVisible();
    await btn.click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await btn.click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  }
});

test('storefront customer can register and delete account with password confirmation', async ({ page, request }) => {
  await ensureSetupAndOwner(request);
  const phone = '010' + String(Date.now()).slice(-8);
  const pass = 'CustPass-2026!';

  await page.goto('/store');
  await page.locator('#openAccountBtn').click();
  await page.locator('#tabReg').click();
  await page.locator('#acctName').fill('عميل حذف E2E');
  await page.locator('#acctId').fill(phone);
  await page.locator('#acctPass').fill(pass);
  await page.locator('#acctAuthSubmit').click();

  await page.locator('[data-atab="profile"]').click();
  await expect(page.locator('#acctDelForm')).toBeVisible();
  await page.locator('#delAcctPass').fill(pass);
  await page.locator('#acctDelForm button[type="submit"]').click();

  // After deletion, account session must be cleared
  await expect(page.locator('#tabLogin')).toBeVisible();
  const meRes = await page.request.get('/api/public/account/me');
  expect(meRes.status()).toBe(401);
});

test('owner deep health endpoint is protected and #launch opens wizard & label studio modals', async ({ page, request, browser }) => {
  // Unauthenticated context must receive 401
  const anonCtx = await browser.newContext();
  const unauthRes = await anonCtx.request.get('/api/system/health-deep');
  expect(unauthRes.status()).toBe(401);
  await anonCtx.close();

  await ensureSetupAndOwner(request);
  const deepRes = await request.get('/api/system/health-deep');
  expect(deepRes.status()).toBe(200);
  const deep = await deepRes.json();
  expect(deep.ok).toBe(true);

  const waRes = await request.get('/api/whatsapp/messages');
  expect(waRes.status()).toBe(200);
  const wa = await waRes.json();
  expect(typeof wa.optOutCount).toBe('number');

  await page.goto('/');
  await page.locator('#un').fill('owner');
  await page.locator('#pw').fill(OWNER_PASS);
  await page.locator('#f button[type="submit"]').click();
  await page.locator('a[href="#pos"]').first().waitFor();

  await page.goto('/#launch');
  await page.locator('#openWizBtn').click();
  await expect(page.locator('#onbWiz')).toBeVisible();
  await page.locator('#onbSkip').click();

  await page.locator('#openLblBtn').click();
  await expect(page.locator('#lblStudio')).toBeVisible();
});
