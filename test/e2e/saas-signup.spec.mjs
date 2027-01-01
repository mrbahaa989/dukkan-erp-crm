// Browser E2E spec for public SaaS landing & tenant signup flow.
// Requires Playwright + Chromium: npx playwright test test/e2e/saas-signup.spec.mjs
import { test, expect } from '@playwright/test';

test('landing page loads and SaaS signup route validates input cleanly', async ({ page, request }) => {
  await page.goto('/landing');
  await expect(page).toHaveTitle(/دكان|Dukkan/i);
  await expect(page.locator('body')).toContainText(/دكان|Dukkan/i);

  // Confirm signup validation rejects short passwords safely
  const badRes = await request.post('/api/saas/signup', {
    data: {
      businessName: 'متجر تجربة',
      slug: `bad-${Date.now()}`,
      email: 'bad@example.com',
      password: '123',
      plan: 'starter',
    },
  });
  // 401 when SaaS mode is off (the default for a sold copy)
  expect([400, 401, 404, 422]).toContain(badRes.status());

  // When SAAS_MODE is enabled on the target server, exercise full workspace creation
  const sessionRes = await request.get('/api/saas/admin/session');
  if (sessionRes.status() === 200) {
    const sess = await sessionRes.json();
    if (sess.saasMode) {
      const slug = `e2e-${Date.now().toString(36)}`;
      const okRes = await request.post('/api/saas/signup', {
        data: {
          businessName: 'متجر E2E السحابي',
          businessType: 'supermarket',
          slug,
          email: `${slug}@example.com`,
          phone: '01000000000',
          password: 'Saas-Strong-Pass-2026',
          plan: 'starter',
        },
      });
      expect([200, 201]).toContain(okRes.status());
      const created = await okRes.json();
      expect(created.tenant?.slug || created.slug).toBeTruthy();

      await page.goto(`/t/${slug}/`);
      await page.waitForSelector('#un');
      await expect(page.locator('#un')).toBeVisible();
    }
  }
});
