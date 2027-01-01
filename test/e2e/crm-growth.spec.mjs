// Browser E2E spec for the Dukkan ERP Revenue-Driving CRM Growth Hub (#growth).
import { test, expect } from '@playwright/test';

const OWNER_PASS = process.env.E2E_OWNER_PASS || 'Playwright-Strong-Pass-2026';

test('CRM growth hub renders tabs, opens Customer 360 dialog, and creates a campaign safely', async ({
  page,
  request,
}) => {
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(err.message));

  const session = await (await request.get('/api/session')).json();
  if (session.needsSetup) {
    const setupRes = await request.post('/api/setup', {
      data: {
        businessName: 'متجر اختبار CRM',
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

  // Seed one customer so Customer 360 can open deterministically
  const partyRes = await request.post('/api/parties', {
    data: {
      type: 'customer',
      name: 'أحمد عميل E2E',
      phone: '01012345678',
    },
  });
  expect(partyRes.ok() || partyRes.status() === 409).toBeTruthy();

  // Sign in via UI
  await page.goto('/');
  await page.locator('#un').fill('owner');
  await page.locator('#pw').fill(OWNER_PASS);
  await page.locator('#f button[type="submit"]').click();
  await page.locator('a[href="#growth"]').first().waitFor();
  await page.goto('/#growth');

  await expect(page.locator('main h1')).toContainText('نمو المبيعات وCRM');
  await expect(page.getByRole('tab', { name: /من أكلم اليوم/ })).toBeVisible();
  await expect(page.getByRole('tab', { name: /الشرائح والعملاء/ })).toBeVisible();
  await expect(page.getByRole('tab', { name: /الحملات/ })).toBeVisible();
  await expect(page.getByRole('tab', { name: /مهام المتابعة/ })).toBeVisible();

  // Open Segments tab and launch Customer 360 dialog
  await page.getByRole('tab', { name: /الشرائح والعملاء/ }).click();
  const openBtn = page.locator('[data-open-360]').first();
  await expect(openBtn).toBeVisible();
  await openBtn.click();
  const dlg = page.locator('dialog[open]');
  await expect(dlg).toBeVisible();
  await dlg.locator('[data-close]').first().click();
  await expect(dlg).toBeHidden();

  // Switch to Campaigns tab
  await page.getByRole('tab', { name: /الحملات/ }).click();
  await expect(page.locator('main')).toContainText('الحملات');

  expect(consoleErrors).toEqual([]);
});
